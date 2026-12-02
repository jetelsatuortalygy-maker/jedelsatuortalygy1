import { describe, expect, it } from 'vitest';
import {
  adjustmentPostings,
  disputeMachine,
  isValidCardNumber,
  isValidKzIban,
  maskRequisite,
  normalizeRequisite,
  payoutBlockUntil,
  payoutBlocked,
  payoutHoldPostings,
  payoutMachine,
  payoutReleasePostings,
  payoutSentPostings,
} from './payout';

const sum = (p: Array<{ amountTiyn: bigint }>) => p.reduce((a, x) => a + x.amountTiyn, 0n);

describe('payout rules', () => {
  it('state machine: approval first, then the bank; closed states are final', () => {
    expect(payoutMachine.can('AWAITING_APPROVAL', 'APPROVED')).toBe(true);
    expect(payoutMachine.can('AWAITING_APPROVAL', 'SENT')).toBe(false);
    expect(payoutMachine.can('APPROVED', 'SENT')).toBe(true);
    expect(payoutMachine.can('APPROVED', 'REJECTED')).toBe(false);
    for (const s of ['SENT', 'FAILED', 'REJECTED', 'CANCELLED'] as const) expect(payoutMachine.can(s, 'APPROVED')).toBe(false);
    expect(() => payoutMachine.assertTransition('SENT', 'FAILED')).toThrow();
    expect(disputeMachine.can('OPEN', 'RESOLVED')).toBe(true);
    expect(disputeMachine.can('RESOLVED', 'OPEN')).toBe(false);
  });

  it('postings always balance and use the payout id as the hold', () => {
    const hold = payoutHoldPostings('u', 'p', 74_658_400n);
    expect(sum(hold)).toBe(0n);
    expect(hold[1]).toMatchObject({ holdRef: 'p', amountTiyn: 74_658_400n });
    expect(sum(payoutReleasePostings('u', 'p', 100n))).toBe(0n);
    const sent = payoutSentPostings('u', 'p', 100n);
    expect(sum(sent)).toBe(0n);
    expect(sent[1].account).toEqual({ owner: 'EXTERNAL', kind: 'PSP_CLEARING' });
    expect(() => payoutHoldPostings('u', 'p', 0n)).toThrow();
    expect(() => payoutSentPostings('u', 'p', -1n)).toThrow();
    expect(sum(adjustmentPostings('u', -500n))).toBe(0n);
    expect(adjustmentPostings('u', 500n)[0].amountTiyn).toBe(500n);
    expect(() => adjustmentPostings('u', 0n)).toThrow();
  });

  it('card and IBAN checks', () => {
    expect(isValidCardNumber('4111111111111111')).toBe(true);
    expect(isValidCardNumber('4111111111111112')).toBe(false);
    expect(isValidCardNumber('41111111')).toBe(false);
    expect(isValidKzIban('KZ86125KZT5004100100')).toBe(true);
    expect(isValidKzIban('KZ87125KZT5004100100')).toBe(false);
    expect(isValidKzIban('DE89370400440532013000')).toBe(false);
    expect(normalizeRequisite('CARD', '4111 1111 1111 1111')).toBe('4111111111111111');
    expect(normalizeRequisite('IBAN', 'kz86 125k zt50 0410 0100')).toBe('KZ86125KZT5004100100');
    expect(normalizeRequisite('IBAN', '4111111111111111')).toBeNull();
    expect(maskRequisite('CARD', '4111111111111111')).toBe('4111 11** **** 1111');
    expect(maskRequisite('IBAN', 'KZ86125KZT5004100100')).toBe('KZ86 **** **** **** 0100');
  });

  it('cooldown: the later limit wins; zero hours changes nothing', () => {
    const now = new Date('2026-12-02T10:00:00Z');
    const day = payoutBlockUntil(null, now, 24)!;
    expect(day.toISOString()).toBe('2026-12-03T10:00:00.000Z');
    const later = new Date('2026-12-05T00:00:00Z');
    expect(payoutBlockUntil(later, now, 24)).toBe(later);
    expect(payoutBlockUntil(null, now, 0)).toBeNull();
    expect(payoutBlocked(day, now)).toBe(true);
    expect(payoutBlocked(day, day)).toBe(false);
    expect(payoutBlocked(null, now)).toBe(false);
  });
});
