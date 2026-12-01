import { nextBid, type PricingParams, DEFAULT_PRICING } from './pricing';
import type { AuctionStatus } from './lot';
import type { ParticipationStatus } from './participation';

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
  if (a.status === 'FINISHED' || a.status === 'UNSOLD' || a.status === 'WITHDRAWN') return no('AUCTION_ENDED');
  if (!who.participationId || who.participationStatus !== 'ADMITTED') return no('NOT_ADMITTED');
  if (a.status === 'SCHEDULED') return no('AUCTION_NOT_STARTED');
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

/** What happens when the clock passes a deadline. */
export function dueAction(a: Pick<AuctionState, 'status' | 'firstBidDeadlineAt' | 'endsAt' | 'bidsCount'> & { startsAt: Date }, now: Date): 'START' | 'UNSOLD' | 'FINISH' | null {
  const t = now.getTime();
  if (a.status === 'SCHEDULED') return t >= a.startsAt.getTime() ? 'START' : null;
  if (a.status === 'WAIT_FIRST_BID') return a.bidsCount === 0 && t >= a.firstBidDeadlineAt.getTime() ? 'UNSOLD' : null;
  if (a.status === 'ACTIVE') return a.endsAt && t >= a.endsAt.getTime() ? 'FINISH' : null;
  return null;
}

/**
 * Resume after a pause (D10): bids are kept, the price is the last accepted one. A running auction gets a fresh
 * full timer; an auction still waiting for its first bid gets back exactly the time the pause took.
 */
export function resumeTimers(
  a: { pausedFrom: 'WAIT_FIRST_BID' | 'ACTIVE'; pausedAt: Date; firstBidDeadlineAt: Date },
  now: Date,
  timerSeconds: number,
): { status: 'WAIT_FIRST_BID' | 'ACTIVE'; firstBidDeadlineAt: Date; endsAt: Date | null } {
  if (a.pausedFrom === 'ACTIVE') {
    return { status: 'ACTIVE', firstBidDeadlineAt: a.firstBidDeadlineAt, endsAt: new Date(now.getTime() + timerSeconds * 1000) };
  }
  const paused = Math.max(0, now.getTime() - a.pausedAt.getTime());
  return { status: 'WAIT_FIRST_BID', firstBidDeadlineAt: new Date(a.firstBidDeadlineAt.getTime() + paused), endsAt: null };
}

/** Protocol number: «JSO-2026-000123» style, from the year (Almaty) and a running number. */
export function protocolNumber(year: number, n: number): string {
  return `JSO-${year}-${String(n).padStart(6, '0')}`;
}
