import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, PageTitle, Select, Table, Td, formatDateTime } from '@jso/ui';
import { api } from '../lib/api';

interface VerificationRow {
  id: string;
  kind: string;
  provider: string;
  status: string;
  errorCode: string | null;
  attempts: number;
  responsesCount: number;
  userId: string | null;
  maskedSubject: string | null;
  createdAt: string;
  completedAt: string | null;
}

const tone = (s: string) =>
  s === 'VERIFIED' ? 'green' : s === 'REJECTED' ? 'red' : s === 'RETRY' ? 'yellow' : 'blue';

export function VerificationsPage() {
  const { t } = useTranslation();
  const [status, setStatus] = useState('');
  const q = useQuery({
    queryKey: ['admin', 'verifications', status],
    queryFn: () => api.get<VerificationRow[]>(`/admin/verifications${status ? `?status=${status}` : ''}`),
  });
  return (
    <div>
      <PageTitle>{t('admin.menu.verifications')}</PageTitle>
      <Select className="mb-3 max-w-xs" value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">{t('admin.common.all')}</option>
        {['PENDING', 'VERIFIED', 'REJECTED', 'RETRY'].map((s) => (
          <option key={s} value={s}>
            {t(`auth.status.verification.${s}`)}
          </option>
        ))}
      </Select>
      <Table
        head={[
          t('admin.common.created'),
          t('admin.verif.kind'),
          'ИИН/БИН',
          t('admin.verif.provider'),
          t('auth.cabinet.status'),
          t('admin.verif.error'),
          t('admin.verif.responses'),
        ]}
      >
        {(q.data ?? []).map((v) => (
          <tr key={v.id}>
            <Td className="whitespace-nowrap">{formatDateTime(v.createdAt)}</Td>
            <Td>{v.kind}</Td>
            <Td className="font-mono">
              {v.userId ? (
                <Link className="text-brand-700" to={`/users/${v.userId}`}>
                  {v.maskedSubject ?? '—'}
                </Link>
              ) : (
                (v.maskedSubject ?? '—')
              )}
            </Td>
            <Td>{v.provider}</Td>
            <Td>
              <Badge tone={tone(v.status)}>{t(`auth.status.verification.${v.status}`)}</Badge>
            </Td>
            <Td>{v.errorCode ?? '—'}</Td>
            <Td>
              {v.responsesCount} / {v.attempts}
            </Td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
