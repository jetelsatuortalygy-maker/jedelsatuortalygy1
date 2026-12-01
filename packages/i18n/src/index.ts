import type { Lang } from '@jso/shared';
import type { MessageTree, T } from './types';
import { messages } from './messages';

export type { T, MessageTree } from './types';
export type Dictionary = { [key: string]: string | Dictionary };

const LANG_FIELD: Record<Lang, keyof T> = { ru: 'ru', kk: 'kk', en: 'en', 'zh-Hans': 'zh' };

function isLeaf(v: T | MessageTree): v is T {
  return typeof (v as T).ru === 'string' && typeof (v as T).en === 'string';
}

function build(tree: MessageTree, lang: Lang): Dictionary {
  const out: Dictionary = {};
  for (const [k, v] of Object.entries(tree)) out[k] = isLeaf(v) ? v[LANG_FIELD[lang]] : build(v, lang);
  return out;
}

export const resources: Record<Lang, Dictionary> = {
  ru: build(messages, 'ru'),
  kk: build(messages, 'kk'),
  en: build(messages, 'en'),
  'zh-Hans': build(messages, 'zh-Hans'),
};
export const DEFAULT_LANG: Lang = 'ru';

/** Flattens a nested dictionary into `a.b.c` keys. */
export function flattenKeys(obj: unknown, prefix = ''): string[] {
  if (obj === null || typeof obj !== 'object') return [prefix];
  return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) =>
    flattenKeys(v, prefix ? `${prefix}.${k}` : k),
  );
}

function lookup(dict: unknown, key: string): string | undefined {
  let cur: unknown = dict;
  for (const part of key.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return typeof cur === 'string' ? cur : undefined;
}

export function hasKey(key: string): boolean {
  return lookup(resources.ru, key) !== undefined;
}

/** Server-side translation (notifications, SMS). Supports `{{var}}` interpolation; falls back to ru. */
export function translate(lang: Lang, key: string, vars: Record<string, string | number> = {}): string {
  const template = lookup(resources[lang], key) ?? lookup(resources[DEFAULT_LANG], key) ?? key;
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars[name] ?? `{{${name}}}`));
}
