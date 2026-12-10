import { Injectable, Logger } from '@nestjs/common';
import { Prisma, type ManualTransfer, type Payment } from '@prisma/client';
import {
  formatTiyn,
  manualTransferMachine,
  MANUAL_TRANSFER_OPEN,
  nextReceiptDeadline,
  requisitesFilled,
  reviewDueAt,
  tengeToTiyn,
  transferPurpose,
  type KycStatus,
  type ManualTransferStatus,
  type PaymentRequisites,
  type TransferRejectReason,
} from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { CryptoService, maskIin } from '../../common/crypto/crypto.service';
import { DomainError } from '../../common/errors/domain-error';
import { OutboxService } from '../../common/outbox/outbox.service';
import { SettingsService } from '../../common/settings/settings.service';
import { NotificationService } from '../notifications/notification.service';
import { KycGuard } from '../sanctions/kyc-guard.service';
import { LedgerService } from '../ledger/ledger.service';
import { AGREEMENT_OUTBOX, PaymentsService } from '../wallet/payments.service';
import { ParticipationService, titleOf } from '../wallet/participation.service';
import { paymentRequisitesOf } from '../../providers/payments/payment.manual';

interface Actor {
  userId: string;
  ip: string;
}

type TransferWithPayment = ManualTransfer & { payment: Payment };

/** Admin tasks of this module (docs/09 §2.3–2.5); the «Чеки» queue is their screen, the deal board skips the first one. */
export const MANUAL_TASKS = { review: 'RECEIPT_TO_REVIEW', overdue: 'RECEIPT_OVERDUE', payoutOverdue: 'MANUAL_PAYOUT_OVERDUE' } as const;

/**
 * Transfers by requisites (docs/09 §2): the payer's page and receipt, the administrators' check against the bank
 * statement and the deadlines. The money itself is moved only by `PaymentsService.applyResult` (admission or a paid
 * fee, refusals and refunds by S26) — this service never posts to the ledger.
 */
@Injectable()
export class ManualTransfersService {
  private readonly logger = new Logger('ManualTransfers');

  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly crypto: CryptoService,
    private readonly outbox: OutboxService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationService,
    private readonly kyc: KycGuard,
    private readonly ledger: LedgerService,
    private readonly payments: PaymentsService,
    private readonly participations: ParticipationService,
  ) {}

  // ───────────────────────── reading ─────────────────────────

  /** Lot, title and the auction (advance) or the fee (guarantee deposit) behind a payment. */
  private async target(db: Db, payment: Payment) {
    if (payment.participationId) {
      const p = await db.participation.findUniqueOrThrow({
        where: { id: payment.participationId },
        include: { auction: { include: { lot: { include: { translations: true } } } } },
      });
      const a = p.auction;
      return {
        purpose: 'DEPOSIT' as const,
        lotId: a.lotId,
        lotTitle: titleOf(a.lot.translations),
        auctionId: a.id,
        participationId: p.id,
        participationStatus: p.status,
        admissionClosesAt: a.admissionClosesAt,
        startsAt: a.startsAt,
        auctionStatus: a.status,
      };
    }
    const fee = await db.listingFee.findUniqueOrThrow({ where: { id: payment.listingFeeId as string }, include: { lot: { include: { translations: true } } } });
    return {
      purpose: 'LISTING_FEE' as const,
      lotId: fee.lotId,
      lotTitle: titleOf(fee.lot.translations),
      auctionId: null,
      participationId: null,
      participationStatus: null,
      admissionClosesAt: null,
      startsAt: null,
      auctionStatus: null,
    };
  }

  private async requisites(): Promise<PaymentRequisites | null> {
    const r = await paymentRequisitesOf(this.prisma);
    return requisitesFilled(r) ? r : null;
  }

  /** «Страница оплаты» (docs/09 §2.2): the payer's own payment only; a stranger gets 404. */
  async payerView(userId: string, paymentId: string) {
    const pay = await this.prisma.payment.findUnique({ where: { id: paymentId }, include: { manualTransfer: { include: { attemptsLog: { orderBy: { no: 'asc' } } } }, agreement: true } });
    if (!pay || pay.userId !== userId || !pay.manualTransfer) throw new DomainError('NOT_FOUND', 404);
    const t = pay.manualTransfer;
    const target = await this.target(this.prisma, pay);
    const req = await this.requisites();
    const s = await this.settings.get('manualPayments');
    const [{ availableTiyn }, operator] = await Promise.all([this.ledger.userBalances(userId), this.operatorCard()]);
    return {
      paymentId: pay.id,
      paymentStatus: pay.status,
      purpose: target.purpose,
      lotId: target.lotId,
      lotTitle: target.lotTitle,
      auctionId: target.auctionId,
      amountTiyn: t.amountTiyn,
      refCode: t.refCode,
      status: t.status,
      receiptDeadlineAt: t.receiptDeadlineAt,
      reviewDueAt: t.reviewDueAt,
      submittedAt: t.submittedAt,
      payerName: t.payerName,
      rejectReason: t.rejectReason,
      rejectNote: t.rejectNote,
      attempts: t.attempts,
      maxAttempts: s.maxReceiptAttempts,
      reviewHours: s.reviewHours,
      receivedTiyn: t.receivedTiyn,
      requisites: req
        ? {
            recipient: req.recipient,
            iinBin: req.iinBin,
            bank: req.bank,
            iban: req.iban,
            bik: req.bik,
            kbe: req.kbe,
            kaspiPhone: req.kaspiPhone ?? null,
            purpose: transferPurpose(req.purposeTemplate, t.refCode),
            demo: req.demo === true,
          }
        : null,
      operator,
      availableTiyn,
      agreement: pay.agreement ? { id: pay.agreement.id, number: pay.agreement.number, ready: !!pay.agreement.fileId } : null,
      /** Earlier receipts and why they were rejected. */
      history: t.attemptsLog.map((a) => ({ no: a.no, submittedAt: a.submittedAt, decision: a.decision, rejectReason: a.rejectReason, rejectNote: a.rejectNote, decidedAt: a.decidedAt })),
      serverTime: this.clock.now(),
    };
  }

  /** Company block of the payment page (docs/09 §3.8): name and support phone from `operator_settings`. */
  private async operatorCard() {
    const rows = await this.prisma.operatorSetting.findMany({ where: { key: { in: ['legalName', 'support'] } } });
    const of = (k: string) => rows.find((r) => r.key === k)?.valueJson as unknown;
    const support = (of('support') ?? {}) as { phone?: string; email?: string; hours?: string };
    return { legalName: (of('legalName') as string | undefined) ?? '', supportPhone: support.phone ?? '', supportEmail: support.email ?? '', supportHours: support.hours ?? '' };
  }

  // ───────────────────────── the payer ─────────────────────────

  private async lockTransferByPayment(db: Db, paymentId: string): Promise<TransferWithPayment> {
    const rows = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM manual_transfers WHERE payment_id = ${paymentId}::uuid FOR UPDATE`;
    if (!rows[0]) throw new DomainError('NOT_FOUND', 404);
    return db.manualTransfer.findUniqueOrThrow({ where: { id: rows[0].id }, include: { payment: true } });
  }

  private move(t: ManualTransfer, to: ManualTransferStatus): void {
    if (!manualTransferMachine.can(t.status as ManualTransferStatus, to)) throw new DomainError('TRANSFER_WRONG_STATE', 409, { status: t.status });
  }

  /**
   * The payer sends the receipt (docs/09 §2.2): own private file of kind RECEIPT, in time, within the attempts. For an
   * advance the auction must still take applications. The receipt goes to the «Чеки» queue with its review deadline.
   */
  async submitReceipt(actor: Actor, paymentId: string, dto: { receiptFileId: string; payerName: string }) {
    await this.kyc.assert(actor.userId, 'UPLOAD_RECEIPT');
    return this.tx.run(async (db) => {
      const pay = await db.payment.findUnique({ where: { id: paymentId } });
      if (!pay || pay.userId !== actor.userId) throw new DomainError('NOT_FOUND', 404);
      if (pay.participationId) {
        const part = await db.participation.findUniqueOrThrow({ where: { id: pay.participationId }, select: { auctionId: true } });
        await db.$queryRaw`SELECT id FROM auctions WHERE id = ${part.auctionId}::uuid FOR UPDATE`;
      }
      const t = await this.lockTransferByPayment(db, paymentId);
      const s = await this.settings.get('manualPayments');
      const now = this.clock.now();
      const st = t.status as ManualTransferStatus;
      if (st === 'ON_REVIEW') return this.payerView(actor.userId, paymentId); // a repeated upload changes nothing
      if (st !== 'AWAITING_RECEIPT' && st !== 'REJECTED') throw new DomainError('TRANSFER_WRONG_STATE', 409, { status: st });
      if (t.attempts >= s.maxReceiptAttempts) throw new DomainError('RECEIPT_ATTEMPTS_EXHAUSTED', 409, { max: s.maxReceiptAttempts });
      if (now > t.receiptDeadlineAt) throw new DomainError('RECEIPT_DEADLINE_PASSED', 409, { deadline: t.receiptDeadlineAt.toISOString() });
      const target = await this.target(db, pay);
      if (target.purpose === 'DEPOSIT') {
        const a = await this.participations.auctionWithLot(target.auctionId as string, db);
        if (a.lot.status !== 'PUBLISHED' || !this.participations.isOpen(a) || target.participationStatus !== 'PENDING_PAYMENT') throw new DomainError('ADMISSION_CLOSED', 409);
      }
      const file = await db.file.findUnique({ where: { id: dto.receiptFileId } });
      if (!file || file.ownerUserId !== actor.userId || file.kind !== 'RECEIPT' || file.status !== 'READY') throw new DomainError('RECEIPT_FILE_INVALID', 400);
      this.move(t, 'ON_REVIEW');
      const due = reviewDueAt(now, s);
      const no = t.attempts + 1;
      await db.manualTransfer.update({
        where: { id: t.id },
        data: { status: 'ON_REVIEW', receiptFileId: file.id, payerName: dto.payerName, submittedAt: now, reviewDueAt: due, attempts: no, rejectReason: null, rejectNote: null, overdueNotifiedAt: null },
      });
      await db.manualTransferAttempt.create({ data: { transferId: t.id, no, receiptFileId: file.id, payerName: dto.payerName, submittedAt: now } });
      await this.audit.record(db, {
        actorUserId: actor.userId,
        action: 'MANUAL_RECEIPT_SUBMITTED',
        targetType: 'manual_transfer',
        targetId: t.id,
        ip: actor.ip,
        data: { paymentId, attempt: no, fileId: file.id, reviewDueAt: due.toISOString() },
      });
      await db.adminTask.createMany({ data: [{ type: MANUAL_TASKS.review, lotId: target.lotId, dedupeKey: `${MANUAL_TASKS.review}:${t.id}:${no}` }], skipDuplicates: true });
      const vars = { amount: formatTiyn(t.amountTiyn), title: target.lotTitle, code: t.refCode, hours: s.reviewHours };
      await this.notifications.notify(db, { userId: actor.userId, type: 'RECEIPT_ON_REVIEW', vars, lotId: target.lotId, dedupeKey: `receipt-on-review:${t.id}:${no}` });
      await this.notifyAdmins(db, 'RECEIPT_TO_REVIEW', vars, `receipt-to-review:${t.id}:${no}`);
      return { status: 'ON_REVIEW' as const, reviewDueAt: due, attempts: no };
    });
  }

  /** «Отменить»: only while no receipt was sent. The payment fails (the same path as a declined card). */
  async cancel(actor: Actor, paymentId: string) {
    await this.tx.run(async (db) => {
      const pay = await db.payment.findUnique({ where: { id: paymentId } });
      if (!pay || pay.userId !== actor.userId) throw new DomainError('NOT_FOUND', 404);
      const t = await this.lockTransferByPayment(db, paymentId);
      if (t.status === 'CANCELLED') return;
      if (t.status !== 'AWAITING_RECEIPT') throw new DomainError('TRANSFER_WRONG_STATE', 409, { status: t.status });
      await db.manualTransfer.update({ where: { id: t.id }, data: { status: 'CANCELLED' } });
      await this.audit.record(db, { actorUserId: actor.userId, action: 'MANUAL_TRANSFER_CANCELLED', targetType: 'manual_transfer', targetId: t.id, ip: actor.ip, data: { paymentId } });
    });
    await this.payments.applyResult(paymentId, { status: 'FAILED', raw: 'manual:CANCELLED' }, 'SYNC');
    return { status: 'CANCELLED' as const };
  }

  // ───────────────────────── administrators ─────────────────────────

  /** «Чеки»: by review deadline (overdue first), with payer, purpose, lot, amount and code. */
  async adminList(status: ManualTransferStatus | 'ALL') {
    const where: Prisma.ManualTransferWhereInput = status === 'ALL' ? {} : { status };
    const rows = await this.prisma.manualTransfer.findMany({
      where,
      include: { payment: { include: { participation: { include: { auction: { include: { lot: { include: { translations: true } } } } } }, listingFee: { include: { lot: { include: { translations: true } } } } } } },
      orderBy: status === 'ON_REVIEW' ? [{ reviewDueAt: 'asc' }, { createdAt: 'asc' }] : [{ updatedAt: 'desc' }],
      take: 300,
    });
    const people = await this.prisma.personProfile.findMany({ where: { userId: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { userId: true, fullName: true, kycStatus: true } });
    const now = this.clock.now();
    return {
      serverTime: now,
      items: rows.map((t) => {
        const p = people.find((x) => x.userId === t.userId);
        const lot = t.payment.participation?.auction.lot ?? t.payment.listingFee?.lot;
        return {
          id: t.id,
          paymentId: t.paymentId,
          purpose: t.payment.purpose,
          userId: t.userId,
          fullName: p?.fullName ?? '',
          kycStatus: p?.kycStatus ?? 'NONE',
          payerName: t.payerName,
          lotId: lot?.id ?? null,
          lotTitle: lot ? titleOf(lot.translations) : '',
          amountTiyn: t.amountTiyn,
          refCode: t.refCode,
          status: t.status,
          attempts: t.attempts,
          submittedAt: t.submittedAt,
          reviewDueAt: t.reviewDueAt,
          overdue: t.status === 'ON_REVIEW' && !!t.reviewDueAt && t.reviewDueAt < now,
          receiptDeadlineAt: t.receiptDeadlineAt,
          createdAt: t.createdAt,
        };
      }),
    };
  }

  /** Counters for the menu badge and the dashboard tiles. */
  async counters() {
    const now = this.clock.now();
    const [onReview, overdue, payoutsTodo, payoutsOverdue] = await Promise.all([
      this.prisma.manualTransfer.count({ where: { status: 'ON_REVIEW' } }),
      this.prisma.manualTransfer.count({ where: { status: 'ON_REVIEW', reviewDueAt: { lt: now } } }),
      this.prisma.manualPayout.count({ where: { status: 'TODO' } }),
      this.prisma.manualPayout.count({ where: { status: 'TODO', dueAt: { lt: now } } }),
    ]);
    return { onReview, overdue, payoutsTodo, payoutsOverdue };
  }

  /** Card of a receipt (docs/09 §2.4): expected amount, code, payer name against the анкета, attempts. */
  async adminOne(id: string) {
    const t = await this.prisma.manualTransfer.findUnique({ where: { id }, include: { payment: { include: { agreement: true } }, attemptsLog: { orderBy: { no: 'asc' } } } });
    if (!t) throw new DomainError('NOT_FOUND', 404);
    const target = await this.target(this.prisma, t.payment);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: t.userId }, include: { person: true } });
    const iin = user.person?.iinEnc ? this.crypto.decrypt(user.person.iinEnc) : null;
    const ids = [...new Set([t.reviewedBy, ...t.attemptsLog.map((a) => a.decidedBy)].filter((x): x is string => !!x))];
    const admins = ids.length ? await this.prisma.personProfile.findMany({ where: { userId: { in: ids } }, select: { userId: true, fullName: true } }) : [];
    const name = (uid: string | null) => (uid ? (admins.find((a) => a.userId === uid)?.fullName ?? '') : '');
    const files = await this.prisma.file.findMany({ where: { id: { in: t.attemptsLog.map((a) => a.receiptFileId) } }, select: { id: true, mime: true, originalName: true } });
    const { maxReceiptAttempts } = await this.settings.get('manualPayments');
    return {
      id: t.id,
      paymentId: t.paymentId,
      paymentStatus: t.payment.status,
      purpose: target.purpose,
      lotId: target.lotId,
      lotTitle: target.lotTitle,
      auctionId: target.auctionId,
      admissionClosesAt: target.admissionClosesAt,
      startsAt: target.startsAt,
      auctionStatus: target.auctionStatus,
      participationStatus: target.participationStatus,
      amountTiyn: t.amountTiyn,
      refCode: t.refCode,
      status: t.status,
      attempts: t.attempts,
      maxAttempts: maxReceiptAttempts,
      payerName: t.payerName,
      submittedAt: t.submittedAt,
      reviewDueAt: t.reviewDueAt,
      receiptDeadlineAt: t.receiptDeadlineAt,
      receiptFileId: t.receiptFileId,
      receivedTiyn: t.receivedTiyn,
      bankRef: t.bankRef,
      rejectReason: t.rejectReason,
      rejectNote: t.rejectNote,
      reviewedByName: name(t.reviewedBy),
      reviewedAt: t.reviewedAt,
      payer: {
        userId: user.id,
        fullName: user.person?.fullName ?? '',
        maskedIin: iin ? maskIin(iin) : null,
        kycStatus: (user.person?.kycStatus as KycStatus | undefined) ?? 'NONE',
      },
      history: t.attemptsLog.map((a) => ({
        no: a.no,
        receiptFileId: a.receiptFileId,
        mime: files.find((f) => f.id === a.receiptFileId)?.mime ?? '',
        payerName: a.payerName,
        submittedAt: a.submittedAt,
        decision: a.decision,
        rejectReason: a.rejectReason,
        rejectNote: a.rejectNote,
        decidedByName: name(a.decidedBy),
        decidedAt: a.decidedAt,
      })),
      agreement: t.payment.agreement ? { id: t.payment.agreement.id, number: t.payment.agreement.number, ready: !!t.payment.agreement.fileId } : null,
      serverTime: this.clock.now(),
    };
  }

  /**
   * «Подтвердить» (docs/09 §2.4): the money is seen in the bank statement. Under the transfer lock: ON_REVIEW → the payer
   * is verified → not the admin's own payment → the bank operation is free → the decision → the same `applyResult` as a
   * provider notification, in this transaction. The agreement PDF is queued only when the payment was accepted (not
   * refused and refunded by S26). Lock order: auction → payment → transfer → participation → accounts.
   */
  async confirm(admin: Actor, id: string, dto: { receivedTenge: number; bankRef: string }) {
    try {
      return await this.confirmOnce(admin, id, dto);
    } catch (e) {
      // Two transfers confirmed at once with the same operation: the unique index lets one through.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new DomainError('BANK_REF_ALREADY_USED', 409);
      throw e;
    }
  }

  private async confirmOnce(admin: Actor, id: string, dto: { receivedTenge: number; bankRef: string }) {
    const head = await this.prisma.manualTransfer.findUnique({ where: { id }, include: { payment: { include: { participation: true } } } });
    if (!head) throw new DomainError('NOT_FOUND', 404);
    if (head.userId === admin.userId) throw new DomainError('OWN_PAYMENT_DECISION', 403);
    const received = tengeToTiyn(BigInt(dto.receivedTenge));
    return this.tx.run(async (db) => {
      if (head.payment.participation) await db.$queryRaw`SELECT id FROM auctions WHERE id = ${head.payment.participation.auctionId}::uuid FOR UPDATE`;
      await db.$queryRaw`SELECT id FROM payments WHERE id = ${head.paymentId}::uuid FOR UPDATE`;
      await db.$queryRaw`SELECT id FROM manual_transfers WHERE id = ${id}::uuid FOR UPDATE`;
      const t = await db.manualTransfer.findUniqueOrThrow({ where: { id } });
      if (t.status === 'CONFIRMED' && t.bankRef === dto.bankRef) return this.decisionView(db, t.id); // repeated click
      if (t.status !== 'ON_REVIEW') throw new DomainError('TRANSFER_WRONG_STATE', 409, { status: t.status });
      const kyc = await this.kyc.status(t.userId, db);
      if (kyc !== 'VERIFIED') throw new DomainError('KYC_REQUIRED', 409, { kycStatus: kyc });
      const taken = await db.manualTransfer.findFirst({ where: { bankRef: dto.bankRef, id: { not: t.id } }, select: { id: true } });
      if (taken) throw new DomainError('BANK_REF_ALREADY_USED', 409, { transferId: taken.id });
      const now = this.clock.now();
      await db.manualTransfer.update({ where: { id: t.id }, data: { status: 'CONFIRMED', reviewedBy: admin.userId, reviewedAt: now, receivedTiyn: received, bankRef: dto.bankRef } });
      await db.manualTransferAttempt.updateMany({ where: { transferId: t.id, no: t.attempts }, data: { decision: 'CONFIRMED', decidedBy: admin.userId, decidedAt: now } });
      const s = await this.settings.get('manualPayments');
      // A receipt sent before its deadline still admits while the stop of applications waits for it (docs/09 §2.3).
      const inTime = !!t.submittedAt && (!t.auctionDeadlineAt || t.submittedAt <= t.auctionDeadlineAt);
      const outcome = await this.payments.applyResultIn(db, t.paymentId, { status: 'PAID', paidTiyn: received, raw: `manual:${dto.bankRef}` }, 'SYNC', { admitUntilBookClosed: inTime });
      await this.audit.record(db, {
        actorUserId: admin.userId,
        action: 'MANUAL_TRANSFER_CONFIRMED',
        targetType: 'manual_transfer',
        targetId: t.id,
        ip: admin.ip,
        data: { paymentId: t.paymentId, receivedTiyn: received.toString(), expectedTiyn: t.amountTiyn.toString(), bankRef: dto.bankRef, accepted: !!outcome?.accepted, graceMinutes: s.closeBookGraceMinutes },
      });
      await this.closeTasks(db, t.id, admin.userId);
      const target = await this.target(db, head.payment);
      if (outcome?.accepted) {
        await this.outbox.enqueue(db, { type: AGREEMENT_OUTBOX, payload: { paymentId: t.paymentId }, dedupeKey: `agreement:${t.paymentId}` });
        await this.notifications.notify(db, {
          userId: t.userId,
          type: 'PAYMENT_CONFIRMED',
          vars: { amount: formatTiyn(received), title: target.lotTitle },
          lotId: target.lotId,
          dedupeKey: `payment-confirmed:${t.paymentId}`,
          sms: true,
        });
      }
      return this.decisionView(db, t.id);
    });
  }

  /**
   * «Отклонить» with a reason (docs/09 §2.4): the payer may send a new receipt until the attempts run out; then the
   * payment fails. A receipt rejected as «wrong amount» whose money did arrive is confirmed with the real amount instead
   * (S26: accepted and refunded to the balance).
   */
  async reject(admin: Actor, id: string, dto: { reason: TransferRejectReason; note?: string }) {
    const head = await this.prisma.manualTransfer.findUnique({ where: { id }, include: { payment: { include: { participation: true } } } });
    if (!head) throw new DomainError('NOT_FOUND', 404);
    if (head.userId === admin.userId) throw new DomainError('OWN_PAYMENT_DECISION', 403);
    let failPayment = false;
    const result = await this.tx.run(async (db) => {
      if (head.payment.participation) await db.$queryRaw`SELECT id FROM auctions WHERE id = ${head.payment.participation.auctionId}::uuid FOR UPDATE`;
      await db.$queryRaw`SELECT id FROM payments WHERE id = ${head.paymentId}::uuid FOR UPDATE`;
      await db.$queryRaw`SELECT id FROM manual_transfers WHERE id = ${id}::uuid FOR UPDATE`;
      const t = await db.manualTransfer.findUniqueOrThrow({ where: { id } });
      if ((t.status === 'REJECTED' || t.status === 'FAILED_ATTEMPTS') && t.rejectReason === dto.reason && t.reviewedBy === admin.userId) return this.decisionView(db, t.id);
      if (t.status !== 'ON_REVIEW') throw new DomainError('TRANSFER_WRONG_STATE', 409, { status: t.status });
      const s = await this.settings.get('manualPayments');
      const now = this.clock.now();
      const exhausted = t.attempts >= s.maxReceiptAttempts;
      const target = await this.target(db, head.payment);
      const next = nextReceiptDeadline(now, s, t.auctionDeadlineAt);
      await db.manualTransfer.update({
        where: { id: t.id },
        data: {
          status: exhausted ? 'FAILED_ATTEMPTS' : 'REJECTED',
          reviewedBy: admin.userId,
          reviewedAt: now,
          rejectReason: dto.reason,
          rejectNote: dto.note ?? null,
          ...(exhausted ? {} : { receiptDeadlineAt: next }),
        },
      });
      await db.manualTransferAttempt.updateMany({
        where: { transferId: t.id, no: t.attempts },
        data: { decision: 'REJECTED', rejectReason: dto.reason, rejectNote: dto.note ?? null, decidedBy: admin.userId, decidedAt: now },
      });
      await this.audit.record(db, {
        actorUserId: admin.userId,
        action: 'MANUAL_TRANSFER_REJECTED',
        targetType: 'manual_transfer',
        targetId: t.id,
        reason: dto.note ?? dto.reason,
        ip: admin.ip,
        data: { paymentId: t.paymentId, reason: dto.reason, attempt: t.attempts, exhausted },
      });
      await this.closeTasks(db, t.id, admin.userId);
      await this.notifications.notify(db, {
        userId: t.userId,
        type: 'RECEIPT_REJECTED',
        vars: { amount: formatTiyn(t.amountTiyn), title: target.lotTitle, reason: dto.reason, left: Math.max(0, s.maxReceiptAttempts - t.attempts) },
        lotId: target.lotId,
        dedupeKey: `receipt-rejected:${t.id}:${t.attempts}`,
        sms: true,
      });
      failPayment = exhausted;
      return this.decisionView(db, t.id);
    });
    if (!failPayment) return result;
    await this.payments.applyResult(head.paymentId, { status: 'FAILED', raw: 'manual:FAILED_ATTEMPTS' }, 'SYNC');
    return this.decisionView(this.prisma, id);
  }

  private async decisionView(db: Db, id: string) {
    const t = await db.manualTransfer.findUniqueOrThrow({ where: { id }, include: { payment: true } });
    return { id: t.id, status: t.status, paymentStatus: t.payment.status, bankRef: t.bankRef, receivedTiyn: t.receivedTiyn, rejectReason: t.rejectReason };
  }

  private async closeTasks(db: Db, transferId: string, adminId: string): Promise<void> {
    await db.adminTask.updateMany({
      where: { status: 'OPEN', OR: [{ dedupeKey: { startsWith: `${MANUAL_TASKS.review}:${transferId}:` } }, { dedupeKey: { startsWith: `${MANUAL_TASKS.overdue}:${transferId}:` } }] },
      data: { status: 'DONE', doneBy: adminId, doneAt: this.clock.now() },
    });
  }

  private async notifyAdmins(db: Db, type: string, vars: Record<string, string | number>, dedupeKey: string): Promise<void> {
    const admins = await db.user.findMany({ where: { roles: { hasSome: ['ADMIN', 'OWNER'] }, status: 'ACTIVE' }, select: { id: true } });
    for (const a of admins) await this.notifications.notify(db, { userId: a.id, type, vars, dedupeKey });
  }

  // ───────────────────────── deadlines (worker) ─────────────────────────

  /**
   * One pass of the deadlines (docs/09 §2.3): an overdue check gets a task, an alert and one «задерживается» message to
   * the payer — never an automatic decision; a transfer with no receipt in time expires and its payment fails.
   */
  async sweep(limit = 100): Promise<{ overdue: number; expired: number }> {
    const now = this.clock.now();
    const late = await this.prisma.manualTransfer.findMany({
      where: { status: 'ON_REVIEW', reviewDueAt: { lt: now }, overdueNotifiedAt: null },
      include: { payment: true },
      take: limit,
    });
    for (const t of late) {
      await this.tx.run(async (db) => {
        const n = await db.manualTransfer.updateMany({ where: { id: t.id, status: 'ON_REVIEW', overdueNotifiedAt: null }, data: { overdueNotifiedAt: now } });
        if (n.count === 0) return;
        const target = await this.target(db, t.payment);
        await db.adminTask.createMany({ data: [{ type: MANUAL_TASKS.overdue, lotId: target.lotId, dedupeKey: `${MANUAL_TASKS.overdue}:${t.id}:${t.attempts}` }], skipDuplicates: true });
        const vars = { amount: formatTiyn(t.amountTiyn), title: target.lotTitle, code: t.refCode };
        await this.notifications.notify(db, { userId: t.userId, type: 'RECEIPT_DELAYED', vars, lotId: target.lotId, dedupeKey: `receipt-delayed:${t.id}:${t.attempts}` });
        await this.notifyAdmins(db, 'RECEIPT_OVERDUE', vars, `receipt-overdue:${t.id}:${t.attempts}`);
        await this.audit.record(db, { action: 'MANUAL_RECEIPT_OVERDUE', targetType: 'manual_transfer', targetId: t.id, data: { reviewDueAt: t.reviewDueAt?.toISOString() } });
      });
    }
    const stale = await this.prisma.manualTransfer.findMany({
      where: { status: { in: ['AWAITING_RECEIPT', 'REJECTED'] }, receiptDeadlineAt: { lt: now } },
      select: { id: true, paymentId: true },
      take: limit,
    });
    let expired = 0;
    for (const t of stale) {
      const done = await this.tx.run(async (db) => {
        const n = await db.manualTransfer.updateMany({ where: { id: t.id, status: { in: ['AWAITING_RECEIPT', 'REJECTED'] }, receiptDeadlineAt: { lt: now } }, data: { status: 'EXPIRED' } });
        if (n.count) await this.audit.record(db, { action: 'MANUAL_TRANSFER_EXPIRED', targetType: 'manual_transfer', targetId: t.id, data: { paymentId: t.paymentId } });
        return n.count > 0;
      });
      if (!done) continue;
      expired++;
      try {
        await this.payments.applyResult(t.paymentId, { status: 'FAILED', raw: 'manual:EXPIRED' }, 'SYNC');
      } catch (e) {
        this.logger.warn(`expiring payment ${t.paymentId}: ${(e as Error).message}`);
      }
    }
    return { overdue: late.length, expired };
  }

  /** Open transfers of a user (cabinet). */
  /** «Ожидают оплаты» in the wallet: the user's open transfers with what they pay for. */
  async openForUser(userId: string) {
    const rows = await this.prisma.manualTransfer.findMany({
      where: { userId, status: { in: [...MANUAL_TRANSFER_OPEN] } },
      include: { payment: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return Promise.all(
      rows.map(async (t) => {
        const target = await this.target(this.prisma, t.payment);
        return {
          paymentId: t.paymentId,
          status: t.status,
          refCode: t.refCode,
          amountTiyn: t.amountTiyn,
          purpose: target.purpose,
          lotId: target.lotId,
          lotTitle: target.lotTitle,
          receiptDeadlineAt: t.receiptDeadlineAt,
          reviewDueAt: t.reviewDueAt,
        };
      }),
    );
  }
}
