import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Button, CodeInput, Field, Modal, Money, cx, useErrorText, useMeta } from '@jso/ui';
import { formatTiyn } from '@jso/shared';
import { api } from '../../lib/api';

/** Stage 15 («до ТОО»): the server takes payments by bank requisites with a receipt instead of a card. */
export function useManualPayments(): boolean {
  return useMeta(api).data?.payments === 'manual';
}

export type PayMethod = 'TRANSFER' | 'BALANCE';

interface Props {
  title: string;
  amountTiyn: number;
  availableTiyn: number;
  /** Why the balance cannot be used now (e.g. the анкета is not verified yet); null: it can. */
  balanceBlocked?: string | null;
  /**
   * Transfer by requisites. `codeUrl`: the SMS code that accepts the terms must come first (null: the terms were
   * already accepted, the transfer opens at once). `start` returns the payment whose page to open.
   */
  transfer: { codeUrl: string | null; start: (code: string | null) => Promise<string> };
  /** The whole amount from the available balance, confirmed by an SMS code (which also accepts the terms). */
  balance: { codeUrl: string; codeBody?: Record<string, unknown>; pay: (code: string) => Promise<void> };
  /** Shown above the choice: the documents being accepted. */
  terms?: ReactNode;
  onClose: () => void;
  onDone: () => void;
}

/**
 * «Способ оплаты» (docs/09 §2.2, §2.5): a transfer by requisites (then the receipt on /pay/:id) or the balance at once.
 * Every new acceptance of the terms and every payment from the balance is confirmed by one SMS code.
 */
export function ManualPayDialog({
  title,
  amountTiyn,
  availableTiyn,
  balanceBlocked,
  transfer,
  balance,
  terms,
  onClose,
  onDone,
}: Props) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const navigate = useNavigate();
  const enough = availableTiyn >= amountTiyn && amountTiyn > 0 && !balanceBlocked;
  const [method, setMethod] = useState<PayMethod>(enough ? 'BALANCE' : 'TRANSFER');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const needsCode = method === 'BALANCE' || transfer.codeUrl !== null;

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const sendCode = () =>
    run(async () => {
      if (method === 'BALANCE') await api.post(balance.codeUrl, balance.codeBody ?? {});
      else await api.post(transfer.codeUrl as string, {});
      setSent(true);
      setCode('');
    });

  const confirm = () =>
    run(async () => {
      if (method === 'BALANCE') {
        await balance.pay(code);
        onDone();
        return;
      }
      const paymentId = await transfer.start(needsCode ? code : null);
      navigate(`/pay/${paymentId}`);
    });

  const option = (m: PayMethod, disabled: boolean, hint: ReactNode) => (
    <label
      className={cx(
        'flex cursor-pointer items-start gap-3 rounded-lg p-3 shadow-line',
        method === m && 'bg-seal-tint shadow-[inset_0_0_0_1px_#1E4A9C]',
        disabled && 'cursor-not-allowed opacity-60',
      )}
      data-testid={`pay-method-${m}`}
    >
      <input
        type="radio"
        name="pay-method"
        className="mt-1"
        checked={method === m}
        disabled={disabled || sent}
        onChange={() => {
          setMethod(m);
          setErr(null);
        }}
      />
      <span className="min-w-0">
        <span className="block font-medium text-ink">{t(`pay.choose.${m}`)}</span>
        <span className="block text-[13px] text-ink-2">{hint}</span>
      </span>
    </label>
  );

  return (
    <Modal open title={title} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        <div className="text-sm text-ink-2">
          {t('pay.page.amount')}: <Money tiyn={amountTiyn} className="font-semibold text-ink" />
        </div>
        {terms}
        <div className="text-label text-ink">{t('pay.choose.title')}</div>
        <div className="space-y-2">
          {option('TRANSFER', false, t('pay.choose.TRANSFER_hint'))}
          {option(
            'BALANCE',
            !enough,
            balanceBlocked
              ? balanceBlocked
              : enough
                ? t('pay.choose.BALANCE_hint', { amount: formatTiyn(BigInt(availableTiyn)) })
                : t('pay.choose.BALANCE_short', { amount: formatTiyn(BigInt(availableTiyn)) }),
          )}
        </div>
        {needsCode && <p className="text-[13px] text-ink-3">{t('pay.code.hintTerms')}</p>}
        {sent && (
          <Field label={t('pay.code.label')} hint={t('security.codeSent')}>
            <CodeInput value={code} onValue={setCode} autoFocus data-testid="pay-code" />
          </Field>
        )}
        {err && <Alert tone="red">{err}</Alert>}
        <div className="flex flex-wrap justify-end gap-2">
          {sent && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void sendCode()}
              data-testid="pay-code-resend"
            >
              {t('security.sendCode')}
            </Button>
          )}
          {needsCode && !sent ? (
            <Button loading={busy} onClick={() => void sendCode()} data-testid="pay-code-get">
              {t('pay.code.get')}
            </Button>
          ) : (
            <Button
              loading={busy}
              disabled={needsCode && code.length < 6}
              onClick={() => void confirm()}
              data-testid="pay-confirm"
            >
              {method === 'BALANCE'
                ? t('pay.code.payBalance')
                : needsCode
                  ? t('pay.code.confirmPay')
                  : t('pay.code.payTransfer')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
