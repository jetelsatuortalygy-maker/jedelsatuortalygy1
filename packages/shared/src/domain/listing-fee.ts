import { ceilDiv, tengeToTiyn } from './money';
import { defineMachine } from './state-machine';
import type { AssetCategory } from './assets';
import type { PostingInput } from './ledger';

/**
 * Seller's entry fee (docs/08 §2, D18). Paid before moderation, frozen on the seller's balance under the fee id,
 * counted towards the 5% fee when the deal completes, kept when the seller refuses, returned when the sale did not
 * happen through no fault of the seller.
 */
export const LISTING_FEE_STATUSES = ['PENDING', 'PAID', 'WAIVED', 'APPLIED', 'REFUNDED', 'FORFEITED', 'TRANSFERRED'] as const;
export type ListingFeeStatus = (typeof LISTING_FEE_STATUSES)[number];

/**
 * PENDING → REFUNDED: money arrived but cannot be accepted (the lot is closed, the seller is banned).
 * PENDING → WAIVED: an administrator waives a fee that is not paid yet (S103).
 */
export const listingFeeMachine = defineMachine<ListingFeeStatus>('listingFee', {
  PENDING: ['PAID', 'REFUNDED', 'WAIVED'],
  PAID: ['APPLIED', 'REFUNDED', 'FORFEITED', 'TRANSFERRED'],
  WAIVED: [],
  APPLIED: [],
  REFUNDED: [],
  FORFEITED: [],
  TRANSFERRED: [],
});

/** The lot may go to moderation and be published. */
export const LISTING_FEE_OK: readonly ListingFeeStatus[] = ['PAID', 'WAIVED'];
/** Rows that belong to the lot's current cycle: at most one per lot (partial unique index). */
export const LISTING_FEE_ACTIVE: readonly ListingFeeStatus[] = ['PENDING', 'PAID', 'WAIVED', 'APPLIED', 'FORFEITED'];

/** Why a fee is not required (`listing_fees.waive_reason` for rows created by the system). */
export const LISTING_FEE_WAIVE_REASONS = ['LEGACY', 'DISABLED', 'BANK'] as const;

/** `platform_settings.listingFee`. Amounts are whole tenge (plain numbers in settings, tiyn in money). */
export interface ListingFeeSettings {
  enabled: boolean;
  defaultTenge: number;
  /** A special amount for a category (`lots.category`); absent → `defaultTenge`. */
  byCategory: Partial<Record<AssetCategory, number>>;
  /** Share of a kept fee that goes to the winner when the seller refuses (basis points; 5000 = 50%). */
  refusalToBuyerBp: number;
  /** Banks do not pay the fee (the check itself arrives in stage 12). */
  exemptBanks: boolean;
  /** «До ТОО» (docs/09 §3.2): `false` — a lot withdrawn at the seller's request gets the guarantee deposit back. */
  keepOnSellerWithdrawal: boolean;
  /** The seller refused or was silent after the auction: kept and split with the winner (Dias, 10.12.2026). */
  forfeitOnRefusal: boolean;
}

export const DEFAULT_LISTING_FEE: ListingFeeSettings = {
  enabled: true,
  defaultTenge: 500_000,
  byCategory: { VEHICLE: 150_000 },
  refusalToBuyerBp: 5000,
  exemptBanks: true,
  keepOnSellerWithdrawal: false,
  forfeitOnRefusal: true,
};

/**
 * A published lot withdrawn at the seller's request (docs/09 §3.2). `REFUND` — the deposit goes back and the admin
 * gets no choice; `KEEP` — the MVP rule (kept by the platform unless the admin decides otherwise).
 */
export function withdrawalOutcome(s: Pick<ListingFeeSettings, 'keepOnSellerWithdrawal'>): 'REFUND' | 'KEEP' {
  return s.keepOnSellerWithdrawal ? 'KEEP' : 'REFUND';
}

/** The seller refused or was silent after the auction: kept and split with the winner, or returned. */
export function refusalOutcome(s: Pick<ListingFeeSettings, 'forfeitOnRefusal'>): 'FORFEIT_SPLIT' | 'REFUND' {
  return s.forfeitOnRefusal ? 'FORFEIT_SPLIT' : 'REFUND';
}

function assertTenge(v: number): void {
  if (!Number.isSafeInteger(v) || v < 0) throw new Error(`listing fee must be a whole non-negative number of tenge: ${v}`);
}

/** The fee for a new payment of a lot of this category, in tiyn; 0 when the fee is switched off. */
export function listingFeeAmountTiyn(category: AssetCategory, s: ListingFeeSettings): bigint {
  if (!s.enabled) return 0n;
  const tenge = s.byCategory[category] ?? s.defaultTenge;
  assertTenge(tenge);
  return tengeToTiyn(BigInt(tenge));
}

/** Split of a kept fee on the seller's refusal: the buyer's share is rounded up (in their favour); the sum is exact. */
export function forfeitSplit(amountTiyn: bigint, toBuyerBp: number): { toBuyer: bigint; toPlatform: bigint } {
  if (amountTiyn < 0n) throw new Error('amount must be non-negative');
  if (!Number.isInteger(toBuyerBp) || toBuyerBp < 0 || toBuyerBp > 10000) throw new Error('toBuyerBp out of range');
  const toBuyer = ceilDiv(amountTiyn * BigInt(toBuyerBp), 10000n);
  return { toBuyer, toPlatform: amountTiyn - toBuyer };
}

// ───────── ledger entries (guide stage 10 §3) ─────────

function positive(amountTiyn: bigint): void {
  if (amountTiyn <= 0n) throw new Error('amount must be positive');
}

/** Paid by card: the money appears at the provider and is frozen for the seller under the fee. */
export function listingFeeInPostings(sellerId: string, feeId: string, amountTiyn: bigint): PostingInput[] {
  positive(amountTiyn);
  return [
    { account: { owner: 'EXTERNAL', kind: 'PSP_CLEARING' }, amountTiyn: -amountTiyn },
    { account: { owner: 'USER', userId: sellerId, kind: 'FROZEN' }, amountTiyn, holdRef: feeId },
  ];
}

/** Returned to the same card: the hold is released and the money leaves the provider. */
export function listingFeeRefundPostings(sellerId: string, feeId: string, amountTiyn: bigint): PostingInput[] {
  positive(amountTiyn);
  return [
    { account: { owner: 'USER', userId: sellerId, kind: 'FROZEN' }, amountTiyn: -amountTiyn, holdRef: feeId },
    { account: { owner: 'EXTERNAL', kind: 'PSP_CLEARING' }, amountTiyn },
  ];
}

/**
 * Kept fee. Withdrawal at the seller's request: everything to the platform (`buyer` absent). Seller's refusal or
 * silence: `forfeitSplit` between the winner's available balance and the platform.
 */
export function listingFeeForfeitPostings(
  sellerId: string,
  feeId: string,
  amountTiyn: bigint,
  buyer?: { userId: string; toBuyerBp: number },
): PostingInput[] {
  positive(amountTiyn);
  const split = buyer ? forfeitSplit(amountTiyn, buyer.toBuyerBp) : { toBuyer: 0n, toPlatform: amountTiyn };
  const out: PostingInput[] = [{ account: { owner: 'USER', userId: sellerId, kind: 'FROZEN' }, amountTiyn: -amountTiyn, holdRef: feeId }];
  if (buyer && split.toBuyer > 0n) out.push({ account: { owner: 'USER', userId: buyer.userId, kind: 'AVAILABLE' }, amountTiyn: split.toBuyer });
  if (split.toPlatform > 0n) out.push({ account: { owner: 'PLATFORM', kind: 'PLATFORM_REVENUE' }, amountTiyn: split.toPlatform });
  return out;
}

/** Re-listing after the winner's default: the frozen fee moves to the new lot's fee. */
export function listingFeeTransferPostings(sellerId: string, fromFeeId: string, toFeeId: string, amountTiyn: bigint): PostingInput[] {
  positive(amountTiyn);
  if (fromFeeId === toFeeId) throw new Error('transfer needs two different fees');
  return [
    { account: { owner: 'USER', userId: sellerId, kind: 'FROZEN' }, amountTiyn: -amountTiyn, holdRef: fromFeeId },
    { account: { owner: 'USER', userId: sellerId, kind: 'FROZEN' }, amountTiyn, holdRef: toFeeId },
  ];
}
