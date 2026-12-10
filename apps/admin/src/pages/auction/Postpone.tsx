import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Card,
  Field,
  Input,
  Modal,
  Segmented,
  Textarea,
  newIdempotencyKey,
  useErrorText,
  type AuctionSnapshot,
} from '@jso/ui';
import { almatyInputToDate, dateToAlmatyInput, formatAlmaty } from '@jso/shared';
import { api } from '../../lib/api';

/** «Перенести торги» is offered before the live session (the server checks it again: no bids of the session yet). */
export const POSTPONABLE = ['SCHEDULED', 'DUTCH', 'READY'];

interface Postponements {
  auctionId: string;
  noQuorumAction: 'POSTPONE' | 'CANCEL';
  postponedCount: number;
  maxPostpones: number;
  originalStartsAt: string | null;
  startsAt: string;
  items: Array<{
    no: number;
    reason: 'NO_QUORUM' | 'ADMIN';
    fromStartsAt: string;
    toStartsAt: string;
    admitted: number;
    quorumMin: number;
    note: string | null;
    actorName: string | null;
    createdAt: string;
  }>;
}

/**
 * «Перенести торги» (docs/09 §3.7): by N days or to a new start of the session, with a reason. The stop of
 * applications and the session move together; admissions and advances stay; the descent does not restart.
 */
export function PostponeDialog({
  auctionId,
  startsAt,
  onClose,
  onDone,
}: {
  auctionId: string;
  startsAt: string;
  onClose: () => void;
  onDone: (s: AuctionSnapshot) => void;
}) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [by, setBy] = useState<'days' | 'date'>('days');
  const [days, setDays] = useState('7');
  const [date, setDate] = useState(dateToAlmatyInput(new Date(Date.parse(startsAt) + 7 * 86_400_000)));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const when = by === 'date' ? almatyInputToDate(date) : null;
  const ok = reason.trim().length >= 3 && (by === 'days' ? Number(days) >= 1 : !!when);

  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      const body =
        by === 'days'
          ? { days: Number(days), reason: reason.trim() }
          : { startsAt: when?.toISOString(), reason: reason.trim() };
      const s = await api.post<AuctionSnapshot>(
        `/admin/auctions/${auctionId}/postpone`,
        body,
        newIdempotencyKey(),
      );
      onDone(s);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open title={t('pt.admin.postpone.title')} onClose={() => !busy && onClose()}>
      <div className="space-y-3" data-testid="postpone-dialog">
        <p className="text-sm text-ink-2">{t('pt.admin.postpone.hint')}</p>
        <Segmented
          value={by}
          onChange={setBy}
          options={[
            { value: 'days', label: t('pt.admin.postpone.byDays') },
            { value: 'date', label: t('pt.admin.postpone.toDate') },
          ]}
        />
        {by === 'days' ? (
          <Field label={t('pt.admin.postpone.byDays')}>
            <Input
              value={days}
              inputMode="numeric"
              onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))}
              data-testid="postpone-days"
            />
          </Field>
        ) : (
          <Field label={t('pt.admin.postpone.toDate')}>
            <Input
              type="datetime-local"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              data-testid="postpone-date"
            />
          </Field>
        )}
        <Field label={t('pt.admin.postpone.reason')}>
          <Textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            data-testid="postpone-reason"
          />
        </Field>
        {err && (
          <Alert tone="red">
            <span data-testid="postpone-error">{err}</span>
          </Alert>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button loading={busy} disabled={!ok} onClick={() => void submit()} data-testid="postpone-confirm">
            {t('pt.admin.postpone.button')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** The postponements of one auction: the counter for want of a quorum, the original date and each move. */
export function PostponementsCard({ auctionId, status }: { auctionId: string; status: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['admin', 'auction', auctionId, 'postponements'],
    queryFn: () => api.get<Postponements>(`/admin/auctions/${auctionId}/postponements`),
  });
  const p = q.data;
  if (!p) return null;
  const canPostpone = POSTPONABLE.includes(status);
  if (!canPostpone && p.items.length === 0) return null;
  return (
    <Card>
      <div data-testid="postponements">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-h4 text-ink">{t('pt.admin.postpone.history')}</h2>
            {p.noQuorumAction === 'POSTPONE' && (
              <p className="mt-1 text-sm text-ink-2" data-testid="postpone-count">
                {t('pt.admin.postpone.count', { n: p.postponedCount, max: p.maxPostpones })}
              </p>
            )}
            {p.originalStartsAt && (
              <p className="text-[13px] text-ink-3">
                {t('pt.postponed.original', { when: formatAlmaty(p.originalStartsAt) })}
              </p>
            )}
          </div>
          {canPostpone && (
            <Button size="sm" variant="secondary" onClick={() => setOpen(true)} data-testid="postpone-open">
              {t('pt.admin.postpone.button')}
            </Button>
          )}
        </div>
        {done && (
          <div className="mt-2">
            <Alert tone="green">{done}</Alert>
          </div>
        )}
        {p.items.length > 0 && (
          <ol className="mt-3 space-y-1.5 text-sm text-ink-2">
            {p.items.map((r) => (
              <li key={r.no} data-testid="postpone-row">
                {t('pt.admin.postpone.row', {
                  no: r.no,
                  from: formatAlmaty(r.fromStartsAt),
                  to: formatAlmaty(r.toStartsAt),
                  admitted: r.admitted,
                  quorum: r.quorumMin,
                  reason: t(`pt.admin.postpone.${r.reason}`),
                })}
                {r.note && (
                  <span className="block text-[13px] text-ink-3">
                    {[r.actorName, r.note].filter(Boolean).join(': ')}
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
      {open && (
        <PostponeDialog
          auctionId={auctionId}
          startsAt={p.startsAt}
          onClose={() => setOpen(false)}
          onDone={(s) => {
            setOpen(false);
            setDone(`${t('pt.admin.postpone.done')}: ${formatAlmaty(s.startsAt)}`);
            void qc.invalidateQueries({ queryKey: ['admin', 'auction', auctionId] });
            void qc.invalidateQueries({ queryKey: ['admin', 'monitor'] });
          }}
        />
      )}
    </Card>
  );
}
