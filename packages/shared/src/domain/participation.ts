import { defineMachine } from './state-machine';

/** Admission of a buyer to one auction (docs/01 §2–3, docs/03). */
export const PARTICIPATION_STATUSES = [
  'PENDING_PAYMENT',
  'ADMITTED',
  'REJECTED',
  'REFUNDED',
  'HELD_RUNNER_UP',
  'APPLIED_TO_DEAL',
  'FORFEITED',
] as const;
export type ParticipationStatus = (typeof PARTICIPATION_STATUSES)[number];

export const participationMachine = defineMachine<ParticipationStatus>('participation', {
  PENDING_PAYMENT: ['ADMITTED', 'REJECTED'],
  // After the auction: losers are refunded, the runner-up is held, the winner's deposit goes to the deal.
  ADMITTED: ['REFUNDED', 'HELD_RUNNER_UP', 'APPLIED_TO_DEAL'],
  HELD_RUNNER_UP: ['REFUNDED', 'APPLIED_TO_DEAL'],
  APPLIED_TO_DEAL: ['REFUNDED', 'FORFEITED'],
  REJECTED: [],
  REFUNDED: [],
  FORFEITED: [],
});

/** Statuses in which the deposit is still frozen on the platform. */
export const PARTICIPATION_HOLDING: readonly ParticipationStatus[] = ['ADMITTED', 'HELD_RUNNER_UP', 'APPLIED_TO_DEAL'];

/** What a card payment is for: a buyer's deposit (participation) or a seller's entry fee (stage 10). */
export const PAYMENT_PURPOSES = ['DEPOSIT', 'LISTING_FEE'] as const;
export type PaymentPurpose = (typeof PAYMENT_PURPOSES)[number];

export const PAYMENT_STATUSES = ['CREATED', 'PENDING', 'PAID', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const paymentMachine = defineMachine<PaymentStatus>('payment', {
  CREATED: ['PENDING', 'FAILED'],
  PENDING: ['PAID', 'FAILED'],
  PAID: ['REFUNDED', 'PARTIALLY_REFUNDED'],
  PARTIALLY_REFUNDED: ['REFUNDED'],
  // A provider may confirm money after reporting a failure; real money is never ignored (it is admitted or refunded).
  FAILED: ['PAID'],
  REFUNDED: [],
});

export const REFUND_STATUSES = ['PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export const refundMachine = defineMachine<RefundStatus>('refund', {
  PENDING: ['PROCESSING', 'SUCCEEDED', 'FAILED'],
  PROCESSING: ['SUCCEEDED', 'FAILED'],
  FAILED: ['PENDING'], // manual or automatic retry
  SUCCEEDED: [],
});

/** Public name of a bidder inside one auction: «Участник 7». The number is unique within the auction. */
export function pseudonym(no: number): string {
  return `Участник ${no}`;
}
