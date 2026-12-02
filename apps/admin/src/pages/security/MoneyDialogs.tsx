import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Field, Input, Modal, Select, Textarea, newIdempotencyKey, useErrorText } from '@jso/ui';
import { api } from '../../lib/api';

function useSubmit(onDone: () => void) {
  const errText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key] = useState(newIdempotencyKey);
  const submit = async (path: string, body: unknown) => {
    setBusy(true);
    setErr(null);
    try {
      await api.post(path, body, key);
      onDone();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, submit };
}

/** Request to correct a user's balance. Nothing moves until a different admin approves. */
export function AdjustmentDialog({ userId, onClose, onDone }: { userId: string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const { busy, err, submit } = useSubmit(onDone);
  const [sign, setSign] = useState<'+' | '-'>('+');
  const [tenge, setTenge] = useState('');
  const [reason, setReason] = useState('');
  const amount = Number(tenge);
  const valid = Number.isInteger(amount) && amount > 0 && reason.trim().length >= 3;
  return (
    <Modal open title={t('security.admin.money.adjustTitle')} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        <Alert tone="yellow">{t('security.admin.money.fourEyes')}</Alert>
        <Field label={t('security.admin.money.direction')}>
          <Select value={sign} onChange={(e) => setSign(e.target.value as '+' | '-')} data-testid="adjust-sign">
            <option value="+">{t('security.admin.money.credit')}</option>
            <option value="-">{t('security.admin.money.debit')}</option>
          </Select>
        </Field>
        <Field label={t('security.admin.money.amount')}>
          <Input value={tenge} inputMode="numeric" onChange={(e) => setTenge(e.target.value.replace(/\D/g, '').slice(0, 12))} data-testid="adjust-amount" />
        </Field>
        <Field label={t('admin.common.reason')}>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="adjust-reason" />
        </Field>
        {err && <Alert tone="red">{err}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={!valid}
            data-testid="adjust-send"
            onClick={() => void submit('/admin/ledger/adjustments', { userId, amountTiyn: `${sign === '-' ? '-' : ''}${amount * 100}`, reason: reason.trim() })}
          >
            {t('security.admin.money.request')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

interface Candidate {
  participationId: string;
  fullName: string;
  status: string;
  depositTiyn: number;
  lotTitle: string;
}

/** Request to return a deposit by hand (only deposits no deal depends on). A different admin approves. */
export function RefundOverrideDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const { busy, err, submit } = useSubmit(onDone);
  const q = useQuery({ queryKey: ['admin', 'refund-candidates'], queryFn: () => api.get<Candidate[]>('/admin/refund-overrides/candidates') });
  const [id, setId] = useState('');
  const [reason, setReason] = useState('');
  return (
    <Modal open title={t('security.admin.money.refundTitle')} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        <Alert tone="yellow">{t('security.admin.money.fourEyes')}</Alert>
        {q.data?.length === 0 ? (
          <p className="text-sm text-slate-600">{t('security.admin.money.refundEmpty')}</p>
        ) : (
          <Field label={t('security.admin.money.refundWhich')}>
            <Select value={id} onChange={(e) => setId(e.target.value)} data-testid="refund-pick">
              <option value="">—</option>
              {(q.data ?? []).map((c) => (
                <option key={c.participationId} value={c.participationId}>
                  {c.fullName} · {c.lotTitle} · {new Intl.NumberFormat('ru-RU').format(Math.round(c.depositTiyn / 100))} ₸ · {t(`wallet.participationStatus.${c.status}`)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t('admin.common.reason')}>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="refund-reason" />
        </Field>
        {err && <Alert tone="red">{err}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button loading={busy} disabled={!id || reason.trim().length < 3} data-testid="refund-send" onClick={() => void submit('/admin/refund-overrides', { participationId: id, reason: reason.trim() })}>
            {t('security.admin.money.request')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
