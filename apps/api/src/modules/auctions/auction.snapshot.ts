import type { Auction } from '@prisma/client';
import { AUCTION_ADMISSION_OPEN, nextAmount, type AuctionStatus, type PricingParams } from '@jso/shared';
import type { Db } from '../../common/db/prisma.service';
import type { OutboxService } from '../../common/outbox/outbox.service';

export const AUCTION_EVENT = 'realtime.auction';
/** «Заявок: X из Y» changed (a new admission, a refund before the stop). The auction version does not change. */
export const ADMISSIONS_EVENT = 'realtime.auction.admissions';

/** What everybody may see: price, timer, status, version, the descent and the quorum. No names, no history. */
export interface PublicSnapshot {
  auctionId: string;
  lotId: string;
  status: AuctionStatus;
  /** The same as `status`: the phase of the timeline (docs/08 §3.1) the screens are built around. */
  phase: AuctionStatus;
  version: number;
  /** Start of the live session. */
  startsAt: string;
  firstBidDeadlineAt: string;
  endsAt: string | null;
  basePriceTenge: number;
  startPriceTenge: number;
  currentPriceTenge: number | null;
  nextAmountTenge: number;
  bidsCount: number;
  timerSeconds: number;
  pausedReason: string | null;
  /** Stop of applications. */
  admissionClosesAt: string;
  /**
   * The descent: the client computes the price of the moment with `dutchPriceAt` from `@jso/shared` (base price,
   * start price, steps, rate) and the server time — the very function the server checks a fix with.
   */
  dutch: { startsAt: string; closesAt: string; steps: number; startPriceBp: number; frozen: { at: string; level: number } | null } | null;
  /** The price fixed on the descent (bid №1), if any. */
  dutchFixed: { priceTenge: number; at: string } | null;
  /** Admitted buyers: live while applications are open, as counted at the stop afterwards. */
  admittedCount: number;
  quorumMin: number;
  /**
   * The auction was postponed (docs/09 §3.7): automatic postponements made / allowed and the start of the live session
   * before the first postponement. Null — never postponed.
   */
  postponed: { count: number; max: number; originalStartsAt: string } | null;
  serverTime: string;
}

export interface BidView {
  seq: number;
  amountTenge: number;
  pseudonymNo: number;
  acceptedAt: string;
  /** DUTCH — the price fixed on the descent; ENGLISH — a raise in the live session. */
  kind: 'DUTCH' | 'ENGLISH';
}

export interface AuctionEventPayload {
  type: string;
  snapshot: PublicSnapshot;
  /** Only for the participants' room. */
  leaderNo: number | null;
  lastBid: BidView | null;
}

export interface AdmissionsEventPayload {
  auctionId: string;
  lotId: string;
  version: number;
  admittedCount: number;
  quorumMin: number;
}

const OPEN: readonly AuctionStatus[] = ['SCHEDULED', 'DUTCH', 'READY', 'WAIT_FIRST_BID', 'ACTIVE', 'PAUSED'];

export const bidKind = (k: string): BidView['kind'] => (k === 'DUTCH' ? 'DUTCH' : 'ENGLISH');

/**
 * Admitted buyers of an auction for «Заявок: X из Y». While applications are open it is counted (never stored);
 * after the stop it is the number fixed at that moment (auctions closed before stage 11: everybody who got a
 * pseudonym). The caller passes its own transaction to count inside it.
 */
export async function admittedCountOf(db: Db, a: Pick<Auction, 'id' | 'status' | 'admittedAtClose'>): Promise<number> {
  const open = AUCTION_ADMISSION_OPEN.includes(a.status as AuctionStatus);
  if (!open && a.admittedAtClose !== null) return a.admittedAtClose;
  return db.participation.count({ where: { auctionId: a.id, ...(open ? { status: 'ADMITTED' } : { pseudonymNo: { not: null } }) } });
}

export function publicSnapshot(a: Auction, pricing: PricingParams, timerSeconds: number, now: Date, admittedCount: number): PublicSnapshot {
  const status = a.status as AuctionStatus;
  const fixed = a.dutchFixedAt && a.currentPriceTenge !== null ? { priceTenge: Number(a.currentPriceTenge), at: a.dutchFixedAt.toISOString() } : null;
  return {
    auctionId: a.id,
    lotId: a.lotId,
    status,
    phase: status,
    version: a.version,
    startsAt: a.startsAt.toISOString(),
    firstBidDeadlineAt: a.firstBidDeadlineAt.toISOString(),
    endsAt: a.endsAt ? a.endsAt.toISOString() : null,
    basePriceTenge: Number(a.basePriceTenge),
    startPriceTenge: Number(a.startPriceTenge),
    currentPriceTenge: a.currentPriceTenge === null ? null : Number(a.currentPriceTenge),
    nextAmountTenge: OPEN.includes(status) ? Number(nextAmount(a, pricing)) : 0,
    bidsCount: a.bidsCount,
    timerSeconds,
    pausedReason: status === 'PAUSED' ? a.pausedReason : null,
    admissionClosesAt: a.admissionClosesAt.toISOString(),
    dutch:
      a.dutchStartsAt && a.dutchSteps
        ? {
            startsAt: a.dutchStartsAt.toISOString(),
            closesAt: a.admissionClosesAt.toISOString(),
            steps: a.dutchSteps,
            startPriceBp: a.startPriceBp,
            frozen: a.dutchFrozenAt && a.dutchFrozenLevel !== null ? { at: a.dutchFrozenAt.toISOString(), level: a.dutchFrozenLevel } : null,
          }
        : null,
    dutchFixed: fixed,
    admittedCount,
    quorumMin: a.quorumMin,
    postponed: a.originalStartsAt ? { count: a.postponedCount, max: a.maxPostpones, originalStartsAt: a.originalStartsAt.toISOString() } : null,
    serverTime: now.toISOString(),
  };
}

/** Queues the socket broadcast for a committed change of the auction (one event per version). */
export async function enqueueAuctionEvent(
  outbox: OutboxService,
  db: Db,
  type: string,
  snapshot: PublicSnapshot,
  extra: { leaderNo?: number | null; lastBid?: BidView | null } = {},
): Promise<void> {
  const payload: AuctionEventPayload = { type, snapshot, leaderNo: extra.leaderNo ?? null, lastBid: extra.lastBid ?? null };
  await outbox.enqueue(db, {
    type: AUCTION_EVENT,
    payload: payload as unknown as Record<string, never>,
    dedupeKey: `rt:auction:${snapshot.auctionId}:${snapshot.version}`,
  });
}

/**
 * «Заявок: X из Y» for everybody watching (docs/guides/stage-11 §4): a buyer was admitted or got the deposit back
 * while applications are open. Counted in the caller's transaction; `cause` makes the event unique.
 */
export async function enqueueAdmissionsChanged(outbox: OutboxService, db: Db, auctionId: string, cause: string): Promise<void> {
  const a = await db.auction.findUnique({ where: { id: auctionId }, select: { id: true, lotId: true, version: true, quorumMin: true, status: true } });
  if (!a || !AUCTION_ADMISSION_OPEN.includes(a.status as AuctionStatus)) return;
  const admittedCount = await db.participation.count({ where: { auctionId, status: 'ADMITTED' } });
  const payload: AdmissionsEventPayload = { auctionId, lotId: a.lotId, version: a.version, admittedCount, quorumMin: a.quorumMin };
  await outbox.enqueue(db, {
    type: ADMISSIONS_EVENT,
    payload: payload as unknown as Record<string, never>,
    dedupeKey: `rt:auction:${auctionId}:admissions:${cause}`,
  });
}
