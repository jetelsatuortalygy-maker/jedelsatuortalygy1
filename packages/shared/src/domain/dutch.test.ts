import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  dutchDiscountBp,
  dutchLevelAt,
  dutchLevelPrice,
  dutchLevels,
  dutchPriceAt,
  minDutchMs,
  publicationSchedule,
  defaultSessionStart,
  DEFAULT_STOP_LEAD_MS,
  MIN_ADMISSION_WINDOW_MS,
  type DutchSchedule,
} from './dutch';
import { startPrice, DEFAULT_PRICING } from './pricing';

const T0 = new Date('2026-12-10T10:00:00.000Z');
const at = (ms: number) => new Date(T0.getTime() + ms);
const HOUR = 3_600_000;
// 48 levels over 48 minutes: one level per minute.
const sched: DutchSchedule = { baseTenge: 30_000_000n, startPriceTenge: 15_900_000n, steps: 47, dutchStartsAt: T0, admissionClosesAt: at(48 * 60_000) };

describe('dutch levels', () => {
  it('base 30 000 000 → 30 000 000, 29 700 000, …, 15 900 000 (1% of the base per step)', () => {
    const levels = dutchLevels(sched, 5300);
    expect(levels).toHaveLength(48);
    expect(levels[0]).toBe(30_000_000n);
    expect(levels[1]).toBe(29_700_000n);
    expect(levels[2]).toBe(29_400_000n);
    expect(levels[46]).toBe(16_200_000n);
    expect(levels[47]).toBe(15_900_000n);
    for (let k = 1; k < levels.length; k++) expect(levels[k - 1]! - levels[k]!).toBe(300_000n);
  });

  it('a base that is not a multiple of 100 is rounded up to a tenge and ends exactly at the start price', () => {
    const base = 31_234_567n;
    const start = startPrice(base, DEFAULT_PRICING);
    const s = { baseTenge: base, startPriceTenge: start, steps: 47 };
    expect(dutchLevelPrice(s, 0, 5300)).toBe(base);
    expect(dutchLevelPrice(s, 1, 5300)).toBe(30_922_222n); // ceil(31 234 567 × 0.99)
    expect(dutchLevelPrice(s, 47, 5300)).toBe(start);
    expect(start).toBe(16_554_321n);
  });

  it('never goes up, never below the start price, for any base, steps and rate', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 300_000n, max: 100_000_000_000n }), fc.integer({ min: 1, max: 200 }), fc.integer({ min: 1, max: 10000 }), (base, steps, bp) => {
        const start = startPrice(base, { ...DEFAULT_PRICING, startPriceBp: bp });
        const levels = dutchLevels({ baseTenge: base, startPriceTenge: start, steps }, bp);
        expect(levels[0]).toBe(base);
        expect(levels[steps]).toBe(start);
        for (let k = 1; k <= steps; k++) {
          expect(levels[k]! <= levels[k - 1]!).toBe(true);
          expect(levels[k]! >= start).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('clamps the level number and never shows a price under a (larger) stored start price', () => {
    expect(dutchLevelPrice(sched, -3, 5300)).toBe(30_000_000n);
    expect(dutchLevelPrice(sched, 99, 5300)).toBe(15_900_000n);
    expect(dutchLevelPrice(sched, 2.7, 5300)).toBe(29_400_000n);
    expect(dutchLevelPrice({ ...sched, startPriceTenge: 20_000_000n }, 46, 5300)).toBe(20_000_000n);
  });

  it('discount in basis points rounds half up', () => {
    expect(dutchDiscountBp(1, 47, 5300)).toBe(100);
    expect(dutchDiscountBp(47, 47, 5300)).toBe(4700);
    expect(dutchDiscountBp(1, 3, 5000)).toBe(1667); // 1666.67
    expect(dutchDiscountBp(1, 4, 5002)).toBe(1250); // 1249.5 → 1250
    expect(dutchDiscountBp(-1, 47, 5300)).toBe(0);
  });

  it('refuses nonsense input', () => {
    expect(() => dutchLevelPrice({ ...sched, steps: 0 }, 1, 5300)).toThrow();
    expect(() => dutchLevelPrice({ ...sched, steps: 1.5 }, 1, 5300)).toThrow();
    expect(() => dutchLevelPrice({ ...sched, startPriceTenge: 0n }, 1, 5300)).toThrow();
    expect(() => dutchLevelPrice({ ...sched, baseTenge: 0n }, 1, 5300)).toThrow();
    expect(() => dutchLevelPrice({ ...sched, startPriceTenge: 31_000_000n }, 1, 5300)).toThrow();
    expect(() => dutchDiscountBp(1, 47, 0)).toThrow();
    expect(() => dutchDiscountBp(1, 47, 10001)).toThrow();
    expect(() => dutchDiscountBp(1, 47, 53.5)).toThrow();
    expect(() => dutchLevels({ ...sched, steps: -1 }, 5300)).toThrow();
    expect(() => dutchLevelAt({ ...sched, admissionClosesAt: T0 }, T0)).toThrow();
    expect(() => dutchLevelAt({ ...sched, steps: 0 }, T0)).toThrow();
    expect(() => minDutchMs(0)).toThrow();
  });
});

describe('dutch level by time', () => {
  it('0 before the start and at the start, steps at and after the stop', () => {
    expect(dutchLevelAt(sched, at(-5000))).toBe(0);
    expect(dutchLevelAt(sched, T0)).toBe(0);
    expect(dutchLevelAt(sched, at(48 * 60_000))).toBe(47);
    expect(dutchLevelAt(sched, at(49 * 60_000))).toBe(47);
  });

  it('a moment exactly on a border belongs to the new level', () => {
    expect(dutchLevelAt(sched, at(60_000 - 1))).toBe(0);
    expect(dutchLevelAt(sched, at(60_000))).toBe(1);
    expect(dutchLevelAt(sched, at(47 * 60_000 - 1))).toBe(46);
    expect(dutchLevelAt(sched, at(47 * 60_000))).toBe(47); // the minimum holds a whole piece too
  });

  it('a duration not divisible by steps + 1: borders are rounded up to the millisecond', () => {
    const s = { ...sched, steps: 2, admissionClosesAt: at(1000) }; // pieces of 333.33 ms
    expect(dutchLevelAt(s, at(333))).toBe(0);
    expect(dutchLevelAt(s, at(334))).toBe(1);
    expect(dutchLevelAt(s, at(666))).toBe(1);
    expect(dutchLevelAt(s, at(667))).toBe(2);
    expect(dutchPriceAt(s, at(0), 5300).nextDropAt).toEqual(at(334));
    expect(dutchPriceAt(s, at(334), 5300).nextDropAt).toEqual(at(667));
  });

  it('price, next drop and discount at a moment; no next drop on the last level', () => {
    expect(dutchPriceAt(sched, at(-1), 5300)).toEqual({ level: 0, priceTenge: 30_000_000n, nextDropAt: at(60_000), discountBp: 0 });
    expect(dutchPriceAt(sched, at(90_000), 5300)).toEqual({ level: 1, priceTenge: 29_700_000n, nextDropAt: at(120_000), discountBp: 100 });
    expect(dutchPriceAt(sched, at(47 * 60_000 + 5), 5300)).toEqual({ level: 47, priceTenge: 15_900_000n, nextDropAt: null, discountBp: 4700 });
    expect(dutchPriceAt(sched, at(10 * HOUR), 5300).nextDropAt).toBeNull();
  });

  it('a long descent (12 hours to 3 days) keeps integer precision', () => {
    const s = { ...sched, admissionClosesAt: at(3 * 24 * HOUR) };
    const piece = (3 * 24 * HOUR) / 48; // 1.5 h
    expect(dutchLevelAt(s, at(piece * 10))).toBe(10);
    expect(dutchLevelAt(s, at(piece * 10 - 1))).toBe(9);
    expect(dutchPriceAt(s, at(piece * 10), 5300).priceTenge).toBe(27_000_000n);
  });
});

describe('publication schedule', () => {
  const d = { dutchEnabled: true, dutchSteps: 47, admissionStopHours: 12 };
  const starts = at(48 * HOUR);
  const fbd = at(48 * HOUR + 30 * 60_000);

  it('defaults: stop 12 h before the session, the descent from now', () => {
    expect(publicationSchedule({ startsAt: starts, firstBidDeadlineAt: fbd }, T0, d)).toEqual({ ok: true, admissionClosesAt: at(36 * HOUR), dutchStartsAt: T0, dutchSteps: 47 });
  });

  it('without the descent; a session sooner than 12 h: the stop is a minute from now but never after the start', () => {
    expect(publicationSchedule({ startsAt: starts, firstBidDeadlineAt: fbd, dutch: { enabled: false } }, T0, d)).toEqual({ ok: true, admissionClosesAt: at(36 * HOUR), dutchStartsAt: null, dutchSteps: null });
    expect(publicationSchedule({ startsAt: at(HOUR), firstBidDeadlineAt: at(2 * HOUR) }, T0, { ...d, dutchEnabled: false })).toEqual({
      ok: true,
      admissionClosesAt: at(MIN_ADMISSION_WINDOW_MS),
      dutchStartsAt: null,
      dutchSteps: null,
    });
    expect(publicationSchedule({ startsAt: at(30_000), firstBidDeadlineAt: at(90_000), dutch: { enabled: false } }, T0, d)).toMatchObject({ ok: true, admissionClosesAt: at(30_000) });
    // MVP-like: applications until the start
    expect(publicationSchedule({ startsAt: starts, firstBidDeadlineAt: fbd, admissionClosesAt: starts, dutch: { enabled: false } }, T0, d)).toMatchObject({ ok: true, admissionClosesAt: starts });
  });

  it('a descent starting later; a start in the past means now', () => {
    expect(publicationSchedule({ startsAt: starts, firstBidDeadlineAt: fbd, dutch: { enabled: true, startsAt: at(HOUR) } }, T0, d)).toMatchObject({ dutchStartsAt: at(HOUR) });
    expect(publicationSchedule({ startsAt: starts, firstBidDeadlineAt: fbd, dutch: { enabled: true, startsAt: at(-HOUR) } }, T0, d)).toMatchObject({ dutchStartsAt: T0 });
  });

  it('refuses a broken schedule', () => {
    expect(publicationSchedule({ startsAt: T0, firstBidDeadlineAt: fbd }, T0, d)).toEqual({ ok: false, code: 'START_IN_PAST', field: 'startsAt' });
    expect(publicationSchedule({ startsAt: starts, firstBidDeadlineAt: starts }, T0, d)).toEqual({ ok: false, code: 'INVALID_SCHEDULE', field: 'firstBidDeadlineAt' });
    expect(publicationSchedule({ startsAt: starts, firstBidDeadlineAt: fbd, admissionClosesAt: T0 }, T0, d)).toMatchObject({ ok: false, field: 'admissionClosesAt' });
    expect(publicationSchedule({ startsAt: starts, firstBidDeadlineAt: fbd, admissionClosesAt: at(48 * HOUR + 1) }, T0, d)).toMatchObject({ ok: false, field: 'admissionClosesAt' });
    // the descent must hold every level at least a second: 48 s for 47 steps
    expect(publicationSchedule({ startsAt: starts, firstBidDeadlineAt: fbd, admissionClosesAt: at(47_999) }, T0, d)).toEqual({ ok: false, code: 'INVALID_SCHEDULE', field: 'dutch.startsAt' });
    expect(publicationSchedule({ startsAt: starts, firstBidDeadlineAt: fbd, admissionClosesAt: at(48_000) }, T0, d)).toMatchObject({ ok: true });
    expect(publicationSchedule({ startsAt: starts, firstBidDeadlineAt: fbd, dutch: { enabled: true, startsAt: at(36 * HOUR) } }, T0, d)).toMatchObject({ ok: false, code: 'INVALID_SCHEDULE' });
    expect(publicationSchedule({ startsAt: at(30_000), firstBidDeadlineAt: at(90_000) }, T0, d)).toMatchObject({ ok: false, field: 'dutch.startsAt' });
  });
});

describe('default session of the publication form', () => {
  const day = Date.UTC(2026, 11, 7); // 07.12.2026 00:00 UTC
  const stops = [0, 1, 12, 13, 24, 36, 48, 72, 168];

  it('is valid at any time of day and with any stop of applications: the form never opens with a broken schedule', () => {
    for (const hours of stops)
      for (let m = 0; m < 24 * 60; m += 5) {
        const now = new Date(day + m * 60_000);
        const s = defaultSessionStart(now, hours);
        // 15:00 Almaty, in the future, the stop at least two hours ahead
        expect(s.getUTCHours()).toBe(10);
        expect(s.getUTCMinutes()).toBe(0);
        const stop = new Date(s.getTime() - hours * 3_600_000);
        expect(stop.getTime()).toBeGreaterThanOrEqual(now.getTime() + DEFAULT_STOP_LEAD_MS);
        // exactly what the form sends: the stop and the first-bid window, the descent from now
        const r = publicationSchedule(
          { startsAt: s, firstBidDeadlineAt: new Date(s.getTime() + 30 * 60_000), admissionClosesAt: stop, dutch: { enabled: true } },
          now,
          { dutchEnabled: true, dutchSteps: 200, admissionStopHours: hours },
        );
        expect(r, `${now.toISOString()} stop ${hours} h`).toMatchObject({ ok: true });
        // and not a day later than needed: either the first candidate or the day before it would stop too soon
        const first = new Date(now.getTime() + 86_400_000);
        first.setUTCHours(10, 0, 0, 0);
        const dayEarlier = s.getTime() - 86_400_000;
        expect(s.getTime() === first.getTime() || dayEarlier - hours * 3_600_000 < now.getTime() + DEFAULT_STOP_LEAD_MS).toBe(true);
      }
  });

  it('daytime with the 12 h stop: tomorrow 15:00; late in the evening: the day after', () => {
    // 11:00 Almaty → tomorrow 15:00, stop at 03:00
    expect(defaultSessionStart(new Date(Date.UTC(2026, 11, 7, 6)), 12)).toEqual(new Date(Date.UTC(2026, 11, 8, 10)));
    // 23:30 Almaty (18:30 UTC): tomorrow 15:00 would stop applications at 03:00 — 3.5 h away, still fine
    expect(defaultSessionStart(new Date(Date.UTC(2026, 11, 7, 18, 30)), 12)).toEqual(new Date(Date.UTC(2026, 11, 8, 10)));
    // 02:30 Almaty (21:30 UTC the day before): «tomorrow» in UTC is today 15:00 Almaty, its stop is in 30 min — one more day
    expect(defaultSessionStart(new Date(Date.UTC(2026, 11, 6, 21, 30)), 12)).toEqual(new Date(Date.UTC(2026, 11, 8, 10)));
    // a stop of a week moves the session a week ahead
    expect(defaultSessionStart(new Date(Date.UTC(2026, 11, 7, 6)), 168)).toEqual(new Date(Date.UTC(2026, 11, 14, 10)));
  });
});

describe('frozen descent after a postponement (docs/09 §3.7)', () => {
  it('holds the frozen level: no next drop, never back up, never restarted', () => {
    const frozen: DutchSchedule = { ...sched, admissionClosesAt: at(7 * 24 * HOUR + 48 * 60_000), frozen: { at: at(48 * 60_000), level: 47 } };
    for (const t of [at(-1), T0, at(48 * 60_000), at(3 * 24 * HOUR), at(8 * 24 * HOUR)]) {
      expect(dutchPriceAt(frozen, t, 5300)).toEqual({ level: 47, priceTenge: 15_900_000n, nextDropAt: null, discountBp: 4700 });
    }
    // without the freeze the moved stop would put the price back up to level 0
    expect(dutchLevelAt({ ...frozen, frozen: null }, at(48 * 60_000))).toBe(0);
  });

  it('an admin postponement in the middle of the descent keeps that level until the new stop', () => {
    const mid: DutchSchedule = { ...sched, admissionClosesAt: at(2 * 24 * HOUR), frozen: { at: at(20 * 60_000), level: 20 } };
    expect(dutchPriceAt(mid, at(20 * 60_000), 5300)).toMatchObject({ level: 20, priceTenge: 24_000_000n, nextDropAt: null });
    expect(dutchPriceAt(mid, at(2 * 24 * HOUR), 5300).level).toBe(20);
  });

  it('a level outside 0…steps is clamped', () => {
    expect(dutchLevelAt({ ...sched, frozen: { at: T0, level: 99 } }, T0)).toBe(47);
    expect(dutchLevelAt({ ...sched, frozen: { at: T0, level: -3 } }, T0)).toBe(0);
  });
});
