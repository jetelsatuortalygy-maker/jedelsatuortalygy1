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
}

export const DEFAULT_AUCTION_SETTINGS: AuctionSettings = { quorumMin: 5, dutchEnabled: true, dutchSteps: 47, admissionStopHours: 12 };

export const auctionSettingsSchema = z.object({
  quorumMin: z.number().int().min(1).max(100),
  dutchEnabled: z.boolean(),
  dutchSteps: z.number().int().min(1).max(200),
  admissionStopHours: z.number().int().min(0).max(168),
});

export const pauseSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  /** Empty or missing = every running auction. */
  auctionIds: z.array(z.string().uuid()).max(200).optional(),
});
