import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Field, Modal, Textarea, useErrorText } from '@jso/ui';

/** Modal asking for a mandatory reason before an admin action (every admin action keeps a reason in the audit log). */
export function useReasonDialog() {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [state, setState] = useState<{ title: string; run: (reason: string) => Promise<unknown> } | null>(
    null,
  );
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ask = (title: string, run: (reason: string) => Promise<unknown>) => {
    setReason('');
    setErr(null);
    setState({ title, run });
  };
  const dialog = (
    <Modal open={!!state} title={state?.title ?? ''} onClose={() => setState(null)}>
      <div className="space-y-3">
        <Field label={t('admin.common.reason')}>
          <Textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            autoFocus
            data-testid="reason-input"
          />
        </Field>
        {err && <Alert tone="red">{err}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setState(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={reason.trim().length < 3}
            data-testid="reason-confirm"
            onClick={async () => {
              setBusy(true);
              setErr(null);
              try {
                await state!.run(reason.trim());
                setState(null);
              } catch (e) {
                setErr(errText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('common.confirm')}
          </Button>
        </div>
        {reason.trim().length < 3 && (
          <p className="text-xs text-slate-500">{t('admin.common.reasonRequired')}</p>
        )}
      </div>
    </Modal>
  );
  return { ask, dialog };
}
