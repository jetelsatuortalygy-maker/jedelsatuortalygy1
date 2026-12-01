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

export const AUCTION_STATUSES = [
  'SCHEDULED',
  'RUNNING',
  'PAUSED',
  'FINISHED',
  'FAILED',
  'CANCELLED',
] as const;
export type AuctionStatus = (typeof AUCTION_STATUSES)[number];

export const auctionMachine = defineMachine<AuctionStatus>('auction', {
  SCHEDULED: ['RUNNING', 'CANCELLED', 'FAILED'],
  RUNNING: ['PAUSED', 'FINISHED', 'FAILED', 'CANCELLED'],
  PAUSED: ['RUNNING', 'CANCELLED'],
  FINISHED: [],
  FAILED: [],
  CANCELLED: [],
});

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
