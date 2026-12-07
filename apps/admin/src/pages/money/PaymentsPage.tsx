import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Money, PageTitle, Select, Table, Td, cx, formatDateTime } from '@jso/ui';
import { PAYMENT_PURPOSES, PAYMENT_STATUSES, REFUND_STATUSES } from '@jso/shared';
import { api } from '../../lib/api';
import { useReasonDialog } from '../../lib/useReason';
import { Pager, paymentTone, refundTone, type AdminPaymentRow, type AdminRefundRow, type Paged } from './types';

/**
 * «Платежи и возвраты»: every deposit and seller entry fee payment and refund with its provider status; failed refunds
 * (of either purpose) are retried here.
 */
export function PaymentsPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'payments' | 'refunds'>('payments');
  return (
    <div className="space-y-3">
      <PageTitle>{t('wallet.admin.payments.title')}</PageTitle>
      <div className="flex gap-2">
        {(['payments', 'refunds'] as const).map((k) => (
          <button
            key={k}
            type="button"
            data-testid={`tab-${k}`}
            onClick={() => setTab(k)}
            className={cx(
              'rounded-lg px-3 py-1.5 text-sm font-medium',
              tab === k ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-700',
            )}
          >
            {t(k === 'payments' ? 'wallet.admin.payments.tabPayments' : 'wallet.admin.payments.tabRefunds')}
          </button>
        ))}
      </div>
      {tab === 'payments' ? <Payments /> : <Refunds />}
    </div>
  );
}

function Who({ row }: { row: { userId: string; fullName: string; maskedIin: string | null } }) {
  return (
    <>
      <Link to={`/users/${row.userId}`} className="font-medium text-brand-700">
        {row.fullName || '—'}
      </Link>
      {row.maskedIin && <div className="font-mono text-xs text-slate-500">{row.maskedIin}</div>}
    </>
  );
}

/** «Назначение»: deposit or seller entry fee (stage 10). */
function PurposeFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  return (
    <Select className="max-w-xs" value={value} data-testid="purpose-filter" onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('fee.admin.purposeAll')}</option>
      {PAYMENT_PURPOSES.map((s) => (
        <option key={s} value={s}>
          {t(`fee.admin.purposeValue.${s}`)}
        </option>
      ))}
    </Select>
  );
}

function Purpose({ value }: { value: string }) {
  const { t } = useTranslation();
  return (
    <Badge tone={value === 'LISTING_FEE' ? 'purple' : 'gray'} icon={false}>
      {t(`fee.admin.purposeValue.${value}`)}
    </Badge>
  );
}

function Payments() {
  const { t } = useTranslation();
  const [status, setStatus] = useState('');
  const [purpose, setPurpose] = useState('');
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({ page: String(page), ...(status ? { status } : {}), ...(purpose ? { purpose } : {}) });
  const q = useQuery({
    queryKey: ['admin', 'payments', qs.toString()],
    queryFn: () => api.get<Paged<AdminPaymentRow>>(`/admin/payments?${qs}`),
    refetchInterval: 5000,
  });
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Select
          className="max-w-xs"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{t('wallet.admin.payments.allStatuses')}</option>
          {PAYMENT_STATUSES.map((s) => (
          <option key={s} value={s}>
              {t(`wallet.paymentStatus.${s}`)}
            </option>
          ))}
        </Select>
        <PurposeFilter
          value={purpose}
          onChange={(v) => {
            setPurpose(v);
            setPage(1);
          }}
        />
      </div>
      <Table
        head={[
          t('wallet.admin.payments.colUser'),
          t('fee.admin.purpose'),
          t('wallet.admin.payments.colLot'),
          t('wallet.admin.payments.colAmount'),
          t('wallet.admin.payments.colStatus'),
          t('wallet.admin.payments.colProviderId'),
          t('wallet.admin.payments.colCreated'),
          t('wallet.admin.payments.colPaid'),
        ]}
        empty={
          q.data?.items.length === 0 ? (
            <p className="p-3 text-sm text-slate-500">{t('wallet.admin.payments.empty')}</p>
          ) : undefined
        }
      >
        {(q.data?.items ?? []).map((p) => (
          <tr key={p.id} data-testid="payment-row" data-purpose={p.purpose}>
            <Td>
              <Who row={p} />
            </Td>
            <Td>
              <Purpose value={p.purpose} />
            </Td>
            <Td>
              <Link to={`/lots/${p.lotId}`} className="text-brand-700">
                {p.lotTitle}
              </Link>
            </Td>
            <Td className="font-semibold">
              <Money tiyn={p.paidTiyn ?? p.amountTiyn} />
            </Td>
            <Td>
              <Badge tone={paymentTone(p.status)}>{t(`wallet.paymentStatus.${p.status}`)}</Badge>
            </Td>
            <Td>
              <div className="text-xs text-slate-500">{p.provider}</div>
              <div className="break-all font-mono text-xs">{p.providerPaymentId ?? '—'}</div>
            </Td>
            <Td className="whitespace-nowrap">{formatDateTime(p.createdAt)}</Td>
            <Td className="whitespace-nowrap">{p.paidAt ? formatDateTime(p.paidAt) : '—'}</Td>
          </tr>
        ))}
      </Table>
      <Pager data={q.data} onPage={setPage} />
    </>
  );
}

function Refunds() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const reason = useReasonDialog();
  const [status, setStatus] = useState('');
  const [purpose, setPurpose] = useState('');
  const [page, setPage] = useState(1);
  const [done, setDone] = useState(false);
  const qs = new URLSearchParams({ page: String(page), ...(status ? { status } : {}), ...(purpose ? { purpose } : {}) });
  const q = useQuery({
    queryKey: ['admin', 'refunds', qs.toString()],
    queryFn: () => api.get<Paged<AdminRefundRow>>(`/admin/refunds?${qs}`),
    refetchInterval: 5000,
  });
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Select
          className="max-w-xs"
          value={status}
          data-testid="refund-status-filter"
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{t('wallet.admin.payments.allStatuses')}</option>
          {REFUND_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`wallet.refundStatus.${s}`)}
            </option>
          ))}
        </Select>
        <PurposeFilter
          value={purpose}
          onChange={(v) => {
            setPurpose(v);
            setPage(1);
          }}
        />
      </div>
      {done && <Alert tone="green">{t('wallet.admin.payments.retried')}</Alert>}
      <Table
        head={[
          t('wallet.admin.payments.colUser'),
          t('fee.admin.purpose'),
          t('wallet.admin.payments.colLot'),
          t('wallet.admin.payments.colAmount'),
          t('wallet.admin.payments.colStatus'),
          t('wallet.admin.payments.colReason'),
          t('wallet.admin.payments.colAttempts'),
          t('wallet.admin.payments.colCreated'),
          '',
        ]}
        empty={
          q.data?.items.length === 0 ? (
            <p className="p-3 text-sm text-slate-500">{t('wallet.admin.payments.empty')}</p>
          ) : undefined
        }
      >
        {(q.data?.items ?? []).map((r) => (
          <tr key={r.id} data-testid="refund-row" data-purpose={r.purpose}>
            <Td>
              <Who row={r} />
            </Td>
            <Td>
              <Purpose value={r.purpose} />
            </Td>
            <Td>
              <Link to={`/lots/${r.lotId}`} className="text-brand-700">
                {r.lotTitle}
              </Link>
            </Td>
            <Td className="font-semibold">
              <Money tiyn={r.amountTiyn} />
            </Td>
            <Td>
              <Badge tone={refundTone(r.status)} className="whitespace-nowrap">
                <span data-testid="refund-row-status">{t(`wallet.refundStatus.${r.status}`)}</span>
              </Badge>
              {r.lastError && r.status === 'FAILED' && (
                <div className="mt-1 text-xs text-red-700">
                  {t('wallet.admin.payments.colError')}: {r.lastError}
                </div>
              )}
            </Td>
            <Td className="text-xs">{r.purpose === 'LISTING_FEE' ? t('fee.reason.' + r.reason, { defaultValue: r.reason }) : r.reason}</Td>
            <Td>{r.attempts}</Td>
            <Td className="whitespace-nowrap">{formatDateTime(r.createdAt)}</Td>
            <Td>
              {r.status === 'FAILED' && (
                <Button
                  size="sm"
                  data-testid="refund-retry"
                  onClick={() => {
                    const key = crypto.randomUUID();
                    setDone(false);
                    reason.ask(t('wallet.admin.payments.retryTitle'), async (text) => {
                      await api.post(`/admin/refunds/${r.id}/retry`, { reason: text }, key);
                      setDone(true);
                      await qc.invalidateQueries({ queryKey: ['admin', 'refunds'] });
                    });
                  }}
                >
                  {t('wallet.admin.payments.retry')}
                </Button>
              )}
            </Td>
          </tr>
        ))}
      </Table>
      <Pager data={q.data} onPage={setPage} />
      {reason.dialog}
    </>
  );
}
