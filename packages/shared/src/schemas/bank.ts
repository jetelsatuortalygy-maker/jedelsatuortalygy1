import { z } from 'zod';
import { ORGANIZATION_KINDS } from '../domain/bank';

const reason = z.string().trim().min(3).max(1000);

/** Admin marks an organization as a bank: its licence number and the reason (docs/08 §4). */
export const bankAccreditSchema = z.object({
  /** Licence of the National Bank / ARDFM, e.g. «1.2.34/567». */
  licenseNo: z
    .string()
    .trim()
    .min(3)
    .max(40)
    .regex(/^[0-9A-Za-zА-Яа-яЁё./\-№ ]+$/, { message: 'INVALID_VALUE' }),
  reason,
});
export type BankAccreditInput = z.output<typeof bankAccreditSchema>;

/** Admin takes the bank status off (refused while the bank has open lots on a bank basis). */
export const bankRevokeSchema = z.object({ reason });

/**
 * Admin list of organizations: kind (the «Банки» tab: BANK — accredited, BANK_REQUESTED — companies that asked for
 * the bank status and wait for it), search by name or exact БИН, page.
 */
export const adminOrganizationsQuerySchema = z.object({
  kind: z.enum([...ORGANIZATION_KINDS, 'BANK_REQUESTED']).optional(),
  search: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
});
export type AdminOrganizationsQuery = z.output<typeof adminOrganizationsQuerySchema>;

/**
 * Admin returns a PAID seller's entry fee of a lot no auction depends on (a draft, returned for changes, rejected, or
 * closed with the auction over) — to the same card, like the seller's own «Вернуть взнос».
 */
export const adminListingFeeRefundSchema = z.object({ reason });
