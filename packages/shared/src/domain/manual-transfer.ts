import { DateTime } from 'luxon';
import { z } from 'zod';
import { BUSINESS_TZ } from './deadlines';
import { isValidKzIban } from './payout';
import { defineMachine } from './state-machine';

/**
 * Payment by bank requisites with a receipt («до ТОО», docs/09 §2). The payer transfers the money with the payment
 * code in the purpose, uploads the receipt, an administrator checks the bank statement and confirms or rejects.
 */
export const MANUAL_TRANSFER_STATUSES = [
  'AWAITING_RECEIPT',
  'ON_REVIEW',
  'CONFIRMED',
  'REJECTED',
  'EXPIRED',
  'CANCELLED',
  'FAILED_ATTEMPTS',
] as const;
export type ManualTransferStatus = (typeof MANUAL_TRANSFER_STATUSES)[number];

export const manualTransferMachine = defineMachine<ManualTransferStatus>('manual_transfer', {
  AWAITING_RECEIPT: ['ON_REVIEW', 'EXPIRED', 'CANCELLED'],
  ON_REVIEW: ['CONFIRMED', 'REJECTED'],
  // A rejected receipt may be sent again (up to the limit), or the payer gives up / pays from the balance instead.
  REJECTED: ['ON_REVIEW', 'FAILED_ATTEMPTS', 'EXPIRED', 'CANCELLED'],
  CONFIRMED: [],
  EXPIRED: [],
  CANCELLED: [],
  FAILED_ATTEMPTS: [],
});

/** Transfers that still wait for the payer or the administrator. */
export const MANUAL_TRANSFER_OPEN: readonly ManualTransferStatus[] = [
  'AWAITING_RECEIPT',
  'ON_REVIEW',
  'REJECTED',
];

/** Why an administrator rejects a receipt (plus free text for OTHER). */
export const TRANSFER_REJECT_REASONS = [
  'NOT_IN_STATEMENT',
  'WRONG_AMOUNT',
  'UNREADABLE',
  'WRONG_RECIPIENT',
  'OTHER',
] as const;
export type TransferRejectReason = (typeof TRANSFER_REJECT_REASONS)[number];

/** A payout an administrator sends by hand after two admins approved it (docs/09 §2.5). */
export const MANUAL_PAYOUT_STATUSES = ['TODO', 'SENT', 'FAILED'] as const;
export type ManualPayoutStatus = (typeof MANUAL_PAYOUT_STATUSES)[number];
export const manualPayoutMachine = defineMachine<ManualPayoutStatus>('manual_payout', {
  TODO: ['SENT', 'FAILED'],
  SENT: [],
  FAILED: [],
});

// ───────────────────────── settings ─────────────────────────

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** `platform_settings.manualPayments` (docs/09 §2.3). */
export interface ManualPaymentsSettings {
  /** Hours an administrator has to check a receipt (inside the work window, when there is one). */
  reviewHours: number;
  /** Almaty work window of the administrators; null = round the clock. */
  workHours: null | { from: string; to: string };
  /** No receipt this many hours after the payment page opened → the transfer expires. */
  awaitReceiptHours: number;
  /** Receipts per payment; after that many rejections the payment fails. */
  maxReceiptAttempts: number;
  /** Hours an administrator has to send an approved payout by hand. */
  payoutHours: number;
  /** The stop of applications waits for receipts on review, but not later than this many minutes before the start. */
  closeBookGraceMinutes: number;
}

export const DEFAULT_MANUAL_PAYMENTS: ManualPaymentsSettings = {
  reviewHours: 2,
  workHours: null,
  awaitReceiptHours: 24,
  maxReceiptAttempts: 3,
  payoutHours: 24,
  closeBookGraceMinutes: 30,
};

export const manualPaymentsSettingsSchema = z
  .object({
    reviewHours: z.number().int().min(1).max(72),
    workHours: z.object({ from: z.string().regex(HHMM), to: z.string().regex(HHMM) }).nullable(),
    awaitReceiptHours: z.number().int().min(1).max(168),
    maxReceiptAttempts: z.number().int().min(1).max(10),
    payoutHours: z.number().int().min(1).max(168),
    closeBookGraceMinutes: z
      .number()
      .int()
      .min(0)
      .max(24 * 60),
  })
  .refine((s) => !s.workHours || s.workHours.from < s.workHours.to, {
    message: 'WORK_HOURS_ORDER',
    path: ['workHours'],
  });

function atTime(day: DateTime, hhmm: string): DateTime {
  const [h, m] = hhmm.split(':').map(Number);
  return day.set({ hour: h, minute: m, second: 0, millisecond: 0 });
}

/**
 * When the check of a receipt sent at `submittedAt` is due: `reviewHours` of the administrators' working time. Outside
 * the Almaty window the count starts when it opens; what does not fit into the day moves to the next day's window.
 */
export function reviewDueAt(
  submittedAt: Date,
  s: Pick<ManualPaymentsSettings, 'reviewHours' | 'workHours'>,
): Date {
  if (!s.workHours) return new Date(submittedAt.getTime() + s.reviewHours * 3_600_000);
  let left = s.reviewHours * 60;
  let cursor: DateTime = DateTime.fromJSDate(submittedAt, { zone: BUSINESS_TZ });
  for (let guard = 0; guard < 400; guard++) {
    const day = cursor.startOf('day');
    const open = atTime(day, s.workHours.from);
    const close = atTime(day, s.workHours.to);
    if (cursor < open) cursor = open;
    if (cursor >= close) {
      cursor = atTime(day.plus({ days: 1 }), s.workHours.from);
      continue;
    }
    const avail = close.diff(cursor, 'minutes').minutes;
    if (left <= avail) return cursor.plus({ minutes: left }).toJSDate();
    left -= avail;
    cursor = atTime(day.plus({ days: 1 }), s.workHours.from);
  }
  throw new Error('reviewDueAt: work window too small');
}

/** The last moment a receipt for an auction advance is accepted: the stop of applications minus the review time. */
export function receiptDeadline(
  admissionClosesAt: Date,
  s: Pick<ManualPaymentsSettings, 'reviewHours'>,
): Date {
  return new Date(admissionClosesAt.getTime() - s.reviewHours * 3_600_000);
}

/**
 * Until when the next receipt is accepted: `awaitReceiptHours` from `from` (the page opened or the last rejection),
 * and for an advance never after the auction's receipt deadline.
 */
export function nextReceiptDeadline(
  from: Date,
  s: Pick<ManualPaymentsSettings, 'awaitReceiptHours'>,
  auctionDeadline: Date | null,
): Date {
  const own = new Date(from.getTime() + s.awaitReceiptHours * 3_600_000);
  return auctionDeadline && auctionDeadline < own ? auctionDeadline : own;
}

// ───────────────────────── payment code, agreement number ─────────────────────────

/** No look-alike characters: no 0/O, no 1/I. 32 symbols, so a byte maps to one without bias. */
export const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const REF_CODE_RE = /^JSO-[A-HJ-NP-Z2-9]{6}$/;

/** `JSO-7K4P2M` from six random bytes. Uniqueness is the database's job (unique index, retry). */
export function refCode(seed: Uint8Array): string {
  if (seed.length < 6) throw new Error('refCode needs 6 random bytes');
  let out = 'JSO-';
  for (let i = 0; i < 6; i++) out += REF_ALPHABET[seed[i]! % 32];
  return out;
}

/** Number of a deposit agreement: `СВ-2026-000123`. */
export function agreementNumber(year: number, seq: number | bigint): string {
  return `СВ-${year}-${String(seq).padStart(6, '0')}`;
}

/** The purpose of the transfer from the operator's template: `{code}` → the payment code. */
export function transferPurpose(template: string, code: string): string {
  return template.includes('{code}') ? template.replaceAll('{code}', code) : `${template} ${code}`.trim();
}

// ───────────────────────── amount in words (Russian) ─────────────────────────

const UNITS_M = ['', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
const UNITS_F = ['', 'одна', 'две', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
const TEENS = [
  'десять',
  'одиннадцать',
  'двенадцать',
  'тринадцать',
  'четырнадцать',
  'пятнадцать',
  'шестнадцать',
  'семнадцать',
  'восемнадцать',
  'девятнадцать',
];
const TENS = [
  '',
  '',
  'двадцать',
  'тридцать',
  'сорок',
  'пятьдесят',
  'шестьдесят',
  'семьдесят',
  'восемьдесят',
  'девяносто',
];
const HUNDREDS = [
  '',
  'сто',
  'двести',
  'триста',
  'четыреста',
  'пятьсот',
  'шестьсот',
  'семьсот',
  'восемьсот',
  'девятьсот',
];
const SCALES: Array<{ forms: [string, string, string]; female: boolean }> = [
  { forms: ['', '', ''], female: false },
  { forms: ['тысяча', 'тысячи', 'тысяч'], female: true },
  { forms: ['миллион', 'миллиона', 'миллионов'], female: false },
  { forms: ['миллиард', 'миллиарда', 'миллиардов'], female: false },
  { forms: ['триллион', 'триллиона', 'триллионов'], female: false },
];

/** Russian plural form index: 1 → 0 (один), 2–4 → 1, 0 and 5–20 → 2 (11–14 always 2). */
export function pluralRu(n: bigint | number): 0 | 1 | 2 {
  const v = BigInt(n) < 0n ? -BigInt(n) : BigInt(n);
  const mod100 = Number(v % 100n);
  const mod10 = Number(v % 10n);
  if (mod100 >= 11 && mod100 <= 14) return 2;
  if (mod10 === 1) return 0;
  if (mod10 >= 2 && mod10 <= 4) return 1;
  return 2;
}

function triad(n: number, female: boolean): string[] {
  const words: string[] = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) words.push(HUNDREDS[h]!);
  if (rest >= 10 && rest < 20) words.push(TEENS[rest - 10]!);
  else {
    const t = Math.floor(rest / 10);
    const u = rest % 10;
    if (t) words.push(TENS[t]!);
    if (u) words.push((female ? UNITS_F : UNITS_M)[u]!);
  }
  return words;
}

/** A whole non-negative number in Russian words: `21 000` → «двадцать одна тысяча». */
export function numberToWordsRu(value: bigint | number): string {
  let n = BigInt(value);
  if (n < 0n) throw new Error('numberToWordsRu: negative');
  if (n === 0n) return 'ноль';
  const groups: number[] = [];
  while (n > 0n) {
    groups.push(Number(n % 1000n));
    n /= 1000n;
  }
  if (groups.length > SCALES.length) throw new Error('numberToWordsRu: too large');
  const words: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i]!;
    if (g === 0) continue;
    const scale = SCALES[i]!;
    words.push(...triad(g, scale.female));
    if (i > 0) words.push(scale.forms[pluralRu(g)]);
  }
  return words.join(' ');
}

/** For the agreement: `30000000n` → «Триста тысяч тенге 00 тиын». */
export function amountInWordsRu(tiyn: bigint): string {
  if (tiyn < 0n) throw new Error('amountInWordsRu: negative');
  const words = numberToWordsRu(tiyn / 100n);
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} тенге ${String(tiyn % 100n).padStart(2, '0')} тиын`;
}

// ───────────────────────── requisites of the recipient ─────────────────────────

/** `operator_settings.paymentRequisites` (docs/09 §2.7). Changed only through a second administrator's approval. */
export const paymentRequisitesSchema = z.object({
  recipient: z.string().trim().min(2).max(200),
  iinBin: z
    .string()
    .trim()
    .regex(/^\d{12}$/),
  bank: z.string().trim().min(2).max(200),
  iban: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s/g, '').toUpperCase())
    .refine(isValidKzIban, { message: 'INVALID_IBAN' }),
  bik: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9]{8}([A-Z0-9]{3})?$/)),
  kbe: z
    .string()
    .trim()
    .regex(/^\d{2}$/),
  kaspiPhone: z
    .string()
    .trim()
    .regex(/^\+7\d{10}$/)
    .nullish(),
  purposeTemplate: z.string().trim().min(3).max(200),
  /** Demo requisites (seeded): the payment page says «демо, не переводите деньги». */
  demo: z.boolean().optional(),
});
export type PaymentRequisites = z.infer<typeof paymentRequisitesSchema>;

/** Placeholders `[…]` (seeds) count as «not filled»: payments by requisites stay closed (PAYMENT_REQUISITES_MISSING). */
export function requisitesFilled(r: unknown): r is PaymentRequisites {
  if (!r || typeof r !== 'object') return false;
  const v = r as Record<string, unknown>;
  for (const k of ['recipient', 'iinBin', 'bank', 'iban', 'bik', 'kbe', 'purposeTemplate']) {
    const s = v[k];
    if (typeof s !== 'string' || !s.trim() || s.includes('[')) return false;
  }
  return true;
}

// ───────────────────────── request schemas ─────────────────────────

const uuid = z.string().uuid();
const smsCode = z
  .string()
  .trim()
  .regex(/^\d{4,8}$/);
const bankRef = z.string().trim().min(3).max(64);

/** The payer uploads a receipt (file of kind RECEIPT) and the name the transfer was made from. */
export const receiptSubmitSchema = z.object({
  receiptFileId: uuid,
  payerName: z.string().trim().min(2).max(200),
});
/** «Подтвердить»: the money is seen in the bank statement; the bank operation number is unique. */
export const transferConfirmSchema = z.object({
  receivedTenge: z.coerce.number().int().positive().max(100_000_000_000),
  bankRef,
  seenInStatement: z.literal(true),
});
export const transferRejectSchema = z
  .object({ reason: z.enum(TRANSFER_REJECT_REASONS), note: z.string().trim().max(1000).optional() })
  .refine((v) => v.reason !== 'OTHER' || (v.note?.length ?? 0) >= 3, {
    message: 'NOTE_REQUIRED',
    path: ['note'],
  });
/** A payout sent by hand: the bank operation number and its confirmation (file of kind BANK_PROOF). */
export const manualOpSentSchema = z.object({ bankRef, proofFileId: uuid });
export const manualOpFailedSchema = z.object({ reason: z.string().trim().min(3).max(1000) });
/** Paying from the balance and accepting the terms by an SMS code (docs/09 §1.2, §2.5). */
export const payFromBalanceSchema = z.object({ code: smsCode });
export const termsCodeSchema = z.object({ code: smsCode });
/** «Выйти и вернуть аванс» of a postponed auction (docs/09 §3.7). */
export const exitParticipationSchema = z.object({ code: smsCode });
export const manualTransfersQuerySchema = z.object({
  status: z.enum([...MANUAL_TRANSFER_STATUSES, 'ALL']).default('ON_REVIEW'),
});
export const manualPayoutsQuerySchema = z.object({
  status: z.enum([...MANUAL_PAYOUT_STATUSES, 'ALL']).default('TODO'),
});
export const requisitesChangeSchema = z.object({
  requisites: paymentRequisitesSchema,
  code: smsCode,
  reason: z.string().trim().min(3).max(1000),
});
export const bankBalanceSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  balanceTenge: z.coerce.number().int().min(0).max(1_000_000_000_000),
});
