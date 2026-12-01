import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, Button, PageTitle, Select, Table, Td, formatDateTime } from '@jso/ui';
import { api } from '../lib/api';
import { useReasonDialog } from '../lib/useReason';

interface MemberRow {
  memberId: string;
  org: { id: string; name: string; maskedBin: string; directorName: string | null };
  user: { id: string; fullName: string };
  role: string;
  status: string;
  poaFileId: string | null;
  validUntil: string | null;
  decisionReason: string | null;
  submittedAt: string;
}

export function OrganizationsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [status, setStatus] = useState('PENDING_REVIEW');
  const q = useQuery({
    queryKey: ['admin', 'members', status],
    queryFn: () => api.get<MemberRow[]>(`/admin/organizations/members?status=${status}`),
  });
  const reason = useReasonDialog();
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'members'] });
  async function openDoc(fileId: string) {
    const r = await api.get<{ url: string }>(`/admin/files/${fileId}/url`);
    window.open(r.url, '_blank', 'noopener');
  }
  return (
    <div>
      <PageTitle>{t('admin.orgs.queue')}</PageTitle>
      <Select className="mb-3 max-w-xs" value={status} onChange={(e) => setStatus(e.target.value)}>
        {['PENDING_REVIEW', 'AWAITING_POA', 'ACTIVE', 'REJECTED'].map((s) => (
          <option key={s} value={s}>
            {t(`auth.status.member.${s}`)}
          </option>
        ))}
      </Select>
      <Table
        head={[
          t('admin.orgs.company'),
          t('admin.orgs.director'),
          t('admin.orgs.representative'),
          t('admin.orgs.document'),
          t('admin.orgs.submitted'),
          '',
        ]}
      >
        {(q.data ?? []).map((m) => (
          <tr key={m.memberId} data-testid="member-row">
            <Td>
              <div className="font-medium">{m.org.name}</div>
              <div className="text-xs text-slate-500">{m.org.maskedBin}</div>
            </Td>
            <Td>{m.org.directorName ?? '—'}</Td>
            <Td>
              <Link className="text-brand-700" to={`/users/${m.user.id}`}>
                {m.user.fullName}
              </Link>
              <div className="text-xs text-slate-500">
                <Badge>{t(`auth.status.member.${m.status}`)}</Badge>
              </div>
            </Td>
            <Td>
              {m.poaFileId ? (
                <button className="text-brand-700 underline" onClick={() => void openDoc(m.poaFileId!)}>
                  {t('admin.orgs.viewDoc')}
                </button>
              ) : (
                '—'
              )}
              {m.validUntil && (
                <div className="text-xs text-slate-500">
                  {t('auth.cabinet.poaValidUntil')} {formatDateTime(m.validUntil, false)}
                </div>
              )}
            </Td>
            <Td>{formatDateTime(m.submittedAt)}</Td>
            <Td>
              {m.status === 'PENDING_REVIEW' && (
                <div className="flex gap-1">
                  <Button
                    size="sm"
                    data-testid="member-approve"
                    onClick={() =>
                      reason.ask(t('admin.common.approve'), async (r) => {
                        await api.post(`/admin/organizations/members/${m.memberId}/approve`, { reason: r });
                        await refresh();
                      })
                    }
                  >
                    {t('admin.common.approve')}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() =>
                      reason.ask(t('admin.common.reject'), async (r) => {
                        await api.post(`/admin/organizations/members/${m.memberId}/reject`, { reason: r });
                        await refresh();
                      })
                    }
                  >
                    {t('admin.common.reject')}
                  </Button>
                </div>
              )}
              {m.decisionReason && <div className="text-xs text-slate-500">{m.decisionReason}</div>}
            </Td>
          </tr>
        ))}
      </Table>
      {q.data?.length === 0 && <p className="mt-3 text-sm text-slate-500">{t('common.empty')}</p>}
      {reason.dialog}
    </div>
  );
}
