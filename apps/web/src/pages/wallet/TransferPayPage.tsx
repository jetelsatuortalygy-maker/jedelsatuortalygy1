import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Icon,
  Input,
  Modal,
  Money,
  PageTitle,
  Spinner,
  formatDateTime,
  newIdempotencyKey,
  useErrorText,
  useMeta,
  type Tone,
} from '@jso/ui';
import { api } from '../../lib/api';
import { useMe } from '../../lib/auth';
import type { TransferPage } from '../../lib/types';
import { NotFoundPage } from '../NotFoundPage';

/**
 * Demo only: a sample receipt drawn in the browser (PNG), clearly marked «ДЕМО», so the flow can be tried on a phone
 * without a file at hand. The server treats it like any uploaded receipt.
 */
async function demoReceipt(code: string, amount: string): Promise<File> {
  const c = document.createElement('canvas');
  c.width = 600;
  c.height = 360;
  const g = c.getContext('2d');
  if (!g) throw new Error('canvas');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 600, 360);
  g.fillStyle = '#1E4A9C';
  g.fillRect(0, 0, 600, 64);
  g.fillStyle = '#ffffff';
  g.font = 'bold 26px sans-serif';
  g.fillText('ДЕМО-ЧЕК · не платёжный документ', 24, 42);
  g.fillStyle = '#121A2B';
  g.font = '22px sans-serif';
  g.fillText(`Сумма: ${amount}`, 24, 130);
  g.fillText(`Назначение: код ${code}`, 24, 180);
  g.fillText(`Дата: ${new Date().toLocaleString('ru-RU')}`, 24, 230);
  g.fillStyle = '#8A93A6';
  g.font = '18px sans-serif';
  g.fillText('JSO demo · DEMO · DEMO · DEMO', 24, 320);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  if (!blob) throw new Error('canvas');
  return new File([blob], `demo-receipt-${code}.png`, { type: 'image/png' });
}

const TONE: Record<TransferPage['status'], Tone> = {
  AWAITING_RECEIPT: 'yellow',
  ON_REVIEW: 'blue',
  CONFIRMED: 'green',
  REJECTED: 'red',
  EXPIRED: 'gray',
  CANCELLED: 'gray',
  FAILED_ATTEMPTS: 'red',
};
const OPEN = ['AWAITING_RECEIPT', 'REJECTED'];

/** One requisite with a «Копировать» button (the code and the IBAN are copied most). */
function CopyRow({
  label,
  value,
  testId,
  strong,
}: {
  label: string;
  value: string;
  testId: string;
  strong?: boolean;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="flex items-center justify-between gap-3 border-b border-line py-2.5 last:border-0">
      <div className="min-w-0">
        <div className="text-[13px] text-ink-3">{label}</div>
        <div
          className={
            strong
              ? 'break-all font-mono text-[15px] font-semibold text-ink'
              : 'break-words text-[15px] text-ink'
          }
          data-testid={testId}
        >
          {value}
        </div>
      </div>
      <button
        type="button"
        onClick={() => void copy()}
        className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[13px] font-medium text-seal hover:bg-seal-tint"
        aria-label={`${t('pay.page.copy')}: ${label}`}
      >
        <Icon name={copied ? 'check' : 'copy'} size={14} />
        {copied ? t('pay.page.copied') : t('pay.page.copy')}
      </button>
    </div>
  );
}

/** Opens the signed link of the agreement PDF in a new tab. */
export async function openAgreement(id: string): Promise<void> {
  const r = await api.get<{ url: string }>(`/me/agreements/${id}/file`);
  window.open(r.url, '_blank', 'noopener');
}

/**
 * «Оплата по реквизитам» (docs/09 §2.2): amount, payment code, the recipient's requisites, the steps, the receipt.
 * The page follows the transfer: on review, confirmed (with the agreement), rejected (reason, a new receipt).
 */
export function TransferPayPage() {
  const { paymentId } = useParams();
  const { t } = useTranslation();
  const errText = useErrorText();
  const qc = useQueryClient();
  const me = useMe().data;
  const demo = useMeta(api).data?.mode === 'demo';
  const q = useQuery({
    queryKey: ['transfer', paymentId],
    queryFn: () => api.get<TransferPage>(`/payments/${paymentId}/transfer`),
    retry: false,
    refetchInterval: (x) =>
      ['ON_REVIEW', 'AWAITING_RECEIPT'].includes(x.state.data?.status ?? '') ||
      (x.state.data?.agreement && !x.state.data.agreement.ready)
        ? 5000
        : false,
  });
  const [file, setFile] = useState<File | null>(null);
  const [payerName, setPayerName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [key, setKey] = useState(newIdempotencyKey);
  useEffect(() => {
    if (me?.fullName && !payerName) setPayerName(me.fullName);
  }, [me?.fullName, payerName]);

  if (q.isLoading) return <Spinner className="mx-auto mt-10 h-8 w-8" />;
  if (!q.data) return <NotFoundPage />;
  const p = q.data;
  const open = OPEN.includes(p.status);
  const back =
    p.purpose === 'DEPOSIT'
      ? { to: `/lots/${p.lotId}/participate`, label: t('pay.page.toAuction') }
      : { to: `/cabinet/lots/${p.lotId}`, label: t('pay.page.toLot') };
  const reload = () => qc.invalidateQueries({ queryKey: ['transfer', paymentId] });

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setErr(null);
    try {
      const fd = new FormData();
      fd.append('kind', 'RECEIPT');
      fd.append('file', file);
      const uploaded = await api.request<{ id: string }>('/files', { method: 'POST', body: fd });
      await api.post(
        `/payments/${paymentId}/transfer/receipt`,
        { receiptFileId: uploaded.id, payerName: payerName.trim() },
        key,
      );
      setFile(null);
      setKey(newIdempotencyKey());
      await reload();
    } catch (x) {
      setErr(errText(x));
      setKey(newIdempotencyKey());
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/payments/${paymentId}/transfer/cancel`);
      setCancelOpen(false);
      await reload();
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  }

  const statusHintVars = {
    when: formatDateTime(p.status === 'ON_REVIEW' ? p.reviewDueAt : p.receiptDeadlineAt),
  };
  return (
    <div className="mx-auto max-w-2xl space-y-4" data-testid="transfer-page" data-status={p.status}>
      <Link to={back.to} className="text-sm text-brand-700">
        ← {back.label}
      </Link>
      <PageTitle actions={<Badge tone={TONE[p.status]}>{t(`pay.status.${p.status}`)}</Badge>}>
        {t('pay.page.title')}
      </PageTitle>
      <Card>
        <div className="text-[13px] text-ink-3">{t(`pay.kind.${p.purpose}`)}</div>
        <div className="font-medium text-ink">
          {t('pay.page.lot')}: {p.lotTitle}
        </div>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-[13px] text-ink-3">{t('pay.page.amount')}</div>
            <Money tiyn={p.amountTiyn} className="text-3xl font-bold text-ink" />
          </div>
          <div className="text-right">
            <div className="text-[13px] text-ink-3">{t('pay.page.code')}</div>
            <div
              className="font-mono text-2xl font-bold tracking-wider text-seal"
              data-testid="transfer-code"
            >
              {p.refCode}
            </div>
          </div>
        </div>
        {open && <p className="mt-2 text-sm text-ink-2">{t('pay.page.exact')}</p>}
      </Card>

      <Alert tone={TONE[p.status]} title={t(`pay.status.${p.status}`)}>
        <span data-testid="transfer-status-hint">{t(`pay.statusHint.${p.status}`, statusHintVars)}</span>
        {p.status === 'REJECTED' && p.rejectReason && (
          <div className="mt-1" data-testid="transfer-reject-reason">
            {t('pay.page.rejectedReason')}: {t(`pay.reason.${p.rejectReason}`)}
            {p.rejectNote ? ` — ${p.rejectNote}` : ''}
          </div>
        )}
        {p.status === 'CONFIRMED' && p.receivedTiyn !== null && (
          <div className="mt-1">
            {t('pay.page.received')}: <Money tiyn={p.receivedTiyn} />
          </div>
        )}
      </Alert>

      {p.status === 'CONFIRMED' && (
        <Card>
          {p.agreement?.ready ? (
            <Button
              variant="secondary"
              onClick={() => void openAgreement(p.agreement!.id).catch((x) => setErr(errText(x)))}
              data-testid="transfer-agreement"
            >
              <Icon name="file" size={16} /> {t('pay.page.agreement', { number: p.agreement.number })}
            </Button>
          ) : (
            <p className="text-sm text-ink-2">{t('pay.page.agreementPending')}</p>
          )}
          <div className="mt-3 flex flex-wrap gap-4 text-sm">
            <Link
              to={p.purpose === 'DEPOSIT' ? `/lots/${p.lotId}/participate` : `/cabinet/lots/${p.lotId}`}
              className="font-medium text-seal hover:underline"
            >
              {back.label}
            </Link>
            <Link to="/cabinet/wallet" className="font-medium text-seal hover:underline">
              {t('pay.page.toWallet')}
            </Link>
          </div>
        </Card>
      )}

      {open && (
        <>
          <Card>
            <h2 className="mb-1 font-semibold">{t('pay.page.requisites')}</h2>
            {p.requisites ? (
              <>
                {p.requisites.demo && (
                  <div className="my-2" data-testid="transfer-demo">
                    <Alert tone="yellow">{t('pay.page.demo')}</Alert>
                  </div>
                )}
                <CopyRow
                  label={t('pay.page.recipient')}
                  value={p.requisites.recipient}
                  testId="req-recipient"
                />
                <CopyRow label={t('pay.page.iinBin')} value={p.requisites.iinBin} testId="req-iinbin" />
                <CopyRow label={t('pay.page.bank')} value={p.requisites.bank} testId="req-bank" />
                <CopyRow label={t('pay.page.iban')} value={p.requisites.iban} testId="req-iban" strong />
                <CopyRow label={t('pay.page.bik')} value={p.requisites.bik} testId="req-bik" />
                <CopyRow label={t('pay.page.kbe')} value={p.requisites.kbe} testId="req-kbe" />
                {p.requisites.kaspiPhone && (
                  <CopyRow label={t('pay.page.kaspi')} value={p.requisites.kaspiPhone} testId="req-kaspi" />
                )}
                <CopyRow
                  label={t('pay.page.purpose')}
                  value={p.requisites.purpose}
                  testId="req-purpose"
                  strong
                />
                <p className="mt-2 text-[13px] text-ink-2">{t('pay.page.codeHint')}</p>
              </>
            ) : (
              <Alert tone="red">{t('pay.page.noRequisites')}</Alert>
            )}
          </Card>

          <Card>
            <h2 className="mb-2 font-semibold">{t('pay.page.howTo')}</h2>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink-2">
              <li>{t('pay.page.step1')}</li>
              <li>{t('pay.page.step2', { code: p.refCode })}</li>
              <li>{t('pay.page.step3')}</li>
              <li>{t('pay.page.step4', { hours: p.reviewHours })}</li>
            </ol>
            <p className="mt-3 text-sm font-medium text-ink" data-testid="transfer-deadline">
              {t('pay.page.deadline')}: {formatDateTime(p.receiptDeadlineAt)}
            </p>
          </Card>

          <Card>
            <form onSubmit={(e) => void submit(e)} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">{t('pay.page.receiptTitle')}</h2>
                <span className="text-[13px] text-ink-3">
                  {t('pay.page.attempts', { n: p.attempts + 1, max: p.maxAttempts })}
                </span>
              </div>
              <Field label={t('pay.page.receiptFile')}>
                <input
                  type="file"
                  accept="application/pdf,image/jpeg,image/png"
                  className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-well file:px-3 file:py-2 file:text-sm file:font-medium file:text-ink"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  data-testid="receipt-file"
                />
                {demo && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        void demoReceipt(p.refCode, `${(p.amountTiyn / 100).toLocaleString('ru-RU')} ₸`)
                          .then(setFile)
                          .catch((x) => setErr(errText(x)))
                      }
                      data-testid="receipt-demo"
                    >
                      {t('pay.page.demoReceipt')}
                    </Button>
                    {file && <span className="text-[13px] text-ink-2">{file.name}</span>}
                  </div>
                )}
              </Field>
              <Field label={t('pay.page.payerName')} hint={t('pay.page.payerNameHint')}>
                <Input
                  value={payerName}
                  onChange={(e) => setPayerName(e.target.value.slice(0, 200))}
                  data-testid="receipt-payer"
                />
              </Field>
              {err && <Alert tone="red">{err}</Alert>}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="submit"
                  loading={busy}
                  disabled={!file || payerName.trim().length < 2}
                  data-testid="receipt-submit"
                >
                  {t('pay.page.submit')}
                </Button>
                {p.status === 'AWAITING_RECEIPT' && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => setCancelOpen(true)}
                    data-testid="transfer-cancel"
                  >
                    {t('pay.page.cancel')}
                  </Button>
                )}
              </div>
            </form>
          </Card>
        </>
      )}

      {p.status === 'ON_REVIEW' && (
        <Card>
          <div className="text-sm text-ink-2">
            {t('pay.page.reviewUntil')}:{' '}
            <span className="font-medium text-ink">{formatDateTime(p.reviewDueAt)}</span>
          </div>
          {p.submittedAt && (
            <div className="mt-1 text-[13px] text-ink-3">
              {t('pay.admin.submitted')}: {formatDateTime(p.submittedAt)} · {p.payerName}
            </div>
          )}
        </Card>
      )}

      {p.history.some((h) => h.decision === 'REJECTED') && (
        <Card>
          <h2 className="mb-2 font-semibold">{t('pay.page.history')}</h2>
          <ul className="space-y-1.5 text-sm" data-testid="transfer-history">
            {p.history
              .filter((h) => h.decision)
              .map((h) => (
                <li key={h.no} className="flex flex-wrap justify-between gap-2">
                  <span>
                    #{h.no} · {formatDateTime(h.submittedAt)}
                  </span>
                  <span className="text-ink-2">
                    {h.decision ? t(`pay.admin.decision.${h.decision}`) : t('pay.status.ON_REVIEW')}
                    {h.rejectReason ? ` · ${t(`pay.reason.${h.rejectReason}`)}` : ''}
                  </span>
                </li>
              ))}
          </ul>
        </Card>
      )}

      <Card className="text-sm">
        <div className="text-[13px] text-ink-3">{t('pay.page.company')}</div>
        <div className="font-medium text-ink">{p.operator.legalName}</div>
        {p.operator.supportPhone && (
          <div className="mt-1 text-ink-2">
            {t('pay.page.support')}: {p.operator.supportPhone}
            {p.operator.supportHours ? ` · ${p.operator.supportHours}` : ''}
          </div>
        )}
        {/* Stage 16 (docs/09 §3.8): who receives the money and how to reach the company. */}
        <Link to="/about" className="mt-1 inline-block text-[13px] font-medium text-seal hover:underline" data-testid="transfer-about">
          {t('pt.about.more')}
        </Link>
      </Card>

      <Modal open={cancelOpen} title={t('pay.page.cancel')} onClose={() => !busy && setCancelOpen(false)}>
        <div className="space-y-3">
          <p className="text-sm">{t('pay.page.cancelConfirm')}</p>
          {err && <Alert tone="red">{err}</Alert>}
          <Button
            variant="danger"
            className="w-full"
            loading={busy}
            onClick={() => void cancel()}
            data-testid="transfer-cancel-confirm"
          >
            {t('pay.page.cancel')}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
