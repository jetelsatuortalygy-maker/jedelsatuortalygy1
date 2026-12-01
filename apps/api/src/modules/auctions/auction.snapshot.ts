import type { Auction } from '@prisma/client';
import { nextAmount, type AuctionStatus, type PricingParams } from '@jso/shared';
import type { Db } from '../../common/db/prisma.service';
import type { OutboxService } from '../../common/outbox/outbox.service';

export const AUCTION_EVENT = 'realtime.auction';

/** What everybody may see: price, timer, status, version. No names, no history. */
export interface PublicSnapshot {
  auctionId: string;
  lotId: string;
  status: AuctionStatus;
  version: number;
  startsAt: string;
  firstBidDeadlineAt: string;
  endsAt: string | null;
  startPriceTenge: number;
  currentPriceTenge: number | null;
  nextAmountTenge: number;
  bidsCount: number;
  timerSeconds: number;
  pausedReason: string | null;
  serverTime: string;
}

export interface BidView {
  seq: number;
  amountTenge: number;
  pseudonymNo: number;
  acceptedAt: string;
}

export interface AuctionEventPayload {
  type: string;
  snapshot: PublicSnapshot;
  /** Only for the participants' room. */
  leaderNo: number | null;
  lastBid: BidView | null;
}

export function publicSnapshot(a: Auction, pricing: PricingParams, timerSeconds: number, now: Date): PublicSnapshot {
  const status = a.status as AuctionStatus;
  const open = status === 'SCHEDULED' || status === 'WAIT_FIRST_BID' || status === 'ACTIVE' || status === 'PAUSED';
  return {
    auctionId: a.id,
    lotId: a.lotId,
    status,
    version: a.version,
    startsAt: a.startsAt.toISOString(),
    firstBidDeadlineAt: a.firstBidDeadlineAt.toISOString(),
    endsAt: a.endsAt ? a.endsAt.toISOString() : null,
    startPriceTenge: Number(a.startPriceTenge),
    currentPriceTenge: a.currentPriceTenge === null ? null : Number(a.currentPriceTenge),
    nextAmountTenge: open ? Number(nextAmount(a, pricing)) : 0,
    bidsCount: a.bidsCount,
    timerSeconds,
    pausedReason: status === 'PAUSED' ? a.pausedReason : null,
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
