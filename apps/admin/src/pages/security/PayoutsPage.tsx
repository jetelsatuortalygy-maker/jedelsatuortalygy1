import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Money, PageTitle, Segmented, Select, Table, Td, formatDateTime, newIdempotencyKey, useErrorText } from '@jso/ui';
import { PAYOUT_STATUSES } from '@jso/shared';
import { api } from '../../lib/api';
import { useAdminMe } from '../../lib/auth';
import { useReasonDialog } from '../../lib/useReason';
import { ManualPayoutsTab } from '../money/ManualMoney';
import { useManualCounters, useManualQueues } from '../money/ReceiptsPage';

export interface PayoutRow {
  id: string;
  userId: string;
  fullName: string;
  maskedIin: string | null;
  amountTiyn: number;
  status: string;
  requisites: { type: string; masked: string; holderName: string; createdAt: string } | null;
  approval: { id: string; requestedBy: string; requestedByName: string; reason: string } | null;
  providerPayoutId: string | null;
  lastError: string | null;
  closeReason: string | null;
  createdAt: string;
  sentAt: string | null;
}

export const payoutTone = (s: string) =>
  (({ AWAITING_APPROVAL: 'yellow', APPROVED: 'blue', SENT: 'green', FAILED: 'red', REJECTED: 'red', CANCELLED: 'gray' }) as const)[s as 'SENT'] ?? 'gray';

/**
 * «Выплаты»: withdrawal requests. One admin asks to pay, a different one approves; refusing needs one admin.
 * Stage 15 («до ТОО»): approved payouts are then sent by hand from the bank, tab «К отправке».
 */
export function PayoutsPage() {
  const { t } = useTranslation();
  // After the switch to card payments the tab stays while payouts wait to be sent by hand (go-live §7).
  const manual = useManualQueues().payouts;
  const counters = useManualCounters().data;
  const [view, setView] = useState<'requests' | 'send'>('requests');
  return (
    <div className="space-y-3">
      <PageTitle>{t('security.admin.payouts.title')}</PageTitle>
      {manual && (
        <Segmented
          value={view}
          onChange={setView}
          label={t('security.admin.payouts.title')}
          options={[
            { value: 'requests', label: t('pay.admin.payouts.requests') },
            { value: 'send', label: t('pay.admin.payouts.tab'), count: counters?.payoutsTodo },
          ]}
        />
      )}
      {manual && view === 'send' ? <ManualPayoutsTab /> : <PayoutRequests />}
    </div>
  );
}

function PayoutRequests() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const me = useAdminMe().data;
  const reason = useReasonDialog();
  const [status, setStatus] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['admin', 'payouts', status],
    queryFn: () => api.get<PayoutRow[]>(`/admin/payouts${status ? `?status=${status}` : ''}`),
    refetchInterval: 4000,
  });
  const reload = () => qc.invalidateQueries({ queryKey: ['admin'] });
  const decide = async (approvalId: string, approve: boolean, note?: string) => {
    setErr(null);
    try {
      await api.post(`/admin/approvals/${approvalId}/decide`, { approve, ...(note ? { note } : {}) }, newIdempotencyKey());
      await reload();
    } catch (e) {
      setErr(errText(e));
    }
  };
  return (
    <div className="space-y-3">
      <Alert tone="blue">{t('security.admin.payouts.hint')}</Alert>
      <Select className="max-w-xs" value={status} onChange={(e) => setStatus(e.target.value)} data-testid="payout-filter">
        <option value="">{t('admin.common.all')}</option>
        {PAYOUT_STATUSES.map((s) => (
          <option key={s} value={s}>
            {t(`security.payoutStatus.${s}`)}
          </option>
        ))}
      </Select>
      {err && <Alert tone="red">{err}</Alert>}
      <Table
        head={[
          t('security.admin.payouts.colUser'),
          t('security.admin.payouts.colAmount'),
          t('security.admin.payouts.colRequisites'),
          t('security.admin.payouts.colStatus'),
          t('security.admin.payouts.colCreated'),
          '',
        ]}
        empty={q.data?.length === 0 ? <p className="p-3 text-sm text-slate-500">{t('security.admin.payouts.empty')}</p> : undefined}
      >
        {(q.data ?? []).map((p) => (
          <tr key={p.id} data-testid="payout-row" data-status={p.status}>
            <Td>
              <Link to={`/users/${p.userId}`} className="font-medium text-brand-700">
                {p.fullName || '—'}
              </Link>
              {p.maskedIin && <div className="font-mono text-xs text-slate-500">{p.maskedIin}</div>}
            </Td>
            <Td className="whitespace-nowrap font-semibold">
              <Money tiyn={p.amountTiyn} />
            </Td>
            <Td>
              {p.requisites ? (
                <>
                  <div className="font-mono text-sm">{p.requisites.masked}</div>
                  <div className="text-xs text-slate-500">
                    {p.requisites.holderName} · {t('security.admin.payouts.requisitesSince', { date: formatDateTime(p.requisites.createdAt) })}
                  </div>
                </>
              ) : (
                '—'
              )}
            </Td>
            <Td>
              <Badge tone={payoutTone(p.status)}>{t(`security.payoutStatus.${p.status}`)}</Badge>
              {p.approval && (
                <div className="mt-1 text-xs text-slate-600" data-testid="payout-approval">
                  {t('security.admin.approvals.requestedBy', { name: p.approval.requestedByName })}
                </div>
              )}
              {(p.closeReason || p.lastError) && <div className="mt-1 max-w-xs text-xs text-slate-600">{p.closeReason ?? p.lastError}</div>}
              {p.providerPayoutId && <div className="font-mono text-xs text-slate-400">{p.providerPayoutId}</div>}
            </Td>
            <Td className="whitespace-nowrap">{formatDateTime(p.createdAt)}</Td>
            <Td>
              {p.status === 'AWAITING_APPROVAL' && (
                <div className="flex flex-wrap gap-1">
                  {!p.approval && (
                    <Button
                      size="sm"
                      data-testid="payout-approve"
                      onClick={() => reason.ask(t('security.admin.payouts.approveTitle'), async (r) => {
                        await api.post(`/admin/payouts/${p.id}/approve`, { reason: r }, newIdempotencyKey());
                        await reload();
                      })}
                    >
                      {t('security.admin.payouts.approve')}
                    </Button>
                  )}
                  {p.approval &&
                    (p.approval.requestedBy === me?.id ? (
                      <span className="text-xs text-slate-500" data-testid="payout-own">
                        {t('security.admin.approvals.own')}
                      </span>
                    ) : (
                      <Button size="sm" data-testid="payout-second" onClick={() => void decide(p.approval!.id, true)}>
                        {t('security.admin.approvals.approve')}
                      </Button>
                    ))}
                  <Button
                    size="sm"
                    variant="danger"
                    data-testid="payout-reject"
                    onClick={() => reason.ask(t('security.admin.payouts.rejectTitle'), async (r) => {
                      await api.post(`/admin/payouts/${p.id}/reject`, { reason: r }, newIdempotencyKey());
                      await reload();
                    })}
                  >
                    {t('admin.common.reject')}
                  </Button>
                </div>
              )}
            </Td>
          </tr>
        ))}
      </Table>
      {reason.dialog}
    </div>
  );
}
