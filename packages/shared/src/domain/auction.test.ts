import { describe, expect, it } from 'vitest';
import {
  biddingDeadline,
  closeBookDecision,
  dueAction,
  dutchScheduleOf,
  evaluateBid,
  evaluateDutchFix,
  nextAmount,
  pickWinners,
  postponedSchedule,
  protocolNumber,
  type PostponeSource,
  resumeTimers,
  startDecision,
  type AuctionState,
  type Bidder,
} from './auction';
import { dutchPriceAt, type DutchSchedule } from './dutch';
import { auctionMachine } from './lot';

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
  dutchStartsAt: null,
  admissionClosesAt: at(0),
  startsAt: at(0),
  quorumMin: 1,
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
    for (const s of ['SCHEDULED', 'DUTCH', 'READY'] as const) {
      expect(code(evaluateBid({ ...active, status: s }, buyer('p2'), req, at(5), 50))).toBe('AUCTION_NOT_STARTED');
    }
    expect(code(evaluateBid({ ...active, status: 'PAUSED' }, buyer('p2'), req, at(5), 50))).toBe('AUCTION_PAUSED');
    for (const s of ['FINISHED', 'UNSOLD', 'WITHDRAWN', 'NO_QUORUM'] as const) {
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
    expect(dueAction(base, at(1799))).toBeNull();
    expect(dueAction(base, at(1800))).toBe('UNSOLD');
    expect(dueAction({ ...base, bidsCount: 1 }, at(1800))).toBeNull();
    expect(dueAction({ ...active, startsAt: at(0) }, at(49))).toBeNull();
    expect(dueAction({ ...active, startsAt: at(0) }, at(50))).toBe('FINISH');
    expect(dueAction({ ...active, endsAt: null }, at(50))).toBeNull();
    expect(dueAction({ ...active, startsAt: at(0), status: 'PAUSED' }, at(500))).toBeNull();
    for (const s of ['FINISHED', 'UNSOLD', 'NO_QUORUM', 'WITHDRAWN'] as const) expect(dueAction({ ...active, status: s }, at(5000))).toBeNull();
  });

  it('dueAction: the descent, the stop of applications, the live session (docs/08 §3.1)', () => {
    const sch = { ...waiting, status: 'SCHEDULED' as const, dutchStartsAt: at(-3600), admissionClosesAt: at(600), startsAt: at(1200), firstBidDeadlineAt: at(3000) };
    expect(dueAction({ ...sch, dutchStartsAt: at(10) }, at(9))).toBeNull();
    expect(dueAction({ ...sch, dutchStartsAt: at(10) }, at(10))).toBe('DUTCH_START');
    expect(dueAction({ ...sch, dutchStartsAt: null }, at(599))).toBeNull();
    // the server was down: the stop wins over the start of the descent
    expect(dueAction(sch, at(600))).toBe('CLOSE_BOOK');
    expect(dueAction({ ...sch, dutchStartsAt: null }, at(600))).toBe('CLOSE_BOOK');
    expect(dueAction({ ...sch, status: 'DUTCH' }, at(599))).toBeNull();
    expect(dueAction({ ...sch, status: 'DUTCH' }, at(600))).toBe('CLOSE_BOOK');
    expect(dueAction({ ...sch, status: 'READY' }, at(1199))).toBeNull();
    expect(dueAction({ ...sch, status: 'READY' }, at(1200))).toBe('START');
    // MVP-like auction: stop = start
    expect(dueAction({ ...sch, dutchStartsAt: null, admissionClosesAt: at(1200) }, at(1200))).toBe('CLOSE_BOOK');
  });

  it('quorum and the start of the live session', () => {
    expect(closeBookDecision(5, 5)).toBe('READY');
    expect(closeBookDecision(6, 5)).toBe('READY');
    expect(closeBookDecision(4, 5)).toBe('NO_QUORUM');
    expect(closeBookDecision(0, 1)).toBe('NO_QUORUM');
    expect(startDecision({ bidsCount: 0, firstBidDeadlineAt: at(1800) })).toEqual({ status: 'WAIT_FIRST_BID' });
    expect(startDecision({ bidsCount: 1, firstBidDeadlineAt: at(1800) })).toEqual({ status: 'ACTIVE', endsAt: at(1800) });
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

  it('a session started from the fixed price gets back the paused time of its first-bid window', () => {
    expect(resumeTimers({ pausedFrom: 'ACTIVE', pausedAt: at(20), firstBidDeadlineAt: at(1800), onlyFixedPrice: true }, at(620), 50)).toEqual({
      status: 'ACTIVE',
      firstBidDeadlineAt: at(2400),
      endsAt: at(2400),
    });
    expect(resumeTimers({ pausedFrom: 'ACTIVE', pausedAt: at(20), firstBidDeadlineAt: at(1800), onlyFixedPrice: false }, at(620), 50)).toMatchObject({ endsAt: at(670) });
  });
});

describe('evaluateDutchFix (docs/08 §3.2)', () => {
  const D0 = at(0);
  const sch: DutchSchedule = { baseTenge: 30_000_000n, startPriceTenge: 15_900_000n, steps: 47, dutchStartsAt: D0, admissionClosesAt: at(48 * 60) };
  const dutch: AuctionState = { ...waiting, status: 'DUTCH', version: 3, dutchStartsAt: D0, admissionClosesAt: at(48 * 60), startsAt: at(60 * 60), firstBidDeadlineAt: at(90 * 60), quorumMin: 5 };
  // 90 s into the descent: level 1, 29 700 000
  const req = { expectedVersion: 3, amountTenge: 29_700_000n };
  const fix = (a: AuctionState, who: Bidder, r = req, now = at(90), s: DutchSchedule | null = sch) => {
    const d = evaluateDutchFix(a, who, r, now, s, 5300);
    return d.ok ? 'OK' : d.code;
  };

  it('accepts the exact current level: bid №1, version + 1', () => {
    expect(evaluateDutchFix(dutch, buyer('p1'), req, at(90), sch, 5300)).toEqual({ ok: true, amountTenge: 29_700_000n, version: 4, level: 1 });
    expect(evaluateDutchFix(dutch, buyer('p1'), { expectedVersion: 3, amountTenge: 15_900_000n }, at(47 * 60), sch, 5300)).toEqual({ ok: true, amountTenge: 15_900_000n, version: 4, level: 47 });
  });

  it('the person first: banned, frozen, seller', () => {
    expect(fix(dutch, { ...buyer('p1'), userStatus: 'BANNED' })).toBe('ACCOUNT_BANNED');
    expect(fix(dutch, { ...buyer('p1'), userStatus: 'FROZEN' })).toBe('ACCOUNT_FROZEN');
    expect(fix(dutch, { ...buyer('p1'), isSeller: true })).toBe('SELLER_CANNOT_PARTICIPATE');
  });

  it('a finished auction answers «ended», before admission', () => {
    for (const s of ['FINISHED', 'UNSOLD', 'NO_QUORUM', 'WITHDRAWN'] as const) {
      expect(fix({ ...dutch, status: s }, { ...buyer('p1'), participationStatus: 'REFUNDED' })).toBe('AUCTION_ENDED');
    }
  });

  it('only an admitted buyer', () => {
    expect(fix(dutch, { ...buyer('p1'), participationId: null, participationStatus: null })).toBe('NOT_ADMITTED');
    expect(fix(dutch, { ...buyer('p1'), participationStatus: 'PENDING_PAYMENT' })).toBe('NOT_ADMITTED');
  });

  it('only on the descent and before the stop of applications', () => {
    for (const s of ['SCHEDULED', 'READY', 'WAIT_FIRST_BID', 'ACTIVE', 'PAUSED'] as const) expect(fix({ ...dutch, status: s }, buyer('p1'))).toBe('DUTCH_NOT_ACTIVE');
    expect(fix(dutch, buyer('p1'), req, at(90), null)).toBe('DUTCH_NOT_ACTIVE');
    expect(fix(dutch, buyer('p1'), { expectedVersion: 3, amountTenge: 15_900_000n }, at(48 * 60))).toBe('DUTCH_NOT_ACTIVE');
  });

  it('once per auction, before the version check (AT35: the slower one hears «already fixed»)', () => {
    const fixed = { ...dutch, bidsCount: 1, version: 4, currentPriceTenge: 29_700_000n, leaderParticipationId: 'p1' };
    expect(fix(fixed, buyer('p2'))).toBe('DUTCH_ALREADY_FIXED');
    expect(fix(fixed, buyer('p1'), { expectedVersion: 4, amountTenge: 29_700_000n })).toBe('DUTCH_ALREADY_FIXED');
  });

  it('stale version and a price that already moved', () => {
    expect(fix(dutch, buyer('p1'), { expectedVersion: 2, amountTenge: 29_700_000n })).toBe('BID_STALE_VERSION');
    expect(fix(dutch, buyer('p1'), { expectedVersion: 3, amountTenge: 30_000_000n })).toBe('BID_AMOUNT_MISMATCH');
    expect(fix(dutch, buyer('p1'), req, at(120))).toBe('BID_AMOUNT_MISMATCH'); // level 2 now: 29 400 000
  });

  it('schedule of an auction row', () => {
    const row = { basePriceTenge: 30_000_000n, startPriceTenge: 15_900_000n, dutchSteps: 47, dutchStartsAt: D0, admissionClosesAt: at(48 * 60) };
    expect(dutchScheduleOf(row)).toEqual(sch);
    expect(dutchScheduleOf({ ...row, dutchStartsAt: null })).toBeNull();
    expect(dutchScheduleOf({ ...row, dutchSteps: null })).toBeNull();
    expect(dutchScheduleOf({ ...row, dutchStartsAt: at(48 * 60) })).toBeNull();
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

describe('no quorum: postponement (docs/09 §3.7, AT53–AT54)', () => {
  const policy = { action: 'POSTPONE' as const, postponedCount: 0, maxPostpones: 3 };

  it('quorum → READY whatever the policy', () => {
    expect(closeBookDecision(5, 5, policy)).toBe('READY');
    expect(closeBookDecision(5, 5, { ...policy, postponedCount: 3 })).toBe('READY');
  });

  it('no quorum → postponed while postponements are left, then cancelled', () => {
    expect(closeBookDecision(4, 5, policy)).toBe('POSTPONE');
    expect(closeBookDecision(0, 5, { ...policy, postponedCount: 2 })).toBe('POSTPONE');
    expect(closeBookDecision(4, 5, { ...policy, postponedCount: 3 })).toBe('NO_QUORUM');
    expect(closeBookDecision(4, 5, { ...policy, maxPostpones: 0 })).toBe('NO_QUORUM');
  });

  it('auctions published before stage 16 (CANCEL, no policy) are cancelled as before', () => {
    expect(closeBookDecision(4, 5, { ...policy, action: 'CANCEL' })).toBe('NO_QUORUM');
    expect(closeBookDecision(4, 5)).toBe('NO_QUORUM');
  });
});

describe('postponedSchedule', () => {
  // Almaty is UTC+5: the stop at 18:00, the session at 15:00 next day, first-bid window 30 min.
  const almaty = (iso: string) => new Date(`${iso}+05:00`);
  const row: PostponeSource = {
    status: 'DUTCH',
    startsAt: almaty('2026-12-12T15:00:00'),
    firstBidDeadlineAt: almaty('2026-12-12T15:30:00'),
    admissionClosesAt: almaty('2026-12-11T18:00:00'),
    basePriceTenge: 30_000_000n,
    startPriceTenge: 15_900_000n,
    dutchSteps: 47,
    dutchStartsAt: almaty('2026-12-10T18:00:00'),
    dutchFrozenAt: null,
    dutchFrozenLevel: null,
  };
  const plan = (a: PostponeSource, by: Parameters<typeof postponedSchedule>[1], now: Date) => {
    const r = postponedSchedule(a, by, now);
    if (!r.ok) throw new Error(r.code);
    return r.plan;
  };

  it('+7 calendar days at the same Almaty time; the gaps stay; the descent freezes at the bottom', () => {
    const p = plan(row, { days: 7 }, row.admissionClosesAt);
    expect(p.admissionClosesAt).toEqual(almaty('2026-12-18T18:00:00'));
    expect(p.startsAt).toEqual(almaty('2026-12-19T15:00:00'));
    expect(p.firstBidDeadlineAt).toEqual(almaty('2026-12-19T15:30:00'));
    expect(p.status).toBe('DUTCH');
    expect(p.dutchStartsAt).toEqual(row.dutchStartsAt);
    expect(p.dutchFrozenAt).toEqual(row.admissionClosesAt);
    expect(p.dutchFrozenLevel).toBe(47);
  });

  it('the price does not go up after the postponement — server and screen use the same schedule', () => {
    const before = dutchPriceAt(dutchScheduleOf(row)!, row.admissionClosesAt, 5300);
    const p = plan(row, { days: 7 }, new Date(row.admissionClosesAt.getTime() + 5000));
    const after = dutchScheduleOf({ ...row, ...p })!;
    for (const t of [row.admissionClosesAt, almaty('2026-12-15T12:00:00'), p.admissionClosesAt]) {
      expect(dutchPriceAt(after, t, 5300).priceTenge).toBe(before.priceTenge);
    }
    expect(before.priceTenge).toBe(15_900_000n);
  });

  it('a second postponement keeps the freeze and moves only the dates', () => {
    const first = plan(row, { days: 7 }, row.admissionClosesAt);
    const second = plan({ ...row, ...first }, { days: 7 }, first.admissionClosesAt);
    expect(second.admissionClosesAt).toEqual(almaty('2026-12-25T18:00:00'));
    expect(second.dutchFrozenAt).toEqual(first.dutchFrozenAt);
    expect(second.dutchFrozenLevel).toBe(47);
  });

  it('an admin postponement in the middle of the descent freezes the level of «now»', () => {
    const now = almaty('2026-12-11T06:00:00'); // half of the descent
    const p = plan(row, { startsAt: almaty('2026-12-20T15:00:00') }, now);
    expect(p.startsAt).toEqual(almaty('2026-12-20T15:00:00'));
    expect(p.admissionClosesAt).toEqual(almaty('2026-12-19T18:00:00'));
    expect(p.firstBidDeadlineAt).toEqual(almaty('2026-12-20T15:30:00'));
    expect(p.dutchFrozenAt).toEqual(now);
    expect(p.dutchFrozenLevel).toBe(dutchPriceAt(dutchScheduleOf(row)!, now, 5300).level);
    expect(p.dutchFrozenLevel).toBe(24);
  });

  it('a descent that has not begun moves with the dates; an auction without a descent stays SCHEDULED', () => {
    const early = almaty('2026-12-10T12:00:00');
    const p = plan({ ...row, status: 'SCHEDULED' }, { days: 3 }, early);
    expect(p.status).toBe('SCHEDULED');
    expect(p.dutchStartsAt).toEqual(almaty('2026-12-13T18:00:00'));
    expect(p.dutchFrozenAt).toBeNull();
    const plain = plan({ ...row, status: 'SCHEDULED', dutchStartsAt: null, dutchSteps: null }, { days: 7 }, row.admissionClosesAt);
    expect(plain).toMatchObject({ status: 'SCHEDULED', dutchStartsAt: null, dutchFrozenAt: null, dutchFrozenLevel: null });
  });

  it('READY (quorum reached, the session ahead) can be postponed by an admin; the machine allows it', () => {
    const p = plan({ ...row, status: 'READY' }, { days: 1 }, almaty('2026-12-12T10:00:00'));
    expect(p.status).toBe('DUTCH');
    expect(p.dutchFrozenLevel).toBe(47);
    expect(auctionMachine.can('READY', 'DUTCH')).toBe(true);
    expect(auctionMachine.can('READY', 'SCHEDULED')).toBe(true);
    expect(auctionMachine.can('DUTCH', 'SCHEDULED')).toBe(false);
  });

  it('refuses live or final auctions, non-positive shifts and a stop in the past', () => {
    for (const s of ['WAIT_FIRST_BID', 'ACTIVE', 'PAUSED', 'FINISHED', 'NO_QUORUM', 'WITHDRAWN'] as const) {
      expect(postponedSchedule({ ...row, status: s }, { days: 7 }, row.admissionClosesAt)).toEqual({ ok: false, code: 'INVALID_STATE_TRANSITION' });
    }
    expect(postponedSchedule(row, { days: 0 }, row.admissionClosesAt)).toEqual({ ok: false, code: 'INVALID_SCHEDULE' });
    expect(postponedSchedule(row, { days: 1.5 }, row.admissionClosesAt)).toEqual({ ok: false, code: 'INVALID_SCHEDULE' });
    expect(postponedSchedule(row, { startsAt: row.startsAt }, row.admissionClosesAt)).toEqual({ ok: false, code: 'INVALID_SCHEDULE' });
    // the server was down for more than the postponement: the new stop is already past
    expect(postponedSchedule(row, { days: 7 }, almaty('2026-12-20T00:00:00'))).toEqual({ ok: false, code: 'INVALID_SCHEDULE' });
  });
});
