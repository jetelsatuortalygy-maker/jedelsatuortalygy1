import { z } from 'zod';
import { LANGS } from '../meta';
import {
  ASSET_CATEGORIES,
  ASSET_RULES,
  CATALOG_FILTER_PARAMS,
  MAX_BASE_TENGE,
  assetAttrsSchema,
  type AssetCategory,
} from '../domain/assets';
import { SALE_BASES } from '../domain/bank';

/** The lowest minimum base price of all kinds (a car, 300 000 ₸); the kind's own minimum is checked with the lot. */
const MIN_ANY_BASE_TENGE = Object.values(ASSET_RULES).reduce((m, r) => (r.minBaseTenge < m ? r.minBaseTenge : m), MAX_BASE_TENGE);
const tenge = z.coerce
  .bigint({ message: 'INVALID_PRICE' })
  .refine((v) => v >= MIN_ANY_BASE_TENGE && v <= MAX_BASE_TENGE, { message: 'INVALID_PRICE' });

/** Fields of a lot card (docs/08 §1.2): common place fields + category attributes in `attrs`. */
const lotCardFields = {
  category: z.enum(ASSET_CATEGORIES),
  city: z.string().trim().min(2).max(80),
  addressPublic: z.string().trim().max(200).optional(),
  addressFull: z.string().trim().max(300).optional(),
  attrs: z.record(z.string(), z.unknown()),
  /** Basis of the sale (docs/08 §4): PLEDGE and BANK_OWNED only for a lot listed on behalf of a bank (checked by the server). */
  saleBasis: z.enum(SALE_BASES).default('OWNER'),
  proposedBaseTenge: z.coerce.bigint({ message: 'INVALID_PRICE' }),
  selfAdvertising: z.boolean().default(false),
  sourceLang: z.enum(LANGS).default('ru'),
  title: z.string().trim().min(5).max(200),
  description: z.string().trim().min(20).max(10_000),
};

/**
 * Creation (and the full card the server re-checks on every edit): `attrs` by the category's schema, addresses and
 * the minimum base price by `ASSET_RULES`. Issues carry codes as messages and paths like `attrs.vin`.
 */
export const createLotSchema = z.object(lotCardFields).transform((v, ctx) => {
  const rules = ASSET_RULES[v.category as AssetCategory];
  const issue = (path: Array<string | number>, message: string) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
  const attrs = assetAttrsSchema(v.category).safeParse(v.attrs);
  if (!attrs.success) for (const i of attrs.error.issues) issue(['attrs', ...i.path], i.message);
  const addressFull = v.addressFull ?? '';
  const addressPublic = v.addressPublic ?? '';
  if (rules.addressFullRequired && addressFull.length < 5) issue(['addressFull'], 'ADDRESS_REQUIRED');
  if (rules.addressPublicRequired && addressPublic.length < 2) issue(['addressPublic'], 'ADDRESS_REQUIRED');
  if (v.proposedBaseTenge < rules.minBaseTenge || v.proposedBaseTenge > MAX_BASE_TENGE)
    issue(['proposedBaseTenge'], 'INVALID_PRICE');
  if (!attrs.success) return z.NEVER;
  return { ...v, addressFull, addressPublic, attrs: attrs.data };
});
export type CreateLotInput = z.output<typeof createLotSchema>;

/**
 * Edit of a draft: the same fields, each optional. `attrs` are merged into the current ones (null or '' removes an
 * optional value); the server re-checks the whole card with `createLotSchema`. The category cannot change.
 */
export const updateLotSchema = z.object(lotCardFields).partial();
export type UpdateLotInput = z.output<typeof updateLotSchema>;

/** A file for a lot: photos have no type; private documents need one of `ASSET_DOCS[category]`. */
export const attachFileSchema = z.object({
  fileId: z.string().uuid(),
  docType: z
    .string()
    .regex(/^[a-z_]{2,40}$/)
    .optional(),
});
export const reasonSchema = z.object({ reason: z.string().trim().min(3).max(1000) });

/**
 * Admin withdraws a published lot. `refundListingFee`: return the seller's entry fee (true) or keep it as platform
 * revenue (false). Absent → keep it when the seller asked for the withdrawal, return it otherwise (docs/08 §2.2).
 */
export const withdrawLotSchema = reasonSchema.extend({ refundListingFee: z.boolean().optional() });

export const translationsSchema = z.object(
  Object.fromEntries(
    LANGS.map((l) => [
      l,
      z.object({
        title: z.string().trim().min(2).max(200),
        description: z.string().trim().min(2).max(10_000),
      }),
    ]),
  ) as Record<(typeof LANGS)[number], z.ZodObject<{ title: z.ZodString; description: z.ZodString }>>,
);

/**
 * Publication. The schedule (docs/08 §3.1): `now < admissionClosesAt ≤ startsAt < firstBidDeadlineAt`; with the
 * descent `dutch.startsAt < admissionClosesAt`. Absent values are filled by the server from `platform_settings.auction`
 * (stop of applications `startsAt − admissionStopHours`, the descent on/off, its start «now»).
 */
export const publishLotSchema = z
  .object({
    approvedBaseTenge: tenge,
    /** Ignored (always 5%) while `pricing.selfAdsEnabled` is off (D19). */
    selfAdvertising: z.boolean().optional(),
    startsAt: z.coerce.date(),
    firstBidDeadlineAt: z.coerce.date(),
    /** Stop of applications (deposits); the quorum is counted at this moment. */
    admissionClosesAt: z.coerce.date().optional(),
    /** The descent before the live session; `startsAt` absent or in the past → right away. */
    dutch: z.object({ enabled: z.boolean(), startsAt: z.coerce.date().optional() }).optional(),
    /** Checked against `publicFieldKeys(category)` on the server. */
    visibleFields: z.array(z.string().max(40)).min(1).max(40),
  })
  .refine((v) => v.firstBidDeadlineAt > v.startsAt, {
    message: 'INVALID_SCHEDULE',
    path: ['firstBidDeadlineAt'],
  })
  .refine((v) => !v.admissionClosesAt || v.admissionClosesAt <= v.startsAt, {
    message: 'INVALID_SCHEDULE',
    path: ['admissionClosesAt'],
  });

/** Moderation checklist item: id + text in four languages (`platform_settings.moderation.checklists`). */
export const checklistItemSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]{2,40}$/),
  ru: z.string().trim().min(2).max(300),
  kk: z.string().trim().min(2).max(300),
  en: z.string().trim().min(2).max(300),
  zh: z.string().trim().min(1).max(300),
});
export const checklistSchema = z
  .array(checklistItemSchema)
  .min(1)
  .max(30)
  .refine((items) => new Set(items.map((i) => i.id)).size === items.length, { message: 'DUPLICATE_ID' });
export type ChecklistItem = z.infer<typeof checklistItemSchema>;

const catalogBase = z.object({
  category: z.enum(ASSET_CATEGORIES).optional(),
  city: z.string().trim().max(80).optional(),
  priceMin: z.coerce.bigint().optional(),
  priceMax: z.coerce.bigint().optional(),
  /** SCHEDULED = the live session is ahead (descent included); DUTCH = only lots on the descent now. */
  status: z.enum(['SCHEDULED', 'DUTCH', 'RUNNING', 'FINISHED', 'ALL']).default('ALL'),
  /** «Только от банков» (docs/08 §4): lots whose seller is an accredited bank. */
  bankOnly: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  lang: z.enum(LANGS).default('ru'),
  page: z.coerce.number().int().min(1).default(1),
});

/**
 * Catalog query. Attribute filters (`rooms`, `make`, `yearFrom`, …; see `CATALOG_FILTER_PARAMS`) are collected into
 * `filters` as trimmed strings; the server checks them against the selected `category` (others are ignored).
 */
export const catalogQuerySchema = catalogBase.passthrough().transform((v, ctx) => {
  const { category, city, priceMin, priceMax, status, bankOnly, lang, page } = v;
  const filters: Record<string, string> = {};
  for (const param of CATALOG_FILTER_PARAMS) {
    const raw: unknown = v[param];
    if (raw === undefined || raw === '') continue;
    if (typeof raw !== 'string' || raw.trim().length > 80) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [param], message: 'INVALID_VALUE' });
      continue;
    }
    if (raw.trim()) filters[param] = raw.trim();
  }
  return { category, city, priceMin, priceMax, status, bankOnly, lang, page, filters };
});
export type CatalogQuery = z.output<typeof catalogQuerySchema>;

/** Language of a public lot page. */
export const lotPageQuerySchema = catalogBase.pick({ lang: true });

/** Admin: the sale basis of a lot in moderation or published (docs/guides/stage-12 §8); a published card gets a new version. */
export const adminSaleBasisSchema = z.object({ saleBasis: z.enum(SALE_BASES), reason: z.string().trim().min(3).max(1000) });

/** Admin moderation queue: category and «только от банков». */
export const moderationQueueQuerySchema = z.object({
  category: z.enum(ASSET_CATEGORIES).optional(),
  bankOnly: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
});
