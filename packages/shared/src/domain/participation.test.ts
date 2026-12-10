import { describe, expect, it } from 'vitest';
import { InvalidTransitionError } from './state-machine';
import {
  canExit,
  PARTICIPATION_HOLDING,
  PARTICIPATION_STATUSES,
  participationMachine,
  paymentMachine,
  pseudonym,
  refundMachine,
} from './participation';

describe('participation machine', () => {
  it('admits only after payment and never re-admits', () => {
    expect(participationMachine.can('PENDING_PAYMENT', 'ADMITTED')).toBe(true);
    expect(participationMachine.can('PENDING_PAYMENT', 'REJECTED')).toBe(true);
    expect(() => participationMachine.assertTransition('REJECTED', 'ADMITTED')).toThrow(InvalidTransitionError);
    expect(() => participationMachine.assertTransition('REFUNDED', 'ADMITTED')).toThrow(InvalidTransitionError);
    expect(() => participationMachine.assertTransition('PENDING_PAYMENT', 'REFUNDED')).toThrow(InvalidTransitionError);
  });

  it('routes the deposit after the auction', () => {
    expect(participationMachine.can('ADMITTED', 'REFUNDED')).toBe(true);
    expect(participationMachine.can('ADMITTED', 'HELD_RUNNER_UP')).toBe(true);
    expect(participationMachine.can('ADMITTED', 'APPLIED_TO_DEAL')).toBe(true);
    expect(participationMachine.can('HELD_RUNNER_UP', 'APPLIED_TO_DEAL')).toBe(true);
    expect(participationMachine.can('APPLIED_TO_DEAL', 'FORFEITED')).toBe(true);
    expect(participationMachine.can('ADMITTED', 'FORFEITED')).toBe(false);
    for (const s of ['REJECTED', 'REFUNDED', 'FORFEITED'] as const) expect(participationMachine.isTerminal(s)).toBe(true);
  });

  it('holding statuses are exactly those with frozen money', () => {
    expect(PARTICIPATION_HOLDING).toEqual(['ADMITTED', 'HELD_RUNNER_UP', 'APPLIED_TO_DEAL']);
    expect(PARTICIPATION_STATUSES).toHaveLength(7);
  });
});

describe('payment machine', () => {
  it('pays once', () => {
    expect(paymentMachine.can('PENDING', 'PAID')).toBe(true);
    expect(paymentMachine.can('PAID', 'PAID')).toBe(false);
    expect(paymentMachine.can('PAID', 'FAILED')).toBe(false);
    expect(paymentMachine.can('REFUNDED', 'PAID')).toBe(false);
  });
  it('accepts money confirmed after a reported failure', () => {
    expect(paymentMachine.can('FAILED', 'PAID')).toBe(true);
    expect(paymentMachine.can('FAILED', 'FAILED')).toBe(false);
  });
  it('refunds only paid payments', () => {
    expect(paymentMachine.can('PAID', 'REFUNDED')).toBe(true);
    expect(paymentMachine.can('PARTIALLY_REFUNDED', 'REFUNDED')).toBe(true);
    expect(paymentMachine.can('PENDING', 'REFUNDED')).toBe(false);
  });
});

describe('refund machine', () => {
  it('retries only failed refunds', () => {
    expect(refundMachine.can('FAILED', 'PENDING')).toBe(true);
    expect(refundMachine.can('SUCCEEDED', 'PENDING')).toBe(false);
    expect(refundMachine.can('PROCESSING', 'SUCCEEDED')).toBe(true);
    expect(refundMachine.isTerminal('SUCCEEDED')).toBe(true);
  });
});

describe('pseudonym', () => {
  it('formats the public bidder name', () => {
    expect(pseudonym(7)).toBe('Участник 7');
  });
});

describe('exit after a postponement (docs/09 §3.7)', () => {
  const now = new Date('2026-12-18T10:00:00Z');
  const ok = {
    participationStatus: 'ADMITTED' as const,
    auctionStatus: 'DUTCH',
    postponed: true,
    admissionClosesAt: new Date('2026-12-18T13:00:00Z'),
    now,
    isLeaderOrFixer: false,
  };

  it('an admitted participant of a postponed auction may leave while applications are open', () => {
    expect(canExit(ok)).toBeNull();
    expect(canExit({ ...ok, auctionStatus: 'SCHEDULED' })).toBeNull();
  });

  it('not before a postponement, not after the stop, not once the session is decided', () => {
    expect(canExit({ ...ok, postponed: false })).toBe('EXIT_NOT_ALLOWED');
    expect(canExit({ ...ok, now: ok.admissionClosesAt })).toBe('EXIT_NOT_ALLOWED');
    for (const s of ['READY', 'WAIT_FIRST_BID', 'ACTIVE', 'NO_QUORUM', 'WITHDRAWN']) expect(canExit({ ...ok, auctionStatus: s })).toBe('EXIT_NOT_ALLOWED');
  });

  it('only an admitted participant; the one who fixed the price stays', () => {
    for (const p of ['PENDING_PAYMENT', 'REFUNDED', 'REJECTED', 'HELD_RUNNER_UP'] as const) expect(canExit({ ...ok, participationStatus: p })).toBe('NOT_ADMITTED');
    expect(canExit({ ...ok, isLeaderOrFixer: true })).toBe('DUTCH_FIX_BINDING');
  });
});
