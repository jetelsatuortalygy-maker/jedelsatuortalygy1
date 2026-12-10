import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, CategoryTabs, Field, Input, PageTitle, useErrorText } from '@jso/ui';
import { type AssetCategory, type ChecklistItem } from '@jso/shared';
import { api } from '../../lib/api';
import { useIsOwner } from '../../lib/auth';
import { ListingFeeSettings } from './ListingFeeSettings';
import { AuctionSettingsCard } from './AuctionSettingsCard';
import { PricingSettingsCard } from './PricingSettingsCard';
import { ManualPaymentsSettingsCard, useManualMode } from '../money/ManualMoney';

interface Settings {
  moderation: { value: { slaHours: number; checklists: Record<AssetCategory, ChecklistItem[]> }; version: number };
}

const LANG_FIELDS = [
  ['ru', 'RU'],
  ['kk', 'KK'],
  ['en', 'EN'],
  ['zh', '中文'],
] as const;

/**
 * Settings → moderation checklists by asset kind (docs/08 §1.4). Everyone in the admin sees them; only the owner
 * edits. A lot is published only when every item of its kind's checklist is ticked.
 */
export function ChecklistsPage() {
  const { t } = useTranslation();
  const errText = useErrorText();
  const owner = useIsOwner();
  const manual = useManualMode();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => api.get<Settings>('/admin/settings') });
  const [category, setCategory] = useState<AssetCategory>('APARTMENT');
  const [items, setItems] = useState<ChecklistItem[]>([]);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const stored = q.data?.moderation.value.checklists[category];
  useEffect(() => {
    if (stored) setItems(stored.map((i) => ({ ...i })));
    setMsg(null);
  }, [stored]);
  const counts = q.data
    ? (Object.fromEntries(Object.entries(q.data.moderation.value.checklists).map(([c, l]) => [c, l.length])) as Partial<Record<AssetCategory, number>>)
    : undefined;
  const patch = (i: number, k: keyof ChecklistItem, v: string) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  async function save() {
    setMsg(null);
    setBusy(true);
    try {
      await api.put(`/admin/settings/moderation/checklists/${category}`, { items });
      await qc.invalidateQueries({ queryKey: ['admin', 'settings'] });
      setMsg({ tone: 'green', text: t('admin.common.saved') });
    } catch (e) {
      setMsg({ tone: 'red', text: errText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <PageTitle>{t('admin.menu.settings')}</PageTitle>
      <PricingSettingsCard />
      <ListingFeeSettings />
      <AuctionSettingsCard />
      {manual && <ManualPaymentsSettingsCard />}
      <Card>
        <h2 className="text-h4 text-ink">{t('assets.settings.checklistsTitle')}</h2>
        <p className="mt-1 text-sm text-slate-600">{t('assets.settings.checklistsHint')}</p>
        {q.data && <p className="mt-1 text-xs text-slate-500">{t('assets.settings.version', { v: q.data.moderation.version })}</p>}
        <div className="mt-4">
          <CategoryTabs value={category} counts={counts} withAll={false} onChange={(c) => c && setCategory(c)} />
        </div>
      </Card>
      {!owner && <Alert tone="gray">{t('assets.settings.ownerOnly')}</Alert>}
      <Card>
        <ol className="space-y-3" data-testid="checklist-items">
          {items.map((item, i) => (
            <li key={i} className="rounded-lg border border-line p-3">
              <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
                <div className="w-full max-w-xs">
                  <Field label={`${i + 1}. ${t('assets.settings.itemId')}`} hint={i === 0 ? t('assets.settings.itemIdHint') : undefined}>
                    <Input value={item.id} disabled={!owner} onChange={(e) => patch(i, 'id', e.target.value.trim())} className="font-mono" />
                  </Field>
                </div>
                {owner && (
                  <Button size="sm" variant="secondary" onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))} disabled={items.length <= 1}>
                    {t('assets.settings.removeItem')}
                  </Button>
                )}
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                {LANG_FIELDS.map(([k, label]) => (
                  <Field key={k} label={label}>
                    <Input value={item[k]} disabled={!owner} onChange={(e) => patch(i, k, e.target.value)} data-testid={`item-${i}-${k}`} />
                  </Field>
                ))}
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-xs text-slate-500">{t('assets.settings.items', { n: items.length })}</p>
        {msg && (
          <div className="mt-2">
            <Alert tone={msg.tone}>{msg.text}</Alert>
          </div>
        )}
        {owner && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={items.length >= 30}
              onClick={() => setItems((xs) => [...xs, { id: `item_${xs.length + 1}`, ru: '', kk: '', en: '', zh: '' }])}
            >
              + {t('assets.settings.addItem')}
            </Button>
            <Button loading={busy} onClick={() => void save()} data-testid="save-checklists">
              {t('common.save')}
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
