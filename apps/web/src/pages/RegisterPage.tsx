import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Card,
  CodeInput,
  Field,
  Input,
  Spinner,
  cx,
  currentLang,
  deviceId,
  useErrorText,
  type MeView,
} from '@jso/ui';
import { api } from '../lib/api';
import { useSetMe } from '../lib/auth';
import { Consents, useConsents } from './Consents';
import { useResendTimer } from './LoginPage';
import { PhoneLogin, useManualIdentity } from './PhoneLogin';

interface RegStatus {
  registrationId: string;
  status: 'PENDING' | 'VERIFIED' | 'REJECTED' | 'RETRY';
  errorCode: string | null;
  fullName: string | null;
  maskedIin: string | null;
}

const STEPS = ['type', 'iin', 'check', 'phone'] as const;
type Step = (typeof STEPS)[number];

export function RegisterPage() {
  // «До ТОО» (stage 14): an account is opened by phone; the ИИН goes into the анкета in the cabinet.
  return useManualIdentity() ? <PhoneRegister /> : <ProviderRegister />;
}

function PhoneRegister() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-md space-y-4">
      <h1 className="text-2xl font-semibold">{t('auth.register.title')}</h1>
      <Card>
        <PhoneLogin next="/cabinet" mode="register" />
      </Card>
      <p className="text-center text-sm text-slate-600">{t('kyc.login.registerAfter')}</p>
    </div>
  );
}

function ProviderRegister() {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>('type');
  const [token, setToken] = useState<string | null>(null);
  // Stage 12: a bank employee signs up as a person, then adds the bank in the cabinet (the form opens by itself).
  const [asBank, setAsBank] = useState(false);
  return (
    <div className="mx-auto max-w-md space-y-4">
      <h1 className="text-2xl font-semibold">{t('auth.register.title')}</h1>
      <ol
        className="flex gap-1"
        aria-label={t('auth.register.stepOf', { n: STEPS.indexOf(step) + 1, total: STEPS.length })}
      >
        {STEPS.map((s, i) => (
          <li key={s} className="flex-1">
            <div
              className={cx('h-1.5 rounded-full', i <= STEPS.indexOf(step) ? 'bg-brand-600' : 'bg-slate-200')}
            />
            <div
              className={cx(
                'mt-1 hidden text-xs sm:block',
                i === STEPS.indexOf(step) ? 'font-medium text-slate-900' : 'text-slate-500',
              )}
            >
              {t(`auth.register.steps.${s}`)}
            </div>
          </li>
        ))}
      </ol>
      <p className="text-xs text-slate-500 sm:hidden">
        {t('auth.register.stepOf', { n: STEPS.indexOf(step) + 1, total: STEPS.length })} ·{' '}
        {t(`auth.register.steps.${step}`)}
      </p>
      <Card>
        {step === 'type' && (
          <TypeStep
            onPerson={(bank) => {
              setAsBank(bank);
              setStep('iin');
            }}
          />
        )}
        {step === 'iin' && (
          <IinStep
            onBack={() => setStep('type')}
            onStarted={(tk) => {
              setToken(tk);
              setStep('check');
            }}
          />
        )}
        {step === 'check' && token && (
          <CheckStep token={token} onVerified={() => setStep('phone')} onRestart={() => setStep('iin')} />
        )}
        {step === 'phone' && token && <PhoneStep token={token} asBank={asBank} />}
      </Card>
      <p className="text-center text-sm text-slate-600">
        {t('auth.login.haveAccount')}{' '}
        <Link to="/login" className="font-medium text-brand-700">
          {t('common.nav.login')}
        </Link>
      </p>
    </div>
  );
}

function TypeStep({ onPerson }: { onPerson: (asBank: boolean) => void }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [bankOpen, setBankOpen] = useState(false);
  const opt = (title: string, hint: string, onClick: () => void, testId: string) => (
    <button
      onClick={onClick}
      className="w-full rounded-lg border border-slate-200 p-4 text-left hover:border-brand-500 hover:bg-brand-50"
      data-testid={testId}
    >
      <div className="font-medium">{title}</div>
      <div className="mt-1 text-sm text-slate-600">{hint}</div>
    </button>
  );
  return (
    <div className="space-y-3">
      {opt(t('auth.register.person'), t('auth.register.personHint'), () => onPerson(false), 'reg-type-person')}
      {opt(
        t('auth.register.foreigner'),
        t('auth.register.foreignerHint'),
        () => nav('/login?tab=eds'),
        'reg-type-foreigner',
      )}
      {opt(t('bank.register.title'), t('bank.register.hint'), () => setBankOpen((v) => !v), 'reg-type-bank')}
      {bankOpen && (
        <div className="rounded-lg border border-brand-200 bg-brand-50 p-4" data-testid="reg-bank-path">
          <div className="text-sm font-medium">{t('bank.register.stepsTitle')}</div>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-700">
            {(['step1', 'step2', 'step3', 'step4'] as const).map((k) => (
              <li key={k}>{t(`bank.register.${k}`)}</li>
            ))}
          </ol>
          <Button className="mt-3 w-full" onClick={() => onPerson(true)} data-testid="reg-bank-start">
            {t('bank.register.start')}
          </Button>
        </div>
      )}
      <p className="text-xs text-slate-500">{t('auth.register.company')}</p>
    </div>
  );
}

function IinStep({ onBack, onStarted }: { onBack: () => void; onStarted: (token: string) => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const consents = useConsents();
  const [iin, setIin] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const r = await api.post<{ token: string }>('/auth/register/start', {
        iin,
        lang: currentLang(),
        acceptedDocuments: consents.accepted,
      });
      onStarted(r.token);
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4">
      <Field label={t('auth.register.iin')}>
        <Input
          value={iin}
          onChange={(e) => setIin(e.target.value.replace(/\D/g, '').slice(0, 12))}
          inputMode="numeric"
          placeholder="000000000000"
          data-testid="reg-iin"
        />
      </Field>
      <Consents state={consents} />
      {err && <Alert tone="red">{err}</Alert>}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={onBack}>
          {t('common.back')}
        </Button>
        <Button
          type="submit"
          className="flex-1"
          loading={busy}
          disabled={iin.length !== 12 || !consents.allAccepted}
          data-testid="reg-start"
        >
          {t('auth.register.startCheck')}
        </Button>
      </div>
      {!consents.allAccepted && <p className="text-xs text-slate-500">{t('auth.register.acceptAll')}</p>}
    </form>
  );
}

function CheckStep({
  token,
  onVerified,
  onRestart,
}: {
  token: string;
  onVerified: () => void;
  onRestart: () => void;
}) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [err, setErr] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['reg', token],
    queryFn: () => api.post<RegStatus>('/auth/register/status', { token }),
    refetchInterval: (query) => (query.state.data?.status === 'PENDING' ? 1500 : false),
  });
  const st = q.data;
  async function retry() {
    setErr(null);
    try {
      await api.post('/auth/register/retry', { token });
      await q.refetch();
    } catch (x) {
      setErr(errText(x));
    }
  }
  if (!st || st.status === 'PENDING')
    return (
      <div className="flex items-center gap-3 py-6" data-testid="reg-checking">
        <Spinner className="h-6 w-6" />
        <span>{t('auth.register.checking')}</span>
      </div>
    );
  if (st.status === 'VERIFIED')
    return (
      <div className="space-y-4">
        <Alert tone="green">{t('auth.register.verified', { name: st.fullName ?? '' })}</Alert>
        <p className="text-sm text-slate-600">ИИН {st.maskedIin}</p>
        <Button className="w-full" onClick={onVerified} data-testid="reg-next-phone">
          {t('common.next')}
        </Button>
      </div>
    );
  if (st.status === 'RETRY')
    return (
      <div className="space-y-4">
        <Alert tone="yellow">{t('auth.register.retryState')}</Alert>
        {err && <Alert tone="red">{err}</Alert>}
        <Button className="w-full" onClick={() => void retry()} data-testid="reg-retry">
          {t('common.retry')}
        </Button>
      </div>
    );
  return (
    <div className="space-y-4">
      <Alert tone="red">{t('auth.register.rejected')}</Alert>
      <Button variant="secondary" className="w-full" onClick={onRestart}>
        {t('common.back')}
      </Button>
    </div>
  );
}

function PhoneStep({ token, asBank }: { token: string; asBank: boolean }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const nav = useNavigate();
  const setMe = useSetMe();
  const [phone, setPhone] = useState('+7');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [left, startTimer] = useResendTimer();
  useEffect(() => setErr(null), [phone]);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const r = await api.post<{ maskedPhone: string }>('/auth/register/phone', { token, phone });
      setSentTo(r.maskedPhone);
      startTimer();
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  }
  async function complete(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const me = await api.post<MeView>('/auth/register/complete', {
        token,
        phone,
        code,
        fingerprint: deviceId(),
      });
      setMe(me);
      nav(asBank ? '/cabinet?addBank=1' : '/cabinet', { replace: true });
    } catch (x) {
      setErr(errText(x));
      setCode('');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(e) => void (sentTo ? complete(e) : send(e))} className="space-y-4">
      <Field label={t('auth.register.phone')}>
        <Input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          inputMode="tel"
          autoComplete="tel"
          disabled={!!sentTo}
          data-testid="reg-phone"
        />
      </Field>
      {sentTo && (
        <Field label={t('auth.login.code')} hint={t('auth.login.codeSent', { phone: sentTo })}>
          <CodeInput value={code} onValue={setCode} autoFocus data-testid="reg-code" />
        </Field>
      )}
      {err && <Alert tone="red">{err}</Alert>}
      <Button
        type="submit"
        className="w-full"
        loading={busy}
        disabled={!!sentTo && code.length !== 6}
        data-testid={sentTo ? 'reg-complete' : 'reg-send-code'}
      >
        {sentTo ? t('auth.register.finish') : t('auth.register.sendCode')}
      </Button>
      {sentTo && (
        <button
          type="button"
          className="w-full text-sm text-brand-700 disabled:text-slate-400"
          disabled={left > 0}
          onClick={() => void send()}
        >
          {left > 0 ? t('auth.login.resendIn', { sec: left }) : t('auth.login.resend')}
        </button>
      )}
    </form>
  );
}
