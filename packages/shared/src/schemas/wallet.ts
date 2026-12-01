import { z } from 'zod';
import { PAYMENT_STATUSES, REFUND_STATUSES } from '../domain/participation';
import { ENTRY_TYPES } from '../domain/ledger';

/** Applying for an auction: the buyer accepts the current deposit terms and the public offer. */
export const applySchema = z.object({
  acceptDepositTerms: z.literal(true, { errorMap: () => ({ message: 'CONSENT_REQUIRED' }) }),
  acceptPublicOffer: z.literal(true, { errorMap: () => ({ message: 'CONSENT_REQUIRED' }) }),
});

export const pageSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const adminPaymentsQuerySchema = pageSchema.extend({
  status: z.enum(PAYMENT_STATUSES).optional(),
});
export const adminRefundsQuerySchema = pageSchema.extend({
  status: z.enum(REFUND_STATUSES).optional(),
});
export const adminJournalQuerySchema = pageSchema.extend({
  type: z.enum(ENTRY_TYPES).optional(),
});

export const demoPayActionSchema = z.object({
  action: z.enum(['success', 'fail', 'delayed', 'double']),
});
