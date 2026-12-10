import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ASSET_ICON, Badge, Card, Icon, Money, PageTitle, useAssetSummary } from '@jso/ui';
import { formatAlmaty } from '@jso/shared';
import { api } from '../../lib/api';
import { KycNotice, useKycAllows } from '../cabinet/KycCard';
import { useMe } from '../../lib/auth';
import type { SellerLotRow, SellerPortfolio } from '../../lib/types';

export const lotTone = (s: string) =>
  (
    ({
      DRAFT: 'gray',
      SUBMITTED: 'blue',
      NEEDS_CHANGES: 'yellow',
      APPROVED: 'blue',
      PUBLISHED: 'green',
      CLOSED: 'gray',
      REJECTED: 'red',
      WITHDRAWN: 'red',
    }) as const
  )[s as 'DRAFT'] ?? 'gray';

export function SellerLotsPage() {
  const { t } = useTranslation();
  const summary = useAssetSummary();
  const q = useQuery({ queryKey: ['seller-lots'], queryFn: () => api.get<SellerLotRow[]>('/seller/lots') });
  // Stage 12: acting for a bank, «Мои лоты» starts with the summary of the bank's portfolio.
  const me = useMe().data;
  const acting = me && me.actingSubject !== 'PERSON' ? me.organizations.find((o) => o.id === me.actingSubject) : undefined;
  const isBank = acting?.kind === 'BANK';
  // Stage 14: a draft needs the анкета sent (it may still be under review).
  const canDraft = useKycAllows('DRAFT_LOT');
  return (
    <div className="space-y-4">
      <PageTitle
        actions={
          canDraft ? (
            <Link
              to="/cabinet/lots/new"
              className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white"
              data-testid="new-lot"
            >
              + {t('lots.seller.newLot')}
            </Link>
          ) : (
            <span
              className="cursor-not-allowed rounded-lg bg-slate-200 px-4 py-2 text-sm font-medium text-slate-500"
              data-testid="new-lot-disabled"
            >
              + {t('lots.seller.newLot')}
            </span>
          )
        }
      >
        {t('lots.seller.myLots')}
      </PageTitle>
      <KycNotice action="DRAFT_LOT" />
      {isBank && <Portfolio orgName={acting.name} />}
      {q.data?.length === 0 && <Card>{t('lots.seller.noLots')}</Card>}
      <div className="grid gap-3 md:grid-cols-2" data-testid="seller-lots">
        {(q.data ?? []).map((l) => (
          <Link
            key={l.id}
            to={`/cabinet/lots/${l.id}`}
            className="block rounded-xl border border-slate-200 bg-white p-4 hover:border-brand-400"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="font-medium">{l.title}</div>
              <Badge tone={lotTone(l.status)}>{t(`lots.lotStatus.${l.status}`)}</Badge>
            </div>
            {l.saleBasis && l.saleBasis !== 'OWNER' && (
              <div className="mt-1 text-xs font-medium text-ink-2" data-testid="lot-basis">
                {t(`bank.basis.${l.saleBasis}.title`)}
              </div>
            )}
            <div className="mt-1 flex items-center gap-1.5 text-sm font-medium text-seal">
              <Icon name={ASSET_ICON[l.category]} size={16} />
              {t(`assets.category.${l.category}.one`)}
            </div>
            <div className="mt-0.5 text-sm text-slate-600">{[summary(l.category, l.attrs), l.city].filter(Boolean).join(' · ')}</div>
            <div className="mt-2 text-sm">
              {l.startPriceTenge ? (
                <Money tenge={l.startPriceTenge} className="font-semibold" />
              ) : (
                <Money tenge={l.proposedBaseTenge} className="text-slate-600" />
              )}
              {l.auction && <span className="ml-2 text-slate-500">· {formatAlmaty(l.auction.startsAt)}</span>}
            </div>
            {l.rejectionReason && l.status !== 'PUBLISHED' && (
              <p className="mt-2 text-sm text-amber-800">{l.rejectionReason}</p>
            )}
          </Link>
        ))}
      </div>
    </div>
  );
}

/** Tiles of the bank's portfolio (GET /me/seller/portfolio): every lot of the organization, whoever created it. */
function Portfolio({ orgName }: { orgName: string }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['seller-portfolio'], queryFn: () => api.get<SellerPortfolio>('/me/seller/portfolio') });
  const p = q.data;
  if (!p) return null;
  const n = (...s: string[]) => s.reduce((sum, k) => sum + (p.byStatus[k] ?? 0), 0);
  const tile = (key: string, label: string, value: React.ReactNode) => (
    <div key={key} className="rounded-xl border border-line bg-white p-3" data-testid={`portfolio-${key}`}>
      <div className="text-xs text-ink-3">{label}</div>
      <div className="mt-1 text-lg font-semibold text-ink">{value}</div>
    </div>
  );
  return (
    <section data-testid="portfolio" aria-label={t('bank.portfolio.title')}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">{t('bank.portfolio.title')}</h2>
        <Badge tone="blue">{orgName}</Badge>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {tile('moderation', t('bank.portfolio.moderation'), n('SUBMITTED', 'NEEDS_CHANGES', 'APPROVED'))}
        {tile('published', t('bank.portfolio.published'), n('PUBLISHED'))}
        {tile('sold', t('bank.portfolio.sold'), p.soldCount)}
        {tile('drafts', t('bank.portfolio.drafts'), n('DRAFT'))}
        {tile('base', t('bank.portfolio.baseTotal'), <Money tenge={p.baseTotalTenge} />)}
        {tile('soldTotal', t('bank.portfolio.soldTotal'), <Money tenge={p.soldTotalTenge} />)}
      </div>
    </section>
  );
}
