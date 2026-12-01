import { describe, expect, it } from 'vitest';
import { biddingDeadline, dueAction, evaluateBid, nextAmount, pickWinners, protocolNumber, resumeTimers, type AuctionState, type Bidder } from './auction';

const T0 = new Date('2026-12-10T10:00:00.000Z');
const at = (s: number) => new Date(T0.getTime() + s * 1000);
const waiting: AuctionState = {
  status: 'WAIT_FIRST_BID',
  version: 1,
  startPriceTenge: 15_900_000n,
  currentPriceTenge: null,
  bidsCount: 0,
  firstBidDeadlineAt: at(1800),
  endsAt: null,
  leaderParticipationId: null,
};
const active: AuctionState = { ...waiting, status: 'ACTIVE', version: 2, currentPriceTenge: 15_900_000n, bidsCount: 1, endsAt: at(50), leaderParticipationId: 'p1' };
const buyer = (id: string): Bidder => ({ participationId: id, participationStatus: 'ADMITTED', isSeller: false, userStatus: 'ACTIVE' });
const code = (d: ReturnType<typeof evaluateBid>) => (d.ok ? 'OK' : d.code);

describe('next amount', () => {
  it('follows 15 900 000 → 16 377 000 → 16 868 310 → 17 374 360', () => {
    expect(nextAmount(waiting)).toBe(15_900_000n);
    expect(nextAmount(active)).toBe(16_377_000n);
    expect(nextAmount({ ...active, currentPriceTenge: 16_377_000n, bidsCount: 2 })).toBe(16_868_310n);
    expect(nextAmount({ ...active, currentPriceTenge: 16_868_310n, bidsCount: 3 })).toBe(17_374_360n);
  });
});

describe('evaluateBid', () => {
  it('accepts the first bid at the start price and starts the 50 s timer', () => {
    const d = evaluateBid(waiting, buyer('p1'), { expectedVersion: 1, amountTenge: 15_900_000n }, at(10), 50);
    expect(d).toEqual({ ok: true, amountTenge: 15_900_000n, first: true, version: 2, endsAt: at(60) });
  });

  it('accepts a raise and restarts the timer from the server moment', () => {
    const d = evaluateBid(active, buyer('p2'), { expectedVersion: 2, amountTenge: 16_377_000n }, at(49.999), 50);
    expect(d).toMatchObject({ ok: true, first: false, version: 3, endsAt: at(99.999) });
  });

  it('refuses at and after the deadline, even before the finishing job ran (AT18)', () => {
    expect(code(evaluateBid(active, buyer('p2'), { expectedVersion: 2, amountTenge: 16_377_000n }, at(50), 50))).toBe('AUCTION_ENDED');
    expect(code(evaluateBid(active, buyer('p2'), { expectedVersion: 2, amountTenge: 16_377_000n }, at(51), 50))).toBe('AUCTION_ENDED');
    expect(code(evaluateBid(waiting, buyer('p1'), { expectedVersion: 1, amountTenge: 15_900_000n }, at(1800), 50))).toBe('AUCTION_ENDED');
  });

  it('refuses a stale version without accepting at the new price (AT17)', () => {
    expect(code(evaluateBid(active, buyer('p2'), { expectedVersion: 1, amountTenge: 15_900_000n }, at(5), 50))).toBe('BID_STALE_VERSION');
    expect(code(evaluateBid(active, buyer('p2'), { expectedVersion: 1, amountTenge: 16_377_000n }, at(5), 50))).toBe('BID_STALE_VERSION');
  });

  it('refuses any amount but the exact next one (AT18)', () => {
    for (const amount of [16_376_999n, 16_377_001n, 15_900_000n, 20_000_000n]) {
      expect(code(evaluateBid(active, buyer('p2'), { expectedVersion: 2, amountTenge: amount }, at(5), 50))).toBe('BID_AMOUNT_MISMATCH');
    }
  });

  it('the leader cannot outbid themselves', () => {
    expect(code(evaluateBid(active, buyer('p1'), { expectedVersion: 2, amountTenge: 16_377_000n }, at(5), 50))).toBe('BID_ALREADY_LEADER');
  });

  it('checks the person before anything else', () => {
    const req = { expectedVersion: 2, amountTenge: 16_377_000n };
    expect(code(evaluateBid(active, { ...buyer('p2'), userStatus: 'BANNED' }, req, at(5), 50))).toBe('ACCOUNT_BANNED');
    expect(code(evaluateBid(active, { ...buyer('p2'), userStatus: 'FROZEN' }, req, at(5), 50))).toBe('ACCOUNT_FROZEN');
    expect(code(evaluateBid(active, { ...buyer('p2'), isSeller: true }, req, at(5), 50))).toBe('SELLER_CANNOT_PARTICIPATE');
    expect(code(evaluateBid(active, { ...buyer('p2'), participationId: null, participationStatus: null }, req, at(5), 50))).toBe('NOT_ADMITTED');
    for (const s of ['PENDING_PAYMENT', 'REJECTED', 'REFUNDED', 'HELD_RUNNER_UP'] as const) {
      expect(code(evaluateBid(active, { ...buyer('p2'), participationStatus: s }, req, at(5), 50))).toBe('NOT_ADMITTED');
    }
  });

  it('refuses outside of bidding', () => {
    const req = { expectedVersion: 2, amountTenge: 16_377_000n };
    expect(code(evaluateBid({ ...active, status: 'SCHEDULED' }, buyer('p2'), req, at(5), 50))).toBe('AUCTION_NOT_STARTED');
    expect(code(evaluateBid({ ...active, status: 'PAUSED' }, buyer('p2'), req, at(5), 50))).toBe('AUCTION_PAUSED');
    for (const s of ['FINISHED', 'UNSOLD', 'WITHDRAWN'] as const) {
      expect(code(evaluateBid({ ...active, status: s }, buyer('p2'), req, at(5), 50))).toBe('AUCTION_ENDED');
    }
    expect(code(evaluateBid({ ...active, endsAt: null }, buyer('p2'), req, at(5), 50))).toBe('AUCTION_ENDED');
    // after the end the refunded losers hear "ended", not "not admitted"
    expect(code(evaluateBid({ ...active, status: 'FINISHED' }, { ...buyer('p2'), participationStatus: 'REFUNDED' }, req, at(5), 50))).toBe('AUCTION_ENDED');
  });
});

describe('deadlines', () => {
  it('biddingDeadline depends on the phase', () => {
    expect(biddingDeadline(waiting)).toEqual(at(1800));
    expect(biddingDeadline(active)).toEqual(at(50));
    expect(biddingDeadline({ ...active, status: 'PAUSED' })).toBeNull();
  });

  it('dueAction starts, fails and finishes exactly on time', () => {
    const base = { ...waiting, startsAt: at(0) };
    expect(dueAction({ ...base, status: 'SCHEDULED' }, at(-1))).toBeNull();
    expect(dueAction({ ...base, status: 'SCHEDULED' }, at(0))).toBe('START');
    expect(dueAction(base, at(1799))).toBeNull();
    expect(dueAction(base, at(1800))).toBe('UNSOLD');
    expect(dueAction({ ...active, startsAt: at(0) }, at(49))).toBeNull();
    expect(dueAction({ ...active, startsAt: at(0) }, at(50))).toBe('FINISH');
    expect(dueAction({ ...active, startsAt: at(0), status: 'PAUSED' }, at(500))).toBeNull();
    expect(dueAction({ ...active, startsAt: at(0), status: 'FINISHED' }, at(500))).toBeNull();
  });

  it('resume gives a fresh 50 s to a running auction and returns the paused time to a waiting one (AT19)', () => {
    expect(resumeTimers({ pausedFrom: 'ACTIVE', pausedAt: at(20), firstBidDeadlineAt: at(1800) }, at(600), 50)).toEqual({
      status: 'ACTIVE',
      firstBidDeadlineAt: at(1800),
      endsAt: at(650),
    });
    expect(resumeTimers({ pausedFrom: 'WAIT_FIRST_BID', pausedAt: at(20), firstBidDeadlineAt: at(1800) }, at(620), 50)).toEqual({
      status: 'WAIT_FIRST_BID',
      firstBidDeadlineAt: at(2400),
      endsAt: null,
    });
  });
});

describe('pickWinners', () => {
  it('one bid: a winner, no runner-up (AT01)', () => {
    expect(pickWinners([{ participationId: 'a', seq: 1, amountTenge: 1n }])).toEqual({ winner: { participationId: 'a', seq: 1, amountTenge: 1n }, runnerUp: null });
    expect(pickWinners([])).toEqual({ winner: null, runnerUp: null });
  });
  it('runner-up is the best other bidder, not the winner’s own earlier bid', () => {
    const bids = [
      { participationId: 'a', seq: 1, amountTenge: 100n },
      { participationId: 'b', seq: 2, amountTenge: 103n },
      { participationId: 'c', seq: 3, amountTenge: 107n },
      { participationId: 'b', seq: 4, amountTenge: 111n },
      { participationId: 'c', seq: 5, amountTenge: 115n },
    ];
    const r = pickWinners(bids);
    expect(r.winner?.participationId).toBe('c');
    expect(r.runnerUp).toMatchObject({ participationId: 'b', seq: 4 });
  });
});

describe('protocolNumber', () => {
  it('pads the running number', () => {
    expect(protocolNumber(2026, 42)).toBe('JSO-2026-000042');
  });
});
