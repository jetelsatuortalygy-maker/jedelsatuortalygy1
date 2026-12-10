import { Inject, Injectable } from '@nestjs/common';
import type { ListingFee, Lot, LotTranslation, Payment } from '@prisma/client';
import {
  AUCTION_FINAL,
  DEAL_CLOSED,
  LISTING_FEE_ACTIVE,
  LISTING_FEE_OK,
  LOT_EDITABLE,
  forfeitSplit,
  formatTiyn,
  listingFeeAmountTiyn,
  listingFeeForfeitPostings,
  listingFeeInPostings,
  listingFeeMachine,
  listingFeeTransferPostings,
  lotMachine,
  payFromBalancePostings,
  paymentMachine,
  type AssetCategory,
  type ListingFeeStatus,
  type LotStatus,
  type PaymentStatus,
} from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { SettingsService } from '../../common/settings/settings.service';
import { NotificationService } from '../notifications/notification.service';
import { LedgerService } from '../ledger/ledger.service';
import { SanctionsService } from '../sanctions/sanctions.service';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../../providers/payments/payment.port';
import { titleOf } from './participation.service';
import { RefundsService } from './refunds.service';

export type LotWithTitles = Lot & { translations: LotTranslation[] };

/**
 * Locks the user's AVAILABLE account and checks it covers `amountTiyn` (stage 15, pay from the balance). The amount
 * under a withdrawal request is already frozen, so it is not available. INSUFFICIENT_BALANCE otherwise.
 */
export async function assertAvailable(db: Db, userId: string, amountTiyn: bigint): Promise<void> {
  const rows = await db.$queryRaw<Array<{ balance_tiyn: bigint }>>`
    SELECT balance_tiyn FROM ledger_accounts WHERE owner_type = 'USER' AND owner_id = ${userId}::uuid AND kind = 'AVAILABLE' FOR UPDATE`;
  const available = rows[0]?.balance_tiyn ?? 0n;
  if (available < amountTiyn) throw new DomainError('INSUFFICIENT_BALANCE', 409, { availableTiyn: available.toString(), amountTiyn: amountTiyn.toString() });
}

export interface FeeActor {
  actorUserId?: string | null;
  actingSubject?: string | null;
  ip?: string | null;
}

/** What a lot pays now: `waiveReason` set → nothing (switched off, zero for the category, a bank). */
export interface FeeRequirement {
  amountTiyn: bigint;
  waiveReason: 'DISABLED' | 'BANK' | null;
}

export interface FeePaymentResult {
  status: 'PAID' | 'FAILED';
  paidTiyn?: bigint;
  raw?: string;
}

/** Statuses after which the lot has no sale cycle left. */
const LOT_FINISHED: readonly string[] = ['CLOSED', 'REJECTED', 'WITHDRAWN'];
/** An administrator may return a PAID fee of a lot in these statuses: nothing waits for it (S146). */
const ADMIN_REFUNDABLE_LOT: readonly string[] = ['DRAFT', 'NEEDS_CHANGES', 'REJECTED'];
/** …and of a closed or withdrawn lot whose auction is over and that has no open deal. */
const ADMIN_REFUNDABLE_CLOSED: readonly string[] = ['CLOSED', 'WITHDRAWN'];

/**
 * The seller's entry fee (docs/08 §2, guide stage 10). Paid by card before moderation and frozen on the seller's
 * balance under the fee id; counted towards the 5% fee on completion, kept when the seller refuses or asked to
 * withdraw, returned when the sale did not happen through no fault of the seller, moved to the re-listed lot after
 * the buyer's default.
 *
 * Lock order (extends S22): [auction | deal] → lot → fee rows → payment → participation → ledger accounts.
 * The lot and fee rows are locked FOR NO KEY UPDATE: mutually exclusive between commands, but inserts that only
 * reference the rows (payments, refunds, notifications) are not blocked.
 */
@Injectable()
export class ListingFeeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationService,
    private readonly ledger: LedgerService,
    private readonly refunds: RefundsService,
    private readonly sanctions: SanctionsService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  // ───────────────────────── locks and reading ─────────────────────────

  /** Locks the lot, then its fee rows. Returns the lot (read after the lock) and its current fee. */
  async lock(db: Db, lotId: string): Promise<{ lot: LotWithTitles; fee: ListingFee | null }> {
    const rows = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM lots WHERE id = ${lotId}::uuid FOR NO KEY UPDATE`;
    if (rows.length === 0) throw new DomainError('NOT_FOUND', 404);
    const fee = await this.lockFee(db, lotId);
    const lot = await db.lot.findUniqueOrThrow({ where: { id: lotId }, include: { translations: true } });
    return { lot, fee };
  }

  /** The caller holds the lot lock: locks the lot's fee rows and returns the current one. */
  async lockFee(db: Db, lotId: string): Promise<ListingFee | null> {
    await db.$queryRaw`SELECT id FROM listing_fees WHERE lot_id = ${lotId}::uuid ORDER BY id FOR NO KEY UPDATE`;
    return this.current(db, lotId);
  }

  /** The fee of the lot's current cycle (PENDING/PAID/WAIVED/APPLIED/FORFEITED); at most one (partial unique index). */
  current(db: Db, lotId: string): Promise<ListingFee | null> {
    return db.listingFee.findFirst({ where: { lotId, status: { in: [...LISTING_FEE_ACTIVE] } } });
  }

  /**
   * A bank does not pay the fee (docs/08 §4, A25; `listingFee.exemptBanks`): the lot is listed on behalf of an
   * organization of kind BANK. Decided when the lot is sent (the fee is WAIVED with reason BANK then): a later revocation
   * of the bank status does not touch lots already sent (guide stage 12 §8).
   */
  async isExemptBank(db: Db, lot: Pick<Lot, 'sellerUserId' | 'sellerOrgId'>): Promise<boolean> {
    if (!lot.sellerOrgId) return false;
    const org = await db.organization.findUnique({ where: { id: lot.sellerOrgId }, select: { kind: true } });
    return org?.kind === 'BANK';
  }

  async requirement(db: Db, lot: Pick<Lot, 'category' | 'sellerUserId' | 'sellerOrgId'>): Promise<FeeRequirement> {
    const s = await this.settings.get('listingFee', db);
    if (s.exemptBanks && (await this.isExemptBank(db, lot))) return { amountTiyn: 0n, waiveReason: 'BANK' };
    const amountTiyn = listingFeeAmountTiyn(lot.category as AssetCategory, s);
    return { amountTiyn, waiveReason: amountTiyn > 0n ? null : 'DISABLED' };
  }

  /** The «Взнос продавца» block of the seller's and the admin's lot card. */
  async view(db: Db, lot: Pick<Lot, 'id' | 'status' | 'category' | 'sellerUserId' | 'sellerOrgId'>) {
    const current = await this.current(db, lot.id);
    const row = current ?? (await db.listingFee.findFirst({ where: { lotId: lot.id }, orderBy: { createdAt: 'desc' } }));
    const req = await this.requirement(db, lot);
    const status = (row?.status ?? 'NONE') as ListingFeeStatus | 'NONE';
    const open = status === 'NONE' || status === 'PENDING' || status === 'REFUNDED';
    const payment = row ? await db.payment.findFirst({ where: { listingFeeId: row.id }, orderBy: { createdAt: 'desc' }, include: { manualTransfer: true, agreement: true } }) : null;
    const refund = row ? await db.refund.findFirst({ where: { listingFeeId: row.id }, orderBy: { createdAt: 'desc' } }) : null;
    const carriedFrom = row?.carriedFromId ? await db.listingFee.findUnique({ where: { id: row.carriedFromId }, select: { lotId: true } }) : null;
    const editable = LOT_EDITABLE.includes(lot.status as LotStatus);
    const adminRefundable = status === 'PAID' && (await this.adminRefundAllowed(db, lot));
    return {
      id: row?.id ?? null,
      /** The lot needs a fee (paid, being paid or to be paid); false when waived or not required by the settings. */
      required: status === 'WAIVED' ? false : open ? req.waiveReason === null : true,
      amountTiyn: row && !open && status !== 'WAIVED' ? row.amountTiyn : status === 'REFUNDED' && row ? row.amountTiyn : req.amountTiyn,
      status,
      payable: open && editable && req.waiveReason === null,
      refundable: status === 'PAID' && editable,
      /** An administrator may return it («Вернуть взнос продавца»): PAID and no auction depends on it (S146). */
      adminRefundable,
      // Waived: why. Not sent yet: why it will be waived (BANK — «Банки взнос не платят», DISABLED), else null.
      waiveReason: row?.status === 'WAIVED' ? row.waiveReason : open ? req.waiveReason : null,
      paidAt: row?.paidAt ?? null,
      settledAt: row?.settledAt ?? null,
      settleReason: row?.settleReason ?? null,
      compensationTiyn: row?.compensationTiyn ?? 0n,
      carriedFromLotId: carriedFrom?.lotId ?? null,
      payment: payment
        ? {
            id: payment.id,
            status: payment.status,
            provider: payment.provider,
            redirectUrl: payment.status === 'PENDING' ? payment.redirectUrl : null,
            /** Stage 15: the transfer by requisites behind this payment (docs/09 §2.2). */
            transfer: payment.manualTransfer
              ? { status: payment.manualTransfer.status, refCode: payment.manualTransfer.refCode, receiptDeadlineAt: payment.manualTransfer.receiptDeadlineAt, reviewDueAt: payment.manualTransfer.reviewDueAt }
              : null,
            agreementId: payment.agreement?.id ?? null,
          }
        : null,
      refund: refund ? { id: refund.id, status: refund.status, amountTiyn: refund.amountTiyn, destination: refund.destination } : null,
    };
  }

  /** The seller's own lot (the creator; money of a company's lot is on the creator's balance, S47). */
  async viewForSeller(userId: string, lotId: string) {
    const lot = await this.prisma.lot.findUnique({ where: { id: lotId } });
    if (!lot || lot.sellerUserId !== userId) throw new DomainError('NOT_FOUND', 404);
    const { availableTiyn } = await this.ledger.userBalances(userId);
    return { ...(await this.view(this.prisma, lot)), availableTiyn };
  }

  // ───────────────────────── the requirement ─────────────────────────

  /**
   * Submission and publication need a PAID or WAIVED fee, otherwise LISTING_FEE_REQUIRED (400). When the fee is not
   * required (switched off, zero for the category, a bank) the system waives it here. The caller holds the lot lock.
   */
  async ensureOk(db: Db, lot: Lot, actor: FeeActor): Promise<ListingFee> {
    const fee = await this.lockFee(db, lot.id);
    if (fee && LISTING_FEE_OK.includes(fee.status as ListingFeeStatus)) return fee;
    const req = await this.requirement(db, lot);
    if (req.waiveReason && (!fee || fee.status === 'PENDING')) return this.waive(db, lot, fee, req.waiveReason, null, actor);
    throw new DomainError('LISTING_FEE_REQUIRED', 400, { amountTiyn: Number(req.amountTiyn), status: fee?.status ?? 'NONE' });
  }

  private async waive(db: Db, lot: Lot, fee: ListingFee | null, reason: string, adminId: string | null, actor: FeeActor): Promise<ListingFee> {
    const now = this.clock.now();
    let row: ListingFee;
    if (fee) {
      listingFeeMachine.assertTransition(fee.status as ListingFeeStatus, 'WAIVED');
      row = await db.listingFee.update({
        where: { id: fee.id },
        data: { status: 'WAIVED', amountTiyn: 0n, waivedBy: adminId, waiveReason: reason, settledAt: now, settleReason: 'WAIVED' },
      });
    } else {
      row = await db.listingFee.create({
        data: { lotId: lot.id, userId: lot.sellerUserId, amountTiyn: 0n, status: 'WAIVED', waivedBy: adminId, waiveReason: reason, settledAt: now, settleReason: 'WAIVED' },
      });
    }
    await this.audit.record(db, {
      actorUserId: adminId ?? actor.actorUserId ?? null,
      actingSubject: actor.actingSubject ?? null,
      action: 'LISTING_FEE_WAIVED',
      targetType: 'listing_fee',
      targetId: row.id,
      reason,
      ip: actor.ip ?? null,
      data: { lotId: lot.id, by: adminId ? 'ADMIN' : 'SYSTEM' },
    });
    return row;
  }

  /** Admin: waive the fee of a lot that has not paid it (NONE/PENDING); a late payment is returned (S26). */
  async adminWaive(adminId: string, lotId: string, reason: string, ip: string) {
    return this.tx.run(async (db) => {
      const { lot, fee } = await this.lock(db, lotId);
      if (fee && fee.status !== 'PENDING') throw new DomainError(fee.status === 'WAIVED' ? 'LISTING_FEE_NOT_REQUIRED' : 'LISTING_FEE_ALREADY_PAID', 409, { status: fee.status });
      if (LOT_FINISHED.includes(lot.status)) throw new DomainError('LOT_NOT_EDITABLE', 409, { status: lot.status });
      await this.waive(db, lot, fee, reason, adminId, { ip });
      return this.view(db, lot);
    });
  }

  // ───────────────────────── payment ─────────────────────────

  /**
   * The seller starts (or continues) paying: the lot is a draft or returned for changes. A PENDING fee is created or
   * reused, its amount follows the current settings while no payment is open. Not required → WAIVED, no payment.
   */
  async preparePayment(
    db: Db,
    userId: string,
    lotId: string,
    actor: FeeActor,
    beforeCreate?: () => Promise<void> | undefined,
  ): Promise<{ lot: LotWithTitles; fee: ListingFee; payment: Payment | null }> {
    const opened = await this.openFee(db, userId, lotId, actor);
    if (opened.waived) return { lot: opened.lot, fee: opened.fee, payment: null };
    const { lot } = opened;
    let row = opened.fee;
    const open = await db.payment.findFirst({ where: { listingFeeId: row.id, status: { in: ['CREATED', 'PENDING'] } }, orderBy: { createdAt: 'desc' } });
    if (open) return { lot, fee: row, payment: open };
    await beforeCreate?.();
    if (row.amountTiyn !== opened.amountTiyn) row = await db.listingFee.update({ where: { id: row.id }, data: { amountTiyn: opened.amountTiyn } });
    const payment = await db.payment.create({
      data: { userId, purpose: 'LISTING_FEE', listingFeeId: row.id, provider: this.provider.name, amountTiyn: row.amountTiyn },
    });
    await this.audit.record(db, {
      actorUserId: userId,
      actingSubject: actor.actingSubject ?? null,
      action: 'LISTING_FEE_PAYMENT_CREATED',
      targetType: 'payment',
      targetId: payment.id,
      ip: actor.ip ?? null,
      data: { lotId: lot.id, listingFeeId: row.id, amountTiyn: row.amountTiyn.toString(), provider: payment.provider },
    });
    return { lot, fee: row, payment };
  }

  /** Locks the lot and its fee, checks the seller may pay now; a fee not required is waived (`waived`). */
  private async openFee(
    db: Db,
    userId: string,
    lotId: string,
    actor: FeeActor,
  ): Promise<{ lot: LotWithTitles; fee: ListingFee; waived: boolean; amountTiyn: bigint }> {
    const { lot, fee } = await this.lock(db, lotId);
    if (lot.sellerUserId !== userId) throw new DomainError('NOT_FOUND', 404);
    if (!LOT_EDITABLE.includes(lot.status as LotStatus)) throw new DomainError('LOT_NOT_EDITABLE', 409, { status: lot.status });
    if (fee && fee.status === 'WAIVED') throw new DomainError('LISTING_FEE_NOT_REQUIRED', 409);
    if (fee && fee.status !== 'PENDING') throw new DomainError('LISTING_FEE_ALREADY_PAID', 409, { status: fee.status });
    await this.sanctions.assertSellerNotBanned(lot, db);
    const req = await this.requirement(db, lot);
    if (req.waiveReason) return { lot, fee: await this.waive(db, lot, fee, req.waiveReason, null, actor), waived: true, amountTiyn: 0n };
    const row = fee ?? (await db.listingFee.create({ data: { lotId: lot.id, userId, amountTiyn: req.amountTiyn, status: 'PENDING' } }));
    return { lot, fee: row, waived: false, amountTiyn: req.amountTiyn };
  }

  /**
   * Stage 15 (docs/09 §2.5): the guarantee deposit paid from the seller's available balance — the whole amount (A30).
   * Same checks as `preparePayment`; open payments of the fee are handed to `closeOpen` (an open transfer is cancelled,
   * a receipt on review stops the payment). The caller applies the returned PENDING `balance` payment at once.
   * Lock order: lot → fee → payment → accounts.
   */
  async prepareBalancePayment(
    db: Db,
    userId: string,
    lotId: string,
    actor: FeeActor,
    closeOpen: (db: Db, open: Payment[]) => Promise<void>,
  ): Promise<{ lot: LotWithTitles; fee: ListingFee; payment: Payment | null }> {
    const opened = await this.openFee(db, userId, lotId, actor);
    if (opened.waived) return { lot: opened.lot, fee: opened.fee, payment: null };
    let row = opened.fee;
    const open = await db.payment.findMany({ where: { listingFeeId: row.id, status: { in: ['CREATED', 'PENDING'] } } });
    await closeOpen(db, open);
    if (row.amountTiyn !== opened.amountTiyn) row = await db.listingFee.update({ where: { id: row.id }, data: { amountTiyn: opened.amountTiyn } });
    await assertAvailable(db, userId, row.amountTiyn);
    const payment = await db.payment.create({
      data: { userId, purpose: 'LISTING_FEE', listingFeeId: row.id, provider: 'balance', status: 'PENDING', amountTiyn: row.amountTiyn },
    });
    await this.audit.record(db, {
      actorUserId: userId,
      actingSubject: actor.actingSubject ?? null,
      action: 'LISTING_FEE_PAYMENT_CREATED',
      targetType: 'payment',
      targetId: payment.id,
      ip: actor.ip ?? null,
      data: { lotId: opened.lot.id, listingFeeId: row.id, amountTiyn: row.amountTiyn.toString(), provider: 'balance' },
    });
    return { lot: opened.lot, fee: row, payment };
  }

  /**
   * Final result of an entry-fee payment, exactly once (called by PaymentsService.applyResult inside its transaction).
   * PAID: the money is posted to the ledger under the fee; the fee becomes PAID if the lot still waits for it,
   * otherwise the money goes straight back to the same card (S26). FAILED: the fee stays PENDING.
   */
  async applyPaymentResult(
    db: Db,
    head: Payment,
    result: FeePaymentResult,
    source: 'WEBHOOK' | 'SYNC',
  ): Promise<{ purpose: 'LISTING_FEE'; changed: boolean; accepted: boolean }> {
    const done = (changed: boolean, accepted = false) => ({ purpose: 'LISTING_FEE' as const, changed, accepted });
    if (!head.listingFeeId) throw new DomainError('INTERNAL', 500, { reason: 'PAYMENT_WITHOUT_FEE', paymentId: head.id });
    const target = await db.listingFee.findUniqueOrThrow({ where: { id: head.listingFeeId }, select: { lotId: true } });
    const { lot } = await this.lock(db, target.lotId);
    await db.$queryRaw`SELECT id FROM payments WHERE id = ${head.id}::uuid FOR UPDATE`;
    const pay = await db.payment.findUniqueOrThrow({ where: { id: head.id } });
    if (!paymentMachine.can(pay.status as PaymentStatus, result.status)) return done(false); // already final: a repeated notification changes nothing
    const fee = await db.listingFee.findUniqueOrThrow({ where: { id: head.listingFeeId } });
    const title = titleOf(lot.translations);

    if (result.status === 'FAILED') {
      await db.payment.update({ where: { id: pay.id }, data: { status: 'FAILED', rawStatus: result.raw ?? 'failed' } });
      await this.audit.record(db, { actorUserId: pay.userId, action: 'LISTING_FEE_PAYMENT_FAILED', targetType: 'payment', targetId: pay.id, data: { source, lotId: lot.id } });
      await this.notifications.notify(db, { userId: pay.userId, type: 'LISTING_FEE_PAYMENT_FAILED', vars: { title }, lotId: lot.id, dedupeKey: `listing-fee-payment-failed:${pay.id}` });
      return done(true);
    }

    const paid = result.paidTiyn ?? pay.amountTiyn;
    const now = this.clock.now();
    await db.payment.update({ where: { id: pay.id }, data: { status: 'PAID', paidTiyn: paid, paidAt: now, rawStatus: result.raw ?? 'paid' } });
    // Stage 15: from the balance the money is moved from AVAILABLE; otherwise it arrived at the provider / bank.
    const fromBalance = pay.provider === 'balance';
    const posted = await this.ledger.post(db, {
      type: fromBalance ? 'LISTING_FEE_FROM_BALANCE' : 'LISTING_FEE_IN',
      refType: 'listing_fee',
      refId: fee.id,
      idempotencyKey: `listing-fee-in:${pay.id}`,
      createdBy: pay.userId,
      postings: fromBalance ? payFromBalancePostings(pay.userId, fee.id, paid) : listingFeeInPostings(pay.userId, fee.id, paid),
    });

    let refusal: string | null = null;
    if (fee.status !== 'PENDING') refusal = fee.status === 'WAIVED' ? 'LISTING_FEE_NOT_REQUIRED' : fee.status === 'REFUNDED' ? 'LISTING_FEE_CANCELLED' : 'DUPLICATE_PAYMENT';
    else if (paid !== fee.amountTiyn) refusal = 'AMOUNT_MISMATCH';
    else if (!LOT_EDITABLE.includes(lot.status as LotStatus)) refusal = 'LOT_CLOSED';
    else {
      try {
        await this.sanctions.assertSellerNotBanned(lot, db);
      } catch (e) {
        if (!(e instanceof DomainError)) throw e;
        refusal = 'ACCOUNT_BANNED';
      }
    }

    if (!refusal) {
      listingFeeMachine.assertTransition('PENDING', 'PAID');
      await db.listingFee.update({ where: { id: fee.id }, data: { status: 'PAID', paidAt: now } });
      await this.audit.record(db, {
        actorUserId: pay.userId,
        action: 'LISTING_FEE_PAID',
        targetType: 'listing_fee',
        targetId: fee.id,
        data: { source, lotId: lot.id, paymentId: pay.id, paidTiyn: paid.toString(), entryId: posted.entryId },
      });
      await this.notifications.notify(db, {
        userId: pay.userId,
        type: 'LISTING_FEE_PAID',
        vars: { amount: formatTiyn(paid), title },
        lotId: lot.id,
        dedupeKey: `listing-fee-paid:${fee.id}`,
      });
      return done(true, true);
    }

    // The money arrived but cannot be accepted: it goes back to the same card at once (S26).
    if (fee.status === 'PENDING' && (refusal === 'LOT_CLOSED' || refusal === 'ACCOUNT_BANNED')) {
      listingFeeMachine.assertTransition('PENDING', 'REFUNDED');
      await db.listingFee.update({ where: { id: fee.id }, data: { status: 'REFUNDED', settledAt: now, settleReason: refusal } });
    }
    await this.audit.record(db, {
      actorUserId: pay.userId,
      action: 'LISTING_FEE_PAYMENT_REFUSED',
      targetType: 'payment',
      targetId: pay.id,
      reason: refusal,
      data: { source, lotId: lot.id, listingFeeId: fee.id, feeStatus: fee.status, paidTiyn: paid.toString() },
    });
    await this.refunds.create(db, { ...pay, status: 'PAID', paidTiyn: paid }, paid, refusal, { lotTitle: title, listingFeeId: fee.id, lotId: lot.id });
    return done(true);
  }

  // ───────────────────────── outcomes ─────────────────────────

  private async assertHeld(db: Db, fee: ListingFee): Promise<void> {
    const held = await this.ledger.holdBalance(db, fee.userId, fee.id);
    if (held !== fee.amountTiyn) throw new DomainError('LEDGER_RULE_VIOLATED', 500, { rule: 'LISTING_FEE_HOLD_MISMATCH', listingFeeId: fee.id });
  }

  /** The card payment behind a PAID fee: the accepted payment of this fee or of the fee it was carried from. */
  private async originalPayment(db: Db, fee: ListingFee): Promise<Payment> {
    let f: Pick<ListingFee, 'id' | 'carriedFromId'> | null = fee;
    for (let depth = 0; f && depth < 50; depth++) {
      const pay = await db.payment.findFirst({ where: { listingFeeId: f.id, status: 'PAID', refunds: { none: {} } }, orderBy: { createdAt: 'asc' } });
      if (pay) return pay;
      f = f.carriedFromId ? await db.listingFee.findUnique({ where: { id: f.carriedFromId }, select: { id: true, carriedFromId: true } }) : null;
    }
    throw new DomainError('LEDGER_RULE_VIOLATED', 500, { rule: 'LISTING_FEE_PAYMENT_MISSING', listingFeeId: fee.id });
  }

  /** PAID → REFUNDED: the hold is released and the money goes back to the card it came from. Caller holds the locks. */
  async refund(db: Db, lot: LotWithTitles, fee: ListingFee, reason: string, actor: FeeActor): Promise<void> {
    listingFeeMachine.assertTransition(fee.status as ListingFeeStatus, 'REFUNDED');
    await this.assertHeld(db, fee);
    const pay = await this.originalPayment(db, fee);
    const refund = await this.refunds.create(db, pay, fee.amountTiyn, reason, {
      actorUserId: actor.actorUserId ?? null,
      ip: actor.ip ?? null,
      lotTitle: titleOf(lot.translations),
      listingFeeId: fee.id,
      lotId: lot.id,
    });
    if (!refund) throw new DomainError('LEDGER_RULE_VIOLATED', 500, { rule: 'LISTING_FEE_ALREADY_REFUNDED', listingFeeId: fee.id });
    const entry = await db.journalEntry.findUnique({ where: { idempotencyKey: `listing-fee-refund:${pay.id}` }, select: { id: true } });
    await db.listingFee.update({
      where: { id: fee.id },
      data: { status: 'REFUNDED', settledAt: this.clock.now(), settleReason: reason, journalEntryId: entry?.id ?? null },
    });
    await this.audit.record(db, {
      actorUserId: actor.actorUserId ?? null,
      actingSubject: actor.actingSubject ?? null,
      action: 'LISTING_FEE_REFUNDED',
      targetType: 'listing_fee',
      targetId: fee.id,
      reason,
      ip: actor.ip ?? null,
      data: { lotId: lot.id, refundId: refund.id, paymentId: pay.id, amountTiyn: fee.amountTiyn.toString() },
    });
  }

  /** «Вернуть взнос»: the seller changed their mind while the lot is a draft or returned for changes. */
  async refundBySeller(userId: string, lotId: string, actor: FeeActor) {
    return this.tx.run(async (db) => {
      const { lot, fee } = await this.lock(db, lotId);
      if (lot.sellerUserId !== userId) throw new DomainError('NOT_FOUND', 404);
      if (!fee || fee.status !== 'PAID' || !LOT_EDITABLE.includes(lot.status as LotStatus))
        throw new DomainError('LISTING_FEE_NOT_REFUNDABLE', 409, { status: fee?.status ?? 'NONE', lotStatus: lot.status });
      await this.refund(db, lot, fee, 'SELLER_REQUEST', { ...actor, actorUserId: userId });
      return this.view(db, lot);
    });
  }

  /**
   * No auction depends on the lot's fee: a draft, returned for changes, rejected, or closed/withdrawn with the auction
   * over and no open deal. The caller checks that the fee is PAID.
   */
  private async adminRefundAllowed(db: Db, lot: Pick<Lot, 'id' | 'status'>): Promise<boolean> {
    if (ADMIN_REFUNDABLE_LOT.includes(lot.status)) return true;
    if (!ADMIN_REFUNDABLE_CLOSED.includes(lot.status)) return false;
    const auction = await db.auction.findUnique({ where: { lotId: lot.id }, select: { status: true } });
    if (auction && !(AUCTION_FINAL as readonly string[]).includes(auction.status)) return false;
    return (await db.deal.count({ where: { lotId: lot.id, status: { notIn: [...DEAL_CLOSED] } } })) === 0;
  }

  /**
   * «Вернуть взнос продавца» by an administrator (S146): a PAID fee of a lot no auction depends on goes back to the
   * same card by the seller's own refund path — e.g. when the seller was banned and can no longer sign in to take it
   * back. One administrator is enough: the money returns to its owner's card. A mandatory reason goes to the audit.
   */
  async adminRefund(adminId: string, lotId: string, reason: string, ip: string) {
    return this.tx.run(async (db) => {
      const { lot, fee } = await this.lock(db, lotId);
      if (!fee || fee.status !== 'PAID' || !(await this.adminRefundAllowed(db, lot)))
        throw new DomainError('LISTING_FEE_NOT_REFUNDABLE', 409, { status: fee?.status ?? 'NONE', lotStatus: lot.status });
      await this.refund(db, lot, fee, 'ADMIN_REFUND', { actorUserId: adminId, ip });
      await this.audit.record(db, {
        actorUserId: adminId,
        action: 'LISTING_FEE_ADMIN_REFUND',
        targetType: 'lot',
        targetId: lot.id,
        reason,
        ip,
        data: { listingFeeId: fee.id, amountTiyn: fee.amountTiyn.toString(), lotStatus: lot.status },
      });
      return this.view(db, lot);
    });
  }

  /**
   * PAID → FORFEITED. Without a deal (withdrawal at the seller's request) everything goes to the platform; on the
   * seller's refusal or silence the winner of the deal gets `refusalToBuyerBp` of it on the available balance.
   */
  async forfeit(
    db: Db,
    lot: LotWithTitles,
    fee: ListingFee,
    reason: string,
    actor: FeeActor,
    deal?: { id: string; buyerUserId: string },
  ): Promise<{ toBuyer: bigint; toPlatform: bigint }> {
    listingFeeMachine.assertTransition(fee.status as ListingFeeStatus, 'FORFEITED');
    await this.assertHeld(db, fee);
    const s = await this.settings.get('listingFee', db);
    const buyer = deal ? { userId: deal.buyerUserId, toBuyerBp: s.refusalToBuyerBp } : undefined;
    const split = buyer ? forfeitSplit(fee.amountTiyn, buyer.toBuyerBp) : { toBuyer: 0n, toPlatform: fee.amountTiyn };
    const posted = await this.ledger.post(db, {
      type: 'LISTING_FEE_FORFEIT',
      refType: 'listing_fee',
      refId: fee.id,
      idempotencyKey: `listing-fee:${fee.id}:forfeit`,
      createdBy: actor.actorUserId ?? null,
      memo: reason,
      postings: listingFeeForfeitPostings(fee.userId, fee.id, fee.amountTiyn, buyer),
    });
    await db.listingFee.update({
      where: { id: fee.id },
      data: {
        status: 'FORFEITED',
        settledAt: this.clock.now(),
        settleReason: reason,
        journalEntryId: posted.entryId,
        dealId: deal?.id ?? null,
        compensationTiyn: split.toBuyer,
        compensationUserId: deal && split.toBuyer > 0n ? deal.buyerUserId : null,
      },
    });
    await this.audit.record(db, {
      actorUserId: actor.actorUserId ?? null,
      actingSubject: actor.actingSubject ?? null,
      action: 'LISTING_FEE_FORFEITED',
      targetType: 'listing_fee',
      targetId: fee.id,
      reason,
      ip: actor.ip ?? null,
      data: { lotId: lot.id, dealId: deal?.id ?? null, amountTiyn: fee.amountTiyn.toString(), toBuyerTiyn: split.toBuyer.toString(), toPlatformTiyn: split.toPlatform.toString(), entryId: posted.entryId },
    });
    const title = titleOf(lot.translations);
    await this.notifications.notify(db, {
      userId: fee.userId,
      type: 'LISTING_FEE_FORFEITED',
      vars: { amount: formatTiyn(fee.amountTiyn), title },
      lotId: lot.id,
      dealId: deal?.id,
      dedupeKey: `listing-fee-forfeited:${fee.id}`,
    });
    if (deal && split.toBuyer > 0n) {
      await this.notifications.notify(db, {
        userId: deal.buyerUserId,
        type: 'SELLER_REFUSAL_COMPENSATION',
        vars: { amount: formatTiyn(split.toBuyer), title },
        lotId: lot.id,
        dealId: deal.id,
        dedupeKey: `seller-refusal-compensation:${fee.id}`,
      });
    }
    return split;
  }

  /** PAID → APPLIED on completion (the money moved in the deal's FEE_CHARGE entry). */
  async markApplied(db: Db, fee: ListingFee, dealId: string, entryId: string): Promise<void> {
    listingFeeMachine.assertTransition(fee.status as ListingFeeStatus, 'APPLIED');
    await db.listingFee.update({
      where: { id: fee.id },
      data: { status: 'APPLIED', settledAt: this.clock.now(), settleReason: 'DEAL_COMPLETED', journalEntryId: entryId, dealId },
    });
  }

  /**
   * Re-listing after the buyer's default: the old fee becomes TRANSFERRED and the new lot gets a PAID fee carried from
   * it (the frozen money moves between the holds). A waived fee stays waived with the same reason.
   */
  async transfer(db: Db, oldFee: ListingFee | null, newLot: Lot, reason: string): Promise<ListingFee | null> {
    if (!oldFee) return null;
    if (oldFee.status === 'WAIVED') {
      return db.listingFee.create({
        data: {
          lotId: newLot.id,
          userId: oldFee.userId,
          amountTiyn: 0n,
          status: 'WAIVED',
          waivedBy: oldFee.waivedBy,
          waiveReason: oldFee.waiveReason ?? 'LEGACY',
          settledAt: this.clock.now(),
          settleReason: 'WAIVED',
        },
      });
    }
    if (oldFee.status !== 'PAID') return null;
    listingFeeMachine.assertTransition('PAID', 'TRANSFERRED');
    await this.assertHeld(db, oldFee);
    const now = this.clock.now();
    await db.listingFee.update({ where: { id: oldFee.id }, data: { status: 'TRANSFERRED', settledAt: now, settleReason: reason } });
    const next = await db.listingFee.create({
      data: { lotId: newLot.id, userId: oldFee.userId, amountTiyn: oldFee.amountTiyn, status: 'PAID', carriedFromId: oldFee.id, paidAt: oldFee.paidAt },
    });
    const posted = await this.ledger.post(db, {
      type: 'LISTING_FEE_TRANSFER',
      refType: 'listing_fee',
      refId: next.id,
      idempotencyKey: `listing-fee:${oldFee.id}:transfer`,
      memo: reason,
      postings: listingFeeTransferPostings(oldFee.userId, oldFee.id, next.id, oldFee.amountTiyn),
    });
    await db.listingFee.update({ where: { id: oldFee.id }, data: { journalEntryId: posted.entryId } });
    await this.audit.record(db, {
      action: 'LISTING_FEE_TRANSFERRED',
      targetType: 'listing_fee',
      targetId: next.id,
      reason,
      data: { fromFeeId: oldFee.id, fromLotId: oldFee.lotId, lotId: newLot.id, amountTiyn: oldFee.amountTiyn.toString(), entryId: posted.entryId },
    });
    return next;
  }

  /**
   * The auction did not take place (`AUCTION_UNSOLD` now, `NO_QUORUM` in stage 11): the fee goes back in full.
   * The caller holds the auction lock; the lot and the fee are locked here. Returns whether money was returned.
   */
  async refundAuctionNotHeld(db: Db, lotId: string, reason: 'AUCTION_UNSOLD' | 'NO_QUORUM', actor: FeeActor = {}): Promise<boolean> {
    const { lot, fee } = await this.lock(db, lotId);
    if (fee?.status !== 'PAID') return false;
    await this.refund(db, lot, fee, reason, actor);
    return true;
  }

  /**
   * The common end of a lot's sale cycle. A fee still PAID here has no other outcome left (the sale did not happen
   * through no fault of the seller), so it goes back to the card; callers that settle the fee themselves (completion,
   * refusal, re-listing) do it first or pass `keepPaidFee`. The caller holds the lot lock.
   */
  async closeLot(db: Db, lot: LotWithTitles, reason: string, actor: FeeActor = {}, opts: { keepPaidFee?: boolean } = {}): Promise<void> {
    if (lot.status !== 'CLOSED') {
      lotMachine.assertTransition(lot.status as LotStatus, 'CLOSED');
      await db.lot.update({ where: { id: lot.id }, data: { status: 'CLOSED', closedAt: this.clock.now() } });
    }
    if (opts.keepPaidFee) return;
    const fee = await this.lockFee(db, lot.id);
    if (fee?.status === 'PAID') await this.refund(db, lot, fee, reason, actor);
  }
}
