import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Money, PageTitle, Spinner, Table, Td, currentLang } from '@jso/ui';
import { formatAlmaty, type AssetCategory, type SaleBasis } from '@jso/shared';
import { api } from '../../lib/api';
import type { LotCard } from '../../lib/types';
import { NotFoundPage } from '../NotFoundPage';

export interface Protocol {
  number: string;
  lotTitle: string;
  /** Kind of asset (absent in protocols made before stage 9 — apartments). */
  category?: AssetCategory;
  startsAt: string;
  startedAt: string | null;
  finishedAt: string;
  startPriceTenge: number;
  finalPriceTenge: number;
  participants: number;
  winnerNo: number;
  runnerUpNo: number | null;
  bids: Array<{ seq: number; amountTenge: number; pseudonymNo: number; acceptedAt: string; kind?: 'DUTCH' | 'ENGLISH' }>;
  /** Stage 11 (docs/08 §3.6): absent in older protocols; null — the auction went without the descent. */
  basePriceTenge?: number;
  dutch?: { startsAt: string; closesAt: string; steps: number; fixedPriceTenge: number | null; fixedByNo: number | null; fixedAt: string | null } | null;
  quorumMin?: number;
  admittedAtClose?: number | null;
  /** Stage 12: absent in older protocols (an ordinary sale then). */
  saleBasis?: SaleBasis;
  sellerBank?: string | null;
  pdfUrl: string | null;
}

/** Auction protocol for bidders and the seller: the result, every accepted bid (by pseudonym) and the PDF. */
export function ProtocolPage() {
  const { id } = useParams();
  const { t, i18n } = useTranslation();
  const lot = useQuery({ queryKey: ['lot', id, i18n.language], queryFn: () => api.get<LotCard>(`/lots/${id}?lang=${currentLang()}`), retry: false });
  const auctionId = lot.data?.auction?.id;
  const q = useQuery({
    queryKey: ['auction', auctionId, 'protocol'],
    queryFn: () => api.get<Protocol>(`/auctions/${auctionId}/protocol`),
    enabled: !!auctionId,
    retry: false,
    // The PDF is rendered a moment after the auction ends.
    refetchInterval: (x) => (x.state.data && !x.state.data.pdfUrl ? 2000 : false),
  });
  if (lot.isLoading || (auctionId && q.isLoading)) return <Spinner className="mx-auto mt-10 h-8 w-8" />;
  if (!lot.data || !auctionId) return <NotFoundPage />;
  const p = q.data;
  const who = (no: number | null) => (no ? t('wallet.participate.pseudonym', { n: no }) : '—');
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link to={`/lots/${id}/auction`} className="text-sm text-brand-700">
        ← {t('auction.page.title')}
      </Link>
      {!p ? (
        <Alert tone="gray">{t('auction.protocol.notReady')}</Alert>
      ) : (
        <>
          <PageTitle
            actions={
              p.pdfUrl ? (
                <a href={p.pdfUrl} target="_blank" rel="noreferrer" data-testid="protocol-pdf">
                  <Button variant="secondary">{t('auction.protocol.download')}</Button>
                </a>
              ) : (
                <span className="text-sm text-slate-500">{t('auction.protocol.pdfPending')}</span>
              )
            }
          >
            <span data-testid="protocol-number">{t('auction.protocol.title', { number: p.number })}</span>
          </PageTitle>
          <Card>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
              <dt className="text-slate-500">{t('auction.protocol.lot')}</dt>
              <dd>{p.lotTitle}</dd>
              <dt className="text-slate-500">{t('assets.ui.kind')}</dt>
              <dd>{t(`assets.category.${p.category ?? 'APARTMENT'}.one`)}</dd>
              {p.saleBasis && p.saleBasis !== 'OWNER' && (
                <>
                  <dt className="text-slate-500">{t('bank.deal.basis')}</dt>
                  <dd data-testid="protocol-basis">{t(`bank.basis.${p.saleBasis}.title`)}</dd>
                </>
              )}
              {p.sellerBank && (
                <>
                  <dt className="text-slate-500">{t('bank.deal.sellerBank')}</dt>
                  <dd data-testid="protocol-bank">{p.sellerBank}</dd>
                </>
              )}
              <dt className="text-slate-500">{t('auction.protocol.started')}</dt>
              <dd>{formatAlmaty(p.startedAt ?? p.startsAt, true)}</dd>
              <dt className="text-slate-500">{t('auction.protocol.finished')}</dt>
              <dd>{formatAlmaty(p.finishedAt, true)}</dd>
              <dt className="text-slate-500">{t('auction.protocol.startPrice')}</dt>
              <dd>
                <Money tenge={p.startPriceTenge} />
              </dd>
              <dt className="text-slate-500">{t('auction.protocol.finalPrice')}</dt>
              <dd className="font-semibold" data-testid="protocol-final">
                <Money tenge={p.finalPriceTenge} />
              </dd>
              <dt className="text-slate-500">{t('auction.protocol.participants')}</dt>
              <dd>{p.participants}</dd>
              <dt className="text-slate-500">{t('auction.protocol.winner')}</dt>
              <dd className="font-semibold" data-testid="protocol-winner">
                {who(p.winnerNo)}
              </dd>
              <dt className="text-slate-500">{t('auction.protocol.runnerUp')}</dt>
              <dd>{who(p.runnerUpNo)}</dd>
              {p.quorumMin !== undefined && (
                <>
                  <dt className="text-slate-500">{t('dutch.admin.admitted')}</dt>
                  <dd>
                    {p.admittedAtClose ?? p.participants} / {p.quorumMin}
                  </dd>
                </>
              )}
            </dl>
          </Card>
          {p.dutch && (
            <Card>
              <h2 className="mb-2 font-semibold">{t('dutch.badge')}</h2>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm" data-testid="protocol-dutch">
                {p.basePriceTenge !== undefined && (
                  <>
                    <dt className="text-slate-500">{t('dutch.basePrice')}</dt>
                    <dd>
                      <Money tenge={p.basePriceTenge} />
                    </dd>
                  </>
                )}
                <dt className="text-slate-500">{t('dutch.admin.dutchSteps')}</dt>
                <dd>{p.dutch.steps}</dd>
                <dt className="text-slate-500">{t('dutch.admin.dutchStart')}</dt>
                <dd>{formatAlmaty(p.dutch.startsAt, true)}</dd>
                <dt className="text-slate-500">{t('dutch.admin.stop')}</dt>
                <dd>{formatAlmaty(p.dutch.closesAt, true)}</dd>
                <dt className="text-slate-500">{t('dutch.fixedTitle')}</dt>
                <dd data-testid="protocol-dutch-fixed">
                  {p.dutch.fixedPriceTenge !== null && p.dutch.fixedAt ? (
                    <>
                      <Money tenge={p.dutch.fixedPriceTenge} /> — {who(p.dutch.fixedByNo)}, {formatAlmaty(p.dutch.fixedAt, true)}
                    </>
                  ) : (
                    t('dutch.admin.notFixed')
                  )}
                </dd>
              </dl>
            </Card>
          )}
          <h2 className="font-semibold">{t('auction.protocol.bids')}</h2>
          <Table head={[t('auction.protocol.colNo'), t('auction.protocol.colWho'), t('auction.protocol.colAmount'), t('auction.protocol.colTime')]}>
            {p.bids.map((b) => (
              <tr key={b.seq}>
                <Td>{b.seq}</Td>
                <Td>{who(b.pseudonymNo)}</Td>
                <Td className="font-semibold">
                  <Money tenge={b.amountTenge} />
                  {b.kind === 'DUTCH' && <span className="ml-2 text-xs font-normal text-seal">{t('dutch.historyFix')}</span>}
                </Td>
                <Td className="whitespace-nowrap">{formatAlmaty(b.acceptedAt, true)}</Td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </div>
  );
}
