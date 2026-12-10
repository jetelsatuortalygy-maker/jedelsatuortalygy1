import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Badge,
  Button,
  Card,
  CodeInput,
  Field,
  Input,
  Modal,
  Money,
  Segmented,
  Table,
  Td,
  Textarea,
  formatDateTime,
  newIdempotencyKey,
  useErrorText,
  useMeta,
  type Tone,
} from '@jso/ui';
import { DEFAULT_MANUAL_PAYMENTS, type ManualPaymentsSettings, type PaymentRequisites } from '@jso/shared';
import { api } from '../../lib/api';
import { useIsOwner } from '../../lib/auth';

/** Stage 15 («до ТОО»): the server takes payments by requisites with a receipt and sends payouts by hand. */
export function useManualMode(): boolean {
  return useMeta(api).data?.payments === 'manual';
}

const digits = (v: string) => v.replace(/\D/g, '');

// ───────────────────────── payouts sent by hand ─────────────────────────

type PayoutTab = 'TODO' | 'SENT' | 'FAILED' | 'ALL';
const payoutTone = (s: string): Tone =>
  (({ TODO: 'yellow', SENT: 'green', FAILED: 'red' }) as const)[s as 'TODO'] ?? 'gray';

interface ManualPayoutRow {
  id: string;
  payoutId: string;
  userId: string;
  fullName: string;
  maskedIin: string | null;
  amountTiyn: number;
  requisitesType: string;
  requisitesMasked: string;
  holderName: string;
  status: 'TODO' | 'SENT' | 'FAILED';
  dueAt: string;
  overdue: boolean;
  bankRef: string | null;
  proofFileId: string | null;
  doneByName: string;
  doneAt: string | null;
  failReason: string | null;
  createdAt: string;
}

/**
 * «К отправке» (docs/09 §2.5): payouts approved by two administrators. The administrator transfers the money in the
 * bank app (the full requisites are opened on request and audited), then marks «Отправлено» with the operation number
 * and the bank's confirmation, or «Не прошло» (the money returns to the user's balance).
 */
export function ManualPayoutsTab() {
  const { t } = useTranslation();
  const errText = useErrorText();
  const qc = useQueryClient();
  const [tab, setTab] = useState<PayoutTab>('TODO');
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [sent, setSent] = useState<ManualPayoutRow | null>(null);
  const [failed, setFailed] = useState<ManualPayoutRow | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['admin', 'manual-payouts', tab],
    queryFn: () => api.get<{ items: ManualPayoutRow[] }>(`/admin/manual-payouts?status=${tab}`),
    refetchInterval: 15_000,
  });
  const reload = () => void qc.invalidateQueries({ queryKey: ['admin'] });
  async function reveal(id: string) {
    setErr(null);
    try {
      const r = await api.post<{ value: string }>(`/admin/manual-payouts/${id}/reveal`);
      setRevealed((x) => ({ ...x, [id]: r.value }));
    } catch (e) {
      setErr(errText(e));
    }
  }
  return (
    <div className="space-y-3" data-testid="manual-payouts">
      <Alert tone="blue">{t('pay.admin.payouts.hint')}</Alert>
      <Segmented
        value={tab}
        onChange={setTab}
        label={t('pay.admin.payouts.tab')}
        options={(['TODO', 'SENT', 'FAILED', 'ALL'] as const).map((x) => ({
          value: x,
          label: x === 'ALL' ? t('pay.admin.tab.ALL') : t(`pay.admin.payouts.status.${x}`),
        }))}
      />
      {err && <Alert tone="red">{err}</Alert>}
      <Table
        head={[
          t('security.admin.payouts.colUser'),
          t('security.admin.payouts.colAmount'),
          t('pay.admin.payouts.requisites'),
          t('pay.admin.payouts.due'),
          t('security.admin.payouts.colStatus'),
          '',
        ]}
        empty={
          q.data?.items.length === 0 ? (
            <p className="p-3 text-sm text-slate-500">{t('pay.admin.payouts.empty')}</p>
          ) : undefined
        }
      >
        {(q.data?.items ?? []).map((p) => (
          <tr key={p.id} data-testid="manual-payout-row" data-status={p.status}>
            <Td>
              <Link to={`/users/${p.userId}`} className="font-medium text-brand-700">
                {p.fullName || '—'}
              </Link>
              {p.maskedIin && <div className="font-mono text-xs text-slate-500">{p.maskedIin}</div>}
            </Td>
            <Td className="whitespace-nowrap font-semibold">
              <Money tiyn={p.amountTiyn} />
            </Td>
            <Td>
              <div className="font-mono text-sm" data-testid="manual-payout-requisites">
                {revealed[p.id] ?? p.requisitesMasked}
              </div>
              <div className="text-xs text-slate-500">
                {t('pay.admin.payouts.holder')}: {p.holderName}
              </div>
              {p.status === 'TODO' && !revealed[p.id] && (
                <button
                  type="button"
                  className="text-xs text-brand-700 underline"
                  onClick={() => void reveal(p.id)}
                  data-testid="manual-payout-reveal"
                  title={t('pay.admin.payouts.revealHint')}
                >
                  {t('pay.admin.payouts.reveal')}
                </button>
              )}
            </Td>
            <Td className="whitespace-nowrap">
              {p.status === 'TODO' ? formatDateTime(p.dueAt) : p.doneAt ? formatDateTime(p.doneAt) : '—'}
              {p.overdue && (
                <div>
                  <Badge tone="red">{t('pay.admin.overdue')}</Badge>
                </div>
              )}
            </Td>
            <Td>
              <Badge tone={payoutTone(p.status)}>{t(`pay.admin.payouts.status.${p.status}`)}</Badge>
              {p.bankRef && <div className="mt-1 font-mono text-xs text-slate-600">{p.bankRef}</div>}
              {p.failReason && <div className="mt-1 max-w-xs text-xs text-slate-600">{p.failReason}</div>}
              {p.doneByName && (
                <div className="mt-1 text-xs text-slate-500">
                  {t('pay.admin.payouts.doneBy')}: {p.doneByName}
                </div>
              )}
            </Td>
            <Td>
              {p.status === 'TODO' && (
                <div className="flex flex-wrap gap-1">
                  <Button size="sm" onClick={() => setSent(p)} data-testid="manual-payout-sent">
                    {t('pay.admin.payouts.sent')}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setFailed(p)}
                    data-testid="manual-payout-failed"
                  >
                    {t('pay.admin.payouts.failed')}
                  </Button>
                </div>
              )}
            </Td>
          </tr>
        ))}
      </Table>
      {sent && <SentDialog row={sent} onClose={() => setSent(null)} onDone={reload} />}
      {failed && <FailedDialog row={failed} onClose={() => setFailed(null)} onDone={reload} />}
    </div>
  );
}

function SentDialog({
  row,
  onClose,
  onDone,
}: {
  row: ManualPayoutRow;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [bankRef, setBankRef] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key] = useState(newIdempotencyKey);
  async function save() {
    if (!file) return;
    setBusy(true);
    setErr(null);
    try {
      const fd = new FormData();
      fd.append('kind', 'BANK_PROOF');
      fd.append('file', file);
      const uploaded = await api.request<{ id: string }>('/admin/files', { method: 'POST', body: fd });
      await api.post(
        `/admin/manual-payouts/${row.id}/sent`,
        { bankRef: bankRef.trim(), proofFileId: uploaded.id },
        key,
      );
      onDone();
      onClose();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open title={t('pay.admin.payouts.sentTitle')} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        <div className="text-sm">
          <Money tiyn={row.amountTiyn} className="font-semibold" /> · {row.holderName}
        </div>
        <Field label={t('pay.admin.bankRef')}>
          <Input
            value={bankRef}
            onChange={(e) => setBankRef(e.target.value.slice(0, 64))}
            data-testid="manual-payout-bank-ref"
          />
        </Field>
        <Field label={t('pay.admin.payouts.proof')}>
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            className="block w-full text-sm"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            data-testid="manual-payout-proof"
          />
        </Field>
        {err && <Alert tone="red">{err}</Alert>}
        <Button
          className="w-full"
          loading={busy}
          disabled={!file || bankRef.trim().length < 3}
          onClick={() => void save()}
          data-testid="manual-payout-sent-confirm"
        >
          {t('pay.admin.payouts.sent')}
        </Button>
      </div>
    </Modal>
  );
}

function FailedDialog({
  row,
  onClose,
  onDone,
}: {
  row: ManualPayoutRow;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/admin/manual-payouts/${row.id}/failed`, { reason: reason.trim() });
      onDone();
      onClose();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open title={t('pay.admin.payouts.failedTitle')} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">{t('pay.admin.payouts.failedHint')}</p>
        <Field label={t('pay.admin.payouts.failReason')}>
          <Textarea
            value={reason}
            rows={3}
            onChange={(e) => setReason(e.target.value.slice(0, 1000))}
            data-testid="manual-payout-fail-reason"
          />
        </Field>
        {err && <Alert tone="red">{err}</Alert>}
        <Button
          className="w-full"
          variant="danger"
          loading={busy}
          disabled={reason.trim().length < 3}
          onClick={() => void save()}
          data-testid="manual-payout-failed-confirm"
        >
          {t('pay.admin.payouts.failed')}
        </Button>
      </div>
    </Modal>
  );
}

// ───────────────────────── recipient requisites ─────────────────────────

interface RequisitesView {
  filled: boolean;
  current: (PaymentRequisites & Record<string, unknown>) | null;
  pending: {
    approvalId: string;
    requisites: PaymentRequisites;
    reason: string;
    requestedBy: string;
    requestedByName: string;
    createdAt: string;
  } | null;
}

const REQ_FIELDS = [
  'recipient',
  'iinBin',
  'bank',
  'iban',
  'bik',
  'kbe',
  'kaspiPhone',
  'purposeTemplate',
] as const;
type ReqField = (typeof REQ_FIELDS)[number];
const REQ_LABEL: Record<ReqField, string> = {
  recipient: 'pay.page.recipient',
  iinBin: 'pay.page.iinBin',
  bank: 'pay.page.bank',
  iban: 'pay.page.iban',
  bik: 'pay.page.bik',
  kbe: 'pay.page.kbe',
  kaspiPhone: 'pay.page.kaspi',
  purposeTemplate: 'pay.admin.requisites.purposeTemplate',
};

/**
 * «Реквизиты для приёма оплаты» (docs/09 §2.1): what payers see on the payment page. Only the owner asks for a change
 * (SMS code + reason); the new requisites take effect after a second administrator approves in «Согласования».
 */
export function PaymentRequisitesCard() {
  const { t } = useTranslation();
  const errText = useErrorText();
  const owner = useIsOwner();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['admin', 'payment-requisites'],
    queryFn: () => api.get<RequisitesView>('/admin/operator/payment-requisites'),
  });
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<ReqField, string>>({
    recipient: '',
    iinBin: '',
    bank: '',
    iban: '',
    bik: '',
    kbe: '19',
    kaspiPhone: '',
    purposeTemplate: 'Оплата по оферте ЖСО, код {code}',
  });
  const [reason, setReason] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const v = q.data;
  useEffect(() => {
    if (!v?.filled || !v.current) return;
    const c = v.current;
    setForm({
      recipient: c.recipient,
      iinBin: c.iinBin,
      bank: c.bank,
      iban: c.iban,
      bik: c.bik,
      kbe: c.kbe,
      kaspiPhone: c.kaspiPhone ?? '',
      purposeTemplate: c.purposeTemplate,
    });
  }, [v]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg({ tone: 'red', text: errText(e) });
    } finally {
      setBusy(false);
    }
  }
  const sendCode = () =>
    run(async () => {
      await api.post('/admin/operator/payment-requisites/code');
      setCodeSent(true);
    });
  const submit = () =>
    run(async () => {
      await api.put('/admin/operator/payment-requisites', {
        requisites: { ...form, kaspiPhone: form.kaspiPhone.trim() || null },
        code,
        reason: reason.trim(),
      });
      setEditing(false);
      setCodeSent(false);
      setCode('');
      setReason('');
      await qc.invalidateQueries({ queryKey: ['admin'] });
      setMsg({ tone: 'green', text: t('pay.admin.requisites.sentOk') });
    });

  if (!v) return null;
  const c = v.filled ? v.current : null;
  return (
    <Card>
      <div data-testid="payment-requisites">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className="text-h4 text-ink">{t('pay.admin.requisites.title')}</h2>
          {c?.demo && <Badge tone="yellow">{t('pay.admin.requisites.demo')}</Badge>}
        </div>
        <p className="mt-1 text-sm text-slate-600">{t('pay.admin.requisites.hint')}</p>
        {!c && (
          <div className="mt-3">
            <Alert tone="yellow">
              <span data-testid="payment-requisites-missing">{t('pay.admin.requisites.notFilled')}</span>
            </Alert>
          </div>
        )}
        {c && (
          <dl
            className="mt-3 grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm"
            data-testid="payment-requisites-current"
          >
            {REQ_FIELDS.map((k) => (
              <div key={k} className="contents">
                <dt className="text-slate-500">{t(REQ_LABEL[k])}</dt>
                <dd className={k === 'iban' || k === 'bik' || k === 'iinBin' ? 'font-mono' : undefined}>
                  {String(c[k] ?? '—') || '—'}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {v.pending && (
          <div className="mt-3">
            <Alert tone="blue" title={t('pay.admin.requisites.pending')}>
              <div data-testid="payment-requisites-pending">
                {v.pending.requisites.recipient} ·{' '}
                <span className="font-mono">{v.pending.requisites.iban}</span>
              </div>
              <div className="text-xs">
                {v.pending.requestedByName} · {formatDateTime(v.pending.createdAt)} · {v.pending.reason}
              </div>
              <Link to="/approvals" className="mt-1 inline-block font-medium underline">
                {t('pay.admin.requisites.toApprovals')}
              </Link>
            </Alert>
          </div>
        )}
        {msg && (
          <div className="mt-3">
            <Alert tone={msg.tone}>{msg.text}</Alert>
          </div>
        )}
        {!owner && <p className="mt-3 text-sm text-slate-500">{t('pay.admin.requisites.ownerOnly')}</p>}
        {owner && !editing && !v.pending && (
          <Button
            className="mt-3"
            variant="secondary"
            onClick={() => setEditing(true)}
            data-testid="payment-requisites-edit"
          >
            {t('pay.admin.requisites.change')}
          </Button>
        )}
        {owner && editing && (
          <div className="mt-4 space-y-3">
            <div className="grid gap-3 md:grid-cols-2">
              {REQ_FIELDS.map((k) => (
                <Field
                  key={k}
                  label={t(REQ_LABEL[k])}
                  hint={k === 'purposeTemplate' ? t('pay.admin.requisites.purposeHint') : undefined}
                >
                  <Input
                    value={form[k]}
                    disabled={codeSent}
                    inputMode={k === 'iinBin' || k === 'kbe' ? 'numeric' : undefined}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        [k]: k === 'iinBin' || k === 'kbe' ? digits(e.target.value) : e.target.value,
                      })
                    }
                    data-testid={`req-${k}`}
                  />
                </Field>
              ))}
            </div>
            <Field label={t('pay.admin.requisites.reason')}>
              <Input
                value={reason}
                disabled={codeSent}
                onChange={(e) => setReason(e.target.value.slice(0, 1000))}
                data-testid="req-reason"
              />
            </Field>
            {codeSent && (
              <Field label={t('pay.code.label')}>
                <CodeInput value={code} onValue={setCode} autoFocus data-testid="req-code" />
              </Field>
            )}
            <div className="flex flex-wrap gap-2">
              {!codeSent ? (
                <Button
                  loading={busy}
                  disabled={reason.trim().length < 3}
                  onClick={() => void sendCode()}
                  data-testid="req-send-code"
                >
                  {t('pay.code.get')}
                </Button>
              ) : (
                <Button
                  loading={busy}
                  disabled={code.length < 4}
                  onClick={() => void submit()}
                  data-testid="req-submit"
                >
                  {t('pay.admin.requisites.send')}
                </Button>
              )}
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setEditing(false);
                  setCodeSent(false);
                  setCode('');
                }}
              >
                {t('common.cancel')}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

// ───────────────────────── bank balance check ─────────────────────────

interface BankCheck {
  id: string;
  date: string;
  statementTiyn: number;
  ledgerTiyn: number;
  differenceTiyn: number;
  createdAt?: string;
  at?: string;
}

const almatyToday = () => new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);

/** «Сверка с банком» (docs/09 §2.6): the end-of-day statement balance against the books; a difference stops payouts. */
export function BankBalanceCard() {
  const { t } = useTranslation();
  const errText = useErrorText();
  const qc = useQueryClient();
  const last = useQuery({
    queryKey: ['admin', 'bank-balance'],
    queryFn: () => api.get<BankCheck | null>('/admin/finance/bank-balance'),
  });
  const [date, setDate] = useState(almatyToday);
  const [tenge, setTenge] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function check() {
    setBusy(true);
    setErr(null);
    try {
      await api.post('/admin/finance/bank-balance', { date, balanceTenge: Number(tenge) });
      setTenge('');
      await qc.invalidateQueries({ queryKey: ['admin'] });
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  const l = last.data;
  return (
    <Card>
      <div data-testid="bank-balance">
        <h2 className="font-semibold">{t('pay.admin.bank.title')}</h2>
        <p className="mt-1 text-sm text-slate-600">{t('pay.admin.bank.hint')}</p>
        <div className="mt-3 text-sm">
          <span className="text-slate-500">{t('pay.admin.bank.last')}: </span>
          {l ? (
            <span data-testid="bank-balance-last" data-ok={Number(l.differenceTiyn) === 0}>
              {l.date.slice(0, 10)} · <Money tiyn={l.statementTiyn} /> ·{' '}
              {Number(l.differenceTiyn) === 0 ? (
                <Badge tone="green">{t('pay.admin.bank.ok')}</Badge>
              ) : (
                <Badge tone="red">
                  {t('pay.admin.bank.mismatch', {
                    amount: (Number(l.differenceTiyn) / 100).toLocaleString('ru-RU') + ' ₸',
                    ledger: (Number(l.ledgerTiyn) / 100).toLocaleString('ru-RU') + ' ₸',
                  })}
                </Badge>
              )}
            </span>
          ) : (
            <span>{t('pay.admin.bank.never')}</span>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <Field label={t('pay.admin.bank.date')}>
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              data-testid="bank-balance-date"
            />
          </Field>
          <Field label={t('pay.admin.bank.balance')}>
            <Input
              value={tenge}
              inputMode="numeric"
              onChange={(e) => setTenge(digits(e.target.value).slice(0, 13))}
              data-testid="bank-balance-amount"
            />
          </Field>
          <Button
            loading={busy}
            disabled={!tenge || !date}
            onClick={() => void check()}
            data-testid="bank-balance-check"
          >
            {t('pay.admin.bank.check')}
          </Button>
        </div>
        {err && (
          <div className="mt-3">
            <Alert tone="red">{err}</Alert>
          </div>
        )}
      </div>
    </Card>
  );
}

// ───────────────────────── settings ─────────────────────────

/** Settings → «Оплата по реквизитам» (docs/09 §2.7): review time, working hours, attempts, payout time. Owner edits. */
export function ManualPaymentsSettingsCard() {
  const { t } = useTranslation();
  const errText = useErrorText();
  const owner = useIsOwner();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () =>
      api.get<{ manualPayments?: { value: ManualPaymentsSettings; version: number } }>('/admin/settings'),
  });
  const stored = q.data?.manualPayments?.value ?? DEFAULT_MANUAL_PAYMENTS;
  const [f, setF] = useState({
    reviewHours: '',
    awaitReceiptHours: '',
    maxReceiptAttempts: '',
    payoutHours: '',
    closeBookGraceMinutes: '',
  });
  const [work, setWork] = useState(false);
  const [from, setFrom] = useState('09:00');
  const [to, setTo] = useState('18:00');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  useEffect(() => {
    if (!q.data) return;
    setF({
      reviewHours: String(stored.reviewHours),
      awaitReceiptHours: String(stored.awaitReceiptHours),
      maxReceiptAttempts: String(stored.maxReceiptAttempts),
      payoutHours: String(stored.payoutHours),
      closeBookGraceMinutes: String(stored.closeBookGraceMinutes),
    });
    setWork(!!stored.workHours);
    if (stored.workHours) {
      setFrom(stored.workHours.from);
      setTo(stored.workHours.to);
    }
  }, [q.data, stored]);
  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      await api.put('/admin/settings/manualPayments', {
        value: {
          reviewHours: Number(f.reviewHours || '0'),
          awaitReceiptHours: Number(f.awaitReceiptHours || '0'),
          maxReceiptAttempts: Number(f.maxReceiptAttempts || '0'),
          payoutHours: Number(f.payoutHours || '0'),
          closeBookGraceMinutes: Number(f.closeBookGraceMinutes || '0'),
          workHours: work ? { from, to } : null,
        },
      });
      await qc.invalidateQueries({ queryKey: ['admin', 'settings'] });
      setMsg({ tone: 'green', text: t('admin.common.saved') });
    } catch (e) {
      setMsg({ tone: 'red', text: errText(e) });
    } finally {
      setBusy(false);
    }
  }
  if (!q.data) return null;
  const num = (k: keyof typeof f, label: string) => (
    <Field label={t(`pay.admin.settings.${label}`)}>
      <Input
        value={f[k]}
        inputMode="numeric"
        disabled={!owner}
        onChange={(e) => setF({ ...f, [k]: digits(e.target.value).slice(0, 4) })}
        data-testid={`mp-${k}`}
      />
    </Field>
  );
  return (
    <Card>
      <div data-testid="manual-payments-settings">
        <h2 className="text-h4 text-ink">{t('pay.admin.settings.title')}</h2>
        {q.data.manualPayments && (
          <p className="mt-1 text-xs text-slate-500">
            {t('assets.settings.version', { v: q.data.manualPayments.version })}
          </p>
        )}
        {!owner && <p className="mt-2 text-sm text-slate-500">{t('fee.admin.settings.ownerOnly')}</p>}
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {num('reviewHours', 'reviewHours')}
          {num('awaitReceiptHours', 'awaitReceiptHours')}
          {num('maxReceiptAttempts', 'maxReceiptAttempts')}
          {num('payoutHours', 'payoutHours')}
          {num('closeBookGraceMinutes', 'closeBookGraceMinutes')}
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={work}
            disabled={!owner}
            onChange={(e) => setWork(e.target.checked)}
            data-testid="mp-work"
          />
          {t('pay.admin.settings.workHours')}
        </label>
        {work && (
          <div className="mt-2 flex flex-wrap gap-3">
            <Field label={t('pay.admin.settings.from')}>
              <Input type="time" value={from} disabled={!owner} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label={t('pay.admin.settings.to')}>
              <Input type="time" value={to} disabled={!owner} onChange={(e) => setTo(e.target.value)} />
            </Field>
          </div>
        )}
        {msg && (
          <div className="mt-3">
            <Alert tone={msg.tone}>{msg.text}</Alert>
          </div>
        )}
        {owner && (
          <Button className="mt-3" loading={busy} onClick={() => void save()} data-testid="mp-save">
            {t('common.save')}
          </Button>
        )}
      </div>
    </Card>
  );
}
