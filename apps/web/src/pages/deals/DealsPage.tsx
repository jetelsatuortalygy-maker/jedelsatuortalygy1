import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, Money, PageTitle, currentLang, newIdempotencyKey, useErrorText } from '@jso/ui';
import { formalizationKind, type AssetCategory } from '@jso/shared';
import { api } from '../../lib/api';
import type { BackupOfferView, DealStatus, MyDeals } from '../../lib/types';
import { Countdown } from '../lots/parts';

/** Status text; the formalization step is «у нотариуса» for real estate and «оформление сделки» otherwise. */
export function dealStatusKey(status: DealStatus, category: AssetCategory): string {
  return status === 'NOTARY_PENDING' ? `deal.step.formalization.${formalizationKind(category)}` : `deal.status.${status}`;
}

export const dealTone = (s: DealStatus) =>
  (
    ({
      AWAITING_SELLER: 'yellow',
      SELLER_SILENT: 'red',
      NOTARY_PENDING: 'blue',
      COMPLETION_PENDING: 'blue',
      BUYER_DEFAULT_REVIEW: 'yellow',
      COMPLETED: 'green',
      SELLER_REFUSED: 'red',
      SELLER_BANNED_SILENCE: 'red',
      BUYER_DEFAULTED: 'red',
    }) as const
  )[s] ?? 'gray';

/** The runner-up's 24-hour offer after the winner's default (docs/01 §5). */
function OfferCard({ offer }: { offer: BackupOfferView }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const answer = async (what: 'accept' | 'decline') => {
    setBusy(what);
    setErr(null);
    try {
      await api.post(`/backup-offers/${offer.id}/${what}`, {}, newIdempotencyKey());
      await qc.invalidateQueries({ queryKey: ['my-deals'] });
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card className="border-brand-300">
      <div data-testid="offer-card" data-status={offer.status}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="font-semibold">{t('deal.offer.title')}</div>
            <Link to={`/lots/${offer.lotId}`} className="text-brand-700">
              {offer.lotTitle}
            </Link>
          </div>
          <Money tenge={offer.priceTenge} className="text-xl font-bold" />
        </div>
        {offer.status === 'SENT' ? (
          <>
            <p className="mt-2 text-sm text-slate-700">
              {t('deal.offer.text', { price: new Intl.NumberFormat('ru-RU').format(offer.priceTenge) + ' ₸' })}
            </p>
            <p className="mt-1 text-sm text-slate-600">
              {t('deal.offer.left')}: <Countdown to={offer.expiresAt} className="font-semibold" />
            </p>
            {err && (
              <div className="mt-2">
                <Alert tone="red">{err}</Alert>
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button loading={busy === 'accept'} onClick={() => void answer('accept')} data-testid="offer-accept">
                {t('deal.offer.accept', { price: new Intl.NumberFormat('ru-RU').format(offer.priceTenge) + ' ₸' })}
              </Button>
              <Button variant="secondary" loading={busy === 'decline'} onClick={() => void answer('decline')} data-testid="offer-decline">
                {t('deal.offer.decline')}
              </Button>
            </div>
            <p className="mt-1 text-xs text-slate-500">{t('deal.offer.declineHint')}</p>
          </>
        ) : (
          <p className="mt-2 text-sm text-slate-700" data-testid="offer-result">
            {t(`deal.offer.${offer.status === 'ACCEPTED' ? 'accepted' : offer.status === 'DECLINED' ? 'declined' : 'expired'}`)}{' '}
            {offer.newDealId && (
              <Link to={`/cabinet/deals/${offer.newDealId}`} className="text-brand-700">
                {t('deal.list.open')}
              </Link>
            )}
          </p>
        )}
      </div>
    </Card>
  );
}

/** «Сделки»: sales where the user is the seller or the buyer, and offers to buy as the runner-up. */
export function DealsPage() {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['my-deals', i18n.language], queryFn: () => api.get<MyDeals>(`/me/deals?lang=${currentLang()}`), refetchInterval: 5000 });
  const d = q.data;
  return (
    <div className="space-y-4">
      <PageTitle>{t('deal.list.title')}</PageTitle>
      {d && d.offers.length > 0 && (
        <div className="space-y-3">
          <h2 className="font-semibold">{t('deal.list.offersTitle')}</h2>
          {d.offers.map((o) => (
            <OfferCard key={o.id} offer={o} />
          ))}
        </div>
      )}
      {d && d.deals.length === 0 && d.offers.length === 0 && <Card>{t('deal.list.empty')}</Card>}
      <div className="grid gap-3 md:grid-cols-2" data-testid="my-deals">
        {(d?.deals ?? []).map((x) => (
          <Link key={x.id} to={`/cabinet/deals/${x.id}`} data-testid="deal-card" className="block rounded-xl border border-slate-200 bg-white p-4 hover:border-brand-400">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 font-medium">{x.lotTitle}</div>
              <Badge tone={dealTone(x.status)}>{t(dealStatusKey(x.status, x.category))}</Badge>
            </div>
            <div className="mt-1 text-sm text-slate-600">
              {t(x.role === 'SELLER' ? 'deal.list.roleSeller' : 'deal.list.roleBuyer')}
              {x.attemptNo > 1 && ` · ${t('deal.list.attempt')}`}
            </div>
            <div className="mt-2 text-sm">
              {t('deal.list.price')}: <Money tenge={x.priceTenge} className="font-semibold" />
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
