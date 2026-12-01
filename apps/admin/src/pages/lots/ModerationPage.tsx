import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, Money, PageTitle, Table, Td, formatDateTime } from '@jso/ui';
import { api } from '../../lib/api';

interface QueueRow {
  id: string;
  title: string;
  city: string;
  rooms: number;
  proposedBaseTenge: number;
  submittedAt: string;
  ageHours: number;
  overdue: boolean;
}

export function ModerationPage() {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['admin', 'moderation'],
    queryFn: () => api.get<QueueRow[]>('/admin/moderation'),
    refetchInterval: 30_000,
  });
  return (
    <div>
      <PageTitle>{t('lots.admin.queue')}</PageTitle>
      <Table
        head={[
          t('lots.admin.card'),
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
              <div className="text-xs text-slate-500">{t('lots.card.rooms', { n: r.rooms })}</div>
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
