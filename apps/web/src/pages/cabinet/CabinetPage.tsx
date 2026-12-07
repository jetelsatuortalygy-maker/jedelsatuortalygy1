import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, useNavigate, useSearchParams } from 'react-router-dom';
import { PhoneChangeDialog } from './PhoneChange';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  PageTitle,
  Select,
  formatDateTime,
  useErrorText,
  type MeView,
} from '@jso/ui';
import { api } from '../../lib/api';
import { useMe, useSetMe } from '../../lib/auth';

const memberTone = {
  ACTIVE: 'green',
  AWAITING_POA: 'yellow',
  PENDING_REVIEW: 'blue',
  REJECTED: 'red',
  REVOKED: 'gray',
} as const;

export function CabinetPage() {
  const { t } = useTranslation();
  const me = useMe().data;
  if (!me) return null;
  return (
    <div className="space-y-4">
      <PageTitle>{t('auth.cabinet.title')}</PageTitle>
      {me.status !== 'ACTIVE' && (
        <Alert tone={me.status === 'BANNED' ? 'red' : 'yellow'} title={t(`auth.status.user.${me.status}`)}>
          {me.frozenReason?.startsWith('SELLER_SILENT:') ? (
            <NavLink to={`/cabinet/deals/${me.frozenReason.slice('SELLER_SILENT:'.length)}`} className="font-medium underline" data-testid="frozen-deal-link">
              {t('deal.list.open')}
            </NavLink>
          ) : (
            me.frozenReason
          )}
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <ProfileCard me={me} />
        <NotificationsCard />
        <CompaniesCard me={me} />
        <SessionsCard />
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-slate-100 py-2 text-sm last:border-0">
      <span className="text-slate-500">{label}</span>
      <span className="text-right font-medium text-slate-900">{children}</span>
    </div>
  );
}

function ProfileCard({ me }: { me: MeView }) {
  const { t, i18n } = useTranslation();
  const errText = useErrorText();
  const setMe = useSetMe();
  const [err, setErr] = useState<string | null>(null);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const acting = useMutation({
    mutationFn: (subject: string) => api.post<MeView>('/me/acting-subject', { subject }),
    onSuccess: setMe,
    onError: (e) => setErr(errText(e)),
  });
  const lang = useMutation({
    mutationFn: (l: string) => api.patch<MeView>('/me', { lang: l }),
    onSuccess: (m) => {
      setMe(m);
      void i18n.changeLanguage(m.lang);
    },
  });
  const activeOrgs = me.organizations.filter((o) => o.status === 'ACTIVE');
  return (
    <Card>
      <h2 className="mb-2 font-semibold">{t('auth.cabinet.profile')}</h2>
      <Row label={t('auth.cabinet.fullName')}>
        <span data-testid="me-name">{me.fullName}</span>
      </Row>
      {me.maskedIin && <Row label={t('auth.cabinet.iin')}>{me.maskedIin}</Row>}
      <Row label={t('auth.cabinet.phone')}>
        <span data-testid="me-phone">{me.maskedPhone ?? '—'}</span>
        <button className="ml-2 text-sm font-normal text-brand-700 underline" onClick={() => setPhoneOpen(true)} data-testid="phone-change">
          {t('security.phone.change')}
        </button>
      </Row>
      {phoneOpen && (
        <PhoneChangeDialog
          onClose={() => setPhoneOpen(false)}
          onDone={() => {
            setPhoneOpen(false);
            void api.get<MeView>('/me').then(setMe);
          }}
        />
      )}
      <Row label={t('auth.cabinet.residency')}>
        {me.isResident ? t('auth.cabinet.resident') : t('auth.cabinet.nonResident')}
      </Row>
      <Row label={t('auth.cabinet.status')}>
        <Badge tone={me.status === 'ACTIVE' ? 'green' : 'red'}>{t(`auth.status.user.${me.status}`)}</Badge>
      </Row>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label={t('auth.cabinet.actingAs')}>
          <Select
            value={me.actingSubject}
            onChange={(e) => acting.mutate(e.target.value)}
            data-testid="acting-as"
          >
            <option value="PERSON">{t('auth.cabinet.asPerson')}</option>
            {activeOrgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('common.language')}>
          <Select value={me.lang} onChange={(e) => lang.mutate(e.target.value)}>
            <option value="kk">Қазақша</option>
            <option value="ru">Русский</option>
            <option value="en">English</option>
            <option value="zh-Hans">中文</option>
          </Select>
        </Field>
      </div>
      {err && (
        <div className="mt-2">
          <Alert tone="red">{err}</Alert>
        </div>
      )}
    </Card>
  );
}

function CompaniesCard({ me }: { me: MeView }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const qc = useQueryClient();
  // Registration through the «Банк» card lands here with `?addBank=1`: the bank box is ticked already.
  const [params] = useSearchParams();
  const [bin, setBin] = useState('');
  const [asBank, setAsBank] = useState(params.get('addBank') === '1');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['me'] });
  async function add(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await api.post('/organizations', { bin, ...(asBank ? { bank: true } : {}) });
      setBin('');
      setAsBank(false);
      await refresh();
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <h2 className="mb-2 font-semibold">{t('auth.cabinet.companies')}</h2>
      {me.organizations.length === 0 && (
        <p className="text-sm text-slate-500">{t('auth.cabinet.noCompanies')}</p>
      )}
      <ul className="space-y-3" data-testid="companies">
        {me.organizations.map((o) => (
          <li key={o.id} className="rounded-lg border border-slate-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-medium">{o.name}</div>
                <div className="text-xs text-slate-500">
                  {t('auth.cabinet.bin')} {o.maskedBin} · {t(`auth.status.role.${o.role}`)}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {o.kind === 'BANK' && (
                  <Badge tone="blue">
                    <span data-testid="org-bank">{t('bank.cabinet.accredited')}</span>
                  </Badge>
                )}
                {o.kind !== 'BANK' && o.bankRequested && (
                  <Badge tone="yellow">
                    <span data-testid="org-bank-pending">{t('bank.cabinet.pending')}</span>
                  </Badge>
                )}
                <Badge tone={memberTone[o.status as keyof typeof memberTone] ?? 'gray'}>
                  {t(`auth.status.member.${o.status}`)}
                </Badge>
              </div>
            </div>
            {o.decisionReason && o.status === 'REJECTED' && (
              <p className="mt-2 text-sm text-red-700">{o.decisionReason}</p>
            )}
            {(o.status === 'AWAITING_POA' || o.status === 'REJECTED') && (
              <PoaForm orgId={o.id} onDone={() => void refresh()} />
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => void add(e)} className="mt-4 flex items-end gap-2">
        <div className="flex-1">
          <Field label={t('auth.cabinet.addCompany')}>
            <Input
              value={bin}
              onChange={(e) => setBin(e.target.value.replace(/\D/g, '').slice(0, 12))}
              placeholder={t('auth.cabinet.bin')}
              inputMode="numeric"
              data-testid="org-bin"
            />
          </Field>
        </div>
        <Button type="submit" loading={busy} disabled={bin.length !== 12} data-testid="org-add">
          +
        </Button>
      </form>
      <label className="mt-2 flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5" checked={asBank} onChange={(e) => setAsBank(e.target.checked)} data-testid="org-is-bank" />
        <span>
          <span className="font-medium">{t('bank.cabinet.isBank')}</span>
          <span className="block text-xs text-slate-500">{t('bank.cabinet.isBankHint')}</span>
        </span>
      </label>
      {err && (
        <div className="mt-2">
          <Alert tone="red">{err}</Alert>
        </div>
      )}
    </Card>
  );
}

function PoaForm({ orgId, onDone }: { orgId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [file, setFile] = useState<File | null>(null);
  const [validUntil, setValidUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setErr(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('kind', 'POA');
      fd.append('file', file);
      const up = await api.request<{ id: string }>('/files', { method: 'POST', body: fd });
      await api.post(`/organizations/${orgId}/representatives`, { poaFileId: up.id, validUntil });
      onDone();
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="mt-3 space-y-2 border-t border-slate-100 pt-3">
      <p className="text-xs text-slate-600">{t('auth.cabinet.poaNeeded')}</p>
      <Field label={t('auth.cabinet.poa')}>
        <input
          type="file"
          accept="application/pdf,image/jpeg,image/png"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="text-sm"
          data-testid="poa-file"
        />
      </Field>
      <Field label={t('auth.cabinet.poaValidUntil')}>
        <Input
          type="date"
          value={validUntil}
          onChange={(e) => setValidUntil(e.target.value)}
          data-testid="poa-valid"
        />
      </Field>
      {err && <Alert tone="red">{err}</Alert>}
      <Button type="submit" size="sm" loading={busy} disabled={!file || !validUntil} data-testid="poa-submit">
        {t('auth.cabinet.poaSubmit')}
      </Button>
    </form>
  );
}

interface SessionRow {
  id: string;
  current: boolean;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
}

function SessionsCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const nav = useNavigate();
  const setMe = useSetMe();
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => api.get<SessionRow[]>('/me/sessions') });
  const revoke = useMutation({
    mutationFn: (id: string) => api.del(`/me/sessions/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sessions'] }),
  });
  async function endAll() {
    if (!window.confirm(t('auth.cabinet.endAllConfirm'))) return;
    await api.post('/me/sessions/revoke-all');
    setMe(null);
    nav('/login');
  }
  return (
    <Card>
      <h2 className="mb-2 font-semibold">{t('auth.cabinet.sessions')}</h2>
      <ul className="divide-y divide-slate-100" data-testid="sessions">
        {(sessions.data ?? []).map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-2 py-2 text-sm">
            <div className="min-w-0">
              <div className="truncate">{s.userAgent ?? '—'}</div>
              <div className="text-xs text-slate-500">
                IP {s.ip ?? '—'} · {t('auth.cabinet.lastSeen')} {formatDateTime(s.lastSeenAt)}
              </div>
            </div>
            {s.current ? (
              <Badge tone="green">{t('auth.cabinet.thisDevice')}</Badge>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => revoke.mutate(s.id)}>
                {t('auth.cabinet.endSession')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Button variant="danger" size="sm" className="mt-3" onClick={() => void endAll()} data-testid="end-all">
        {t('auth.cabinet.endAll')}
      </Button>
    </Card>
  );
}

interface NotificationRow {
  id: string;
  type: string;
  vars: Record<string, string> | null;
  readAt: string | null;
  createdAt: string;
}

function NotificationsCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<{ unread: number; items: NotificationRow[] }>('/me/notifications?limit=20'),
  });
  const readAll = useMutation({
    mutationFn: () => api.post('/me/notifications/read-all'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const items = q.data?.items ?? [];
  return (
    <Card>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold">
          {t('auth.cabinet.notifications')}{' '}
          {q.data?.unread ? <Badge tone="blue">{q.data.unread}</Badge> : null}
        </h2>
        {!!q.data?.unread && (
          <button className="text-sm text-brand-700" onClick={() => readAll.mutate()}>
            {t('auth.cabinet.markAllRead')}
          </button>
        )}
      </div>
      {items.length === 0 && <p className="text-sm text-slate-500">{t('auth.cabinet.noNotifications')}</p>}
      <ul className="divide-y divide-slate-100" data-testid="notifications">
        {items.map((n) => (
          <li key={n.id} className={n.readAt ? 'py-2 text-sm text-slate-600' : 'py-2 text-sm'}>
            <div className="flex justify-between gap-2">
              <span className="font-medium">{t(`notifications.${n.type}.title`, n.vars ?? {})}</span>
              <span className="shrink-0 text-xs text-slate-400">{formatDateTime(n.createdAt)}</span>
            </div>
            <p className="text-slate-600">{t(`notifications.${n.type}.body`, n.vars ?? {})}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Sections of the cabinet: flats for sale, auctions the user takes part in, the wallet. */
