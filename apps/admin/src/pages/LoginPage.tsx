import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Card,
  CodeInput,
  DemoBanner,
  DemoPanel,
  Field,
  Icon,
  Input,
  LanguageSwitcher,
  useErrorText,
  useMeta,
} from '@jso/ui';
import { api } from '../lib/api';
import { Mark } from '../AdminLayout';

export function LoginPage() {
  const { t, i18n } = useTranslation();
  const errText = useErrorText();
  const meta = useMeta(api);
  const qc = useQueryClient();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const next = params.get('next')?.startsWith('/') ? params.get('next')! : '/';
  const [step, setStep] = useState<'iin' | 'code' | 'totp'>('iin');
  const [iin, setIin] = useState('');
  // «До ТОО» (stage 14): administrators sign in by phone, then TOTP as before.
  const manual = meta.data?.identity === 'manual';
  const [phone, setPhone] = useState('+7');
  const phoneDigits = phone.replace(/\D/g, '');
  const who = manual ? { phone: `+${phoneDigits}` } : { iin };
  const [code, setCode] = useState('');
  const [totp, setTotp] = useState('');
  const [mfaToken, setMfaToken] = useState('');
  const [enrollment, setEnrollment] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [sentTo, setSentTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const done = async () => {
    // drop the cached «not signed in» answer so the guard asks the server again
    qc.removeQueries({ queryKey: ['admin-me'] });
    nav(next, { replace: true });
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      if (step === 'iin') {
        const r = await api.post<{ maskedPhone: string }>('/admin/auth/code', who);
        setSentTo(r.maskedPhone);
        setStep('code');
      } else if (step === 'code') {
        const r = await api.post<{
          mfaToken: string;
          enrollment: { secret: string; otpauthUrl: string } | null;
        }>('/admin/auth/verify', { ...who, code });
        setMfaToken(r.mfaToken);
        setEnrollment(r.enrollment);
        setStep('totp');
      } else {
        await api.post('/admin/auth/mfa', { mfaToken, totp });
        await done();
      }
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-paper">
      {meta.data?.mode === 'demo' && (
        <DemoBanner
          text={t('common.demoBanner')}
          action={<DemoPanel api={api} kind="admin" onLoggedIn={() => void done()} onUseCode={setCode} />}
        />
      )}
      <header className="flex h-14 items-center justify-between gap-3 bg-white px-4 shadow-[inset_0_-1px_0_rgba(18,26,43,.12)] sm:px-6">
        <span className="flex items-center gap-2.5">
          <Mark />
          <span className="text-[15px] font-semibold">{t('ds.admin.panel')}</span>
        </span>
        <LanguageSwitcher
          value={i18n.language}
          onChange={(l) => void i18n.changeLanguage(l)}
          label={t('common.language')}
        />
      </header>
      <div className="mx-auto w-full max-w-[440px] flex-1 px-4 pb-16 pt-10 sm:pt-16">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-seal-tint text-seal">
            <Icon name="shield" size={24} />
          </span>
          <h1 className="text-h2 text-ink">{t('admin.login.title')}</h1>
        </div>
        <Card className="sm:!p-7">
          <form onSubmit={(e) => void submit(e)} className="space-y-4">
            {step === 'iin' && manual && (
              <Field label={t('kyc.login.phone')}>
                <Input
                  value={phone}
                  onChange={(e) => setPhone(`+${e.target.value.replace(/\D/g, '').slice(0, 11)}`)}
                  inputMode="tel"
                  autoFocus
                  data-testid="admin-phone"
                />
              </Field>
            )}
            {step === 'iin' && !manual && (
              <Field label={t('admin.login.iin')}>
                <Input
                  value={iin}
                  onChange={(e) => setIin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  inputMode="numeric"
                  autoFocus
                  data-testid="admin-iin"
                />
              </Field>
            )}
            {step === 'code' && (
              <Field label={t('auth.login.code')} hint={t('auth.login.codeSent', { phone: sentTo })}>
                <CodeInput value={code} onValue={setCode} autoFocus data-testid="admin-code" />
              </Field>
            )}
            {step === 'totp' && enrollment && (
              <Alert tone="blue" title={t('admin.login.enrollTitle')}>
                <p>{t('admin.login.enrollHint')}</p>
                <p className="mt-2">
                  {t('admin.login.enrollKey')}:{' '}
                  <span className="select-all break-all font-mono font-semibold" data-testid="totp-secret">
                    {enrollment.secret.replace(/(.{4})/g, '$1 ').trim()}
                  </span>
                </p>
                <a className="mt-1 inline-block underline" href={enrollment.otpauthUrl}>
                  {t('admin.login.enrollLink')}
                </a>
              </Alert>
            )}
            {step === 'totp' && (
              <Field label={t('admin.login.totp')} hint={t('admin.login.totpHint')}>
                <CodeInput value={totp} onValue={setTotp} autoFocus data-testid="admin-totp" />
              </Field>
            )}
            {err && <Alert tone="red">{err}</Alert>}
            <Button
              type="submit"
              className="w-full"
              loading={busy}
              disabled={
                (step === 'iin' && (manual ? phoneDigits.length !== 11 : iin.length !== 12)) ||
                (step === 'code' && code.length !== 6) ||
                (step === 'totp' && totp.length !== 6)
              }
              data-testid="admin-login-submit"
            >
              {step === 'iin'
                ? t('auth.login.getCode')
                : step === 'code'
                  ? t('common.next')
                  : t('auth.login.signIn')}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
