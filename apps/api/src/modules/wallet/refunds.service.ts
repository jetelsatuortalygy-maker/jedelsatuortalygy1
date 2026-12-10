import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma, type Payment, type Refund } from '@prisma/client';
import {
  depositRefundPostings,
  formatTiyn,
  listingFeeRefundPostings,
  paymentMachine,
  refundDestination,
  refundMachine,
  refundToBalancePostings,
  type PaymentStatus,
  type RefundStatus,
} from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import { OutboxRegistry } from '../../common/outbox/outbox.registry';
import { OUTBOX_MAX_ATTEMPTS } from '../../common/outbox/outbox.worker';
import { DomainError } from '../../common/errors/domain-error';
import { NotificationService } from '../notifications/notification.service';
import { LedgerService } from '../ledger/ledger.service';
import { PAYMENT_PROVIDERS, type PaymentProviders, type WebhookEvent } from '../../providers/payments/payment.port';

/**
 * Refunds to the same card (docs/01 §3, docs/06 §1) of buyers' deposits and sellers' entry fees (docs/08 §2). The
 * ledger entry and the refund row are written in the caller's transaction; the provider call happens after commit
 * through the outbox.
 */
@Injectable()
export class RefundsService implements OnModuleInit {
  private readonly logger = new Logger('Refunds');

  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly outbox: OutboxService,
    private readonly registry: OutboxRegistry,
    private readonly notifications: NotificationService,
    private readonly ledger: LedgerService,
    @Inject(PAYMENT_PROVIDERS) private readonly providers: PaymentProviders,
  ) {}

  onModuleInit(): void {
    this.registry.register('refund.execute', (p, meta) => this.execute((p as { refundId: string }).refundId, meta.attempts));
  }

  /**
   * Releases the hold and queues the refund of one paid payment. Idempotent per payment.
   * Returns null when this payment has already been refunded.
   * A deposit releases the participation's hold; an entry fee releases the hold of `ctx.listingFeeId` (the current fee
   * of the lot: after a transfer to a re-listed lot it differs from the fee the payment was made for).
   * Stage 15 (docs/09 §2.5): a payment accepted by transfer or from the balance goes to the user's available balance
   * at once (no bank, no outbox); a card payment goes back to the card through the provider that accepted it.
   */
  async create(
    db: Db,
    payment: Payment,
    amountTiyn: bigint,
    reason: string,
    ctx: { actorUserId?: string | null; lotTitle: string; ip?: string | null; listingFeeId?: string; lotId?: string },
  ): Promise<Refund | null> {
    const key = `refund:${payment.id}`;
    const isFee = payment.purpose === 'LISTING_FEE';
    const holdId = isFee ? (ctx.listingFeeId ?? payment.listingFeeId) : payment.participationId;
    if (!holdId) throw new DomainError('INTERNAL', 500, { reason: 'REFUND_TARGET_MISSING', paymentId: payment.id });
    if (refundDestination(payment.provider) === 'BALANCE') return this.toBalance(db, payment, holdId, amountTiyn, reason, ctx);
    const posted = await this.ledger.post(db, {
      type: isFee ? 'LISTING_FEE_REFUND' : 'DEPOSIT_REFUND',
      refType: isFee ? 'listing_fee' : 'participation',
      refId: holdId,
      idempotencyKey: isFee ? `listing-fee-refund:${payment.id}` : `deposit-refund:${payment.id}`,
      createdBy: ctx.actorUserId ?? null,
      memo: reason,
      postings: isFee ? listingFeeRefundPostings(payment.userId, holdId, amountTiyn) : depositRefundPostings(payment.userId, holdId, amountTiyn),
    });
    if (!posted.created) return null;
    const refund = await db.refund.create({
      data: { paymentId: payment.id, ...(isFee ? { listingFeeId: holdId } : { participationId: holdId }), amountTiyn, idempotencyKey: key, reason },
    });
    await this.outbox.enqueue(db, { type: 'refund.execute', payload: { refundId: refund.id }, dedupeKey: `refund.execute:${refund.id}:0` });
    await this.audit.record(db, {
      actorUserId: ctx.actorUserId ?? null,
      action: isFee ? 'LISTING_FEE_REFUND_CREATED' : 'DEPOSIT_REFUND_CREATED',
      targetType: 'refund',
      targetId: refund.id,
      reason,
      ip: ctx.ip ?? null,
      data: { paymentId: payment.id, [isFee ? 'listingFeeId' : 'participationId']: holdId, amountTiyn: amountTiyn.toString(), entryId: posted.entryId },
    });
    await this.notifications.notify(db, {
      userId: payment.userId,
      type: isFee ? 'LISTING_FEE_REFUNDED' : 'DEPOSIT_REFUND_STARTED',
      vars: { amount: formatTiyn(amountTiyn), title: ctx.lotTitle },
      lotId: ctx.lotId,
      dedupeKey: `refund-started:${refund.id}`,
    });
    return refund;
  }

  /**
   * The refund of a transfer or a balance payment: the hold goes to the available balance in the caller's transaction,
   * the refund row is SUCCEEDED at once and the payment REFUNDED / PARTIALLY_REFUNDED. Same idempotency keys as a card
   * refund (one refund per payment).
   */
  private async toBalance(
    db: Db,
    payment: Payment,
    holdId: string,
    amountTiyn: bigint,
    reason: string,
    ctx: { actorUserId?: string | null; lotTitle: string; ip?: string | null; lotId?: string },
  ): Promise<Refund | null> {
    const isFee = payment.purpose === 'LISTING_FEE';
    const posted = await this.ledger.post(db, {
      type: isFee ? 'LISTING_FEE_REFUND_TO_BALANCE' : 'DEPOSIT_REFUND_TO_BALANCE',
      refType: isFee ? 'listing_fee' : 'participation',
      refId: holdId,
      idempotencyKey: isFee ? `listing-fee-refund:${payment.id}` : `deposit-refund:${payment.id}`,
      createdBy: ctx.actorUserId ?? null,
      memo: reason,
      postings: refundToBalancePostings(payment.userId, holdId, amountTiyn),
    });
    if (!posted.created) return null;
    const now = this.clock.now();
    const refund = await db.refund.create({
      data: {
        paymentId: payment.id,
        ...(isFee ? { listingFeeId: holdId } : { participationId: holdId }),
        amountTiyn,
        idempotencyKey: `refund:${payment.id}`,
        reason,
        destination: 'BALANCE',
        status: 'SUCCEEDED',
        completedAt: now,
      },
    });
    const current = await db.payment.findUniqueOrThrow({ where: { id: payment.id }, select: { status: true } });
    const paid = payment.paidTiyn ?? payment.amountTiyn;
    const next: PaymentStatus = amountTiyn >= paid ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    if (current.status !== next) {
      paymentMachine.assertTransition(current.status as PaymentStatus, next);
      await db.payment.update({ where: { id: payment.id }, data: { status: next } });
    }
    await this.audit.record(db, {
      actorUserId: ctx.actorUserId ?? null,
      action: isFee ? 'LISTING_FEE_REFUNDED_TO_BALANCE' : 'DEPOSIT_REFUNDED_TO_BALANCE',
      targetType: 'refund',
      targetId: refund.id,
      reason,
      ip: ctx.ip ?? null,
      data: { paymentId: payment.id, [isFee ? 'listingFeeId' : 'participationId']: holdId, amountTiyn: amountTiyn.toString(), entryId: posted.entryId },
    });
    await this.notifications.notify(db, {
      userId: payment.userId,
      type: 'REFUND_TO_BALANCE',
      vars: { amount: formatTiyn(amountTiyn), title: ctx.lotTitle },
      lotId: ctx.lotId,
      dedupeKey: `refund-to-balance:${refund.id}`,
      sms: true,
    });
    return refund;
  }

  /** Outbox handler: asks the provider to return the money. Technical errors are retried with backoff. */
  async execute(refundId: string, attempt: number): Promise<void> {
    const refund = await this.prisma.refund.findUnique({ where: { id: refundId }, include: { payment: true } });
    if (!refund || refund.status !== 'PENDING') return;
    if (!refund.payment.providerPaymentId) {
      await this.fail(refundId, 'payment has no provider id');
      return;
    }
    try {
      // The provider that accepted the payment returns it (a card payment stays a card refund after a switch to manual).
      const res = await this.providers.get(refund.payment.provider).refund({
        providerPaymentId: refund.payment.providerPaymentId,
        amountTiyn: refund.amountTiyn,
        idempotencyKey: refund.idempotencyKey,
      });
      if (res.status === 'FAILED') {
        await this.fail(refundId, res.error ?? 'declined by the provider', res.providerRefundId);
      } else if (res.status === 'SUCCEEDED') {
        await this.prisma.refund.update({ where: { id: refundId }, data: { providerRefundId: res.providerRefundId, attempts: { increment: 1 } } });
        await this.complete(refundId);
      } else {
        refundMachine.assertTransition(refund.status as RefundStatus, 'PROCESSING');
        await this.prisma.refund.updateMany({
          where: { id: refundId, status: 'PENDING' },
          data: { status: 'PROCESSING', providerRefundId: res.providerRefundId, attempts: { increment: 1 }, lastError: null },
        });
      }
    } catch (e) {
      const message = (e as Error).message.slice(0, 500);
      if (attempt >= OUTBOX_MAX_ATTEMPTS) {
        await this.fail(refundId, message);
        return;
      }
      await this.prisma.refund.update({ where: { id: refundId }, data: { attempts: { increment: 1 }, lastError: message } });
      throw e; // the outbox retries with exponential backoff
    }
  }

  /** The bank confirmed the refund: mark it done and close the payment. Idempotent. */
  async complete(refundId: string): Promise<void> {
    await this.tx.run(async (db) => {
      await db.$queryRaw`SELECT id FROM refunds WHERE id = ${refundId}::uuid FOR UPDATE`;
      const refund = await db.refund.findUnique({ where: { id: refundId }, include: { payment: true } });
      if (!refund || refund.status === 'SUCCEEDED') return;
      refundMachine.assertTransition(refund.status as RefundStatus, 'SUCCEEDED');
      await db.refund.update({ where: { id: refundId }, data: { status: 'SUCCEEDED', completedAt: this.clock.now(), lastError: null } });
      const done = await db.refund.aggregate({ where: { paymentId: refund.paymentId, status: 'SUCCEEDED' }, _sum: { amountTiyn: true } });
      const paid = refund.payment.paidTiyn ?? refund.payment.amountTiyn;
      const next: PaymentStatus = (done._sum.amountTiyn ?? 0n) >= paid ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
      if (refund.payment.status !== next) {
        paymentMachine.assertTransition(refund.payment.status as PaymentStatus, next);
        await db.payment.update({ where: { id: refund.paymentId }, data: { status: next } });
      }
      const isFee = refund.listingFeeId !== null;
      await this.audit.record(db, {
        action: isFee ? 'LISTING_FEE_REFUND_DONE' : 'DEPOSIT_REFUND_DONE',
        targetType: 'refund',
        targetId: refundId,
        data: { amountTiyn: refund.amountTiyn.toString() },
      });
      await this.notifications.notify(db, {
        userId: refund.payment.userId,
        type: isFee ? 'LISTING_FEE_REFUND_DONE' : 'DEPOSIT_REFUND_DONE',
        vars: { amount: formatTiyn(refund.amountTiyn), title: await this.lotTitle(db, refund) },
        dedupeKey: `refund-done:${refundId}`,
      });
    });
  }

  /** The bank declined or retries are exhausted: the refund waits for an admin (manual retry). */
  async fail(refundId: string, error: string, providerRefundId?: string): Promise<void> {
    await this.tx.run(async (db) => {
      await db.$queryRaw`SELECT id FROM refunds WHERE id = ${refundId}::uuid FOR UPDATE`;
      const refund = await db.refund.findUnique({ where: { id: refundId } });
      if (!refund || refund.status === 'SUCCEEDED' || refund.status === 'FAILED') return;
      refundMachine.assertTransition(refund.status as RefundStatus, 'FAILED');
      await db.refund.update({
        where: { id: refundId },
        data: { status: 'FAILED', lastError: error.slice(0, 500), attempts: { increment: 1 }, ...(providerRefundId ? { providerRefundId } : {}) },
      });
      await this.audit.record(db, {
        action: refund.listingFeeId ? 'LISTING_FEE_REFUND_FAILED' : 'DEPOSIT_REFUND_FAILED',
        targetType: 'refund',
        targetId: refundId,
        data: { error: error.slice(0, 500) },
      });
      const admins = await db.user.findMany({ where: { roles: { hasSome: ['ADMIN', 'OWNER'] }, status: 'ACTIVE' }, select: { id: true } });
      for (const a of admins) {
        await this.notifications.notify(db, {
          userId: a.id,
          type: 'REFUND_FAILED',
          vars: { amount: formatTiyn(refund.amountTiyn) },
          dedupeKey: `refund-failed:${refundId}:${refund.attempts}`,
        });
      }
    });
    this.logger.warn(`Refund ${refundId} failed: ${error}`);
  }

  async onWebhook(e: WebhookEvent): Promise<void> {
    const refund = await this.prisma.refund.findFirst({ where: { providerRefundId: e.providerId } });
    if (!refund) throw new DomainError('NOT_FOUND', 404, { what: 'refund' });
    if (e.status === 'SUCCEEDED') await this.complete(refund.id);
    else await this.fail(refund.id, 'declined by the provider');
  }

  /** Admin: send a failed refund to the bank again. */
  async retry(adminId: string, refundId: string, reason: string, ip: string): Promise<void> {
    await this.tx.run(async (db) => {
      await db.$queryRaw`SELECT id FROM refunds WHERE id = ${refundId}::uuid FOR UPDATE`;
      const refund = await db.refund.findUnique({ where: { id: refundId } });
      if (!refund) throw new DomainError('NOT_FOUND', 404);
      if (refund.status !== 'FAILED') throw new DomainError('REFUND_NOT_RETRYABLE', 409, { status: refund.status });
      refundMachine.assertTransition('FAILED', 'PENDING');
      await db.refund.update({ where: { id: refundId }, data: { status: 'PENDING' } });
      await this.outbox.enqueue(db, {
        type: 'refund.execute',
        payload: { refundId },
        dedupeKey: `refund.execute:${refundId}:${refund.attempts}`,
      });
      await this.audit.record(db, {
        actorUserId: adminId,
        action: refund.listingFeeId ? 'LISTING_FEE_REFUND_RETRY' : 'DEPOSIT_REFUND_RETRY',
        targetType: 'refund',
        targetId: refundId,
        reason,
        ip,
      });
    });
  }

  private async lotTitle(db: Db, refund: { participationId: string | null; listingFeeId: string | null }): Promise<string> {
    const rows = refund.listingFeeId
      ? await db.$queryRaw<Array<{ title: string }>>(Prisma.sql`
          SELECT t.title FROM listing_fees f JOIN lot_translations t ON t.lot_id = f.lot_id
          WHERE f.id = ${refund.listingFeeId}::uuid ORDER BY t.source DESC LIMIT 1`)
      : await db.$queryRaw<Array<{ title: string }>>(Prisma.sql`
          SELECT t.title FROM participations p JOIN auctions a ON a.id = p.auction_id
          JOIN lot_translations t ON t.lot_id = a.lot_id
          WHERE p.id = ${refund.participationId}::uuid ORDER BY t.source DESC LIMIT 1`);
    return rows[0]?.title ?? '';
  }
}
