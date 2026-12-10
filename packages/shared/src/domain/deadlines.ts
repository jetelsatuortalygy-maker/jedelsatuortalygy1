import { DateTime } from 'luxon';

/** Business time zone. Storage is UTC; deadlines with calendar semantics are computed in Almaty. */
export const BUSINESS_TZ = 'Asia/Almaty';

export interface DeadlineParams {
  sellerAnswerHours: number; // 24
  sellerBanHours: number; // 72 from auction end
  notaryDays: number; // 10 calendar days («до ТОО», D28; the MVP had 5)
  quarantineMonths: number; // 6 calendar months
  backupOfferHours: number; // 24
  bidTimerSeconds: number; // 50 — never scaled
}

export const DEFAULT_DEADLINES: DeadlineParams = {
  sellerAnswerHours: 24,
  sellerBanHours: 72,
  notaryDays: 10,
  quarantineMonths: 6,
  backupOfferHours: 24,
  bidTimerSeconds: 50,
};

/**
 * Demo time scale: in demo mode deal deadlines can be compressed (e.g. 720 → 24h = 2 min).
 * The 50 s auction timer is never scaled.
 */
function scaled(ms: number, timeScale: number): number {
  if (!Number.isFinite(timeScale) || timeScale < 1) throw new Error('timeScale must be >= 1');
  return Math.round(ms / timeScale);
}

const HOUR = 3600_000;

export function addHours(from: Date, hours: number, timeScale = 1): Date {
  return new Date(from.getTime() + scaled(hours * HOUR, timeScale));
}

export function sellerAnswerDeadline(auctionEnd: Date, p = DEFAULT_DEADLINES, timeScale = 1): Date {
  return addHours(auctionEnd, p.sellerAnswerHours, timeScale);
}

export function sellerBanDeadline(auctionEnd: Date, p = DEFAULT_DEADLINES, timeScale = 1): Date {
  return addHours(auctionEnd, p.sellerBanHours, timeScale);
}

export function backupOfferDeadline(from: Date, p = DEFAULT_DEADLINES, timeScale = 1): Date {
  return addHours(from, p.backupOfferHours, timeScale);
}

/** +N calendar days in Almaty wall-clock time. */
export function addCalendarDays(from: Date, days: number, timeScale = 1): Date {
  if (timeScale !== 1) return new Date(from.getTime() + scaled(days * 24 * HOUR, timeScale));
  return DateTime.fromJSDate(from, { zone: BUSINESS_TZ }).plus({ days }).toUTC().toJSDate();
}

export function notaryDeadline(sellerAgreedAt: Date, p = DEFAULT_DEADLINES, timeScale = 1): Date {
  return addCalendarDays(sellerAgreedAt, p.notaryDays, timeScale);
}

/**
 * +N calendar months in Almaty; if the target month has no such day, the last day of the month is used
 * (31.08 + 6 months = 28.02 or 29.02). Quarantine is never time-scaled.
 */
export function addCalendarMonths(from: Date, months: number): Date {
  return DateTime.fromJSDate(from, { zone: BUSINESS_TZ }).plus({ months }).toUTC().toJSDate();
}

export function quarantineEnd(start: Date, p = DEFAULT_DEADLINES): Date {
  return addCalendarMonths(start, p.quarantineMonths);
}

export function bidDeadline(acceptedAt: Date, p = DEFAULT_DEADLINES): Date {
  return new Date(acceptedAt.getTime() + p.bidTimerSeconds * 1000);
}

/** Formats a UTC date for display in Almaty: `01.12.2026 15:00`. */
export function formatAlmaty(d: Date | string, withSeconds = false): string {
  const dt = DateTime.fromJSDate(typeof d === 'string' ? new Date(d) : d, { zone: BUSINESS_TZ });
  return dt.toFormat(withSeconds ? 'dd.LL.yyyy HH:mm:ss' : 'dd.LL.yyyy HH:mm');
}

/** `<input type="datetime-local">` value (Almaty wall time, `2026-12-05T15:00`) → UTC Date. Null if invalid. */
export function almatyInputToDate(value: string): Date | null {
  const dt = DateTime.fromISO(value, { zone: BUSINESS_TZ });
  return dt.isValid ? dt.toJSDate() : null;
}

/** UTC Date → `<input type="datetime-local">` value in Almaty wall time. */
export function dateToAlmatyInput(d: Date | string): string {
  return DateTime.fromJSDate(typeof d === 'string' ? new Date(d) : d, { zone: BUSINESS_TZ }).toFormat(
    "yyyy-LL-dd'T'HH:mm",
  );
}

/** Countdown parts until `target` (never negative). */
export function countdown(
  target: Date | string,
  nowMs: number,
): { totalMs: number; days: number; hours: number; minutes: number; seconds: number } {
  const totalMs = Math.max(0, new Date(target).getTime() - nowMs);
  const s = Math.floor(totalMs / 1000);
  return {
    totalMs,
    days: Math.floor(s / 86400),
    hours: Math.floor((s % 86400) / 3600),
    minutes: Math.floor((s % 3600) / 60),
    seconds: s % 60,
  };
}
