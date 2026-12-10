import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, CodeInput, Field, Input, Modal, Money, Select, formatDateTime, newIdempotencyKey, useErrorText } from '@jso/ui';
import { api } from '../../lib/api';

interface Requisites {
  requisites: { id: string; type: 'CARD' | 'IBAN'; masked: string; holderName: string } | null;
  holderName: string;
  blockedUntil: string | null;
  blockedReason: string | null;
}
interface PayoutRow {
  id: string;
  amountTiyn: number;
  status: string;
  masked: string;
  closeReason: string | null;
  createdAt: string;
  sentAt: string | null;
  /** Stage 15: a payout sent by hand: by when the administrator sends it, and the bank operation once sent. */
  dueAt?: string | null;
  bankRef?: string | null;
}

export const payoutTone = (s: string) =>
  (({ AWAITING_APPROVAL: 'yellow', APPROVED: 'blue', SENT: 'green', FAILED: 'red', REJECTED: 'red', CANCELLED: 'gray' }) as const)[s as 'SENT'] ?? 'gray';

/** Runs an action with a busy flag and a translated error. */
function useRun() {
  const errText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, run, setErr };
}

/** Adding or replacing the payout requisites: number → SMS code. The holder is always the account owner. */
function RequisitesDialog({ holderName, hasOld, onClose, onDone }: { holderName: string; hasOld: boolean; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const { busy, err, run } = useRun();
  const [type, setType] = useState<'CARD' | 'IBAN'>('CARD');
  const [value, setValue] = useState('');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const digits = value.replace(/\s/g, '');
  const valid = type === 'CARD' ? /^\d{16}$/.test(digits) : /^KZ[0-9A-Z]{18}$/i.test(digits);
  return (
    <Modal open title={t(hasOld ? 'security.requisites.changeTitle' : 'security.requisites.addTitle')} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        <Alert tone="yellow">{t('security.requisites.warning')}</Alert>
        <Field label={t('security.requisites.type')}>
          <Select value={type} disabled={sent} onChange={(e) => setType(e.target.value as 'CARD' | 'IBAN')} data-testid="req-type">
            <option value="CARD">{t('security.requisites.CARD')}</option>
            <option value="IBAN">{t('security.requisites.IBAN')}</option>
          </Select>
        </Field>
        <Field label={t(type === 'CARD' ? 'security.requisites.cardNumber' : 'security.requisites.ibanNumber')}>
          <Input
            value={value}
            disabled={sent}
            inputMode={type === 'CARD' ? 'numeric' : 'text'}
            placeholder={type === 'CARD' ? '0000 0000 0000 0000' : 'KZ00 0000 0000 0000 0000'}
            onChange={(e) => setValue(e.target.value.toUpperCase().slice(0, 30))}
            data-testid="req-value"
          />
        </Field>
        <p className="text-xs text-slate-500">{t('security.requisites.holder', { name: holderName })}</p>
        {sent && (
          <>
            <p className="text-sm text-slate-600">{t('security.codeSent')}</p>
            <Field label={t('security.code')}>
              <CodeInput value={code} onValue={setCode} autoFocus data-testid="req-code" />
            </Field>
          </>
        )}
        {err && <Alert tone="red">{err}</Alert>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t('security.cancel')}
          </Button>
          {!sent ? (
            <Button
              loading={busy}
              disabled={!valid}
              data-testid="req-send-code"
              onClick={() =>
                void run(async () => {
                  await api.post('/me/requisites/code');
                  setSent(true);
                })
              }
            >
              {t('security.sendCode')}
            </Button>
          ) : (
            <Button
              loading={busy}
              disabled={code.length < 4}
              data-testid="req-save"
              onClick={() =>
                void run(async () => {
                  await api.post('/me/requisites', { type, value: digits, code });
                  onDone();
                })
              }
            >
              {t('security.requisites.save')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** Withdrawal: amount → SMS code with the amount in it → the request waits for two administrators. */
function PayoutDialog({ availableTiyn, masked, onClose, onDone }: { availableTiyn: number; masked: string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const { busy, err, run } = useRun();
  const max = Math.floor(availableTiyn / 100);
  const [tenge, setTenge] = useState(String(max));
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [key] = useState(newIdempotencyKey);
  const amount = Number(tenge);
  const valid = Number.isInteger(amount) && amount > 0 && amount <= max;
  const amountTiyn = String(amount * 100);
  return (
    <Modal open title={t('security.payout.title')} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        <Field label={t('security.payout.amount')}>
          <Input value={tenge} disabled={sent} inputMode="numeric" onChange={(e) => setTenge(e.target.value.replace(/\D/g, '').slice(0, 12))} data-testid="payout-amount" />
        </Field>
        <p className="text-xs text-slate-500">
          {t('security.payout.available')}: <Money tiyn={availableTiyn} /> · {t('security.payout.to')}: {masked}
        </p>
        <Alert tone="blue">{t('security.payout.hint')}</Alert>
        {sent && (
          <>
            <p className="text-sm text-slate-600">{t('security.codeSent')}</p>
            <Field label={t('security.code')}>
              <CodeInput value={code} onValue={setCode} autoFocus data-testid="payout-code" />
            </Field>
          </>
        )}
        {err && <Alert tone="red">{err}</Alert>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t('security.cancel')}
          </Button>
          {!sent ? (
            <Button
              loading={busy}
              disabled={!valid}
              data-testid="payout-send-code"
              onClick={() =>
                void run(async () => {
                  await api.post('/me/payouts/code', { amountTiyn });
                  setSent(true);
                })
              }
            >
              {t('security.sendCode')}
            </Button>
          ) : (
            <Button
              loading={busy}
              disabled={code.length < 4}
              data-testid="payout-confirm"
              onClick={() =>
                void run(async () => {
                  await api.post('/me/payouts', { amountTiyn, code }, key);
                  onDone();
                })
              }
            >
              {t('security.payout.confirm')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** «Вывод средств» in the wallet: requisites, the 24-hour block after changes, requests and their statuses. */
export function PayoutSection({ availableTiyn }: { availableTiyn: number }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { busy, err, run } = useRun();
  const req = useQuery({ queryKey: ['requisites'], queryFn: () => api.get<Requisites>('/me/requisites'), refetchInterval: 10_000 });
  const list = useQuery({ queryKey: ['payouts'], queryFn: () => api.get<PayoutRow[]>('/me/payouts'), refetchInterval: 5000 });
  const [dialog, setDialog] = useState<'requisites' | 'payout' | null>(null);
  const r = req.data;
  const reload = () => {
    setDialog(null);
    void qc.invalidateQueries({ queryKey: ['requisites'] });
    void qc.invalidateQueries({ queryKey: ['payouts'] });
    void qc.invalidateQueries({ queryKey: ['wallet'] });
    void qc.invalidateQueries({ queryKey: ['wallet-entries'] });
  };
  if (!r) return null;
  const canWithdraw = !!r.requisites && !r.blockedUntil && availableTiyn >= 100;
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="font-semibold">{t('security.payout.section')}</h2>
        <Button disabled={!canWithdraw} onClick={() => setDialog('payout')} data-testid="payout-open">
          {t('security.payout.open')}
        </Button>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3 text-sm" data-testid="requisites">
        {r.requisites ? (
          <div className="min-w-0">
            <div className="text-slate-500">{t(`security.requisites.${r.requisites.type}`)}</div>
            <div className="font-medium" data-testid="requisites-masked">
              {r.requisites.masked}
            </div>
            <div className="text-xs text-slate-500">{r.requisites.holderName}</div>
          </div>
        ) : (
          <div className="text-slate-600">{t('security.requisites.none')}</div>
        )}
        <Button variant="secondary" size="sm" onClick={() => setDialog('requisites')} data-testid="requisites-edit">
          {t(r.requisites ? 'security.requisites.change' : 'security.requisites.add')}
        </Button>
      </div>
      {r.blockedUntil && (
        <div className="mt-2" data-testid="payout-blocked">
          <Alert tone="yellow">
            {t(`security.cooldown.${['REQUISITES_CHANGED', 'PHONE_CHANGED', 'NEW_DEVICE'].includes(r.blockedReason ?? '') ? r.blockedReason : 'REQUISITES_CHANGED'}`, {
              until: formatDateTime(r.blockedUntil),
            })}
          </Alert>
        </div>
      )}
      {err && (
        <div className="mt-2">
          <Alert tone="red">{err}</Alert>
        </div>
      )}
      {(list.data?.length ?? 0) > 0 && (
        <ul className="mt-3 divide-y divide-slate-100" data-testid="payouts">
          {(list.data ?? []).map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid="payout-row" data-status={p.status}>
              <div className="min-w-0">
                <Money tiyn={p.amountTiyn} className="font-semibold" />
                <div className="text-xs text-slate-500">
                  {formatDateTime(p.createdAt)} · {p.masked}
                </div>
                {p.closeReason && (
                  <div className="text-xs text-slate-600">
                    {t('security.payout.reason')}: {p.closeReason}
                  </div>
                )}
                {p.dueAt && (
                  <div className="text-xs text-slate-600" data-testid="payout-due">
                    {t('pay.wallet.payoutDue', { when: formatDateTime(p.dueAt) })}
                  </div>
                )}
                {p.bankRef && (
                  <div className="text-xs text-slate-600" data-testid="payout-bank-ref">
                    {t('pay.wallet.payoutRef', { ref: p.bankRef })}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={payoutTone(p.status)}>{t(`security.payoutStatus.${p.status}`)}</Badge>
                {p.status === 'AWAITING_APPROVAL' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={busy}
                    data-testid="payout-cancel"
                    onClick={() =>
                      void run(async () => {
                        await api.del(`/me/payouts/${p.id}`);
                        reload();
                      })
                    }
                  >
                    {t('security.payout.cancel')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {dialog === 'requisites' && <RequisitesDialog holderName={r.holderName} hasOld={!!r.requisites} onClose={() => setDialog(null)} onDone={reload} />}
      {dialog === 'payout' && r.requisites && <PayoutDialog availableTiyn={availableTiyn} masked={r.requisites.masked} onClose={() => setDialog(null)} onDone={reload} />}
    </Card>
  );
}
