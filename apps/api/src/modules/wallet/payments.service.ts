import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Payment } from '@prisma/client';
import {
  AUCTION_ADMISSION_OPEN,
  depositInPostings,
  formatTiyn,
  manualTransferMachine,
  payFromBalancePostings,
  paymentMachine,
  participationMachine,
  pseudonym,
  refundDestination,
  type AuctionStatus,
  type ManualTransferStatus,
  type PaymentStatus,
  type ParticipationStatus,
} from '@jso/shared';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { NotificationService } from '../notifications/notification.service';
import { LedgerService } from '../ledger/ledger.service';
import {
  PAYMENT_PROVIDER,
  PAYMENT_PROVIDERS,
  WebhookSignatureError,
  type PaymentProvider,
  type PaymentProviders,
  type WebhookEvent,
} from '../../providers/payments/payment.port';
import { SettingsService } from '../../common/settings/settings.service';
import { ParticipationService, titleOf } from './participation.service';
import { RefundsService } from './refunds.service';
import { assertAvailable, ListingFeeService } from './listing-fee.service';
import type { CodeProof } from '../deals/confirmation.service';
import { PaymentTermsService } from './payment-terms.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import { enqueueAdmissionsChanged } from '../auctions/auction.snapshot';
import { KycGuard } from '../sanctions/kyc-guard.service';

export interface PaymentResult {
  status: 'PAID' | 'FAILED';
  paidTiyn?: bigint;
  raw?: string;
}

export interface ApplyOptions {
  /**
   * Stage 15 (docs/09 §2.3): a receipt sent in time and confirmed after the stop of applications still admits while the
   * book is not closed (closeBook waits for receipts on review) and the start is more than the grace period away.
   */
  admitUntilBookClosed?: boolean;
}

/** What `applyResult` did: `accepted` — the buyer was admitted / the fee became PAID (not refused and refunded). */
export interface ApplyOutcome {
  purpose: 'DEPOSIT' | 'LISTING_FEE';
  changed: boolean;
  accepted: boolean;
}

/** Outbox job that builds the deposit agreement PDF of an accepted payment (stage 15, docs/09 §2.6). */
export const AGREEMENT_OUTBOX = 'agreement.generate';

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
    private readonly settings: SettingsService,
    private readonly terms: PaymentTermsService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(PAYMENT_PROVIDERS) private readonly providers: PaymentProviders,
  ) {}

  /** Stage 15: new payments go by transfer with a receipt (PAYMENT_PROVIDER=manual). */
  get manual(): boolean {
    return this.provider.name === 'manual';
  }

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
      // may be sent while the анкета is still checked: the administrator confirms only a verified payer.
      await this.participations.assertEligible(db, userId, actingSubject, a.lot, this.manual ? 'APPLY' : 'ADMIT');
      const open = await db.payment.findFirst({
        where: { participationId, status: { in: ['CREATED', 'PENDING'] } },
        orderBy: { createdAt: 'desc' },
      });
      if (open) return open;
      await this.provider.assertCanCreate?.({ purpose: 'DEPOSIT', admissionClosesAt: a.admissionClosesAt });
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
      `Аванс за участие в торгах: ${titleOf(a.lot.translations)}`,
      `${this.env.PUBLIC_WEB_URL}/lots/${a.lotId}/participate?payment=${payment.id}`,
      (db) => db.participation.update({ where: { id: participationId }, data: { depositPaymentId: payment.id } }).then(() => undefined),
    );
    return { paymentId: payment.id, redirectUrl };
  }

  /**
   * The seller's entry fee (docs/08 §2): creates (or continues) the payment of the lot's fee and returns the provider's
   * payment page. A fee that is not required (switched off, zero, a bank) is waived at once: no payment, no redirect.
   */
  async startListingFee(userId: string, actingSubject: string, lotId: string, ip: string, consent?: { proof: CodeProof; lang: string }) {
    // The fee is paid to send the lot to moderation, which needs a verified анкета (stage 14). A transfer with a receipt
    // may be sent while the анкета is checked: the administrator confirms only a verified payer (stage 15).
    await this.kyc.assert(userId, this.manual ? 'UPLOAD_RECEIPT' : 'SUBMIT_LOT');
    const prepared = await this.tx.run(async (db) => {
      const r = await this.fees.preparePayment(db, userId, lotId, { actorUserId: userId, actingSubject, ip }, () => this.provider.assertCanCreate?.({ purpose: 'LISTING_FEE' }));
      // «До ТОО»: the guarantee deposit terms are accepted by the SMS code (docs/09 §1.2).
      if (consent && r.payment) await this.terms.recordSellerConsent(db, userId, consent.proof, consent.lang, ip);
      return r;
    });
    const payment = prepared.payment;
    if (!payment) return { paymentId: null, redirectUrl: null, status: prepared.fee.status };
    if (payment.status === 'PENDING' && payment.redirectUrl) return { paymentId: payment.id, redirectUrl: payment.redirectUrl, status: prepared.fee.status };
    const redirectUrl = await this.openAtProvider(
      payment,
      `Гарантийный взнос по лоту: ${titleOf(prepared.lot.translations)}`,
      `${this.env.PUBLIC_WEB_URL}/cabinet/lots/${lotId}?payment=${payment.id}`,
    );
    return { paymentId: payment.id, redirectUrl, status: prepared.fee.status };
  }

  // ───────────────────────── stage 15: paying from the balance (docs/09 §2.5) ─────────────────────────

  /**
   * Open payments of the same participation / fee when the user pays from the balance instead: a transfer waiting for
   * a receipt (or rejected) is cancelled and its payment closed; a receipt on review stops the balance payment.
   */
  private async closeOpenForBalance(db: Db, open: Payment[]): Promise<void> {
    for (const p of open) {
      if (p.provider !== 'manual') continue; // a card payment in flight: if it is paid later it is refunded (S26)
      await db.$queryRaw`SELECT id FROM payments WHERE id = ${p.id}::uuid FOR UPDATE`;
      const t = await db.manualTransfer.findUnique({ where: { paymentId: p.id } });
      if (t) {
        await db.$queryRaw`SELECT id FROM manual_transfers WHERE id = ${t.id}::uuid FOR UPDATE`;
        const fresh = await db.manualTransfer.findUniqueOrThrow({ where: { id: t.id } });
        const st = fresh.status as ManualTransferStatus;
        if (st === 'ON_REVIEW') throw new DomainError('RECEIPT_ON_REVIEW', 409, { paymentId: p.id });
        if (manualTransferMachine.can(st, 'CANCELLED')) await db.manualTransfer.update({ where: { id: t.id }, data: { status: 'CANCELLED' } });
      }
      const cur = await db.payment.findUniqueOrThrow({ where: { id: p.id } });
      if (paymentMachine.can(cur.status as PaymentStatus, 'FAILED')) {
        await db.payment.update({ where: { id: p.id }, data: { status: 'FAILED', rawStatus: 'manual:REPLACED_BY_BALANCE' } });
        await this.audit.record(db, { actorUserId: p.userId, action: 'MANUAL_TRANSFER_CANCELLED', targetType: 'payment', targetId: p.id, data: { reason: 'PAID_FROM_BALANCE' } });
      }
    }
  }

  /**
   * The whole advance from the available balance (no partial payment, A30), confirmed by the SMS code that also accepts
   * the deposit terms. The same admission code as a confirmed payment; the agreement PDF follows through the outbox.
   * Lock order: auction → participation → accounts (the new payment row is invisible to others until commit).
   */
  async payDepositFromBalance(userId: string, actingSubject: string, participationId: string, proof: CodeProof, lang: string, ip: string) {
    const part = await this.prisma.participation.findUnique({ where: { id: participationId } });
    if (!part || part.userId !== userId) throw new DomainError('NOT_FOUND', 404);
    return this.tx.run(async (db) => {
      await db.$queryRaw`SELECT id FROM auctions WHERE id = ${part.auctionId}::uuid FOR UPDATE`;
      await db.$queryRaw`SELECT id FROM participations WHERE id = ${participationId}::uuid FOR UPDATE`;
      const p = await db.participation.findUniqueOrThrow({ where: { id: participationId } });
      const a = await this.participations.auctionWithLot(p.auctionId, db);
      if (p.status !== 'PENDING_PAYMENT') throw new DomainError(p.status === 'ADMITTED' ? 'ALREADY_ADMITTED' : 'ADMISSION_CLOSED', 409);
      if (a.lot.status !== 'PUBLISHED' || !this.participations.isOpen(a)) throw new DomainError('ADMISSION_CLOSED', 409);
      await this.participations.assertEligible(db, userId, actingSubject, a.lot, 'ADMIT');
      await this.closeOpenForBalance(db, await db.payment.findMany({ where: { participationId, status: { in: ['CREATED', 'PENDING'] } } }));
      await assertAvailable(db, userId, p.depositTiyn);
      const payment = await db.payment.create({ data: { userId, participationId, provider: 'balance', status: 'PENDING', amountTiyn: p.depositTiyn } });
      await db.participation.update({ where: { id: participationId }, data: { depositPaymentId: payment.id } });
      await this.terms.recordBuyerConsent(db, userId, proof, lang, ip);
      await this.audit.record(db, {
        actorUserId: userId,
        actingSubject,
        action: 'DEPOSIT_PAYMENT_CREATED',
        targetType: 'payment',
        targetId: payment.id,
        ip,
        data: { participationId, amountTiyn: p.depositTiyn.toString(), provider: 'balance' },
      });
      const outcome = await this.applyResultIn(db, payment.id, { status: 'PAID', paidTiyn: p.depositTiyn, raw: 'balance' }, 'SYNC');
      if (outcome?.accepted) await this.outbox.enqueue(db, { type: AGREEMENT_OUTBOX, payload: { paymentId: payment.id }, dedupeKey: `agreement:${payment.id}` });
      return { paymentId: payment.id, status: 'PAID' as const, accepted: !!outcome?.accepted };
    });
  }

  /** The seller's guarantee deposit from the available balance (docs/09 §2.5), confirmed by the SMS code. */
  async payListingFeeFromBalance(userId: string, actingSubject: string, lotId: string, proof: CodeProof, lang: string, ip: string) {
    await this.kyc.assert(userId, 'SUBMIT_LOT');
    return this.tx.run(async (db) => {
      const actor = { actorUserId: userId, actingSubject, ip };
      const prepared = await this.fees.prepareBalancePayment(db, userId, lotId, actor, (d, open) => this.closeOpenForBalance(d, open));
      if (!prepared.payment) return { paymentId: null, status: prepared.fee.status, accepted: false };
      await this.terms.recordSellerConsent(db, userId, proof, lang, ip);
      const outcome = await this.applyResultIn(db, prepared.payment.id, { status: 'PAID', paidTiyn: prepared.payment.amountTiyn, raw: 'balance' }, 'SYNC');
      if (outcome?.accepted) await this.outbox.enqueue(db, { type: AGREEMENT_OUTBOX, payload: { paymentId: prepared.payment.id }, dedupeKey: `agreement:${prepared.payment.id}` });
      return { paymentId: prepared.payment.id, status: 'PAID' as const, accepted: !!outcome?.accepted };
    });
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
      // Our own refusals (manual: requisites not filled) keep their code; a provider failure is a 502.
      if (e instanceof DomainError) throw e;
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
    if (p.status === 'PENDING' && p.providerPaymentId && this.providers.has(p.provider)) {
      // Asked of the provider that took the payment. A transfer is decided by an administrator, not by this request.
      const st = await this.providers.get(p.provider).getPaymentStatus(p.providerPaymentId);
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
  async applyResult(paymentId: string, result: PaymentResult, source: 'WEBHOOK' | 'SYNC', opts: ApplyOptions = {}): Promise<ApplyOutcome | null> {
    return this.tx.run((db) => this.applyResultIn(db, paymentId, result, source, opts));
  }

  /**
   * The body of `applyResult` in the caller's transaction: the confirmation of a transfer (stage 15) decides and applies
   * the payment atomically, and a payment from the balance uses the same admission code.
   */
  async applyResultIn(db: Db, paymentId: string, result: PaymentResult, source: 'WEBHOOK' | 'SYNC', opts: ApplyOptions = {}): Promise<ApplyOutcome | null> {
    const head = await db.payment.findUnique({ where: { id: paymentId }, include: { participation: true } });
    if (!head) return null;
    if (head.purpose === 'LISTING_FEE') return this.fees.applyPaymentResult(db, head, result, source);
    if (!head.participation || !head.participationId) throw new DomainError('INTERNAL', 500, { reason: 'PAYMENT_WITHOUT_PARTICIPATION', paymentId });
    const participationId = head.participationId;
    const auctionId = head.participation.auctionId;
    const done = (changed: boolean, accepted = false): ApplyOutcome => ({ purpose: 'DEPOSIT', changed, accepted });
    await db.$queryRaw`SELECT id FROM auctions WHERE id = ${auctionId}::uuid FOR UPDATE`;
    await db.$queryRaw`SELECT id FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
    const pay = await db.payment.findUniqueOrThrow({ where: { id: paymentId } });
    const from = pay.status as PaymentStatus;
    if (!paymentMachine.can(from, result.status)) return done(false); // already final: a repeated notification changes nothing
    const a = await this.participations.auctionWithLot(auctionId, db);
    const title = titleOf(a.lot.translations);

    if (result.status === 'FAILED') {
      await db.payment.update({ where: { id: paymentId }, data: { status: 'FAILED', rawStatus: result.raw ?? 'failed' } });
      await this.audit.record(db, { actorUserId: pay.userId, action: 'DEPOSIT_PAYMENT_FAILED', targetType: 'payment', targetId: paymentId, data: { source } });
      await this.notifications.notify(db, { userId: pay.userId, type: 'PAYMENT_FAILED', vars: { title }, lotId: a.lotId, dedupeKey: `payment-failed:${paymentId}` });
      return done(true);
    }

    const paid = result.paidTiyn ?? pay.amountTiyn;
    const now = this.clock.now();
    // Stage 15: from the balance the money is moved from AVAILABLE; otherwise it arrived at the provider / bank.
    const fromBalance = pay.provider === 'balance';
    await db.payment.update({ where: { id: paymentId }, data: { status: 'PAID', paidTiyn: paid, paidAt: now, rawStatus: result.raw ?? 'paid' } });
    const posted = await this.ledger.post(db, {
      type: fromBalance ? 'DEPOSIT_FROM_BALANCE' : 'DEPOSIT_IN',
      refType: 'participation',
      refId: participationId,
      idempotencyKey: `deposit-in:${paymentId}`,
      createdBy: pay.userId,
      postings: fromBalance ? payFromBalancePostings(pay.userId, participationId, paid) : depositInPostings(pay.userId, participationId, paid),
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
    else if (!this.participations.isOpen(a) && !(opts.admitUntilBookClosed && (await this.bookStillOpen(a))) && !this.postponableBookOpen(a)) refusal = 'ADMISSION_CLOSED';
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
      return done(true, true);
    }

    // The money arrived but admission is impossible: send it back to the same card at once. Stage 15: a transfer of
    // the wrong amount goes back to the balance and the application stays open — the right amount can be paid from
    // the balance or by a new transfer (S182).
    const keepOpen = refusal === 'AMOUNT_MISMATCH' && refundDestination(pay.provider) === 'BALANCE';
    if (part.status === 'PENDING_PAYMENT' && !keepOpen) {
      participationMachine.assertTransition('PENDING_PAYMENT', 'REJECTED');
      await db.participation.update({ where: { id: part.id }, data: { status: 'REJECTED', reason: refusal } });
    }
    await this.audit.record(db, { actorUserId: part.userId, action: 'PARTICIPATION_REFUSED', targetType: 'participation', targetId: part.id, reason: refusal, data: { paymentId, keepOpen } });
    await this.refunds.create(db, { ...pay, status: 'PAID', paidTiyn: paid }, paid, refusal, { lotTitle: title });
    if (!keepOpen) {
      await this.notifications.notify(db, {
        userId: part.userId,
        type: 'ADMISSION_REJECTED',
        vars: { amount: formatTiyn(paid), title },
        lotId: a.lotId,
        dedupeKey: `admission-rejected:${paymentId}`,
      });
    }
    return done(true);
  }

  /** The stop of applications has not happened yet and the start is further than the grace period (docs/09 §2.3). */
  /**
   * «До ТОО» (docs/09 §3.7, guide §9): the stop time has passed but the quorum is not counted yet. An auction that is
   * postponed without a quorum keeps such a payment: under the auction lock it either counts for the quorum, or —
   * when the stop is counted first and moves the dates — the buyer stays admitted for the new date. Never a refund.
   */
  private postponableBookOpen(a: { status: string; noQuorumAction: string }): boolean {
    return a.noQuorumAction === 'POSTPONE' && AUCTION_ADMISSION_OPEN.includes(a.status as AuctionStatus);
  }

  private async bookStillOpen(a: { status: string; startsAt: Date }): Promise<boolean> {
    if (!AUCTION_ADMISSION_OPEN.includes(a.status as AuctionStatus)) return false;
    const s = await this.settings.get('manualPayments');
    return this.clock.now().getTime() < a.startsAt.getTime() - s.closeBookGraceMinutes * 60_000;
  }

  /**
   * Provider notification. A bad signature is refused with 400 and audited; a repeated event is accepted
   * without processing (`webhook_events` is unique per provider event).
   * `from` names the provider that sent it: after a switch of PAYMENT_PROVIDER the old provider still reports its
   * refunds and late payments, and only its own key can check them (AT58, go-live §7).
   */
  async handleWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer, ip: string, from: string): Promise<void> {
    if (!this.providers.has(from)) throw new DomainError('NOT_FOUND', 404, { what: 'payment provider' });
    const provider = this.providers.get(from);
    const raw = rawBody.toString('utf8').slice(0, 8000);
    let event: WebhookEvent;
    try {
      event = provider.verifyWebhook(headers, rawBody);
    } catch (e) {
      if (!(e instanceof WebhookSignatureError) && !(e instanceof SyntaxError)) throw e;
      const eventId = `bad:${createHash('sha256').update(rawBody).digest('hex')}`;
      await this.tx.run(async (db) => {
        await db.webhookEvent.createMany({ data: [{ provider: provider.name, eventId, raw, signatureOk: false }], skipDuplicates: true });
        await this.audit.record(db, { action: 'WEBHOOK_BAD_SIGNATURE', targetType: 'webhook', ip, data: { provider: provider.name, eventId } });
      });
      throw new DomainError('WEBHOOK_BAD_SIGNATURE', 400);
    }
    await this.prisma.webhookEvent.createMany({ data: [{ provider: provider.name, eventId: event.eventId, raw, signatureOk: true }], skipDuplicates: true });
    const row = await this.prisma.webhookEvent.findUniqueOrThrow({ where: { provider_eventId: { provider: provider.name, eventId: event.eventId } } });
    if (row.processedAt) return; // duplicate delivery

    if (event.kind === 'PAYMENT') {
      const pay =
        (UUID_RE.test(event.orderId) ? await this.prisma.payment.findUnique({ where: { id: event.orderId } }) : null) ??
        (await this.prisma.payment.findFirst({ where: { provider: provider.name, providerPaymentId: event.providerId } }));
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
      where: { status: 'PENDING', providerPaymentId: { not: null }, provider: { notIn: ['manual', 'balance'] }, updatedAt: { lt: new Date(Date.now() - olderThanMs), gt: new Date(Date.now() - 48 * 3600_000) } },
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
