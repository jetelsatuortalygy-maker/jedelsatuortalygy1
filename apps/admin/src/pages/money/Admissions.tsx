import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, Card, Table, Td, formatDateTime } from '@jso/ui';
import { formatTiyn } from '@jso/shared';
import { api } from '../../lib/api';
import { admissionTone, type AdminAdmissionRow } from './types';

/** «Допуски» on the lot card: who applied, under which name they will bid, when and on what basis they were admitted. */
export function Admissions({ lotId, quorum }: { lotId: string; quorum?: { admitted: number | null; min: number; open: boolean } }) {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['admin', 'lot', lotId, 'participations'],
    queryFn: () => api.get<AdminAdmissionRow[]>(`/admin/lots/${lotId}/participations`),
    refetchInterval: 5000,
  });
  // While applications are open the counter follows the list (refreshed every 5 s); afterwards — as fixed at the stop.
  const admitted = !quorum ? null : quorum.open && q.data ? q.data.filter((p) => p.status === 'ADMITTED').length : quorum.admitted;
  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">{t('wallet.admin.admissions.title')}</h2>
        {/* Stage 11: admitted buyers against the quorum counted at the stop of applications (docs/08 §3.3). */}
        {quorum && admitted !== null && (
          <Badge tone={admitted >= quorum.min ? 'green' : 'yellow'}>
            <span data-testid="admissions-quorum">{t('dutch.admin.quorumVs', { n: admitted, min: quorum.min })}</span>
          </Badge>
        )}
      </div>
      {q.data?.length === 0 ? (
        <p className="text-sm text-slate-500">{t('wallet.admin.admissions.empty')}</p>
      ) : (
        <Table
          head={[
            t('wallet.admin.admissions.colWho'),
            t('wallet.admin.admissions.colName'),
            t('wallet.admin.admissions.colStatus'),
            t('wallet.admin.admissions.colWhen'),
            t('wallet.admin.admissions.colBasis'),
          ]}
        >
          {(q.data ?? []).map((p) => (
            <tr key={p.id} data-testid="admission-row">
              <Td>
                <Link to={`/users/${p.userId}`} className="font-medium text-brand-700">
                  {p.fullName || '—'}
                </Link>
                <div className="text-xs text-slate-500">
                  <span className="font-mono">{p.maskedIin}</span> · {t('wallet.admin.admissions.colActing')}:{' '}
                  {p.actingOrgName ?? t('wallet.admin.admissions.person')}
                </div>
              </Td>
              <Td>{p.pseudonym ?? '—'}</Td>
              <Td>
                <Badge tone={admissionTone(p.status)} className="whitespace-nowrap">
                  <span data-testid="admission-status">{t(`wallet.participationStatus.${p.status}`)}</span>
                </Badge>
                {p.exitedAt ? (
                  <div className="mt-1 text-xs font-medium text-warn" data-testid="admission-exited">
                    {t('pt.exit.exited')} · {formatDateTime(p.exitedAt)}
                  </div>
                ) : (
                  p.reason && <div className="mt-1 text-xs text-slate-500">{p.reason}</div>
                )}
              </Td>
              <Td className="whitespace-nowrap">{p.admittedAt ? formatDateTime(p.admittedAt) : '—'}</Td>
              <Td className="text-xs">
                {p.payment && p.payment.status !== 'PENDING' && p.payment.status !== 'FAILED'
                  ? t('wallet.admin.admissions.basisPayment', { amount: formatTiyn(p.payment.amountTiyn) })
                  : '—'}
                {p.payment && (
                  <div className="text-slate-500">
                    {p.payment.provider} · {t(`wallet.paymentStatus.${p.payment.status}`)}
                  </div>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}
