import { z } from 'zod';
import { isValidBin } from './iin';

/**
 * Asset categories (docs/08 §1). Every category is described declaratively: fields of the card (stored in
 * `assets.attrs`), the seller's documents and the publication rules. The zod schema, the seller's form, the admin
 * card, the public card and the catalog filters are all built from these tables.
 */
export const ASSET_CATEGORIES = [
  'APARTMENT',
  'COMMERCIAL',
  'LAND',
  'VEHICLE',
  'LLP_SHARE',
  'BUSINESS',
  'SECURITIES',
  'DEBT',
] as const;
export type AssetCategory = (typeof ASSET_CATEGORIES)[number];

export const isAssetCategory = (v: unknown): v is AssetCategory =>
  typeof v === 'string' && (ASSET_CATEGORIES as readonly string[]).includes(v);

/** Real estate is formalized at a notary; vehicles and intangible assets — elsewhere (A27). */
export const REAL_ESTATE_CATEGORIES: readonly AssetCategory[] = ['APARTMENT', 'COMMERCIAL', 'LAND'];
export const isRealEstate = (c: string): boolean => (REAL_ESTATE_CATEGORIES as readonly string[]).includes(c);
/** Name of the deal step «у нотариуса» for the category (`deal.step.formalization.<kind>`). */
export const formalizationKind = (c: string): 'realEstate' | 'other' => (isRealEstate(c) ? 'realEstate' : 'other');

export type AssetFieldType = 'text' | 'int' | 'decimal' | 'money' | 'bool' | 'enum' | 'date' | 'year';
/** Special text formats with their own normalization and error code. */
export type AssetFieldFormat = 'cadastral' | 'vin' | 'plate' | 'bin' | 'isin';
export type AssetUnit = 'm2' | 'sotka' | 'km' | 'l' | 'percent' | 'pcs';

export interface AssetField {
  key: string;
  type: AssetFieldType;
  required: boolean;
  /** Never published: only the seller and administrators see it. */
  private?: boolean;
  /** Values of an `enum` field. */
  options?: readonly string[];
  /** Inclusive range for numbers (`int`, `decimal`, `money`). */
  min?: number;
  max?: number;
  maxLength?: number;
  unit?: AssetUnit;
  /** A catalog filter is shown for this field. */
  filterable?: boolean;
  /** Shown in the short line of facts on the catalog tile (at most 4 per category). */
  summary?: boolean;
  /** Digits after the point of a `decimal` (stored as a fixed-point string). Default 2. */
  scale?: number;
  format?: AssetFieldFormat;
  /**
   * The field belongs to the card only when another field (listed earlier) has one of these values. Otherwise it must
   * be absent (FIELD_NOT_ALLOWED) and the form hides it; `required` applies only when the field belongs.
   */
  when?: { key: string; in: readonly string[] };
}

const CADASTRAL = { key: 'cadastralNumber', type: 'text', required: true, private: true, format: 'cadastral', maxLength: 40 } as const;
const AREA_M2 = { key: 'areaM2', type: 'decimal', required: true, min: 0.01, max: 999_999.99, unit: 'm2', summary: true } as const;
const FOUNDED = { key: 'foundedYear', type: 'year', required: false } as const;
const EMPLOYEES = { key: 'employees', type: 'int', required: false, min: 0, max: 10_000_000 } as const;
const REVENUE = { key: 'revenueLastYearTenge', type: 'money', required: false } as const;
const MONEY_MAX = 100_000_000_000_000; // 100 trillion ₸ — guards against typos only

export const ASSET_FIELDS: Record<AssetCategory, readonly AssetField[]> = {
  APARTMENT: [
    CADASTRAL,
    AREA_M2,
    { key: 'rooms', type: 'int', required: true, min: 1, max: 50, filterable: true, summary: true },
    { key: 'floor', type: 'int', required: true, min: -5, max: 200, summary: true },
    { key: 'floorsTotal', type: 'int', required: true, min: 1, max: 200 },
  ],
  COMMERCIAL: [
    CADASTRAL,
    {
      key: 'purpose',
      type: 'enum',
      required: true,
      options: ['OFFICE', 'RETAIL', 'WAREHOUSE', 'INDUSTRIAL', 'HOSPITALITY', 'OTHER'],
      filterable: true,
      summary: true,
    },
    AREA_M2,
    { key: 'floor', type: 'int', required: false, min: -5, max: 200, summary: true },
    { key: 'floorsTotal', type: 'int', required: false, min: 1, max: 200 },
    { key: 'landAreaSotka', type: 'decimal', required: false, min: 0.01, max: 9_999_999.99, unit: 'sotka' },
    { key: 'hasTenants', type: 'bool', required: true },
  ],
  LAND: [
    CADASTRAL,
    { key: 'areaSotka', type: 'decimal', required: true, min: 0.01, max: 9_999_999.99, unit: 'sotka', summary: true },
    {
      key: 'purpose',
      type: 'enum',
      required: true,
      options: ['IZHS', 'LPH', 'AGRICULTURAL', 'COMMERCIAL', 'INDUSTRIAL', 'GARDEN', 'OTHER'],
      filterable: true,
      summary: true,
    },
    { key: 'ownershipType', type: 'enum', required: true, options: ['PRIVATE', 'LEASE'], summary: true },
    { key: 'hasUtilities', type: 'bool', required: false },
  ],
  VEHICLE: [
    { key: 'vin', type: 'text', required: true, private: true, format: 'vin', maxLength: 17 },
    { key: 'plateNumber', type: 'text', required: false, private: true, format: 'plate', maxLength: 12 },
    { key: 'make', type: 'text', required: true, maxLength: 40, filterable: true },
    { key: 'model', type: 'text', required: true, maxLength: 60 },
    { key: 'year', type: 'year', required: true, filterable: true, summary: true },
    { key: 'mileageKm', type: 'int', required: true, min: 0, max: 5_000_000, unit: 'km', summary: true },
    { key: 'fuel', type: 'enum', required: true, options: ['PETROL', 'DIESEL', 'GAS', 'HYBRID', 'ELECTRIC'], summary: true },
    { key: 'transmission', type: 'enum', required: true, options: ['AUTO', 'MANUAL'], summary: true },
    { key: 'engineVolumeL', type: 'decimal', required: false, min: 0.1, max: 30, scale: 1, unit: 'l' },
    {
      key: 'bodyType',
      type: 'enum',
      required: false,
      options: ['SEDAN', 'SUV', 'HATCHBACK', 'WAGON', 'MINIVAN', 'PICKUP', 'TRUCK', 'BUS', 'OTHER'],
    },
    { key: 'color', type: 'text', required: false, maxLength: 40 },
    { key: 'customsCleared', type: 'bool', required: true },
  ],
  LLP_SHARE: [
    { key: 'companyBin', type: 'text', required: true, private: true, format: 'bin', maxLength: 12 },
    { key: 'companyName', type: 'text', required: true, maxLength: 200, summary: true },
    { key: 'activity', type: 'text', required: true, maxLength: 200, summary: true },
    { key: 'sharePercent', type: 'decimal', required: true, min: 0.01, max: 100, unit: 'percent', summary: true },
    { key: 'charterCapitalTenge', type: 'money', required: false },
    FOUNDED,
    EMPLOYEES,
    REVENUE,
  ],
  BUSINESS: [
    { key: 'businessName', type: 'text', required: true, maxLength: 200 },
    { key: 'legalForm', type: 'enum', required: true, options: ['LLP', 'IE', 'OTHER'] },
    // A sole proprietor (IE) is identified by the verified seller profile: no БИН, and his ИИН is never stored here.
    {
      key: 'businessBin',
      type: 'text',
      required: true,
      private: true,
      format: 'bin',
      maxLength: 12,
      when: { key: 'legalForm', in: ['LLP', 'OTHER'] },
    },
    { key: 'industry', type: 'text', required: true, maxLength: 200, summary: true },
    { ...FOUNDED, summary: true },
    EMPLOYEES,
    { ...REVENUE, summary: true },
    { key: 'profitLastYearTenge', type: 'money', required: false, min: -MONEY_MAX },
    { key: 'premises', type: 'enum', required: true, options: ['OWNED', 'RENTED', 'NONE'] },
    { key: 'includesRealEstate', type: 'bool', required: true },
  ],
  SECURITIES: [
    {
      key: 'securityType',
      type: 'enum',
      required: true,
      options: ['COMMON_SHARE', 'PREFERRED_SHARE', 'BOND', 'FUND_UNIT', 'OTHER'],
      filterable: true,
      summary: true,
    },
    { key: 'issuerName', type: 'text', required: true, maxLength: 200, summary: true },
    { key: 'issuerBin', type: 'text', required: true, private: true, format: 'bin', maxLength: 12 },
    { key: 'isin', type: 'text', required: false, format: 'isin', maxLength: 12 },
    { key: 'quantity', type: 'int', required: true, min: 1, max: 1_000_000_000_000, unit: 'pcs', summary: true },
    { key: 'nominalTenge', type: 'money', required: false },
    { key: 'sharePercentOfIssuer', type: 'decimal', required: false, min: 0.01, max: 100, unit: 'percent' },
    { key: 'custodian', type: 'text', required: true, private: true, maxLength: 200 },
  ],
  DEBT: [
    {
      key: 'debtKind',
      type: 'enum',
      required: true,
      options: ['LOAN', 'RECEIVABLE', 'COURT_AWARD', 'OTHER'],
      filterable: true,
      summary: true,
    },
    { key: 'debtorKind', type: 'enum', required: true, options: ['PERSON', 'COMPANY'], summary: true },
    { key: 'debtorName', type: 'text', required: true, private: true, maxLength: 200 },
    { key: 'debtorBin', type: 'text', required: false, private: true, format: 'bin', maxLength: 12 },
    { key: 'contractNumber', type: 'text', required: true, private: true, maxLength: 100 },
    { key: 'principalTenge', type: 'money', required: true, min: 1 },
    { key: 'totalClaimTenge', type: 'money', required: true, min: 1, summary: true },
    { key: 'overdueSince', type: 'date', required: true, summary: true },
    { key: 'hasCollateral', type: 'bool', required: true },
    { key: 'collateralDescription', type: 'text', required: false, maxLength: 1000 },
    { key: 'hasCourtDecision', type: 'bool', required: true },
  ],
};

export interface AssetDoc {
  type: string;
  required: boolean;
}
const doc = (type: string, required = false): AssetDoc => ({ type, required });

/** Seller's private documents by category (docs/08 §1.3); ★ = `required`. */
export const ASSET_DOCS: Record<AssetCategory, readonly AssetDoc[]> = {
  APARTMENT: [doc('title_doc', true), doc('encumbrance_cert', true), doc('tech_passport'), doc('spouse_consent'), doc('other')],
  COMMERCIAL: [
    doc('title_doc', true),
    doc('encumbrance_cert', true),
    doc('tech_passport'),
    doc('lease_agreements'),
    doc('corporate_consent'),
    doc('other'),
  ],
  LAND: [doc('land_act', true), doc('encumbrance_cert', true), doc('purpose_cert'), doc('spouse_consent'), doc('other')],
  VEHICLE: [
    doc('vehicle_registration', true),
    doc('no_pledge_cert', true),
    doc('inspection'),
    doc('spouse_consent'),
    doc('other'),
  ],
  LLP_SHARE: [
    doc('charter', true),
    doc('registration_cert', true),
    doc('participants_waiver', true),
    doc('financials'),
    doc('tax_debt_cert'),
    doc('spouse_consent'),
    doc('other'),
  ],
  BUSINESS: [
    doc('registration_cert', true),
    doc('financials', true),
    doc('asset_list', true),
    doc('tax_debt_cert'),
    doc('licenses'),
    doc('lease_agreements'),
    doc('other'),
  ],
  SECURITIES: [
    doc('holder_statement', true),
    doc('issue_prospectus'),
    doc('corporate_approval'),
    doc('spouse_consent'),
    doc('other'),
  ],
  DEBT: [
    doc('debt_contract', true),
    doc('debt_statement', true),
    doc('court_decision'),
    doc('debtor_notice'),
    doc('collateral_docs'),
    doc('other'),
  ],
};

export interface AssetRules {
  photosRequired: boolean;
  addressFullRequired: boolean;
  addressPublicRequired: boolean;
  minBaseTenge: bigint;
}
const realEstate: AssetRules = { photosRequired: true, addressFullRequired: true, addressPublicRequired: true, minBaseTenge: 1_000_000n };
const intangible: AssetRules = { photosRequired: false, addressFullRequired: false, addressPublicRequired: false, minBaseTenge: 1_000_000n };

export const MAX_BASE_TENGE = 100_000_000_000n;
/** Photos, addresses and the minimum base price by category (docs/08 §1.1–1.2). */
export const ASSET_RULES: Record<AssetCategory, AssetRules> = {
  APARTMENT: realEstate,
  COMMERCIAL: realEstate,
  LAND: realEstate,
  VEHICLE: { photosRequired: true, addressFullRequired: false, addressPublicRequired: true, minBaseTenge: 300_000n },
  LLP_SHARE: intangible,
  BUSINESS: intangible,
  SECURITIES: intangible,
  DEBT: intangible,
};

export const assetField = (category: AssetCategory, key: string): AssetField | undefined =>
  ASSET_FIELDS[category].find((f) => f.key === key);

/**
 * Whether a field belongs to a card with these values (`AssetField.when`): `true`/`false`, or `undefined` while the
 * field it depends on is not chosen yet (the form shows the field; the schema checks only its format).
 */
export function assetFieldApplies(field: AssetField, values: Record<string, unknown>): boolean | undefined {
  if (!field.when) return true;
  const v = values[field.when.key];
  if (typeof v !== 'string' || v === '') return undefined;
  return field.when.in.includes(v);
}

/** Keys an administrator may show or hide on the public card: place + every open field of the category. */
export function publicFieldKeys(category: AssetCategory): string[] {
  return ['city', 'addressPublic', ...ASSET_FIELDS[category].filter((f) => !f.private).map((f) => f.key)];
}

export const summaryFieldKeys = (category: AssetCategory): string[] =>
  ASSET_FIELDS[category].filter((f) => f.summary).map((f) => f.key);

export const requiredDocTypes = (category: AssetCategory): string[] =>
  ASSET_DOCS[category].filter((d) => d.required).map((d) => d.type);

/** Required document types that have no uploaded file yet (in the order of the category's list). */
export function missingDocTypes(required: readonly string[], uploaded: Iterable<string | null | undefined>): string[] {
  const have = new Set(uploaded);
  return required.filter((t) => !have.has(t));
}

/**
 * Open attributes for the public API: private fields and fields the administrator hid are left out completely
 * (the key is absent, not `null`).
 */
export function publicAttrs(
  category: AssetCategory,
  attrs: Record<string, unknown>,
  visibleFields: readonly string[],
): Record<string, unknown> {
  const shown = new Set(visibleFields);
  const out: Record<string, unknown> = {};
  for (const f of ASSET_FIELDS[category]) {
    if (f.private || !shown.has(f.key)) continue;
    const v = attrs[f.key];
    if (v !== undefined && v !== null) out[f.key] = v;
  }
  return out;
}

// ───────────────────────── normalization and validation ─────────────────────────

/** Cadastral number: digits separated by colons (e.g. 20:316:012:345:67), normalized without spaces. */
export const cadastralSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/\s+/g, ''))
  .refine((v) => /^\d{2}:\d{3}:\d{3}:\d{1,4}(:\d{1,4})?$/.test(v), { message: 'INVALID_CADASTRAL' });

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
const PLATE_RE = /^[0-9A-Z]{4,12}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

type Check = { ok: true; value: unknown } | { ok: false; code: string };
const bad = (code: string): Check => ({ ok: false, code });
const good = (value: unknown): Check => ({ ok: true, value });

function formatCode(f: AssetField): string {
  switch (f.format) {
    case 'cadastral':
      return 'INVALID_CADASTRAL';
    case 'vin':
      return 'INVALID_VIN';
    case 'bin':
      return 'INVALID_BIN';
    case 'isin':
      return 'INVALID_ISIN';
    default:
      return f.unit === 'm2' || f.unit === 'sotka' ? 'INVALID_AREA' : 'INVALID_VALUE';
  }
}

function checkText(f: AssetField, raw: unknown): Check {
  if (typeof raw !== 'string') return bad('INVALID_VALUE');
  const v = raw.trim();
  switch (f.format) {
    case 'cadastral': {
      const r = cadastralSchema.safeParse(v);
      return r.success ? good(r.data) : bad('INVALID_CADASTRAL');
    }
    case 'vin': {
      const u = v.toUpperCase();
      return VIN_RE.test(u) ? good(u) : bad('INVALID_VIN');
    }
    case 'plate': {
      const u = v.toUpperCase().replace(/[\s-]+/g, '');
      return PLATE_RE.test(u) ? good(u) : bad('INVALID_VALUE');
    }
    case 'bin': {
      // A БИН, never a ИИН (the 5th digit tells them apart).
      const d = v.replace(/\s+/g, '');
      return isValidBin(d) ? good(d) : bad('INVALID_BIN');
    }
    case 'isin': {
      const u = v.toUpperCase().replace(/\s+/g, '');
      return ISIN_RE.test(u) ? good(u) : bad('INVALID_ISIN');
    }
    default:
      return v.length <= (f.maxLength ?? 200) ? good(v) : bad('INVALID_VALUE');
  }
}

function inRange(f: AssetField, n: number): boolean {
  return (f.min === undefined || n >= f.min) && (f.max === undefined || n <= f.max);
}

function checkInt(f: AssetField, raw: unknown, code = 'INVALID_VALUE'): Check {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\s*-?\d+\s*$/.test(raw) ? Number(raw) : NaN;
  return Number.isSafeInteger(n) && inRange(f, n) ? good(n) : bad(code);
}

/** Fixed-point string with `scale` digits: "54,5" → "54.50". Floats are never used for the stored value. */
function checkDecimal(f: AssetField, raw: unknown): Check {
  const code = formatCode(f);
  const scale = f.scale ?? 2;
  const s = typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : typeof raw === 'string' ? raw.trim().replace(',', '.') : '';
  const m = /^(-?)(\d{1,12})(?:\.(\d+))?$/.exec(s);
  if (!m) return bad(code);
  const frac = (m[3] ?? '').replace(/0+$/, '');
  if (frac.length > scale) return bad(code);
  const int = m[2].replace(/^0+(?=\d)/, '');
  const value = scale > 0 ? `${m[1]}${int}.${frac.padEnd(scale, '0')}` : `${m[1]}${int}`;
  return inRange(f, Number(value)) ? good(value) : bad(code);
}

/** Whole tenge as a string of digits (bigint is not JSON). */
function checkMoney(f: AssetField, raw: unknown): Check {
  const s = typeof raw === 'number' && Number.isSafeInteger(raw) ? String(raw) : typeof raw === 'string' ? raw.replace(/\s+/g, '') : '';
  if (!/^-?\d{1,16}$/.test(s)) return bad('INVALID_VALUE');
  const v = BigInt(s);
  const min = BigInt(f.min ?? 0);
  const max = BigInt(f.max ?? MONEY_MAX);
  return v >= min && v <= max ? good(v.toString()) : bad('INVALID_VALUE');
}

function checkDate(raw: unknown): Check {
  if (typeof raw !== 'string') return bad('INVALID_DATE');
  const m = DATE_RE.exec(raw.trim());
  if (!m) return bad('INVALID_DATE');
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  const valid = y >= 1900 && y <= 2100 && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
  return valid ? good(raw.trim()) : bad('INVALID_DATE');
}

function checkValue(f: AssetField, raw: unknown): Check {
  switch (f.type) {
    case 'text':
      return checkText(f, raw);
    case 'int':
      return checkInt(f, raw);
    case 'decimal':
      return checkDecimal(f, raw);
    case 'money':
      return checkMoney(f, raw);
    case 'bool':
      return typeof raw === 'boolean' ? good(raw) : bad('INVALID_VALUE');
    case 'enum':
      return typeof raw === 'string' && (f.options ?? []).includes(raw) ? good(raw) : bad('INVALID_VALUE');
    case 'date':
      return checkDate(raw);
    case 'year':
      return checkInt({ ...f, min: 1900, max: new Date().getUTCFullYear() + 1 }, raw, 'INVALID_YEAR');
  }
}

const isEmpty = (v: unknown): boolean => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

/** Cross-field rules of the categories (docs/08 §1.2). */
function crossCheck(category: AssetCategory, a: Record<string, unknown>, ctx: z.RefinementCtx): void {
  const issue = (key: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message });
  if ((category === 'APARTMENT' || category === 'COMMERCIAL') && typeof a.floor === 'number' && typeof a.floorsTotal === 'number' && a.floor > a.floorsTotal)
    issue('floor', 'INVALID_FLOOR');
  if (category === 'DEBT') {
    if (typeof a.principalTenge === 'string' && typeof a.totalClaimTenge === 'string' && BigInt(a.totalClaimTenge) < BigInt(a.principalTenge))
      issue('totalClaimTenge', 'INVALID_CLAIM');
    if (a.debtorBin !== undefined && a.debtorKind !== 'COMPANY') issue('debtorBin', 'DEBTOR_BIN_NOT_ALLOWED');
  }
}

function buildAttrsSchema(category: AssetCategory): z.ZodType<Record<string, unknown>, z.ZodTypeDef, unknown> {
  const fields = ASSET_FIELDS[category];
  const known = new Set(fields.map((f) => f.key));
  return z.unknown().transform((input, ctx) => {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'INVALID_VALUE' });
      return z.NEVER;
    }
    const src = input as Record<string, unknown>;
    const unknownKeys = Object.keys(src).filter((k) => !known.has(k));
    for (const k of unknownKeys) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [k], message: 'UNKNOWN_FIELD' });
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      const raw = src[f.key];
      // `when` depends on a field listed earlier, so `out` already holds its normalized value.
      const applies = assetFieldApplies(f, out);
      if (applies === false) {
        if (!isEmpty(raw)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [f.key], message: 'FIELD_NOT_ALLOWED' });
        continue;
      }
      if (isEmpty(raw)) {
        if (f.required && applies) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [f.key], message: 'FIELD_REQUIRED' });
        continue;
      }
      const r = checkValue(f, raw);
      if (r.ok) out[f.key] = r.value;
      else ctx.addIssue({ code: z.ZodIssueCode.custom, path: [f.key], message: r.code });
    }
    crossCheck(category, out, ctx);
    return out;
  });
}

const schemaCache = new Map<AssetCategory, z.ZodType<Record<string, unknown>, z.ZodTypeDef, unknown>>();

/**
 * Strict schema of `attrs` for a category: unknown keys are an error (UNKNOWN_FIELD), values are normalized
 * (VIN upper case, decimals as fixed-point strings, money as digit strings), empty optional values are dropped.
 */
export function assetAttrsSchema(category: AssetCategory): z.ZodType<Record<string, unknown>, z.ZodTypeDef, unknown> {
  let s = schemaCache.get(category);
  if (!s) {
    s = buildAttrsSchema(category);
    schemaCache.set(category, s);
  }
  return s;
}

/**
 * The unique key of an asset (docs/08 §1.1), computed by the server only. Shares, securities and debts are unique
 * per «object + seller»: the first 16 hex digits of the seller subject's HMAC — never the ИИН itself. A sole
 * proprietor's business (IE) is `IE:` + the seller's 16 hex digits (one IE business per seller subject).
 */
export function assetRegistryKey(category: AssetCategory, attrs: Record<string, unknown>, sellerSubjectHash: string): string {
  const str = (k: string): string => {
    const v = attrs[k];
    if (typeof v !== 'string' || v.length === 0) throw new Error(`assetRegistryKey: ${category}.${k} is missing`);
    return v;
  };
  const seller = (): string => {
    if (!/^[0-9a-f]{16,}$/i.test(sellerSubjectHash)) throw new Error('assetRegistryKey: seller subject hash is not hex');
    return sellerSubjectHash.slice(0, 16).toLowerCase();
  };
  switch (category) {
    case 'APARTMENT':
    case 'COMMERCIAL':
    case 'LAND':
      return str('cadastralNumber');
    case 'VEHICLE':
      return str('vin');
    case 'BUSINESS':
      return attrs.legalForm === 'IE' ? `IE:${seller()}` : str('businessBin');
    case 'LLP_SHARE':
      return `${str('companyBin')}:${seller()}`;
    case 'SECURITIES':
      return `${typeof attrs.isin === 'string' && attrs.isin ? attrs.isin : str('issuerBin')}:${seller()}`;
    case 'DEBT':
      return `${seller()}:${str('contractNumber').toUpperCase().replace(/\s+/g, '')}`;
  }
}

// ───────────────────────── catalog filters ─────────────────────────

export type AttrFilterOp = 'eq' | 'contains' | 'gte';
export interface AttrFilter {
  key: string;
  op: AttrFilterOp;
  value: string | number;
}
export interface CatalogFilterParam {
  param: string;
  key: string;
  op: AttrFilterOp;
  field: AssetField;
}

/** Query parameters of the catalog filters of a category (fields marked `filterable`). */
export function catalogFilterParams(category: AssetCategory): CatalogFilterParam[] {
  return ASSET_FIELDS[category]
    .filter((f) => f.filterable)
    .map((f) =>
      f.type === 'year'
        ? { param: `${f.key}From`, key: f.key, op: 'gte' as const, field: f }
        : { param: f.key, key: f.key, op: f.type === 'text' ? ('contains' as const) : ('eq' as const), field: f },
    );
}

/** All catalog filter parameter names across categories (for the query schema). */
export const CATALOG_FILTER_PARAMS: readonly string[] = [
  ...new Set(ASSET_CATEGORIES.flatMap((c) => catalogFilterParams(c).map((p) => p.param))),
];

/** Turns query parameters into validated attribute filters of the selected category; foreign parameters are ignored. */
export function attrFilters(category: AssetCategory, query: Record<string, unknown>): { filters: AttrFilter[]; invalid: string[] } {
  const filters: AttrFilter[] = [];
  const invalid: string[] = [];
  for (const p of catalogFilterParams(category)) {
    const raw = query[p.param];
    if (isEmpty(raw)) continue;
    const r = p.field.type === 'year' ? checkInt({ ...p.field, min: 1900, max: 2100 }, raw) : checkValue(p.field, raw);
    if (r.ok && (typeof r.value === 'string' || typeof r.value === 'number')) filters.push({ key: p.key, op: p.op, value: r.value });
    else invalid.push(p.param);
  }
  return { filters, invalid };
}
