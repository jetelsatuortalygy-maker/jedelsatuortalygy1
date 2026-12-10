import { defineMachine } from './state-machine';
import type { PostingInput } from './ledger';

/** Withdrawal of the seller's available balance (docs/06 §1, §4). */
export const PAYOUT_STATUSES = ['AWAITING_APPROVAL', 'APPROVED', 'SENT', 'FAILED', 'REJECTED', 'CANCELLED'] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

export const payoutMachine = defineMachine<PayoutStatus>('payout', {
  AWAITING_APPROVAL: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['SENT', 'FAILED'],
  SENT: [],
  FAILED: [],
  REJECTED: [],
  CANCELLED: [],
});
/** Statuses in which the money is still frozen under the payout. */
export const PAYOUT_HOLDING: readonly PayoutStatus[] = ['AWAITING_APPROVAL', 'APPROVED'];

export const REQUISITE_TYPES = ['CARD', 'IBAN'] as const;
export type RequisiteType = (typeof REQUISITE_TYPES)[number];

export const DISPUTE_STATUSES = ['OPEN', 'IN_REVIEW', 'RESOLVED'] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];
export const disputeMachine = defineMachine<DisputeStatus>('dispute', {
  OPEN: ['IN_REVIEW', 'RESOLVED'],
  IN_REVIEW: ['RESOLVED'],
  RESOLVED: [],
});

export const APPROVAL_ACTIONS = ['PAYOUT', 'PENALTY', 'UNBAN', 'MANUAL_ADJUSTMENT', 'REFUND_OVERRIDE', 'PAYMENT_REQUISITES_CHANGE'] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];

/** Card number check (Luhn). Digits only, 16–19 long. */
export function isValidCardNumber(value: string): boolean {
  if (!/^\d{16,19}$/.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < value.length; i++) {
    let d = value.charCodeAt(value.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** Kazakhstan IBAN: `KZ` + 2 check digits + 16 alphanumerics, ISO 13616 mod-97 check. */
export function isValidKzIban(value: string): boolean {
  if (!/^KZ\d{2}[0-9A-Z]{16}$/.test(value)) return false;
  const rearranged = value.slice(4) + value.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const n = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of n) rem = (rem * 10 + (digit.charCodeAt(0) - 48)) % 97;
  }
  return rem === 1;
}

export function normalizeRequisite(type: RequisiteType, raw: string): string | null {
  const v = raw.replace(/[\s-]/g, '').toUpperCase();
  if (type === 'CARD') return isValidCardNumber(v) ? v : null;
  return isValidKzIban(v) ? v : null;
}

/** What may be shown and logged: `4400 43** **** 1234`, `KZ86 **** **** **** 0178`. */
export function maskRequisite(type: RequisiteType, value: string): string {
  if (type === 'CARD') return `${value.slice(0, 4)} ${value.slice(4, 6)}** **** ${value.slice(-4)}`;
  return `${value.slice(0, 4)} **** **** **** ${value.slice(-4)}`;
}

/** Until when withdrawals stay closed after a sensitive change; the later of the two limits wins. */
export function payoutBlockUntil(current: Date | null, now: Date, hours: number): Date | null {
  if (hours <= 0) return current;
  const next = new Date(now.getTime() + hours * 3_600_000);
  return current && current > next ? current : next;
}

export function payoutBlocked(until: Date | null, now: Date): boolean {
  return !!until && until > now;
}

// ───────── Ledger entries of a payout ─────────

const positive = (amountTiyn: bigint) => {
  if (amountTiyn <= 0n) throw new Error('payout amount must be positive');
};

/** Request: the amount leaves the available balance and is frozen under the payout. */
export function payoutHoldPostings(userId: string, payoutId: string, amountTiyn: bigint): PostingInput[] {
  positive(amountTiyn);
  return [
    { account: { owner: 'USER', userId, kind: 'AVAILABLE' }, amountTiyn: -amountTiyn },
    { account: { owner: 'USER', userId, kind: 'FROZEN' }, amountTiyn, holdRef: payoutId },
  ];
}

/** Rejected, cancelled or declined by the bank: the money is available again. */
export function payoutReleasePostings(userId: string, payoutId: string, amountTiyn: bigint): PostingInput[] {
  positive(amountTiyn);
  return [
    { account: { owner: 'USER', userId, kind: 'FROZEN' }, amountTiyn: -amountTiyn, holdRef: payoutId },
    { account: { owner: 'USER', userId, kind: 'AVAILABLE' }, amountTiyn },
  ];
}

/** The bank confirmed the transfer: the money leaves the platform through the provider. */
export function payoutSentPostings(userId: string, payoutId: string, amountTiyn: bigint): PostingInput[] {
  positive(amountTiyn);
  return [
    { account: { owner: 'USER', userId, kind: 'FROZEN' }, amountTiyn: -amountTiyn, holdRef: payoutId },
    { account: { owner: 'EXTERNAL', kind: 'PSP_CLEARING' }, amountTiyn },
  ];
}

/**
 * Manual correction approved by two admins: a positive amount credits the user's available balance from the
 * platform's revenue, a negative one takes it back.
 */
export function adjustmentPostings(userId: string, amountTiyn: bigint): PostingInput[] {
  if (amountTiyn === 0n) throw new Error('adjustment must not be zero');
  return [
    { account: { owner: 'USER', userId, kind: 'AVAILABLE' }, amountTiyn },
    { account: { owner: 'PLATFORM', kind: 'PLATFORM_REVENUE' }, amountTiyn: -amountTiyn },
  ];
}
