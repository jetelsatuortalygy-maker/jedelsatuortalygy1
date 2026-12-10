import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { nextReceiptDeadline, receiptDeadline, refCode, requisitesFilled, type ManualTransferStatus } from '@jso/shared';
import type { PrismaService } from '../../common/db/prisma.service';
import type { ClockService } from '../../common/clock/clock.service';
import type { SettingsService } from '../../common/settings/settings.service';
import { DomainError } from '../../common/errors/domain-error';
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

export const MANUAL_PAYMENT_PREFIX = 'mt_';
export const MANUAL_PAYOUT_PREFIX = 'mp_';

/** The recipient's requisites, approved by a second administrator (docs/09 §2.7). Not filled → payments closed. */
export async function paymentRequisitesOf(prisma: Pick<PrismaService, 'operatorSetting'>): Promise<unknown> {
  const row = await prisma.operatorSetting.findUnique({ where: { key: 'paymentRequisites' } });
  return row?.valueJson ?? null;
}

/**
 * Payment by bank requisites with a receipt («до ТОО», docs/09 §2.1). Not a simulator: allowed in production.
 * `createPayment` opens a transfer with a payment code and sends the payer to our own page `/pay/:paymentId`; the
 * money is confirmed by an administrator against the bank statement (ManualPaymentsService → PaymentsService.applyResult).
 * Refunds never reach a bank: they go to the user's balance (RefundsService). Payouts become operations an
 * administrator sends by hand (`manual_payouts`).
 */
export class ManualPaymentProvider implements PaymentProvider {
  readonly name = 'manual';

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly clock: ClockService,
    private readonly webUrl: string,
  ) {}

  /** Checked before a payment row is created: requisites filled, an advance still in time for a receipt. */
  async assertCanCreate(req: { purpose: 'DEPOSIT' | 'LISTING_FEE'; admissionClosesAt?: Date }): Promise<void> {
    if (!requisitesFilled(await paymentRequisitesOf(this.prisma))) throw new DomainError('PAYMENT_REQUISITES_MISSING', 409);
    if (req.purpose === 'DEPOSIT' && req.admissionClosesAt) {
      const s = await this.settings.get('manualPayments');
      const deadline = receiptDeadline(req.admissionClosesAt, s);
      if (this.clock.now() >= deadline) throw new DomainError('RECEIPT_DEADLINE_PASSED', 409, { deadline: deadline.toISOString() });
    }
  }

  async createPayment(req: CreatePaymentRequest): Promise<{ redirectUrl: string; providerPaymentId: string }> {
    await this.assertRequisites();
    const existing = await this.prisma.manualTransfer.findUnique({ where: { paymentId: req.orderId } });
    const transfer = existing ?? (await this.openTransfer(req));
    return { redirectUrl: `${this.webUrl}/pay/${req.orderId}`, providerPaymentId: `${MANUAL_PAYMENT_PREFIX}${transfer.id}` };
  }

  private async assertRequisites(): Promise<void> {
    if (!requisitesFilled(await paymentRequisitesOf(this.prisma))) throw new DomainError('PAYMENT_REQUISITES_MISSING', 409);
  }

  private async openTransfer(req: CreatePaymentRequest) {
    const pay = await this.prisma.payment.findUniqueOrThrow({
      where: { id: req.orderId },
      include: { participation: { include: { auction: { select: { admissionClosesAt: true } } } } },
    });
    const s = await this.settings.get('manualPayments');
    const now = this.clock.now();
    const auctionDeadline = pay.participation ? receiptDeadline(pay.participation.auction.admissionClosesAt, s) : null;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.manualTransfer.create({
          data: {
            paymentId: pay.id,
            userId: pay.userId,
            refCode: refCode(randomBytes(6)),
            amountTiyn: pay.amountTiyn,
            receiptDeadlineAt: nextReceiptDeadline(now, s, auctionDeadline),
            auctionDeadlineAt: auctionDeadline,
          },
        });
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') throw e;
        // Two requests for one payment: the other one created it. Otherwise a payment code collided: try another.
        const other = await this.prisma.manualTransfer.findUnique({ where: { paymentId: pay.id } });
        if (other) return other;
        if (attempt >= 5) throw e;
      }
    }
  }

  async getPaymentStatus(providerPaymentId: string): Promise<ProviderPaymentState> {
    const id = providerPaymentId.startsWith(MANUAL_PAYMENT_PREFIX) ? providerPaymentId.slice(MANUAL_PAYMENT_PREFIX.length) : providerPaymentId;
    const t = await this.prisma.manualTransfer.findUnique({ where: { id } });
    if (!t) return { status: 'FAILED', raw: 'unknown transfer' };
    const st = t.status as ManualTransferStatus;
    if (st === 'CONFIRMED') return { status: 'PAID', paidTiyn: t.receivedTiyn ?? t.amountTiyn, raw: `manual:${t.bankRef ?? ''}` };
    if (st === 'EXPIRED' || st === 'CANCELLED' || st === 'FAILED_ATTEMPTS') return { status: 'FAILED', raw: `manual:${st}` };
    return { status: 'PENDING', raw: `manual:${st}` };
  }

  /** Never called: RefundsService sends refunds of transfers to the balance (docs/09 §2.5). */
  async refund(): Promise<RefundResult> {
    throw new DomainError('INTERNAL', 500, { reason: 'MANUAL_REFUND_GOES_TO_BALANCE' });
  }

  /**
   * An approved payout becomes an operation for an administrator («К отправке»): the requisites are copied as they
   * are now (encrypted), the answer is PROCESSING and the money stays frozen until «Отправлено» / «Не удалось».
   */
  async payout(req: { requisites: PayoutRequisites; amountTiyn: bigint; idempotencyKey: string }): Promise<PayoutResult> {
    const payoutId = req.idempotencyKey.replace(/^payout:/, '');
    const p = await this.prisma.payout.findUniqueOrThrow({ where: { id: payoutId } });
    const r = await this.prisma.payoutRequisite.findUniqueOrThrow({ where: { id: p.requisitesId } });
    const s = await this.settings.get('manualPayments');
    const op = await this.prisma.manualPayout.upsert({
      where: { payoutId },
      create: {
        payoutId,
        userId: p.userId,
        amountTiyn: p.amountTiyn,
        requisitesType: r.type,
        requisitesEnc: r.valueEnc,
        requisitesMasked: r.masked,
        holderName: r.holderName,
        dueAt: new Date(this.clock.now().getTime() + s.payoutHours * 3_600_000),
      },
      update: {},
    });
    return { providerPayoutId: `${MANUAL_PAYOUT_PREFIX}${op.id}`, status: 'PROCESSING' };
  }

  verifyWebhook(): WebhookEvent {
    throw new WebhookSignatureError('the manual provider has no webhooks');
  }

  webhookResponse(accepted: boolean): { contentType: string; body: string } {
    return { contentType: 'application/json', body: JSON.stringify({ accepted }) };
  }
}
