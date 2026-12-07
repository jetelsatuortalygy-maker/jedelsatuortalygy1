import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { DEFAULT_PRICING, deposit, fee, nextBid, penaltySplit, settleFee, startPrice } from './pricing';
import { ceilDiv, formatTenge, formatTiyn, tengeToTiyn, tiynToTenge } from './money';

describe('pricing (docs/01 examples)', () => {
  it('start price is 53% of base rounded up', () => {
    expect(startPrice(30_000_000n)).toBe(15_900_000n);
    expect(startPrice(1n)).toBe(1n); // 0.53 → 1
    expect(startPrice(33_333_333n)).toBe(17_666_667n); // 17 666 666.49 → up
  });

  it('bid ladder 15 900 000 → 16 377 000 → 16 868 310 → 17 374 360', () => {
    const steps = [15_900_000n];
    for (let i = 0; i < 3; i++) steps.push(nextBid(steps[steps.length - 1]));
    expect(steps).toEqual([15_900_000n, 16_377_000n, 16_868_310n, 17_374_360n]);
  });

  it('deposit is 10% of start price in tiyn, rounded up to tenge', () => {
    expect(deposit(15_900_000n)).toBe(159_000_000n); // 1 590 000 ₸
    expect(deposit(15_900_001n)).toBe(tengeToTiyn(1_590_001n));
  });

  it('fee 5% / 2% rounded up to tenge (2% only with the hidden option switched on, D19)', () => {
    expect(fee(16_868_310n, false)).toBe(tengeToTiyn(843_416n));
    expect(fee(16_868_310n, true, { ...DEFAULT_PRICING, selfAdsEnabled: true })).toBe(tengeToTiyn(337_367n)); // 337 366.2 → 337 367
  });

  it('example: seller receives 746 584 ₸, buyer pays 15 278 310 ₸ at notary', () => {
    const dep = deposit(startPrice(30_000_000n));
    const s = settleFee(dep, fee(16_868_310n, false));
    expect(tiynToTenge(s.sellerReleased)).toBe(746_584n);
    expect(s.sellerDebt).toBe(0n);
    expect(16_868_310n - tiynToTenge(dep)).toBe(15_278_310n);
  });

  it('fee larger than deposit → whole deposit to fee, rest is seller debt', () => {
    const dep = deposit(15_900_000n); // 1 590 000
    const f = fee(40_000_000n, false); // 2 000 000
    const s = settleFee(dep, f);
    expect(s.feeFromDeposit).toBe(dep);
    expect(s.sellerReleased).toBe(0n);
    expect(s.sellerDebt).toBe(tengeToTiyn(410_000n));
  });

  it('penalty split 100% and 50%, odd tiyn to seller', () => {
    expect(penaltySplit(159_000_000n, 100)).toEqual({
      penalty: 159_000_000n,
      toSeller: 79_500_000n,
      toPlatform: 79_500_000n,
      refundToBuyer: 0n,
    });
    expect(penaltySplit(159_000_000n, 50)).toEqual({
      penalty: 79_500_000n,
      toSeller: 39_750_000n,
      toPlatform: 39_750_000n,
      refundToBuyer: 79_500_000n,
    });
    expect(penaltySplit(101n, 100)).toEqual({
      penalty: 101n,
      toSeller: 51n,
      toPlatform: 50n,
      refundToBuyer: 0n,
    });
  });

  it('rejects invalid input', () => {
    expect(() => startPrice(0n)).toThrow();
    expect(() => nextBid(-1n)).toThrow();
    expect(() => penaltySplit(100n, 30 as 50)).toThrow();
    expect(() => ceilDiv(1n, 0n)).toThrow();
    expect(() => tiynToTenge(150n)).toThrow();
  });

  it('properties: penalty split always sums to deposit; fee settlement conserves money', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 13n }),
        fc.constantFrom(100 as const, 50 as const),
        (d, pct) => {
          const s = penaltySplit(d, pct);
          return (
            s.toSeller + s.toPlatform + s.refundToBuyer === d &&
            s.toSeller >= s.toPlatform &&
            s.refundToBuyer >= 0n
          );
        },
      ),
    );
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 13n }),
        fc.bigInt({ min: 0n, max: 10n ** 13n }),
        (d, f) => {
          const s = settleFee(d, f);
          return s.feeFromDeposit + s.sellerReleased === d && s.feeFromDeposit + s.sellerDebt === f;
        },
      ),
    );
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: 10n ** 11n }), (c) => {
        const n = nextBid(c);
        return n > c && n * 100n >= c * 103n && (n - 1n) * 100n < c * 103n;
      }),
    );
  });

  it('formats money', () => {
    expect(formatTenge(15_900_000n)).toBe('15 900 000 ₸');
    expect(formatTiyn(159_000_050n)).toBe('1 590 000,50 ₸');
    expect(formatTiyn(-100n)).toBe('−1 ₸');
  });
});
