export type { T, MessageTree } from './types';
export { resources, DEFAULT_LANG, hasKey, translate, type Dictionary } from './translate';
export { assetChecklistDefaults, assetFieldLabel, assetValueText, assetSummary } from './asset-format';

/** Flattens a nested dictionary into `a.b.c` keys. */
export function flattenKeys(obj: unknown, prefix = ''): string[] {
  if (obj === null || typeof obj !== 'object') return [prefix];
  return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) =>
    flattenKeys(v, prefix ? `${prefix}.${k}` : k),
  );
}
