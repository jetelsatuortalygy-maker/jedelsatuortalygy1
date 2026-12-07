import type { Lang } from '@jso/shared';
import type { MessageTree, T } from './types';
import { messages } from './messages';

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

/**
 * Server-side translation (notifications, SMS, PDF). Supports `{{var}}` interpolation and, like i18next on the
 * client, nested keys `$t(some.key)` resolved after interpolation; falls back to ru.
 */
export function translate(lang: Lang, key: string, vars: Record<string, string | number> = {}): string {
  const template = lookup(resources[lang], key) ?? lookup(resources[DEFAULT_LANG], key) ?? key;
  const text = template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars[name] ?? `{{${name}}}`));
  return text.replace(/\$t\(([\w.-]+)\)/g, (_, nested: string) => lookup(resources[lang], nested) ?? lookup(resources[DEFAULT_LANG], nested) ?? nested);
}
