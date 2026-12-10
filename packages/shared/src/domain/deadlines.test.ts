import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DEADLINES,
  addCalendarDays,
  bidDeadline,
  formatAlmaty,
  notaryDeadline,
  quarantineEnd,
  sellerAnswerDeadline,
  sellerBanDeadline,
} from './deadlines';

// Almaty is UTC+5 (no DST since 2024).
const almaty = (iso: string) => new Date(`${iso}+05:00`);

describe('deadlines', () => {
  it('seller: +24h answer, +72h ban from auction end', () => {
    const end = new Date('2026-12-01T10:00:00Z');
    expect(sellerAnswerDeadline(end).toISOString()).toBe('2026-12-02T10:00:00.000Z');
    expect(sellerBanDeadline(end).toISOString()).toBe('2026-12-04T10:00:00.000Z');
  });

  it('demo time scale compresses deal deadlines only', () => {
    const end = new Date('2026-12-01T10:00:00Z');
    expect(sellerAnswerDeadline(end, undefined, 720).getTime() - end.getTime()).toBe(120_000);
    expect(bidDeadline(end).getTime() - end.getTime()).toBe(50_000);
    expect(() => sellerAnswerDeadline(end, undefined, 0)).toThrow();
  });

  it('notary: +10 calendar days in Almaty («до ТОО», D28)', () => {
    expect(notaryDeadline(almaty('2026-12-28T23:30:00')).toISOString()).toBe(
      almaty('2027-01-07T23:30:00').toISOString(),
    );
    expect(notaryDeadline(almaty('2026-12-28T23:30:00'), { ...DEFAULT_DEADLINES, notaryDays: 5 }).toISOString()).toBe(
      almaty('2027-01-02T23:30:00').toISOString(),
    );
    expect(addCalendarDays(almaty('2026-02-27T12:00:00'), 2).toISOString()).toBe(
      almaty('2026-03-01T12:00:00').toISOString(),
    );
  });

  it('quarantine: 6 months with last-day-of-month rule', () => {
    expect(formatAlmaty(quarantineEnd(almaty('2026-08-31T10:00:00')))).toBe('28.02.2027 10:00');
    expect(formatAlmaty(quarantineEnd(almaty('2027-08-31T10:00:00')))).toBe('29.02.2028 10:00');
    expect(formatAlmaty(quarantineEnd(almaty('2026-12-01T00:30:00')))).toBe('01.06.2027 00:30');
  });

  it('formats Almaty time', () => {
    expect(formatAlmaty('2026-12-01T10:00:00Z')).toBe('01.12.2026 15:00');
  });
});

describe('Almaty input helpers', () => {
  it('round-trips wall time in Asia/Almaty (UTC+5)', async () => {
    const { almatyInputToDate, dateToAlmatyInput, countdown } = await import('./deadlines');
    const d = almatyInputToDate('2026-12-05T15:00')!;
    expect(d.toISOString()).toBe('2026-12-05T10:00:00.000Z');
    expect(dateToAlmatyInput(d)).toBe('2026-12-05T15:00');
    expect(almatyInputToDate('nope')).toBeNull();
    expect(countdown(d, d.getTime() - 90_061_000)).toMatchObject({
      days: 1,
      hours: 1,
      minutes: 1,
      seconds: 1,
    });
    expect(countdown(d, d.getTime() + 5000).totalMs).toBe(0);
  });
});
