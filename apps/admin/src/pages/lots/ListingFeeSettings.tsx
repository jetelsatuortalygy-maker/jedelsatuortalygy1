import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Field, Input, useErrorText } from '@jso/ui';
import { ASSET_CATEGORIES, type AssetCategory, type ListingFeeSettings as FeeSettings } from '@jso/shared';
import { api } from '../../lib/api';
import { useIsOwner } from '../../lib/auth';

interface Settings {
  listingFee: { value: FeeSettings; version: number };
  pricing: { value: { selfAdsEnabled: boolean; feeBp: number; feeSelfAdsBp: number }; version: number };
}

const digits = (v: string) => v.replace(/\D/g, '');

/**
 * Settings → «Гарантийный взнос» (docs/08 §2.1, docs/09 §3.3) and the 2% switch (§2.4). Everyone in the admin sees them; only the
 * owner edits. The amounts by kind are saved as a whole map: an empty field means the default amount.
 */
export function ListingFeeSettings() {
  const { t } = useTranslation();
  const errText = useErrorText();
  const owner = useIsOwner();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => api.get<Settings>('/admin/settings') });
  const stored = q.data?.listingFee.value;
  const [enabled, setEnabled] = useState(true);
  const [def, setDef] = useState('');
  const [byCat, setByCat] = useState<Partial<Record<AssetCategory, string>>>({});
  const [share, setShare] = useState('');
  const [banks, setBanks] = useState(true);
  const [selfAds, setSelfAds] = useState(false);
  // Stage 16 (docs/09 §3.3): what happens to the guarantee deposit on a withdrawal and on the seller's refusal.
  const [keepOnWithdrawal, setKeepOnWithdrawal] = useState(false);
  const [forfeitOnRefusal, setForfeitOnRefusal] = useState(true);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!stored) return;
    setEnabled(stored.enabled);
    setDef(String(stored.defaultTenge));
    setByCat(Object.fromEntries(Object.entries(stored.byCategory).map(([c, v]) => [c, String(v)])));
    setShare(String(stored.refusalToBuyerBp / 100));
    setBanks(stored.exemptBanks);
    setKeepOnWithdrawal(stored.keepOnSellerWithdrawal);
    setForfeitOnRefusal(stored.forfeitOnRefusal);
  }, [stored]);
  useEffect(() => {
    if (q.data) setSelfAds(q.data.pricing.value.selfAdsEnabled);
  }, [q.data]);

  async function save() {
    setMsg(null);
    setBusy(true);
    try {
      const pct = Number(share.replace(',', '.'));
      await api.put('/admin/settings/listingFee', {
        value: {
          enabled,
          defaultTenge: Number(def || '0'),
          byCategory: Object.fromEntries(Object.entries(byCat).filter(([, v]) => v !== '' && v !== undefined).map(([c, v]) => [c, Number(v)])),
          refusalToBuyerBp: Number.isFinite(pct) ? Math.round(pct * 100) : -1,
          exemptBanks: banks,
          keepOnSellerWithdrawal: keepOnWithdrawal,
          forfeitOnRefusal,
        },
      });
      if (q.data && q.data.pricing.value.selfAdsEnabled !== selfAds) await api.put('/admin/settings/pricing', { value: { selfAdsEnabled: selfAds } });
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
      <div data-testid="fee-settings">
        <h2 className="text-h4 text-ink">{t('fee.admin.settings.title')}</h2>
        <p className="mt-1 text-sm text-slate-600">{t('fee.admin.settings.hint')}</p>
        <p className="mt-1 text-xs text-slate-500">{t('assets.settings.version', { v: q.data.listingFee.version })}</p>
        {!owner && <p className="mt-2 text-sm text-slate-500">{t('fee.admin.settings.ownerOnly')}</p>}
        <div className="mt-4 space-y-4">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="h-4 w-4" checked={enabled} disabled={!owner} onChange={(e) => setEnabled(e.target.checked)} data-testid="fee-enabled" />
            {t('fee.admin.settings.enabled')}
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('fee.admin.settings.defaultTenge')}>
              <Input value={def} inputMode="numeric" disabled={!owner || !enabled} onChange={(e) => setDef(digits(e.target.value))} data-testid="fee-default" />
            </Field>
            <Field label={t('fee.admin.settings.refusalToBuyer')}>
              <Input value={share} inputMode="decimal" disabled={!owner} onChange={(e) => setShare(e.target.value.replace(/[^\d.,]/g, ''))} data-testid="fee-share" />
            </Field>
          </div>
          <fieldset>
            <legend className="text-sm font-medium">{t('fee.admin.settings.byCategory')}</legend>
            <p className="text-xs text-slate-500">{t('fee.admin.settings.byCategoryHint')}</p>
            <div className="mt-2 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {ASSET_CATEGORIES.map((c) => (
                <Field key={c} label={t(`assets.category.${c}.one`)}>
                  <Input
                    value={byCat[c] ?? ''}
                    inputMode="numeric"
                    placeholder={def}
                    disabled={!owner || !enabled}
                    onChange={(e) => setByCat((x) => ({ ...x, [c]: digits(e.target.value) }))}
                    data-testid={`fee-cat-${c}`}
                  />
                </Field>
              ))}
            </div>
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={banks} disabled={!owner} onChange={(e) => setBanks(e.target.checked)} />
            {t('fee.admin.settings.exemptBanks')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={keepOnWithdrawal} disabled={!owner} onChange={(e) => setKeepOnWithdrawal(e.target.checked)} data-testid="fee-keep-on-withdrawal" />
            {t('pt.admin.settings.keepOnWithdrawal')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={forfeitOnRefusal} disabled={!owner} onChange={(e) => setForfeitOnRefusal(e.target.checked)} data-testid="fee-forfeit-on-refusal" />
            {t('pt.admin.settings.forfeitOnRefusal')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={selfAds} disabled={!owner} onChange={(e) => setSelfAds(e.target.checked)} data-testid="selfads-enabled" />
            {t('fee.admin.settings.selfAds')}
          </label>
        </div>
        {msg && (
          <div className="mt-3">
            <Alert tone={msg.tone}>{msg.text}</Alert>
          </div>
        )}
        {owner && (
          <Button className="mt-3" loading={busy} onClick={() => void save()} data-testid="fee-settings-save">
            {t('common.save')}
          </Button>
        )}
      </div>
    </Card>
  );
}
