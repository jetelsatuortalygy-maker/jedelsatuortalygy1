import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, Money, useCountdown, useMeta } from '@jso/ui';
import { formatAlmaty } from '@jso/shared';
import { api } from '../../lib/api';
import type { AuctionView, CatalogItem } from '../../lib/types';

const tone = {
  SCHEDULED: 'blue',
  WAIT_FIRST_BID: 'green',
  ACTIVE: 'green',
  PAUSED: 'yellow',
  FINISHED: 'gray',
  UNSOLD: 'gray',
  WITHDRAWN: 'red',
} as const;

export function AuctionBadge({ auction }: { auction: AuctionView | null }) {
  const { t } = useTranslation();
  if (!auction) return null;
  return <Badge tone={tone[auction.status]}>{t(`lots.auctionStatus.${auction.status}`)}</Badge>;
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

export function LotTile({ lot }: { lot: CatalogItem }) {
  const { t } = useTranslation();
  const a = lot.auction;
  return (
    <Link
      to={`/lots/${lot.id}`}
      className="group overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm hover:shadow-md"
      data-testid="lot-tile"
    >
      <div className="relative aspect-[4/3] bg-slate-100">
        {lot.cover ? (
          <img
            src={lot.cover.previewUrl ?? lot.cover.url}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-slate-400">
            {t('lots.card.noPhoto')}
          </div>
        )}
        <div className="absolute left-2 top-2">
          <AuctionBadge auction={a} />
        </div>
      </div>
      <div className="space-y-1 p-3">
        <div className="line-clamp-2 font-medium text-slate-900 group-hover:text-brand-700">{lot.title}</div>
        <div className="text-sm text-slate-600">
          {[
            lot.city,
            lot.rooms ? t('lots.card.rooms', { n: lot.rooms }) : null,
            lot.areaM2 ? t('lots.card.area', { v: lot.areaM2 }) : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
        <div className="flex items-end justify-between gap-2 pt-1">
          <div>
            <div className="text-xs text-slate-500">{t('lots.card.startPrice')}</div>
            <Money tenge={lot.startPriceTenge} className="text-lg font-semibold text-slate-900" />
          </div>
          {a && a.status === 'SCHEDULED' && (
            <div className="text-right text-xs text-slate-500">
              <div>{t('lots.card.startsAt', { when: formatAlmaty(a.startsAt) })}</div>
              <Countdown to={a.startsAt} className="font-medium text-brand-700" />
            </div>
          )}
        </div>
      </div>
    </Link>
  );
}
