import { describe, expect, it } from 'vitest';
import {
  completionPostings,
  dealDue,
  dealFee,
  dealMachine,
  depositToSellerPostings,
  feeDebtPaidPostings,
  penaltyPostings,
  sellerMayAnswer,
  DEAL_CLOSED,
  DEAL_STATUSES,
} from './deal';
import { validatePostings } from './ledger';
import { penaltySplit, settleFee } from './pricing';

const T = (iso: string) => new Date(iso);
const base = { sellerDeadlineAt: T('2026-12-02T10:00:00Z'), sellerBanAt: T('2026-12-04T10:00:00Z'), notaryDeadlineAt: null };
const D = 159_000_000n; // 1 590 000 ₸

describe('deal state machine', () => {
  it('closed statuses are terminal, the others are not', () => {
    for (const s of DEAL_STATUSES) expect(dealMachine.isTerminal(s)).toBe(DEAL_CLOSED.includes(s));
  });
  it('a silent seller may still agree or refuse, a completed deal cannot change', () => {
    expect(dealMachine.can('SELLER_SILENT', 'NOTARY_PENDING')).toBe(true);
    expect(dealMachine.can('SELLER_SILENT', 'SELLER_REFUSED')).toBe(true);
    expect(() => dealMachine.assertTransition('COMPLETED', 'NOTARY_PENDING')).toThrow();
    expect(() => dealMachine.assertTransition('NOTARY_PENDING', 'COMPLETED')).toThrow();
    expect(() => dealMachine.assertTransition('AWAITING_SELLER', 'COMPLETION_PENDING')).toThrow();
  });
});

describe('deal timers', () => {
  it('nothing is due before 24 h', () => {
    expect(dealDue({ ...base, status: 'AWAITING_SELLER' }, T('2026-12-02T09:59:59.999Z'))).toBeNull();
  });
  it('24 h: the seller becomes silent (AT05), once', () => {
    expect(dealDue({ ...base, status: 'AWAITING_SELLER' }, T('2026-12-02T10:00:00Z'))).toBe('SELLER_SILENT');
    expect(dealDue({ ...base, status: 'SELLER_SILENT' }, T('2026-12-03T10:00:00Z'))).toBeNull();
  });
  it('exactly 72 h: automatic ban, also when the 24-hour step was missed', () => {
    expect(dealDue({ ...base, status: 'SELLER_SILENT' }, T('2026-12-04T09:59:59.999Z'))).toBeNull();
    expect(dealDue({ ...base, status: 'SELLER_SILENT' }, T('2026-12-04T10:00:00Z'))).toBe('SELLER_BAN');
    expect(dealDue({ ...base, status: 'AWAITING_SELLER' }, T('2026-12-05T00:00:00Z'))).toBe('SELLER_BAN');
  });
  it('an answer is accepted strictly before the ban moment', () => {
    expect(sellerMayAnswer({ status: 'SELLER_SILENT', sellerBanAt: base.sellerBanAt }, T('2026-12-04T09:59:59.999Z'))).toBe(true);
    expect(sellerMayAnswer({ status: 'SELLER_SILENT', sellerBanAt: base.sellerBanAt }, T('2026-12-04T10:00:00Z'))).toBe(false);
    expect(sellerMayAnswer({ status: 'NOTARY_PENDING', sellerBanAt: base.sellerBanAt }, T('2026-12-02T00:00:00Z'))).toBe(false);
  });
  it('the notary term: review only after the deadline, never automatic default', () => {
    const d = { ...base, status: 'NOTARY_PENDING' as const, notaryDeadlineAt: T('2026-12-07T10:00:00Z') };
    expect(dealDue(d, T('2026-12-07T09:59:59Z'))).toBeNull();
    expect(dealDue(d, T('2026-12-07T10:00:00Z'))).toBe('NOTARY_OVERDUE');
    expect(dealDue({ ...d, status: 'COMPLETION_PENDING' }, T('2027-01-01T00:00:00Z'))).toBeNull();
    expect(dealDue({ ...d, status: 'BUYER_DEFAULT_REVIEW' }, T('2027-01-01T00:00:00Z'))).toBeNull();
  });
});

describe('fee and settlement (docs/01 §3)', () => {
  it('the example: 5% of 16 868 310 ₸ = 843 416 ₸, the seller gets 746 584 ₸', () => {
    const fee = dealFee(16_868_310n, 500);
    expect(fee).toBe(84_341_600n);
    expect(settleFee(D, fee)).toEqual({ feeTotal: fee, feeFromListing: 0n, feeFromDeposit: 84_341_600n, listingReturned: 0n, sellerReleased: 74_658_400n, sellerDebt: 0n });
  });
  it('2% with own advertising', () => {
    expect(dealFee(16_868_310n, 200)).toBe(33_736_700n); // 337 366.2 → 337 367 ₸
  });
  it('fee above the deposit: the whole deposit is the fee, the rest is a debt', () => {
    const fee = dealFee(40_000_000n, 500); // 2 000 000 ₸
    expect(settleFee(D, fee)).toMatchObject({ feeFromDeposit: D, sellerReleased: 0n, sellerDebt: 41_000_000n });
  });
  it('rejects nonsense', () => {
    expect(() => dealFee(0n, 500)).toThrow();
    expect(() => dealFee(100n, -1)).toThrow();
    expect(() => dealFee(100n, 1.5)).toThrow();
  });
});

describe('penalty (docs/01 §3)', () => {
  it('100%: half to the seller, half to the platform, nothing back', () => {
    expect(penaltySplit(D, 100)).toEqual({ penalty: D, toSeller: 79_500_000n, toPlatform: 79_500_000n, refundToBuyer: 0n });
  });
  it('50%: half of the deposit is split, the other half returns to the buyer', () => {
    expect(penaltySplit(D, 50)).toEqual({ penalty: 79_500_000n, toSeller: 39_750_000n, toPlatform: 39_750_000n, refundToBuyer: 79_500_000n });
  });
  it('odd tiyn goes to the seller; nothing is lost', () => {
    for (const d of [101n, 103n, 1n]) {
      for (const pc of [100, 50] as const) {
        const x = penaltySplit(d, pc);
        expect(x.toSeller + x.toPlatform + x.refundToBuyer).toBe(d);
        expect(x.toSeller - x.toPlatform === 0n || x.toSeller - x.toPlatform === 1n).toBe(true);
      }
    }
  });
});

describe('deal ledger entries always balance', () => {
  const ids = ['b', 'p', 's', 'd'] as const;
  it('deposit to the seller', () => {
    const ps = depositToSellerPostings(ids[0], ids[1], ids[2], ids[3], D);
    expect(() => validatePostings(ps)).not.toThrow();
    expect(ps[0]).toMatchObject({ amountTiyn: -D, holdRef: 'p' });
    expect(ps[1]).toMatchObject({ amountTiyn: D, holdRef: 'd' });
  });
  it('completion: normal, fee = deposit, fee > deposit, zero fee', () => {
    for (const fee of [84_341_600n, D, 200_000_000n, 0n]) {
      const ps = completionPostings('s', 'd', D, fee);
      expect(() => validatePostings(ps)).not.toThrow();
    }
    const debt = completionPostings('s', 'd', D, 200_000_000n);
    expect(debt.find((p) => p.account.kind === 'PLATFORM_REVENUE')?.amountTiyn).toBe(200_000_000n);
    expect(debt.find((p) => p.account.kind === 'SELLER_FEE_DEBT')?.amountTiyn).toBe(-41_000_000n);
    expect(debt.find((p) => p.account.kind === 'AVAILABLE')).toBeUndefined();
  });
  it('fee debt paid', () => {
    expect(() => validatePostings(feeDebtPaidPostings(41_000_000n))).not.toThrow();
  });
  it('penalty 100% and 50%', () => {
    for (const pc of [100, 50] as const) {
      const ps = penaltyPostings('s', 'd', 'b', 'p', D, pc);
      expect(() => validatePostings(ps)).not.toThrow();
    }
    const half = penaltyPostings('s', 'd', 'b', 'p', D, 50);
    expect(half.find((p) => p.account.kind === 'FROZEN' && p.amountTiyn > 0n)).toMatchObject({ amountTiyn: 79_500_000n, holdRef: 'p' });
    expect(penaltyPostings('s', 'd', 'b', 'p', D, 100).some((p) => p.amountTiyn > 0n && p.account.kind === 'FROZEN')).toBe(false);
  });
});
