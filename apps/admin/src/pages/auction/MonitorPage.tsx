import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Money, PageTitle, Table, Td, cx, dutchNow, formatDateTime, newIdempotencyKey, useMeta, useMsLeft, useRooms, useTicker, type AuctionSnapshot } from '@jso/ui';
import { api } from '../../lib/api';
import { useReasonDialog } from '../../lib/useReason';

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

/** «Монитор торгов»: every live auction with its price, timer and audience; pause and resume with a reason. */
export function MonitorPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const reason = useReasonDialog();
  const meta = useMeta(api);
  const demo = meta.data?.mode === 'demo';
  const [note, setNote] = useState<string | null>(null);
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
    if (path === 'close-book-now') setNote(t('dutch.admin.closeBookDone', { status: t(`lots.auctionStatus.${r.status}`) }));
    await qc.invalidateQueries({ queryKey: ['admin', 'monitor'] });
  };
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
      <Table
        head={[t('auction.admin.colLot'), t('auction.admin.colStatus'), t('auction.admin.colPrice'), t('auction.admin.colTimer'), t('auction.admin.colBids'), t('auction.admin.colLeader'), t('dutch.admin.admitted'), t('auction.admin.colOnline'), '']}
        empty={items.length === 0 ? <p className="p-3 text-sm text-slate-500">{t('auction.admin.empty')}</p> : undefined}
      >
        {items.map((a) => (
          <tr key={a.auctionId} data-testid="monitor-row" data-status={a.status}>
            <Td className="min-w-[16rem]">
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
              {/* Demo buttons live under the lot: the actions column stays narrow, the table fits the screen. */}
              {demo && PRE_SESSION.includes(a.status) && (
                <div className="mt-2 flex flex-wrap gap-1.5 [&>*]:whitespace-nowrap">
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
            </Td>
            <Td>
              <Badge tone={tone[a.status]} className="whitespace-nowrap">
                <span data-testid="monitor-status">{t(`lots.auctionStatus.${a.status}`)}</span>
              </Badge>
              {a.pausedReason && <div className="mt-1 text-xs text-slate-500">{a.pausedReason}</div>}
            </Td>
            <Td className="font-semibold">
              <PriceCell row={a} skewMs={skew.current} />
            </Td>
            <Td>
              <Timer row={a} skewMs={skew.current} />
            </Td>
            <Td>{a.bidsCount}</Td>
            <Td>{a.leaderNo ? t('wallet.participate.pseudonym', { n: a.leaderNo }) : '—'}</Td>
            <Td>
              <span data-testid="monitor-quorum" className={cx('tabular-nums', a.admittedCount < a.quorumMin && a.status !== 'NO_QUORUM' && 'text-warn')}>
                {a.admittedCount} / {a.quorumMin}
              </span>
            </Td>
            <Td>
              {a.online.viewers} / {a.online.bidders}
            </Td>
            <Td>
              <div className="flex flex-wrap gap-2">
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
            </Td>
          </tr>
        ))}
      </Table>
      {reason.dialog}
    </div>
  );
}
