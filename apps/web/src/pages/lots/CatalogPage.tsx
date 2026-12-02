import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button, Input, ScreenState, Select, Spinner, currentLang } from '@jso/ui';
import { CITIES } from '@jso/shared';
import { api } from '../../lib/api';
import type { CatalogItem } from '../../lib/types';
import { LotTile } from './parts';

export function Catalog() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [priceMin, setPriceMin] = useState(params.get('priceMin') ?? '');
  const [priceMax, setPriceMax] = useState(params.get('priceMax') ?? '');
  const filters = Object.fromEntries(
    ['city', 'rooms', 'priceMin', 'priceMax', 'status', 'page'].map((k) => [k, params.get(k) ?? '']),
  );
  const qs = new URLSearchParams({
    lang: currentLang(),
    ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
  });
  const q = useQuery({
    queryKey: ['catalog', qs.toString(), i18n.language],
    queryFn: () =>
      api.get<{ total: number; page: number; pageSize: number; items: CatalogItem[] }>(`/lots?${qs}`),
  });
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next, { replace: true });
  };
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1;
  const label = 'flex min-w-0 flex-col gap-1.5 text-label text-ink';
  return (
    <section className="mt-8 md:mt-10" id="catalog" aria-label={t('lots.catalog.title')}>
      <form
        onSubmit={(e) => e.preventDefault()}
        className="grid grid-cols-2 items-end gap-3 rounded-xl bg-white p-4 shadow-line md:grid-cols-3 md:p-5 xl:grid-cols-[1.2fr_1fr_1fr_1fr_1.1fr_auto] xl:gap-4"
      >
        <label className={label}>
          {t('lots.catalog.city')}
          <Select value={filters.city} onChange={(e) => set('city', e.target.value)} data-testid="f-city">
            <option value="">{t('lots.catalog.anyCity')}</option>
            {CITIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </label>
        <label className={label}>
          {t('lots.catalog.rooms')}
          <Select value={filters.rooms} onChange={(e) => set('rooms', e.target.value)}>
            <option value="">{t('lots.catalog.any')}</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {t('lots.card.rooms', { n })}
              </option>
            ))}
          </Select>
        </label>
        <label className={label}>
          {t('lots.catalog.priceFrom')}
          <Input
            inputMode="numeric"
            placeholder="0…"
            value={priceMin}
            onChange={(e) => setPriceMin(e.target.value.replace(/\D/g, ''))}
            onBlur={() => set('priceMin', priceMin)}
          />
        </label>
        <label className={label}>
          {t('lots.catalog.priceTo')}
          <Input
            inputMode="numeric"
            placeholder="∞…"
            value={priceMax}
            onChange={(e) => setPriceMax(e.target.value.replace(/\D/g, ''))}
            onBlur={() => set('priceMax', priceMax)}
          />
        </label>
        <label className={label}>
          {t('lots.catalog.status')}
          <Select value={filters.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">{t('lots.catalog.statusAll')}</option>
            {['SCHEDULED', 'RUNNING', 'FINISHED'].map((s) => (
              <option key={s} value={s}>
                {t(s === 'RUNNING' ? 'lots.auctionStatus.ACTIVE' : `lots.auctionStatus.${s}`)}
              </option>
            ))}
          </Select>
        </label>
        <Button
          variant="secondary"
          type="button"
          onClick={() => {
            setPriceMin('');
            setPriceMax('');
            setParams({}, { replace: true });
          }}
        >
          {t('lots.catalog.reset')}
        </Button>
      </form>
      <div className="mb-3 mt-6 flex min-h-6 items-center gap-2 md:mb-4 md:mt-10">
        {q.isLoading && <Spinner className="h-4 w-4" />}
        {q.data && (
          <span role="status" className="tnum text-[15px] font-medium text-ink-2">
            {t('lots.catalog.found', { n: q.data.total })}
          </span>
        )}
      </div>
      {q.isLoading && (
        <ul aria-busy="true" className="grid gap-4 md:grid-cols-2 md:gap-6 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <li key={i} className="overflow-hidden rounded-xl bg-white shadow-line">
              <div className="aspect-[4/3] bg-well" />
              <div className="space-y-3 p-5">
                <div className="h-5 w-3/4 rounded bg-well" />
                <div className="h-4 w-1/2 rounded bg-well" />
                <div className="h-10 rounded bg-well" />
              </div>
            </li>
          ))}
        </ul>
      )}
      {q.data?.items.length === 0 && (
        <ScreenState
          kind="empty"
          title={t('common.empty')}
          text={t('lots.catalog.empty')}
          action={
            <Button
              onClick={() => {
                setPriceMin('');
                setPriceMax('');
                setParams({}, { replace: true });
              }}
            >
              {t('lots.catalog.reset')}
            </Button>
          }
        />
      )}
      <ul className="grid gap-4 md:grid-cols-2 md:gap-6 xl:grid-cols-3" data-testid="catalog">
        {(q.data?.items ?? []).map((l) => (
          <li key={l.id} className="flex">
            <LotTile lot={l} />
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <nav className="mt-8 flex flex-wrap justify-center gap-1.5 text-sm" aria-label="pages">
          {Array.from({ length: pages }, (_, i) => i + 1).map((p) => (
            <button
              key={p}
              onClick={() => set('page', String(p))}
              aria-current={p === (q.data?.page ?? 1) ? 'page' : undefined}
              className={
                p === (q.data?.page ?? 1)
                  ? 'tnum min-h-10 min-w-10 rounded-md bg-seal px-3 font-medium text-white'
                  : 'tnum min-h-10 min-w-10 rounded-md bg-white px-3 font-medium text-ink shadow-btn-sec hover:bg-row-hover'
              }
            >
              {p}
            </button>
          ))}
        </nav>
      )}
    </section>
  );
}
