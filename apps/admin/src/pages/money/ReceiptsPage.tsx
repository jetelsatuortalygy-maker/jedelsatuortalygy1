import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  Modal,
  Money,
  PageTitle,
  Segmented,
  Select,
  Spinner,
  Table,
  Td,
  Textarea,
  formatDateTime,
  newIdempotencyKey,
  useErrorText,
  useMeta,
  type Tone,
} from '@jso/ui';
import { TRANSFER_REJECT_REASONS, type TransferRejectReason } from '@jso/shared';
import { api } from '../../lib/api';

type Tab = 'ON_REVIEW' | 'AWAITING_RECEIPT' | 'CONFIRMED' | 'REJECTED' | 'ALL';
const TABS: Tab[] = ['ON_REVIEW', 'AWAITING_RECEIPT', 'CONFIRMED', 'REJECTED', 'ALL'];

export const transferTone = (s: string): Tone =>
  (
    ({
      AWAITING_RECEIPT: 'yellow',
      ON_REVIEW: 'blue',
      CONFIRMED: 'green',
      REJECTED: 'red',
      EXPIRED: 'gray',
      CANCELLED: 'gray',
      FAILED_ATTEMPTS: 'red',
    }) as const
  )[s as 'ON_REVIEW'] ?? 'gray';

interface Row {
  id: string;
  paymentId: string;
  purpose: 'DEPOSIT' | 'LISTING_FEE';
  userId: string;
  fullName: string;
  kycStatus: string;
  payerName: string | null;
  lotId: string | null;
  lotTitle: string;
  amountTiyn: number;
  refCode: string;
  status: string;
  attempts: number;
  submittedAt: string | null;
  reviewDueAt: string | null;
  overdue: boolean;
  receiptDeadlineAt: string;
  createdAt: string;
}

interface ReceiptView {
  id: string;
  paymentId: string;
  paymentStatus: string;
  purpose: 'DEPOSIT' | 'LISTING_FEE';
  lotId: string;
  lotTitle: string;
  auctionId: string | null;
  admissionClosesAt: string | null;
  startsAt: string | null;
  auctionStatus: string | null;
  participationStatus: string | null;
  amountTiyn: number;
  refCode: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  payerName: string | null;
  submittedAt: string | null;
  reviewDueAt: string | null;
  receiptDeadlineAt: string;
  receiptFileId: string | null;
  receivedTiyn: number | null;
  bankRef: string | null;
  rejectReason: string | null;
  rejectNote: string | null;
  reviewedByName: string;
  reviewedAt: string | null;
  payer: { userId: string; fullName: string; maskedIin: string | null; kycStatus: string };
  history: Array<{
    no: number;
    receiptFileId: string;
    mime: string;
    payerName: string;
    submittedAt: string;
    decision: string | null;
    rejectReason: string | null;
    rejectNote: string | null;
    decidedByName: string;
    decidedAt: string | null;
  }>;
  agreement: { id: string; number: string; ready: boolean } | null;
  serverTime: string;
}

export interface ManualCounters {
  onReview: number;
  overdue: number;
  payoutsTodo: number;
  payoutsOverdue: number;
}

export function useManualCounters(enabled = true) {
  return useQuery({
    queryKey: ['admin', 'manual-counters'],
    queryFn: () => api.get<ManualCounters>('/admin/manual-transfers/counters'),
    refetchInterval: 30_000,
    enabled,
  });
}

/**
 * Where the screens of the «до ТОО» queues show: always in that mode, and after the switch to card payments while
 * they still hold work (docs/09 §5, go-live §7: receipts on review and payouts to send are finished where they are).
 */
export function useManualQueues(): { manual: boolean; receipts: boolean; payouts: boolean } {
  const manual = useMeta(api).data?.payments === 'manual';
  const c = useManualCounters().data;
  return { manual, receipts: manual || (c?.onReview ?? 0) > 0, payouts: manual || (c?.payoutsTodo ?? 0) > 0 };
}

/** Menu badge: receipts waiting for the check (red when some are overdue). */
export function ReceiptsCounter() {
  const q = useManualCounters();
  if (!q.data?.onReview) return null;
  return (
    <span
      className={`rounded-full px-1.5 text-[11px] font-semibold leading-5 text-white ${q.data.overdue ? 'bg-red-600' : 'bg-seal'}`}
      data-testid="receipts-counter"
    >
      {q.data.onReview}
    </span>
  );
}

/**
 * «Чеки» (docs/09 §2.4): the queue of receipts against the bank statement, the oldest deadline first.
 * Other tabs show transfers still waiting for the receipt and the decided ones.
 */
export function ReceiptsPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('ON_REVIEW');
  const counters = useManualCounters();
  const q = useQuery({
    queryKey: ['admin', 'manual-transfers', tab],
    queryFn: () => api.get<{ items: Row[]; serverTime: string }>(`/admin/manual-transfers?status=${tab}`),
    refetchInterval: 15_000,
  });
  return (
    <div className="space-y-3">
      <PageTitle>{t('pay.admin.title')}</PageTitle>
      <Alert tone="blue">{t('pay.admin.hint')}</Alert>
      <Segmented
        value={tab}
        onChange={setTab}
        label={t('pay.admin.title')}
        options={TABS.map((x) => ({
          value: x,
          label: t(`pay.admin.tab.${x}`),
          count: x === 'ON_REVIEW' ? counters.data?.onReview : undefined,
        }))}
      />
      <Table
        head={[
          t('pay.admin.col.code'),
          t('pay.admin.col.payer'),
          t('pay.admin.col.what'),
          t('pay.admin.col.amount'),
          t('pay.admin.col.due'),
          t('pay.admin.col.status'),
          '',
        ]}
        empty={
          q.data?.items.length === 0 ? (
            <p className="p-3 text-sm text-slate-500">{t('pay.admin.empty')}</p>
          ) : undefined
        }
      >
        {(q.data?.items ?? []).map((r) => (
          <tr key={r.id} data-testid="receipt-row" data-status={r.status}>
            <Td className="whitespace-nowrap font-mono text-sm">{r.refCode}</Td>
            <Td>
              <Link to={`/users/${r.userId}`} className="font-medium text-brand-700">
                {r.fullName || '—'}
              </Link>
              {r.payerName && r.payerName !== r.fullName && (
                <div className="text-xs text-slate-500">
                  {t('pay.admin.payerName')}: {r.payerName}
                </div>
              )}
            </Td>
            <Td>
              <div className="text-xs text-slate-500">{t(`pay.kind.${r.purpose}`)}</div>
              {r.lotId ? (
                <Link to={`/lots/${r.lotId}`} className="text-brand-700">
                  {r.lotTitle}
                </Link>
              ) : (
                r.lotTitle
              )}
            </Td>
            <Td className="whitespace-nowrap font-semibold">
              <Money tiyn={r.amountTiyn} />
            </Td>
            <Td className="whitespace-nowrap">
              {r.status === 'ON_REVIEW' && r.reviewDueAt
                ? formatDateTime(r.reviewDueAt)
                : r.status === 'AWAITING_RECEIPT'
                  ? formatDateTime(r.receiptDeadlineAt)
                  : '—'}
              {r.overdue && (
                <div>
                  <Badge tone="red">{t('pay.admin.overdue')}</Badge>
                </div>
              )}
            </Td>
            <Td>
              <Badge tone={transferTone(r.status)}>{t(`pay.status.${r.status}`)}</Badge>
            </Td>
            <Td>
              <Link
                to={`/receipts/${r.id}`}
                className="font-medium text-brand-700 underline"
                data-testid="receipt-open"
              >
                {r.status === 'ON_REVIEW' ? t('pay.admin.open') : t('pay.admin.view')}
              </Link>
            </Td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

/** A receipt file: an image inline, a PDF as a link (signed URL, opened by an admin). */
function ReceiptFile({ fileId, mime }: { fileId: string; mime: string }) {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['admin', 'file-url', fileId],
    queryFn: () => api.get<{ url: string }>(`/admin/files/${fileId}/url`),
    staleTime: 60_000,
  });
  if (!q.data) return <Spinner className="h-6 w-6" />;
  return (
    <div className="space-y-2">
      {mime.startsWith('image/') && (
        <a
          href={q.data.url}
          target="_blank"
          rel="noopener noreferrer"
          className="block overflow-hidden rounded-lg border border-slate-200"
        >
          <img
            src={q.data.url}
            alt={t('pay.admin.receipt')}
            className="max-h-96 w-full object-contain"
            data-testid="receipt-image"
          />
        </a>
      )}
      <a
        href={q.data.url}
        target="_blank"
        rel="noopener noreferrer"
        className="text-sm text-brand-700 underline"
        data-testid="receipt-file"
      >
        {t('pay.admin.openFile')}
      </a>
    </div>
  );
}

/**
 * Card of a receipt (docs/09 §2.4): what is expected (amount, code), what came (the file, the sender), the анкета.
 * «Подтвердить» needs the amount from the statement, the operation number and the tick «вижу в выписке».
 */
export function ReceiptCardPage() {
  const { id } = useParams();
  const { t } = useTranslation();
  const errText = useErrorText();
  const qc = useQueryClient();
  const nav = useNavigate();
  const q = useQuery({
    queryKey: ['admin', 'manual-transfer', id],
    queryFn: () => api.get<ReceiptView>(`/admin/manual-transfers/${id}`),
    retry: false,
  });
  const [received, setReceived] = useState('');
  const [bankRef, setBankRef] = useState('');
  const [seen, setSeen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState<TransferRejectReason>('NOT_IN_STATEMENT');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key] = useState(newIdempotencyKey);

  if (q.isLoading) return <Spinner className="mx-auto mt-10 h-8 w-8" />;
  if (!q.data) return <Alert tone="red">{q.error ? errText(q.error) : t('common.empty')}</Alert>;
  const c = q.data;
  const expectedTenge = Math.round(c.amountTiyn / 100);
  const onReview = c.status === 'ON_REVIEW';
  const late = !!c.admissionClosesAt && new Date(c.serverTime) >= new Date(c.admissionClosesAt);
  const namesDiffer =
    !!c.payerName &&
    !!c.payer.fullName &&
    c.payerName.trim().toLowerCase() !== c.payer.fullName.trim().toLowerCase();
  const last = c.history[c.history.length - 1];

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['admin'] });
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const confirm = () =>
    run(async () => {
      await api.post(
        `/admin/manual-transfers/${c.id}/confirm`,
        { receivedTenge: Number(received || expectedTenge), bankRef: bankRef.trim(), seenInStatement: seen },
        key,
      );
      nav('/receipts');
    });

  const reject = () =>
    run(async () => {
      await api.post(`/admin/manual-transfers/${c.id}/reject`, {
        reason,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setRejectOpen(false);
      nav('/receipts');
    });

  return (
    <div className="space-y-3" data-testid="receipt-card" data-status={c.status}>
      <Link to="/receipts" className="text-sm text-brand-700">
        ← {t('pay.admin.back')}
      </Link>
      <PageTitle>{t('pay.admin.card', { code: c.refCode })}</PageTitle>
      <div className="grid gap-3 lg:grid-cols-2 [&>*]:min-w-0">
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="text-sm text-slate-500">{t(`pay.kind.${c.purpose}`)}</div>
            <Badge tone={transferTone(c.status)}>{t(`pay.status.${c.status}`)}</Badge>
          </div>
          <Link to={`/lots/${c.lotId}`} className="mt-1 block font-medium text-brand-700">
            {c.lotTitle}
          </Link>
          {c.admissionClosesAt && c.startsAt && (
            <div className="mt-1 text-xs text-slate-500">
              {t('pay.admin.auctionInfo', {
                close: formatDateTime(c.admissionClosesAt),
                start: formatDateTime(c.startsAt),
              })}
            </div>
          )}
          <dl className="mt-3 grid grid-cols-[auto,1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-slate-500">{t('pay.admin.expected')}</dt>
            <dd className="font-semibold" data-testid="receipt-expected">
              <Money tiyn={c.amountTiyn} />
            </dd>
            <dt className="text-slate-500">{t('pay.page.code')}</dt>
            <dd className="font-mono">{c.refCode}</dd>
            <dt className="text-slate-500">{t('pay.admin.payerName')}</dt>
            <dd data-testid="receipt-payer-name">{c.payerName ?? '—'}</dd>
            <dt className="text-slate-500">{t('pay.admin.profileName')}</dt>
            <dd>
              <Link to={`/users/${c.payer.userId}`} className="text-brand-700">
                {c.payer.fullName || '—'}
              </Link>
              {c.payer.maskedIin && (
                <span className="ml-2 font-mono text-xs text-slate-500">{c.payer.maskedIin}</span>
              )}
            </dd>
            <dt className="text-slate-500">{t('pay.admin.kyc')}</dt>
            <dd>
              <Badge
                tone={
                  c.payer.kycStatus === 'VERIFIED'
                    ? 'green'
                    : c.payer.kycStatus === 'PENDING'
                      ? 'yellow'
                      : 'red'
                }
              >
                {t(`kyc.status.${c.payer.kycStatus}`)}
              </Badge>
            </dd>
            {c.submittedAt && (
              <>
                <dt className="text-slate-500">{t('pay.admin.submitted')}</dt>
                <dd>{formatDateTime(c.submittedAt)}</dd>
              </>
            )}
            {c.reviewDueAt && onReview && (
              <>
                <dt className="text-slate-500">{t('pay.admin.col.due')}</dt>
                <dd>{formatDateTime(c.reviewDueAt)}</dd>
              </>
            )}
            {c.bankRef && (
              <>
                <dt className="text-slate-500">{t('pay.admin.bankRef')}</dt>
                <dd className="font-mono">{c.bankRef}</dd>
              </>
            )}
            {c.receivedTiyn !== null && (
              <>
                <dt className="text-slate-500">{t('pay.page.received')}</dt>
                <dd>
                  <Money tiyn={c.receivedTiyn} />
                </dd>
              </>
            )}
            {c.reviewedByName && (
              <>
                <dt className="text-slate-500">{t('pay.admin.decided')}</dt>
                <dd>
                  {c.reviewedByName}
                  {c.reviewedAt ? ` · ${formatDateTime(c.reviewedAt)}` : ''}
                </dd>
              </>
            )}
          </dl>
          {namesDiffer && (
            <div className="mt-3">
              <Alert tone="yellow">{t('pay.admin.namesDiffer')}</Alert>
            </div>
          )}
          {c.agreement && (
            <div className="mt-3">
              <Button
                variant="secondary"
                size="sm"
                disabled={!c.agreement.ready}
                onClick={() =>
                  void api
                    .get<{ url: string }>(`/admin/agreements/${c.agreement!.id}/file`)
                    .then((r) => window.open(r.url, '_blank', 'noopener'))
                    .catch((x) => setErr(errText(x)))
                }
                data-testid="receipt-agreement"
              >
                {t('pay.page.agreement', { number: c.agreement.number })}
              </Button>
            </div>
          )}
        </Card>
        <Card>
          <h2 className="mb-2 font-semibold">{t('pay.admin.receipt')}</h2>
          {c.receiptFileId && last ? (
            <ReceiptFile fileId={c.receiptFileId} mime={last.mime} />
          ) : (
            <p className="text-sm text-slate-500">—</p>
          )}
        </Card>
      </div>

      {onReview && (
        <Card>
          <h2 className="mb-2 font-semibold">{t('pay.admin.confirmTitle')}</h2>
          {late && (
            <div className="mb-3">
              <Alert tone="yellow">{t('pay.admin.lateHint')}</Alert>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('pay.admin.receivedTenge')} hint={t('pay.admin.receivedHint')}>
              <Input
                value={received}
                placeholder={String(expectedTenge)}
                inputMode="numeric"
                onChange={(e) => setReceived(e.target.value.replace(/\D/g, '').slice(0, 12))}
                data-testid="receipt-received"
              />
            </Field>
            <Field label={t('pay.admin.bankRef')}>
              <Input
                value={bankRef}
                onChange={(e) => setBankRef(e.target.value.slice(0, 64))}
                data-testid="receipt-bank-ref"
              />
            </Field>
          </div>
          <label className="mt-3 flex items-start gap-2 text-sm font-medium">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4"
              checked={seen}
              onChange={(e) => setSeen(e.target.checked)}
              data-testid="receipt-seen"
            />
            {t('pay.admin.seen')}
          </label>
          {err && (
            <div className="mt-3">
              <Alert tone="red">{err}</Alert>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              loading={busy}
              disabled={!seen || bankRef.trim().length < 3}
              onClick={() => void confirm()}
              data-testid="receipt-confirm"
            >
              {t('pay.admin.confirm')}
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => setRejectOpen(true)}
              data-testid="receipt-reject-open"
            >
              {t('pay.admin.reject')}
            </Button>
          </div>
        </Card>
      )}
      {!onReview && err && <Alert tone="red">{err}</Alert>}

      {c.history.some((h) => h.decision) && (
        <Card>
          <h2 className="mb-2 font-semibold">{t('pay.page.history')}</h2>
          <ul className="divide-y divide-slate-100 text-sm" data-testid="receipt-history">
            {c.history
              .filter((h) => h.decision)
              .map((h) => (
                <li key={h.no} className="flex flex-wrap items-start justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <div className="font-medium">
                      № {h.no} · {formatDateTime(h.submittedAt)} · {h.payerName}
                    </div>
                    {h.rejectReason && (
                      <div className="text-xs text-slate-600">
                        {t(`pay.reason.${h.rejectReason}`)}
                        {h.rejectNote ? `: ${h.rejectNote}` : ''}
                      </div>
                    )}
                    {h.decidedByName && (
                      <div className="text-xs text-slate-500">
                        {h.decidedByName}
                        {h.decidedAt ? ` · ${formatDateTime(h.decidedAt)}` : ''}
                      </div>
                    )}
                  </div>
                  {h.decision && (
                    <Badge tone={h.decision === 'CONFIRMED' ? 'green' : 'red'}>
                      {t(`pay.admin.decision.${h.decision}`)}
                    </Badge>
                  )}
                </li>
              ))}
          </ul>
        </Card>
      )}

      <Modal
        open={rejectOpen}
        title={t('pay.admin.rejectTitle')}
        onClose={() => !busy && setRejectOpen(false)}
      >
        <div className="space-y-3">
          <p className="text-sm text-slate-600" data-testid="receipt-attempts">
            {t('pay.page.attempts', { n: c.attempts, max: c.maxAttempts })}
          </p>
          {c.attempts >= c.maxAttempts && <Alert tone="yellow">{t('pay.admin.lastAttempt')}</Alert>}
          <Field label={t('pay.admin.reason')}>
            <Select
              value={reason}
              onChange={(e) => setReason(e.target.value as TransferRejectReason)}
              data-testid="receipt-reason"
            >
              {TRANSFER_REJECT_REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(`pay.reason.${r}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('pay.admin.note')}>
            <Textarea
              value={note}
              rows={3}
              onChange={(e) => setNote(e.target.value.slice(0, 1000))}
              data-testid="receipt-note"
            />
          </Field>
          {err && <Alert tone="red">{err}</Alert>}
          <Button
            className="w-full"
            variant="danger"
            loading={busy}
            disabled={reason === 'OTHER' && note.trim().length < 3}
            onClick={() => void reject()}
            data-testid="receipt-reject"
          >
            {t('pay.admin.reject')}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
