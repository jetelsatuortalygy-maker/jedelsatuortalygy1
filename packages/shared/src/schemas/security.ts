import { z } from 'zod';
import { REQUISITE_TYPES } from '../domain/payout';

const reason = z.string().trim().min(3).max(1000);
const code = z.string().trim().regex(/^\d{4,8}$/);
const uuid = z.string().uuid();

/** Payout requisites: the holder is always the account owner, so only the type and the number are sent. */
export const requisiteSchema = z.object({ type: z.enum(REQUISITE_TYPES), value: z.string().trim().min(16).max(40), code });
export type RequisiteInput = z.infer<typeof requisiteSchema>;

/** Amount in tiyn as a string of digits (whole tenge). */
const amountTiyn = z.string().regex(/^\d{3,15}$/).refine((v) => BigInt(v) > 0n && BigInt(v) % 100n === 0n, 'AMOUNT_INVALID');
export const payoutCodeSchema = z.object({ amountTiyn });
export const payoutRequestSchema = z.object({ amountTiyn, code });
export type PayoutRequestInput = z.infer<typeof payoutRequestSchema>;

export const phoneChangeStartSchema = z.object({ newPhone: z.string().regex(/^\+7\d{10}$/), code });
export const codeSchema = z.object({ code });

export const disputeOpenSchema = z.object({ reason, fileIds: z.array(uuid).max(10).default([]) });
export const disputeMessageSchema = z.object({ body: z.string().trim().min(1).max(4000), fileIds: z.array(uuid).max(10).default([]) });
export const disputeResolveSchema = z.object({ resolution: reason });

export const manualBanSchema = z
  .object({
    subjectType: z.enum(['IIN', 'BIN', 'IP']),
    userId: uuid.optional(),
    orgId: uuid.optional(),
    ip: z.string().ip().optional(),
    reason,
    /** Empty = permanent (a direct ban is permanent by default). */
    until: z.string().datetime().nullable().optional(),
  })
  .refine((v) => (v.subjectType === 'IIN' ? !!v.userId : v.subjectType === 'BIN' ? !!v.orgId : !!v.ip), 'SUBJECT_REQUIRED');
export type ManualBanInput = z.infer<typeof manualBanSchema>;

export const adjustmentSchema = z.object({
  userId: uuid,
  /** Signed tiyn: positive credits the user, negative debits. */
  amountTiyn: z.string().regex(/^-?\d{1,15}$/).refine((v) => BigInt(v) !== 0n, 'AMOUNT_INVALID'),
  reason,
});
export const refundOverrideSchema = z.object({ participationId: uuid, reason });

export const auditQuerySchema = z.object({
  action: z.string().trim().max(80).optional(),
  targetType: z.string().trim().max(40).optional(),
  targetId: z.string().trim().max(60).optional(),
  actorUserId: uuid.optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  page: z.coerce.number().int().min(1).default(1),
});
