import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button, Input, Select, Spinner, currentLang } from '@jso/ui';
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
  return (
    <section className="space-y-4" id="catalog">
      <h2 className="text-xl font-semibold">{t('lots.catalog.title')}</h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Select
          value={filters.city}
          onChange={(e) => set('city', e.target.value)}
          aria-label={t('lots.catalog.city')}
          data-testid="f-city"
        >
          <option value="">{t('lots.catalog.anyCity')}</option>
          {CITIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Select>
        <Select
          value={filters.rooms}
          onChange={(e) => set('rooms', e.target.value)}
          aria-label={t('lots.catalog.rooms')}
        >
          <option value="">
            {t('lots.catalog.rooms')}: {t('lots.catalog.any')}
          </option>
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {t('lots.card.rooms', { n })}
            </option>
          ))}
        </Select>
        <Input
          inputMode="numeric"
          placeholder={t('lots.catalog.priceFrom')}
          value={priceMin}
          onChange={(e) => setPriceMin(e.target.value.replace(/\D/g, ''))}
          onBlur={() => set('priceMin', priceMin)}
        />
        <Input
          inputMode="numeric"
          placeholder={t('lots.catalog.priceTo')}
          value={priceMax}
          onChange={(e) => setPriceMax(e.target.value.replace(/\D/g, ''))}
          onBlur={() => set('priceMax', priceMax)}
        />
        <Select
          value={filters.status}
          onChange={(e) => set('status', e.target.value)}
          aria-label={t('lots.catalog.status')}
        >
          <option value="">{t('lots.catalog.statusAll')}</option>
          {['SCHEDULED', 'RUNNING', 'FINISHED'].map((s) => (
            <option key={s} value={s}>
              {t(s === 'RUNNING' ? 'lots.auctionStatus.ACTIVE' : `lots.auctionStatus.${s}`)}
            </option>
          ))}
        </Select>
        <Button
          variant="secondary"
          onClick={() => {
            setPriceMin('');
            setPriceMax('');
            setParams({}, { replace: true });
          }}
        >
          {t('lots.catalog.reset')}
        </Button>
      </div>
      {q.isLoading && <Spinner className="mx-auto h-8 w-8" />}
      {q.data && <p className="text-sm text-slate-500">{t('lots.catalog.found', { n: q.data.total })}</p>}
      {q.data?.items.length === 0 && (
        <p className="rounded-lg bg-white p-6 text-center text-slate-600">{t('lots.catalog.empty')}</p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="catalog">
        {(q.data?.items ?? []).map((l) => (
          <LotTile key={l.id} lot={l} />
        ))}
      </div>
      {pages > 1 && (
        <div className="flex justify-center gap-2 text-sm">
          {Array.from({ length: pages }, (_, i) => i + 1).map((p) => (
            <button
              key={p}
              onClick={() => set('page', String(p))}
              className={
                p === (q.data?.page ?? 1)
                  ? 'rounded bg-brand-600 px-3 py-1 text-white'
                  : 'rounded border px-3 py-1'
              }
            >
              {p}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
