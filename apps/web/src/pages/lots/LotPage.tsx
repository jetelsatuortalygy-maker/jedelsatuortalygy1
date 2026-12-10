import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, AssetFacts, AssetPlaceholder, Icon, Money, Spinner, currentLang, useAuctionLive } from '@jso/ui';
import { formatAlmaty, formatTenge } from '@jso/shared';
import { api } from '../../lib/api';
import type { LotCard } from '../../lib/types';
import { AuctionBadge, BankMark, Countdown } from './parts';
import { NotFoundPage } from '../NotFoundPage';
import { DutchPanel, isPreSession } from '../auction/DutchPanel';
import { advanceFixed, useRules } from '../../lib/rules';

export function LotPage() {
  const { id } = useParams();
  const { t, i18n } = useTranslation();
  const lot = useQuery({
    queryKey: ['lot', id, i18n.language],
    queryFn: () => api.get<LotCard>(`/lots/${id}?lang=${currentLang()}`),
    retry: false,
  });
  const rules = useRules();
  const [photo, setPhoto] = useState(0);
  // The descent price, «Заявок X из Y» and the phase change live (sockets); the card itself is static.
  const liveAuction = useAuctionLive(api, lot.data?.auction?.id, currentLang());
  if (lot.isLoading) return <Spinner className="mx-auto mt-10 h-8 w-8" />;
  if (!lot.data) return <NotFoundPage />;
  const l = lot.data;
  const snap = liveAuction.snapshot;
  const a = l.auction && snap ? { ...l.auction, status: snap.status } : l.auction;
  const preSession = !!snap && isPreSession(snap.status);
  const pct = (bp: number) => String(bp / 100).replace('.', ',');
  const place = [l.city, l.addressPublic].filter(Boolean).join(', ');
  const live = a && ['WAIT_FIRST_BID', 'ACTIVE', 'PAUSED'].includes(a.status);
  return (
    <div className="xl:px-12">
      <Link to="/" className="inline-flex items-center gap-1.5 text-sm font-medium text-seal hover:underline">
        <Icon name="arrowLeft" size={16} />
        {t('lots.page.back')}
      </Link>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <h1 className="min-w-0 text-[26px] font-semibold leading-[34px] tracking-[-0.015em] text-ink md:text-h1" data-testid="lot-title">
          {l.title}
        </h1>
        <AuctionBadge auction={a} />
      </div>
      <p className="mt-1 text-[15px] text-ink-3">
        <span className="font-medium text-seal" data-testid="lot-kind">{t(`assets.category.${l.category}.one`)}</span>
        {place && ` · ${place}`}
      </p>
      <BankMark lot={l} className="mt-2" />
      {l.status === 'WITHDRAWN' && (
        <div className="mt-4">
          <Alert tone="red">{t('lots.page.withdrawn')}</Alert>
        </div>
      )}
      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px] xl:gap-10 [&>*]:min-w-0">
        <div className="space-y-6">
          <div className="overflow-hidden rounded-xl bg-photo">
            {l.photos.length ? (
              <img src={l.photos[photo]?.url} alt="" className="aspect-[4/3] w-full object-cover" data-testid="lot-photo" />
            ) : (
              <AssetPlaceholder category={l.category} className="aspect-[4/3]" caption={t('assets.ui.noPhotos')} />
            )}
          </div>
          {l.photos.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {l.photos.map((p, i) => (
                <button
                  key={p.id}
                  onClick={() => setPhoto(i)}
                  aria-pressed={i === photo}
                  className={
                    i === photo
                      ? 'shrink-0 rounded-md shadow-[0_0_0_2px_#1E4A9C]'
                      : 'shrink-0 rounded-md opacity-80 hover:opacity-100'
                  }
                >
                  <img src={p.previewUrl ?? p.url} alt="" className="h-16 w-24 rounded-md object-cover" />
                </button>
              ))}
            </div>
          )}
          <section className="rounded-xl bg-white p-5 shadow-line md:p-6">
            <h2 className="mb-3 text-h4 text-ink">{t('lots.page.specs')}</h2>
            <AssetFacts
              category={l.category}
              attrs={l.attrs}
              extra={[
                [t('assets.ui.kind'), t(`assets.category.${l.category}.one`)],
                ...(place ? ([[t('lots.page.address'), place]] as Array<[string, string]>) : []),
              ]}
            />
          </section>
          <section className="rounded-xl bg-white p-5 shadow-line md:p-6">
            <h2 className="mb-2 text-h4 text-ink">{t('lots.page.about')}</h2>
            <p className="whitespace-pre-line text-body text-ink-2">{l.description}</p>
          </section>
        </div>
        <aside className="lg:sticky lg:top-24 lg:self-start">
          {preSession && snap && (
            <div className="mb-4">
              <DutchPanel s={snap} skewMs={liveAuction.skewMs} apply={liveAuction.apply} depositTiyn={l.depositTiyn} lotOpen={l.status === 'PUBLISHED'} />
            </div>
          )}
          <section aria-labelledby="terms-h" className="rounded-xl bg-white p-5 shadow-line md:p-7">
            <h2 id="terms-h" className="text-h4 text-ink">
              {t('lots.page.conditions')}
            </h2>
            <div className="mt-4">
              <div className="text-sm text-ink-2">{t(a?.dutch ? 'dutch.minPrice' : 'lots.card.startPrice')}</div>
              <Money tenge={l.startPriceTenge} className="block text-[32px] font-semibold leading-10 tracking-[-0.02em] text-ink md:text-display" />
              {rules.data && (
                <div className="mt-1 text-[13px] leading-[18px] text-ink-3">
                  {pct(rules.data.pricing.startPriceBp)}% · {formatTenge(BigInt(l.approvedBaseTenge))}
                </div>
              )}
            </div>
            <dl className="j-money mt-5">
              <div>
                <dt>{t('lots.card.deposit')}</dt>
                <dd>
                  <Money tiyn={l.depositTiyn} />
                </dd>
              </div>
              {a && (
                <>
                  {a.admissionClosesAt && (
                    <div>
                      <dt>{t('dutch.admin.admissionCloses')}</dt>
                      <dd data-testid="lot-admission-closes">{formatAlmaty(a.admissionClosesAt)}</dd>
                    </div>
                  )}
                  <div>
                    <dt>{t('lots.page.start')}</dt>
                    <dd data-testid="lot-starts">
                      {formatAlmaty(a.startsAt)}
                      <span className="block text-xs font-normal text-ink-3">{t('ds.almaty')}</span>
                    </dd>
                  </div>
                  <div>
                    <dt>{t('lots.page.firstBidDeadline')}</dt>
                    <dd>{formatAlmaty(a.firstBidDeadlineAt)}</dd>
                  </div>
                </>
              )}
            </dl>
            {a?.status === 'SCHEDULED' && !preSession && (
              <div role="timer" className="mt-5 rounded-xl bg-paper px-4 py-3">
                <div className="text-xs font-medium text-ink-3">{t('lots.card.startsIn')}</div>
                <Countdown to={a.startsAt} className="tnum mt-0.5 block text-2xl font-semibold leading-8 text-ink" />
              </div>
            )}
            {a?.status === 'SCHEDULED' && l.status === 'PUBLISHED' && !preSession && (
              <Link
                to={`/lots/${l.id}/participate`}
                className="mt-5 flex min-h-btn-lg items-center justify-center rounded-md bg-seal px-6 text-base font-semibold text-white hover:bg-seal-hover"
                data-testid="participate"
              >
                {t('wallet.participate.participate')}
              </Link>
            )}
            {a && a.status !== 'WITHDRAWN' && (
              <Link
                to={`/lots/${l.id}/auction`}
                className={
                  live
                    ? 'mt-3 flex min-h-btn-lg items-center justify-center gap-2 rounded-md bg-seal px-6 text-base font-semibold text-white hover:bg-seal-hover'
                    : 'mt-3 flex min-h-btn items-center justify-center gap-2 rounded-md bg-white px-5 text-btn text-ink shadow-btn-sec hover:bg-row-hover'
                }
                data-testid="open-auction"
              >
                <Icon name={live ? 'play' : 'gavel'} size={18} />
                {t('auction.page.openAuction')}
              </Link>
            )}
          </section>
          {rules.data && (
            <section className="mt-4 rounded-xl bg-white p-5 shadow-line md:p-6">
              <ul className="space-y-2.5 text-sm leading-5 text-ink-2">
                {[
                  t('lots.page.baseNote', {
                    pct: pct(rules.data.pricing.startPriceBp),
                    base: formatTenge(BigInt(l.approvedBaseTenge)),
                  }),
                  // Stage 16 (docs/09 §3.1): a fixed advance counted towards the price.
                  advanceFixed(rules.data)
                    ? t('pt.advance.counted')
                    : a?.dutch
                      ? t('dutch.depositNote', { amount: formatTenge(BigInt(l.startPriceTenge)) })
                      : t('lots.page.depositNote'),
                  t('lots.page.stepNote', {
                    pct: pct(rules.data.pricing.bidStepBp),
                    sec: rules.data.deadlines.bidTimerSeconds,
                  }),
                  t('common.buyerFeeZero'),
                ].map((x) => (
                  <li key={x} className="flex gap-2.5">
                    <Icon name="check" size={16} className="mt-0.5 shrink-0 text-ok" />
                    <span>{x}</span>
                  </li>
                ))}
              </ul>
              <Link to="/rules" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-seal hover:underline">
                {t('ds.footer.auctionRules')}
                <Icon name="arrowRight" size={14} />
              </Link>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
