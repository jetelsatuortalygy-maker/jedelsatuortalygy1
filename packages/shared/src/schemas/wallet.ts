import { z } from 'zod';
import { PAYMENT_PURPOSES, PAYMENT_STATUSES, REFUND_STATUSES } from '../domain/participation';
import { ENTRY_TYPES } from '../domain/ledger';
import { ASSET_CATEGORIES } from '../domain/assets';
import { DEPOSIT_MODES } from '../domain/pricing';

/** Applying for an auction: the buyer accepts the current deposit terms and the public offer. */
export const applySchema = z.object({
  acceptDepositTerms: z.literal(true, { errorMap: () => ({ message: 'CONSENT_REQUIRED' }) }),
  acceptPublicOffer: z.literal(true, { errorMap: () => ({ message: 'CONSENT_REQUIRED' }) }),
});

export const pageSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const adminPaymentsQuerySchema = pageSchema.extend({
  status: z.enum(PAYMENT_STATUSES).optional(),
  purpose: z.enum(PAYMENT_PURPOSES).optional(),
});
export const adminRefundsQuerySchema = pageSchema.extend({
  status: z.enum(REFUND_STATUSES).optional(),
  purpose: z.enum(PAYMENT_PURPOSES).optional(),
});
export const adminJournalQuerySchema = pageSchema.extend({
  type: z.enum(ENTRY_TYPES).optional(),
});

export const demoPayActionSchema = z.object({
  action: z.enum(['success', 'fail', 'delayed', 'double']),
});

/** Whole tenge in settings: up to 100 million ₸ for the seller's entry fee. */
const feeTenge = z.number().int().min(0).max(100_000_000);

/** `platform_settings.listingFee` (owner only). `byCategory` replaces the stored map as a whole. */
export const listingFeeSettingsSchema = z
  .object({
    enabled: z.boolean(),
    defaultTenge: feeTenge,
    byCategory: z.record(z.enum(ASSET_CATEGORIES), feeTenge),
    refusalToBuyerBp: z.number().int().min(0).max(10000),
    exemptBanks: z.boolean(),
    keepOnSellerWithdrawal: z.boolean(),
    forfeitOnRefusal: z.boolean(),
  })
  .strict();
export type ListingFeeSettingsInput = z.infer<typeof listingFeeSettingsSchema>;

const bp = z.number().int().min(0).max(10000);
/** Whole tenge of the buyer's advance: at least 1 ₸, up to 100 million ₸. */
const advanceTenge = z.number().int().min(1).max(100_000_000);

/**
 * `platform_settings.pricing` (owner only), checked as a whole: rates in basis points, the advance in whole tenge
 * (docs/09 §3.1). A change applies to new publications only.
 */
export const pricingSettingsSchema = z
  .object({
    startPriceBp: z.number().int().min(1).max(10000),
    bidStepBp: z.number().int().min(1).max(10000),
    depositBp: bp,
    feeBp: bp,
    feeSelfAdsBp: bp,
    selfAdsEnabled: z.boolean(),
    depositMode: z.enum(DEPOSIT_MODES as unknown as ['FIXED', 'PERCENT']),
    depositFixedTenge: advanceTenge,
    depositFixedByCategory: z.record(z.enum(ASSET_CATEGORIES), advanceTenge),
    depositMaxBpOfStart: z.number().int().min(1).max(10000),
  })
  .strict();

/** Admin: waive the seller's entry fee of a lot that has not paid it yet. */
export const listingFeeWaiveSchema = z.object({ reason: z.string().trim().min(3).max(1000) });
