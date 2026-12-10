import { defineMachine } from './state-machine';

/** Lot statuses (docs/01 §4). */
export const LOT_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'NEEDS_CHANGES',
  'APPROVED',
  'PUBLISHED',
  'CLOSED',
  'REJECTED',
  'WITHDRAWN',
] as const;
export type LotStatus = (typeof LOT_STATUSES)[number];

export const lotMachine = defineMachine<LotStatus>('lot', {
  DRAFT: ['SUBMITTED'],
  SUBMITTED: ['NEEDS_CHANGES', 'APPROVED', 'REJECTED'],
  NEEDS_CHANGES: ['SUBMITTED'],
  APPROVED: ['PUBLISHED'],
  PUBLISHED: ['CLOSED', 'WITHDRAWN'],
  CLOSED: [],
  REJECTED: [],
  WITHDRAWN: [],
});

/** Seller may edit the card only in these statuses; after publication any change needs a new moderation. */
export const LOT_EDITABLE: readonly LotStatus[] = ['DRAFT', 'NEEDS_CHANGES'];

/** A lot in these statuses holds its asset: one such lot per asset (partial unique index `lots_one_active_per_asset`). */
export const LOT_ACTIVE: readonly LotStatus[] = ['SUBMITTED', 'NEEDS_CHANGES', 'APPROVED', 'PUBLISHED'];

/**
 * Auction statuses (docs/01 §2, docs/08 §3.5). SCHEDULED: published, the descent has not begun (or there is none);
 * applications are accepted. DUTCH: the price goes down, applications are accepted, an admitted buyer may fix the
 * price. READY: applications closed, the quorum is there, the live session waits for its start. WAIT_FIRST_BID:
 * started, waits for the first bid until its deadline. ACTIVE: bids are raising the price (or the price fixed on the
 * descent leads). UNSOLD: no first bid in time. NO_QUORUM: fewer admitted buyers than the quorum at the stop of
 * applications. WITHDRAWN: removed before the first bid.
 */
export const AUCTION_STATUSES = [
  'SCHEDULED',
  'DUTCH',
  'READY',
  'WAIT_FIRST_BID',
  'ACTIVE',
  'PAUSED',
  'FINISHED',
  'UNSOLD',
  'NO_QUORUM',
  'WITHDRAWN',
] as const;
export type AuctionStatus = (typeof AUCTION_STATUSES)[number];

export const auctionMachine = defineMachine<AuctionStatus>('auction', {
  SCHEDULED: ['DUTCH', 'READY', 'NO_QUORUM', 'WITHDRAWN'],
  DUTCH: ['READY', 'NO_QUORUM', 'WITHDRAWN'],
  // READY → SCHEDULED | DUTCH: an admin postpones the auction before the live session (docs/09 §3.7).
  READY: ['WAIT_FIRST_BID', 'ACTIVE', 'WITHDRAWN', 'SCHEDULED', 'DUTCH'],
  WAIT_FIRST_BID: ['ACTIVE', 'PAUSED', 'UNSOLD', 'WITHDRAWN'],
  ACTIVE: ['PAUSED', 'FINISHED'],
  PAUSED: ['WAIT_FIRST_BID', 'ACTIVE', 'WITHDRAWN'],
  FINISHED: [],
  UNSOLD: [],
  NO_QUORUM: [],
  WITHDRAWN: [],
});

/** Bidding is going on (or is paused in the middle of it). */
export const AUCTION_LIVE: readonly AuctionStatus[] = ['WAIT_FIRST_BID', 'ACTIVE', 'PAUSED'];
/** Applications (deposits) are accepted in these statuses — and only before `admissionClosesAt`. */
export const AUCTION_ADMISSION_OPEN: readonly AuctionStatus[] = ['SCHEDULED', 'DUTCH'];
/** Statuses in which a lot may still be withdrawn (and only while there are no bids, the fixed price included). */
export const AUCTION_WITHDRAWABLE: readonly AuctionStatus[] = ['SCHEDULED', 'DUTCH', 'READY', 'WAIT_FIRST_BID', 'PAUSED'];
/** Published, the live session is still ahead (catalog «Скоро»). */
export const AUCTION_UPCOMING: readonly AuctionStatus[] = ['SCHEDULED', 'DUTCH', 'READY'];
/** The end: nothing happens to the auction any more. */
export const AUCTION_FINAL: readonly AuctionStatus[] = ['FINISHED', 'UNSOLD', 'NO_QUORUM', 'WITHDRAWN'];

/** Kazakhstan cities for the catalog filter (free text is allowed, this is the suggestion list). */
export const CITIES = [
  'Алматы',
  'Астана',
  'Шымкент',
  'Караганда',
  'Актобе',
  'Тараз',
  'Павлодар',
  'Усть-Каменогорск',
  'Семей',
  'Атырау',
  'Костанай',
  'Кызылорда',
  'Уральск',
  'Петропавловск',
  'Актау',
  'Туркестан',
  'Кокшетау',
  'Талдыкорган',
  'Экибастуз',
  'Конаев',
] as const;
