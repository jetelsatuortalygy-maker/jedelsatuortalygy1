import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, Money, PageTitle, Table, Td, type AuctionSnapshot } from '@jso/ui';
import { formatAlmaty } from '@jso/shared';
import { api } from '../../lib/api';
import { PostponementsCard } from './Postpone';

interface AdminBids extends AuctionSnapshot {
  lotTitle: string;
  protocolNumber: string | null;
  bids: Array<{ seq: number; amountTenge: number; pseudonymNo: number; acceptedAt: string; endsAt: string; kind: 'ENGLISH' | 'DUTCH'; userId: string; fullName: string; maskedIin: string | null }>;
}

/** All accepted bids of one auction with the real people behind the pseudonyms, and the protocol. */
export function AuctionBidsPage() {
  const { id } = useParams();
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['admin', 'auction', id, 'bids'], queryFn: () => api.get<AdminBids>(`/admin/auctions/${id}/bids`), refetchInterval: 3000 });
  const proto = useQuery({
    queryKey: ['admin', 'auction', id, 'protocol'],
    queryFn: () => api.get<{ number: string; pdfUrl: string | null }>(`/admin/auctions/${id}/protocol`),
    enabled: q.data?.status === 'FINISHED',
    retry: false,
    refetchInterval: (x) => (x.state.data && !x.state.data.pdfUrl ? 2000 : false),
  });
  const a = q.data;
  if (!a) return null;
  return (
    <div className="space-y-4">
      <Link to="/monitor" className="text-sm text-brand-700">
        ← {t('auction.admin.back')}
      </Link>
      <PageTitle actions={<Badge tone="blue">{t(`lots.auctionStatus.${a.status}`)}</Badge>}>
        {t('auction.admin.bidsTitle')}: {a.lotTitle}
      </PageTitle>
      <Card>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <span>
            {t('auction.admin.colPrice')}: <Money tenge={a.currentPriceTenge ?? a.startPriceTenge} className="font-semibold" />
          </span>
          <Link to={`/lots/${a.lotId}`} className="text-brand-700">
            {t('auction.admin.colLot')}
          </Link>
          {proto.data && (
            <>
              <span data-testid="admin-protocol-number">{t('auction.admin.protocolNo', { number: proto.data.number })}</span>
              {proto.data.pdfUrl && (
                <a href={proto.data.pdfUrl} target="_blank" rel="noreferrer" data-testid="admin-protocol-pdf">
                  <Button size="sm" variant="secondary">
                    {t('auction.protocol.download')}
                  </Button>
                </a>
              )}
            </>
          )}
        </div>
      </Card>
      {/* Stage 16 (docs/09 §3.7): the counter, the history and «Перенести торги». */}
      <PostponementsCard auctionId={a.auctionId} status={a.status} />
      <Table
        head={[t('auction.protocol.colNo'), t('auction.admin.colPseudonym'), t('auction.admin.colUser'), t('auction.admin.colAmount'), t('auction.admin.colAccepted'), t('auction.admin.colEnds')]}
        empty={a.bids.length === 0 ? <p className="p-3 text-sm text-slate-500">{t('auction.admin.noBids')}</p> : undefined}
      >
        {a.bids.map((b) => (
          <tr key={b.seq} data-testid="admin-bid-row">
            <Td>{b.seq}</Td>
            <Td>{t('wallet.participate.pseudonym', { n: b.pseudonymNo })}</Td>
            <Td>
              <Link to={`/users/${b.userId}`} className="font-medium text-brand-700">
                {b.fullName || '—'}
              </Link>
              <div className="font-mono text-xs text-slate-500">{b.maskedIin}</div>
            </Td>
            <Td className="font-semibold">
              <Money tenge={b.amountTenge} />
              {b.kind === 'DUTCH' && (
                <div className="mt-1" data-testid="admin-bid-dutch">
                  <Badge tone="seal">{t('dutch.historyFix')}</Badge>
                </div>
              )}
            </Td>
            <Td className="whitespace-nowrap">{formatAlmaty(b.acceptedAt, true)}</Td>
            <Td className="whitespace-nowrap">{formatAlmaty(b.endsAt, true)}</Td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
