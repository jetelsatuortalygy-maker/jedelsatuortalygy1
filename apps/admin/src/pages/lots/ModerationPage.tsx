import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { AssetKind, Badge, CategorySelect, Money, PageTitle, Table, Td, formatDateTime, useAssetSummary } from '@jso/ui';
import type { AssetCategory } from '@jso/shared';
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
}

export function ModerationPage() {
  const { t } = useTranslation();
  const summary = useAssetSummary();
  const [category, setCategory] = useState<AssetCategory | ''>('');
  const q = useQuery({
    queryKey: ['admin', 'moderation', category],
    queryFn: () => api.get<QueueRow[]>(`/admin/moderation${category ? `?category=${category}` : ''}`),
    refetchInterval: 30_000,
  });
  return (
    <div>
      <PageTitle>{t('lots.admin.queue')}</PageTitle>
      <div className="mb-3">
        <CategorySelect className="max-w-xs" value={category} onChange={setCategory} />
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
