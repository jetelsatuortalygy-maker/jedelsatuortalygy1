import { ceilDiv } from './money';

/**
 * «Спуск» (Dutch Down, docs/08 §3.2): before the live session the price goes down in steps from the base price
 * (100%) to the start price (53%). The price is a pure function of time — it is never written to the database on
 * each step. This file is the ONLY place where it is computed: the server (every fix of the price) and the browser
 * (the price on the screen) call the same functions. Integer arithmetic only (bigint, milliseconds).
 */
export interface DutchSchedule {
  baseTenge: bigint;
  startPriceTenge: bigint;
  /** Number of drops; there are `steps + 1` levels (0 … steps). */
  steps: number;
  dutchStartsAt: Date;
  admissionClosesAt: Date;
  /**
   * The descent stopped by a postponement (docs/09 §3.7): the level reached at `at` (by the schedule of that moment)
   * holds until the new stop of applications. The price never goes back up and never restarts.
   */
  frozen?: { at: Date; level: number } | null;
}

export interface DutchPrice {
  /** 0 = base price, `steps` = start price. */
  level: number;
  priceTenge: bigint;
  /** When the price drops next; null on the last level. */
  nextDropAt: Date | null;
  /** Discount from the base price in basis points (100 = 1%). */
  discountBp: number;
}

const BP = 10000n;

function assertSteps(steps: number): void {
  if (!Number.isInteger(steps) || steps < 1) throw new Error('Dutch steps must be a positive integer');
}

function assertBp(startPriceBp: number): void {
  if (!Number.isInteger(startPriceBp) || startPriceBp <= 0 || startPriceBp > 10000) throw new Error('startPriceBp must be in 1…10000');
}

/** round(k × (10000 − startPriceBp) / steps), half up, as an integer number of basis points. */
export function dutchDiscountBp(k: number, steps: number, startPriceBp: number): number {
  assertSteps(steps);
  assertBp(startPriceBp);
  const level = Math.min(Math.max(Math.trunc(k), 0), steps);
  const diff = BigInt(10000 - startPriceBp);
  const s = BigInt(steps);
  return Number((2n * BigInt(level) * diff + s) / (2n * s));
}

/**
 * Price of level `k`: ceil(base × (10000 − round(k × (10000 − startPriceBp) / steps)) / 10000). Level 0 is the base
 * price, the last level is exactly the start price; the sequence never goes up and never below the start price.
 */
export function dutchLevelPrice(s: Pick<DutchSchedule, 'baseTenge' | 'startPriceTenge' | 'steps'>, k: number, startPriceBp: number): bigint {
  assertSteps(s.steps);
  if (s.baseTenge <= 0n || s.startPriceTenge <= 0n || s.startPriceTenge > s.baseTenge) throw new Error('Dutch prices must satisfy 0 < start ≤ base');
  const level = Math.min(Math.max(Math.trunc(k), 0), s.steps);
  if (level === s.steps) return s.startPriceTenge;
  const price = ceilDiv(s.baseTenge * (BP - BigInt(dutchDiscountBp(level, s.steps, startPriceBp))), BP);
  return price < s.startPriceTenge ? s.startPriceTenge : price;
}

/** Every level from the base price down to the start price (`steps + 1` values). */
export function dutchLevels(s: Pick<DutchSchedule, 'baseTenge' | 'startPriceTenge' | 'steps'>, startPriceBp: number): bigint[] {
  assertSteps(s.steps);
  return Array.from({ length: s.steps + 1 }, (_, k) => dutchLevelPrice(s, k, startPriceBp));
}

function span(s: DutchSchedule): bigint {
  const total = BigInt(s.admissionClosesAt.getTime() - s.dutchStartsAt.getTime());
  if (total <= 0n) throw new Error('The descent must end after it starts');
  return total;
}

/** First moment of level `k`: start + ceil(k × (close − start) / (steps + 1)). */
function levelStartsAt(s: DutchSchedule, k: number): Date {
  const total = span(s);
  return new Date(s.dutchStartsAt.getTime() + Number(ceilDiv(BigInt(k) * total, BigInt(s.steps + 1))));
}

/**
 * Level at a moment. The time between the start of the descent and the stop of applications is cut into
 * `steps + 1` equal pieces; each level, the last one included, holds one piece. A moment exactly on a border
 * belongs to the new level. Before the start: 0; at or after the stop: `steps`.
 */
export function dutchLevelAt(s: DutchSchedule, now: Date): number {
  assertSteps(s.steps);
  if (s.frozen) return Math.min(Math.max(Math.trunc(s.frozen.level), 0), s.steps);
  const total = span(s);
  const passed = BigInt(now.getTime() - s.dutchStartsAt.getTime());
  if (passed <= 0n) return 0;
  if (passed >= total) return s.steps;
  const level = Number((passed * BigInt(s.steps + 1)) / total);
  return Math.min(level, s.steps);
}

/** Everything the screen and the server need about the descent at a moment. */
export function dutchPriceAt(s: DutchSchedule, now: Date, startPriceBp: number): DutchPrice {
  const level = dutchLevelAt(s, now);
  return {
    level,
    priceTenge: dutchLevelPrice(s, level, startPriceBp),
    nextDropAt: level < s.steps && !s.frozen ? levelStartsAt(s, level + 1) : null,
    discountBp: dutchDiscountBp(level, s.steps, startPriceBp),
  };
}

/** Shortest descent the schedule allows: one second per level. */
export function minDutchMs(steps: number): number {
  assertSteps(steps);
  return (steps + 1) * 1000;
}

export interface ScheduleInput {
  startsAt: Date;
  firstBidDeadlineAt: Date;
  admissionClosesAt?: Date;
  dutch?: { enabled: boolean; startsAt?: Date };
}

export interface ScheduleDefaults {
  dutchEnabled: boolean;
  dutchSteps: number;
  admissionStopHours: number;
}

export type ResolvedSchedule =
  | { ok: true; admissionClosesAt: Date; dutchStartsAt: Date | null; dutchSteps: number | null }
  | { ok: false; code: 'START_IN_PAST' | 'INVALID_SCHEDULE'; field: string };

/** The stop of applications is never set closer than this to the moment of publication by default. */
export const MIN_ADMISSION_WINDOW_MS = 60_000;

/**
 * The schedule of a publication (docs/08 §3.1) with the defaults filled in: stop of applications
 * `startsAt − admissionStopHours` (but not earlier than a minute from now and not later than the start), the descent
 * from `settings.dutchEnabled`, its start «now» (a moment in the past means «now» too). Checks
 * `now < admissionClosesAt ≤ startsAt < firstBidDeadlineAt` and, with the descent, at least one second per level.
 */
export function publicationSchedule(input: ScheduleInput, now: Date, d: ScheduleDefaults): ResolvedSchedule {
  const t = now.getTime();
  const starts = input.startsAt.getTime();
  if (starts <= t) return { ok: false, code: 'START_IN_PAST', field: 'startsAt' };
  if (input.firstBidDeadlineAt.getTime() <= starts) return { ok: false, code: 'INVALID_SCHEDULE', field: 'firstBidDeadlineAt' };
  const close = input.admissionClosesAt
    ? input.admissionClosesAt.getTime()
    : Math.min(starts, Math.max(starts - d.admissionStopHours * 3_600_000, t + MIN_ADMISSION_WINDOW_MS));
  if (close <= t || close > starts) return { ok: false, code: 'INVALID_SCHEDULE', field: 'admissionClosesAt' };
  const enabled = input.dutch?.enabled ?? d.dutchEnabled;
  if (!enabled) return { ok: true, admissionClosesAt: new Date(close), dutchStartsAt: null, dutchSteps: null };
  const dutchStart = Math.max(input.dutch?.startsAt?.getTime() ?? t, t);
  if (close - dutchStart < minDutchMs(d.dutchSteps)) return { ok: false, code: 'INVALID_SCHEDULE', field: 'dutch.startsAt' };
  return { ok: true, admissionClosesAt: new Date(close), dutchStartsAt: new Date(dutchStart), dutchSteps: d.dutchSteps };
}

/** The default stop of applications in the publication form stays at least this far ahead of «now». */
export const DEFAULT_STOP_LEAD_MS = 2 * 3_600_000;

/**
 * Default session start of the publication form: 15:00 Almaty (10:00 UTC) on the UTC date of `now + 24 h`, moved a
 * day further while the stop of applications (`admissionStopHours` before the session) would be
 * less than two hours away. So the proposed schedule passes `publicationSchedule` at any time of day and with any
 * stop the owner sets (0–168 h).
 */
export function defaultSessionStart(now: Date, admissionStopHours: number): Date {
  const s = new Date(now.getTime() + 86_400_000);
  s.setUTCHours(10, 0, 0, 0);
  while (s.getTime() - admissionStopHours * 3_600_000 < now.getTime() + DEFAULT_STOP_LEAD_MS) s.setUTCDate(s.getUTCDate() + 1);
  return s;
}
