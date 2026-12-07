import { ASSET_FIELDS, formatTenge, type AssetCategory, type AssetField, type ChecklistItem, type Lang } from '@jso/shared';
import { hasKey, resources, translate, type Dictionary } from './translate';

/** No-break space between a number and its unit. */
const NBSP = '\u00a0';

const NUMBER_LOCALE: Record<Lang, string> = { ru: 'ru-RU', kk: 'ru-RU', en: 'en-GB', 'zh-Hans': 'zh-CN' };

/** Label of a card field in a language, e.g. «Пробег». With `withUnit`: «Пробег, км». */
export function assetFieldLabel(lang: Lang, field: Pick<AssetField, 'key' | 'unit' | 'type'>, withUnit = false): string {
  const label = translate(lang, `assets.field.${field.key}`);
  if (!withUnit) return label;
  const unit = field.type === 'money' ? 'tenge' : field.unit;
  return unit ? `${label}, ${translate(lang, `assets.unit.${unit}`)}` : label;
}

function number(lang: Lang, value: number, fraction = 0): string {
  return new Intl.NumberFormat(NUMBER_LOCALE[lang], { maximumFractionDigits: fraction, useGrouping: true }).format(value);
}

/** A stored attribute value as text with its unit: «45 000 км», «54,5 м²», «Автомат», «Да», «15 900 000 ₸». */
export function assetValueText(lang: Lang, field: AssetField, value: unknown): string {
  if (value === undefined || value === null || value === '') return '—';
  const unit = field.unit ? translate(lang, `assets.unit.${field.unit}`) : '';
  const withUnit = (v: string) => (!unit ? v : field.unit === 'percent' ? `${v}${unit}` : `${v}${NBSP}${unit}`);
  switch (field.type) {
    case 'bool':
      return translate(lang, value ? 'assets.value.yes' : 'assets.value.no');
    case 'enum': {
      const key = `assets.enum.${field.key}.${String(value)}`;
      return hasKey(key) ? translate(lang, key) : String(value);
    }
    case 'money':
      return typeof value === 'string' && /^-?\d+$/.test(value) ? formatTenge(BigInt(value)) : String(value);
    case 'int':
      return typeof value === 'number' ? withUnit(number(lang, value)) : String(value);
    case 'decimal':
      return withUnit(number(lang, Number(value), field.scale ?? 2));
    case 'year':
      return String(value);
    case 'date': {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
      return m ? `${m[3]}.${m[2]}.${m[1]}` : String(value);
    }
    default:
      return String(value);
  }
}

/**
 * Short facts of a card for the catalog tile and the auction protocol: the `summary` fields of the category that are
 * present, each as one short phrase («2-комн.», «54,5 м²», «5/9 этаж»).
 */
export function assetSummary(lang: Lang, category: AssetCategory, attrs: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const f of ASSET_FIELDS[category]) {
    if (!f.summary) continue;
    const v = attrs[f.key];
    if (v === undefined || v === null || v === '') continue;
    if (f.type === 'bool') {
      if (v === true) out.push(translate(lang, `assets.field.${f.key}`));
      continue;
    }
    const text = assetValueText(lang, f, v);
    if (f.key === 'floor' && typeof attrs.floorsTotal === 'number') {
      out.push(translate(lang, 'assets.summary.floorOf', { v: text, total: attrs.floorsTotal }));
      continue;
    }
    const tpl = `assets.summary.${f.key}`;
    out.push(hasKey(tpl) ? translate(lang, tpl, { v: text }) : text);
  }
  return out;
}

/** Default moderation checklist of a category in all four languages (docs/08 §1.4), from `assets.checklist.<category>`. */
export function assetChecklistDefaults(category: AssetCategory): ChecklistItem[] {
  const tree = (resources.ru.assets as Dictionary | undefined)?.checklist as Dictionary | undefined;
  const ids = Object.keys((tree?.[category] as Dictionary | undefined) ?? {});
  return ids.map((id) => {
    const key = `assets.checklist.${category}.${id}`;
    return { id, ru: translate('ru', key), kk: translate('kk', key), en: translate('en', key), zh: translate('zh-Hans', key) };
  });
}
