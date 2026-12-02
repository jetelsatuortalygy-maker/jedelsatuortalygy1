import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, Field, PageTitle, Spinner, Table, Td, Textarea, cx, formatDateTime, newIdempotencyKey, useErrorText } from '@jso/ui';
import { api } from '../../lib/api';
import { useReasonDialog } from '../../lib/useReason';

interface DisputeRow {
  id: string;
  dealId: string;
  dealStatus: string;
  lotTitle: string;
  status: 'OPEN' | 'IN_REVIEW' | 'RESOLVED';
  reason: string;
  openedByName: string;
  openedByRole: 'SELLER' | 'BUYER' | '';
  createdAt: string;
  resolvedAt: string | null;
}
interface DisputeOne extends Omit<DisputeRow, 'openedByName' | 'openedByRole'> {
  resolution: string | null;
  messages: Array<{ id: string; authorRole: 'SELLER' | 'BUYER' | 'ADMIN'; authorName: string; body: string; files: Array<{ id: string; originalName: string }>; createdAt: string }>;
}

const tone = (s: string) => (({ OPEN: 'yellow', IN_REVIEW: 'blue', RESOLVED: 'green' }) as const)[s as 'OPEN'] ?? 'gray';

/** «Споры»: the queue of disputes on deals. */
export function DisputesPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['admin', 'disputes'], queryFn: () => api.get<DisputeRow[]>('/admin/disputes'), refetchInterval: 5000 });
  return (
    <div className="space-y-3">
      <PageTitle>{t('security.admin.disputes.title')}</PageTitle>
      <Alert tone="blue">{t('security.admin.disputes.hint')}</Alert>
      <Table
        head={[t('security.admin.disputes.colLot'), t('security.admin.disputes.colOpenedBy'), t('security.admin.disputes.colReason'), t('security.admin.disputes.colStatus'), t('admin.common.created'), '']}
        empty={q.data?.length === 0 ? <p className="p-3 text-sm text-slate-500">{t('security.admin.disputes.empty')}</p> : undefined}
      >
        {(q.data ?? []).map((d) => (
          <tr key={d.id} data-testid="dispute-row" data-status={d.status}>
            <Td>
              <Link to={`/deals/${d.dealId}`} className="font-medium text-brand-700">
                {d.lotTitle || '—'}
              </Link>
              <div className="text-xs text-slate-500">{t(`deal.status.${d.dealStatus}`)}</div>
            </Td>
            <Td>
              {d.openedByName}
              {d.openedByRole && <div className="text-xs text-slate-500">{t(`security.dispute.role.${d.openedByRole}`)}</div>}
            </Td>
            <Td className="max-w-sm">{d.reason}</Td>
            <Td>
              <Badge tone={tone(d.status)}>{t(`security.disputeStatus.${d.status}`)}</Badge>
            </Td>
            <Td className="whitespace-nowrap">{formatDateTime(d.createdAt)}</Td>
            <Td>
              <Link to={`/disputes/${d.id}`} className="text-brand-700 underline" data-testid="dispute-open">
                {t('admin.common.open')}
              </Link>
            </Td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

/** One dispute: the conversation with both parties and the admin's decision. */
export function DisputeCardPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const reason = useReasonDialog();
  const q = useQuery({ queryKey: ['admin', 'dispute', id], queryFn: () => api.get<DisputeOne>(`/admin/disputes/${id}`), refetchInterval: 4000 });
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const d = q.data;
  if (q.isError) return <Alert tone="red">{errText(q.error)}</Alert>;
  if (!d) return <Spinner />;
  const reload = () => qc.invalidateQueries({ queryKey: ['admin'] });
  const openFile = async (fileId: string) => {
    const r = await api.get<{ url: string }>(`/admin/files/${fileId}/url`);
    window.open(r.url, '_blank', 'noopener');
  };
  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/admin/disputes/${d.id}/messages`, { body: body.trim() }, newIdempotencyKey());
      setBody('');
      await reload();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <PageTitle
        actions={
          <Link to="/disputes" className="text-sm text-brand-700">
            ← {t('security.admin.disputes.title')}
          </Link>
        }
      >
        {t('security.admin.disputes.one', { title: d.lotTitle })}
      </PageTitle>
      <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="dispute-status" data-status={d.status}>
        <Badge tone={tone(d.status)}>{t(`security.disputeStatus.${d.status}`)}</Badge>
        <Link to={`/deals/${d.dealId}`} className="text-brand-700 underline" data-testid="dispute-deal">
          {t('security.admin.disputes.toDeal')} · {t(`deal.status.${d.dealStatus}`)}
        </Link>
      </div>
      {d.status !== 'RESOLVED' && <Alert tone="yellow">{t('security.admin.disputes.paused')}</Alert>}
      <Card>
        <ul className="space-y-2" data-testid="dispute-messages">
          {d.messages.map((m) => (
            <li key={m.id} className={cx('max-w-[90%] rounded-lg p-2 text-sm', m.authorRole === 'ADMIN' ? 'ml-auto bg-brand-50' : 'bg-slate-100')} data-testid="dispute-message" data-role={m.authorRole}>
              <div className="text-xs text-slate-500">
                {m.authorRole === 'ADMIN' ? t('security.dispute.admin') : t(`security.dispute.role.${m.authorRole}`)} · {m.authorName} · {formatDateTime(m.createdAt)}
              </div>
              <div className="whitespace-pre-wrap break-words">{m.body}</div>
              {m.files.map((f) => (
                <button key={f.id} className="mt-1 block text-left text-brand-700 underline" onClick={() => void openFile(f.id)}>
                  📎 {f.originalName}
                </button>
              ))}
            </li>
          ))}
        </ul>
        {d.status === 'RESOLVED' ? (
          <div className="mt-3" data-testid="dispute-resolution">
            <Alert tone="green" title={t('security.dispute.resolution')}>
              {d.resolution}
            </Alert>
          </div>
        ) : (
          <div className="mt-4 space-y-2">
            <Field label={t('security.admin.disputes.reply')}>
              <Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} data-testid="dispute-reply-text" />
            </Field>
            {err && <Alert tone="red">{err}</Alert>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" loading={busy} disabled={body.trim().length < 1} onClick={() => void send()} data-testid="dispute-reply-send">
                {t('security.dispute.send')}
              </Button>
              <Button
                data-testid="dispute-resolve"
                onClick={() =>
                  reason.ask(t('security.admin.disputes.resolveTitle'), async (r) => {
                    await api.post(`/admin/disputes/${d.id}/resolve`, { resolution: r }, newIdempotencyKey());
                    await reload();
                  })
                }
              >
                {t('security.admin.disputes.resolve')}
              </Button>
            </div>
            <p className="text-xs text-slate-500">{t('security.admin.disputes.resolveHint')}</p>
          </div>
        )}
      </Card>
      {reason.dialog}
    </div>
  );
}
