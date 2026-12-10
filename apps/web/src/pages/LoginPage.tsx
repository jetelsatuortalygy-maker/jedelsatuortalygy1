import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Card,
  CodeInput,
  Field,
  Input,
  cx,
  deviceId,
  useErrorText,
  type MeView,
} from '@jso/ui';
import { api } from '../lib/api';
import { safeNext, useSetMe } from '../lib/auth';
import { EdsLogin } from './EdsLogin';
import { PhoneLogin, useManualIdentity } from './PhoneLogin';

export function useResendTimer(): [number, () => void] {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const id = setTimeout(() => setLeft((v) => v - 1), 1000);
    return () => clearTimeout(id);
  }, [left]);
  return [left, () => setLeft(60)];
}

export function LoginPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<'sms' | 'eds'>(params.get('tab') === 'eds' ? 'eds' : 'sms');
  const next = safeNext(params.get('next'));
  // «До ТОО» (stage 14): one phone screen for signing in and opening an account; ИИН and ЭЦП are hidden.
  if (useManualIdentity())
    return (
      <div className="mx-auto max-w-md space-y-4">
        <h1 className="text-2xl font-semibold">{t('kyc.login.title')}</h1>
        <Card>
          <PhoneLogin next={next} mode="login" />
        </Card>
      </div>
    );
  return (
    <div className="mx-auto max-w-md space-y-4">
      <h1 className="text-2xl font-semibold">{t('auth.login.title')}</h1>
      <div className="flex rounded-lg bg-slate-100 p-1 text-sm">
        {(['sms', 'eds'] as const).map((k) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={cx(
              'flex-1 rounded-md px-3 py-2',
              tab === k ? 'bg-white font-medium shadow-sm' : 'text-slate-600',
            )}
            data-testid={`login-tab-${k}`}
          >
            {t(k === 'sms' ? 'auth.login.smsTab' : 'auth.login.edsTab')}
          </button>
        ))}
      </div>
      <Card>{tab === 'sms' ? <SmsLogin next={next} /> : <EdsLogin next={next} />}</Card>
      <p className="text-center text-sm text-slate-600">
        {t('auth.login.noAccount')}{' '}
        <Link to="/register" className="font-medium text-brand-700">
          {t('common.nav.register')}
        </Link>
      </p>
    </div>
  );
}

function SmsLogin({ next }: { next: string }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const nav = useNavigate();
  const setMe = useSetMe();
  const [identifier, setIdentifier] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [left, startTimer] = useResendTimer();

  async function requestCode(e?: FormEvent) {
    e?.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const r = await api.post<{ maskedPhone: string }>('/auth/code', { identifier: identifier.trim() });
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
      const me = await api.post<MeView>('/auth/verify', {
        identifier: identifier.trim(),
        code,
        fingerprint: deviceId(),
      });
      setMe(me);
      nav(next, { replace: true });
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
        <Field label={t('auth.login.identifier')} hint={t('auth.login.identifierHint')}>
          <Input
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value.replace(/\D/g, '').slice(0, 12))}
            inputMode="numeric"
            autoComplete="username"
            placeholder="000000000000"
            data-testid="login-identifier"
          />
        </Field>
        {err && <Alert tone="red">{err}</Alert>}
        <Button
          type="submit"
          className="w-full"
          loading={busy}
          disabled={identifier.length !== 12}
          data-testid="login-get-code"
        >
          {t('auth.login.getCode')}
        </Button>
      </form>
    );

  return (
    <form onSubmit={(e) => void verify(e)} className="space-y-4">
      <Alert tone="blue">{t('auth.login.codeSent', { phone: sentTo })}</Alert>
      <Field label={t('auth.login.code')}>
        <CodeInput value={code} onValue={setCode} autoFocus data-testid="login-code" />
      </Field>
      {err && <Alert tone="red">{err}</Alert>}
      <Button
        type="submit"
        className="w-full"
        loading={busy}
        disabled={code.length !== 6}
        data-testid="login-submit"
      >
        {t('auth.login.signIn')}
      </Button>
      <div className="flex justify-between text-sm">
        <button type="button" className="text-slate-600" onClick={() => setSentTo(null)}>
          {t('auth.login.change')}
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
