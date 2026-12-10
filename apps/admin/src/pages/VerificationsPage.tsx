import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, PageTitle, Segmented, Select, Table, Td, formatDateTime, useMeta } from '@jso/ui';
import { api } from '../lib/api';
import { KycQueue } from './KycPages';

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

/** «Верификации»: the анкеты to check (stage 14, manual mode) and the journal of every identity check. */
export function VerificationsPage() {
  const { t } = useTranslation();
  const manual = useMeta(api).data?.identity === 'manual';
  const [tab, setTab] = useState<'kyc' | 'journal' | null>(null);
  const current = tab ?? (manual ? 'kyc' : 'journal');
  return (
    <div>
      <PageTitle>{t('admin.menu.verifications')}</PageTitle>
      <Segmented
        className="mb-4"
        value={current}
        onChange={setTab}
        options={[
          { value: 'kyc', label: t('kyc.admin.tabKyc') },
          { value: 'journal', label: t('kyc.admin.tabJournal') },
        ]}
      />
      {current === 'kyc' ? <KycQueue /> : <Journal />}
    </div>
  );
}

function Journal() {
  const { t } = useTranslation();
  const [status, setStatus] = useState('');
  const q = useQuery({
    queryKey: ['admin', 'verifications', status],
    queryFn: () => api.get<VerificationRow[]>(`/admin/verifications${status ? `?status=${status}` : ''}`),
  });
  return (
    <div>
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
