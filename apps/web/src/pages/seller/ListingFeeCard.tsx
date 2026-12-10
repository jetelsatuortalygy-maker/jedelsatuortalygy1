import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, Modal, Money, formatDateTime, newIdempotencyKey, useErrorText, type Tone } from '@jso/ui';
import { formatTiyn } from '@jso/shared';
import { api } from '../../lib/api';
import type { ListingFeeView } from '../../lib/types';
import { ManualPayDialog, useManualPayments } from '../wallet/ManualPay';
import { openAgreement } from '../wallet/TransferPayPage';
import { useKycAllows } from '../cabinet/KycCard';

const TONE: Record<string, Tone> = {
  NONE: 'yellow',
  PENDING: 'yellow',
  PAYING: 'blue',
  PAID: 'green',
  WAIVED: 'gray',
  REFUNDED: 'gray',
  APPLIED: 'purple',
  FORFEITED: 'red',
  TRANSFERRED: 'blue',
};

/** What the seller sees: «оплачивается» while the bank has not answered, «не требуется» when nothing is due. */
export function feeLabel(f: Pick<ListingFeeView, 'status' | 'required' | 'payment'>): string {
  if ((f.status === 'NONE' || f.status === 'PENDING') && f.payment?.status === 'PENDING') return 'PAYING';
  if (f.status === 'NONE' && !f.required) return 'WAIVED';
  return f.status;
}

/**
 * «Взнос продавца» in the lot form (docs/08 §2): amount, the rule, the state, «Оплатить» / «Вернуть взнос».
 * Coming back from the payment page (`?payment=`) asks the server to check the payment with the bank, then polls
 * while the payment or the refund is in progress (as ParticipatePage).
 */
export function ListingFeeCard({ lotId, lotStatus, feePct, onChanged }: { lotId: string; lotStatus: string; feePct: number; onChanged: () => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const returned = params.get('payment');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [dialog, setDialog] = useState(false);
  const navigate = useNavigate();
  // Stage 15 («до ТОО»): the guarantee deposit by requisites with a receipt, or from the balance.
  const manual = useManualPayments();
  const kycBalance = useKycAllows('SUBMIT_LOT');
  // The lot's status is part of the key: after submission the fee is no longer refundable.
  const key = ['listing-fee', lotId, lotStatus];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.get<ListingFeeView>(`/lots/${lotId}/listing-fee`),
    refetchInterval: (x) =>
      x.state.data?.payment?.status === 'PENDING' || ['PENDING', 'PROCESSING'].includes(x.state.data?.refund?.status ?? '')
        ? x.state.data?.payment?.transfer
          ? 10_000
          : 2000
        : false,
  });

  useEffect(() => {
    if (!returned) return;
    void api
      .post(`/payments/${returned}/sync`)
      .catch(() => undefined)
      .finally(() => void qc.invalidateQueries({ queryKey: ['listing-fee', lotId] }));
  }, [returned, lotId, qc]);

  // The lot form shows the fee among the steps before moderation: keep it in step with the fee's state.
  const status = q.data?.status;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (status) onChanged();
  }, [status, onChanged]);

  const f = q.data;
  if (!f) return null;
  const label = feeLabel(f);
  const transfer = f.payment?.status === 'PENDING' ? f.payment.transfer : null;
  const openTransfer = transfer && ['AWAITING_RECEIPT', 'ON_REVIEW'].includes(transfer.status) ? transfer : null;
  const reload = () => void qc.invalidateQueries({ queryKey: ['listing-fee', lotId] });

  async function pay() {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<{ paymentId: string | null; redirectUrl: string | null; status: string }>(`/lots/${lotId}/listing-fee/pay`, {}, newIdempotencyKey());
      if (r.redirectUrl) {
        window.location.assign(r.redirectUrl);
        return;
      }
      await qc.invalidateQueries({ queryKey: ['listing-fee', lotId] });
    } catch (e) {
      setErr(errText(e));
      void qc.invalidateQueries({ queryKey: ['listing-fee', lotId] });
    }
    setBusy(false);
  }

  async function refund() {
    setBusy(true);
    setErr(null);
    try {
      qc.setQueryData(key, await api.post<ListingFeeView>(`/lots/${lotId}/listing-fee/refund`, {}, newIdempotencyKey()));
      setConfirm(false);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const waivedNote = f.status === 'WAIVED' || label === 'WAIVED' ? t(`fee.waivedNote.${f.waiveReason === 'DISABLED' || f.waiveReason === 'BANK' ? f.waiveReason : f.status === 'WAIVED' ? 'ADMIN' : 'DISABLED'}`) : null;
  return (
    <Card>
      <div data-testid="listing-fee" data-status={f.status} data-label={label}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-semibold">{t('fee.term')}</h2>
            {label !== 'WAIVED' && (
              <div className="mt-1 text-sm text-ink-2">
                {t('fee.amount')}: <Money tiyn={f.amountTiyn} className="font-semibold text-ink" />
              </div>
            )}
          </div>
          <Badge tone={TONE[label] ?? 'gray'}>
            <span data-testid="listing-fee-state">{t(`fee.state.${label}`)}</span>
          </Badge>
        </div>
        <p className="mt-2 text-sm text-ink-2">{t('fee.explain', { pct: feePct })}</p>
        {f.carriedFromLotId && <p className="mt-2 text-sm text-ink-2">{t('fee.carried')}</p>}
        {waivedNote && <p className="mt-2 text-sm text-ink-2">{waivedNote}</p>}
        {f.status === 'PAID' && f.paidAt && <p className="mt-2 text-sm text-ok">{t('fee.paidNote', { when: formatDateTime(f.paidAt) })}</p>}
        {f.status === 'PAID' && !f.refundable && <p className="mt-2 text-xs text-ink-3">{t('fee.lockedNote')}</p>}
        {label === 'PAYING' && !openTransfer && <p className="mt-2 text-sm text-ink-2">{t('fee.waiting')}</p>}
        {openTransfer && (
          <div className="mt-3">
            <Alert tone={openTransfer.status === 'ON_REVIEW' ? 'blue' : 'yellow'} title={t(`pay.status.${openTransfer.status}`)}>
              <span data-testid="listing-fee-transfer">
                {openTransfer.status === 'ON_REVIEW'
                  ? t('pay.statusHint.ON_REVIEW', { when: openTransfer.reviewDueAt ? formatDateTime(openTransfer.reviewDueAt) : '' })
                  : t('pay.statusHint.AWAITING_RECEIPT', { when: formatDateTime(openTransfer.receiptDeadlineAt) })}
              </span>
            </Alert>
          </div>
        )}
        {f.status === 'PENDING' && f.payment?.status === 'FAILED' && (
          <div className="mt-3">
            <Alert tone="yellow">{t('fee.failed')}</Alert>
          </div>
        )}
        {f.refund && (
          <p className="mt-2 text-sm text-ink-2" data-testid="listing-fee-refund">
            {t('fee.refundedNote', {
              amount: formatTiyn(BigInt(f.refund.amountTiyn)),
              status: f.refund.destination === 'BALANCE' && f.refund.status === 'SUCCEEDED' ? t('pay.wallet.toBalance') : t(`wallet.refundStatus.${f.refund.status}`),
            })}
          </p>
        )}
        {f.settleReason && ['APPLIED', 'FORFEITED', 'TRANSFERRED', 'REFUNDED'].includes(f.status) && f.settledAt && (
          <p className="mt-1 text-xs text-ink-3">
            {formatDateTime(f.settledAt)} · {t(`fee.reason.${f.settleReason}`, { defaultValue: f.settleReason })}
          </p>
        )}
        {err && (
          <div className="mt-3">
            <Alert tone="red">{err}</Alert>
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {openTransfer && f.payment ? (
            <Button onClick={() => navigate(`/pay/${f.payment!.id}`)} data-testid="listing-fee-open-transfer">
              {t('pay.participate.openTransfer')}
            </Button>
          ) : (
            f.payable && (
              <Button loading={busy} onClick={() => (manual && f.required ? setDialog(true) : void pay())} data-testid="listing-fee-pay">
                {t('fee.pay')}
              </Button>
            )
          )}
          {f.payment?.agreementId && (
            <Button variant="secondary" onClick={() => void openAgreement(f.payment!.agreementId!).catch((x) => setErr(errText(x)))} data-testid="listing-fee-agreement">
              {t('pay.wallet.download')}
            </Button>
          )}
          {f.refundable && (
            <Button variant="secondary" disabled={busy} onClick={() => setConfirm(true)} data-testid="listing-fee-refund-open">
              {t('fee.refund')}
            </Button>
          )}
          {f.status === 'PAID' && (
            <Link to="/cabinet/wallet" className="self-center text-sm font-medium text-seal hover:underline">
              {t('fee.deal.toWallet')}
            </Link>
          )}
        </div>
      </div>
      <Modal open={confirm} title={t('fee.refund')} onClose={() => !busy && setConfirm(false)}>
        <div className="space-y-3">
          <p className="text-sm">{t('fee.refundConfirm', { amount: formatTiyn(BigInt(f.amountTiyn)) })}</p>
          <Button className="w-full" loading={busy} onClick={() => void refund()} data-testid="listing-fee-refund-confirm">
            {t('fee.refund')}
          </Button>
        </div>
      </Modal>
      {dialog && (
        <ManualPayDialog
          title={t('fee.term')}
          amountTiyn={f.amountTiyn}
          availableTiyn={f.availableTiyn ?? 0}
          balanceBlocked={kycBalance ? null : t('kyc.notice.required')}
          transfer={{
            codeUrl: `/lots/${lotId}/listing-fee/code`,
            start: async (code) => {
              const r = await api.post<{ paymentId: string | null }>(`/lots/${lotId}/listing-fee/pay`, { code }, newIdempotencyKey());
              if (!r.paymentId) throw new Error('NO_PAYMENT');
              return r.paymentId;
            },
          }}
          balance={{
            codeUrl: `/lots/${lotId}/listing-fee/pay-from-balance/code`,
            pay: async (code) => {
              await api.post(`/lots/${lotId}/listing-fee/pay-from-balance`, { code }, newIdempotencyKey());
            },
          }}
          onClose={() => {
            setDialog(false);
            reload();
          }}
          onDone={() => {
            setDialog(false);
            reload();
          }}
        />
      )}
    </Card>
  );
}
