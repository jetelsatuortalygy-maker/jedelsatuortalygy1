import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  refusalOutcome,
  withdrawalOutcome,
  DEFAULT_LISTING_FEE,
  LISTING_FEE_ACTIVE,
  LISTING_FEE_OK,
  LISTING_FEE_STATUSES,
  forfeitSplit,
  listingFeeAmountTiyn,
  listingFeeForfeitPostings,
  listingFeeInPostings,
  listingFeeMachine,
  listingFeeRefundPostings,
  listingFeeTransferPostings,
} from './listing-fee';
import { validatePostings } from './ledger';
import { completionPostings, dealFee } from './deal';
import { DEFAULT_PRICING, effectiveSelfAdvertising, fee, feeBp, settleFee } from './pricing';
import { tengeToTiyn, tiynToTenge } from './money';

const L = tengeToTiyn(500_000n);

describe('listing fee: state machine', () => {
  it('pays, then ends in exactly one outcome', () => {
    expect(listingFeeMachine.can('PENDING', 'PAID')).toBe(true);
    for (const to of ['APPLIED', 'REFUNDED', 'FORFEITED', 'TRANSFERRED'] as const) expect(listingFeeMachine.can('PAID', to)).toBe(true);
    expect(listingFeeMachine.can('PENDING', 'REFUNDED')).toBe(true); // money came but cannot be accepted
    expect(listingFeeMachine.can('PENDING', 'WAIVED')).toBe(true); // admin waives an unpaid fee
  });
  it('forbids everything else', () => {
    expect(() => listingFeeMachine.assertTransition('PAID', 'WAIVED')).toThrow();
    expect(() => listingFeeMachine.assertTransition('PENDING', 'APPLIED')).toThrow();
    expect(() => listingFeeMachine.assertTransition('REFUNDED', 'PAID')).toThrow();
    for (const s of ['WAIVED', 'APPLIED', 'REFUNDED', 'FORFEITED', 'TRANSFERRED'] as const) expect(listingFeeMachine.isTerminal(s)).toBe(true);
    expect(listingFeeMachine.isTerminal('PAID')).toBe(false);
  });
  it('OK and active sets', () => {
    expect(LISTING_FEE_OK).toEqual(['PAID', 'WAIVED']);
    // REFUNDED and TRANSFERRED free the lot: the seller may pay again / the new lot carries the fee.
    expect(LISTING_FEE_STATUSES.filter((s) => !LISTING_FEE_ACTIVE.includes(s))).toEqual(['REFUNDED', 'TRANSFERRED']);
  });
});

describe('listing fee: amount', () => {
  it('500 000 ₸ by default, 150 000 ₸ for a car (A10)', () => {
    expect(listingFeeAmountTiyn('APARTMENT', DEFAULT_LISTING_FEE)).toBe(L);
    expect(listingFeeAmountTiyn('VEHICLE', DEFAULT_LISTING_FEE)).toBe(tengeToTiyn(150_000n));
    expect(listingFeeAmountTiyn('DEBT', { ...DEFAULT_LISTING_FEE, byCategory: { DEBT: 0 } })).toBe(0n);
  });
  it('0 when switched off', () => {
    expect(listingFeeAmountTiyn('APARTMENT', { ...DEFAULT_LISTING_FEE, enabled: false })).toBe(0n);
  });
  it('refuses broken settings', () => {
    expect(() => listingFeeAmountTiyn('APARTMENT', { ...DEFAULT_LISTING_FEE, defaultTenge: -1 })).toThrow();
    expect(() => listingFeeAmountTiyn('APARTMENT', { ...DEFAULT_LISTING_FEE, defaultTenge: 1.5 })).toThrow();
  });
});

describe('listing fee: split on the seller’s refusal (A12)', () => {
  it('50/50 of 500 000 ₸', () => {
    expect(forfeitSplit(L, 5000)).toEqual({ toBuyer: tengeToTiyn(250_000n), toPlatform: tengeToTiyn(250_000n) });
  });
  it('rounds up in the buyer’s favour; the sum is exact', () => {
    expect(forfeitSplit(101n, 5000)).toEqual({ toBuyer: 51n, toPlatform: 50n });
    expect(forfeitSplit(L, 0)).toEqual({ toBuyer: 0n, toPlatform: L });
    expect(forfeitSplit(L, 10000)).toEqual({ toBuyer: L, toPlatform: 0n });
    expect(forfeitSplit(0n, 5000)).toEqual({ toBuyer: 0n, toPlatform: 0n });
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 13n }), fc.integer({ min: 0, max: 10000 }), (a, bp) => {
        const s = forfeitSplit(a, bp);
        return s.toBuyer + s.toPlatform === a && s.toBuyer >= 0n && s.toPlatform >= 0n && s.toBuyer * 10000n >= a * BigInt(bp);
      }),
    );
  });
  it('refuses nonsense', () => {
    expect(() => forfeitSplit(-1n, 5000)).toThrow();
    expect(() => forfeitSplit(L, 10001)).toThrow();
    expect(() => forfeitSplit(L, -1)).toThrow();
    expect(() => forfeitSplit(L, 0.5)).toThrow();
  });
});

describe('listing fee: ledger entries balance', () => {
  it('in, refund, transfer', () => {
    const ins = listingFeeInPostings('s', 'f', L);
    expect(() => validatePostings(ins)).not.toThrow();
    expect(ins[1]).toMatchObject({ amountTiyn: L, holdRef: 'f', account: { kind: 'FROZEN', userId: 's' } });
    const back = listingFeeRefundPostings('s', 'f', L);
    expect(() => validatePostings(back)).not.toThrow();
    expect(back[0]).toMatchObject({ amountTiyn: -L, holdRef: 'f' });
    const tr = listingFeeTransferPostings('s', 'f1', 'f2', L);
    expect(() => validatePostings(tr)).not.toThrow();
    expect(tr.map((p) => p.holdRef)).toEqual(['f1', 'f2']);
    expect(() => listingFeeTransferPostings('s', 'f', 'f', L)).toThrow();
    expect(() => listingFeeInPostings('s', 'f', 0n)).toThrow();
  });
  it('kept by the platform (withdrawal at the seller’s request)', () => {
    const ps = listingFeeForfeitPostings('s', 'f', L);
    expect(() => validatePostings(ps)).not.toThrow();
    expect(ps).toHaveLength(2);
    expect(ps[1]).toMatchObject({ account: { kind: 'PLATFORM_REVENUE' }, amountTiyn: L });
  });
  it('kept on refusal: half to the winner (available), half to the platform', () => {
    const ps = listingFeeForfeitPostings('s', 'f', L, { userId: 'b', toBuyerBp: 5000 });
    expect(() => validatePostings(ps)).not.toThrow();
    expect(ps.find((p) => p.account.kind === 'AVAILABLE')).toMatchObject({ amountTiyn: L / 2n, account: { userId: 'b' } });
    expect(ps.find((p) => p.account.kind === 'PLATFORM_REVENUE')?.amountTiyn).toBe(L / 2n);
    // Edge shares do not create zero postings.
    expect(listingFeeForfeitPostings('s', 'f', L, { userId: 'b', toBuyerBp: 0 }).some((p) => p.account.kind === 'AVAILABLE')).toBe(false);
    expect(listingFeeForfeitPostings('s', 'f', L, { userId: 'b', toBuyerBp: 10000 }).some((p) => p.account.kind === 'PLATFORM_REVENUE')).toBe(false);
    expect(() => validatePostings(listingFeeForfeitPostings('s', 'f', L, { userId: 'b', toBuyerBp: 10000 }))).not.toThrow();
  });
});

describe('the fee offset on completion (docs/08 §2.3)', () => {
  it('example 1: base 30 000 000, price 16 868 310, D 1 590 000, F 843 416, L 500 000 → seller gets 1 246 584 ₸', () => {
    const D = tengeToTiyn(1_590_000n);
    const F = dealFee(16_868_310n, 500);
    expect(F).toBe(tengeToTiyn(843_416n));
    const s = settleFee(D, F, L);
    expect(s).toEqual({
      feeTotal: tengeToTiyn(843_416n),
      feeFromListing: tengeToTiyn(500_000n),
      feeFromDeposit: tengeToTiyn(343_416n),
      listingReturned: 0n,
      sellerReleased: tengeToTiyn(1_246_584n),
      sellerDebt: 0n,
    });
    // The seller paid exactly 5%: what he paid in (L) plus the deposit he received, minus what he gets back.
    expect(tiynToTenge(L + D - (s.sellerReleased + s.listingReturned))).toBe(843_416n);
    const ps = completionPostings('s', 'd', D, F, { feeId: 'f', amountTiyn: L });
    expect(() => validatePostings(ps)).not.toThrow();
    expect(ps).toEqual([
      { account: { owner: 'USER', userId: 's', kind: 'FROZEN' }, amountTiyn: -D, holdRef: 'd' },
      { account: { owner: 'USER', userId: 's', kind: 'FROZEN' }, amountTiyn: -L, holdRef: 'f' },
      { account: { owner: 'PLATFORM', kind: 'PLATFORM_REVENUE' }, amountTiyn: F },
      { account: { owner: 'USER', userId: 's', kind: 'AVAILABLE' }, amountTiyn: tengeToTiyn(1_246_584n) },
    ]);
  });

  it('example 2 (cheap lot): a car sold for 2 000 000 ₸, F 100 000, L 150 000 → 50 000 back to the seller, the whole deposit too', () => {
    const LV = tengeToTiyn(150_000n);
    const F = dealFee(2_000_000n, 500);
    expect(F).toBe(tengeToTiyn(100_000n));
    const D = tengeToTiyn(106_000n); // 10% of the start price of a 2 000 000 ₸ base
    const s = settleFee(D, F, LV);
    expect(s).toMatchObject({ feeFromListing: tengeToTiyn(100_000n), feeFromDeposit: 0n, listingReturned: tengeToTiyn(50_000n), sellerReleased: D, sellerDebt: 0n });
    const ps = completionPostings('s', 'd', D, F, { feeId: 'f', amountTiyn: LV });
    expect(() => validatePostings(ps)).not.toThrow();
    expect(ps.find((p) => p.account.kind === 'AVAILABLE')?.amountTiyn).toBe(D + tengeToTiyn(50_000n));
  });

  it('a fee larger than the entry fee and the deposit leaves a debt, as before', () => {
    const D = tengeToTiyn(1_590_000n);
    const F = dealFee(60_000_000n, 500); // 3 000 000 ₸
    const s = settleFee(D, F, L);
    expect(s).toMatchObject({ feeFromListing: L, feeFromDeposit: D, listingReturned: 0n, sellerReleased: 0n, sellerDebt: tengeToTiyn(910_000n) });
    const ps = completionPostings('s', 'd', D, F, { feeId: 'f', amountTiyn: L });
    expect(() => validatePostings(ps)).not.toThrow();
    expect(ps.find((p) => p.account.kind === 'SELLER_FEE_DEBT')?.amountTiyn).toBe(-tengeToTiyn(910_000n));
    expect(ps.find((p) => p.account.kind === 'AVAILABLE')).toBeUndefined();
  });

  it('a waived fee (amount 0) gives the MVP entry', () => {
    const D = tengeToTiyn(1_590_000n);
    const F = dealFee(16_868_310n, 500);
    expect(completionPostings('s', 'd', D, F, { feeId: 'f', amountTiyn: 0n })).toEqual(completionPostings('s', 'd', D, F));
  });

  it('property: every completion entry sums to zero and the seller pays exactly the fee (or owes the rest)', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 12n }),
        fc.bigInt({ min: 0n, max: 10n ** 12n }),
        fc.bigInt({ min: 0n, max: 10n ** 11n }),
        (d, f, l) => {
          const ps = completionPostings('s', 'd', d, f, { feeId: 'f', amountTiyn: l });
          validatePostings(ps);
          const s = settleFee(d, f, l);
          const back = ps.filter((p) => p.account.kind === 'AVAILABLE').reduce((a, p) => a + p.amountTiyn, 0n);
          // What the seller loses from the deposit and the fee is the fee, minus the part left as a debt.
          return back === s.sellerReleased + s.listingReturned && d + l - back === f - s.sellerDebt;
        },
      ),
    );
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 12n }), fc.bigInt({ min: 0n, max: 10n ** 12n }), fc.bigInt({ min: 0n, max: 10n ** 12n }), (d, f, l) => {
        const s = settleFee(d, f, l);
        return (
          s.feeFromListing + s.feeFromDeposit + s.sellerDebt === f &&
          s.feeFromListing + s.listingReturned === l &&
          s.feeFromDeposit + s.sellerReleased === d &&
          (s.feeFromDeposit === 0n || s.feeFromListing === l)
        );
      }),
    );
  });

  it('refuses negative amounts', () => {
    expect(() => settleFee(1n, 1n, -1n)).toThrow();
  });
});

describe('single fee rate (D19, AT39)', () => {
  it('the 2% flag is ignored while the setting is off', () => {
    expect(DEFAULT_PRICING.selfAdsEnabled).toBe(false);
    expect(feeBp(true, DEFAULT_PRICING)).toBe(500);
    expect(feeBp(false, DEFAULT_PRICING)).toBe(500);
    expect(effectiveSelfAdvertising(true, DEFAULT_PRICING)).toBe(false);
    expect(fee(16_868_310n, true)).toBe(tengeToTiyn(843_416n));
  });
  it('with the setting on, 2% works as before', () => {
    const on = { ...DEFAULT_PRICING, selfAdsEnabled: true };
    expect(feeBp(true, on)).toBe(200);
    expect(feeBp(false, on)).toBe(500);
    expect(effectiveSelfAdvertising(true, on)).toBe(true);
    expect(effectiveSelfAdvertising(undefined, on)).toBe(false);
    expect(fee(16_868_310n, true, on)).toBe(tengeToTiyn(337_367n));
  });
});

describe('schemas', () => {
  it('fee settings: whole tenge, known categories, share in basis points', async () => {
    const { listingFeeSettingsSchema } = await import('../schemas/wallet');
    expect(listingFeeSettingsSchema.parse(DEFAULT_LISTING_FEE)).toEqual(DEFAULT_LISTING_FEE);
    expect(listingFeeSettingsSchema.safeParse({ ...DEFAULT_LISTING_FEE, defaultTenge: 1.5 }).success).toBe(false);
    expect(listingFeeSettingsSchema.safeParse({ ...DEFAULT_LISTING_FEE, byCategory: { HOUSEBOAT: 1 } }).success).toBe(false);
    expect(listingFeeSettingsSchema.safeParse({ ...DEFAULT_LISTING_FEE, refusalToBuyerBp: 10001 }).success).toBe(false);
    expect(listingFeeSettingsSchema.safeParse({ ...DEFAULT_LISTING_FEE, extra: 1 }).success).toBe(false);
  });
  it('withdrawal: the fee choice is optional; publication: the 2% flag is optional', async () => {
    const { withdrawLotSchema, publishLotSchema } = await import('../schemas/lots');
    expect(withdrawLotSchema.parse({ reason: 'Просьба продавца' })).toEqual({ reason: 'Просьба продавца' });
    expect(withdrawLotSchema.parse({ reason: 'Ошибка в документах', refundListingFee: true }).refundListingFee).toBe(true);
    const p = publishLotSchema.parse({ approvedBaseTenge: '30000000', startsAt: '2027-01-01T10:00:00Z', firstBidDeadlineAt: '2027-01-01T10:30:00Z', visibleFields: ['city'] });
    expect(p.selfAdvertising).toBeUndefined();
  });
});

describe('guarantee deposit outcomes «до ТОО» (docs/09 §3.2, AT55)', () => {
  it('withdrawal at the seller\'s request: returned by default, kept only when switched on', () => {
    expect(withdrawalOutcome(DEFAULT_LISTING_FEE)).toBe('REFUND');
    expect(withdrawalOutcome({ ...DEFAULT_LISTING_FEE, keepOnSellerWithdrawal: true })).toBe('KEEP');
  });

  it('seller refused or was silent: kept 50/50 by default, returned when switched off', () => {
    expect(refusalOutcome(DEFAULT_LISTING_FEE)).toBe('FORFEIT_SPLIT');
    expect(refusalOutcome({ ...DEFAULT_LISTING_FEE, forfeitOnRefusal: false })).toBe('REFUND');
  });
});
