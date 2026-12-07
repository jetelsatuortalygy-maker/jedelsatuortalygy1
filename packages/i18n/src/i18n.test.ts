import { describe, expect, it } from 'vitest';
import { ASSET_CATEGORIES, ASSET_DOCS, ASSET_FIELDS, ERROR_CODES, LANGS, SALE_BASES, SALE_BASIS_DOCS, assetField } from '@jso/shared';
import { assetChecklistDefaults, assetFieldLabel, assetSummary, assetValueText, flattenKeys, hasKey, resources, translate } from './index';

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

describe('asset categories (stage 9)', () => {
  it('every category, field, enum value and document type has a label', () => {
    for (const c of ASSET_CATEGORIES) {
      for (const k of ['one', 'many', 'tab', 'hint']) expect(hasKey(`assets.category.${c}.${k}`), `${c}.${k}`).toBe(true);
      for (const f of ASSET_FIELDS[c]) {
        expect(hasKey(`assets.field.${f.key}`), f.key).toBe(true);
        if (f.unit) expect(hasKey(`assets.unit.${f.unit}`), f.unit).toBe(true);
        for (const o of f.options ?? []) expect(hasKey(`assets.enum.${f.key}.${o}`), `${f.key}.${o}`).toBe(true);
        // a conditional field explains itself when it does not apply (form note, admin card value)
        if (f.when) for (const k of ['hint', 'value']) expect(hasKey(`assets.inapplicable.${f.key}.${k}`), `${f.key}.${k}`).toBe(true);
      }
      for (const d of ASSET_DOCS[c]) expect(hasKey(`assets.doc.${d.type}`), d.type).toBe(true);
      expect(flattenKeys(resources.ru).some((k) => k.startsWith(`assets.checklist.${c}.`)), c).toBe(true);
    }
  });

  it('every sale basis and its documents have labels (stage 12)', () => {
    for (const b of SALE_BASES) {
      for (const k of ['title', 'hint']) expect(hasKey(`bank.basis.${b}.${k}`), `${b}.${k}`).toBe(true);
      for (const d of SALE_BASIS_DOCS[b]) expect(hasKey(`assets.doc.${d.type}`), d.type).toBe(true);
    }
    for (const t of ['BANK_ACCREDITED', 'BANK_REVOKED']) for (const k of ['title', 'body']) expect(hasKey(`notifications.${t}.${k}`), t).toBe(true);
  });

  it('builds default checklists in four languages, APARTMENT keeps the MVP ids', () => {
    expect(assetChecklistDefaults('APARTMENT').map((i) => i.id)).toEqual(['title_doc', 'no_encumbrance', 'bank_pledge', 'spouse_consent', 'minors', 'all_owners', 'representative']);
    for (const c of ASSET_CATEGORIES) {
      const items = assetChecklistDefaults(c);
      expect(items.length, c).toBeGreaterThan(2);
      for (const i of items) for (const l of ['ru', 'kk', 'en', 'zh'] as const) expect(i[l].length, `${c}.${i.id}.${l}`).toBeGreaterThan(1);
    }
  });

  it('resolves $t() nesting after interpolation', () => {
    expect(translate('ru', 'notifications.AUCTION_SCHEDULED.body', { category: 'VEHICLE', city: 'Алматы', when: '10.12 12:00', until: '10.12 00:00' })).toBe(
      'Автомобиль, Алматы. Старт торгов: 10.12 12:00, заявки принимаются до 10.12 00:00 (время Алматы).',
    );
    expect(translate('kk', 'notifications.AUCTION_SCHEDULED_DUTCH.body', { category: 'APARTMENT', city: 'Алматы', when: 'a', until: 'b' })).toContain('b дейін');
    expect(translate('en', 'notifications.AUCTION_SCHEDULED.body', { category: 'LAND', city: 'Almaty', when: 'x' })).toContain('Land plot');
  });

  it('formats values with units and builds catalog facts', () => {
    const mileage = assetField('VEHICLE', 'mileageKm');
    expect(mileage).toBeDefined();
    if (!mileage) return;
    expect(assetValueText('ru', mileage, 45000).replace(/\s/g, ' ')).toBe('45 000 км');
    expect(assetFieldLabel('en', mileage, true)).toBe('Mileage, km');
    const fuel = assetField('VEHICLE', 'fuel');
    if (fuel) expect(assetValueText('kk', fuel, 'PETROL')).toBe(translate('kk', 'assets.enum.fuel.PETROL'));
    const facts = assetSummary('ru', 'APARTMENT', { cadastralNumber: '20:316:012:345', areaM2: '54.50', rooms: 2, floor: 5, floorsTotal: 9 });
    expect(facts.join(' · ').replace(/\s/g, ' ')).toBe('54,5 м² · 2-комн. · 5/9 этаж');
    expect(facts.join(' ')).not.toContain('20:316');
  });
});
