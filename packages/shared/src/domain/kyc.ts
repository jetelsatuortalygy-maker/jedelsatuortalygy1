import { defineMachine } from './state-machine';

/**
 * Account level in the «до ТОО» mode (docs/09 §1.3). A user without a `person_profiles` row is `NONE` (phone only).
 * The анкета (ФИО, ИИН or passport, photo of the document) moves it to `PENDING`; an administrator decides.
 * Profiles created by Smart Bridge or ЭЦП are `VERIFIED` from the start.
 */
export const KYC_STATUSES = ['NONE', 'PENDING', 'VERIFIED', 'REJECTED'] as const;
export type KycStatus = (typeof KYC_STATUSES)[number];

export const kycMachine = defineMachine<KycStatus>('kyc', {
  NONE: ['PENDING'],
  PENDING: ['VERIFIED', 'REJECTED'],
  // A rejected анкета may be sent again; a verified one is changed only by an administrator.
  REJECTED: ['PENDING'],
  VERIFIED: [],
});

/** Actions open from the moment the анкета is sent (the admin may still be checking it). */
export const KYC_PENDING_ACTIONS = ['DRAFT_LOT', 'APPLY', 'UPLOAD_RECEIPT'] as const;
/** Actions that need a verified анкета. */
export const KYC_VERIFIED_ACTIONS = [
  'ADMIT',
  'BID',
  'SUBMIT_LOT',
  'DEAL',
  'WITHDRAW',
  'ADD_COMPANY',
] as const;
export type KycAction = (typeof KYC_PENDING_ACTIONS)[number] | (typeof KYC_VERIFIED_ACTIONS)[number];

export function kycAllows(status: KycStatus, action: KycAction): boolean {
  if (status === 'VERIFIED') return true;
  if (status === 'PENDING') return (KYC_PENDING_ACTIONS as readonly string[]).includes(action);
  return false;
}

/**
 * The error a refused action returns: `KYC_PENDING` when only the administrator's decision is missing,
 * `KYC_REQUIRED` when the person has to fill in (or fix) the анкета. `null` = allowed.
 */
export function kycDenial(status: KycStatus, action: KycAction): 'KYC_REQUIRED' | 'KYC_PENDING' | null {
  if (kycAllows(status, action)) return null;
  return status === 'PENDING' ? 'KYC_PENDING' : 'KYC_REQUIRED';
}

/** Reasons an administrator picks when rejecting an анкета (plus free text). */
export const KYC_REJECT_REASONS = [
  'PHOTO_UNREADABLE',
  'DATA_MISMATCH',
  'DOCUMENT_EXPIRED',
  'NOT_A_DOCUMENT',
  'OTHER',
] as const;
export type KycRejectReason = (typeof KYC_REJECT_REASONS)[number];
