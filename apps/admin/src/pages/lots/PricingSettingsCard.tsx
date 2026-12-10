import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Field, Input, Select, useErrorText } from '@jso/ui';
import { ASSET_CATEGORIES, type AssetCategory, type DepositMode, type PricingParams } from '@jso/shared';
import { api } from '../../lib/api';
import { useIsOwner } from '../../lib/auth';

interface Settings {
  pricing: { value: PricingParams; version: number };
  deadlines: { value: { notaryDays: number }; version: number };
}

const digits = (v: string) => v.replace(/\D/g, '');
const decimal = (v: string) => v.replace(/[^\d.,]/g, '');
/** «5» or «5,5» percent → basis points; -1 when not a number (the server refuses it). */
const toBp = (v: string) => {
  const n = Number(v.replace(',', '.'));
  return v !== '' && Number.isFinite(n) ? Math.round(n * 100) : -1;
};
const pctOf = (bp: number) => String(bp / 100).replace('.', ',');

/**
 * Settings → «Аванс покупателя», «Комиссия» and «Сроки» (docs/09 §3.1–3.5). A fixed advance by kind of asset capped
 * by a share of the start price, or the MVP percent; one commission rate; the term of the deal. The owner edits; the
 * values are written into a lot at publication, so the lots already published keep theirs.
 */
export function PricingSettingsCard() {
  const { t } = useTranslation();
  const errText = useErrorText();
  const owner = useIsOwner();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => api.get<Settings>('/admin/settings'),
  });
  const stored = q.data?.pricing.value;
  const [mode, setMode] = useState<DepositMode>('FIXED');
  const [fixed, setFixed] = useState('');
  const [byCat, setByCat] = useState<Partial<Record<AssetCategory, string>>>({});
  const [cap, setCap] = useState('');
  const [percent, setPercent] = useState('');
  const [fee, setFee] = useState('');
  const [notaryDays, setNotaryDays] = useState('');
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!stored) return;
    setMode(stored.depositMode);
    setFixed(String(stored.depositFixedTenge));
    setByCat(
      Object.fromEntries(Object.entries(stored.depositFixedByCategory ?? {}).map(([c, v]) => [c, String(v)])),
    );
    setCap(pctOf(stored.depositMaxBpOfStart));
    setPercent(pctOf(stored.depositBp));
    setFee(pctOf(stored.feeBp));
  }, [stored]);
  useEffect(() => {
    if (q.data) setNotaryDays(String(q.data.deadlines.value.notaryDays));
  }, [q.data]);

  async function save() {
    setMsg(null);
    setBusy(true);
    try {
      await api.put('/admin/settings/pricing', {
        value: {
          depositMode: mode,
          depositFixedTenge: Number(fixed || '0'),
          depositFixedByCategory: Object.fromEntries(
            Object.entries(byCat)
              .filter(([, v]) => v !== '' && v !== undefined)
              .map(([c, v]) => [c, Number(v)]),
          ),
          depositMaxBpOfStart: toBp(cap),
          depositBp: toBp(percent),
          feeBp: toBp(fee),
        },
      });
      if (q.data && String(q.data.deadlines.value.notaryDays) !== notaryDays) {
        await api.put('/admin/settings/deadlines', { value: { notaryDays: Number(notaryDays || '0') } });
      }
      await qc.invalidateQueries({ queryKey: ['admin', 'settings'] });
      setMsg({ tone: 'green', text: t('pt.admin.settings.saved') });
    } catch (e) {
      setMsg({ tone: 'red', text: errText(e) });
    } finally {
      setBusy(false);
    }
  }

  if (!q.data) return null;
  return (
    <Card>
      <div data-testid="pricing-settings">
        <h2 className="text-h4 text-ink">{t('pt.admin.settings.advance')}</h2>
        <p className="mt-1 text-sm text-slate-600">{t('pt.admin.settings.applies')}</p>
        <p className="mt-1 text-xs text-slate-500">
          {t('assets.settings.version', { v: q.data.pricing.version })}
        </p>
        {!owner && <p className="mt-2 text-sm text-slate-500">{t('fee.admin.settings.ownerOnly')}</p>}
        <div className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('pt.admin.settings.mode')}>
              <Select
                value={mode}
                disabled={!owner}
                onChange={(e) => setMode(e.target.value as DepositMode)}
                data-testid="set-deposit-mode"
              >
                <option value="FIXED">{t('pt.admin.settings.FIXED')}</option>
                <option value="PERCENT">{t('pt.admin.settings.PERCENT')}</option>
              </Select>
            </Field>
            {mode === 'FIXED' ? (
              <>
                <Field label={t('pt.admin.settings.fixed')}>
                  <Input
                    value={fixed}
                    inputMode="numeric"
                    disabled={!owner}
                    onChange={(e) => setFixed(digits(e.target.value))}
                    data-testid="set-deposit-fixed"
                  />
                </Field>
                <Field label={t('pt.admin.settings.cap')}>
                  <Input
                    value={cap}
                    inputMode="decimal"
                    disabled={!owner}
                    onChange={(e) => setCap(decimal(e.target.value))}
                    data-testid="set-deposit-cap"
                  />
                </Field>
              </>
            ) : (
              <Field label={t('pt.admin.settings.percent')}>
                <Input
                  value={percent}
                  inputMode="decimal"
                  disabled={!owner}
                  onChange={(e) => setPercent(decimal(e.target.value))}
                  data-testid="set-deposit-percent"
                />
              </Field>
            )}
          </div>
          {mode === 'FIXED' && (
            <fieldset>
              <legend className="text-sm font-medium">{t('pt.admin.settings.byCategory')}</legend>
              <div className="mt-2 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {ASSET_CATEGORIES.map((c) => (
                  <Field key={c} label={t(`assets.category.${c}.one`)}>
                    <Input
                      value={byCat[c] ?? ''}
                      inputMode="numeric"
                      placeholder={fixed}
                      disabled={!owner}
                      onChange={(e) => setByCat((x) => ({ ...x, [c]: digits(e.target.value) }))}
                      data-testid={`set-deposit-cat-${c}`}
                    />
                  </Field>
                ))}
              </div>
            </fieldset>
          )}
          <div className="grid gap-3 border-t border-line pt-4 sm:grid-cols-3">
            <Field label={`${t('pt.admin.settings.commission')}: ${t('pt.admin.settings.feeRate')}`}>
              <Input
                value={fee}
                inputMode="decimal"
                disabled={!owner}
                onChange={(e) => setFee(decimal(e.target.value))}
                data-testid="set-fee-rate"
              />
            </Field>
            <Field label={`${t('pt.admin.settings.deadlines')}: ${t('pt.admin.settings.notaryDays')}`}>
              <Input
                value={notaryDays}
                inputMode="numeric"
                disabled={!owner}
                onChange={(e) => setNotaryDays(digits(e.target.value))}
                data-testid="set-notary-days"
              />
            </Field>
          </div>
        </div>
        {msg && (
          <div className="mt-3">
            <Alert tone={msg.tone}>{msg.text}</Alert>
          </div>
        )}
        {owner && (
          <Button
            className="mt-3"
            loading={busy}
            onClick={() => void save()}
            data-testid="pricing-settings-save"
          >
            {t('common.save')}
          </Button>
        )}
      </div>
    </Card>
  );
}
