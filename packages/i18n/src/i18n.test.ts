import { describe, expect, it } from 'vitest';
import { ERROR_CODES, LANGS } from '@jso/shared';
import { flattenKeys, resources, translate } from './index';

describe('dictionaries', () => {
  const ruKeys = flattenKeys(resources.ru).sort();

  it.each(LANGS)('%s has exactly the same keys as ru', (lang) => {
    expect(flattenKeys(resources[lang]).sort()).toEqual(ruKeys);
  });

  it.each(LANGS)('%s has no empty strings', (lang) => {
    for (const key of flattenKeys(resources[lang])) {
      expect(translate(lang, key).trim().length, `${lang}:${key}`).toBeGreaterThan(0);
    }
  });

  it('every API error code is translated', () => {
    for (const code of ERROR_CODES) expect(ruKeys).toContain(`errors.${code}`);
  });

  it('interpolates variables and falls back to the key', () => {
    expect(translate('ru', 'common.demoBanner')).toContain('Демо');
    expect(translate('en', 'missing.key')).toBe('missing.key');
  });
});
