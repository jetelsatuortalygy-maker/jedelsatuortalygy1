import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { KYC_REJECT_REASONS, type KycRejectReason } from '@jso/shared';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Modal,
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
} from '@jso/ui';
import { api } from '../lib/api';

interface KycRow {
  id: string;
  userId: string | null;
  status: 'PENDING' | 'VERIFIED' | 'REJECTED';
  fullName: string;
  resident: boolean;
  country: string | null;
  maskedSubject: string | null;
  maskedPhone: string | null;
  createdAt: string;
  completedAt: string | null;
}

interface KycCardView {
  id: string;
  userId: string;
  status: 'PENDING' | 'VERIFIED' | 'REJECTED';
  fullName: string;
  resident: boolean;
  country: string | null;
  iin: string | null;
  passportNo: string | null;
  birthDate: string | null;
  phone: string | null;
  ownCard: boolean;
  files: Array<{ id: string; mime: string; originalName: string; size: number }>;
  submittedAt: string;
  decidedAt: string | null;
  rejectReason: string | null;
  rejectComment: string | null;
  ban: { reason?: string; subjectType?: string } | null;
  history: Array<{ id: string; status: string; createdAt: string; completedAt: string | null }>;
}

const tone = (s: string) => (s === 'VERIFIED' ? 'green' : s === 'REJECTED' ? 'red' : 'blue');

/** Menu counter: анкеты waiting for a decision. */
export function KycCounter() {
  const q = useQuery({
    queryKey: ['admin', 'kyc', 'count'],
    queryFn: () => api.get<{ pending: number }>('/admin/kyc/count'),
    refetchInterval: 60_000,
  });
  if (!q.data?.pending) return null;
  return (
    <span
      className="rounded-full bg-seal px-1.5 text-[11px] font-semibold leading-5 text-white"
      data-testid="kyc-counter"
    >
      {q.data.pending}
    </span>
  );
}

/** Queue «Анкеты» (docs/09 §1.3): oldest first, so nobody waits longer than the one before. */
export function KycQueue() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<'PENDING' | 'VERIFIED' | 'REJECTED'>('PENDING');
  const q = useQuery({
    queryKey: ['admin', 'kyc', status],
    queryFn: () => api.get<KycRow[]>(`/admin/kyc?status=${status}`),
  });
  return (
    <div>
      <Segmented
        className="mb-3"
        value={status}
        onChange={setStatus}
        options={(['PENDING', 'VERIFIED', 'REJECTED'] as const).map((s) => ({
          value: s,
          label: t(`kyc.status.${s}`),
        }))}
      />
      <Table
        head={[
          t('kyc.admin.submitted'),
          t('kyc.form.fullName'),
          t('kyc.admin.document'),
          t('kyc.admin.phone'),
          t('auth.cabinet.status'),
          '',
        ]}
      >
        {(q.data ?? []).map((r) => (
          <tr key={r.id} data-testid="kyc-row">
            <Td className="whitespace-nowrap">{formatDateTime(r.createdAt)}</Td>
            <Td>
              {r.userId ? (
                <Link className="font-medium text-brand-700" to={`/users/${r.userId}`}>
                  {r.fullName}
                </Link>
              ) : (
                r.fullName
              )}
              {!r.resident && (
                <div className="text-xs text-slate-500">
                  {t('kyc.admin.nonResident', { country: r.country ?? '' })}
                </div>
              )}
            </Td>
            <Td className="font-mono">{r.maskedSubject ?? '—'}</Td>
            <Td className="font-mono">{r.maskedPhone ?? '—'}</Td>
            <Td>
              <Badge tone={tone(r.status)}>{t(`kyc.status.${r.status}`)}</Badge>
            </Td>
            <Td>
              <Link
                className="text-brand-700 underline"
                to={`/verifications/kyc/${r.id}`}
                data-testid="kyc-open"
              >
                {t(r.status === 'PENDING' ? 'kyc.admin.check' : 'kyc.admin.open')}
              </Link>
            </Td>
          </tr>
        ))}
      </Table>
      {q.data?.length === 0 && <p className="mt-3 text-sm text-slate-500">{t('kyc.admin.empty')}</p>}
    </div>
  );
}

/** One file of the анкета: an image shown inline (click to enlarge), a PDF opened in a new tab. */
function DocPreview({ file, onZoom }: { file: KycCardView['files'][number]; onZoom: (url: string) => void }) {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['admin', 'file-url', file.id],
    queryFn: () => api.get<{ url: string }>(`/admin/files/${file.id}/url`),
    staleTime: 60_000,
  });
  if (!q.data) return <Spinner className="h-6 w-6" />;
  if (file.mime.startsWith('image/'))
    return (
      <button
        type="button"
        className="block overflow-hidden rounded-lg border border-slate-200"
        onClick={() => onZoom(q.data.url)}
        data-testid="kyc-photo"
      >
        <img src={q.data.url} alt={file.originalName} className="max-h-72 w-full object-contain" />
      </button>
    );
  return (
    <a href={q.data.url} target="_blank" rel="noopener noreferrer" className="text-brand-700 underline">
      {t('admin.orgs.viewDoc')} · {file.originalName}
    </a>
  );
}

/** The card: photo of the document next to the анкета, decision with a reason. */
export function KycCardPage() {
  const { id } = useParams();
  const { t } = useTranslation();
  const errText = useErrorText();
  const qc = useQueryClient();
  const nav = useNavigate();
  // Opening the card shows the full ИИН and is written to the audit once per visit.
  const q = useQuery({
    queryKey: ['admin', 'kyc-card', id],
    queryFn: () => api.get<KycCardView>(`/admin/kyc/${id}`),
    staleTime: Infinity,
    retry: false,
  });
  const [zoom, setZoom] = useState<string | null>(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState<KycRejectReason>('PHOTO_UNREADABLE');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key] = useState(newIdempotencyKey);

  if (q.isLoading) return <Spinner className="mx-auto mt-10 h-8 w-8" />;
  if (!q.data) return <Alert tone="red">{q.error ? errText(q.error) : t('common.empty')}</Alert>;
  const c = q.data;

  async function decide(approve: boolean) {
    setBusy(true);
    setErr(null);
    try {
      if (approve) await api.post(`/admin/kyc/${c.id}/approve`, {}, `${key}:approve`);
      else
        await api.post(
          `/admin/kyc/${c.id}/reject`,
          { reason, comment: comment.trim() || undefined },
          `${key}:reject`,
        );
      await qc.invalidateQueries({ queryKey: ['admin', 'kyc'] });
      nav('/verifications');
    } catch (x) {
      setErr(errText(x));
      await qc.invalidateQueries({ queryKey: ['admin', 'kyc-card', id] });
    } finally {
      setBusy(false);
      setRejectOpen(false);
    }
  }

  const row = (label: string, value: React.ReactNode, testId?: string) => (
    <div className="flex justify-between gap-3 border-b border-slate-100 py-2 text-sm last:border-0">
      <span className="text-slate-500">{label}</span>
      <span className="text-right font-medium" data-testid={testId}>
        {value}
      </span>
    </div>
  );

  return (
    <div className="space-y-4">
      <Link to="/verifications" className="text-sm text-brand-700">
        ← {t('kyc.admin.back')}
      </Link>
      <PageTitle actions={<Badge tone={tone(c.status)}>{t(`kyc.status.${c.status}`)}</Badge>}>
        {t('kyc.admin.cardTitle')}
      </PageTitle>
      {c.ban && (
        <Alert tone="red" title={t('kyc.admin.banned')}>
          {c.ban.reason} · {c.ban.subjectType}
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <Card>
          <h2 className="mb-2 font-semibold">{t('kyc.admin.documentPhoto')}</h2>
          <div className="space-y-3">
            {c.files.map((f) => (
              <DocPreview key={f.id} file={f} onZoom={setZoom} />
            ))}
            {c.files.length === 0 && <p className="text-sm text-slate-500">—</p>}
          </div>
        </Card>
        <Card>
          <h2 className="mb-2 font-semibold">{t('kyc.admin.data')}</h2>
          {row(t('kyc.form.fullName'), c.fullName, 'kyc-card-name')}
          {c.resident
            ? row(t('auth.cabinet.iin'), <span className="font-mono">{c.iin}</span>, 'kyc-card-iin')
            : row(
                t('kyc.form.passportNo'),
                <span className="font-mono">{`${c.passportNo ?? ''} · ${c.country ?? ''}`}</span>,
                'kyc-card-passport',
              )}
          {c.birthDate && row(t('kyc.admin.birthDate'), formatDateTime(c.birthDate, false))}
          {row(t('kyc.admin.phone'), <span className="font-mono">{c.phone ?? '—'}</span>)}
          {row(t('kyc.admin.submitted'), formatDateTime(c.submittedAt))}
          {c.decidedAt && row(t('kyc.admin.decided'), formatDateTime(c.decidedAt))}
          {c.status === 'REJECTED' &&
            c.rejectReason &&
            row(
              t('kyc.admin.reason'),
              `${t(`kyc.reason.${c.rejectReason}`)}${c.rejectComment ? ` — ${c.rejectComment}` : ''}`,
            )}
          {c.history.length > 0 && (
            <p className="mt-2 text-xs text-slate-500">
              {t('kyc.admin.history', { n: c.history.length })}:{' '}
              {c.history
                .map(
                  (h) =>
                    `${formatDateTime(h.createdAt, false)} ${t(`kyc.status.${h.status}`, { defaultValue: h.status })}`,
                )
                .join(', ')}
            </p>
          )}
          <p className="mt-3 text-xs text-slate-500">{t('kyc.admin.compareHint')}</p>
          {err && (
            <div className="mt-3">
              <Alert tone="red">{err}</Alert>
            </div>
          )}
          {c.status === 'PENDING' &&
            (c.ownCard ? (
              <div className="mt-3">
                <Alert tone="yellow">{t('errors.KYC_OWN_DECISION')}</Alert>
              </div>
            ) : (
              <div className="mt-4 flex flex-wrap gap-2">
                <Button loading={busy} onClick={() => void decide(true)} data-testid="kyc-approve">
                  {t('kyc.admin.approve')}
                </Button>
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => setRejectOpen(true)}
                  data-testid="kyc-reject"
                >
                  {t('kyc.admin.reject')}
                </Button>
              </div>
            ))}
        </Card>
      </div>
      <Modal open={rejectOpen} title={t('kyc.admin.reject')} onClose={() => setRejectOpen(false)} danger>
        <div className="space-y-3">
          <Field label={t('kyc.admin.reason')}>
            <Select
              value={reason}
              onChange={(e) => setReason(e.target.value as KycRejectReason)}
              data-testid="kyc-reject-reason"
            >
              {KYC_REJECT_REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(`kyc.reason.${r}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('kyc.admin.comment')} hint={t('kyc.admin.commentHint')}>
            <Textarea
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              data-testid="kyc-reject-comment"
            />
          </Field>
          <Button
            variant="danger"
            loading={busy}
            onClick={() => void decide(false)}
            data-testid="kyc-reject-confirm"
          >
            {t('kyc.admin.rejectConfirm')}
          </Button>
        </div>
      </Modal>
      <Modal open={!!zoom} title={t('kyc.admin.documentPhoto')} onClose={() => setZoom(null)} size="form">
        {zoom && <img src={zoom} alt="" className="w-full" />}
      </Modal>
    </div>
  );
}
