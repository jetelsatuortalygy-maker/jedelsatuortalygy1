import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { PrismaService } from '../../common/db/prisma.service';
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

export const SIM_REFUND_FAIL_KEY = 'demo:psp:refund-fail';
export const SIM_WEBHOOK_OUTBOX = 'demo.psp.webhook';

export interface SimWebhook {
  headers: Record<string, string>;
  body: string;
}

/**
 * Freedom Pay simulator (docs/05). Keeps the "provider side" in `demo_psp_operations`, signs webhooks
 * with HMAC-SHA256 over the raw body, and delivers them through the same webhook handler as a real
 * provider. The payment form is the site page /demo/pay/{id}.
 */
export class PaymentSimulator implements PaymentProvider {
  readonly name = 'simulator';

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: Redis,
    private readonly secret: string,
    private readonly webUrl: string,
    /** Delay of asynchronous refund confirmations (3 s in demo, 0 in tests). */
    private readonly asyncDelayMs: number,
  ) {}

  async createPayment(req: CreatePaymentRequest): Promise<{ redirectUrl: string; providerPaymentId: string }> {
    const id = `sim_pay_${createHash('sha256').update(req.orderId).digest('hex').slice(0, 24)}`;
    await this.prisma.demoPspOperation.upsert({
      where: { id },
      create: { id, kind: 'PAYMENT', orderId: req.orderId, amountTiyn: req.amountTiyn, description: req.description, returnUrl: req.returnUrl },
      update: {},
    });
    return { providerPaymentId: id, redirectUrl: `${this.webUrl}/demo/pay/${id}` };
  }

  async getPaymentStatus(providerPaymentId: string): Promise<ProviderPaymentState> {
    const op = await this.prisma.demoPspOperation.findUnique({ where: { id: providerPaymentId } });
    if (!op || op.kind !== 'PAYMENT') return { status: 'FAILED', raw: 'unknown payment' };
    if (op.status === 'PAID') return { status: 'PAID', paidTiyn: op.amountTiyn, raw: op.status };
    return { status: op.status === 'FAILED' ? 'FAILED' : 'PENDING', raw: op.status };
  }

  async refund(req: { providerPaymentId: string; amountTiyn: bigint; idempotencyKey: string }): Promise<RefundResult> {
    const id = `sim_ref_${createHash('sha256').update(req.idempotencyKey).digest('hex').slice(0, 24)}`;
    const pay = await this.prisma.demoPspOperation.findUnique({ where: { id: req.providerPaymentId } });
    if (!pay || pay.status !== 'PAID') return { providerRefundId: id, status: 'FAILED', error: 'payment is not paid' };
    // Documented test triggers: the demo switch «возвраты с ошибкой» or an amount ending in 13 tiyn.
    const forcedFail = (await this.redis.get(SIM_REFUND_FAIL_KEY)) === '1' || req.amountTiyn % 100n === 13n;
    if (forcedFail) return { providerRefundId: id, status: 'FAILED', error: 'Демо: банк отклонил возврат' };
    const op = await this.prisma.demoPspOperation.upsert({
      where: { id },
      create: { id, kind: 'REFUND', orderId: pay.orderId, amountTiyn: req.amountTiyn, description: req.providerPaymentId },
      update: {},
    });
    if (op.status === 'SUCCEEDED') return { providerRefundId: id, status: 'SUCCEEDED' };
    // The bank confirms later: schedule the signed notification (delivered by the outbox worker).
    const hook = this.buildWebhook({ kind: 'REFUND', providerId: id, orderId: pay.orderId, status: 'SUCCEEDED', amountTiyn: req.amountTiyn }, 'ok');
    await this.prisma.outboxEvent.createMany({
      data: [{ type: SIM_WEBHOOK_OUTBOX, payload: { ...hook }, dedupeKey: `sim-webhook:${id}`, nextAttemptAt: new Date(Date.now() + this.asyncDelayMs) }],
      skipDuplicates: true,
    });
    return { providerRefundId: id, status: 'PROCESSING' };
  }

  async payout(req: { requisites: PayoutRequisites; amountTiyn: bigint; idempotencyKey: string }): Promise<PayoutResult> {
    const id = `sim_out_${createHash('sha256').update(req.idempotencyKey).digest('hex').slice(0, 24)}`;
    // Demo trigger: a payout whose amount ends in 13 ₸ (e.g. 1 013 ₸) is declined by the «bank».
    if (req.amountTiyn % 10_000n === 1_300n) return { providerPayoutId: id, status: 'FAILED', error: 'Демо: банк отклонил выплату' };
    return { providerPayoutId: id, status: 'SUCCEEDED' };
  }

  verifyWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer): WebhookEvent {
    const given = String(headers['x-signature'] ?? '');
    const expected = this.sign(rawBody);
    const a = Buffer.from(given, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new WebhookSignatureError('HMAC mismatch');
    const p = JSON.parse(rawBody.toString('utf8')) as { eventId: string; kind: 'PAYMENT' | 'REFUND'; providerId: string; orderId: string; status: 'PAID' | 'FAILED' | 'SUCCEEDED'; amountTiyn: string };
    return { eventId: p.eventId, kind: p.kind, providerId: p.providerId, orderId: p.orderId, status: p.status, amountTiyn: BigInt(p.amountTiyn) };
  }

  webhookResponse(accepted: boolean): { contentType: string; body: string } {
    return { contentType: 'application/json', body: JSON.stringify({ ok: accepted }) };
  }

  // ───────── demo-only helpers (the "bank side") ─────────

  sign(rawBody: Buffer | string): string {
    return createHmac('sha256', this.secret).update(rawBody).digest('hex');
  }

  /** Signed notification exactly as it would arrive over HTTP. The same `tag` gives the same eventId (a repeat). */
  buildWebhook(e: Omit<WebhookEvent, 'eventId'>, tag: string): SimWebhook {
    const body = JSON.stringify({ eventId: `${e.providerId}:${tag}`, kind: e.kind, providerId: e.providerId, orderId: e.orderId, status: e.status, amountTiyn: e.amountTiyn.toString() });
    return { headers: { 'x-signature': this.sign(body), 'content-type': 'application/json' }, body };
  }

  async operation(id: string) {
    return this.prisma.demoPspOperation.findUnique({ where: { id } });
  }

  /** The customer pressed a button on the simulated payment form. Returns the notification to deliver. */
  async decide(id: string, paid: boolean): Promise<SimWebhook | null> {
    const op = await this.prisma.demoPspOperation.findUnique({ where: { id } });
    if (!op || op.kind !== 'PAYMENT') return null;
    const status = op.status === 'PENDING' ? (paid ? 'PAID' : 'FAILED') : op.status;
    if (op.status === 'PENDING') await this.prisma.demoPspOperation.update({ where: { id }, data: { status } });
    return this.buildWebhook({ kind: 'PAYMENT', providerId: id, orderId: op.orderId, status: status === 'PAID' ? 'PAID' : 'FAILED', amountTiyn: op.amountTiyn }, 'result');
  }

  async markRefundDone(id: string): Promise<void> {
    await this.prisma.demoPspOperation.updateMany({ where: { id, kind: 'REFUND' }, data: { status: 'SUCCEEDED' } });
  }
}
