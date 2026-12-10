import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Payment } from '@prisma/client';
import { depositInPostings, formatTiyn, paymentMachine, participationMachine, pseudonym, type PaymentStatus, type ParticipationStatus } from '@jso/shared';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { NotificationService } from '../notifications/notification.service';
import { LedgerService } from '../ledger/ledger.service';
import { PAYMENT_PROVIDER, WebhookSignatureError, type PaymentProvider, type WebhookEvent } from '../../providers/payments/payment.port';
import { ParticipationService, titleOf } from './participation.service';
import { RefundsService } from './refunds.service';
import { ListingFeeService } from './listing-fee.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import { enqueueAdmissionsChanged } from '../auctions/auction.snapshot';
import { KycGuard } from '../sanctions/kyc-guard.service';

export interface PaymentResult {
  status: 'PAID' | 'FAILED';
  paidTiyn?: bigint;
  raw?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Card payments (docs/01 §3, docs/04 этап 4): buyers' deposits and sellers' entry fees (docs/08 §2, `purpose`).
 * Admission (or a paid fee) is granted only by a verified provider notification or a server-side status request —
 * never by the browser returning to a "success" page. Signature, webhook, sync and the sweeper are shared.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger('Payments');

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly notifications: NotificationService,
    private readonly ledger: LedgerService,
    private readonly participations: ParticipationService,
    private readonly refunds: RefundsService,
    private readonly fees: ListingFeeService,
    private readonly outbox: OutboxService,
    private readonly kyc: KycGuard,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  view(p: Payment) {
    return { id: p.id, status: p.status, amountTiyn: p.amountTiyn, redirectUrl: p.status === 'PENDING' ? p.redirectUrl : null, paidAt: p.paidAt };
  }

  /** Creates (or continues) the deposit payment and returns the provider's payment page. */
  async startDeposit(userId: string, actingSubject: string, participationId: string, ip: string) {
    const part = await this.prisma.participation.findUnique({ where: { id: participationId } });
    if (!part || part.userId !== userId) throw new DomainError('NOT_FOUND', 404);
    const a = await this.participations.auctionWithLot(part.auctionId);
    const payment = await this.tx.run(async (db) => {
      const p = await db.participation.findUniqueOrThrow({ where: { id: participationId } });
      if (p.status !== 'PENDING_PAYMENT')
        throw new DomainError(p.status === 'ADMITTED' ? 'ALREADY_ADMITTED' : 'ADMISSION_CLOSED', 409);
      if (a.lot.status !== 'PUBLISHED' || !this.participations.isOpen(a))
        throw new DomainError('ADMISSION_CLOSED', 409);
      // A card payment admits at once, so it needs a verified анкета (stage 14); a transfer with a receipt (stage 15)
      // may be sent while the анкета is still checked.
      await this.participations.assertEligible(db, userId, actingSubject, a.lot, 'ADMIT');
      const open = await db.payment.findFirst({
        where: { participationId, status: { in: ['CREATED', 'PENDING'] } },
        orderBy: { createdAt: 'desc' },
      });
      if (open) return open;
      const created = await db.payment.create({ data: { userId, participationId, provider: this.provider.name, amountTiyn: p.depositTiyn } });
      await this.audit.record(db, {
        actorUserId: userId,
        actingSubject,
        action: 'DEPOSIT_PAYMENT_CREATED',
        targetType: 'payment',
        targetId: created.id,
        ip,
        data: { participationId, amountTiyn: p.depositTiyn.toString(), provider: this.provider.name },
      });
      return created;
    });
    if (payment.status === 'PENDING' && payment.redirectUrl) return { paymentId: payment.id, redirectUrl: payment.redirectUrl };
    const redirectUrl = await this.openAtProvider(
      payment,
      `Задаток за участие в торгах: ${titleOf(a.lot.translations)}`,
      `${this.env.PUBLIC_WEB_URL}/lots/${a.lotId}/participate?payment=${payment.id}`,
      (db) => db.participation.update({ where: { id: participationId }, data: { depositPaymentId: payment.id } }).then(() => undefined),
    );
    return { paymentId: payment.id, redirectUrl };
  }

  /**
   * The seller's entry fee (docs/08 §2): creates (or continues) the payment of the lot's fee and returns the provider's
   * payment page. A fee that is not required (switched off, zero, a bank) is waived at once: no payment, no redirect.
   */
  async startListingFee(userId: string, actingSubject: string, lotId: string, ip: string) {
    // The fee is paid to send the lot to moderation, which needs a verified анкета (stage 14).
    await this.kyc.assert(userId, 'SUBMIT_LOT');
    const prepared = await this.tx.run((db) =>
      this.fees.preparePayment(db, userId, lotId, { actorUserId: userId, actingSubject, ip }),
    );
    const payment = prepared.payment;
    if (!payment) return { paymentId: null, redirectUrl: null, status: prepared.fee.status };
    if (payment.status === 'PENDING' && payment.redirectUrl) return { paymentId: payment.id, redirectUrl: payment.redirectUrl, status: prepared.fee.status };
    const redirectUrl = await this.openAtProvider(
      payment,
      `Взнос продавца по лоту: ${titleOf(prepared.lot.translations)}`,
      `${this.env.PUBLIC_WEB_URL}/cabinet/lots/${lotId}?payment=${payment.id}`,
    );
    return { paymentId: payment.id, redirectUrl, status: prepared.fee.status };
  }

  /** Opens the payment at the provider (outside any transaction) and moves it CREATED → PENDING. */
  private async openAtProvider(payment: Payment, description: string, returnUrl: string, after?: (db: Db) => Promise<void>): Promise<string> {
    let created: { redirectUrl: string; providerPaymentId: string };
    try {
      created = await this.provider.createPayment({
        orderId: payment.id,
        amountTiyn: payment.amountTiyn,
        description: description.slice(0, 200),
        returnUrl,
        webhookUrl: `${this.env.PUBLIC_API_URL}/api/v1/webhooks/freedompay`,
      });
    } catch (e) {
      this.logger.warn(`createPayment failed for ${payment.id}: ${(e as Error).message}`);
      await this.prisma.payment.updateMany({ where: { id: payment.id, status: 'CREATED' }, data: { status: 'FAILED', rawStatus: 'create_failed' } });
      throw new DomainError('PAYMENT_PROVIDER_ERROR', 502);
    }
    paymentMachine.assertTransition('CREATED', 'PENDING');
    await this.tx.run(async (db) => {
      await db.payment.updateMany({
        where: { id: payment.id, status: 'CREATED' },
        data: { status: 'PENDING', providerPaymentId: created.providerPaymentId, redirectUrl: created.redirectUrl },
      });
      if (after) await after(db);
    });
    return created.redirectUrl;
  }

  async get(userId: string, paymentId: string) {
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!p || p.userId !== userId) throw new DomainError('NOT_FOUND', 404);
    return this.view(p);
  }

  /** Server-side status request to the provider (used when the browser comes back and by the sweeper). */
  async sync(paymentId: string, userId?: string) {
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!p || (userId && p.userId !== userId)) throw new DomainError('NOT_FOUND', 404);
    if (p.status === 'PENDING' && p.providerPaymentId) {
      const st = await this.provider.getPaymentStatus(p.providerPaymentId);
      if (st.status !== 'PENDING') await this.applyResult(p.id, { status: st.status, paidTiyn: st.paidTiyn, raw: st.raw }, 'SYNC');
    }
    return this.view(await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }));
  }

  /**
   * Applies a final payment result exactly once. PAID: the money is posted to the ledger and frozen under the
   * participation; the buyer is admitted if applications are still open (status and «now» read under the auction
   * lock, so an admission racing with the stop of applications either counts for the quorum or is refunded),
   * otherwise the deposit goes straight back (S26).
   * Lock order: auction → payment → participation → accounts. An entry-fee payment goes to ListingFeeService
   * (lot → fee → payment → accounts).
   */
  async applyResult(paymentId: string, result: PaymentResult, source: 'WEBHOOK' | 'SYNC'): Promise<void> {
    await this.tx.run(async (db) => {
      const head = await db.payment.findUnique({ where: { id: paymentId }, include: { participation: true } });
      if (!head) return;
      if (head.purpose === 'LISTING_FEE') return this.fees.applyPaymentResult(db, head, result, source);
      if (!head.participation || !head.participationId) throw new DomainError('INTERNAL', 500, { reason: 'PAYMENT_WITHOUT_PARTICIPATION', paymentId });
      const participationId = head.participationId;
      const auctionId = head.participation.auctionId;
      await db.$queryRaw`SELECT id FROM auctions WHERE id = ${auctionId}::uuid FOR UPDATE`;
      await db.$queryRaw`SELECT id FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
      const pay = await db.payment.findUniqueOrThrow({ where: { id: paymentId } });
      const from = pay.status as PaymentStatus;
      if (!paymentMachine.can(from, result.status)) return; // already final: a repeated notification changes nothing
      const a = await this.participations.auctionWithLot(auctionId, db);
      const title = titleOf(a.lot.translations);

      if (result.status === 'FAILED') {
        await db.payment.update({ where: { id: paymentId }, data: { status: 'FAILED', rawStatus: result.raw ?? 'failed' } });
        await this.audit.record(db, { actorUserId: pay.userId, action: 'DEPOSIT_PAYMENT_FAILED', targetType: 'payment', targetId: paymentId, data: { source } });
        await this.notifications.notify(db, { userId: pay.userId, type: 'PAYMENT_FAILED', vars: { title }, lotId: a.lotId, dedupeKey: `payment-failed:${paymentId}` });
        return;
      }

      const paid = result.paidTiyn ?? pay.amountTiyn;
      const now = this.clock.now();
      await db.payment.update({ where: { id: paymentId }, data: { status: 'PAID', paidTiyn: paid, paidAt: now, rawStatus: result.raw ?? 'paid' } });
      const posted = await this.ledger.post(db, {
        type: 'DEPOSIT_IN',
        refType: 'participation',
        refId: participationId,
        idempotencyKey: `deposit-in:${paymentId}`,
        createdBy: pay.userId,
        postings: depositInPostings(pay.userId, participationId, paid),
      });
      await this.audit.record(db, {
        actorUserId: pay.userId,
        action: 'DEPOSIT_PAID',
        targetType: 'payment',
        targetId: paymentId,
        data: { source, paidTiyn: paid.toString(), entryId: posted.entryId, participationId },
      });

      await db.$queryRaw`SELECT id FROM participations WHERE id = ${participationId}::uuid FOR UPDATE`;
      const part = await db.participation.findUniqueOrThrow({ where: { id: participationId } });
      let refusal: string | null = null;
      if (part.status !== 'PENDING_PAYMENT') refusal = 'DUPLICATE_PAYMENT';
      else if (paid !== part.depositTiyn) refusal = 'AMOUNT_MISMATCH';
      else if (a.lot.status !== 'PUBLISHED') refusal = 'LOT_WITHDRAWN';
      else if (!this.participations.isOpen(a)) refusal = 'ADMISSION_CLOSED';
      else {
        try {
          await this.participations.assertEligible(db, part.userId, part.actingOrgId ?? 'PERSON', a.lot);
        } catch (e) {
          if (!(e instanceof DomainError)) throw e;
          refusal = 'ACCOUNT_BANNED';
        }
      }

      if (!refusal) {
        const no = await this.participations.nextPseudonymNo(db, auctionId);
        participationMachine.assertTransition(part.status as ParticipationStatus, 'ADMITTED');
        await db.participation.update({ where: { id: part.id }, data: { status: 'ADMITTED', pseudonymNo: no, admittedAt: now, depositPaymentId: paymentId, reason: null } });
        await this.audit.record(db, {
          actorUserId: part.userId,
          action: 'PARTICIPATION_ADMITTED',
          targetType: 'participation',
          targetId: part.id,
          data: { auctionId, paymentId, pseudonymNo: no, basis: 'DEPOSIT_PAID' },
        });
        await this.notifications.notify(db, {
          userId: part.userId,
          type: 'ADMISSION_GRANTED',
          vars: { amount: formatTiyn(paid), title, name: pseudonym(no) },
          lotId: a.lotId,
          dedupeKey: `admitted:${part.id}`,
        });
        await enqueueAdmissionsChanged(this.outbox, db, auctionId, `admitted:${part.id}`);
        return;
      }

      // The money arrived but admission is impossible: send it back to the same card at once.
      if (part.status === 'PENDING_PAYMENT') {
        participationMachine.assertTransition('PENDING_PAYMENT', 'REJECTED');
        await db.participation.update({ where: { id: part.id }, data: { status: 'REJECTED', reason: refusal } });
      }
      await this.audit.record(db, { actorUserId: part.userId, action: 'PARTICIPATION_REFUSED', targetType: 'participation', targetId: part.id, reason: refusal, data: { paymentId } });
      await this.refunds.create(db, { ...pay, status: 'PAID', paidTiyn: paid }, paid, refusal, { lotTitle: title });
      await this.notifications.notify(db, {
        userId: part.userId,
        type: 'ADMISSION_REJECTED',
        vars: { amount: formatTiyn(paid), title },
        lotId: a.lotId,
        dedupeKey: `admission-rejected:${paymentId}`,
      });
    });
  }

  /**
   * Provider notification. A bad signature is refused with 400 and audited; a repeated event is accepted
   * without processing (`webhook_events` is unique per provider event).
   */
  async handleWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer, ip: string): Promise<void> {
    const raw = rawBody.toString('utf8').slice(0, 8000);
    let event: WebhookEvent;
    try {
      event = this.provider.verifyWebhook(headers, rawBody);
    } catch (e) {
      if (!(e instanceof WebhookSignatureError) && !(e instanceof SyntaxError)) throw e;
      const eventId = `bad:${createHash('sha256').update(rawBody).digest('hex')}`;
      await this.tx.run(async (db) => {
        await db.webhookEvent.createMany({ data: [{ provider: this.provider.name, eventId, raw, signatureOk: false }], skipDuplicates: true });
        await this.audit.record(db, { action: 'WEBHOOK_BAD_SIGNATURE', targetType: 'webhook', ip, data: { provider: this.provider.name, eventId } });
      });
      throw new DomainError('WEBHOOK_BAD_SIGNATURE', 400);
    }
    await this.prisma.webhookEvent.createMany({ data: [{ provider: this.provider.name, eventId: event.eventId, raw, signatureOk: true }], skipDuplicates: true });
    const row = await this.prisma.webhookEvent.findUniqueOrThrow({ where: { provider_eventId: { provider: this.provider.name, eventId: event.eventId } } });
    if (row.processedAt) return; // duplicate delivery

    if (event.kind === 'PAYMENT') {
      const pay =
        (UUID_RE.test(event.orderId) ? await this.prisma.payment.findUnique({ where: { id: event.orderId } }) : null) ??
        (await this.prisma.payment.findFirst({ where: { provider: this.provider.name, providerPaymentId: event.providerId } }));
      if (!pay) throw new DomainError('NOT_FOUND', 404, { what: 'payment' });
      if (event.status !== 'PAID' && event.status !== 'FAILED') throw new DomainError('VALIDATION_FAILED', 400);
      await this.applyResult(pay.id, { status: event.status, paidTiyn: event.amountTiyn, raw: `webhook:${event.status}` }, 'WEBHOOK');
    } else {
      await this.refunds.onWebhook(event);
    }
    await this.prisma.webhookEvent.update({ where: { id: row.id }, data: { processedAt: this.clock.now() } });
  }

  /** Payments still waiting long after creation: ask the provider (insurance against a lost notification). */
  async sweepPending(olderThanMs = 60_000, limit = 50): Promise<number> {
    const rows = await this.prisma.payment.findMany({
      where: { status: 'PENDING', providerPaymentId: { not: null }, updatedAt: { lt: new Date(Date.now() - olderThanMs), gt: new Date(Date.now() - 48 * 3600_000) } },
      orderBy: { updatedAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    for (const r of rows) {
      try {
        await this.sync(r.id);
      } catch (e) {
        this.logger.warn(`sync of payment ${r.id} failed: ${(e as Error).message}`);
      }
    }
    return rows.length;
  }
}
