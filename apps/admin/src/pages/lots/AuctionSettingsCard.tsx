import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Field, Input, Select, useErrorText } from '@jso/ui';
import type { AuctionSettings, NoQuorumAction } from '@jso/shared';
import { api } from '../../lib/api';
import { useIsOwner } from '../../lib/auth';

const digits = (v: string) => v.replace(/\D/g, '');

/**
 * Settings → «Спуск цены и кворум» (docs/08 §3): quorum, number of steps, default stop of applications, descent on
 * by default. Everyone in the admin sees them; only the owner edits. Written into an auction at publication.
 */
export function AuctionSettingsCard() {
  const { t } = useTranslation();
  const errText = useErrorText();
  const owner = useIsOwner();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => api.get<{ auction: { value: AuctionSettings; version: number } }>('/admin/settings') });
  const stored = q.data?.auction.value;
  const [quorum, setQuorum] = useState('');
  const [steps, setSteps] = useState('');
  const [stop, setStop] = useState('');
  const [enabled, setEnabled] = useState(true);
  // Stage 16 (docs/09 §3.7): without a quorum — move by N days, at most M times, or cancel.
  const [action, setAction] = useState<NoQuorumAction>('POSTPONE');
  const [postponeDays, setPostponeDays] = useState('');
  const [maxPostpones, setMaxPostpones] = useState('');
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!stored) return;
    setQuorum(String(stored.quorumMin));
    setSteps(String(stored.dutchSteps));
    setStop(String(stored.admissionStopHours));
    setEnabled(stored.dutchEnabled);
    setAction(stored.noQuorumAction);
    setPostponeDays(String(stored.postponeDays));
    setMaxPostpones(String(stored.maxPostpones));
  }, [stored]);

  async function save() {
    setMsg(null);
    setBusy(true);
    try {
      await api.put('/admin/settings/auction', {
        value: {
          quorumMin: Number(quorum || '0'),
          dutchSteps: Number(steps || '0'),
          admissionStopHours: Number(stop || '0'),
          dutchEnabled: enabled,
          noQuorumAction: action,
          postponeDays: Number(postponeDays || '0'),
          maxPostpones: Number(maxPostpones || '0'),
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
  return (
    <Card>
      <div data-testid="auction-settings">
        <h2 className="text-h4 text-ink">{t('dutch.admin.settingsTitle')}</h2>
        <p className="mt-1 text-sm text-slate-600">{t('dutch.admin.settingsHint')}</p>
        <p className="mt-1 text-xs text-slate-500">{t('assets.settings.version', { v: q.data.auction.version })}</p>
        {!owner && <p className="mt-2 text-sm text-slate-500">{t('fee.admin.settings.ownerOnly')}</p>}
        <div className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('dutch.admin.quorumMin')}>
              <Input value={quorum} inputMode="numeric" disabled={!owner} onChange={(e) => setQuorum(digits(e.target.value))} data-testid="set-quorum" />
            </Field>
            <Field label={t('dutch.admin.dutchSteps')}>
              <Input value={steps} inputMode="numeric" disabled={!owner} onChange={(e) => setSteps(digits(e.target.value))} data-testid="set-steps" />
            </Field>
            <Field label={t('dutch.admin.admissionStopHours')}>
              <Input value={stop} inputMode="numeric" disabled={!owner} onChange={(e) => setStop(digits(e.target.value))} data-testid="set-stop-hours" />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="h-4 w-4" checked={enabled} disabled={!owner} onChange={(e) => setEnabled(e.target.checked)} data-testid="set-dutch-enabled" />
            {t('dutch.admin.dutchEnabled')}
          </label>
          <fieldset className="border-t border-line pt-4">
            <legend className="sr-only">{t('pt.admin.settings.quorum')}</legend>
            <div className="mb-2 text-sm font-medium">{t('pt.admin.settings.quorum')}</div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={t('pt.admin.settings.action')}>
                <Select value={action} disabled={!owner} onChange={(e) => setAction(e.target.value as NoQuorumAction)} data-testid="set-no-quorum-action">
                  <option value="POSTPONE">{t('pt.admin.settings.POSTPONE')}</option>
                  <option value="CANCEL">{t('pt.admin.settings.CANCEL')}</option>
                </Select>
              </Field>
              {action === 'POSTPONE' && (
                <>
                  <Field label={t('pt.admin.settings.postponeDays')}>
                    <Input value={postponeDays} inputMode="numeric" disabled={!owner} onChange={(e) => setPostponeDays(digits(e.target.value))} data-testid="set-postpone-days" />
                  </Field>
                  <Field label={t('pt.admin.settings.maxPostpones')}>
                    <Input value={maxPostpones} inputMode="numeric" disabled={!owner} onChange={(e) => setMaxPostpones(digits(e.target.value))} data-testid="set-max-postpones" />
                  </Field>
                </>
              )}
            </div>
          </fieldset>
        </div>
        {msg && (
          <div className="mt-3">
            <Alert tone={msg.tone}>{msg.text}</Alert>
          </div>
        )}
        {owner && (
          <Button className="mt-3" loading={busy} onClick={() => void save()} data-testid="auction-settings-save">
            {t('common.save')}
          </Button>
        )}
      </div>
    </Card>
  );
}
