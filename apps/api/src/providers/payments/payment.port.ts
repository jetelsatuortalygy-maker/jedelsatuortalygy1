export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
/** Every adapter by name (stage 15): a payment is refunded and checked by the provider that accepted it. */
export const PAYMENT_PROVIDERS = Symbol('PAYMENT_PROVIDERS');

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
  /** Optional check before a payment row is created (manual: requisites filled, a receipt still in time). */
  assertCanCreate?(req: { purpose: 'DEPOSIT' | 'LISTING_FEE'; admissionClosesAt?: Date }): Promise<void>;
  createPayment(req: CreatePaymentRequest): Promise<{ redirectUrl: string; providerPaymentId: string }>;
  getPaymentStatus(providerPaymentId: string): Promise<ProviderPaymentState>;
  refund(req: { providerPaymentId: string; amountTiyn: bigint; idempotencyKey: string }): Promise<RefundResult>;
  payout(req: { requisites: PayoutRequisites; amountTiyn: bigint; idempotencyKey: string }): Promise<PayoutResult>;
  /** Verifies the signature and parses the notification. Throws WebhookSignatureError. */
  verifyWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer): WebhookEvent;
  /** Body the provider expects in answer to a webhook. */
  webhookResponse(accepted: boolean): { contentType: string; body: string };
}

/**
 * Registry of the payment adapters. `current` takes new payments (PAYMENT_PROVIDER); `get(name)` serves the payments
 * accepted earlier by another one — e.g. a card payment of the simulator refunded while the site runs on `manual`.
 * `balance` (payment from the user's balance) has no adapter: nothing leaves the platform.
 */
export class PaymentProviders {
  private readonly byName: Map<string, PaymentProvider>;

  constructor(
    readonly current: PaymentProvider,
    all: PaymentProvider[],
  ) {
    this.byName = new Map(all.map((p) => [p.name, p]));
    this.byName.set(current.name, current);
  }

  get(name: string): PaymentProvider {
    const p = this.byName.get(name);
    if (!p) throw new Error(`no payment adapter "${name}"`);
    return p;
  }

  has(name: string): boolean {
    return this.byName.has(name);
  }
}
