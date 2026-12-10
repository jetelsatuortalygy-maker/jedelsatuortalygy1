import { nextBid, type PricingParams, DEFAULT_PRICING } from './pricing';
import { AUCTION_FINAL, type AuctionStatus } from './lot';
import type { ParticipationStatus } from './participation';
import { MIN_ADMISSION_WINDOW_MS, dutchLevelAt, dutchPriceAt, type DutchSchedule } from './dutch';
import { addCalendarDays } from './deadlines';
import type { NoQuorumAction } from '../schemas/auction';

/**
 * Bidding rules (docs/01 §2 «Правила ставок»). Pure decisions: the server calls them inside the transaction that
 * holds the auction row lock, so the answer is final.
 */
export interface AuctionState {
  status: AuctionStatus;
  version: number;
  startPriceTenge: bigint;
  currentPriceTenge: bigint | null;
  bidsCount: number;
  firstBidDeadlineAt: Date;
  endsAt: Date | null;
  leaderParticipationId: string | null;
  /** Start of the descent (docs/08 §3.2); null — published without it. */
  dutchStartsAt: Date | null;
  /** Stop of applications: the quorum is counted at this moment. */
  admissionClosesAt: Date;
  /** Start of the live session. */
  startsAt: Date;
  /** Admitted buyers needed at the stop of applications (fixed at publication). */
  quorumMin: number;
}

export interface Bidder {
  participationId: string | null;
  participationStatus: ParticipationStatus | null;
  isSeller: boolean;
  userStatus: 'ACTIVE' | 'FROZEN' | 'BANNED' | string;
}

export interface BidRequest {
  expectedVersion: number;
  amountTenge: bigint;
}

export type BidRejection =
  | 'ACCOUNT_BANNED'
  | 'ACCOUNT_FROZEN'
  | 'SELLER_CANNOT_PARTICIPATE'
  | 'NOT_ADMITTED'
  | 'AUCTION_NOT_STARTED'
  | 'AUCTION_PAUSED'
  | 'AUCTION_ENDED'
  | 'BID_STALE_VERSION'
  | 'BID_ALREADY_LEADER'
  | 'BID_AMOUNT_MISMATCH';

export type BidDecision =
  | { ok: true; amountTenge: bigint; first: boolean; version: number; endsAt: Date }
  | { ok: false; code: BidRejection };

/** The only amount the server accepts now: the start price for the first bid, then +3% rounded up to a tenge. */
export function nextAmount(a: Pick<AuctionState, 'startPriceTenge' | 'currentPriceTenge' | 'bidsCount'>, p: PricingParams = DEFAULT_PRICING): bigint {
  if (a.bidsCount === 0 || a.currentPriceTenge === null) return a.startPriceTenge;
  return nextBid(a.currentPriceTenge, p);
}

/** Moment after which nothing is accepted (the first-bid deadline, then the 50 s timer). Null when not running. */
export function biddingDeadline(a: Pick<AuctionState, 'status' | 'firstBidDeadlineAt' | 'endsAt'>): Date | null {
  if (a.status === 'WAIT_FIRST_BID') return a.firstBidDeadlineAt;
  if (a.status === 'ACTIVE') return a.endsAt;
  return null;
}

/**
 * Order of checks: who is asking → is the auction over → admission → is bidding open → is the client up to date →
 * is the amount exact.
 * A bid at or after the deadline is refused even if the finishing job has not run yet.
 */
export function evaluateBid(a: AuctionState, who: Bidder, req: BidRequest, now: Date, timerSeconds: number, p: PricingParams = DEFAULT_PRICING): BidDecision {
  const no = (code: BidRejection): BidDecision => ({ ok: false, code });
  if (who.userStatus === 'BANNED') return no('ACCOUNT_BANNED');
  if (who.userStatus === 'FROZEN') return no('ACCOUNT_FROZEN');
  if (who.isSeller) return no('SELLER_CANNOT_PARTICIPATE');
  // A finished auction answers "ended" to everybody: by then the losers' deposits are already on their way back.
  if (AUCTION_FINAL.includes(a.status)) return no('AUCTION_ENDED');
  if (!who.participationId || who.participationStatus !== 'ADMITTED') return no('NOT_ADMITTED');
  // Before the live session (the descent included) a bid is not a thing yet: the descent has «fix the price».
  if (a.status === 'SCHEDULED' || a.status === 'DUTCH' || a.status === 'READY') return no('AUCTION_NOT_STARTED');
  if (a.status === 'PAUSED') return no('AUCTION_PAUSED');
  const deadline = biddingDeadline(a);
  if (!deadline || now.getTime() >= deadline.getTime()) return no('AUCTION_ENDED');
  if (req.expectedVersion !== a.version) return no('BID_STALE_VERSION');
  if (a.leaderParticipationId && a.leaderParticipationId === who.participationId) return no('BID_ALREADY_LEADER');
  const amount = nextAmount(a, p);
  if (req.amountTenge !== amount) return no('BID_AMOUNT_MISMATCH');
  return {
    ok: true,
    amountTenge: amount,
    first: a.bidsCount === 0,
    version: a.version + 1,
    endsAt: new Date(now.getTime() + timerSeconds * 1000),
  };
}

export interface BidRecord {
  participationId: string;
  seq: number;
  amountTenge: bigint;
}

/** Winner = author of the last accepted bid. Runner-up = author of the highest bid among the other bidders. */
export function pickWinners(bids: readonly BidRecord[]): { winner: BidRecord | null; runnerUp: BidRecord | null } {
  if (bids.length === 0) return { winner: null, runnerUp: null };
  const sorted = [...bids].sort((x, y) => y.seq - x.seq);
  const winner = sorted[0]!;
  const runnerUp = sorted.find((b) => b.participationId !== winner.participationId) ?? null;
  return { winner, runnerUp };
}

export type DueAction = 'DUTCH_START' | 'CLOSE_BOOK' | 'START' | 'UNSOLD' | 'FINISH';

/**
 * What happens when the clock passes a moment (docs/08 §3.1): the descent begins, applications stop (quorum), the
 * live session starts, nobody bid in time, the timer ran out. The stop of applications wins over the start of the
 * descent when both are due (the server was down).
 */
export function dueAction(
  a: Pick<AuctionState, 'status' | 'firstBidDeadlineAt' | 'endsAt' | 'bidsCount' | 'startsAt' | 'admissionClosesAt' | 'dutchStartsAt'>,
  now: Date,
): DueAction | null {
  const t = now.getTime();
  switch (a.status) {
    case 'SCHEDULED':
      if (t >= a.admissionClosesAt.getTime()) return 'CLOSE_BOOK';
      return a.dutchStartsAt && t >= a.dutchStartsAt.getTime() ? 'DUTCH_START' : null;
    case 'DUTCH':
      return t >= a.admissionClosesAt.getTime() ? 'CLOSE_BOOK' : null;
    case 'READY':
      return t >= a.startsAt.getTime() ? 'START' : null;
    case 'WAIT_FIRST_BID':
      return a.bidsCount === 0 && t >= a.firstBidDeadlineAt.getTime() ? 'UNSOLD' : null;
    case 'ACTIVE':
      return a.endsAt && t >= a.endsAt.getTime() ? 'FINISH' : null;
    default:
      return null;
  }
}

/** What the auction row fixed at publication about a missing quorum (docs/09 §3.7). */
export interface QuorumPolicy {
  action: NoQuorumAction;
  /** Automatic postponements already made (manual ones by an admin are not counted). */
  postponedCount: number;
  maxPostpones: number;
}

/**
 * At the stop of applications (D16, docs/09 §3.7): enough admitted buyers → the session will take place. Otherwise
 * the dates move (`POSTPONE`) while automatic postponements are left; then — or without a policy, as auctions
 * published before stage 16 — it is cancelled.
 */
export function closeBookDecision(admitted: number, quorumMin: number, policy?: QuorumPolicy): 'READY' | 'POSTPONE' | 'NO_QUORUM' {
  if (admitted >= quorumMin) return 'READY';
  if (policy?.action === 'POSTPONE' && policy.postponedCount < policy.maxPostpones) return 'POSTPONE';
  return 'NO_QUORUM';
}

/** Statuses in which an auction may be postponed: applications are open or the live session has not begun. */
export const AUCTION_POSTPONABLE: readonly AuctionStatus[] = ['SCHEDULED', 'DUTCH', 'READY'];

export interface PostponeSource {
  status: AuctionStatus;
  startsAt: Date;
  firstBidDeadlineAt: Date;
  admissionClosesAt: Date;
  basePriceTenge: bigint;
  startPriceTenge: bigint;
  dutchSteps: number | null;
  dutchStartsAt: Date | null;
  dutchFrozenAt: Date | null;
  dutchFrozenLevel: number | null;
}

/** By a number of calendar days (same Almaty time of day) or to a new start of the live session. */
export type PostponeBy = { days: number } | { startsAt: Date };

export interface PostponePlan {
  /** Applications are open again: `DUTCH` when the auction has a descent that already began, otherwise `SCHEDULED`. */
  status: 'SCHEDULED' | 'DUTCH';
  admissionClosesAt: Date;
  startsAt: Date;
  firstBidDeadlineAt: Date;
  dutchStartsAt: Date | null;
  dutchFrozenAt: Date | null;
  dutchFrozenLevel: number | null;
}

/**
 * New dates of a postponed auction (docs/09 §3.7). The stop of applications, the live session and the first-bid
 * window move together, so the gaps between them stay. A descent that has begun freezes at the level reached by the
 * old stop (or by «now» for an admin's postponement before it) and is never restarted or raised; a descent that has
 * not begun yet moves with the dates. An already frozen descent stays as it is.
 */
export function postponedSchedule(
  a: PostponeSource,
  by: PostponeBy,
  now: Date,
): { ok: true; plan: PostponePlan } | { ok: false; code: 'INVALID_STATE_TRANSITION' | 'INVALID_SCHEDULE' } {
  if (!AUCTION_POSTPONABLE.includes(a.status)) return { ok: false, code: 'INVALID_STATE_TRANSITION' };
  let shift: (d: Date) => Date;
  if ('days' in by) {
    if (!Number.isInteger(by.days) || by.days < 1) return { ok: false, code: 'INVALID_SCHEDULE' };
    shift = (d) => addCalendarDays(d, by.days);
  } else {
    const delta = by.startsAt.getTime() - a.startsAt.getTime();
    if (!(delta > 0)) return { ok: false, code: 'INVALID_SCHEDULE' };
    shift = (d) => new Date(d.getTime() + delta);
  }
  const admissionClosesAt = shift(a.admissionClosesAt);
  if (admissionClosesAt.getTime() < now.getTime() + MIN_ADMISSION_WINDOW_MS) return { ok: false, code: 'INVALID_SCHEDULE' };
  const base = { admissionClosesAt, startsAt: shift(a.startsAt), firstBidDeadlineAt: shift(a.firstBidDeadlineAt) };
  const schedule = dutchScheduleOf(a);
  if (!schedule) {
    return { ok: true, plan: { ...base, status: 'SCHEDULED', dutchStartsAt: a.dutchStartsAt, dutchFrozenAt: null, dutchFrozenLevel: null } };
  }
  if (schedule.frozen) {
    return {
      ok: true,
      plan: { ...base, status: 'DUTCH', dutchStartsAt: schedule.dutchStartsAt, dutchFrozenAt: schedule.frozen.at, dutchFrozenLevel: schedule.frozen.level },
    };
  }
  if (now.getTime() < schedule.dutchStartsAt.getTime()) {
    return { ok: true, plan: { ...base, status: 'SCHEDULED', dutchStartsAt: shift(schedule.dutchStartsAt), dutchFrozenAt: null, dutchFrozenLevel: null } };
  }
  const at = new Date(Math.min(now.getTime(), a.admissionClosesAt.getTime()));
  return { ok: true, plan: { ...base, status: 'DUTCH', dutchStartsAt: schedule.dutchStartsAt, dutchFrozenAt: at, dutchFrozenLevel: dutchLevelAt(schedule, at) } };
}

/**
 * Start of the live session (docs/08 §3.4): a price fixed on the descent is bid №1 — the session goes straight to
 * ACTIVE with that leader and its timer runs to the end of the first-bid window; otherwise it waits for the first bid
 * at the start price, as in the MVP.
 */
export function startDecision(a: Pick<AuctionState, 'bidsCount' | 'firstBidDeadlineAt'>): { status: 'ACTIVE'; endsAt: Date } | { status: 'WAIT_FIRST_BID' } {
  return a.bidsCount > 0 ? { status: 'ACTIVE', endsAt: a.firstBidDeadlineAt } : { status: 'WAIT_FIRST_BID' };
}

export type DutchFixRejection =
  | 'ACCOUNT_BANNED'
  | 'ACCOUNT_FROZEN'
  | 'SELLER_CANNOT_PARTICIPATE'
  | 'AUCTION_ENDED'
  | 'NOT_ADMITTED'
  | 'DUTCH_NOT_ACTIVE'
  | 'DUTCH_ALREADY_FIXED'
  | 'BID_STALE_VERSION'
  | 'BID_AMOUNT_MISMATCH';

export type DutchFixDecision = { ok: true; amountTenge: bigint; version: number; level: number } | { ok: false; code: DutchFixRejection };

/**
 * «Зафиксировать цену» (docs/08 §3.2): a binding bid №1 at the current price of the descent. The server calls it
 * under the auction row lock with «now» read after the lock. Order: who is asking → is the auction over → admission
 * → is the descent on and before the stop → not fixed yet → is the client up to date → is the amount the current level.
 */
export function evaluateDutchFix(
  a: AuctionState,
  who: Bidder,
  req: BidRequest,
  now: Date,
  schedule: DutchSchedule | null,
  startPriceBp: number,
): DutchFixDecision {
  const no = (code: DutchFixRejection): DutchFixDecision => ({ ok: false, code });
  if (who.userStatus === 'BANNED') return no('ACCOUNT_BANNED');
  if (who.userStatus === 'FROZEN') return no('ACCOUNT_FROZEN');
  if (who.isSeller) return no('SELLER_CANNOT_PARTICIPATE');
  if (AUCTION_FINAL.includes(a.status)) return no('AUCTION_ENDED');
  if (!who.participationId || who.participationStatus !== 'ADMITTED') return no('NOT_ADMITTED');
  if (a.status !== 'DUTCH' || !schedule) return no('DUTCH_NOT_ACTIVE');
  if (now.getTime() >= a.admissionClosesAt.getTime()) return no('DUTCH_NOT_ACTIVE');
  if (a.bidsCount > 0) return no('DUTCH_ALREADY_FIXED');
  if (req.expectedVersion !== a.version) return no('BID_STALE_VERSION');
  const p = dutchPriceAt(schedule, now, startPriceBp);
  if (req.amountTenge !== p.priceTenge) return no('BID_AMOUNT_MISMATCH');
  return { ok: true, amountTenge: p.priceTenge, version: a.version + 1, level: p.level };
}

/** The descent of an auction row, or null when it was published without one. A postponed descent is frozen. */
export function dutchScheduleOf(a: {
  basePriceTenge: bigint;
  startPriceTenge: bigint;
  dutchSteps: number | null;
  dutchStartsAt: Date | null;
  admissionClosesAt: Date;
  dutchFrozenAt?: Date | null;
  dutchFrozenLevel?: number | null;
}): DutchSchedule | null {
  if (!a.dutchStartsAt || !a.dutchSteps || a.dutchStartsAt.getTime() >= a.admissionClosesAt.getTime()) return null;
  return {
    baseTenge: a.basePriceTenge,
    startPriceTenge: a.startPriceTenge,
    steps: a.dutchSteps,
    dutchStartsAt: a.dutchStartsAt,
    admissionClosesAt: a.admissionClosesAt,
    ...(a.dutchFrozenAt && a.dutchFrozenLevel != null ? { frozen: { at: a.dutchFrozenAt, level: a.dutchFrozenLevel } } : {}),
  };
}

/**
 * Resume after a pause (D10): bids are kept, the price is the last accepted one. A running auction gets a fresh
 * full timer; an auction still waiting for its first bid gets back exactly the time the pause took.
 */
export function resumeTimers(
  a: { pausedFrom: 'WAIT_FIRST_BID' | 'ACTIVE'; pausedAt: Date; firstBidDeadlineAt: Date; onlyFixedPrice?: boolean },
  now: Date,
  timerSeconds: number,
): { status: 'WAIT_FIRST_BID' | 'ACTIVE'; firstBidDeadlineAt: Date; endsAt: Date | null } {
  const paused = Math.max(0, now.getTime() - a.pausedAt.getTime());
  if (a.pausedFrom === 'ACTIVE' && a.onlyFixedPrice) {
    // Started from the price fixed on the descent, nobody has raised it yet: the first-bid window is still running,
    // so — like WAIT_FIRST_BID — it gets back exactly the time the pause took.
    const deadline = new Date(a.firstBidDeadlineAt.getTime() + paused);
    return { status: 'ACTIVE', firstBidDeadlineAt: deadline, endsAt: deadline };
  }
  if (a.pausedFrom === 'ACTIVE') {
    return { status: 'ACTIVE', firstBidDeadlineAt: a.firstBidDeadlineAt, endsAt: new Date(now.getTime() + timerSeconds * 1000) };
  }
  return { status: 'WAIT_FIRST_BID', firstBidDeadlineAt: new Date(a.firstBidDeadlineAt.getTime() + paused), endsAt: null };
}

/** Protocol number: «JSO-2026-000123» style, from the year (Almaty) and a running number. */
export function protocolNumber(year: number, n: number): string {
  return `JSO-${year}-${String(n).padStart(6, '0')}`;
}
