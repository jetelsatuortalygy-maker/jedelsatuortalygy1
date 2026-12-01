import { createHash, randomBytes } from 'node:crypto';
import { CircuitBreaker, ProviderError } from '../http';
import type {
  CreatePaymentRequest,
  PaymentProvider,
  PayoutRequisites,
  PayoutResult,
  ProviderPaymentState,
  RefundResult,
  WebhookEvent,
} from './payment.port';
import { WebhookSignatureError } from './payment.port';

/**
 * Freedom Pay (freedompay.kz, former PayBox) merchant API adapter.
 *
 * - init_payment.php  — creates a payment, returns pg_payment_id and pg_redirect_url;
 * - get_status3.php   — payment status by pg_payment_id;
 * - revoke.php        — full or partial refund to the same card;
 * - result URL        — the provider POSTs form fields (pg_order_id, pg_payment_id, pg_result, pg_amount, pg_salt, pg_sig).
 *
 * Every request and notification is signed: pg_sig = md5(script;value1;…;valueN;secret) where the values are
 * the parameters sorted by name. Keys come from env only (FREEDOMPAY_MERCHANT_ID, FREEDOMPAY_SECRET_KEY).
 *
 * TODO(real): confirm field names against the merchant's contract documentation and test in pg_testing_mode
 * once the ТОО has an agreement; payouts use a separate product and key (FREEDOMPAY_PAYOUT_SECRET_KEY).
 */
export class FreedomPayProvider implements PaymentProvider {
  readonly name = 'freedompay';
  private readonly breaker = new CircuitBreaker('freedompay');

  constructor(
    private readonly baseUrl: string,
    private readonly merchantId: string,
    private readonly secretKey: string,
    private readonly testingMode: boolean,
  ) {
    if (!merchantId || !secretKey) throw new Error('FREEDOMPAY_MERCHANT_ID and FREEDOMPAY_SECRET_KEY are required');
  }

  static signature(script: string, params: Record<string, string>, secret: string): string {
    const values = Object.keys(params)
      .filter((k) => k !== 'pg_sig')
      .sort()
      .map((k) => params[k]);
    return createHash('md5').update([script, ...values, secret].join(';')).digest('hex');
  }

  private static amount(tiyn: bigint): string {
    return `${tiyn / 100n}.${(tiyn % 100n).toString().padStart(2, '0')}`;
  }

  private static toTiyn(amount: string | undefined): bigint {
    const [whole, frac = ''] = (amount ?? '0').split('.');
    return BigInt(whole) * 100n + BigInt((frac + '00').slice(0, 2));
  }

  private static tag(xml: string, name: string): string | undefined {
    return new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1];
  }

  private async call(script: string, params: Record<string, string>): Promise<string> {
    const signed: Record<string, string> = { ...params, pg_merchant_id: this.merchantId, pg_salt: randomBytes(8).toString('hex') };
    signed.pg_sig = FreedomPayProvider.signature(script, signed, this.secretKey);
    return this.breaker.run(async () => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15_000);
      try {
        const res = await fetch(`${this.baseUrl}/${script}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(signed).toString(),
          signal: ctrl.signal,
        });
        if (!res.ok) throw new ProviderError('PROVIDER_UNAVAILABLE', this.name, `HTTP ${res.status}`);
        return await res.text();
      } catch (e) {
        if (e instanceof ProviderError) throw e;
        throw new ProviderError((e as Error).name === 'AbortError' ? 'PROVIDER_TIMEOUT' : 'PROVIDER_UNAVAILABLE', this.name, (e as Error).message);
      } finally {
        clearTimeout(timer);
      }
    });
  }

  async createPayment(req: CreatePaymentRequest): Promise<{ redirectUrl: string; providerPaymentId: string }> {
    const xml = await this.call('init_payment.php', {
      pg_order_id: req.orderId,
      pg_amount: FreedomPayProvider.amount(req.amountTiyn),
      pg_currency: 'KZT',
      pg_description: req.description,
      pg_result_url: req.webhookUrl,
      pg_request_method: 'POST',
      pg_success_url: req.returnUrl,
      pg_failure_url: req.returnUrl,
      pg_testing_mode: this.testingMode ? '1' : '0',
    });
    const id = FreedomPayProvider.tag(xml, 'pg_payment_id');
    const url = FreedomPayProvider.tag(xml, 'pg_redirect_url');
    if (FreedomPayProvider.tag(xml, 'pg_status') !== 'ok' || !id || !url) {
      throw new ProviderError('PROVIDER_UNAVAILABLE', this.name, FreedomPayProvider.tag(xml, 'pg_error_description') ?? 'init_payment failed');
    }
    return { providerPaymentId: id, redirectUrl: url.replace(/&amp;/g, '&') };
  }

  async getPaymentStatus(providerPaymentId: string): Promise<ProviderPaymentState> {
    const xml = await this.call('get_status3.php', { pg_payment_id: providerPaymentId });
    const raw = FreedomPayProvider.tag(xml, 'pg_payment_status') ?? 'unknown';
    if (raw === 'success') return { status: 'PAID', paidTiyn: FreedomPayProvider.toTiyn(FreedomPayProvider.tag(xml, 'pg_amount')), raw };
    if (raw === 'error' || raw === 'failed' || raw === 'revoked' || raw === 'incomplete') return { status: 'FAILED', raw };
    return { status: 'PENDING', raw };
  }

  async refund(req: { providerPaymentId: string; amountTiyn: bigint; idempotencyKey: string }): Promise<RefundResult> {
    const xml = await this.call('revoke.php', { pg_payment_id: req.providerPaymentId, pg_refund_amount: FreedomPayProvider.amount(req.amountTiyn) });
    const id = `${req.providerPaymentId}:revoke:${req.idempotencyKey}`;
    if (FreedomPayProvider.tag(xml, 'pg_status') === 'ok') return { providerRefundId: id, status: 'SUCCEEDED' };
    return { providerRefundId: id, status: 'FAILED', error: FreedomPayProvider.tag(xml, 'pg_error_description') ?? 'revoke failed' };
  }

  async payout(_req: { requisites: PayoutRequisites; amountTiyn: bigint; idempotencyKey: string }): Promise<PayoutResult> {
    // TODO(real): Freedom Pay payouts (card/IBAN) are a separate agreement and API; wire it when the ТОО signs it.
    throw new ProviderError('PROVIDER_UNAVAILABLE', this.name, 'payouts are not configured');
  }

  verifyWebhook(_headers: Record<string, string | string[] | undefined>, rawBody: Buffer): WebhookEvent {
    const params = Object.fromEntries(new URLSearchParams(rawBody.toString('utf8')));
    const given = params.pg_sig ?? '';
    // The script name is the last segment of the result URL.
    const expected = FreedomPayProvider.signature('freedompay', params, this.secretKey);
    if (!given || given !== expected) throw new WebhookSignatureError('pg_sig mismatch');
    if (!params.pg_payment_id || !params.pg_order_id) throw new WebhookSignatureError('missing fields');
    return {
      eventId: `${params.pg_payment_id}:${params.pg_result}`,
      kind: 'PAYMENT',
      providerId: params.pg_payment_id,
      orderId: params.pg_order_id,
      status: params.pg_result === '1' ? 'PAID' : 'FAILED',
      amountTiyn: FreedomPayProvider.toTiyn(params.pg_amount),
    };
  }

  webhookResponse(accepted: boolean): { contentType: string; body: string } {
    const fields: Record<string, string> = { pg_status: accepted ? 'ok' : 'rejected', pg_salt: randomBytes(8).toString('hex') };
    const sig = FreedomPayProvider.signature('freedompay', fields, this.secretKey);
    return {
      contentType: 'application/xml',
      body: `<?xml version="1.0" encoding="utf-8"?><response><pg_status>${fields.pg_status}</pg_status><pg_salt>${fields.pg_salt}</pg_salt><pg_sig>${sig}</pg_sig></response>`,
    };
  }
}
