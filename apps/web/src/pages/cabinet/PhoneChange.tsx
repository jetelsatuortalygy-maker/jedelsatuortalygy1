import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, CodeInput, Field, Input, Modal, useErrorText } from '@jso/ui';
import { api } from '../../lib/api';

/** Phone change in three steps: code to the current number → the new number → code to the new number. */
export function PhoneChangeDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [step, setStep] = useState<'intro' | 'old' | 'new'>('intro');
  const [oldCode, setOldCode] = useState('');
  const [phone, setPhone] = useState('+7');
  const [newCode, setNewCode] = useState('');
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
  const phoneOk = /^\+\d{11,15}$/.test(phone);
  return (
    <Modal open title={t('security.phone.title')} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        <Alert tone="yellow">{t('security.phone.warning')}</Alert>
        {step === 'intro' && <p className="text-sm text-slate-700">{t('security.phone.intro')}</p>}
        {step === 'old' && (
          <>
            <p className="text-sm text-slate-600">{t('security.phone.oldCodeSent')}</p>
            <Field label={t('security.phone.oldCode')}>
              <CodeInput value={oldCode} onValue={setOldCode} autoFocus data-testid="phone-old-code" />
            </Field>
            <Field label={t('security.phone.newPhone')}>
              <Input value={phone} inputMode="tel" onChange={(e) => setPhone(`+${e.target.value.replace(/\D/g, '').slice(0, 15)}`)} data-testid="phone-new" />
            </Field>
          </>
        )}
        {step === 'new' && (
          <>
            <p className="text-sm text-slate-600">{t('security.phone.newCodeSent', { phone })}</p>
            <Field label={t('security.phone.newCode')}>
              <CodeInput value={newCode} onValue={setNewCode} autoFocus data-testid="phone-new-code" />
            </Field>
          </>
        )}
        {err && <Alert tone="red">{err}</Alert>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t('security.cancel')}
          </Button>
          {step === 'intro' && (
            <Button
              loading={busy}
              data-testid="phone-send-code"
              onClick={() =>
                void run(async () => {
                  await api.post('/me/phone/change/code');
                  setStep('old');
                })
              }
            >
              {t('security.sendCode')}
            </Button>
          )}
          {step === 'old' && (
            <Button
              loading={busy}
              disabled={oldCode.length < 4 || !phoneOk}
              data-testid="phone-next"
              onClick={() =>
                void run(async () => {
                  await api.post('/me/phone/change/start', { newPhone: phone, code: oldCode });
                  setStep('new');
                })
              }
            >
              {t('security.phone.next')}
            </Button>
          )}
          {step === 'new' && (
            <Button
              loading={busy}
              disabled={newCode.length < 4}
              data-testid="phone-confirm"
              onClick={() =>
                void run(async () => {
                  await api.post('/me/phone/change/complete', { newPhone: phone, code: newCode });
                  onDone();
                })
              }
            >
              {t('security.phone.confirm')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
