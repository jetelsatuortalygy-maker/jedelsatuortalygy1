import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, Field, Input, Modal, PageTitle, Table, Td, Textarea, formatDateTime, useErrorText } from '@jso/ui';
import { api } from '../lib/api';
import { useReasonDialog } from '../lib/useReason';
import { OrgKindBadge } from './OrganizationsPage';

interface OrgCard {
  id: string;
  name: string;
  maskedBin: string;
  kind: 'COMPANY' | 'BANK';
  status: string;
  directorName: string | null;
  verifiedAt: string | null;
  createdAt: string;
  bank: { licenseNo: string; accreditedAt: string; accreditedBy: string | null; note: string | null } | null;
  bankRequestedAt: string | null;
  members: Array<{ memberId: string; userId: string; fullName: string; role: string; status: string; validUntil: string | null; poaFileId: string | null }>;
  lots: Array<{ saleBasis: string; status: string; count: number }>;
  openBankLots: number;
  history: Array<{ id: string; at: string; action: string; actor: string | null; reason: string | null }>;
}

/**
 * Organization card (stage 12, docs/08 §4): the kind, the bank accreditation and its revocation (with a reason, in
 * the audit), the employees, the lots by basis of sale, the history.
 */
export function OrganizationCardPage() {
  const { id } = useParams();
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'organization', id], queryFn: () => api.get<OrgCard>(`/admin/organizations/${id}`) });
  const [accreditOpen, setAccreditOpen] = useState(false);
  const reason = useReasonDialog();
  const set = (o: OrgCard) => {
    qc.setQueryData(['admin', 'organization', id], o);
    void qc.invalidateQueries({ queryKey: ['admin', 'organizations'] });
  };
  const o = q.data;
  if (!o) return null;
  return (
    <div className="space-y-4">
      <Link to="/organizations?tab=all" className="text-sm text-brand-700">
        ← {t('admin.menu.organizations')}
      </Link>
      <PageTitle actions={<OrgKindBadge kind={o.kind} requested={!!o.bankRequestedAt} />}>{o.name}</PageTitle>
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <Card>
          <h2 className="mb-2 font-semibold">{t('bank.admin.card')}</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-slate-500">{t('auth.cabinet.bin')}</dt>
            <dd>{o.maskedBin}</dd>
            <dt className="text-slate-500">{t('bank.admin.director')}</dt>
            <dd>{o.directorName ?? '—'}</dd>
            <dt className="text-slate-500">{t('auth.cabinet.status')}</dt>
            <dd>{t(`bank.admin.orgStatus.${o.status}`, { defaultValue: o.status })}</dd>
            {o.bankRequestedAt && (
              <>
                <dt className="text-slate-500">{t('bank.admin.requested')}</dt>
                <dd>{formatDateTime(o.bankRequestedAt)}</dd>
              </>
            )}
          </dl>
        </Card>
        <Card>
          <h2 className="mb-2 font-semibold">{t('bank.term')}</h2>
          {o.bank ? (
            <div className="space-y-2 text-sm" data-testid="org-bank-info">
              <div className="font-medium">{t('bank.admin.license', { no: o.bank.licenseNo })}</div>
              <div className="text-slate-600">
                {t('bank.admin.accreditedAt', { when: formatDateTime(o.bank.accreditedAt) })}
                {o.bank.accreditedBy && ` · ${o.bank.accreditedBy}`}
              </div>
              {o.bank.note && <div className="text-slate-600">{o.bank.note}</div>}
              {o.openBankLots > 0 && <Alert tone="yellow">{t('bank.admin.openBankLots', { n: o.openBankLots })}</Alert>}
              <p className="text-xs text-slate-500">{t('bank.admin.revokeHint')}</p>
              <Button
                variant="danger"
                size="sm"
                data-testid="bank-revoke"
                onClick={() =>
                  reason.ask(t('bank.admin.revoke'), async (r) => {
                    set(await api.request<OrgCard>(`/admin/organizations/${o.id}/bank`, { method: 'DELETE', body: { reason: r } }));
                  })
                }
              >
                {t('bank.admin.revoke')}
              </Button>
            </div>
          ) : (
            <div className="space-y-2 text-sm">
              <p className="text-xs text-slate-500">{t('bank.admin.accreditHint')}</p>
              <Button size="sm" onClick={() => setAccreditOpen(true)} data-testid="bank-accredit">
                {t('bank.admin.accredit')}
              </Button>
            </div>
          )}
        </Card>
      </div>

      <Card>
        <h2 className="mb-2 font-semibold">{t('bank.admin.employees')}</h2>
        <Table head={[t('admin.orgs.representative'), t('auth.cabinet.status'), t('auth.cabinet.poaValidUntil')]}>
          {o.members.map((m) => (
            <tr key={m.memberId} data-testid="org-member">
              <Td>
                <Link className="text-brand-700" to={`/users/${m.userId}`}>
                  {m.fullName}
                </Link>
                <div className="text-xs text-slate-500">{t(`auth.status.role.${m.role}`)}</div>
              </Td>
              <Td>
                <Badge>{t(`auth.status.member.${m.status}`)}</Badge>
              </Td>
              <Td>{m.validUntil ? formatDateTime(m.validUntil, false) : '—'}</Td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card>
        <h2 className="mb-2 font-semibold">{t('bank.admin.lots')}</h2>
        {o.lots.length === 0 ? (
          <p className="text-sm text-slate-500">{t('bank.admin.noLots')}</p>
        ) : (
          <ul className="flex flex-wrap gap-2 text-sm" data-testid="org-lots">
            {o.lots.map((l) => (
              <li key={`${l.saleBasis}-${l.status}`} className="rounded-lg border border-slate-200 px-3 py-1.5">
                {t(`bank.basis.${l.saleBasis}.title`)} · {t(`lots.lotStatus.${l.status}`)}: <span className="font-semibold">{l.count}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <h2 className="mb-2 font-semibold">{t('bank.admin.history')}</h2>
        <Table head={[t('security.admin.audit.colAt'), t('security.admin.audit.action'), t('security.admin.audit.colActor'), t('admin.common.reason')]}>
          {o.history.map((h) => (
            <tr key={h.id} data-testid="org-history">
              <Td>{formatDateTime(h.at)}</Td>
              <Td>
                <code className="text-xs">{h.action}</code>
              </Td>
              <Td>{h.actor ?? '—'}</Td>
              <Td>{h.reason ?? '—'}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      <AccreditDialog open={accreditOpen} orgId={o.id} onClose={() => setAccreditOpen(false)} onDone={set} />
      {reason.dialog}
    </div>
  );
}

function AccreditDialog({ open, orgId, onClose, onDone }: { open: boolean; orgId: string; onClose: () => void; onDone: (o: OrgCard) => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [licenseNo, setLicenseNo] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function confirm() {
    setBusy(true);
    setErr(null);
    try {
      onDone(await api.post<OrgCard>(`/admin/organizations/${orgId}/bank`, { licenseNo: licenseNo.trim(), reason: reason.trim() }));
      onClose();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} title={t('bank.admin.accredit')} onClose={onClose}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">{t('bank.admin.accreditHint')}</p>
        <Field label={t('bank.admin.licenseNo')}>
          <Input value={licenseNo} onChange={(e) => setLicenseNo(e.target.value)} placeholder="1.2.34/567" data-testid="bank-license" />
        </Field>
        <Field label={t('admin.common.reason')}>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="bank-reason" />
        </Field>
        {err && <Alert tone="red">{err}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button loading={busy} disabled={licenseNo.trim().length < 3 || reason.trim().length < 3} onClick={() => void confirm()} data-testid="bank-accredit-confirm">
            {t('common.confirm')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
