import { z } from 'zod';

/** A bid: the version the buyer saw and the exact amount they confirmed (docs/01 §2). */
export const bidSchema = z.object({
  expectedVersion: z.coerce.number().int().min(0),
  amountTenge: z
    .union([z.string().regex(/^\d{1,15}$/), z.number().int().positive().max(Number.MAX_SAFE_INTEGER)])
    .transform((v) => BigInt(v)),
});

export const pauseSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  /** Empty or missing = every running auction. */
  auctionIds: z.array(z.string().uuid()).max(200).optional(),
});
