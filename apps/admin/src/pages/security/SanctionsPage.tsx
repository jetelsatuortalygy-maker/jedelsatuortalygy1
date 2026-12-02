import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, Field, Input, Modal, PageTitle, Table, Td, Textarea, cx, formatDateTime, newIdempotencyKey, useErrorText } from '@jso/ui';
import { api } from '../../lib/api';
import { useAdminMe } from '../../lib/auth';
import { useReasonDialog } from '../../lib/useReason';

interface Subject {
  label: string;
  masked: string | null;
  userId: string | null;
  orgId: string | null;
}
interface BanRow {
  id: string;
  subjectType: 'IIN' | 'BIN' | 'IP' | 'EDS';
  subject: Subject;
  reason: string;
  source: 'AUTO' | 'ADMIN';
  status: 'ACTIVE' | 'LIFTED' | 'EXPIRED';
  permanent: boolean;
  startsAt: string;
  endsAt: string | null;
  createdByName: string;
  approval: { id: string; requestedBy: string; requestedByName: string; reason: string } | null;
}
interface IncidentRow {
  id: string;
  type: string;
  dealId: string | null;
  subjectType: string;
  subject: Subject;
  actorName: string;
  createdAt: string;
}

const KNOWN = ['SELLER_REFUSAL', 'SELLER_SILENCE', 'BUYER_DEFAULT', 'BANNED'];
const banTone = (s: string) => (({ ACTIVE: 'red', LIFTED: 'green', EXPIRED: 'gray' }) as const)[s as 'ACTIVE'] ?? 'gray';

export function SubjectCell({ type, s }: { type: string; s: Subject }) {
  const { t } = useTranslation();
  const body = (
    <>
      {s.label || '—'}
      {s.masked && <span className="ml-1 font-mono text-xs text-slate-500">{s.masked}</span>}
    </>
  );
  return (
    <>
      <div className="text-xs text-slate-500">{t(`security.admin.sanctions.subject.${type}`)}</div>
      {s.userId ? (
        <Link to={`/users/${s.userId}`} className="font-medium text-brand-700">
          {body}
        </Link>
      ) : (
        <span className="font-medium">{body}</span>
      )}
    </>
  );
}

/** A manual ban: who (a user, a company or an address), why and until when (empty = for good). */
export function BanDialog({ target, onClose, onDone }: { target: { subjectType: 'IIN'; userId: string } | { subjectType: 'BIN'; orgId: string } | { subjectType: 'IP' }; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [ip, setIp] = useState('');
  const [reason, setReason] = useState('');
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key] = useState(newIdempotencyKey);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.post('/admin/sanctions', { ...target, ...(target.subjectType === 'IP' ? { ip: ip.trim() } : {}), reason: reason.trim(), until: until ? new Date(until).toISOString() : null }, key);
      onDone();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open title={t(`security.admin.sanctions.banTitle.${target.subjectType}`)} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        <Alert tone="red">{t('security.admin.sanctions.banWarning')}</Alert>
        {target.subjectType === 'IP' && (
          <Field label={t('security.admin.sanctions.ip')}>
            <Input value={ip} placeholder="203.0.113.7" onChange={(e) => setIp(e.target.value)} data-testid="ban-ip" />
          </Field>
        )}
        <Field label={t('admin.common.reason')}>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="ban-reason" />
        </Field>
        <Field label={t('security.admin.sanctions.until')}>
          <Input type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} data-testid="ban-until" />
        </Field>
        <p className="text-xs text-slate-500">{t('security.admin.sanctions.untilHint')}</p>
        {err && <Alert tone="red">{err}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" loading={busy} disabled={reason.trim().length < 3 || (target.subjectType === 'IP' && ip.trim().length < 7)} onClick={() => void save()} data-testid="ban-confirm">
            {t('security.admin.sanctions.banConfirm')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** «Санкции»: the ban registry and the incidents behind automatic bans. Lifting a ban needs two admins. */
export function SanctionsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = useAdminMe().data;
  const reason = useReasonDialog();
  const [tab, setTab] = useState<'bans' | 'incidents'>('bans');
  const [ipOpen, setIpOpen] = useState(false);
  const q = useQuery({ queryKey: ['admin', 'sanctions'], queryFn: () => api.get<{ bans: BanRow[]; incidents: IncidentRow[] }>('/admin/sanctions'), refetchInterval: 5000 });
  const reload = () => qc.invalidateQueries({ queryKey: ['admin'] });
  return (
    <div className="space-y-3">
      <PageTitle
        actions={
          <Button variant="secondary" onClick={() => setIpOpen(true)} data-testid="ban-ip-open">
            {t('security.admin.sanctions.banIp')}
          </Button>
        }
      >
        {t('security.admin.sanctions.title')}
      </PageTitle>
      <Alert tone="blue">{t('security.admin.sanctions.hint')}</Alert>
      <div className="flex gap-2">
        {(['bans', 'incidents'] as const).map((k) => (
          <button key={k} type="button" data-testid={`sanctions-tab-${k}`} onClick={() => setTab(k)} className={cx('rounded-lg px-3 py-1.5 text-sm font-medium', tab === k ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-700')}>
            {t(`security.admin.sanctions.tab.${k}`)}
          </button>
        ))}
      </div>
      {tab === 'bans' ? (
        <Table
          head={[t('security.admin.sanctions.colSubject'), t('admin.common.reason'), t('security.admin.sanctions.colTerm'), t('security.admin.sanctions.colStatus'), '']}
          empty={q.data?.bans.length === 0 ? <p className="p-3 text-sm text-slate-500">{t('common.empty')}</p> : undefined}
        >
          {(q.data?.bans ?? []).map((b) => (
            <tr key={b.id} data-testid="ban-row" data-status={b.status} data-type={b.subjectType}>
              <Td>
                <SubjectCell type={b.subjectType} s={b.subject} />
              </Td>
              <Td className="max-w-sm">
                {KNOWN.includes(b.reason) ? t(`security.banReason.${b.reason}`) : b.reason}
                <div className="text-xs text-slate-500">
                  {b.source === 'AUTO' ? t('security.admin.sanctions.sourceAuto') : t('security.admin.sanctions.sourceAdmin', { name: b.createdByName || '—' })}
                </div>
              </Td>
              <Td className="whitespace-nowrap">
                {formatDateTime(b.startsAt)}
                <div className="text-xs text-slate-500">{b.permanent ? t('security.blocked.permanent') : `→ ${b.endsAt ? formatDateTime(b.endsAt) : ''}`}</div>
              </Td>
              <Td>
                <Badge tone={banTone(b.status)}>{t(`security.admin.sanctions.status.${b.status}`)}</Badge>
                {b.approval && (
                  <div className="mt-1 text-xs text-slate-600" data-testid="unban-pending">
                    {t('security.admin.sanctions.unbanPending', { name: b.approval.requestedByName })}
                  </div>
                )}
              </Td>
              <Td>
                {b.status === 'ACTIVE' && !b.approval && (
                  <Button
                    size="sm"
                    variant="secondary"
                    data-testid="unban"
                    onClick={() =>
                      reason.ask(t('security.admin.sanctions.unbanTitle'), async (r) => {
                        await api.post(`/admin/sanctions/${b.id}/unban`, { reason: r }, newIdempotencyKey());
                        await reload();
                      })
                    }
                  >
                    {t('security.admin.sanctions.unban')}
                  </Button>
                )}
                {b.status === 'ACTIVE' && b.approval && (
                  <Link to="/approvals" className="text-sm text-brand-700 underline" data-testid="unban-approvals">
                    {b.approval.requestedBy === me?.id ? t('security.admin.approvals.own') : t('security.admin.sanctions.toApprovals')}
                  </Link>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      ) : (
        <Table
          head={[t('security.admin.sanctions.colIncident'), t('security.admin.sanctions.colSubject'), t('security.admin.sanctions.colActor'), t('admin.common.created'), '']}
          empty={q.data?.incidents.length === 0 ? <p className="p-3 text-sm text-slate-500">{t('common.empty')}</p> : undefined}
        >
          {(q.data?.incidents ?? []).map((i) => (
            <tr key={i.id} data-testid="incident-row">
              <Td>{KNOWN.includes(i.type) ? t(`security.banReason.${i.type}`) : i.type}</Td>
              <Td>
                <SubjectCell type={i.subjectType} s={i.subject} />
              </Td>
              <Td>{i.actorName || t('security.admin.sanctions.system')}</Td>
              <Td className="whitespace-nowrap">{formatDateTime(i.createdAt)}</Td>
              <Td>
                {i.dealId && (
                  <Link to={`/deals/${i.dealId}`} className="text-brand-700 underline">
                    {t('security.admin.disputes.toDeal')}
                  </Link>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {ipOpen && (
        <BanDialog
          target={{ subjectType: 'IP' }}
          onClose={() => setIpOpen(false)}
          onDone={() => {
            setIpOpen(false);
            void reload();
          }}
        />
      )}
      {reason.dialog}
    </div>
  );
}

interface RelationItem {
  relation: 'DIRECTOR' | 'FOUNDER';
  quality: 'EXACT' | 'PARTIAL';
  source: string;
  actualAt: string;
  company: Subject;
  person: Subject;
  ban: { id: string; reason: string; permanent: boolean; endsAt: string | null } | null;
}

/** D07: links person ↔ company found at verification. Shown only: nothing is restricted automatically. */
export function RelationsCard({ kind, id }: { kind: 'users' | 'lots'; id: string }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['admin', 'relations', kind, id], queryFn: () => api.get<{ items: RelationItem[]; bannedCount: number }>(`/admin/${kind}/${id}/relations`) });
  if (!q.data) return null;
  return (
    <Card>
      <div data-testid="relations">
        <h2 className="mb-2 font-semibold">{t('security.admin.relations.title')}</h2>
        {q.data.bannedCount > 0 && (
          <div className="mb-2" data-testid="relations-banned">
            <Alert tone="red">{t('security.admin.relations.banned', { n: q.data.bannedCount })}</Alert>
          </div>
        )}
        {q.data.items.length === 0 ? (
          <p className="text-sm text-slate-500">{t('security.admin.relations.empty')}</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {q.data.items.map((r, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid="relation-row">
                <div className="min-w-0">
                  <div className="font-medium">{r.company.label || r.company.masked || '—'}</div>
                  <div className="text-xs text-slate-600">
                    {t(`security.admin.relations.relation.${r.relation}`)}: {r.person.label || '—'} {r.person.masked && <span className="font-mono">{r.person.masked}</span>}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <Badge tone={r.quality === 'EXACT' ? 'green' : 'yellow'}>{t(`security.admin.relations.quality.${r.quality}`)}</Badge>
                  {r.ban && <Badge tone="red">{t('security.admin.relations.inRegistry')}</Badge>}
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-slate-500">{t('security.admin.relations.note')}</p>
      </div>
    </Card>
  );
}
