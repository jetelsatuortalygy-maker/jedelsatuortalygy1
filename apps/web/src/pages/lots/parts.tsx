import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AssetPlaceholder, Badge, Money, useAssetSummary, useCountdown, useMeta } from '@jso/ui';
import { formatAlmaty } from '@jso/shared';
import { api } from '../../lib/api';
import type { AuctionView, CatalogItem } from '../../lib/types';

const tone = {
  SCHEDULED: 'blue',
  WAIT_FIRST_BID: 'seal',
  ACTIVE: 'seal',
  PAUSED: 'yellow',
  FINISHED: 'green',
  UNSOLD: 'gray',
  WITHDRAWN: 'red',
} as const;
const icon = {
  SCHEDULED: 'calendar',
  WAIT_FIRST_BID: 'play',
  ACTIVE: 'play',
  PAUSED: 'pause',
  FINISHED: 'flag',
  UNSOLD: 'dot',
  WITHDRAWN: 'xCircle',
} as const;

export function AuctionBadge({ auction }: { auction: AuctionView | null }) {
  const { t } = useTranslation();
  if (!auction) return null;
  return (
    <Badge tone={tone[auction.status]} icon={icon[auction.status]}>
      {t(`lots.auctionStatus.${auction.status}`)}
    </Badge>
  );
}

/** «До старта: 1 д 02 ч 15 мин 07 с» — server time corrected by the /meta clock skew. */
export function Countdown({ to, className }: { to: string; className?: string }) {
  const { t } = useTranslation();
  const meta = useMeta(api);
  const c = useCountdown(to, meta.data?.skewMs ?? 0);
  if (!c) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    <span className={className} data-testid="countdown">
      {c.days > 0 && `${c.days} ${t('lots.card.d')} `}
      {pad(c.hours)} {t('lots.card.h')} {pad(c.minutes)} {t('lots.card.m')} {pad(c.seconds)}{' '}
      {t('lots.card.s')}
    </span>
  );
}

/**
 * Lot card (design ApartmentCard): photo 4:3 (or the kind's icon when there is no photo) with the status, the kind,
 * title, short facts of the kind and the place, money rows, bottom plate.
 */
export function LotTile({ lot }: { lot: CatalogItem }) {
  const { t } = useTranslation();
  const summary = useAssetSummary();
  const a = lot.auction;
  const facts = summary(lot.category, lot.attrs);
  return (
    <Link
      to={`/lots/${lot.id}`}
      className="group flex w-full flex-col overflow-hidden rounded-xl border border-line bg-white transition-colors duration-pop hover:border-line-hover"
      data-testid="lot-tile"
    >
      <div className="relative aspect-[4/3] bg-photo">
        {lot.cover ? (
          <img src={lot.cover.previewUrl ?? lot.cover.url} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <AssetPlaceholder category={lot.category} />
        )}
        <div className="absolute left-3 top-3 max-w-[calc(100%-24px)]">
          <AuctionBadge auction={a} />
        </div>
      </div>
      <div className="flex flex-1 flex-col px-5 pb-5 pt-4">
        <div className="text-xs font-medium uppercase tracking-[0.04em] text-seal" data-testid="lot-kind">
          {t(`assets.category.${lot.category}.one`)}
        </div>
        <div className="mt-0.5 text-h4 text-ink group-hover:text-seal">{lot.title}</div>
        {facts && <div className="mt-1 text-sm leading-5 text-ink-2" data-testid="lot-facts">{facts}</div>}
        {(lot.city || lot.addressPublic) && (
          <div className="mt-0.5 text-sm leading-5 text-ink-3">{[lot.city, lot.addressPublic].filter(Boolean).join(' · ')}</div>
        )}
        <dl className="j-money mt-4">
          <div>
            <dt>{t('lots.card.startPrice')}</dt>
            <dd className="text-xl leading-7">
              <Money tenge={lot.startPriceTenge} />
            </dd>
          </div>
          <div>
            <dt>{t('lots.card.deposit')}</dt>
            <dd>
              <Money tiyn={lot.depositTiyn} />
            </dd>
          </div>
        </dl>
      </div>
      {a && a.status === 'SCHEDULED' && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-paper px-5 py-3 text-sm shadow-[inset_0_1px_0_rgba(18,26,43,.07)]">
          <span className="text-ink-2">{t('lots.card.startsIn')}</span>
          <span className="text-right">
            <Countdown to={a.startsAt} className="tnum font-semibold text-ink" />
            <span className="block text-xs text-ink-3">{t('lots.card.startsAt', { when: formatAlmaty(a.startsAt) })}</span>
          </span>
        </div>
      )}
    </Link>
  );
}
