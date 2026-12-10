import { z } from 'zod';

/** A bid: the version the buyer saw and the exact amount they confirmed (docs/01 §2). */
export const bidSchema = z.object({
  expectedVersion: z.coerce.number().int().min(0),
  amountTenge: z
    .union([z.string().regex(/^\d{1,15}$/), z.number().int().positive().max(Number.MAX_SAFE_INTEGER)])
    .transform((v) => BigInt(v)),
});

/** «Зафиксировать цену» on the descent: the version and the exact price of the level the buyer saw (docs/08 §3.2). */
export const dutchFixSchema = bidSchema;

/**
 * Auction settings (docs/08 §3, `platform_settings.auction`). Fixed in the auction row at publication: a change does
 * not touch published auctions.
 */
export interface AuctionSettings {
  /** Admitted buyers needed at the stop of applications (D16). */
  quorumMin: number;
  /** New publications get the descent by default. */
  dutchEnabled: boolean;
  /** Number of drops of the descent (47 × 1% of the base price). */
  dutchSteps: number;
  /** Default stop of applications: this many hours before the live session. */
  admissionStopHours: number;
  /** No quorum at the stop of applications (docs/09 §3.7): `POSTPONE` moves the dates, `CANCEL` is the MVP rule. */
  noQuorumAction: NoQuorumAction;
  /** A postponement moves the dates this many calendar days (same Almaty time of day). */
  postponeDays: number;
  /** Automatic postponements of one auction; after the last one the auction is cancelled. */
  maxPostpones: number;
}

export const NO_QUORUM_ACTIONS = ['POSTPONE', 'CANCEL'] as const;
export type NoQuorumAction = (typeof NO_QUORUM_ACTIONS)[number];

export const DEFAULT_AUCTION_SETTINGS: AuctionSettings = {
  quorumMin: 5,
  dutchEnabled: true,
  dutchSteps: 47,
  admissionStopHours: 12,
  noQuorumAction: 'POSTPONE',
  postponeDays: 7,
  maxPostpones: 3,
};

export const auctionSettingsSchema = z.object({
  quorumMin: z.number().int().min(1).max(100),
  dutchEnabled: z.boolean(),
  dutchSteps: z.number().int().min(1).max(200),
  admissionStopHours: z.number().int().min(0).max(168),
  noQuorumAction: z.enum(NO_QUORUM_ACTIONS),
  postponeDays: z.number().int().min(1).max(60),
  maxPostpones: z.number().int().min(0).max(10),
});

/** Admin: «Перенести торги» (docs/09 §3.7) — by a number of days or to a new start of the live session. */
export const postponeAuctionSchema = z
  .object({
    days: z.number().int().min(1).max(60).optional(),
    startsAt: z.coerce.date().optional(),
    reason: z.string().trim().min(3).max(500),
  })
  .refine((v) => (v.days === undefined) !== (v.startsAt === undefined), { message: 'days or startsAt', path: ['days'] });
export type PostponeAuctionInput = z.infer<typeof postponeAuctionSchema>;

export const pauseSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  /** Empty or missing = every running auction. */
  auctionIds: z.array(z.string().uuid()).max(200).optional(),
});
