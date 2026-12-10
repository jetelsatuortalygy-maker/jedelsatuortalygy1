import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Input, PageTitle, Segmented, Select, Table, Td, formatDateTime } from '@jso/ui';
import { api } from '../lib/api';
import { useReasonDialog } from '../lib/useReason';

interface MemberRow {
  memberId: string;
  org: {
    id: string;
    name: string;
    maskedBin: string;
    directorName: string | null;
    kind?: string;
    verificationStatus?: string;
  };
  user: { id: string; fullName: string };
  role: string;
  status: string;
  poaFileId: string | null;
  validUntil: string | null;
  decisionReason: string | null;
  submittedAt: string;
}

type Tab = 'poa' | 'all' | 'banks';

/** «Организации» (stage 12): the power-of-attorney queue (default), every organization, banks. */
export function OrganizationsPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const tab = (['poa', 'all', 'banks'].includes(params.get('tab') ?? '') ? params.get('tab') : 'poa') as Tab;
  return (
    <div>
      <PageTitle>{t('admin.menu.organizations')}</PageTitle>
      <Segmented<Tab>
        className="mb-4"
        value={tab}
        onChange={(v) => setParams(v === 'poa' ? {} : { tab: v }, { replace: true })}
        options={[
          { value: 'poa', label: <span data-testid="orgs-tab-poa">{t('bank.admin.tabs.poa')}</span> },
          { value: 'all', label: <span data-testid="orgs-tab-all">{t('bank.admin.tabs.all')}</span> },
          { value: 'banks', label: <span data-testid="orgs-tab-banks">{t('bank.admin.tabs.banks')}</span> },
        ]}
      />
      {tab === 'poa' ? <PoaQueue /> : <OrgList banks={tab === 'banks'} />}
    </div>
  );
}

interface OrgRow {
  id: string;
  name: string;
  maskedBin: string;
  kind: 'COMPANY' | 'BANK';
  status: string;
  directorName: string | null;
  bankLicenseNo: string | null;
  bankAccreditedAt: string | null;
  bankRequestedAt: string | null;
  members: { active: number; pending: number };
  openLots: number;
  openBankLots: number;
}

/** Kind of an organization: «Банк» / «Компания», and «Просит статус банка» while it waits for the accreditation. */
export function OrgKindBadge({ kind, requested }: { kind: string; requested?: boolean }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge tone={kind === 'BANK' ? 'blue' : 'gray'} icon={kind === 'BANK' ? 'landmark' : 'building'}>
        <span data-testid="org-kind">{t(`bank.admin.kind.${kind === 'BANK' ? 'BANK' : 'COMPANY'}`)}</span>
      </Badge>
      {kind !== 'BANK' && requested && (
        <Badge tone="yellow">
          <span data-testid="org-bank-requested">{t('bank.admin.requested')}</span>
        </Badge>
      )}
    </span>
  );
}

function OrgList({ banks }: { banks: boolean }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [requestedOnly, setRequestedOnly] = useState(false);
  const kind = banks ? (requestedOnly ? 'BANK_REQUESTED' : 'BANK') : '';
  const qs = new URLSearchParams({ ...(kind ? { kind } : {}), ...(applied ? { search: applied } : {}) });
  const q = useQuery({
    queryKey: ['admin', 'organizations', qs.toString()],
    queryFn: () => api.get<{ total: number; items: OrgRow[] }>(`/admin/organizations?${qs}`),
  });
  // Banks: the ones waiting for the accreditation are shown too (they are COMPANY until then).
  const waiting = useQuery({
    queryKey: ['admin', 'organizations', 'BANK_REQUESTED'],
    queryFn: () => api.get<{ total: number; items: OrgRow[] }>('/admin/organizations?kind=BANK_REQUESTED'),
    enabled: banks,
  });
  return (
    <div>
      <form
        className="mb-3 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied(search.trim());
        }}
      >
        <Input className="max-w-xs" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('bank.admin.search')} data-testid="orgs-search" />
        <Button type="submit" variant="secondary">
          {t('common.search')}
        </Button>
        {banks && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={requestedOnly} onChange={(e) => setRequestedOnly(e.target.checked)} data-testid="orgs-requested" />
            {t('bank.admin.requestedOnly')}
            {(waiting.data?.total ?? 0) > 0 && <Badge tone="yellow">{waiting.data?.total}</Badge>}
          </label>
        )}
      </form>
      <Table head={[t('bank.admin.name'), t('bank.admin.director'), t('auth.cabinet.status'), '', '']}>
        {(q.data?.items ?? []).map((o) => (
          <tr key={o.id} data-testid="org-row">
            <Td>
              <Link className="font-medium text-brand-700" to={`/organizations/${o.id}`}>
                {o.name}
              </Link>
              <div className="text-xs text-slate-500">{o.maskedBin}</div>
            </Td>
            <Td>{o.directorName ?? '—'}</Td>
            <Td>
              <OrgKindBadge kind={o.kind} requested={!!o.bankRequestedAt} />
              {o.bankLicenseNo && <div className="mt-1 text-xs text-slate-500">{t('bank.admin.license', { no: o.bankLicenseNo })}</div>}
            </Td>
            <Td>
              <div className="text-xs text-slate-600">{t('bank.admin.members', o.members)}</div>
              <div className="text-xs text-slate-600">{t('bank.admin.openLots', { n: o.openLots })}</div>
            </Td>
            <Td>
              <Link className="text-sm text-brand-700" to={`/organizations/${o.id}`} data-testid="org-open">
                {t('bank.admin.open')}
              </Link>
            </Td>
          </tr>
        ))}
      </Table>
      {q.data?.items.length === 0 && <p className="mt-3 text-sm text-slate-500">{t('bank.admin.empty')}</p>}
    </div>
  );
}

function PoaQueue() {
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
      <h2 className="mb-2 font-semibold">{t('admin.orgs.queue')}</h2>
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
              <Link className="font-medium text-brand-700" to={`/organizations/${m.org.id}`}>
                {m.org.name}
              </Link>
              <div className="text-xs text-slate-500">{m.org.maskedBin}</div>
              {m.org.kind === 'BANK' && <OrgKindBadge kind="BANK" />}
              {/* Stage 14: a company added without Smart Bridge — approving the document confirms the company too. */}
              {m.org.verificationStatus === 'PENDING' && (
                <div className="mt-1">
                  <Badge tone="yellow">
                    <span data-testid="org-manual-pending">{t('kyc.company.adminPending')}</span>
                  </Badge>
                </div>
              )}
            </Td>
            <Td>{m.org.directorName ?? (m.role === 'DIRECTOR' ? m.user.fullName : '—')}</Td>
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
