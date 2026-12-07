import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ASSET_CATEGORIES, ASSET_FIELDS, assetFieldApplies, type AssetCategory, type AssetField, type Lang } from '@jso/shared';
import { assetSummary, assetValueText } from '@jso/i18n';
import { ApiError } from './api';
import { Field, Input, Select } from './components';
import { cx } from './cx';
import { Icon, type IconName } from './icons';

/** Icon of each asset kind (catalog tabs, tiles without a photo, the seller's choice). */
export const ASSET_ICON: Record<AssetCategory, IconName> = {
  APARTMENT: 'home',
  COMMERCIAL: 'building',
  LAND: 'land',
  VEHICLE: 'car',
  LLP_SHARE: 'pie',
  BUSINESS: 'briefcase',
  SECURITIES: 'certificate',
  DEBT: 'receipt',
};

const lang = (l: string): Lang => (l === 'zh-Hans' || l === 'kk' || l === 'en' ? l : 'ru');

/** A calm block with the kind's icon, used where a lot has no photo (shares, securities, debts). */
export function AssetPlaceholder({ category, className, caption }: { category: AssetCategory; className?: string; caption?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className={cx('flex h-full w-full flex-col items-center justify-center gap-2 bg-seal-tint text-seal', className)} data-testid="asset-placeholder">
      <Icon name={ASSET_ICON[category]} size={56} strokeWidth={1.5} />
      <span className="px-4 text-center text-sm font-medium">{caption ?? t(`assets.category.${category}.one`)}</span>
    </div>
  );
}

/** Short facts of a card in the current language: «54,5 м² · 2-комн. · 5/9 этаж». */
export function useAssetSummary(): (category: AssetCategory, attrs: Record<string, unknown>) => string {
  const { i18n } = useTranslation();
  return (category, attrs) => assetSummary(lang(i18n.language), category, attrs).join(' · ');
}

// ───────────────────────── seller's form ─────────────────────────

/** Form state of the attributes: strings for inputs, booleans for checkboxes. */
export type AttrValues = Record<string, string | boolean>;

/** Stored attributes → form values. */
export function attrsToValues(category: AssetCategory, attrs: Record<string, unknown> = {}): AttrValues {
  const out: AttrValues = {};
  for (const f of ASSET_FIELDS[category]) {
    const v = attrs[f.key];
    if (f.type === 'bool') out[f.key] = v === true;
    else out[f.key] = v === undefined || v === null ? '' : String(v);
  }
  return out;
}

/**
 * Form values → `attrs` for the API. Integers are sent as numbers; everything else as entered (the server
 * normalizes and checks). On create empty values — and fields that do not apply (a БИН for a sole proprietor) — are
 * left out; on edit they are sent as `null` (= remove).
 */
export function valuesToAttrs(category: AssetCategory, values: AttrValues, mode: 'create' | 'update'): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of ASSET_FIELDS[category]) {
    const v = assetFieldApplies(f, values) === false ? '' : values[f.key];
    if (f.type === 'bool') {
      out[f.key] = v === true;
      continue;
    }
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s) {
      if (mode === 'update') out[f.key] = null;
      continue;
    }
    if ((f.type === 'int' || f.type === 'year') && /^-?\d+$/.test(s)) out[f.key] = Number(s);
    else if (f.type === 'money') out[f.key] = s.replace(/\s/g, '');
    else out[f.key] = s;
  }
  return out;
}

/** Field errors of a failed save: `{ 'attrs.vin': 'INVALID_VIN', city: '…' }` from the API issues. */
export function issuesByPath(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_FAILED') return {};
  const issues = (err.details as { issues?: Array<{ path?: string | Array<string | number>; message?: string }> } | undefined)?.issues ?? [];
  const out: Record<string, string> = {};
  for (const i of issues) {
    const path = Array.isArray(i.path) ? i.path.join('.') : (i.path ?? '');
    if (path && i.message && !out[path]) out[path] = i.message;
  }
  return out;
}

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');

export function useAssetFieldLabel(): (f: AssetField, withUnit?: boolean) => string {
  const { t } = useTranslation();
  return (f, withUnit = true) => {
    const label = t(`assets.field.${f.key}`);
    const unit = f.type === 'money' ? 'tenge' : f.unit;
    return withUnit && unit ? `${label}, ${t(`assets.unit.${unit}`)}` : label;
  };
}

/**
 * All attribute inputs of a kind, built from `ASSET_FIELDS` (docs/08 §1.2): text/number inputs, selects with
 * translated values, checkboxes, money with digit groups. Private fields carry a lock and a note.
 */
export function AssetFieldsForm({
  category,
  values,
  onChange,
  errors = {},
  disabled,
}: {
  category: AssetCategory;
  values: AttrValues;
  onChange: (key: string, value: string | boolean) => void;
  errors?: Record<string, string>;
  disabled?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const labelOf = useAssetFieldLabel();
  // A field that does not apply to the chosen values (a БИН for a sole proprietor) is hidden; a note may take its place.
  const applies = (f: AssetField) => assetFieldApplies(f, values) !== false;
  const bools = ASSET_FIELDS[category].filter((f) => f.type === 'bool' && applies(f));
  const errorOf = (f: AssetField) => {
    const code = errors[`attrs.${f.key}`];
    return code ? (i18n.exists(`errors.${code}`) ? t(`errors.${code}`) : t('errors.VALIDATION_FAILED')) : undefined;
  };
  const hintOf = (f: AssetField) => {
    const parts: string[] = [];
    if (i18n.exists(`assets.hint.${f.key}`)) parts.push(t(`assets.hint.${f.key}`));
    else if (f.private) parts.push(t('assets.hint.private'));
    return parts.length ? parts.join(' ') : undefined;
  };
  return (
    <div className="space-y-3" data-testid="asset-fields">
      <div className="grid gap-3 sm:grid-cols-2">
        {ASSET_FIELDS[category]
          .filter((f) => f.type !== 'bool')
          .map((f) => {
            if (!applies(f))
              return i18n.exists(`assets.inapplicable.${f.key}.hint`) ? (
                <p
                  key={f.key}
                  className="flex items-start gap-2 self-end rounded-sm bg-seal-tint px-3 py-2 text-sm text-ink-2"
                  data-testid={`attr-${f.key}-na`}
                >
                  <Icon name="info" size={16} className="mt-0.5 shrink-0 text-seal" />
                  {t(`assets.inapplicable.${f.key}.hint`)}
                </p>
              ) : null;
            const v = typeof values[f.key] === 'string' ? (values[f.key] as string) : '';
            const err = errorOf(f);
            const label = (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                {labelOf(f)}
                {!f.required && <span className="text-ink-3">· {t('assets.ui.optional')}</span>}
                {f.private && (
                  <span title={t('assets.ui.privateLock')} className="inline-flex text-ink-3">
                    <Icon name="lock" size={14} />
                    <span className="sr-only">{t('assets.ui.privateLock')}</span>
                  </span>
                )}
              </span>
            );
            const common = { disabled, 'aria-invalid': err ? true : undefined, 'data-testid': `attr-${f.key}` } as const;
            const wide = f.type === 'text' && (f.maxLength ?? 0) > 60;
            return (
              <div key={f.key} className={wide ? 'sm:col-span-2' : undefined}>
                <Field label={label} hint={hintOf(f)} error={err}>
                  {f.type === 'enum' ? (
                    <Select value={v} onChange={(e) => onChange(f.key, e.target.value)} {...common}>
                      <option value="">{t('assets.ui.choose')}</option>
                      {(f.options ?? []).map((o) => (
                        <option key={o} value={o}>
                          {t(`assets.enum.${f.key}.${o}`)}
                        </option>
                      ))}
                    </Select>
                  ) : f.type === 'money' ? (
                    <Input
                      inputMode="numeric"
                      value={group(v)}
                      onChange={(e) => {
                        const neg = (f.min ?? 0) < 0 && e.target.value.trim().startsWith('-');
                        onChange(f.key, (neg ? '-' : '') + e.target.value.replace(/\D/g, ''));
                      }}
                      {...common}
                    />
                  ) : f.type === 'date' ? (
                    <Input type="date" value={v} onChange={(e) => onChange(f.key, e.target.value)} {...common} />
                  ) : (
                    <Input
                      inputMode={f.type === 'int' || f.type === 'year' ? 'numeric' : f.type === 'decimal' ? 'decimal' : undefined}
                      maxLength={f.maxLength}
                      value={v}
                      onChange={(e) => onChange(f.key, e.target.value)}
                      {...common}
                    />
                  )}
                </Field>
              </div>
            );
          })}
      </div>
      {bools.length > 0 && (
        <div className="space-y-2">
          {bools.map((f) => (
            <label key={f.key} className="flex items-start gap-2 text-sm text-ink">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                checked={values[f.key] === true}
                disabled={disabled}
                onChange={(e) => onChange(f.key, e.target.checked)}
                data-testid={`attr-${f.key}`}
              />
              {labelOf(f)}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────────────────── read-only facts ─────────────────────────

/**
 * Characteristics of a card with labels and units. Public pages pass the public attributes only; the admin card
 * passes all of them with `markPrivate`, so closed fields show a lock.
 */
export function AssetFacts({
  category,
  attrs,
  markPrivate,
  extra = [],
}: {
  category: AssetCategory;
  attrs: Record<string, unknown>;
  markPrivate?: boolean;
  extra?: Array<[ReactNode, ReactNode]>;
}) {
  const { t, i18n } = useTranslation();
  const labelOf = useAssetFieldLabel();
  const rows = ASSET_FIELDS[category].filter(
    (f) =>
      (attrs[f.key] !== undefined && attrs[f.key] !== null && attrs[f.key] !== '') ||
      // the admin card says why a closed field is empty: «ИП продавца» instead of a БИН
      (markPrivate && assetFieldApplies(f, attrs) === false && i18n.exists(`assets.inapplicable.${f.key}.value`)),
  );
  return (
    <dl className="grid gap-x-8 sm:grid-cols-2" data-testid="asset-facts">
      {extra.map(([k, v], i) => (
        <div key={`x${i}`} className="flex justify-between gap-3 py-2.5 text-sm shadow-[inset_0_-1px_0_rgba(18,26,43,.07)]">
          <dt className="text-ink-2">{k}</dt>
          <dd className="text-right font-medium text-ink">{v}</dd>
        </div>
      ))}
      {rows.map((f) => (
        <div key={f.key} className="flex justify-between gap-3 py-2.5 text-sm shadow-[inset_0_-1px_0_rgba(18,26,43,.07)]" data-testid={`fact-${f.key}`}>
          <dt className="inline-flex items-center gap-1.5 text-ink-2">
            {/* units are part of the value text («45 000 км», «15 900 000 ₸») */}
            {labelOf(f, false)}
            {markPrivate && f.private && (
              <span title={t('assets.ui.privateLock')} className="inline-flex text-warn">
                <Icon name="lock" size={14} />
                <span className="sr-only">{t('assets.ui.privateLock')}</span>
              </span>
            )}
          </dt>
          <dd className="min-w-0 break-words text-right font-medium text-ink">
            {assetFieldApplies(f, attrs) === false ? t(`assets.inapplicable.${f.key}.value`) : assetValueText(lang(i18n.language), f, attrs[f.key])}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// ───────────────────────── catalog tabs ─────────────────────────

/** Category tabs with counters; scroll sideways on a phone. `null` = all kinds. */
export function CategoryTabs({
  value,
  counts,
  onChange,
  withAll = true,
}: {
  value: AssetCategory | null;
  counts?: Partial<Record<AssetCategory, number>>;
  onChange: (c: AssetCategory | null) => void;
  /** Show the «Все» tab first (catalog); settings pages work with one kind at a time. */
  withAll?: boolean;
}) {
  const { t } = useTranslation();
  const total = counts ? Object.values(counts).reduce((a, b) => a + (b ?? 0), 0) : undefined;
  const tab = (key: string, active: boolean, label: string, n: number | undefined, icon: IconName | null, onClick: () => void) => (
    <button
      key={key}
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      data-testid={`tab-${key}`}
      className={cx(
        'inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors',
        active ? 'bg-seal text-white' : 'bg-white text-ink shadow-btn-sec hover:bg-row-hover',
      )}
    >
      {icon && <Icon name={icon} size={16} />}
      {label}
      {n !== undefined && <span className={cx('tnum text-xs', active ? 'text-white/80' : 'text-ink-3')}>{n}</span>}
    </button>
  );
  return (
    <div role="tablist" aria-label={t('assets.ui.tabsLabel')} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:px-0" data-testid="category-tabs">
      {withAll && tab('ALL', value === null, t('assets.ui.allTab'), total, null, () => onChange(null))}
      {ASSET_CATEGORIES.map((c) => tab(c, value === c, t(`assets.category.${c}.tab`), counts?.[c], ASSET_ICON[c], () => onChange(c)))}
    </div>
  );
}

// ───────────────────────── admin helpers ─────────────────────────

/** «Вид актива» filter for admin lists: all kinds or one. */
export function CategorySelect({
  value,
  onChange,
  className,
}: {
  value: AssetCategory | '';
  onChange: (c: AssetCategory | '') => void;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <Select
      className={className}
      value={value}
      aria-label={t('assets.ui.kind')}
      onChange={(e) => onChange(e.target.value as AssetCategory | '')}
      data-testid="f-category"
    >
      <option value="">{t('assets.ui.anyKind')}</option>
      {ASSET_CATEGORIES.map((c) => (
        <option key={c} value={c}>
          {t(`assets.category.${c}.one`)}
        </option>
      ))}
    </Select>
  );
}

/** The kind of a lot as an icon + name (tables, lists). */
export function AssetKind({ category, className }: { category: AssetCategory; className?: string }) {
  const { t } = useTranslation();
  return (
    <span className={cx('inline-flex items-center gap-1.5', className)} data-testid="asset-kind">
      <Icon name={ASSET_ICON[category]} size={14} className="shrink-0 text-seal" />
      {t(`assets.category.${category}.one`)}
    </span>
  );
}
