import { useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { kycAllows, type KycAction, type KycStatus } from '@jso/shared';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  Select,
  currentLang,
  formatDateTime,
  newIdempotencyKey,
  useErrorText,
} from '@jso/ui';
import { api } from '../../lib/api';
import { useMe } from '../../lib/auth';

interface KycView {
  status: KycStatus;
  resident: boolean | null;
  fullName: string | null;
  maskedIin: string | null;
  maskedPassport: string | null;
  country: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  rejectReason: string | null;
  rejectComment: string | null;
}

const statusTone = { NONE: 'yellow', PENDING: 'blue', VERIFIED: 'green', REJECTED: 'red' } as const;

/** Countries offered first in the non-resident form; the names come from the browser in the user's language. */
const COUNTRIES = [
  'RU',
  'UZ',
  'KG',
  'TJ',
  'TM',
  'CN',
  'TR',
  'AZ',
  'AM',
  'GE',
  'BY',
  'UA',
  'MN',
  'KR',
  'JP',
  'IN',
  'AE',
  'DE',
  'GB',
  'US',
  'FR',
  'IT',
  'ES',
  'PL',
  'IL',
  'CA',
];

function useCountryNames() {
  const lang = currentLang();
  return useMemo(() => {
    const names = new Intl.DisplayNames([lang === 'zh-Hans' ? 'zh-Hans' : lang, 'ru'], { type: 'region' });
    return COUNTRIES.map((c) => ({ code: c, name: names.of(c) ?? c })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }, [lang]);
}

/**
 * «Анкета» in the cabinet (docs/09 §1.3): the person sends ФИО, ИИН (or passport) and a photo of the document; an
 * administrator checks it. Until then the account may only browse, draft a lot and apply.
 */
export function KycCard() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const q = useQuery({ queryKey: ['kyc'], queryFn: () => api.get<KycView>('/me/kyc') });
  const k = q.data;
  if (!k) return null;
  const showForm = k.status === 'NONE' || k.status === 'REJECTED';
  return (
    <Card>
      <div id="kyc" className="mb-2 flex flex-wrap items-center justify-between gap-2 scroll-mt-24">
        <h2 className="font-semibold">{t('kyc.card.title')}</h2>
        <Badge tone={statusTone[k.status]}>
          <span data-testid="kyc-status">{t(`kyc.status.${k.status}`)}</span>
        </Badge>
      </div>
      {params.get('welcome') === '1' && k.status === 'NONE' && (
        <div className="mb-3">
          <Alert tone="green" title={t('kyc.card.welcomeTitle')}>
            {t('kyc.card.welcome')}
          </Alert>
        </div>
      )}
      {k.status === 'NONE' && <p className="mb-3 text-sm text-slate-600">{t('kyc.card.leadNone')}</p>}
      {k.status === 'PENDING' && (
        <Alert tone="blue" title={t('kyc.card.pendingTitle')}>
          <span data-testid="kyc-pending">{t('kyc.card.pending')}</span>
        </Alert>
      )}
      {k.status === 'REJECTED' && (
        <div className="mb-3">
          <Alert tone="red" title={t('kyc.card.rejectedTitle')}>
            <span data-testid="kyc-reject-reason">
              {k.rejectReason ? t(`kyc.reason.${k.rejectReason}`) : ''}
            </span>
            {k.rejectComment && <span className="mt-1 block">{k.rejectComment}</span>}
          </Alert>
        </div>
      )}
      {(k.status === 'PENDING' || k.status === 'VERIFIED') && (
        <dl className="mt-2 text-sm">
          <div className="flex justify-between gap-3 border-b border-slate-100 py-2">
            <dt className="text-slate-500">{t('kyc.form.fullName')}</dt>
            <dd className="text-right font-medium">{k.fullName}</dd>
          </div>
          <div className="flex justify-between gap-3 border-b border-slate-100 py-2">
            <dt className="text-slate-500">
              {k.resident ? t('auth.cabinet.iin') : t('kyc.form.passportNo')}
            </dt>
            <dd className="text-right font-medium" data-testid="kyc-subject">
              {k.resident ? k.maskedIin : `${k.maskedPassport ?? ''} · ${k.country ?? ''}`}
            </dd>
          </div>
          {k.submittedAt && (
            <div className="flex justify-between gap-3 py-2">
              <dt className="text-slate-500">
                {t(k.status === 'VERIFIED' ? 'kyc.card.verifiedAt' : 'kyc.card.submittedAt')}
              </dt>
              <dd className="text-right">
                {formatDateTime(k.status === 'VERIFIED' ? (k.reviewedAt ?? k.submittedAt) : k.submittedAt)}
              </dd>
            </div>
          )}
        </dl>
      )}
      {showForm && <KycForm previous={k} />}
    </Card>
  );
}

function KycForm({ previous }: { previous: KycView }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const qc = useQueryClient();
  const countries = useCountryNames();
  const [resident, setResident] = useState(previous.resident ?? true);
  const [fullName, setFullName] = useState(previous.fullName ?? '');
  const [iin, setIin] = useState('');
  const [country, setCountry] = useState(previous.country ?? '');
  const [passportNo, setPassportNo] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // One key per filled-in form: a double click or a lost answer never sends the анкета twice.
  const [key, setKey] = useState(newIdempotencyKey);

  const ready =
    fullName.trim().length >= 5 &&
    files.length >= 1 &&
    (resident ? iin.length === 12 : country.length === 2 && passportNo.trim().length >= 5);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const ids: string[] = [];
      for (const f of files) {
        const fd = new FormData();
        fd.append('kind', 'ID_DOC');
        fd.append('file', f);
        ids.push((await api.request<{ id: string }>('/files', { method: 'POST', body: fd })).id);
      }
      const body = resident
        ? { resident: true, fullName: fullName.trim(), iin, idDocFileIds: ids }
        : {
            resident: false,
            fullName: fullName.trim(),
            country,
            passportNo: passportNo.trim(),
            idDocFileIds: ids,
          };
      await api.post('/me/kyc', body, key);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['kyc'] }),
        qc.invalidateQueries({ queryKey: ['me'] }),
      ]);
    } catch (x) {
      setErr(errText(x));
      setKey(newIdempotencyKey());
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="mt-3 space-y-3" data-testid="kyc-form">
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4"
          checked={!resident}
          onChange={(e) => setResident(!e.target.checked)}
          data-testid="kyc-nonresident"
        />
        <span>
          <span className="font-medium">{t('kyc.form.nonResident')}</span>
          <span className="block text-xs text-slate-500">{t('kyc.form.nonResidentHint')}</span>
        </span>
      </label>
      <Field
        label={t('kyc.form.fullName')}
        hint={t(resident ? 'kyc.form.fullNameHint' : 'kyc.form.fullNameLatinHint')}
      >
        <Input
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          autoComplete="name"
          data-testid="kyc-fullname"
        />
      </Field>
      {resident ? (
        <Field label={t('auth.cabinet.iin')} hint={t('kyc.form.iinHint')}>
          <Input
            value={iin}
            onChange={(e) => setIin(e.target.value.replace(/\D/g, '').slice(0, 12))}
            inputMode="numeric"
            placeholder="000000000000"
            data-testid="kyc-iin"
          />
        </Field>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('kyc.form.country')}>
            <Select value={country} onChange={(e) => setCountry(e.target.value)} data-testid="kyc-country">
              <option value="">—</option>
              {countries.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('kyc.form.passportNo')}>
            <Input
              value={passportNo}
              onChange={(e) => setPassportNo(e.target.value.toUpperCase().slice(0, 20))}
              data-testid="kyc-passport"
            />
          </Field>
        </div>
      )}
      <Field
        label={t(resident ? 'kyc.form.photoId' : 'kyc.form.photoPassport')}
        hint={t('kyc.form.photoHint')}
      >
        <input
          type="file"
          accept="image/jpeg,image/png,application/pdf"
          multiple
          onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 2))}
          className="text-sm"
          data-testid="kyc-files"
        />
      </Field>
      {err && <Alert tone="red">{err}</Alert>}
      <Button
        type="submit"
        className="w-full sm:w-auto"
        loading={busy}
        disabled={!ready}
        data-testid="kyc-submit"
      >
        {t('kyc.form.submit')}
      </Button>
      <p className="text-xs text-slate-500">{t('kyc.form.privacy')}</p>
    </form>
  );
}

/**
 * Explains why a button waits (docs/09 §1.3) and leads to the анкета. Renders nothing when the action is allowed or the
 * account is not in the manual mode (profiles from Smart Bridge are verified from the start).
 */
export function KycNotice({ action }: { action: KycAction }) {
  const { t } = useTranslation();
  const status = useMe().data?.kycStatus;
  if (!status || kycAllows(status, action)) return null;
  return (
    <Alert
      tone={status === 'PENDING' ? 'blue' : 'yellow'}
      title={t(status === 'PENDING' ? 'kyc.notice.pendingTitle' : 'kyc.notice.requiredTitle')}
    >
      <span data-testid="kyc-notice">
        {t(status === 'PENDING' ? 'kyc.notice.pending' : 'kyc.notice.required')}
      </span>{' '}
      <Link to="/cabinet#kyc" className="font-medium underline" data-testid="kyc-notice-link">
        {t('kyc.notice.open')}
      </Link>
    </Alert>
  );
}

/** True when the account may do the action now (buttons are disabled otherwise; the server checks again). */
export function useKycAllows(action: KycAction): boolean {
  const status = useMe().data?.kycStatus;
  return !status || kycAllows(status, action);
}
