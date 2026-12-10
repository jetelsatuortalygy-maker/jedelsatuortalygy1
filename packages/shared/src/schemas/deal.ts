import { z } from 'zod';

const reason = z.string().trim().min(3).max(1000);
const code = z.string().trim().regex(/^\d{4,8}$/);

/** Seller's or buyer's refusal: confirmed by an SMS code bound to this deal. */
export const dealRefuseSchema = z.object({ code });
export type DealRefuseInput = z.infer<typeof dealRefuseSchema>;

export const backupAnswerSchema = z.object({ accept: z.boolean() });

/** Admin: appointment at the notary. */
/** The meeting at the notary. Without `notary` and `address` the default notary of the settings is taken (docs/09 §3.6). */
export const notaryMeetingSchema = z.object({
  at: z.string().datetime(),
  notary: z.string().trim().min(2).max(200).optional(),
  address: z.string().trim().min(3).max(300).optional(),
  note: z.string().trim().max(500).optional(),
});
export type NotaryMeetingInput = z.infer<typeof notaryMeetingSchema>;

export const dealReasonSchema = z.object({ reason });
export const dealExtendSchema = z.object({ until: z.string().datetime(), reason });

/** Admin asks for the buyer's default: penalty 100% by default, 50% only with a reason; the ban term is optional. */
export const buyerDefaultSchema = z
  .object({
    percent: z.union([z.literal(100), z.literal(50)]),
    reason,
    banUntil: z.string().datetime().nullable().optional(),
  });
export type BuyerDefaultInput = z.infer<typeof buyerDefaultSchema>;

export const approvalDecisionSchema = z.object({ approve: z.boolean(), note: z.string().trim().max(1000).optional() });
export const finalReviewSchema = z.object({ paymentChecked: z.literal(true), documentsChecked: z.literal(true), note: z.string().trim().max(1000).optional() });
