import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AssetKind, Badge, CategorySelect, Input, Money, PageTitle, Select, Table, Td, formatDateTime, useAssetSummary } from '@jso/ui';
import { LOT_STATUSES, type AssetCategory } from '@jso/shared';
import { api } from '../../lib/api';
import { lotTone, type AdminLotRow } from './types';

export function LotsPage() {
  const { t } = useTranslation();
  const [status, setStatus] = useState('');
  const [city, setCity] = useState('');
  const [category, setCategory] = useState<AssetCategory | ''>('');
  const summary = useAssetSummary();
  const qs = new URLSearchParams({
    ...(status ? { status } : {}),
    ...(category ? { category } : {}),
    ...(city.trim() ? { city: city.trim() } : {}),
  });
  const q = useQuery({
    queryKey: ['admin', 'lots', qs.toString()],
    queryFn: () => api.get<AdminLotRow[]>(`/admin/lots?${qs}`),
  });
  return (
    <div>
      <PageTitle>{t('admin.menu.lots')}</PageTitle>
      <div className="mb-3 flex flex-wrap gap-2">
        <Select className="max-w-xs" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('admin.common.all')}</option>
          {LOT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`lots.lotStatus.${s}`)}
            </option>
          ))}
        </Select>
        <CategorySelect className="max-w-xs" value={category} onChange={setCategory} />
        <Input
          className="max-w-xs"
          placeholder={t('lots.seller.city')}
          value={city}
          onChange={(e) => setCity(e.target.value)}
        />
      </div>
      <Table
        head={[
          t('lots.admin.card'),
          t('assets.ui.kind'),
          t('lots.admin.seller'),
          t('auth.cabinet.status'),
          t('lots.card.startPrice'),
          t('lots.page.start'),
        ]}
      >
        {(q.data ?? []).map((l) => (
          <tr key={l.id}>
            <Td>
              <Link to={`/lots/${l.id}`} className="font-medium text-brand-700">
                {l.title}
              </Link>
              <div className="text-xs text-slate-500">{[l.city, summary(l.category, l.attrs)].filter(Boolean).join(' · ')}</div>
            </Td>
            <Td className="whitespace-nowrap">
              <AssetKind category={l.category} />
            </Td>
            <Td>
              {l.sellerName}
              {l.bank && (
                <div className="mt-1">
                  <Badge tone="blue" icon="landmark">
                    {l.bank}
                  </Badge>
                </div>
              )}
            </Td>
            <Td>
              <Badge tone={lotTone(l.status)}>{t(`lots.lotStatus.${l.status}`)}</Badge>
              {l.withdrawRequestedAt && l.status === 'PUBLISHED' && (
                <div className="mt-1">
                  <Badge tone="yellow">{t('lots.admin.withdrawPending')}</Badge>
                </div>
              )}
            </Td>
            <Td>
              {l.startPriceTenge ? (
                <Money tenge={l.startPriceTenge} />
              ) : (
                <Money tenge={l.proposedBaseTenge} className="text-slate-500" />
              )}
            </Td>
            <Td className="whitespace-nowrap">{l.auction ? formatDateTime(l.auction.startsAt) : '—'}</Td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
