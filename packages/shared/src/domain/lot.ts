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

/**
 * Auction statuses (docs/01 §2). SCHEDULED: published, admissions open. WAIT_FIRST_BID: started, waits for the
 * first bid until its deadline. ACTIVE: bids are raising the price. UNSOLD: no first bid in time.
 * WITHDRAWN: removed before the first bid.
 */
export const AUCTION_STATUSES = [
  'SCHEDULED',
  'WAIT_FIRST_BID',
  'ACTIVE',
  'PAUSED',
  'FINISHED',
  'UNSOLD',
  'WITHDRAWN',
] as const;
export type AuctionStatus = (typeof AUCTION_STATUSES)[number];

export const auctionMachine = defineMachine<AuctionStatus>('auction', {
  SCHEDULED: ['WAIT_FIRST_BID', 'WITHDRAWN'],
  WAIT_FIRST_BID: ['ACTIVE', 'PAUSED', 'UNSOLD', 'WITHDRAWN'],
  ACTIVE: ['PAUSED', 'FINISHED'],
  PAUSED: ['WAIT_FIRST_BID', 'ACTIVE', 'WITHDRAWN'],
  FINISHED: [],
  UNSOLD: [],
  WITHDRAWN: [],
});

/** Bidding is going on (or is paused in the middle of it). */
export const AUCTION_LIVE: readonly AuctionStatus[] = ['WAIT_FIRST_BID', 'ACTIVE', 'PAUSED'];
/** Statuses in which a lot may still be withdrawn (and only while there are no bids). */
export const AUCTION_WITHDRAWABLE: readonly AuctionStatus[] = ['SCHEDULED', 'WAIT_FIRST_BID', 'PAUSED'];

/** Card fields an admin can show or hide on the public page. The full address and cadastral number are never public. */
export const LOT_PUBLIC_FIELDS = [
  'city',
  'addressPublic',
  'areaM2',
  'rooms',
  'floor',
  'floorsTotal',
] as const;
export type LotPublicField = (typeof LOT_PUBLIC_FIELDS)[number];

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
