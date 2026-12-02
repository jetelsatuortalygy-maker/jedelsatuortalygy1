import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, Field, Modal, Textarea, cx, formatDateTime, newIdempotencyKey, useErrorText } from '@jso/ui';
import { api } from '../../lib/api';

interface DisputeFile {
  id: string;
  originalName: string;
}
interface DisputeMessage {
  id: string;
  authorId: string;
  authorRole: 'SELLER' | 'BUYER' | 'ADMIN';
  authorName: string;
  body: string;
  files: DisputeFile[];
  createdAt: string;
}
interface DisputeView {
  id: string;
  status: 'OPEN' | 'IN_REVIEW' | 'RESOLVED';
  reason: string;
  resolution: string | null;
  createdAt: string;
  resolvedAt: string | null;
  messages: DisputeMessage[];
}

export const disputeTone = (s: string) => (({ OPEN: 'yellow', IN_REVIEW: 'blue', RESOLVED: 'green' }) as const)[s as 'OPEN'] ?? 'gray';

async function openFile(id: string) {
  const r = await api.get<{ url: string }>(`/files/${id}/url`);
  window.open(r.url, '_blank', 'noopener');
}

async function upload(files: File[]): Promise<string[]> {
  const ids: string[] = [];
  for (const f of files) {
    const fd = new FormData();
    fd.append('kind', 'DISPUTE');
    fd.append('file', f);
    ids.push((await api.request<{ id: string }>('/files', { method: 'POST', body: fd })).id);
  }
  return ids;
}

/** Text + optional files, used both to open a dispute and to answer in it. */
function Composer({ label, submit, onSend, testid }: { label: string; submit: string; onSend: (body: string, fileIds: string[]) => Promise<void>; testid: string }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      await onSend(body.trim(), await upload(files));
      setBody('');
      setFiles([]);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <Field label={label}>
        <Textarea rows={3} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} data-testid={`${testid}-text`} />
      </Field>
      <label className="block text-sm text-slate-600">
        {t('security.dispute.attach')}
        <input
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,application/pdf"
          className="mt-1 block w-full text-sm"
          onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, 5))}
          data-testid={`${testid}-files`}
        />
      </label>
      {err && <Alert tone="red">{err}</Alert>}
      <div className="flex justify-end">
        <Button loading={busy} disabled={body.trim().length < 3} onClick={() => void send()} data-testid={`${testid}-send`}>
          {submit}
        </Button>
      </div>
    </div>
  );
}

/** Dispute on a deal: a party states the problem, the clock of the deal stops, the administrator decides. */
export function DisputeCard({ dealId, myRole }: { dealId: string; myRole: 'SELLER' | 'BUYER' }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['disputes', dealId], queryFn: () => api.get<{ canOpen: boolean; disputes: DisputeView[] }>(`/deals/${dealId}/disputes`), refetchInterval: 5000 });
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(newIdempotencyKey);
  const reload = () => {
    setKey(newIdempotencyKey());
    void qc.invalidateQueries({ queryKey: ['disputes', dealId] });
    void qc.invalidateQueries({ queryKey: ['deal', dealId] });
  };
  const data = q.data;
  if (!data || (!data.canOpen && data.disputes.length === 0)) return null;
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">{t('security.dispute.title')}</h2>
          {data.disputes.length === 0 && <p className="mt-1 text-sm text-slate-600">{t('security.dispute.hint')}</p>}
        </div>
        {data.canOpen && (
          <Button variant="secondary" onClick={() => setOpen(true)} data-testid="dispute-open">
            {t('security.dispute.open')}
          </Button>
        )}
      </div>
      {data.disputes.map((d) => (
        <div key={d.id} className="mt-3 border-t border-slate-100 pt-3" data-testid="dispute" data-status={d.status}>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={disputeTone(d.status)}>{t(`security.disputeStatus.${d.status}`)}</Badge>
            <span className="text-slate-500">{formatDateTime(d.createdAt)}</span>
          </div>
          {d.status !== 'RESOLVED' && (
            <div className="mt-2">
              <Alert tone="yellow">{t('security.dispute.paused')}</Alert>
            </div>
          )}
          <ul className="mt-3 space-y-2" data-testid="dispute-messages">
            {d.messages.map((m) => (
              <li
                key={m.id}
                className={cx('max-w-[90%] rounded-lg p-2 text-sm', m.authorRole === 'ADMIN' ? 'bg-blue-50' : m.authorRole === myRole ? 'ml-auto bg-brand-50' : 'bg-slate-100')}
                data-testid="dispute-message"
                data-role={m.authorRole}
              >
                <div className="text-xs text-slate-500">
                  {m.authorRole === 'ADMIN' ? t('security.dispute.admin') : m.authorRole === myRole ? t('security.dispute.you') : t(`security.dispute.role.${m.authorRole}`)} · {formatDateTime(m.createdAt)}
                </div>
                <div className="whitespace-pre-wrap break-words text-slate-900">{m.body}</div>
                {m.files.map((f) => (
                  <button key={f.id} className="mt-1 block text-left text-brand-700 underline" onClick={() => void openFile(f.id)} data-testid="dispute-file">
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
            <div className="mt-3">
              <Composer
                label={t('security.dispute.reply')}
                submit={t('security.dispute.send')}
                testid="dispute-reply"
                onSend={async (body, fileIds) => {
                  await api.post(`/disputes/${d.id}/messages`, { body, fileIds }, key);
                  reload();
                }}
              />
            </div>
          )}
        </div>
      ))}
      <Modal open={open} title={t('security.dispute.openTitle')} onClose={() => setOpen(false)}>
        <div className="space-y-3">
          <Alert tone="blue">{t('security.dispute.openInfo')}</Alert>
          <Composer
            label={t('security.dispute.reason')}
            submit={t('security.dispute.openConfirm')}
            testid="dispute-new"
            onSend={async (body, fileIds) => {
              await api.post(`/deals/${dealId}/disputes`, { reason: body, fileIds }, key);
              setOpen(false);
              reload();
            }}
          />
        </div>
      </Modal>
    </Card>
  );
}
