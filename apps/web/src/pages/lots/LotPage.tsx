import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Card, Money, Spinner, currentLang } from '@jso/ui';
import { formatAlmaty, formatTenge } from '@jso/shared';
import { api } from '../../lib/api';
import type { LotCard } from '../../lib/types';
import { AuctionBadge, Countdown } from './parts';
import { NotFoundPage } from '../NotFoundPage';

interface Rules {
  pricing: { startPriceBp: number; bidStepBp: number; depositBp: number };
  deadlines: { bidTimerSeconds: number };
}

export function LotPage() {
  const { id } = useParams();
  const { t, i18n } = useTranslation();
  const lot = useQuery({
    queryKey: ['lot', id, i18n.language],
    queryFn: () => api.get<LotCard>(`/lots/${id}?lang=${currentLang()}`),
    retry: false,
  });
  const rules = useQuery({ queryKey: ['rules'], queryFn: () => api.get<Rules>('/rules') });
  const [photo, setPhoto] = useState(0);
  if (lot.isLoading) return <Spinner className="mx-auto mt-10 h-8 w-8" />;
  if (!lot.data) return <NotFoundPage />;
  const l = lot.data;
  const a = l.auction;
  const pct = (bp: number) => String(bp / 100).replace('.', ',');
  const specs = [
    [t('lots.page.address'), [l.city, l.addressPublic].filter(Boolean).join(', ')],
    [t('lots.page.area'), l.areaM2 ? t('lots.card.area', { v: l.areaM2 }) : null],
    [t('lots.catalog.rooms'), l.rooms],
    [
      t('lots.page.floor'),
      l.floor !== null && l.floorsTotal
        ? t('lots.card.floorOf', { floor: l.floor, total: l.floorsTotal })
        : l.floor,
    ],
  ].filter(([, v]) => v !== null && v !== '');
  return (
    <div className="space-y-4">
      <Link to="/" className="text-sm text-brand-700">
        ← {t('lots.page.back')}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h1 className="text-2xl font-semibold" data-testid="lot-title">
          {l.title}
        </h1>
        <AuctionBadge auction={a} />
      </div>
      {l.status === 'WITHDRAWN' && <Alert tone="red">{t('lots.page.withdrawn')}</Alert>}
      <div className="grid gap-4 lg:grid-cols-3 [&>*]:min-w-0">
        <div className="space-y-4 lg:col-span-2">
          <div className="overflow-hidden rounded-xl bg-slate-100">
            {l.photos.length ? (
              <img
                src={l.photos[photo]?.url}
                alt=""
                className="aspect-[4/3] w-full object-cover"
                data-testid="lot-photo"
              />
            ) : (
              <div className="flex aspect-[4/3] items-center justify-center text-slate-400">
                {t('lots.card.noPhoto')}
              </div>
            )}
          </div>
          {l.photos.length > 1 && (
            <div className="flex gap-2 overflow-x-auto">
              {l.photos.map((p, i) => (
                <button
                  key={p.id}
                  onClick={() => setPhoto(i)}
                  className={
                    i === photo ? 'shrink-0 rounded ring-2 ring-brand-600' : 'shrink-0 rounded opacity-70'
                  }
                >
                  <img src={p.previewUrl ?? p.url} alt="" className="h-16 w-24 rounded object-cover" />
                </button>
              ))}
            </div>
          )}
          <Card>
            <h2 className="mb-2 font-semibold">{t('lots.page.specs')}</h2>
            <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
              {specs.map(([k, v]) => (
                <div key={String(k)} className="flex justify-between gap-2 border-b border-slate-100 pb-1">
                  <dt className="text-slate-500">{k}</dt>
                  <dd className="text-right font-medium">{v}</dd>
                </div>
              ))}
            </dl>
          </Card>
          <Card>
            <h2 className="mb-2 font-semibold">{t('lots.page.about')}</h2>
            <p className="whitespace-pre-line text-slate-700">{l.description}</p>
          </Card>
        </div>
        <div className="space-y-4">
          <Card>
            <div className="text-sm text-slate-500">{t('lots.card.startPrice')}</div>
            <Money tenge={l.startPriceTenge} className="text-3xl font-bold text-slate-900" />
            <div className="mt-3 text-sm text-slate-500">{t('lots.card.deposit')}</div>
            <Money tiyn={l.depositTiyn} className="text-xl font-semibold" />
            {a && (
              <dl className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">{t('lots.page.start')}</dt>
                  <dd className="text-right font-medium" data-testid="lot-starts">
                    {formatAlmaty(a.startsAt)}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">{t('lots.page.firstBidDeadline')}</dt>
                  <dd className="text-right font-medium">{formatAlmaty(a.firstBidDeadlineAt)}</dd>
                </div>
                <p className="text-right text-xs text-slate-400">{t('lots.page.almaty')}</p>
                {a.status === 'SCHEDULED' && (
                  <div className="rounded-lg bg-brand-50 p-3 text-center">
                    <div className="text-xs text-slate-500">{t('lots.card.startsIn')}</div>
                    <Countdown to={a.startsAt} className="text-lg font-semibold text-brand-700" />
                  </div>
                )}
              </dl>
            )}
            {a && a.status !== 'WITHDRAWN' && (
              <Link
                to={`/lots/${l.id}/auction`}
                className={
                  ['WAIT_FIRST_BID', 'ACTIVE', 'PAUSED'].includes(a.status)
                    ? 'mt-4 block rounded-lg bg-green-600 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-green-700'
                    : 'mt-4 block rounded-lg border border-slate-300 px-4 py-2.5 text-center text-sm font-medium text-slate-700 hover:bg-slate-50'
                }
                data-testid="open-auction"
              >
                {t('auction.page.openAuction')}
              </Link>
            )}
            {a?.status === 'SCHEDULED' && l.status === 'PUBLISHED' && (
              <Link
                to={`/lots/${l.id}/participate`}
                className="mt-4 block rounded-lg bg-brand-600 px-4 py-2.5 text-center text-sm font-medium text-white hover:bg-brand-700"
                data-testid="participate"
              >
                {t('wallet.participate.participate')}
              </Link>
            )}
          </Card>
          {rules.data && (
            <Card>
              <h2 className="mb-2 font-semibold">{t('lots.page.conditions')}</h2>
              <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
                <li>
                  {t('lots.page.baseNote', {
                    pct: pct(rules.data.pricing.startPriceBp),
                    base: formatTenge(BigInt(l.approvedBaseTenge)),
                  })}
                </li>
                <li>{t('lots.page.depositNote')}</li>
                <li>
                  {t('lots.page.stepNote', {
                    pct: pct(rules.data.pricing.bidStepBp),
                    sec: rules.data.deadlines.bidTimerSeconds,
                  })}
                </li>
                <li>{t('common.buyerFeeZero')}</li>
              </ul>
              <Link to="/rules" className="mt-2 inline-block text-sm text-brand-700">
                {t('common.nav.rules')} →
              </Link>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
