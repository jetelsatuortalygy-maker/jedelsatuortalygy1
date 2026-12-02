import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Field, Input, PageTitle, Select, Table, Td, formatDateTime } from '@jso/ui';
import { api } from '../../lib/api';

interface AuditRow {
  id: string;
  at: string;
  actorUserId: string | null;
  actorName: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  reason: string | null;
  ip: string | null;
  data: Record<string, unknown> | null;
}

const TARGETS = ['user', 'lot', 'auction', 'deal', 'payout', 'approval', 'ban', 'participation', 'refund', 'payment', 'organization', 'settings'];

/** Where a journal row points to, when the admin panel has a card for it. */
function targetLink(r: AuditRow): string | null {
  if (!r.targetId) return null;
  if (r.targetType === 'user') return `/users/${r.targetId}`;
  if (r.targetType === 'lot') return `/lots/${r.targetId}`;
  if (r.targetType === 'deal') return `/deals/${r.targetId}`;
  if (r.targetType === 'auction') return `/auctions/${r.targetId}`;
  return null;
}

/** «Аудит»: who did what, when, from where and why. The journal can be filtered and exported, never edited. */
export function AuditPage() {
  const { t } = useTranslation();
  const [action, setAction] = useState('');
  const [targetType, setTargetType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const params = new URLSearchParams({
    ...(action.trim() ? { action: action.trim() } : {}),
    ...(targetType ? { targetType } : {}),
    ...(from ? { from: new Date(from).toISOString() } : {}),
    ...(to ? { to: new Date(to).toISOString() } : {}),
  });
  const qs = params.toString();
  const q = useQuery({
    queryKey: ['admin', 'audit', qs, page],
    queryFn: () => api.get<{ total: number; pageSize: number; items: AuditRow[] }>(`/admin/audit?${qs}${qs ? '&' : ''}page=${page}`),
    placeholderData: (prev) => prev,
  });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1;
  const reset = () => setPage(1);
  return (
    <div className="space-y-3">
      <PageTitle
        actions={
          <a href={`/api/v1/admin/audit/export.csv${qs ? `?${qs}` : ''}`} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50" data-testid="audit-export">
            {t('security.admin.audit.export')}
          </a>
        }
      >
        {t('security.admin.audit.title')}
      </PageTitle>
      <Alert tone="blue">{t('security.admin.audit.hint')}</Alert>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={t('security.admin.audit.action')}>
          <Input
            value={action}
            placeholder="BAN, PAYOUT, DEAL…"
            onChange={(e) => {
              setAction(e.target.value);
              reset();
            }}
            data-testid="audit-action"
          />
        </Field>
        <Field label={t('security.admin.audit.target')}>
          <Select
            value={targetType}
            onChange={(e) => {
              setTargetType(e.target.value);
              reset();
            }}
            data-testid="audit-target"
          >
            <option value="">{t('admin.common.all')}</option>
            {TARGETS.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('security.admin.audit.from')}>
          <Input
            type="datetime-local"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              reset();
            }}
          />
        </Field>
        <Field label={t('security.admin.audit.to')}>
          <Input
            type="datetime-local"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              reset();
            }}
          />
        </Field>
      </div>
      <p className="text-sm text-slate-500" data-testid="audit-total">
        {t('admin.common.total', { n: q.data?.total ?? 0 })}
      </p>
      <Table
        head={[t('security.admin.audit.colAt'), t('security.admin.audit.colActor'), t('security.admin.audit.action'), t('security.admin.audit.target'), t('admin.common.reason'), 'IP']}
        empty={q.data?.items.length === 0 ? <p className="p-3 text-sm text-slate-500">{t('common.empty')}</p> : undefined}
      >
        {(q.data?.items ?? []).map((r) => {
          const link = targetLink(r);
          return (
            <tr key={r.id} data-testid="audit-row" data-action={r.action}>
              <Td className="whitespace-nowrap">{formatDateTime(r.at)}</Td>
              <Td>
                {r.actorUserId ? (
                  <Link to={`/users/${r.actorUserId}`} className="text-brand-700">
                    {r.actorName || '—'}
                  </Link>
                ) : (
                  <span className="text-slate-500">{t('security.admin.sanctions.system')}</span>
                )}
              </Td>
              <Td>
                <button className="font-mono text-xs text-slate-900 underline decoration-dotted" onClick={() => setOpen(open === r.id ? null : r.id)}>
                  {r.action}
                </button>
                {open === r.id && r.data && <pre className="mt-1 max-w-md overflow-x-auto rounded bg-slate-50 p-2 text-xs">{JSON.stringify(r.data, null, 1)}</pre>}
              </Td>
              <Td className="text-xs">
                {r.targetType ?? '—'}
                {link && (
                  <Link to={link} className="ml-1 text-brand-700 underline">
                    {t('admin.common.open')}
                  </Link>
                )}
              </Td>
              <Td className="max-w-xs break-words">{r.reason ?? '—'}</Td>
              <Td className="font-mono text-xs">{r.ip ?? '—'}</Td>
            </tr>
          );
        })}
      </Table>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            ←
          </Button>
          {page} / {pages}
          <Button variant="secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
            →
          </Button>
        </div>
      )}
    </div>
  );
}
