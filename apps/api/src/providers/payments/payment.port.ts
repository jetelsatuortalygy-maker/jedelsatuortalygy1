export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export interface CreatePaymentRequest {
  /** Our payment id; the provider echoes it back in webhooks. */
  orderId: string;
  amountTiyn: bigint;
  description: string;
  /** Where the browser returns after the payment form. Returning there grants nothing by itself. */
  returnUrl: string;
  webhookUrl: string;
}

export interface ProviderPaymentState {
  status: 'PENDING' | 'PAID' | 'FAILED';
  paidTiyn?: bigint;
  raw?: string;
}

export interface RefundResult {
  providerRefundId: string;
  /** PROCESSING: the final status arrives later by webhook. */
  status: 'PROCESSING' | 'SUCCEEDED' | 'FAILED';
  error?: string;
}

export interface PayoutRequisites {
  type: 'CARD' | 'IBAN';
  token: string;
  holderName?: string;
}

export interface PayoutResult {
  providerPayoutId: string;
  status: 'PROCESSING' | 'SUCCEEDED' | 'FAILED';
  error?: string;
}

/** A verified provider notification, already translated to our vocabulary. */
export interface WebhookEvent {
  /** Unique per notification; a repeated delivery carries the same id. */
  eventId: string;
  kind: 'PAYMENT' | 'REFUND';
  /** Provider id of the payment or refund. */
  providerId: string;
  orderId: string;
  status: 'PAID' | 'FAILED' | 'SUCCEEDED';
  amountTiyn: bigint;
}

export class WebhookSignatureError extends Error {
  constructor(reason: string) {
    super(`webhook signature rejected: ${reason}`);
  }
}

/** Card payments, refunds to the same card and payouts (docs/02 «Провайдеры»). Business code depends only on this. */
export interface PaymentProvider {
  readonly name: string;
  createPayment(req: CreatePaymentRequest): Promise<{ redirectUrl: string; providerPaymentId: string }>;
  getPaymentStatus(providerPaymentId: string): Promise<ProviderPaymentState>;
  refund(req: { providerPaymentId: string; amountTiyn: bigint; idempotencyKey: string }): Promise<RefundResult>;
  payout(req: { requisites: PayoutRequisites; amountTiyn: bigint; idempotencyKey: string }): Promise<PayoutResult>;
  /** Verifies the signature and parses the notification. Throws WebhookSignatureError. */
  verifyWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer): WebhookEvent;
  /** Body the provider expects in answer to a webhook. */
  webhookResponse(accepted: boolean): { contentType: string; body: string };
}
