import { describe, expect, it } from 'vitest';
import {
  LedgerRuleError,
  NIL_UUID,
  accountKey,
  depositInPostings,
  depositRefundPostings,
  mustStayNonNegative,
  validatePostings,
  type PostingInput,
} from './ledger';

const U = '11111111-1111-4111-8111-111111111111';
const P = '22222222-2222-4222-8222-222222222222';
const clearing = { owner: 'EXTERNAL', kind: 'PSP_CLEARING' } as const;
const frozen = { owner: 'USER', userId: U, kind: 'FROZEN' } as const;
const available = { owner: 'USER', userId: U, kind: 'AVAILABLE' } as const;

const rule = (postings: PostingInput[]) => {
  try {
    validatePostings(postings);
    return null;
  } catch (e) {
    if (e instanceof LedgerRuleError) return e.rule;
    throw e;
  }
};

describe('ledger rules', () => {
  it('accepts a balanced entry', () => {
    expect(rule(depositInPostings(U, P, 159_000_000n))).toBeNull();
    expect(rule(depositRefundPostings(U, P, 159_000_000n))).toBeNull();
  });

  it('deposit in and refund mirror each other', () => {
    const all = [...depositInPostings(U, P, 5n), ...depositRefundPostings(U, P, 5n)];
    const byAccount = new Map<string, bigint>();
    for (const p of all) byAccount.set(accountKey(p.account), (byAccount.get(accountKey(p.account)) ?? 0n) + p.amountTiyn);
    expect([...byAccount.values()].every((v) => v === 0n)).toBe(true);
    expect(depositInPostings(U, P, 5n).find((p) => p.account.kind === 'FROZEN')).toMatchObject({ amountTiyn: 5n, holdRef: P });
  });

  it('rejects a single posting', () => {
    expect(rule([{ account: clearing, amountTiyn: 1n }])).toBe('AT_LEAST_TWO_POSTINGS');
    expect(rule([])).toBe('AT_LEAST_TWO_POSTINGS');
  });

  it('rejects a non-zero sum', () => {
    expect(
      rule([
        { account: clearing, amountTiyn: -100n },
        { account: frozen, amountTiyn: 99n, holdRef: P },
      ]),
    ).toBe('SUM_NOT_ZERO');
  });

  it('rejects zero and non-bigint amounts', () => {
    expect(
      rule([
        { account: clearing, amountTiyn: 0n },
        { account: available, amountTiyn: 0n },
      ]),
    ).toBe('ZERO_POSTING');
    expect(
      rule([
        { account: clearing, amountTiyn: -1 as unknown as bigint },
        { account: available, amountTiyn: 1n },
      ]),
    ).toBe('AMOUNT_NOT_BIGINT');
  });

  it('requires a hold reference on frozen money and forbids it elsewhere', () => {
    expect(
      rule([
        { account: clearing, amountTiyn: -1n },
        { account: frozen, amountTiyn: 1n },
      ]),
    ).toBe('HOLD_REF_REQUIRED');
    expect(
      rule([
        { account: clearing, amountTiyn: -1n, holdRef: P },
        { account: available, amountTiyn: 1n },
      ]),
    ).toBe('HOLD_REF_FORBIDDEN');
  });

  it('keys accounts by owner and kind', () => {
    expect(accountKey(frozen)).toBe(`USER:${U}:FROZEN`);
    expect(accountKey(clearing)).toBe(`EXTERNAL:${NIL_UUID}:PSP_CLEARING`);
    expect(accountKey({ owner: 'PLATFORM', kind: 'PLATFORM_REVENUE' })).toBe(`PLATFORM:${NIL_UUID}:PLATFORM_REVENUE`);
  });

  it('knows which accounts may never go negative', () => {
    expect(mustStayNonNegative('AVAILABLE')).toBe(true);
    expect(mustStayNonNegative('FROZEN')).toBe(true);
    expect(mustStayNonNegative('PLATFORM_REVENUE')).toBe(true);
    expect(mustStayNonNegative('PSP_CLEARING')).toBe(false);
    expect(mustStayNonNegative('SELLER_FEE_DEBT')).toBe(false);
  });
});
