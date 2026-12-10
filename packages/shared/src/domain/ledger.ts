/**
 * Double-entry ledger rules (docs/03 «Деньги»). Amounts are signed tiyn: a positive posting increases
 * what the platform owes to the account owner (or its revenue), a negative one decreases it.
 * `PSP_CLEARING` mirrors the money physically held at the payment provider, so it is negative
 * while user deposits are on the platform. `BANK_CLEARING` is money received on the operator's bank account
 * outside the provider (a seller paying the fee debt at the notary).
 */
export const ACCOUNT_KINDS = ['AVAILABLE', 'FROZEN', 'PLATFORM_REVENUE', 'PSP_CLEARING', 'BANK_CLEARING', 'SELLER_FEE_DEBT'] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export const ENTRY_TYPES = [
  'DEPOSIT_IN',
  'DEPOSIT_REFUND',
  'DEPOSIT_TO_SELLER',
  'FEE_CHARGE',
  'PENALTY_SPLIT',
  'PAYOUT_HOLD',
  'PAYOUT_RELEASE',
  'PAYOUT',
  'ADJUSTMENT',
  // stage 10: the seller's entry fee (its offset against the fee is part of FEE_CHARGE)
  'LISTING_FEE_IN',
  'LISTING_FEE_REFUND',
  'LISTING_FEE_FORFEIT',
  'LISTING_FEE_TRANSFER',
  // stage 15 («до ТОО», docs/09 §2.5): payments by transfer are refunded to the balance; the balance pays for lots
  'DEPOSIT_REFUND_TO_BALANCE',
  'LISTING_FEE_REFUND_TO_BALANCE',
  'DEPOSIT_FROM_BALANCE',
  'LISTING_FEE_FROM_BALANCE',
] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];

export type AccountRef =
  | { owner: 'USER'; userId: string; kind: 'AVAILABLE' | 'FROZEN' }
  | { owner: 'PLATFORM'; kind: 'PLATFORM_REVENUE' | 'SELLER_FEE_DEBT' }
  | { owner: 'EXTERNAL'; kind: 'PSP_CLEARING' | 'BANK_CLEARING' };

export interface PostingInput {
  account: AccountRef;
  amountTiyn: bigint;
  /** Participation, deal, payout or listing fee id; required for FROZEN accounts and forbidden elsewhere. */
  holdRef?: string;
}

export class LedgerRuleError extends Error {
  constructor(public readonly rule: string) {
    super(`Ledger rule violated: ${rule}`);
  }
}

export const NIL_UUID = '00000000-0000-0000-0000-000000000000';

export function accountKey(a: AccountRef): string {
  return `${a.owner}:${a.owner === 'USER' ? a.userId : NIL_UUID}:${a.kind}`;
}

/** Accounts whose balance (and every separate hold) may never become negative. */
export function mustStayNonNegative(kind: AccountKind): boolean {
  return kind === 'AVAILABLE' || kind === 'FROZEN' || kind === 'PLATFORM_REVENUE';
}

/** Checks a journal entry before it touches the database. Throws LedgerRuleError. */
export function validatePostings(postings: readonly PostingInput[]): void {
  if (postings.length < 2) throw new LedgerRuleError('AT_LEAST_TWO_POSTINGS');
  let sum = 0n;
  for (const p of postings) {
    if (typeof p.amountTiyn !== 'bigint') throw new LedgerRuleError('AMOUNT_NOT_BIGINT');
    if (p.amountTiyn === 0n) throw new LedgerRuleError('ZERO_POSTING');
    if (p.account.kind === 'FROZEN' && !p.holdRef) throw new LedgerRuleError('HOLD_REF_REQUIRED');
    if (p.account.kind !== 'FROZEN' && p.holdRef) throw new LedgerRuleError('HOLD_REF_FORBIDDEN');
    sum += p.amountTiyn;
  }
  if (sum !== 0n) throw new LedgerRuleError('SUM_NOT_ZERO');
}

/** Deposit paid by card: money appears at the provider and is frozen for the buyer under this participation. */
export function depositInPostings(userId: string, participationId: string, amountTiyn: bigint): PostingInput[] {
  return [
    { account: { owner: 'EXTERNAL', kind: 'PSP_CLEARING' }, amountTiyn: -amountTiyn },
    { account: { owner: 'USER', userId, kind: 'FROZEN' }, amountTiyn, holdRef: participationId },
  ];
}

/** Deposit returned to the same card: the hold is released and the money leaves the provider. */
export function depositRefundPostings(userId: string, participationId: string, amountTiyn: bigint): PostingInput[] {
  return [
    { account: { owner: 'USER', userId, kind: 'FROZEN' }, amountTiyn: -amountTiyn, holdRef: participationId },
    { account: { owner: 'EXTERNAL', kind: 'PSP_CLEARING' }, amountTiyn },
  ];
}

function positiveAmount(amountTiyn: bigint): void {
  if (amountTiyn <= 0n) throw new LedgerRuleError('AMOUNT_NOT_POSITIVE');
}

/**
 * Stage 15 (docs/09 §2.5): a payment accepted by transfer (or from the balance) goes back to the user's available
 * balance, not to the bank: the hold under the lot (participation or seller's fee) is released to AVAILABLE.
 */
export function refundToBalancePostings(userId: string, holdRef: string, amountTiyn: bigint): PostingInput[] {
  positiveAmount(amountTiyn);
  return [
    { account: { owner: 'USER', userId, kind: 'FROZEN' }, amountTiyn: -amountTiyn, holdRef },
    { account: { owner: 'USER', userId, kind: 'AVAILABLE' }, amountTiyn },
  ];
}

/** Paying for a lot from the available balance: the money is frozen under the participation or the fee at once. */
export function payFromBalancePostings(userId: string, holdRef: string, amountTiyn: bigint): PostingInput[] {
  positiveAmount(amountTiyn);
  return [
    { account: { owner: 'USER', userId, kind: 'AVAILABLE' }, amountTiyn: -amountTiyn },
    { account: { owner: 'USER', userId, kind: 'FROZEN' }, amountTiyn, holdRef },
  ];
}

/** Payment providers whose money stays on the operator's account: their refunds go to the balance (docs/09 §2.5). */
export const BALANCE_REFUND_PROVIDERS = ['manual', 'balance'] as const;

/** Where a refund of a payment goes: to the user's balance (transfer, balance) or back to the card (simulator, Freedom Pay). */
export function refundDestination(provider: string): 'BALANCE' | 'SOURCE' {
  return (BALANCE_REFUND_PROVIDERS as readonly string[]).includes(provider) ? 'BALANCE' : 'SOURCE';
}
