import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  CodeInput,
  Field,
  Input,
  Select,
  currentLang,
  deviceId,
  useErrorText,
  useMeta,
  type MeView,
} from '@jso/ui';
import { api } from '../lib/api';
import { useSetMe } from '../lib/auth';
import { Consents, useConsents } from './Consents';

const DEMO_CERTS = ['DEMO-NONRES-001', 'DEMO-NONRES-002'];

/** Encodes the demo "signature" exactly like the ЭЦП simulator expects (base64 of {cert, nonce}). */
function demoSign(cert: string, nonce: string): string {
  return btoa(JSON.stringify({ cert, nonce }));
}

type EdsResult =
  { status: 'LOGGED_IN'; me: MeView } | { status: 'REGISTRATION_REQUIRED'; token: string; fullName: string };

export function EdsLogin({ next }: { next: string }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const meta = useMeta(api);
  const nav = useNavigate();
  const setMe = useSetMe();
  const [cert, setCert] = useState(DEMO_CERTS[0]);
  const [reg, setReg] = useState<{ token: string; fullName: string } | null>(null);
  const [phone, setPhone] = useState('+7');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const consents = useConsents();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const demo = meta.data?.mode === 'demo';

  async function run(fn: () => Promise<void>) {
    setErr(null);
    setBusy(true);
    try {
      await fn();
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  }

  const sign = () =>
    run(async () => {
      const { nonce } = await api.post<{ nonce: string }>('/auth/eds/challenge');
      const r = await api.post<EdsResult>('/auth/eds/verify', {
        nonce,
        cms: demoSign(cert, nonce),
        fingerprint: deviceId(),
      });
      if (r.status === 'LOGGED_IN') {
        setMe(r.me);
        nav(next, { replace: true });
      } else setReg({ token: r.token, fullName: r.fullName });
    });

  const sendCode = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const r = await api.post<{ maskedPhone: string }>('/auth/eds/register/phone', {
        token: reg!.token,
        phone,
        lang: currentLang(),
      });
      setSentTo(r.maskedPhone);
    });
  };

  const complete = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const me = await api.post<MeView>('/auth/eds/register/complete', {
        token: reg!.token,
        phone,
        code,
        lang: currentLang(),
        acceptedDocuments: consents.accepted,
        fingerprint: deviceId(),
      });
      setMe(me);
      nav(next, { replace: true });
    });
  };

  if (reg)
    return (
      <form onSubmit={sentTo ? complete : sendCode} className="space-y-4">
        <h2 className="font-semibold">{t('auth.eds.registerTitle')}</h2>
        <Alert tone="green">{t('auth.eds.certOwner', { name: reg.fullName })}</Alert>
        <Consents state={consents} />
        <Field label={t('auth.register.phone')}>
          <Input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            inputMode="tel"
            disabled={!!sentTo}
            data-testid="eds-phone"
          />
        </Field>
        {sentTo && (
          <Field label={t('auth.login.code')} hint={t('auth.login.codeSent', { phone: sentTo })}>
            <CodeInput value={code} onValue={setCode} data-testid="eds-code" />
          </Field>
        )}
        {err && <Alert tone="red">{err}</Alert>}
        <Button
          type="submit"
          className="w-full"
          loading={busy}
          disabled={!consents.allAccepted || (!!sentTo && code.length !== 6)}
        >
          {sentTo ? t('auth.register.finish') : t('auth.register.sendCode')}
        </Button>
      </form>
    );

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">{t('auth.eds.intro')}</p>
      {demo ? (
        <Field label={t('auth.eds.demoCert')}>
          <Select value={cert} onChange={(e) => setCert(e.target.value)} data-testid="eds-cert">
            {DEMO_CERTS.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
      ) : (
        <Alert tone="yellow">{t('auth.eds.ncaRequired')}</Alert>
      )}
      {err && <Alert tone="red">{err}</Alert>}
      <Button
        className="w-full"
        loading={busy}
        disabled={!demo}
        onClick={() => void sign()}
        data-testid="eds-sign"
      >
        {t('auth.eds.sign')}
      </Button>
    </div>
  );
}
