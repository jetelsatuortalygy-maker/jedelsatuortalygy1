import { describe, expect, it } from 'vitest';
import {
  ASSET_CATEGORIES,
  ASSET_DOCS,
  ASSET_FIELDS,
  ASSET_RULES,
  CATALOG_FILTER_PARAMS,
  assetAttrsSchema,
  assetFieldApplies,
  assetRegistryKey,
  attrFilters,
  catalogFilterParams,
  formalizationKind,
  missingDocTypes,
  publicAttrs,
  publicFieldKeys,
  requiredDocTypes,
  summaryFieldKeys,
  type AssetCategory,
} from './assets';
import { catalogQuerySchema, createLotSchema, updateLotSchema } from '../schemas/lots';

const BIN = '040140000018';
const BIN2 = '120340002457';
const IIN = '880808400000';
const HASH_A = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const HASH_B = 'ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100';

/** One valid card per category (as a seller's form would send it). */
const VALID: Record<AssetCategory, Record<string, unknown>> = {
  APARTMENT: { cadastralNumber: '20 : 316:012:345', areaM2: '54,5', rooms: '2', floor: 5, floorsTotal: 9 },
  COMMERCIAL: {
    cadastralNumber: '20:316:200:010',
    purpose: 'OFFICE',
    areaM2: 120,
    floor: 1,
    floorsTotal: '',
    landAreaSotka: null,
    hasTenants: true,
  },
  LAND: { cadastralNumber: '03:044:155:077', areaSotka: '10', purpose: 'IZHS', ownershipType: 'PRIVATE', hasUtilities: true },
  VEHICLE: {
    vin: ' jtnb11hk003456789 ',
    plateNumber: '123 abc 02',
    make: 'Toyota',
    model: 'Camry',
    year: 2021,
    mileageKm: '45000',
    fuel: 'PETROL',
    transmission: 'AUTO',
    engineVolumeL: '2.50',
    bodyType: 'SEDAN',
    color: 'Белый',
    customsCleared: true,
  },
  LLP_SHARE: {
    companyBin: BIN,
    companyName: 'ТОО «Степь Агро»',
    activity: 'Производство муки',
    sharePercent: '30',
    charterCapitalTenge: '1 000 000',
    foundedYear: '2015',
    employees: 42,
    revenueLastYearTenge: 350_000_000,
  },
  BUSINESS: {
    businessName: 'Кофейня «Утро»',
    legalForm: 'IE',
    industry: 'Общепит',
    foundedYear: 2019,
    profitLastYearTenge: '-1500000',
    premises: 'RENTED',
    includesRealEstate: false,
  },
  SECURITIES: {
    securityType: 'COMMON_SHARE',
    issuerName: 'АО «Казахтелеком»',
    issuerBin: BIN2,
    isin: 'kz1c00000876',
    quantity: '1500',
    custodian: 'Центральный депозитарий',
  },
  DEBT: {
    debtKind: 'LOAN',
    debtorKind: 'COMPANY',
    debtorName: 'ТОО «Должник»',
    debtorBin: BIN,
    contractNumber: ' № 15/2024 - к ',
    principalTenge: '40000000',
    totalClaimTenge: '45000000',
    overdueSince: '2025-03-01',
    hasCollateral: false,
    hasCourtDecision: true,
  },
};

const parse = (c: AssetCategory, v: Record<string, unknown>) => assetAttrsSchema(c).safeParse(v);
const codes = (c: AssetCategory, v: Record<string, unknown>) => {
  const r = parse(c, v);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}:${i.message}`);
};

describe('asset categories: declarations', () => {
  it.each(ASSET_CATEGORIES)('%s has ≥1 required document, ≤4 summary fields, unique keys and document types', (c) => {
    expect(requiredDocTypes(c).length).toBeGreaterThanOrEqual(1);
    expect(summaryFieldKeys(c).length).toBeLessThanOrEqual(4);
    expect(summaryFieldKeys(c).length).toBeGreaterThanOrEqual(2);
    const keys = ASSET_FIELDS[c].map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    const docs = ASSET_DOCS[c].map((d) => d.type);
    expect(new Set(docs).size).toBe(docs.length);
    expect(docs).toContain('other');
    for (const [i, f] of ASSET_FIELDS[c].entries()) {
      if (f.type === 'enum') expect(f.options?.length).toBeGreaterThan(1);
      // a private field is never a summary or a filter
      if (f.private) expect(f.summary || f.filterable).toBeFalsy();
      // a conditional field depends on an enum listed before it, by its real values
      if (f.when) {
        const dep = ASSET_FIELDS[c].findIndex((x) => x.key === f.when?.key);
        expect(dep, `${c}.${f.key}`).toBeGreaterThanOrEqual(0);
        expect(dep, `${c}.${f.key}`).toBeLessThan(i);
        for (const v of f.when.in) expect(ASSET_FIELDS[c][dep]?.options).toContain(v);
      }
    }
  });

  it('public field keys: place + open fields, never private ones', () => {
    expect(publicFieldKeys('APARTMENT')).toEqual(['city', 'addressPublic', 'areaM2', 'rooms', 'floor', 'floorsTotal']);
    expect(publicFieldKeys('VEHICLE')).not.toContain('vin');
    expect(publicFieldKeys('VEHICLE')).not.toContain('plateNumber');
    expect(publicFieldKeys('DEBT')).not.toEqual(expect.arrayContaining(['debtorName']));
    for (const c of ASSET_CATEGORIES)
      for (const f of ASSET_FIELDS[c].filter((x) => x.private)) expect(publicFieldKeys(c)).not.toContain(f.key);
  });

  it('rules: photos and full address for real estate; vehicle minimum is 300 000 ₸', () => {
    expect(ASSET_RULES.APARTMENT).toMatchObject({ photosRequired: true, addressFullRequired: true, minBaseTenge: 1_000_000n });
    expect(ASSET_RULES.VEHICLE).toMatchObject({ photosRequired: true, addressFullRequired: false, addressPublicRequired: true, minBaseTenge: 300_000n });
    expect(ASSET_RULES.DEBT).toMatchObject({ photosRequired: false, addressPublicRequired: false });
    expect(formalizationKind('LAND')).toBe('realEstate');
    expect(formalizationKind('VEHICLE')).toBe('other');
    expect(formalizationKind('LLP_SHARE')).toBe('other');
  });

  it('missing documents keep the order of the category list', () => {
    expect(missingDocTypes(requiredDocTypes('LLP_SHARE'), ['registration_cert', null, 'other'])).toEqual(['charter', 'participants_waiver']);
    expect(missingDocTypes(requiredDocTypes('APARTMENT'), ['title_doc', 'encumbrance_cert'])).toEqual([]);
  });
});

describe('asset attributes: valid cards and normalization', () => {
  it.each(ASSET_CATEGORIES)('%s: a valid card passes', (c) => {
    expect(codes(c, VALID[c])).toEqual([]);
  });

  it('normalizes values to their stored form', () => {
    const flat = parse('APARTMENT', VALID.APARTMENT);
    expect(flat.success && flat.data).toEqual({ cadastralNumber: '20:316:012:345', areaM2: '54.50', rooms: 2, floor: 5, floorsTotal: 9 });
    const car = parse('VEHICLE', VALID.VEHICLE);
    expect(car.success && car.data).toMatchObject({ vin: 'JTNB11HK003456789', plateNumber: '123ABC02', mileageKm: 45000, engineVolumeL: '2.5' });
    const share = parse('LLP_SHARE', VALID.LLP_SHARE);
    expect(share.success && share.data).toMatchObject({ sharePercent: '30.00', charterCapitalTenge: '1000000', foundedYear: 2015, revenueLastYearTenge: '350000000' });
    const sec = parse('SECURITIES', VALID.SECURITIES);
    expect(sec.success && sec.data).toMatchObject({ isin: 'KZ1C00000876', quantity: 1500 });
    const biz = parse('BUSINESS', VALID.BUSINESS);
    expect(biz.success && biz.data).toMatchObject({ profitLastYearTenge: '-1500000' });
  });

  it('empty optional values are dropped; empty required values are FIELD_REQUIRED', () => {
    const r = parse('COMMERCIAL', VALID.COMMERCIAL);
    expect(r.success && Object.keys(r.data)).toEqual(['cadastralNumber', 'purpose', 'areaM2', 'floor', 'hasTenants']);
    expect(codes('APARTMENT', { ...VALID.APARTMENT, rooms: '' })).toEqual(['rooms:FIELD_REQUIRED']);
    expect(codes('VEHICLE', { ...VALID.VEHICLE, customsCleared: undefined })).toEqual(['customsCleared:FIELD_REQUIRED']);
  });

  it('unknown keys are refused (strict schema)', () => {
    expect(codes('APARTMENT', { ...VALID.APARTMENT, vin: 'X' })).toEqual(['vin:UNKNOWN_FIELD']);
    expect(parse('APARTMENT', null as unknown as Record<string, unknown>).success).toBe(false);
  });
});

describe('asset attributes: invalid cards', () => {
  const cases: Array<[AssetCategory, Record<string, unknown>, string]> = [
    ['APARTMENT', { cadastralNumber: 'abc' }, 'cadastralNumber:INVALID_CADASTRAL'],
    ['APARTMENT', { areaM2: '0' }, 'areaM2:INVALID_AREA'],
    ['APARTMENT', { areaM2: '54.555' }, 'areaM2:INVALID_AREA'],
    ['APARTMENT', { rooms: 2.5 }, 'rooms:INVALID_VALUE'],
    ['APARTMENT', { floor: 10, floorsTotal: 9 }, 'floor:INVALID_FLOOR'],
    ['COMMERCIAL', { floor: 4, floorsTotal: 3 }, 'floor:INVALID_FLOOR'],
    ['COMMERCIAL', { purpose: 'IZHS' }, 'purpose:INVALID_VALUE'],
    ['COMMERCIAL', { hasTenants: 'yes' }, 'hasTenants:INVALID_VALUE'],
    ['LAND', { areaSotka: '-1' }, 'areaSotka:INVALID_AREA'],
    ['LAND', { ownershipType: 'RENT' }, 'ownershipType:INVALID_VALUE'],
    ['VEHICLE', { vin: 'JTNB11HK00345678O' }, 'vin:INVALID_VIN'],
    ['VEHICLE', { vin: 'JTNB11HK0034567' }, 'vin:INVALID_VIN'],
    ['VEHICLE', { year: 1899 }, 'year:INVALID_YEAR'],
    ['VEHICLE', { year: new Date().getUTCFullYear() + 2 }, 'year:INVALID_YEAR'],
    ['VEHICLE', { mileageKm: -5 }, 'mileageKm:INVALID_VALUE'],
    ['VEHICLE', { engineVolumeL: '2.55' }, 'engineVolumeL:INVALID_VALUE'],
    ['VEHICLE', { make: 'x'.repeat(41) }, 'make:INVALID_VALUE'],
    ['LLP_SHARE', { companyBin: '040140000019' }, 'companyBin:INVALID_BIN'],
    ['LLP_SHARE', { companyBin: IIN }, 'companyBin:INVALID_BIN'],
    ['LLP_SHARE', { sharePercent: '0' }, 'sharePercent:INVALID_VALUE'],
    ['LLP_SHARE', { sharePercent: '100.01' }, 'sharePercent:INVALID_VALUE'],
    ['LLP_SHARE', { charterCapitalTenge: '12.5' }, 'charterCapitalTenge:INVALID_VALUE'],
    ['BUSINESS', { legalForm: 'LLP' }, 'businessBin:FIELD_REQUIRED'],
    ['BUSINESS', { legalForm: 'OTHER', businessBin: '' }, 'businessBin:FIELD_REQUIRED'],
    // a БИН is required for a company and must not be a ИИН
    ['BUSINESS', { legalForm: 'LLP', businessBin: IIN }, 'businessBin:INVALID_BIN'],
    ['BUSINESS', { legalForm: 'OTHER', businessBin: '040140000019' }, 'businessBin:INVALID_BIN'],
    // a sole proprietor has no БИН field at all: neither his ИИН nor a БИН is accepted
    ['BUSINESS', { legalForm: 'IE', businessBin: IIN }, 'businessBin:FIELD_NOT_ALLOWED'],
    ['BUSINESS', { legalForm: 'IE', businessBin: BIN }, 'businessBin:FIELD_NOT_ALLOWED'],
    ['BUSINESS', { revenueLastYearTenge: '-1' }, 'revenueLastYearTenge:INVALID_VALUE'],
    ['SECURITIES', { isin: 'KZ1C0000087' }, 'isin:INVALID_ISIN'],
    ['SECURITIES', { quantity: 0 }, 'quantity:INVALID_VALUE'],
    ['DEBT', { totalClaimTenge: '39999999' }, 'totalClaimTenge:INVALID_CLAIM'],
    ['DEBT', { debtorKind: 'PERSON' }, 'debtorBin:DEBTOR_BIN_NOT_ALLOWED'],
    ['DEBT', { overdueSince: '2025-02-30' }, 'overdueSince:INVALID_DATE'],
    ['DEBT', { overdueSince: '01.03.2025' }, 'overdueSince:INVALID_DATE'],
  ];
  it.each(cases)('%s %j → %s', (c, patch, expected) => {
    expect(codes(c, { ...VALID[c], ...patch })).toEqual([expected]);
  });

  it('a person debtor without БИН is fine', () => {
    expect(codes('DEBT', { ...VALID.DEBT, debtorKind: 'PERSON', debtorBin: '' })).toEqual([]);
  });
  it('a business of a company has a БИН; a sole proprietor’s has none (no ИИН is stored)', () => {
    expect(codes('BUSINESS', { ...VALID.BUSINESS, businessBin: BIN, legalForm: 'LLP' })).toEqual([]);
    expect(codes('BUSINESS', { ...VALID.BUSINESS, businessBin: ` ${BIN2} `, legalForm: 'OTHER' })).toEqual([]);
    const ie = parse('BUSINESS', { ...VALID.BUSINESS, businessBin: '' });
    expect(ie.success && ie.data).not.toHaveProperty('businessBin');
    expect(JSON.stringify(ie.success && ie.data)).not.toContain(IIN);
    // without a legal form the БИН is not required yet (the legal form is), but its format is still checked
    expect(codes('BUSINESS', { ...VALID.BUSINESS, legalForm: undefined })).toEqual(['legalForm:FIELD_REQUIRED']);
    expect(codes('BUSINESS', { ...VALID.BUSINESS, legalForm: undefined, businessBin: IIN })).toEqual(['legalForm:FIELD_REQUIRED', 'businessBin:INVALID_BIN']);
  });
  it('a conditional field applies by the value it depends on', () => {
    const bin = ASSET_FIELDS.BUSINESS.find((f) => f.key === 'businessBin')!;
    expect(assetFieldApplies(bin, { legalForm: 'LLP' })).toBe(true);
    expect(assetFieldApplies(bin, { legalForm: 'IE' })).toBe(false);
    expect(assetFieldApplies(bin, { legalForm: '' })).toBeUndefined();
    expect(assetFieldApplies(ASSET_FIELDS.BUSINESS[0]!, {})).toBe(true);
  });
});

describe('asset registry key (docs/08 §1.1)', () => {
  const key = (c: AssetCategory, hash = HASH_A, patch: Record<string, unknown> = {}) => {
    const r = parse(c, { ...VALID[c], ...patch });
    if (!r.success) throw r.error;
    return assetRegistryKey(c, r.data, hash);
  };
  it('real estate by cadastral number, vehicles by VIN, a company’s business by БИН', () => {
    expect(key('APARTMENT')).toBe('20:316:012:345');
    expect(key('COMMERCIAL')).toBe('20:316:200:010');
    expect(key('LAND')).toBe('03:044:155:077');
    expect(key('VEHICLE')).toBe('JTNB11HK003456789');
    expect(key('VEHICLE', HASH_B)).toBe('JTNB11HK003456789'); // a car is the same whoever sells it
    expect(key('BUSINESS', HASH_A, { legalForm: 'LLP', businessBin: BIN })).toBe(BIN);
    expect(key('BUSINESS', HASH_B, { legalForm: 'OTHER', businessBin: BIN })).toBe(BIN); // whoever sells it
  });
  it('a sole proprietor’s business is «IE:» + the seller’s 16 hex digits — never the ИИН', () => {
    expect(key('BUSINESS')).toBe('IE:a1b2c3d4e5f60718');
    expect(key('BUSINESS', HASH_B)).toBe('IE:ffeeddccbbaa9988');
    expect(key('BUSINESS')).not.toContain(IIN);
    expect(() => assetRegistryKey('BUSINESS', { legalForm: 'IE' }, IIN)).toThrow();
  });
  it('a share, securities and a debt are unique per object + seller (16 hex digits of the HMAC, no ИИН)', () => {
    expect(key('LLP_SHARE')).toBe(`${BIN}:a1b2c3d4e5f60718`);
    expect(key('LLP_SHARE', HASH_B)).toBe(`${BIN}:ffeeddccbbaa9988`);
    expect(key('SECURITIES')).toBe('KZ1C00000876:a1b2c3d4e5f60718');
    expect(key('SECURITIES', HASH_A, { isin: '' })).toBe(`${BIN2}:a1b2c3d4e5f60718`);
    expect(key('DEBT')).toBe('a1b2c3d4e5f60718:№15/2024-К');
    expect(key('DEBT', HASH_A, { contractNumber: '№15/2024-к' })).toBe(key('DEBT'));
  });
  it('refuses a missing value or a seller hash that is not hex', () => {
    expect(() => assetRegistryKey('VEHICLE', {}, HASH_A)).toThrow();
    expect(() => assetRegistryKey('LLP_SHARE', { companyBin: BIN }, '880808400000')).toThrow();
  });
});

describe('public attributes', () => {
  it('leave out private fields and fields hidden by the administrator', () => {
    const r = parse('VEHICLE', VALID.VEHICLE);
    if (!r.success) throw r.error;
    const all = publicAttrs('VEHICLE', r.data, publicFieldKeys('VEHICLE'));
    expect(all).not.toHaveProperty('vin');
    expect(all).not.toHaveProperty('plateNumber');
    expect(all).toMatchObject({ make: 'Toyota', model: 'Camry', year: 2021 });
    const some = publicAttrs('VEHICLE', r.data, ['city', 'make', 'vin', 'plateNumber']);
    expect(some).toEqual({ make: 'Toyota' });
    const debt = parse('DEBT', VALID.DEBT);
    if (!debt.success) throw debt.error;
    const pub = publicAttrs('DEBT', debt.data, publicFieldKeys('DEBT'));
    for (const k of ['debtorName', 'debtorBin', 'contractNumber']) expect(pub).not.toHaveProperty(k);
    expect(Object.values(pub)).not.toContain(null);
  });
});

describe('lot card schema', () => {
  const card = (category: AssetCategory, patch: Record<string, unknown> = {}) => ({
    category,
    city: 'Алматы',
    addressFull: 'Алматы, ул. Абая 1, кв. 5',
    addressPublic: 'Бостандыкский р-н',
    attrs: VALID[category],
    proposedBaseTenge: '30000000',
    title: 'Лот для проверки схемы',
    description: 'Подробное описание лота для проверки схемы.',
    ...patch,
  });
  const issues = (v: unknown) => {
    const r = createLotSchema.safeParse(v);
    return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}:${i.message}`);
  };

  it('normalizes attrs and fills empty addresses', () => {
    const v = createLotSchema.parse(card('APARTMENT'));
    expect(v.attrs).toMatchObject({ cadastralNumber: '20:316:012:345', areaM2: '54.50' });
    expect(v.proposedBaseTenge).toBe(30_000_000n);
    const d = createLotSchema.parse(card('DEBT', { addressFull: undefined, addressPublic: undefined }));
    expect(d).toMatchObject({ addressFull: '', addressPublic: '' });
  });
  it('addresses are required by category', () => {
    expect(issues(card('APARTMENT', { addressFull: '' }))).toEqual(['addressFull:ADDRESS_REQUIRED']);
    expect(issues(card('VEHICLE', { addressFull: '', addressPublic: '' }))).toEqual(['addressPublic:ADDRESS_REQUIRED']);
    expect(issues(card('LLP_SHARE', { addressFull: '', addressPublic: '' }))).toEqual([]);
  });
  it('minimum base price by category', () => {
    expect(issues(card('VEHICLE', { proposedBaseTenge: '300000' }))).toEqual([]);
    expect(issues(card('VEHICLE', { proposedBaseTenge: '299999' }))).toEqual(['proposedBaseTenge:INVALID_PRICE']);
    expect(issues(card('LAND', { proposedBaseTenge: '999999' }))).toEqual(['proposedBaseTenge:INVALID_PRICE']);
    expect(issues(card('LAND', { proposedBaseTenge: '100000000001' }))).toEqual(['proposedBaseTenge:INVALID_PRICE']);
  });
  it('attrs issues carry the attrs path; unknown category is refused', () => {
    expect(issues(card('VEHICLE', { attrs: { ...VALID.VEHICLE, vin: 'bad', extra: 1 } }))).toEqual(['attrs.extra:UNKNOWN_FIELD', 'attrs.vin:INVALID_VIN']);
    expect(createLotSchema.safeParse(card('APARTMENT', { category: 'YACHT' })).success).toBe(false);
  });
  it('update is partial and does not apply defaults', () => {
    expect(updateLotSchema.parse({ title: 'Новое название' })).toEqual({ title: 'Новое название' });
  });
});

describe('catalog attribute filters', () => {
  it('come from filterable fields of the category', () => {
    expect(catalogFilterParams('APARTMENT').map((p) => p.param)).toEqual(['rooms']);
    expect(catalogFilterParams('VEHICLE').map((p) => p.param)).toEqual(['make', 'yearFrom']);
    expect(CATALOG_FILTER_PARAMS).toEqual(expect.arrayContaining(['rooms', 'make', 'yearFrom', 'purpose', 'securityType', 'debtKind']));
  });
  it('are validated and ignore parameters of other categories', () => {
    expect(attrFilters('VEHICLE', { make: 'toyota', yearFrom: '2018', rooms: '2' })).toEqual({
      filters: [
        { key: 'make', op: 'contains', value: 'toyota' },
        { key: 'year', op: 'gte', value: 2018 },
      ],
      invalid: [],
    });
    expect(attrFilters('APARTMENT', { rooms: 'two' })).toEqual({ filters: [], invalid: ['rooms'] });
    expect(attrFilters('LAND', { purpose: 'IZHS' }).filters).toEqual([{ key: 'purpose', op: 'eq', value: 'IZHS' }]);
  });
});

describe('catalog query', () => {
  it('keeps typed fields and collects attribute filters', () => {
    const q = catalogQuerySchema.parse({ category: 'VEHICLE', priceMin: '1000000', make: ' toy ', yearFrom: '2018', foo: 'x', page: '2' });
    expect(q.category).toBe('VEHICLE');
    expect(q.priceMin).toBe(1_000_000n);
    expect(q.page).toBe(2);
    expect(q.status).toBe('ALL');
    expect(q.filters).toEqual({ make: 'toy', yearFrom: '2018' });
    expect(attrFilters('VEHICLE', q.filters)).toEqual({
      filters: [
        { key: 'make', op: 'contains', value: 'toy' },
        { key: 'year', op: 'gte', value: 2018 },
      ],
      invalid: [],
    });
  });

  it('refuses an unknown category and an over-long filter', () => {
    expect(catalogQuerySchema.safeParse({ category: 'YACHT' }).success).toBe(false);
    expect(catalogQuerySchema.safeParse({ make: 'x'.repeat(81) }).success).toBe(false);
  });
});
