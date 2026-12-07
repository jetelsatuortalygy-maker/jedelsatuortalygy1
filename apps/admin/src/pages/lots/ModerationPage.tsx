import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { AssetKind, Badge, CategorySelect, Money, PageTitle, Table, Td, formatDateTime, useAssetSummary } from '@jso/ui';
import type { AssetCategory, SaleBasis } from '@jso/shared';
import { api } from '../../lib/api';

interface QueueRow {
  id: string;
  title: string;
  category: AssetCategory;
  city: string;
  attrs: Record<string, unknown>;
  proposedBaseTenge: number;
  submittedAt: string;
  ageHours: number;
  overdue: boolean;
  /** Stage 12: the basis of sale and the bank that sells (null — not a bank). */
  saleBasis?: SaleBasis;
  bank?: string | null;
}

export function ModerationPage() {
  const { t } = useTranslation();
  const summary = useAssetSummary();
  const [category, setCategory] = useState<AssetCategory | ''>('');
  const [bankOnly, setBankOnly] = useState(false);
  const qs = new URLSearchParams({ ...(category ? { category } : {}), ...(bankOnly ? { bankOnly: 'true' } : {}) });
  const q = useQuery({
    queryKey: ['admin', 'moderation', category, bankOnly],
    queryFn: () => api.get<QueueRow[]>(`/admin/moderation${qs.size ? `?${qs}` : ''}`),
    refetchInterval: 30_000,
  });
  return (
    <div>
      <PageTitle>{t('lots.admin.queue')}</PageTitle>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <CategorySelect className="max-w-xs" value={category} onChange={setCategory} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={bankOnly} onChange={(e) => setBankOnly(e.target.checked)} data-testid="moderation-bank-only" />
          {t('bank.admin.fromBanks')}
        </label>
      </div>
      <Table
        head={[
          t('lots.admin.card'),
          t('assets.ui.kind'),
          t('lots.seller.city'),
          t('lots.seller.base'),
          t('admin.orgs.submitted'),
          '',
        ]}
      >
        {(q.data ?? []).map((r) => (
          <tr key={r.id} className={r.overdue ? 'bg-red-50' : undefined} data-testid="moderation-row">
            <Td>
              <div className="font-medium">{r.title}</div>
              <div className="text-xs text-slate-500">{summary(r.category, r.attrs)}</div>
              {r.bank && (
                <div className="mt-1 flex flex-wrap items-center gap-1 text-xs">
                  <Badge tone="blue" icon="landmark">
                    {r.bank}
                  </Badge>
                  {r.saleBasis && r.saleBasis !== 'OWNER' && <span className="text-slate-600">{t(`bank.basis.${r.saleBasis}.title`)}</span>}
                </div>
              )}
            </Td>
            <Td className="whitespace-nowrap">
              <AssetKind category={r.category} />
            </Td>
            <Td>{r.city}</Td>
            <Td>
              <Money tenge={r.proposedBaseTenge} />
            </Td>
            <Td>
              <div className="whitespace-nowrap">{formatDateTime(r.submittedAt)}</div>
              {r.overdue ? (
                <Badge tone="red">{t('lots.admin.overdue', { h: 8 })}</Badge>
              ) : (
                <span className="text-xs text-slate-500">{t('lots.admin.waiting', { h: r.ageHours })}</span>
              )}
            </Td>
            <Td>
              <Link to={`/lots/${r.id}`} className="font-medium text-brand-700" data-testid="moderation-open">
                {t('lots.admin.review')} →
              </Link>
            </Td>
          </tr>
        ))}
      </Table>
      {q.data?.length === 0 && <p className="mt-3 text-sm text-slate-500">{t('common.empty')}</p>}
    </div>
  );
}
