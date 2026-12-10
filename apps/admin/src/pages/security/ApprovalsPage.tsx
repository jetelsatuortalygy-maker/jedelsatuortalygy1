import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, Money, PageTitle, cx, formatDateTime, newIdempotencyKey, useErrorText } from '@jso/ui';
import { api } from '../../lib/api';
import { useAdminMe } from '../../lib/auth';
import { useReasonDialog } from '../../lib/useReason';
import { RefundOverrideDialog } from './MoneyDialogs';

interface ApprovalRow {
  id: string;
  actionType: 'PAYOUT' | 'PENALTY' | 'UNBAN' | 'MANUAL_ADJUSTMENT' | 'REFUND_OVERRIDE' | 'PAYMENT_REQUISITES_CHANGE';
  refType: string;
  refId: string;
  payload: Record<string, unknown>;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  requestedBy: string;
  requestedByName: string;
  approvedByName: string;
  decisionNote: string | null;
  createdAt: string;
  decidedAt: string | null;
}

const statusTone = (s: string) => (({ PENDING: 'yellow', APPROVED: 'green', REJECTED: 'red', CANCELLED: 'gray' }) as const)[s as 'PENDING'] ?? 'gray';
const num = (v: unknown) => Number(typeof v === 'string' || typeof v === 'number' ? v : 0);

/** Where the object of the request lives in the admin panel. */
function refLink(a: ApprovalRow): string | null {
  if (a.refType === 'deal') return `/deals/${a.refId}`;
  if (a.refType === 'payout') return '/payouts';
  if (a.refType === 'ban') return '/sanctions';
  if (a.refType === 'user') return `/users/${a.refId}`;
  if (a.refType === 'operator_settings') return '/operator';
  if (a.refType === 'participation' && typeof a.payload.userId === 'string') return `/users/${a.payload.userId}`;
  return null;
}

function Details({ a }: { a: ApprovalRow }) {
  const { t } = useTranslation();
  const p = a.payload;
  if (a.actionType === 'PAYOUT') return <Money tiyn={num(p.amountTiyn)} className="font-semibold" />;
  if (a.actionType === 'MANUAL_ADJUSTMENT') {
    const v = num(p.amountTiyn);
    return (
      <span className="font-semibold">
        {v > 0 ? '+' : '−'}
        <Money tiyn={Math.abs(v)} />
      </span>
    );
  }
  if (a.actionType === 'REFUND_OVERRIDE') return <Money tiyn={num(p.depositTiyn)} className="font-semibold" />;
  if (a.actionType === 'PAYMENT_REQUISITES_CHANGE') {
    // Stage 15: the second administrator compares the new recipient requisites before they take effect.
    const r = (p.requisites ?? {}) as Record<string, unknown>;
    return (
      <span className="font-semibold" data-testid="approval-requisites">
        {String(r.recipient ?? '')} · {String(r.bank ?? '')} · <span className="font-mono">{String(r.iban ?? '')}</span>
      </span>
    );
  }
  if (a.actionType === 'PENALTY') {
    return (
      <span className="font-semibold">
        {t('security.admin.approvals.penalty', { percent: num(p.percent) })}
        {typeof p.banUntil === 'string' ? ` · ${t('security.admin.approvals.banUntil', { date: formatDateTime(p.banUntil) })}` : ''}
      </span>
    );
  }
  return <span className="font-semibold">{String(p.banReason ?? '')}</span>;
}

/** «Согласования»: everything that waits for a second admin. The one who asked cannot approve (four eyes). */
export function ApprovalsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const me = useAdminMe().data;
  const reason = useReasonDialog();
  const [tab, setTab] = useState<'PENDING' | 'DECIDED'>('PENDING');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [refundOpen, setRefundOpen] = useState(false);
  const q = useQuery({ queryKey: ['admin', 'approvals', tab], queryFn: () => api.get<ApprovalRow[]>(`/admin/approvals?status=${tab}`), refetchInterval: 4000 });
  const decide = async (id: string, approve: boolean, note?: string) => {
    setBusy(id);
    setErr(null);
    try {
      await api.post(`/admin/approvals/${id}/decide`, { approve, ...(note ? { note } : {}) }, newIdempotencyKey());
      await qc.invalidateQueries({ queryKey: ['admin'] });
    } catch (e) {
      setErr(errText(e));
      throw e;
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-3">
      <PageTitle
        actions={
          <Button variant="secondary" onClick={() => setRefundOpen(true)} data-testid="refund-override-open">
            {t('security.admin.money.refundOpen')}
          </Button>
        }
      >
        {t('security.admin.approvals.title')}
      </PageTitle>
      <Alert tone="blue">{t('security.admin.approvals.hint')}</Alert>
      <div className="flex gap-2">
        {(['PENDING', 'DECIDED'] as const).map((k) => (
          <button
            key={k}
            type="button"
            data-testid={`approvals-tab-${k}`}
            onClick={() => setTab(k)}
            className={cx('rounded-lg px-3 py-1.5 text-sm font-medium', tab === k ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-700')}
          >
            {t(`security.admin.approvals.tab.${k}`)}
          </button>
        ))}
      </div>
      {err && <Alert tone="red">{err}</Alert>}
      {q.data?.length === 0 && <Card>{t('security.admin.approvals.empty')}</Card>}
      <div className="grid gap-3 lg:grid-cols-2 [&>*]:min-w-0" data-testid="approvals">
        {(q.data ?? []).map((a) => {
          const link = refLink(a);
          const own = a.requestedBy === me?.id;
          return (
            <Card key={a.id}>
              <div data-testid="approval" data-action={a.actionType} data-status={a.status}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="font-semibold">{t(`security.admin.approvals.action.${a.actionType}`)}</div>
                  <Badge tone={statusTone(a.status)}>{t(`security.admin.approvals.status.${a.status}`)}</Badge>
                </div>
                <div className="mt-1 text-sm">
                  <Details a={a} />
                </div>
                <p className="mt-2 text-sm text-slate-700">
                  <span className="text-slate-500">{t('admin.common.reason')}: </span>
                  {a.reason}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {t('security.admin.approvals.requestedBy', { name: a.requestedByName })} · {formatDateTime(a.createdAt)}
                </p>
                {a.decidedAt && (
                  <p className="mt-1 text-xs text-slate-500">
                    {t('security.admin.approvals.decidedBy', { name: a.approvedByName || '—' })} · {formatDateTime(a.decidedAt)}
                    {a.decisionNote ? ` · ${a.decisionNote}` : ''}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {link && (
                    <Link to={link} className="text-sm text-brand-700 underline" data-testid="approval-link">
                      {t('admin.common.open')}
                    </Link>
                  )}
                  {a.status === 'PENDING' &&
                    (own ? (
                      <span className="text-xs text-slate-500" data-testid="approval-own">
                        {t('security.admin.approvals.own')}
                      </span>
                    ) : (
                      <>
                        <Button size="sm" loading={busy === a.id} data-testid="approval-approve" onClick={() => void decide(a.id, true).catch(() => undefined)}>
                          {t('security.admin.approvals.approve')}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          data-testid="approval-reject"
                          onClick={() => reason.ask(t('security.admin.approvals.rejectTitle'), (r) => decide(a.id, false, r))}
                        >
                          {t('admin.common.reject')}
                        </Button>
                      </>
                    ))}
                </div>
              </div>
            </Card>
          );
        })}
      </div>
      {refundOpen && (
        <RefundOverrideDialog
          onClose={() => setRefundOpen(false)}
          onDone={() => {
            setRefundOpen(false);
            void qc.invalidateQueries({ queryKey: ['admin'] });
          }}
        />
      )}
      {reason.dialog}
    </div>
  );
}
