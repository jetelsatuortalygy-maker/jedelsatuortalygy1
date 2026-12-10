import { useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Money, PageTitle, cx, dutchNow, formatDateTime, newIdempotencyKey, useMeta, useMsLeft, useRooms, useTicker, type AuctionSnapshot } from '@jso/ui';
import { api } from '../../lib/api';
import { useReasonDialog } from '../../lib/useReason';
import { POSTPONABLE, PostponeDialog } from './Postpone';

export interface MonitorRow extends AuctionSnapshot {
  lotTitle: string;
  admitted: number;
  leaderNo: number | null;
  online: { viewers: number; bidders: number };
}

const tone = {
  SCHEDULED: 'blue',
  DUTCH: 'seal',
  READY: 'green',
  WAIT_FIRST_BID: 'green',
  ACTIVE: 'green',
  PAUSED: 'yellow',
  FINISHED: 'gray',
  UNSOLD: 'gray',
  NO_QUORUM: 'gray',
  WITHDRAWN: 'red',
} as const;
const LIVE = ['WAIT_FIRST_BID', 'ACTIVE'];
const PRE_SESSION = ['SCHEDULED', 'DUTCH', 'READY'];
/** Before the stop of applications: the demo buttons of stage 11 work here (the server checks it again). */
const canDemoBook = (a: MonitorRow) => a.status === 'DUTCH' || (a.status === 'SCHEDULED' && a.bidsCount === 0);

/** What the timer counts down to: the descent start or the stop of applications, the session start, the end. */
function timerTarget(row: MonitorRow): { at: string | null; label: 'dutchStart' | 'stop' | 'start' | null } {
  if (row.status === 'ACTIVE') return { at: row.endsAt, label: null };
  if (row.status === 'WAIT_FIRST_BID') return { at: row.firstBidDeadlineAt, label: null };
  if (row.status === 'SCHEDULED' && row.dutch) return { at: row.dutch.startsAt, label: 'dutchStart' };
  if (row.status === 'SCHEDULED' || row.status === 'DUTCH') return { at: row.admissionClosesAt < row.startsAt ? row.admissionClosesAt : row.startsAt, label: row.admissionClosesAt < row.startsAt ? 'stop' : 'start' };
  if (row.status === 'READY') return { at: row.startsAt, label: 'start' };
  return { at: null, label: null };
}

function Timer({ row, skewMs }: { row: MonitorRow; skewMs: number }) {
  const { t } = useTranslation();
  const { at, label } = timerTarget(row);
  const ms = useMsLeft(at, skewMs, 250);
  if (!at) return <>—</>;
  const s = Math.ceil(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const text = row.status === 'ACTIVE' ? `${s}` : s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
  return (
    <div>
      <span className={cx('font-mono text-lg font-semibold tabular-nums', row.status === 'ACTIVE' && s <= 10 && 'text-red-600')}>{text}</span>
      {label && (
        <div className="text-xs text-slate-500" data-testid="monitor-timer-label">
          {t(label === 'dutchStart' ? 'dutch.admin.dutchStart' : label === 'stop' ? 'dutch.admin.stop' : 'auction.admin.startsAt')}
        </div>
      )}
    </div>
  );
}

/** Price column: on the descent the level price of this second (the same pure function as the server), else the current price. */
function PriceCell({ row, skewMs }: { row: MonitorRow; skewMs: number }) {
  const { t } = useTranslation();
  const now = useTicker(500);
  const live = row.status === 'DUTCH' && !row.dutchFixed ? dutchNow(row, now + skewMs) : null;
  if (live && row.dutch) {
    return (
      <div>
        <span data-testid="monitor-price" data-price={live.priceTenge}>
          <Money tenge={live.priceTenge} />
        </span>
        <div className="text-xs font-normal text-slate-500" data-testid="monitor-level">
          {t('dutch.admin.level')} {live.level}/{row.dutch.steps} · −{String(live.discountBp / 100).replace('.', ',')}%
        </div>
      </div>
    );
  }
  return (
    <div>
      <span data-testid="monitor-price">
        <Money tenge={row.dutchFixed && !LIVE.includes(row.status) ? row.dutchFixed.priceTenge : (row.currentPriceTenge ?? row.startPriceTenge)} />
      </span>
      {(row.status === 'DUTCH' || row.status === 'READY') && row.dutch && (
        <div className="text-xs font-normal text-slate-500" data-testid="monitor-fixed">
          {t(row.dutchFixed ? 'dutch.admin.fixed' : 'dutch.admin.notFixed')}
        </div>
      )}
    </div>
  );
}

/** A table cell from `md` up; on a phone one «label — value» line of the auction's card. */
function Cell({ label, className, children }: { label?: string; className?: string; children?: ReactNode }) {
  return (
    <td
      data-label={label}
      className={cx(
        'flex items-start justify-between gap-3 py-1 text-right text-ink md:table-cell md:h-11 md:px-2.5 md:py-2.5 md:text-left md:align-middle',
        label && 'before:shrink-0 before:text-xs before:font-normal before:leading-6 before:text-ink-3 before:content-[attr(data-label)] md:before:content-none',
        className,
      )}
    >
      {children}
    </td>
  );
}

/** «Монитор торгов»: every live auction with its price, timer and audience; pause and resume with a reason. */
export function MonitorPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const reason = useReasonDialog();
  const meta = useMeta(api);
  const demo = meta.data?.mode === 'demo';
  const [note, setNote] = useState<string | null>(null);
  const [postpone, setPostpone] = useState<MonitorRow | null>(null);
  const skew = useRef(0);
  const q = useQuery({
    queryKey: ['admin', 'monitor'],
    queryFn: async () => {
      const sent = Date.now();
      const r = await api.get<{ serverTime: string; items: MonitorRow[] }>('/admin/auctions/monitor');
      skew.current = Date.parse(r.serverTime) - (sent + Date.now()) / 2;
      return r;
    },
    refetchInterval: 2000,
  });
  const items = q.data?.items ?? [];
  // Socket events make the table react at once; the 2-second poll is the safety net.
  useRooms(
    items.filter((x) => !['FINISHED', 'UNSOLD', 'NO_QUORUM', 'WITHDRAWN'].includes(x.status)).map((x) => `auction:${x.auctionId}:public`),
    () => void qc.invalidateQueries({ queryKey: ['admin', 'monitor'] }),
  );
  const act = (kind: 'pause' | 'resume', ids?: string[]) => {
    const key = newIdempotencyKey();
    setNote(null);
    reason.ask(t(kind === 'pause' ? 'auction.admin.pauseTitle' : 'auction.admin.resumeTitle'), async (text) => {
      const r = await api.post<{ auctionIds: string[] }>(`/admin/auctions/${kind}`, { reason: text, ...(ids ? { auctionIds: ids } : {}) }, key);
      setNote(t(kind === 'pause' ? 'auction.admin.paused' : 'auction.admin.resumed', { n: r.auctionIds.length }));
      await qc.invalidateQueries({ queryKey: ['admin', 'monitor'] });
    });
  };
  const demoCall = async (path: 'start-soon' | 'dutch-soon' | 'close-book-now', a: MonitorRow) => {
    setNote(null);
    const r = await api.post<AuctionSnapshot>(`/admin/demo/auctions/${a.auctionId}/${path}`, path === 'start-soon' ? { seconds: 10 } : {});
    if (path === 'dutch-soon') setNote(t('dutch.admin.dutchSoonDone', { close: formatDateTime(r.admissionClosesAt), start: formatDateTime(r.startsAt) }));
    if (path === 'close-book-now')
      // Stage 16: without a quorum the auction may move instead of being cancelled — say where it went.
      setNote(
        r.postponed && (r.status === 'SCHEDULED' || r.status === 'DUTCH')
          ? `${t('pt.admin.postpone.done')}: ${formatDateTime(r.startsAt)}`
          : t('dutch.admin.closeBookDone', { status: t(`lots.auctionStatus.${r.status}`) }),
      );
    await qc.invalidateQueries({ queryKey: ['admin', 'monitor'] });
  };
  const head = [t('auction.admin.colLot'), t('auction.admin.colStatus'), t('auction.admin.colPrice'), t('auction.admin.colTimer'), t('auction.admin.colBids'), t('auction.admin.colLeader'), t('dutch.admin.admitted'), t('auction.admin.colOnline'), ''];
  const anyLive = items.some((x) => LIVE.includes(x.status));
  const anyPaused = items.some((x) => x.status === 'PAUSED');
  return (
    <div className="space-y-3">
      <PageTitle
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" disabled={!anyLive} onClick={() => act('pause')} data-testid="pause-all">
              {t('auction.admin.pauseAll')}
            </Button>
            <Button variant="secondary" disabled={!anyPaused} onClick={() => act('resume')} data-testid="resume-all">
              {t('auction.admin.resumeAll')}
            </Button>
          </div>
        }
      >
        {t('auction.admin.monitorTitle')}
      </PageTitle>
      {note && <Alert tone="green">{note}</Alert>}
      {/* From `md` up a table; on a phone every auction is a card of «label — value» lines (nothing wider than the screen). */}
      <div className="rounded-xl bg-white shadow-line md:overflow-x-auto">
        <table className="block w-full text-sm md:table md:min-w-full">
          <thead className="hidden bg-field md:table-header-group">
            <tr className="shadow-[inset_0_-1px_0_rgba(18,26,43,.12)]">
              {head.map((h, i) => (
                <th key={i} className="px-2.5 py-2.5 text-left align-bottom text-xs font-semibold text-ink-3">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="block divide-y divide-[rgba(18,26,43,.07)] md:table-row-group md:[&>tr:hover]:bg-row-hover">
            {items.map((a) => (
              <tr key={a.auctionId} className="block px-4 py-3 md:table-row md:p-0" data-testid="monitor-row" data-status={a.status}>
                <td className="block pb-2 align-middle text-ink md:table-cell md:min-w-[16rem] md:px-2.5 md:py-2.5">
                  <Link to={`/auctions/${a.auctionId}`} className="font-medium text-brand-700">
                    {a.lotTitle}
                  </Link>
                  <div className="text-xs text-slate-500">
                    {t('auction.admin.startsAt')}: {formatDateTime(a.startsAt)}
                    {(a.status === 'SCHEDULED' || a.status === 'DUTCH') && (
                      <>
                        {' · '}
                        {t('dutch.admin.stop')}: {formatDateTime(a.admissionClosesAt)}
                      </>
                    )}
                  </div>
                  {/* «Перенести торги» (stage 16) and the demo buttons live under the lot: the table fits the screen. */}
                  {POSTPONABLE.includes(a.status) && (
                    <div className="mt-2">
                      <Button size="sm" variant="secondary" className="whitespace-nowrap" onClick={() => setPostpone(a)} data-testid="postpone">
                        {t('pt.admin.postpone.button')}
                      </Button>
                    </div>
                  )}
                  {demo && PRE_SESSION.includes(a.status) && (
                    <div className="mt-2 flex flex-wrap gap-1.5 md:[&>*]:whitespace-nowrap">
                      {canDemoBook(a) && (
                        <Button size="sm" variant="secondary" data-testid="dutch-soon" onClick={() => void demoCall('dutch-soon', a)}>
                          {t('dutch.admin.dutchSoon')}
                        </Button>
                      )}
                      {canDemoBook(a) && (
                        <Button size="sm" variant="secondary" data-testid="close-book-now" onClick={() => void demoCall('close-book-now', a)}>
                          {t('dutch.admin.closeBookNow')}
                        </Button>
                      )}
                      <Button size="sm" variant="secondary" data-testid="start-soon" onClick={() => void demoCall('start-soon', a)}>
                        {t('auction.admin.startSoon')}
                      </Button>
                    </div>
                  )}
                </td>
                <Cell label={head[1]}>
                  <div>
                    <Badge tone={tone[a.status]} className="whitespace-nowrap">
                      <span data-testid="monitor-status">{t(`lots.auctionStatus.${a.status}`)}</span>
                    </Badge>
                    {a.pausedReason && <div className="mt-1 text-xs text-slate-500 md:max-w-[10rem]">{a.pausedReason}</div>}
                    {a.postponed && PRE_SESSION.includes(a.status) && (
                      <div className="mt-1 whitespace-nowrap text-xs text-warn" data-testid="monitor-postponed">
                        {t('pt.admin.postpone.count', { n: a.postponed.count, max: a.postponed.max })}
                      </div>
                    )}
                  </div>
                </Cell>
                <Cell label={head[2]} className="font-semibold">
                  <PriceCell row={a} skewMs={skew.current} />
                </Cell>
                <Cell label={head[3]}>
                  <Timer row={a} skewMs={skew.current} />
                </Cell>
                <Cell label={head[4]}>{a.bidsCount}</Cell>
                <Cell label={head[5]}>{a.leaderNo ? t('wallet.participate.pseudonym', { n: a.leaderNo }) : '—'}</Cell>
                <Cell label={head[6]}>
                  <span data-testid="monitor-quorum" className={cx('tabular-nums', a.admittedCount < a.quorumMin && a.status !== 'NO_QUORUM' && 'text-warn')}>
                    {a.admittedCount} / {a.quorumMin}
                  </span>
                </Cell>
                <Cell label={head[7]}>
                  {a.online.viewers} / {a.online.bidders}
                </Cell>
                <Cell className={cx(!LIVE.includes(a.status) && a.status !== 'PAUSED' && 'max-md:hidden')}>
                  <div className="flex flex-wrap gap-2 pt-1 md:pt-0">
                    {LIVE.includes(a.status) && (
                      <Button size="sm" variant="danger" onClick={() => act('pause', [a.auctionId])} data-testid="pause">
                        {t('auction.admin.pause')}
                      </Button>
                    )}
                    {a.status === 'PAUSED' && (
                      <Button size="sm" onClick={() => act('resume', [a.auctionId])} data-testid="resume">
                        {t('auction.admin.resume')}
                      </Button>
                    )}
                  </div>
                </Cell>
              </tr>
            ))}
          </tbody>
        </table>
        {items.length === 0 && <p className="p-3 text-sm text-slate-500">{t('auction.admin.empty')}</p>}
      </div>
      {reason.dialog}
      {postpone && (
        <PostponeDialog
          auctionId={postpone.auctionId}
          startsAt={postpone.startsAt}
          onClose={() => setPostpone(null)}
          onDone={(s) => {
            setPostpone(null);
            setNote(`${t('pt.admin.postpone.done')}: ${formatDateTime(s.startsAt)}`);
            void qc.invalidateQueries({ queryKey: ['admin', 'monitor'] });
          }}
        />
      )}
    </div>
  );
}
