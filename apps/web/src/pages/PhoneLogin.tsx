import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  CodeInput,
  Field,
  Input,
  currentLang,
  deviceId,
  useErrorText,
  useMeta,
  type MeView,
} from '@jso/ui';
import { api } from '../lib/api';
import { useSetMe } from '../lib/auth';
import { useResendTimer } from './LoginPage';

/** Documents accepted by entering the code (D22, docs/09 §1.2). */
const SIGN_IN_DOCS = ['PUBLIC_OFFER', 'PERSONAL_DATA_CONSENT', 'PRIVACY_POLICY'];

interface LegalRow {
  type: string;
  version: number;
  title: string;
}

/** `manual` = «до ТОО»: phone sign-in and an анкета checked by an administrator (stage 14). */
export function useManualIdentity(): boolean {
  return useMeta(api).data?.identity === 'manual';
}

/** Shows a phone as typed but keeps only what matters: `+7 701 234 56 78`. */
function formatPhone(raw: string): string {
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('8')) d = `7${d.slice(1)}`;
  if (!d.startsWith('7')) d = `7${d}`;
  d = d.slice(0, 11);
  const p = [d.slice(1, 4), d.slice(4, 7), d.slice(7, 9), d.slice(9, 11)].filter(Boolean);
  return `+7${p.length ? ' ' : ''}${p.join(' ')}`;
}

/**
 * One screen for signing in and opening an account (docs/09 §1.1): phone → SMS code. The text under the code says
 * that entering it accepts the offer, the consent and the policy; their current versions go with the code.
 */
export function PhoneLogin({ next, mode }: { next: string; mode: 'login' | 'register' }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const nav = useNavigate();
  const setMe = useSetMe();
  const [phone, setPhone] = useState('+7 ');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [left, startTimer] = useResendTimer();
  const docs = useQuery({
    queryKey: ['legal', currentLang()],
    queryFn: () => api.get<LegalRow[]>(`/legal?lang=${currentLang()}`),
  });
  const list = (docs.data ?? []).filter((d) => SIGN_IN_DOCS.includes(d.type));
  const digits = phone.replace(/\D/g, '');

  async function requestCode(e?: FormEvent) {
    e?.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const r = await api.post<{ maskedPhone: string }>('/auth/phone/code', {
        phone: `+${digits}`,
        lang: currentLang(),
      });
      setSentTo(r.maskedPhone);
      startTimer();
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const me = await api.post<MeView & { isNew: boolean }>('/auth/phone/verify', {
        phone: `+${digits}`,
        code,
        lang: currentLang(),
        acceptedDocuments: list.map((d) => ({ type: d.type, version: d.version })),
        fingerprint: deviceId(),
      });
      setMe(me);
      // A new number lands in the cabinet with the анкета open; a known one goes where it was heading.
      nav(me.isNew ? '/cabinet?welcome=1#kyc' : next, { replace: true });
    } catch (x) {
      setErr(errText(x));
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  if (!sentTo)
    return (
      <form onSubmit={(e) => void requestCode(e)} className="space-y-4">
        <p className="text-sm text-slate-600">
          {t(mode === 'register' ? 'kyc.login.registerLead' : 'kyc.login.lead')}
        </p>
        <Field label={t('kyc.login.phone')} hint={t('kyc.login.phoneHint')}>
          <Input
            value={phone}
            onChange={(e) => setPhone(formatPhone(e.target.value))}
            inputMode="tel"
            autoComplete="tel"
            placeholder="+7 700 000 00 00"
            data-testid="phone-input"
          />
        </Field>
        {err && <Alert tone="red">{err}</Alert>}
        <Button
          type="submit"
          className="w-full"
          loading={busy}
          disabled={digits.length !== 11}
          data-testid="phone-get-code"
        >
          {t('auth.login.getCode')}
        </Button>
      </form>
    );

  return (
    <form onSubmit={(e) => void verify(e)} className="space-y-4">
      <Alert tone="blue">{t('auth.login.codeSent', { phone: sentTo })}</Alert>
      <Field label={t('auth.login.code')}>
        <CodeInput value={code} onValue={setCode} autoFocus data-testid="phone-code" />
      </Field>
      <p className="text-xs leading-relaxed text-slate-600" data-testid="phone-consents">
        {t('kyc.login.consentLead')}{' '}
        {list.map((d, i) => (
          <span key={d.type}>
            <Link to={`/rules/${d.type}`} target="_blank" className="text-brand-700 underline">
              «{d.title}»
            </Link>
            {i < list.length - 2 ? ', ' : i === list.length - 2 ? ` ${t('kyc.login.and')} ` : '.'}
          </span>
        ))}
      </p>
      {err && <Alert tone="red">{err}</Alert>}
      <Button
        type="submit"
        className="w-full"
        loading={busy}
        disabled={code.length !== 6 || list.length === 0}
        data-testid="phone-submit"
      >
        {t('kyc.login.confirm')}
      </Button>
      <div className="flex justify-between text-sm">
        <button type="button" className="text-slate-600" onClick={() => setSentTo(null)}>
          {t('kyc.login.changePhone')}
        </button>
        <button
          type="button"
          className="text-brand-700 disabled:text-slate-400"
          disabled={left > 0 || busy}
          onClick={() => void requestCode()}
        >
          {left > 0 ? t('auth.login.resendIn', { sec: left }) : t('auth.login.resend')}
        </button>
      </div>
    </form>
  );
}
