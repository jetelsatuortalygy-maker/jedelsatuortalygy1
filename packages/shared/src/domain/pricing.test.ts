import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  DEFAULT_PRICING,
  deposit,
  depositFor,
  fee,
  nextBid,
  penaltySplit,
  sellerSettlementView,
  settleFee,
  startPrice,
  type PricingParams,
} from './pricing';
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

describe('advance «до ТОО» (docs/09 §3.1, AT51)', () => {
  const percent: PricingParams = { ...DEFAULT_PRICING, depositMode: 'PERCENT' };

  it('fixed 300 000 ₸ by default, 100 000 ₸ for cars', () => {
    expect(depositFor('APARTMENT', 15_900_000n)).toBe(tengeToTiyn(300_000n));
    expect(depositFor('LAND', 53_000_000n)).toBe(tengeToTiyn(300_000n));
    expect(depositFor('VEHICLE', 5_300_000n)).toBe(tengeToTiyn(100_000n));
  });

  it('never more than 50% of the start price, rounded up to tenge', () => {
    expect(depositFor('APARTMENT', 400_000n)).toBe(tengeToTiyn(200_000n));
    expect(depositFor('VEHICLE', 150_001n)).toBe(tengeToTiyn(75_001n)); // 75 000.5 → up
    expect(depositFor('APARTMENT', 1n)).toBe(tengeToTiyn(1n));
  });

  it('equality boundary: the cap equal to the fixed sum gives the fixed sum', () => {
    expect(depositFor('APARTMENT', 600_000n)).toBe(tengeToTiyn(300_000n));
    expect(depositFor('APARTMENT', 599_999n)).toBe(tengeToTiyn(300_000n)); // 299 999.5 → 300 000
    expect(depositFor('APARTMENT', 599_998n)).toBe(tengeToTiyn(299_999n));
    expect(depositFor('VEHICLE', 200_000n)).toBe(tengeToTiyn(100_000n));
  });

  it('a category without its own sum falls back to the default one; the owner may change both', () => {
    const p: PricingParams = { ...DEFAULT_PRICING, depositFixedTenge: 250_000, depositFixedByCategory: { LAND: 500_000 } };
    expect(depositFor('APARTMENT', 15_900_000n, p)).toBe(tengeToTiyn(250_000n));
    expect(depositFor('VEHICLE', 15_900_000n, p)).toBe(tengeToTiyn(250_000n));
    expect(depositFor('LAND', 15_900_000n, p)).toBe(tengeToTiyn(500_000n));
    expect(depositFor('APARTMENT', 15_900_000n, { ...p, depositFixedTenge: 0 })).toBe(tengeToTiyn(1n));
  });

  it('PERCENT keeps the MVP numbers', () => {
    expect(depositFor('APARTMENT', 15_900_000n, percent)).toBe(deposit(15_900_000n));
    expect(depositFor('VEHICLE', 15_900_001n, percent)).toBe(tengeToTiyn(1_590_001n));
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: 10n ** 11n }), (s) => depositFor('BUSINESS', s, percent) === deposit(s)),
    );
  });

  it('rejects a non-positive start', () => {
    expect(() => depositFor('APARTMENT', 0n)).toThrow();
    expect(() => depositFor('APARTMENT', 0n, percent)).toThrow();
  });

  it('property: 1 ₸ ≤ advance ≤ fixed sum and ≤ ceil(start / 2)', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: 10n ** 11n }), (s) => {
        const a = tiynToTenge(depositFor('APARTMENT', s));
        return a >= 1n && a <= 300_000n && a <= ceilDiv(s, 2n);
      }),
    );
  });
});

describe('seller settlement «взнос + аванс − комиссия» (docs/09 §3.4, AT52)', () => {
  it('example 1: 20 000 000 ₸ → fee 1 000 000, deposit 500 000 + advance 300 000, debt 200 000', () => {
    const f = fee(20_000_000n, false);
    const v = sellerSettlementView(settleFee(tengeToTiyn(300_000n), f, tengeToTiyn(500_000n)));
    expect(v).toEqual({
      listingTiyn: tengeToTiyn(500_000n),
      advanceTiyn: tengeToTiyn(300_000n),
      feeTiyn: tengeToTiyn(1_000_000n),
      toSellerTiyn: 0n,
      debtTiyn: tengeToTiyn(200_000n),
    });
  });

  it('example 2: a car for 2 000 000 ₸ → fee 100 000 from 150 000; seller gets 50 000 + 100 000', () => {
    const f = fee(2_000_000n, false);
    const v = sellerSettlementView(settleFee(tengeToTiyn(100_000n), f, tengeToTiyn(150_000n)));
    expect(v).toEqual({
      listingTiyn: tengeToTiyn(150_000n),
      advanceTiyn: tengeToTiyn(100_000n),
      feeTiyn: tengeToTiyn(100_000n),
      toSellerTiyn: tengeToTiyn(150_000n),
      debtTiyn: 0n,
    });
  });

  it('fee between the deposit and deposit + advance: the rest of the advance goes to the seller', () => {
    const v = sellerSettlementView(settleFee(tengeToTiyn(300_000n), tengeToTiyn(600_000n), tengeToTiyn(500_000n)));
    expect(v.toSellerTiyn).toBe(tengeToTiyn(200_000n));
    expect(v.debtTiyn).toBe(0n);
  });

  it('property: deposit + advance − fee = to seller − debt, to the tiyn', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 12n }),
        fc.bigInt({ min: 0n, max: 10n ** 12n }),
        fc.bigInt({ min: 0n, max: 10n ** 12n }),
        (d, f, l) => {
          const v = sellerSettlementView(settleFee(d, f, l));
          return (
            v.listingTiyn === l &&
            v.advanceTiyn === d &&
            v.listingTiyn + v.advanceTiyn - v.feeTiyn === v.toSellerTiyn - v.debtTiyn &&
            (v.toSellerTiyn === 0n || v.debtTiyn === 0n)
          );
        },
      ),
    );
  });
});
