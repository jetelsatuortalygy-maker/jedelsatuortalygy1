import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AssetPlaceholder, Badge, Money, dutchNow, useAssetSummary, useCountdown, useMeta, useTicker } from '@jso/ui';
import { formatAlmaty } from '@jso/shared';
import { api } from '../../lib/api';
import type { AuctionView, CatalogItem, PublicFields } from '../../lib/types';

const tone = {
  SCHEDULED: 'blue',
  DUTCH: 'seal',
  READY: 'green',
  NO_QUORUM: 'gray',
  WAIT_FIRST_BID: 'seal',
  ACTIVE: 'seal',
  PAUSED: 'yellow',
  FINISHED: 'green',
  UNSOLD: 'gray',
  WITHDRAWN: 'red',
} as const;
const icon = {
  SCHEDULED: 'calendar',
  DUTCH: 'activity',
  READY: 'users',
  NO_QUORUM: 'ban',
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
 * Stage 12: «Продаёт банк» with the bank's name (public), and the basis of sale («Залоговое имущество»). Any other
 * seller stays anonymous: the server sends `seller: null`.
 */
export function BankMark({ lot, className }: { lot: Pick<PublicFields, 'seller' | 'saleBasis'>; className?: string }) {
  const { t } = useTranslation();
  if (lot.seller?.kind !== 'BANK' && (!lot.saleBasis || lot.saleBasis === 'OWNER')) return null;
  return (
    <div className={className} data-testid="bank-mark">
      {lot.seller?.kind === 'BANK' && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="blue" icon="landmark">
            <span data-testid="bank-badge">{t('bank.badge')}</span>
          </Badge>
          <span className="text-sm font-medium text-ink" data-testid="bank-name">
            {lot.seller.name}
          </span>
        </div>
      )}
      {lot.saleBasis && lot.saleBasis !== 'OWNER' && (
        <div className="mt-1 text-sm text-ink-2" data-testid="lot-basis">
          {t(`bank.basis.${lot.saleBasis}.title`)}
        </div>
      )}
    </div>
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
        <BankMark lot={lot} className="mt-2" />
        {facts && <div className="mt-1 text-sm leading-5 text-ink-2" data-testid="lot-facts">{facts}</div>}
        {(lot.city || lot.addressPublic) && (
          <div className="mt-0.5 text-sm leading-5 text-ink-3">{[lot.city, lot.addressPublic].filter(Boolean).join(' · ')}</div>
        )}
        <dl className="j-money mt-4">
          {a?.status === 'DUTCH' && !a.dutchFixed && a.dutch ? (
            <DutchTilePrice auction={a} />
          ) : a?.dutchFixed && (a.status === 'DUTCH' || a.status === 'READY') ? (
            <div>
              <dt>{t('dutch.tileFixed')}</dt>
              <dd className="text-xl leading-7">
                <Money tenge={a.dutchFixed.priceTenge} />
              </dd>
            </div>
          ) : (
            <div>
              <dt>{t(a?.dutch ? 'dutch.minPrice' : 'lots.card.startPrice')}</dt>
              <dd className="text-xl leading-7">
                <Money tenge={lot.startPriceTenge} />
              </dd>
            </div>
          )}
          <div>
            <dt>{t('lots.card.deposit')}</dt>
            <dd>
              <Money tiyn={lot.depositTiyn} />
            </dd>
          </div>
        </dl>
      </div>
      {a && (a.status === 'SCHEDULED' || a.status === 'READY') && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-paper px-5 py-3 text-sm shadow-[inset_0_1px_0_rgba(18,26,43,.07)]">
          {a.status === 'SCHEDULED' && a.dutch && Date.parse(a.dutch.startsAt) > Date.now() ? (
            <>
              <span className="text-ink-2">{t('dutch.startsIn')}</span>
              <span className="text-right">
                <Countdown to={a.dutch.startsAt} className="tnum font-semibold text-ink" />
                <span className="block text-xs text-ink-3">{formatAlmaty(a.dutch.startsAt)}</span>
              </span>
            </>
          ) : (
            <>
              <span className="text-ink-2">{t(a.status === 'READY' ? 'dutch.sessionIn' : 'lots.card.startsIn')}</span>
              <span className="text-right">
                <Countdown to={a.startsAt} className="tnum font-semibold text-ink" />
                <span className="block text-xs text-ink-3">{t('lots.card.startsAt', { when: formatAlmaty(a.startsAt) })}</span>
              </span>
            </>
          )}
          {a.status === 'SCHEDULED' && a.admittedCount !== null && (
            <span className="w-full text-xs text-ink-3" data-testid="tile-quorum">
              {t('dutch.quorum', { n: a.admittedCount, min: a.quorumMin })} · {t('dutch.admissionUntil', { when: formatAlmaty(a.admissionClosesAt) })}
            </span>
          )}
        </div>
      )}
      {a && a.status === 'DUTCH' && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-paper px-5 py-3 text-sm shadow-[inset_0_1px_0_rgba(18,26,43,.07)]">
          <span className="font-medium text-ink" data-testid="tile-quorum">
            {t('dutch.quorum', { n: a.admittedCount ?? 0, min: a.quorumMin })}
          </span>
          <span className="text-xs text-ink-3">{t('dutch.admissionUntil', { when: formatAlmaty(a.admissionClosesAt) })}</span>
        </div>
      )}
    </Link>
  );
}

/** The descent price of a catalog tile, live: the same function as the server, corrected by the /meta clock skew. */
function DutchTilePrice({ auction }: { auction: AuctionView }) {
  const { t } = useTranslation();
  const meta = useMeta(api);
  const now = useTicker(1000) + (meta.data?.skewMs ?? 0);
  const p = dutchNow(auction, now);
  if (!p) return null;
  return (
    <div>
      <dt>
        {t('dutch.priceNow')}
        <span className="block text-xs font-normal text-seal" data-testid="tile-discount">
          {t('dutch.discount', { pct: String(p.discountBp / 100).replace('.', ',') })}
        </span>
      </dt>
      <dd className="text-xl leading-7" data-testid="tile-dutch-price">
        <Money tenge={p.priceTenge} />
      </dd>
    </div>
  );
}
