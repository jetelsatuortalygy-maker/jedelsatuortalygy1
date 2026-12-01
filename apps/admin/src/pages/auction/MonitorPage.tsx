import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Money, PageTitle, Table, Td, cx, formatDateTime, newIdempotencyKey, useMeta, useMsLeft, useRooms, type AuctionSnapshot } from '@jso/ui';
import { api } from '../../lib/api';
import { useReasonDialog } from '../../lib/useReason';

export interface MonitorRow extends AuctionSnapshot {
  lotTitle: string;
  admitted: number;
  leaderNo: number | null;
  online: { viewers: number; bidders: number };
}

const tone = { SCHEDULED: 'blue', WAIT_FIRST_BID: 'green', ACTIVE: 'green', PAUSED: 'yellow', FINISHED: 'gray', UNSOLD: 'gray', WITHDRAWN: 'red' } as const;
const LIVE = ['WAIT_FIRST_BID', 'ACTIVE'];

function Timer({ row, skewMs }: { row: MonitorRow; skewMs: number }) {
  const target = row.status === 'ACTIVE' ? row.endsAt : row.status === 'WAIT_FIRST_BID' ? row.firstBidDeadlineAt : row.status === 'SCHEDULED' ? row.startsAt : null;
  const ms = useMsLeft(target, skewMs, 250);
  if (!target) return <>—</>;
  const s = Math.ceil(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const text = row.status === 'ACTIVE' ? `${s}` : s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
  return <span className={cx('font-mono text-lg font-semibold tabular-nums', row.status === 'ACTIVE' && s <= 10 && 'text-red-600')}>{text}</span>;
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
    items.filter((x) => !['FINISHED', 'UNSOLD'].includes(x.status)).map((x) => `auction:${x.auctionId}:public`),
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
        head={[t('auction.admin.colLot'), t('auction.admin.colStatus'), t('auction.admin.colPrice'), t('auction.admin.colTimer'), t('auction.admin.colBids'), t('auction.admin.colLeader'), t('auction.admin.colOnline'), '']}
        empty={items.length === 0 ? <p className="p-3 text-sm text-slate-500">{t('auction.admin.empty')}</p> : undefined}
      >
        {items.map((a) => (
          <tr key={a.auctionId} data-testid="monitor-row" data-status={a.status}>
            <Td>
              <Link to={`/auctions/${a.auctionId}`} className="font-medium text-brand-700">
                {a.lotTitle}
              </Link>
              <div className="text-xs text-slate-500">
                {t('auction.admin.startsAt')}: {formatDateTime(a.startsAt)} · {t('auction.admin.colAdmitted')}: {a.admitted}
              </div>
            </Td>
            <Td>
              <Badge tone={tone[a.status]} className="whitespace-nowrap">
                <span data-testid="monitor-status">{t(`lots.auctionStatus.${a.status}`)}</span>
              </Badge>
              {a.pausedReason && <div className="mt-1 text-xs text-slate-500">{a.pausedReason}</div>}
            </Td>
            <Td className="font-semibold">
              <span data-testid="monitor-price">
                <Money tenge={a.currentPriceTenge ?? a.startPriceTenge} />
              </span>
            </Td>
            <Td>
              <Timer row={a} skewMs={skew.current} />
            </Td>
            <Td>{a.bidsCount}</Td>
            <Td>{a.leaderNo ? t('wallet.participate.pseudonym', { n: a.leaderNo }) : '—'}</Td>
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
                {demo && a.status === 'SCHEDULED' && (
                  <Button
                    size="sm"
                    variant="secondary"
                    data-testid="start-soon"
                    onClick={async () => {
                      await api.post(`/admin/demo/auctions/${a.auctionId}/start-soon`, { seconds: 10 });
                      await qc.invalidateQueries({ queryKey: ['admin', 'monitor'] });
                    }}
                  >
                    {t('auction.admin.startSoon')}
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
