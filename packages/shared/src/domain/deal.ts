import { ceilDiv, tengeToTiyn } from './money';
import { defineMachine } from './state-machine';
import type { PostingInput } from './ledger';
import { penaltySplit, settleFee } from './pricing';

/** Sale after the auction (docs/01 §5). */
export const DEAL_STATUSES = [
  'AWAITING_SELLER',
  'SELLER_SILENT',
  'NOTARY_PENDING',
  'COMPLETION_PENDING',
  'BUYER_DEFAULT_REVIEW',
  'COMPLETED',
  'SELLER_REFUSED',
  'SELLER_BANNED_SILENCE',
  'BUYER_DEFAULTED',
] as const;
export type DealStatus = (typeof DEAL_STATUSES)[number];

export const dealMachine = defineMachine<DealStatus>('deal', {
  AWAITING_SELLER: ['NOTARY_PENDING', 'SELLER_SILENT', 'SELLER_REFUSED', 'SELLER_BANNED_SILENCE'],
  // The seller may still answer between 24 h and 72 h; at 72 h the ban is automatic.
  SELLER_SILENT: ['NOTARY_PENDING', 'SELLER_REFUSED', 'SELLER_BANNED_SILENCE'],
  NOTARY_PENDING: ['COMPLETION_PENDING', 'BUYER_DEFAULT_REVIEW'],
  // Admin decision: extend the term, confirm that the deal took place, or declare the buyer's default.
  BUYER_DEFAULT_REVIEW: ['NOTARY_PENDING', 'COMPLETION_PENDING', 'BUYER_DEFAULTED'],
  COMPLETION_PENDING: ['COMPLETED'],
  COMPLETED: [],
  SELLER_REFUSED: [],
  SELLER_BANNED_SILENCE: [],
  BUYER_DEFAULTED: [],
});

export const DEAL_CLOSED: readonly DealStatus[] = ['COMPLETED', 'SELLER_REFUSED', 'SELLER_BANNED_SILENCE', 'BUYER_DEFAULTED'];
/** Statuses in which the seller still owes an answer. */
export const DEAL_AWAITING_ANSWER: readonly DealStatus[] = ['AWAITING_SELLER', 'SELLER_SILENT'];
/** Statuses in which the parties may see each other's contacts (only after the seller agreed). */
export const DEAL_CONTACTS_OPEN: readonly DealStatus[] = ['NOTARY_PENDING', 'COMPLETION_PENDING', 'BUYER_DEFAULT_REVIEW', 'COMPLETED'];

export const BACKUP_OFFER_STATUSES = ['SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED'] as const;
export type BackupOfferStatus = (typeof BACKUP_OFFER_STATUSES)[number];
export const backupOfferMachine = defineMachine<BackupOfferStatus>('backupOffer', {
  SENT: ['ACCEPTED', 'DECLINED', 'EXPIRED'],
  ACCEPTED: [],
  DECLINED: [],
  EXPIRED: [],
});

export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export const approvalMachine = defineMachine<ApprovalStatus>('approval', {
  PENDING: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: [],
  REJECTED: [],
  CANCELLED: [],
});

export type DealTimerAction = 'SELLER_SILENT' | 'SELLER_BAN' | 'NOTARY_OVERDUE' | null;

/**
 * What the clock demands from a deal at `now` (docs/01 §5). The 72-hour ban wins over the 24-hour freeze
 * when both are due (the server was down). An answer is accepted strictly before `sellerBanAt`.
 */
export function dealDue(
  d: { status: DealStatus; sellerDeadlineAt: Date; sellerBanAt: Date; notaryDeadlineAt: Date | null },
  now: Date,
): DealTimerAction {
  if (d.status === 'AWAITING_SELLER' || d.status === 'SELLER_SILENT') {
    if (now >= d.sellerBanAt) return 'SELLER_BAN';
    if (d.status === 'AWAITING_SELLER' && now >= d.sellerDeadlineAt) return 'SELLER_SILENT';
    return null;
  }
  if (d.status === 'NOTARY_PENDING' && d.notaryDeadlineAt && now >= d.notaryDeadlineAt) return 'NOTARY_OVERDUE';
  return null;
}

/** May the seller still answer? Not after the ban moment, even if the ticker has not run yet. */
export function sellerMayAnswer(d: { status: DealStatus; sellerBanAt: Date }, now: Date): boolean {
  return (d.status === 'AWAITING_SELLER' || d.status === 'SELLER_SILENT') && now < d.sellerBanAt;
}

export const PENALTY_PERCENTS = [100, 50] as const;
export type PenaltyPercent = (typeof PENALTY_PERCENTS)[number];

/** Platform fee in tiyn for a fee rate fixed on the lot: ceil(price × bp) rounded up to whole tenge (docs/01 §3). */
export function dealFee(priceTenge: bigint, feeBp: number): bigint {
  if (priceTenge <= 0n) throw new Error('price must be positive');
  if (!Number.isInteger(feeBp) || feeBp < 0 || feeBp > 10000) throw new Error('feeBp out of range');
  return tengeToTiyn(ceilDiv(priceTenge * BigInt(feeBp), 10000n));
}

// ───────── Ledger entries of a deal (docs/03 «Типовые проводки») ─────────

/** Seller agreed: the winner's deposit moves to the seller's balance, frozen under the deal. */
export function depositToSellerPostings(buyerId: string, participationId: string, sellerId: string, dealId: string, amountTiyn: bigint): PostingInput[] {
  return [
    { account: { owner: 'USER', userId: buyerId, kind: 'FROZEN' }, amountTiyn: -amountTiyn, holdRef: participationId },
    { account: { owner: 'USER', userId: sellerId, kind: 'FROZEN' }, amountTiyn, holdRef: dealId },
  ];
}

/**
 * Completion (docs/08 §2.3), one `FEE_CHARGE` entry: the deposit (hold = deal) and the seller's entry fee
 * (hold = fee id) leave the frozen balance, the fee goes to the platform, the rest of both becomes available to the
 * seller; an uncovered fee is a seller debt. Without `listing` (no fee or a waived one) it is the MVP entry.
 */
export function completionPostings(
  sellerId: string,
  dealId: string,
  depositTiyn: bigint,
  feeTiyn: bigint,
  listing?: { feeId: string; amountTiyn: bigint },
): PostingInput[] {
  if (depositTiyn <= 0n) throw new Error('deposit must be positive');
  const listingTiyn = listing?.amountTiyn ?? 0n;
  const s = settleFee(depositTiyn, feeTiyn, listingTiyn);
  const out: PostingInput[] = [{ account: { owner: 'USER', userId: sellerId, kind: 'FROZEN' }, amountTiyn: -depositTiyn, holdRef: dealId }];
  if (listing && listingTiyn > 0n) out.push({ account: { owner: 'USER', userId: sellerId, kind: 'FROZEN' }, amountTiyn: -listingTiyn, holdRef: listing.feeId });
  if (feeTiyn > 0n) out.push({ account: { owner: 'PLATFORM', kind: 'PLATFORM_REVENUE' }, amountTiyn: feeTiyn });
  const released = s.sellerReleased + s.listingReturned;
  if (released > 0n) out.push({ account: { owner: 'USER', userId: sellerId, kind: 'AVAILABLE' }, amountTiyn: released });
  if (s.sellerDebt > 0n) out.push({ account: { owner: 'PLATFORM', kind: 'SELLER_FEE_DEBT' }, amountTiyn: -s.sellerDebt });
  return out;
}

/** The seller paid the fee debt outside the payment provider (at the notary, to the operator's bank account). */
export function feeDebtPaidPostings(debtTiyn: bigint): PostingInput[] {
  return [
    { account: { owner: 'EXTERNAL', kind: 'BANK_CLEARING' }, amountTiyn: -debtTiyn },
    { account: { owner: 'PLATFORM', kind: 'SELLER_FEE_DEBT' }, amountTiyn: debtTiyn },
  ];
}

/**
 * Buyer's default after the seller agreed: the deposit leaves the seller's frozen balance; the penalty is split,
 * the non-penalised part returns to the buyer's hold (and from there to the card by an ordinary refund).
 */
export function penaltyPostings(sellerId: string, dealId: string, buyerId: string, participationId: string, depositTiyn: bigint, percent: PenaltyPercent): PostingInput[] {
  if (depositTiyn <= 0n) throw new Error('deposit must be positive');
  const s = penaltySplit(depositTiyn, percent);
  const out: PostingInput[] = [{ account: { owner: 'USER', userId: sellerId, kind: 'FROZEN' }, amountTiyn: -depositTiyn, holdRef: dealId }];
  if (s.toSeller > 0n) out.push({ account: { owner: 'USER', userId: sellerId, kind: 'AVAILABLE' }, amountTiyn: s.toSeller });
  if (s.toPlatform > 0n) out.push({ account: { owner: 'PLATFORM', kind: 'PLATFORM_REVENUE' }, amountTiyn: s.toPlatform });
  if (s.refundToBuyer > 0n) out.push({ account: { owner: 'USER', userId: buyerId, kind: 'FROZEN' }, amountTiyn: s.refundToBuyer, holdRef: participationId });
  return out;
}
