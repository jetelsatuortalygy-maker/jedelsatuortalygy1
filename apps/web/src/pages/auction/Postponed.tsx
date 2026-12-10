import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, CodeInput, Field, Modal, Money, newIdempotencyKey, useErrorText } from '@jso/ui';
import { formatAlmaty, formatTenge, formatTiyn } from '@jso/shared';
import { api } from '../../lib/api';

export interface PostponedInfo {
  count: number;
  max: number;
  originalStartsAt: string;
}

/**
 * «Торги перенесены на …» (docs/09 §3.6): the new date, the applications against the quorum, the postponement number
 * and the original date. A postponement by an administrator (not counted) gets the short sentence.
 */
export function PostponedBanner({
  postponed,
  startsAt,
  admissionClosesAt,
  admitted,
  quorum,
  heldPriceTenge,
}: {
  postponed: PostponedInfo;
  startsAt: string;
  admissionClosesAt: string;
  admitted: number | null;
  quorum: number;
  /** The descent stays frozen at this price until the new stop of applications. */
  heldPriceTenge?: number | null;
}) {
  const { t } = useTranslation();
  const when = `${formatAlmaty(startsAt)} ${t('ds.almaty')}`;
  const title =
    postponed.count > 0 && admitted !== null
      ? t('pt.postponed.banner', { when, admitted, quorum, no: postponed.count, max: postponed.max })
      : t('pt.postponed.bannerAdmin', { when });
  return (
    <div data-testid="postponed-banner">
      <Alert tone="yellow" title={title}>
        <span className="block">
          {t('pt.postponed.applicationsUntil', {
            until: `${formatAlmaty(admissionClosesAt)} ${t('ds.almaty')}`,
          })}
        </span>
        <span className="block text-[13px]" data-testid="postponed-original">
          {t('pt.postponed.original', { when: formatAlmaty(postponed.originalStartsAt) })}
        </span>
        {heldPriceTenge != null && (
          <span className="mt-1 block" data-testid="postponed-held">
            {t('pt.postponed.priceHeld', { price: formatTenge(BigInt(heldPriceTenge)) })}
          </span>
        )}
      </Alert>
    </div>
  );
}

/** «Выйти и вернуть аванс» with its confirmation by an SMS code (docs/09 §3.7). The server decides whether it is allowed. */
export function ExitButton({
  participationId,
  amountTiyn,
  onDone,
  className,
}: {
  participationId: string;
  amountTiyn: number;
  onDone: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" className={className} onClick={() => setOpen(true)} data-testid="exit-open">
        {t('pt.exit.button')}
      </Button>
      {open && (
        <ExitDialog
          participationId={participationId}
          amountTiyn={amountTiyn}
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            onDone();
          }}
        />
      )}
    </>
  );
}

function ExitDialog({
  participationId,
  amountTiyn,
  onClose,
  onDone,
}: {
  participationId: string;
  amountTiyn: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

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
      await api.post(`/participations/${participationId}/exit/code`, {});
      setSent(true);
      setCode('');
    });
  const confirm = () =>
    run(async () => {
      await api.post(`/participations/${participationId}/exit`, { code }, newIdempotencyKey());
      onDone();
    });

  return (
    <Modal open danger title={t('pt.exit.title')} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        <div className="text-sm text-ink-2">
          {t('pay.page.amount')}: <Money tiyn={amountTiyn} className="font-semibold text-ink" />
        </div>
        <p className="text-sm text-ink-2" data-testid="exit-text">
          {t('pt.exit.text', { amount: formatTiyn(BigInt(amountTiyn)) })}
        </p>
        {sent && (
          <Field label={t('pay.code.label')} hint={t('pt.exit.codeSent')}>
            <CodeInput value={code} onValue={setCode} autoFocus data-testid="exit-code" />
          </Field>
        )}
        {err && (
          <Alert tone="red">
            <span data-testid="exit-error">{err}</span>
          </Alert>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {sent && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void sendCode()}
              data-testid="exit-code-resend"
            >
              {t('security.sendCode')}
            </Button>
          )}
          {!sent ? (
            <Button loading={busy} onClick={() => void sendCode()} data-testid="exit-code-get">
              {t('pt.exit.getCode')}
            </Button>
          ) : (
            <Button
              variant="danger"
              loading={busy}
              disabled={code.length < 6}
              onClick={() => void confirm()}
              data-testid="exit-confirm"
            >
              {t('pt.exit.confirm')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
