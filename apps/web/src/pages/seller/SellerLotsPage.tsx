import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, Card, Money, PageTitle } from '@jso/ui';
import { formatAlmaty } from '@jso/shared';
import { api } from '../../lib/api';
import type { SellerLotRow } from '../../lib/types';
import { CabinetNav } from '../cabinet/CabinetPage';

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
  const q = useQuery({ queryKey: ['seller-lots'], queryFn: () => api.get<SellerLotRow[]>('/seller/lots') });
  return (
    <div className="space-y-4">
      <PageTitle
        actions={
          <Link
            to="/cabinet/lots/new"
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white"
            data-testid="new-lot"
          >
            + {t('lots.seller.newLot')}
          </Link>
        }
      >
        {t('lots.seller.myLots')}
      </PageTitle>
      <CabinetNav />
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
            <div className="mt-1 text-sm text-slate-600">
              {l.city} · {t('lots.card.rooms', { n: l.rooms })} · {t('lots.card.area', { v: l.areaM2 })}
            </div>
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
