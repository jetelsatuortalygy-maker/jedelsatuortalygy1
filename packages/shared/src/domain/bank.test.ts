import { describe, expect, it } from 'vitest';
import { ASSET_CATEGORIES, ASSET_DOCS, requiredDocTypes } from './assets';
import {
  BANK_LOT_OPEN,
  PLEDGE_OPTIONAL_DOCS,
  SALE_BASES,
  SALE_BASIS_CHECKLIST,
  SALE_BASIS_DOCS,
  checklistComplete,
  isBankSaleBasis,
  isSaleBasis,
  lotChecklist,
  lotDocAllowed,
  lotDocs,
  requiredDocTypesOf,
  requiredDocs,
  saleBasisAllowed,
} from './bank';
import { checklistItemSchema, createLotSchema, catalogQuerySchema, moderationQueueQuerySchema } from '../schemas/lots';
import { adminOrganizationsQuerySchema, bankAccreditSchema } from '../schemas/bank';
import { ERROR_CODES } from '../errors';

describe('stage 12: sale basis', () => {
  it('three bases; only OWNER is open to everybody, the bank bases need an organization of kind BANK', () => {
    expect(SALE_BASES).toEqual(['OWNER', 'PLEDGE', 'BANK_OWNED']);
    expect(isSaleBasis('PLEDGE')).toBe(true);
    expect(isSaleBasis('pledge')).toBe(false);
    expect(isSaleBasis(undefined)).toBe(false);
    expect(isBankSaleBasis('OWNER')).toBe(false);
    expect(isBankSaleBasis('PLEDGE')).toBe(true);
    expect(isBankSaleBasis('BANK_OWNED')).toBe(true);
    for (const b of SALE_BASES) {
      expect(saleBasisAllowed(b, 'BANK')).toBe(true);
      expect(saleBasisAllowed(b, 'COMPANY')).toBe(b === 'OWNER');
      expect(saleBasisAllowed(b, null)).toBe(b === 'OWNER');
    }
  });

  it('documents of docs/08 §4: PLEDGE adds three required and the valuation report, BANK_OWNED adds the balance certificate', () => {
    expect(SALE_BASIS_DOCS.OWNER).toEqual([]);
    expect(SALE_BASIS_DOCS.PLEDGE).toEqual([
      { type: 'pledge_agreement', required: true },
      { type: 'enforcement_basis', required: true },
      { type: 'default_notice', required: true },
      { type: 'valuation_report', required: false },
    ]);
    expect(SALE_BASIS_DOCS.BANK_OWNED).toEqual([{ type: 'balance_cert', required: true }]);
  });

  it('requiredDocs = the category’s ★ + the basis’s ★; the title document of pledged property stays required', () => {
    expect(requiredDocTypesOf('APARTMENT', 'PLEDGE')).toEqual(['title_doc', 'encumbrance_cert', 'pledge_agreement', 'enforcement_basis', 'default_notice']);
    // A pledged car cannot have a «no pledge» certificate: the pledge agreement replaces it (S150); it can still be added.
    expect(requiredDocTypesOf('VEHICLE', 'PLEDGE')).toEqual(['vehicle_registration', 'pledge_agreement', 'enforcement_basis', 'default_notice']);
    expect(lotDocs('VEHICLE', 'PLEDGE').find((d) => d.type === 'no_pledge_cert')).toEqual({ type: 'no_pledge_cert', required: false });
    expect(requiredDocTypesOf('VEHICLE', 'BANK_OWNED')).toEqual(['vehicle_registration', 'no_pledge_cert', 'balance_cert']);
    expect(requiredDocTypesOf('COMMERCIAL', 'BANK_OWNED')).toEqual(['title_doc', 'encumbrance_cert', 'balance_cert']);
    expect(requiredDocs('LAND', 'PLEDGE').every((d) => d.required)).toBe(true);
    for (const c of ASSET_CATEGORIES) {
      // OWNER changes nothing: the stage 9 list, in its order.
      expect(requiredDocTypesOf(c, 'OWNER')).toEqual(requiredDocTypes(c));
      expect(requiredDocTypesOf(c)).toEqual(requiredDocTypes(c));
      expect(lotDocs(c, 'OWNER')).toEqual([...ASSET_DOCS[c]]);
      for (const b of SALE_BASES) {
        const all = lotDocs(c, b);
        // Every category document stays, the basis documents are added, «Другое» is last, no duplicates.
        const relaxed = (t: string) => b === 'PLEDGE' && PLEDGE_OPTIONAL_DOCS.includes(t);
        for (const d of ASSET_DOCS[c]) expect(all).toContainEqual(relaxed(d.type) ? { ...d, required: false } : d);
        for (const d of SALE_BASIS_DOCS[b]) expect(all).toContainEqual(d);
        expect(all.at(-1)?.type).toBe('other');
        expect(new Set(all.map((d) => d.type)).size).toBe(all.length);
        for (const t of requiredDocTypes(c)) if (!relaxed(t)) expect(requiredDocTypesOf(c, b)).toContain(t);
      }
    }
  });

  it('a basis document type is allowed only on that basis', () => {
    expect(lotDocAllowed('APARTMENT', 'PLEDGE', 'pledge_agreement')).toBe(true);
    expect(lotDocAllowed('APARTMENT', 'OWNER', 'pledge_agreement')).toBe(false);
    expect(lotDocAllowed('APARTMENT', 'BANK_OWNED', 'pledge_agreement')).toBe(false);
    expect(lotDocAllowed('APARTMENT', 'BANK_OWNED', 'balance_cert')).toBe(true);
    expect(lotDocAllowed('VEHICLE', 'PLEDGE', 'title_doc')).toBe(false);
    expect(lotDocAllowed('DEBT', 'PLEDGE', 'other')).toBe(true);
  });

  it('checklist: extra items by basis in four languages, ids never collide with the category’s', () => {
    expect(SALE_BASIS_CHECKLIST.OWNER).toEqual([]);
    expect(SALE_BASIS_CHECKLIST.PLEDGE.map((i) => i.id)).toEqual(['basis_bank_right', 'basis_pledgor_notified']);
    expect(SALE_BASIS_CHECKLIST.PLEDGE[1]!.ru).toBe('Залогодатель уведомлён, сроки соблюдены');
    expect(SALE_BASIS_CHECKLIST.BANK_OWNED.map((i) => i.id)).toEqual(['basis_bank_balance']);
    for (const b of SALE_BASES) for (const item of SALE_BASIS_CHECKLIST[b]) {
      expect(checklistItemSchema.parse(item)).toEqual(item);
      expect(item.id.startsWith('basis_')).toBe(true);
    }
    const category = [{ id: 'title_doc', ru: 'Документ', kk: 'Құжат', en: 'Title', zh: '文件' }];
    const all = lotChecklist(category, 'PLEDGE');
    expect(all.map((i) => i.id)).toEqual(['title_doc', 'basis_bank_right', 'basis_pledgor_notified']);
    expect(lotChecklist(category, 'OWNER')).toEqual(category);
    expect(checklistComplete(all, { title_doc: true, basis_bank_right: true })).toBe(false);
    expect(checklistComplete(all, { title_doc: true, basis_bank_right: true, basis_pledgor_notified: true })).toBe(true);
    expect(checklistComplete(all, { title_doc: true, basis_bank_right: true, basis_pledgor_notified: false })).toBe(false);
    expect(checklistComplete([], {})).toBe(true);
  });

  it('an open bank lot (a draft too) holds the bank status', () => {
    expect(BANK_LOT_OPEN).toEqual(['DRAFT', 'SUBMITTED', 'NEEDS_CHANGES', 'APPROVED', 'PUBLISHED']);
  });

  it('schemas: the basis defaults to OWNER on creation and stays absent on an edit; catalog and queue take bankOnly', () => {
    const card = {
      category: 'APARTMENT',
      city: 'Алматы',
      addressFull: 'Алматы, ул. Абая 1, кв. 2',
      addressPublic: 'ул. Абая',
      attrs: { cadastralNumber: '20:316:100:500', areaM2: '48,5', rooms: 2, floor: 3, floorsTotal: 9 },
      proposedBaseTenge: '28000000',
      title: 'Двухкомнатная квартира',
      description: 'Светлая квартира рядом с метро, документы готовы.',
    };
    expect(createLotSchema.parse(card).saleBasis).toBe('OWNER');
    expect(createLotSchema.parse({ ...card, saleBasis: 'PLEDGE' }).saleBasis).toBe('PLEDGE');
    expect(createLotSchema.safeParse({ ...card, saleBasis: 'STOLEN' }).success).toBe(false);
    expect(catalogQuerySchema.parse({}).bankOnly).toBe(false);
    expect(catalogQuerySchema.parse({ bankOnly: 'true' }).bankOnly).toBe(true);
    expect(catalogQuerySchema.parse({ bankOnly: '1' }).bankOnly).toBe(true);
    expect(catalogQuerySchema.parse({ bankOnly: 'false' }).bankOnly).toBe(false);
    expect(catalogQuerySchema.safeParse({ bankOnly: 'yes' }).success).toBe(false);
    expect(moderationQueueQuerySchema.parse({ bankOnly: 'true', category: 'VEHICLE' })).toEqual({ bankOnly: true, category: 'VEHICLE' });
    expect(adminOrganizationsQuerySchema.parse({ kind: 'BANK' })).toEqual({ kind: 'BANK', page: 1 });
    expect(bankAccreditSchema.parse({ licenseNo: ' 1.2.34/567 ', reason: 'Лицензия проверена' }).licenseNo).toBe('1.2.34/567');
    expect(bankAccreditSchema.safeParse({ licenseNo: '1<script>', reason: 'Лицензия проверена' }).success).toBe(false);
    expect(bankAccreditSchema.safeParse({ licenseNo: '1.2.34/567', reason: '' }).success).toBe(false);
  });

  it('error codes of the stage are known', () => {
    for (const c of ['SALE_BASIS_NOT_ALLOWED', 'BANK_HAS_ACTIVE_LOTS', 'ORG_ALREADY_BANK', 'ORG_NOT_BANK']) expect(ERROR_CODES).toContain(c);
  });
});
