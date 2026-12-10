import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { BackupOffer, Deal, Lot, LotTranslation, Prisma } from '@prisma/client';
import {
  backupOfferDeadline,
  backupOfferMachine,
  completionPostings,
  dealDue,
  dealFee,
  dealMachine,
  depositToSellerPostings,
  feeDebtPaidPostings,
  formatTenge,
  formatTiyn,
  formatAlmaty,
  notaryDeadline,
  participationMachine,
  penaltyPostings,
  penaltySplit,
  quarantineEnd,
  sellerAnswerDeadline,
  sellerBanDeadline,
  sellerMayAnswer,
  refusalOutcome,
  settleFee,
  DEAL_AWAITING_ANSWER,
  type BackupOfferStatus,
  type DealStatus,
  type ParticipationStatus,
  type PenaltyPercent,
} from '@jso/shared';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { defaultNotaryOf } from '../legal/legal.service';
import { DomainError } from '../../common/errors/domain-error';
import { SettingsService } from '../../common/settings/settings.service';
import { LedgerService } from '../ledger/ledger.service';
import { personSubject, sellerSubject } from '../sanctions/subjects';
import { NotificationService } from '../notifications/notification.service';
import { ParticipationService, titleOf } from '../wallet/participation.service';
import { RefundsService } from '../wallet/refunds.service';
import { ListingFeeService } from '../wallet/listing-fee.service';
import { ApprovalsService } from '../security/approvals.service';
import { ConfirmationService } from './confirmation.service';

export type DealWithLot = Deal & { lot: Lot & { translations: LotTranslation[] } };
export type DealRole = 'SELLER' | 'BUYER';
interface Actor {
  userId: string;
  actingSubject?: string | null;
  ip?: string | null;
}

const frozenReason = (dealId: string) => `SELLER_SILENT:${dealId}`;

/**
 * The sale after the auction (docs/01 §5): the seller's answer, the notary term, completion, the buyer's default
 * and the offer to the runner-up. Every command is one transaction holding the deal row lock, with "now" read
 * after the lock — an answer and the 72-hour ban can never both happen.
 * Lock order: deal → lot → entry fee → participation → ledger accounts (the lot and its fee are locked with the deal).
 */
@Injectable()
export class DealService implements OnModuleInit {
  private readonly logger = new Logger('DealService');

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly clock: ClockService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerService,
    private readonly notifications: NotificationService,
    private readonly participations: ParticipationService,
    private readonly refunds: RefundsService,
    private readonly fees: ListingFeeService,
    private readonly confirmations: ConfirmationService,
    private readonly approvals: ApprovalsService,
  ) {}

  onModuleInit(): void {
    // Penalties are decided through the common approvals queue but keep the deal's own lock order.
    this.approvals.register('PENALTY', {
      approve: async () => undefined,
      decide: async (adminId, approvalId, approve, note, ip) => {
        const r = await this.decideDefault(adminId, approvalId, approve, note, ip);
        return { approval: r.approval, extra: { dealId: r.deal.id, dealStatus: r.deal.status } };
      },
    });
  }

  /** While a dispute is open the deal's money does not move (docs/06 §5). */
  private async assertNoOpenDispute(db: Db, dealId: string): Promise<void> {
    const open = await db.dispute.findFirst({ where: { dealId, status: { not: 'RESOLVED' } }, select: { id: true } });
    if (open) throw new DomainError('DISPUTE_OPEN', 409, { disputeId: open.id });
  }

  get timeScale(): number {
    return this.env.APP_MODE === 'demo' ? this.env.DEMO_TIME_SCALE : 1;
  }

  async lock(db: Db, dealId: string): Promise<DealWithLot> {
    const rows = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM deals WHERE id = ${dealId}::uuid FOR UPDATE`;
    if (rows.length === 0) throw new DomainError('DEAL_NOT_FOUND', 404);
    const deal = await db.deal.findUniqueOrThrow({ where: { id: dealId } });
    const { lot } = await this.fees.lock(db, deal.lotId);
    return { ...deal, lot };
  }

  /** Which side of the deal the user is on; a company seller is represented by any of its active members. */
  async roleOf(db: Db, deal: Deal, userId: string): Promise<DealRole | null> {
    if (deal.buyerUserId === userId) return 'BUYER';
    if (deal.sellerUserId === userId) return 'SELLER';
    if (deal.sellerOrgId) {
      const m = await db.organizationMember.findFirst({ where: { orgId: deal.sellerOrgId, userId, status: 'ACTIVE' }, select: { id: true } });
      if (m) return 'SELLER';
    }
    return null;
  }

  private async requireRole(db: Db, deal: Deal, userId: string, role: DealRole): Promise<void> {
    // A stranger must not learn that the deal exists.
    const actual = await this.roleOf(db, deal, userId);
    if (!actual) throw new DomainError('DEAL_NOT_FOUND', 404);
    if (actual !== role) throw new DomainError('ACCESS_DENIED', 403);
  }

  private move(deal: Deal, to: DealStatus): void {
    dealMachine.assertTransition(deal.status as DealStatus, to);
  }

  private vars(deal: DealWithLot) {
    return { title: titleOf(deal.lot.translations), price: formatTenge(deal.priceTenge) };
  }

  private async closeTasks(db: Db, dealId: string, types: string[], adminId?: string | null): Promise<void> {
    await db.adminTask.updateMany({
      where: { dealId, type: { in: types }, status: 'OPEN' },
      data: { status: 'DONE', doneAt: this.clock.now(), doneBy: adminId ?? null },
    });
  }

  private async openTask(db: Db, type: string, deal: Deal): Promise<void> {
    await db.adminTask.createMany({ data: [{ type, dealId: deal.id, lotId: deal.lotId, dedupeKey: `${type}:${deal.id}:${deal.updatedAt.getTime()}` }], skipDuplicates: true });
  }

  private async unfreezeSeller(db: Db, deal: Deal): Promise<void> {
    await db.user.updateMany({
      where: { id: deal.sellerUserId, status: 'FROZEN', frozenReason: frozenReason(deal.id) },
      data: { status: 'ACTIVE', frozenReason: null, frozenUntil: null },
    });
  }

  // ───────────────────────── the seller's answer ─────────────────────────

  /** «Согласен продать»: contacts open, the deposit moves to the seller (frozen), 5 days for the notary. */
  async sellerAgree(actor: Actor, dealId: string): Promise<Deal> {
    return this.tx.run(async (db) => {
      const deal = await this.lock(db, dealId);
      await this.requireRole(db, deal, actor.userId, 'SELLER');
      const now = this.clock.now();
      if (deal.status === 'NOTARY_PENDING' && deal.sellerRespondedAt) return deal; // repeated click
      if (!DEAL_AWAITING_ANSWER.includes(deal.status as DealStatus)) throw new DomainError('DEAL_WRONG_STATE', 409, { status: deal.status });
      if (!sellerMayAnswer({ status: deal.status as DealStatus, sellerBanAt: deal.sellerBanAt }, now)) throw new DomainError('DEAL_ANSWER_TOO_LATE', 409);
      this.move(deal, 'NOTARY_PENDING');

      const held = await this.ledger.holdBalance(db, deal.buyerUserId, deal.buyerParticipationId);
      if (held <= 0n) throw new DomainError('LEDGER_RULE_VIOLATED', 500, { rule: 'DEPOSIT_MISSING' });
      const posted = await this.ledger.post(db, {
        type: 'DEPOSIT_TO_SELLER',
        refType: 'deal',
        refId: deal.id,
        idempotencyKey: `deal-deposit:${deal.id}`,
        createdBy: actor.userId,
        memo: 'SELLER_AGREED',
        postings: depositToSellerPostings(deal.buyerUserId, deal.buyerParticipationId, deal.sellerUserId, deal.id, held),
      });
      const deadlines = await this.settings.get('deadlines', db);
      const updated = await db.deal.update({
        where: { id: deal.id },
        data: {
          status: 'NOTARY_PENDING',
          sellerRespondedAt: now,
          sellerRespondedBy: actor.userId,
          depositTiyn: held,
          notaryDeadlineAt: notaryDeadline(now, deadlines, this.timeScale),
        },
      });
      await this.unfreezeSeller(db, deal);
      await this.closeTasks(db, deal.id, ['SELLER_SILENT']);
      await this.audit.record(db, {
        actorUserId: actor.userId,
        actingSubject: actor.actingSubject,
        action: 'DEAL_SELLER_AGREED',
        targetType: 'deal',
        targetId: deal.id,
        ip: actor.ip,
        data: { depositTiyn: held.toString(), entryId: posted.entryId, notaryDeadlineAt: updated.notaryDeadlineAt?.toISOString() ?? null },
      });
      const v = { ...this.vars(deal), until: formatAlmaty(updated.notaryDeadlineAt as Date) };
      await this.notifications.notify(db, { userId: deal.buyerUserId, type: 'DEAL_SELLER_AGREED', vars: v, lotId: deal.lotId, dealId: deal.id, dedupeKey: `deal-agreed:${deal.id}`, sms: true });
      await this.notifications.notify(db, { userId: deal.sellerUserId, type: 'DEAL_AGREED_SELLER', vars: v, lotId: deal.lotId, dealId: deal.id, dedupeKey: `deal-agreed-seller:${deal.id}` });
      return updated;
    });
  }

  requestCode(userId: string, dealId: string, role: DealRole) {
    return this.prisma.deal.findUnique({ where: { id: dealId } }).then(async (deal) => {
      if (!deal) throw new DomainError('DEAL_NOT_FOUND', 404);
      await this.requireRole(this.prisma, deal, userId, role);
      const ok = role === 'SELLER' ? DEAL_AWAITING_ANSWER.includes(deal.status as DealStatus) : deal.status === 'NOTARY_PENDING';
      if (!ok) throw new DomainError('DEAL_WRONG_STATE', 409, { status: deal.status });
      return this.confirmations.request(userId, role === 'SELLER' ? 'SELLER_REFUSE' : 'BUYER_REFUSE', dealId);
    });
  }

  /**
   * «Отказываюсь» with an SMS code: permanent ban of the seller (ИИН or the company's БИН), 6 months of quarantine
   * for the flat, deposits go back. A repeated command returns the same closed deal: one incident, one ban (AT21).
   */
  async sellerRefuse(actor: Actor, dealId: string, code: string): Promise<Deal> {
    const before = await this.prisma.deal.findUnique({ where: { id: dealId } });
    if (!before) throw new DomainError('DEAL_NOT_FOUND', 404);
    await this.requireRole(this.prisma, before, actor.userId, 'SELLER');
    if (before.status === 'SELLER_REFUSED') return before;
    if (!DEAL_AWAITING_ANSWER.includes(before.status as DealStatus)) throw new DomainError('DEAL_WRONG_STATE', 409, { status: before.status });
    await this.confirmations.consume(actor.userId, 'SELLER_REFUSE', dealId, code);
    return this.tx.run(async (db) => {
      const deal = await this.lock(db, dealId);
      if (deal.status === 'SELLER_REFUSED') return deal;
      const now = this.clock.now();
      if (!sellerMayAnswer({ status: deal.status as DealStatus, sellerBanAt: deal.sellerBanAt }, now)) throw new DomainError('DEAL_ANSWER_TOO_LATE', 409);
      return this.closeAgainstSeller(db, deal, 'SELLER_REFUSAL', actor);
    });
  }

  /** Refusal or 72 hours of silence: incident → ban → quarantine → refunds. One incident per deal. */
  private async closeAgainstSeller(db: Db, deal: DealWithLot, kind: 'SELLER_REFUSAL' | 'SELLER_SILENCE', actor: Actor | null): Promise<Deal> {
    const now = this.clock.now();
    const to: DealStatus = kind === 'SELLER_REFUSAL' ? 'SELLER_REFUSED' : 'SELLER_BANNED_SILENCE';
    this.move(deal, to);

    const subject = await sellerSubject(db, deal);
    const dedupeKey = `${kind}:${deal.id}`;
    await db.incident.createMany({
      data: [{ type: kind, dealId: deal.id, subjectType: subject.type, subjectHash: subject.hash, actorUserId: actor?.userId ?? null, dedupeKey, evidenceJson: { lotId: deal.lotId, auctionId: deal.auctionId, priceTenge: deal.priceTenge.toString(), at: now.toISOString() } }],
      skipDuplicates: true,
    });
    const incident = await db.incident.findUniqueOrThrow({ where: { dedupeKey } });
    await db.blacklistedEntity.createMany({
      data: [{ subjectType: subject.type, subjectHash: subject.hash, incidentId: incident.id, reason: kind, startsAt: now, permanent: true, source: 'AUTO', createdBy: actor?.userId ?? null }],
      skipDuplicates: true,
    });
    const asset = await db.asset.findUniqueOrThrow({ where: { id: deal.lot.assetId } });
    const deadlines = await this.settings.get('deadlines', db);
    const endsAt = quarantineEnd(now, deadlines);
    await db.quarantine.createMany({
      data: [{ assetId: asset.id, registryKey: asset.registryKey, incidentId: incident.id, reason: kind, startsAt: now, endsAt }],
      skipDuplicates: true,
    });

    // Money back: the buyer of this deal and the runner-up still waiting.
    const refunded = await this.refundHeld(db, deal, kind, actor);
    // The seller's guarantee deposit is kept: a share to the winner, the rest to the platform (docs/09 §3.2). With
    // `listingFee.forfeitOnRefusal` off it goes back to the seller instead.
    const fee = await this.fees.current(db, deal.lotId);
    const feeActor = { actorUserId: actor?.userId ?? null, actingSubject: actor?.actingSubject ?? null, ip: actor?.ip ?? null };
    let kept: { toBuyer: bigint; toPlatform: bigint } | null = null;
    if (fee?.status === 'PAID') {
      if (refusalOutcome(await this.settings.get('listingFee', db)) === 'FORFEIT_SPLIT') {
        kept = await this.fees.forfeit(db, deal.lot, fee, kind, feeActor, { id: deal.id, buyerUserId: deal.buyerUserId });
      } else {
        await this.fees.refund(db, deal.lot, fee, kind, feeActor);
      }
    }
    const updated = await db.deal.update({
      where: { id: deal.id },
      data: { status: to, closedAt: now, closedReason: kind, ...(kind === 'SELLER_REFUSAL' ? { sellerRespondedAt: now, sellerRespondedBy: actor?.userId ?? null } : {}) },
    });
    await this.fees.closeLot(db, deal.lot, kind);
    await this.unfreezeSeller(db, deal);
    await this.revokeSessions(db, deal.sellerOrgId ? await this.orgMemberIds(db, deal.sellerOrgId) : [deal.sellerUserId]);
    await this.closeTasks(db, deal.id, ['SELLER_SILENT']);
    await this.audit.record(db, {
      actorUserId: actor?.userId ?? null,
      actingSubject: actor?.actingSubject ?? null,
      action: kind === 'SELLER_REFUSAL' ? 'DEAL_SELLER_REFUSED' : 'DEAL_SELLER_BANNED_SILENCE',
      targetType: 'deal',
      targetId: deal.id,
      reason: kind,
      ip: actor?.ip ?? null,
      // The representative who pressed the button stays in the journal next to the banned subject (AT06).
      data: {
        incidentId: incident.id,
        bannedSubjectType: subject.type,
        sellerOrgId: deal.sellerOrgId,
        sellerUserId: deal.sellerUserId,
        quarantineUntil: endsAt.toISOString(),
        refundedParticipations: refunded,
        listingFeeKeptTiyn: fee && kept ? fee.amountTiyn.toString() : '0',
        compensationTiyn: kept ? kept.toBuyer.toString() : '0',
      },
    });
    const v = this.vars(deal);
    await this.notifications.notify(db, { userId: deal.buyerUserId, type: 'DEAL_SELLER_REFUSED', vars: v, lotId: deal.lotId, dealId: deal.id, dedupeKey: `deal-seller-failed:${deal.id}`, sms: true });
    await this.notifications.notify(db, { userId: deal.sellerUserId, type: 'DEAL_SELLER_BANNED', vars: { ...v, until: formatAlmaty(endsAt) }, lotId: deal.lotId, dealId: deal.id, dedupeKey: `deal-seller-banned:${deal.id}`, sms: true });
    return updated;
  }

  private async orgMemberIds(db: Db, orgId: string): Promise<string[]> {
    const ms = await db.organizationMember.findMany({ where: { orgId, status: 'ACTIVE' }, select: { userId: true } });
    return ms.map((m) => m.userId);
  }

  /** A ban takes access away at once: old sessions stop working (docs/01 §6). */
  private async revokeSessions(db: Db, userIds: string[]): Promise<void> {
    if (userIds.length) await db.user.updateMany({ where: { id: { in: userIds } }, data: { sessionVersion: { increment: 1 } } });
  }

  /** Returns the deposits still frozen for this auction: the deal's buyer and the held runner-up. */
  private async refundHeld(db: Db, deal: Deal, reason: string, actor: Actor | null): Promise<string[]> {
    const parts = await db.participation.findMany({
      where: { auctionId: deal.auctionId, status: { in: ['APPLIED_TO_DEAL', 'HELD_RUNNER_UP'] } },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    for (const p of parts) await this.participations.refundParticipation(db, p.id, reason, { actorUserId: actor?.userId ?? null, ip: actor?.ip ?? null });
    return parts.map((p) => p.id);
  }

  // ───────────────────────── timers ─────────────────────────

  /** 24 hours without an answer: the seller's account is frozen and the admins get a task (AT05). No ban yet. */
  private async markSilent(dealId: string): Promise<boolean> {
    return this.tx.run(async (db) => {
      const deal = await this.lock(db, dealId);
      const now = this.clock.now();
      if (dealDue(this.timers(deal), now) !== 'SELLER_SILENT') return false;
      this.move(deal, 'SELLER_SILENT');
      const updated = await db.deal.update({ where: { id: deal.id }, data: { status: 'SELLER_SILENT', silentAt: now } });
      await db.user.updateMany({
        where: { id: deal.sellerUserId, status: 'ACTIVE' },
        data: { status: 'FROZEN', frozenReason: frozenReason(deal.id), frozenUntil: deal.sellerBanAt },
      });
      await this.openTask(db, 'SELLER_SILENT', updated);
      await this.audit.record(db, { action: 'DEAL_SELLER_SILENT', targetType: 'deal', targetId: deal.id, data: { sellerUserId: deal.sellerUserId, banAt: deal.sellerBanAt.toISOString() } });
      await this.notifications.notify(db, {
        userId: deal.sellerUserId,
        type: 'DEAL_SELLER_SILENT',
        vars: { ...this.vars(deal), until: formatAlmaty(deal.sellerBanAt) },
        lotId: deal.lotId,
        dealId: deal.id,
        dedupeKey: `deal-silent:${deal.id}`,
        sms: true,
      });
      return true;
    });
  }

  /** Exactly 72 hours from the end of the auction without an answer: automatic ban, quarantine, refunds. */
  private async banForSilence(dealId: string): Promise<boolean> {
    return this.tx.run(async (db) => {
      const deal = await this.lock(db, dealId);
      if (dealDue(this.timers(deal), this.clock.now()) !== 'SELLER_BAN') return false;
      await this.closeAgainstSeller(db, deal, 'SELLER_SILENCE', null);
      return true;
    });
  }

  /** The notary term has passed: nothing automatic, the admins contact the parties and decide. */
  private async notaryOverdue(dealId: string): Promise<boolean> {
    return this.tx.run(async (db) => {
      const deal = await this.lock(db, dealId);
      if (dealDue(this.timers(deal), this.clock.now()) !== 'NOTARY_OVERDUE') return false;
      await this.toReview(db, deal, 'NOTARY_OVERDUE', null);
      return true;
    });
  }

  private timers(d: Deal) {
    return { status: d.status as DealStatus, sellerDeadlineAt: d.sellerDeadlineAt, sellerBanAt: d.sellerBanAt, notaryDeadlineAt: d.notaryDeadlineAt };
  }

  private async toReview(db: Db, deal: DealWithLot, reason: 'NOTARY_OVERDUE' | 'BUYER_REFUSED', actor: Actor | null): Promise<Deal> {
    this.move(deal, 'BUYER_DEFAULT_REVIEW');
    const now = this.clock.now();
    const updated = await db.deal.update({
      where: { id: deal.id },
      data: { status: 'BUYER_DEFAULT_REVIEW', reviewReason: reason, ...(reason === 'BUYER_REFUSED' ? { buyerRefusedAt: now } : {}) },
    });
    await this.openTask(db, 'BUYER_DEFAULT_REVIEW', updated);
    await this.audit.record(db, {
      actorUserId: actor?.userId ?? null,
      action: reason === 'BUYER_REFUSED' ? 'DEAL_BUYER_REFUSED' : 'DEAL_NOTARY_OVERDUE',
      targetType: 'deal',
      targetId: deal.id,
      reason,
      ip: actor?.ip ?? null,
    });
    const v = this.vars(deal);
    for (const userId of [deal.buyerUserId, deal.sellerUserId]) {
      await this.notifications.notify(db, { userId, type: 'DEAL_UNDER_REVIEW', vars: v, lotId: deal.lotId, dealId: deal.id, dedupeKey: `deal-review:${deal.id}:${updated.updatedAt.getTime()}` });
    }
    return updated;
  }

  /** One pass of the scheduler. Each item is re-checked under its own lock. */
  async tick(limit = 50): Promise<number> {
    const now = this.clock.now();
    const deals = await this.prisma.deal.findMany({
      where: {
        OR: [
          { status: 'AWAITING_SELLER', sellerDeadlineAt: { lte: now } },
          { status: { in: ['AWAITING_SELLER', 'SELLER_SILENT'] }, sellerBanAt: { lte: now } },
          { status: 'NOTARY_PENDING', notaryDeadlineAt: { lte: now } },
        ],
      },
      orderBy: { updatedAt: 'asc' },
      take: limit,
    });
    const disputed = new Set(
      (await this.prisma.dispute.findMany({ where: { dealId: { in: deals.map((d) => d.id) }, status: { not: 'RESOLVED' } }, select: { dealId: true } })).map((x) => x.dealId),
    );
    let done = 0;
    for (const d of deals) {
      if (disputed.has(d.id)) continue; // the clock stands still while a dispute is open
      try {
        const due = dealDue(this.timers(d), now);
        const ok = due === 'SELLER_BAN' ? await this.banForSilence(d.id) : due === 'SELLER_SILENT' ? await this.markSilent(d.id) : due === 'NOTARY_OVERDUE' ? await this.notaryOverdue(d.id) : false;
        if (ok) done++;
      } catch (e) {
        this.logger.error(`deal ${d.id} (${d.status}) timer failed: ${(e as Error).message}`);
      }
    }
    const offers = await this.prisma.backupOffer.findMany({ where: { status: 'SENT', expiresAt: { lte: now } }, take: limit, select: { id: true } });
    for (const o of offers) {
      try {
        if (await this.closeOffer(o.id, 'EXPIRED', null)) done++;
      } catch (e) {
        this.logger.error(`backup offer ${o.id} expiry failed: ${(e as Error).message}`);
      }
    }
    return done;
  }

  // ───────────────────────── after the agreement ─────────────────────────

  /** The buyer refuses from the cabinet (SMS code): the deal goes to the admins' review, nothing is automatic. */
  async buyerRefuse(actor: Actor, dealId: string, code: string): Promise<Deal> {
    const before = await this.prisma.deal.findUnique({ where: { id: dealId } });
    if (!before) throw new DomainError('DEAL_NOT_FOUND', 404);
    await this.requireRole(this.prisma, before, actor.userId, 'BUYER');
    if (before.status === 'BUYER_DEFAULT_REVIEW' && before.buyerRefusedAt) return before;
    if (before.status !== 'NOTARY_PENDING') throw new DomainError('DEAL_WRONG_STATE', 409, { status: before.status });
    await this.confirmations.consume(actor.userId, 'BUYER_REFUSE', dealId, code);
    return this.tx.run(async (db) => {
      const deal = await this.lock(db, dealId);
      if (deal.status === 'BUYER_DEFAULT_REVIEW') return deal;
      if (deal.status !== 'NOTARY_PENDING') throw new DomainError('DEAL_WRONG_STATE', 409, { status: deal.status });
      return this.toReview(db, deal, 'BUYER_REFUSED', actor);
    });
  }

  /** «Подтверждаю завершение» by the seller or the buyer, after the admin marked the contract as signed. */
  async confirmCompletion(actor: Actor, dealId: string): Promise<Deal> {
    return this.tx.run(async (db) => {
      const deal = await this.lock(db, dealId);
      const role = await this.roleOf(db, deal, actor.userId);
      if (!role) throw new DomainError('DEAL_NOT_FOUND', 404);
      if (deal.status !== 'COMPLETION_PENDING') throw new DomainError('DEAL_WRONG_STATE', 409, { status: deal.status });
      const field = role === 'SELLER' ? 'sellerConfirmedAt' : 'buyerConfirmedAt';
      if (deal[field]) return deal;
      const now = this.clock.now();
      const updated = await db.deal.update({ where: { id: deal.id }, data: { [field]: now } });
      await this.audit.record(db, { actorUserId: actor.userId, actingSubject: actor.actingSubject, action: 'DEAL_COMPLETION_CONFIRMED', targetType: 'deal', targetId: deal.id, ip: actor.ip, data: { role } });
      if (updated.sellerConfirmedAt && updated.buyerConfirmedAt) await this.openTask(db, 'FINAL_REVIEW', updated);
      return updated;
    });
  }

  // ───────────────────────── admin commands ─────────────────────────

  async setMeeting(adminId: string, dealId: string, input: { at: string; notary?: string; address?: string; note?: string }, ip: string): Promise<Deal> {
    return this.tx.run(async (db) => {
      const deal = await this.lock(db, dealId);
      if (deal.status !== 'NOTARY_PENDING') throw new DomainError('DEAL_WRONG_STATE', 409, { status: deal.status });
      // Without a notary of its own the meeting is at the default notary of the settings (docs/09 §3.6).
      const def = input.notary && input.address ? null : await defaultNotaryOf(db);
      const m = { at: input.at, notary: input.notary ?? def?.name ?? '', address: input.address ?? def?.address ?? '', note: input.note };
      if (!m.notary || !m.address) throw new DomainError('VALIDATION_FAILED', 400, { issues: [{ path: m.notary ? 'address' : 'notary', message: 'REQUIRED' }] });
      const updated = await db.deal.update({ where: { id: deal.id }, data: { notaryMeetingJson: { at: m.at, notary: m.notary, address: m.address, note: m.note ?? '' } } });
      await this.audit.record(db, { actorUserId: adminId, action: 'DEAL_MEETING_SET', targetType: 'deal', targetId: deal.id, ip, data: { at: m.at, notary: m.notary, address: m.address } });
      const v = { ...this.vars(deal), at: formatAlmaty(m.at), notary: m.notary, address: m.address };
      for (const userId of [deal.buyerUserId, deal.sellerUserId]) {
        await this.notifications.notify(db, { userId, type: 'DEAL_MEETING_SET', vars: v, lotId: deal.lotId, dealId: deal.id, dedupeKey: `deal-meeting:${deal.id}:${updated.updatedAt.getTime()}`, sms: true });
      }
      return updated;
    });
  }

  /**
   * «Договор подписан, оплата остатка подтверждена» (the admin was at the notary), or «Сделка состоялась» as the
   * outcome of a review. The parties then confirm in their cabinets.
   */
  async markSigned(adminId: string, dealId: string, reason: string | null, ip: string): Promise<Deal> {
    return this.tx.run(async (db) => {
      const deal = await this.lock(db, dealId);
      if (deal.status === 'COMPLETION_PENDING') return deal;
      if (deal.status !== 'NOTARY_PENDING' && deal.status !== 'BUYER_DEFAULT_REVIEW') throw new DomainError('DEAL_WRONG_STATE', 409, { status: deal.status });
      await this.assertNoPendingPenalty(db, deal.id);
      this.move(deal, 'COMPLETION_PENDING');
      const now = this.clock.now();
      const updated = await db.deal.update({ where: { id: deal.id }, data: { status: 'COMPLETION_PENDING', notarySignedAt: now, notarySignedBy: adminId, reviewReason: null } });
      await this.closeTasks(db, deal.id, ['BUYER_DEFAULT_REVIEW'], adminId);
      await this.audit.record(db, { actorUserId: adminId, action: 'DEAL_NOTARY_SIGNED', targetType: 'deal', targetId: deal.id, reason, ip, data: { from: deal.status } });
      for (const userId of [deal.buyerUserId, deal.sellerUserId]) {
        await this.notifications.notify(db, { userId, type: 'DEAL_NOTARY_SIGNED', vars: this.vars(deal), lotId: deal.lotId, dealId: deal.id, dedupeKey: `deal-signed:${deal.id}`, sms: true });
      }
      return updated;
    });
  }

  /** Review outcome «Продлить срок до …». */
  async extend(adminId: string, dealId: string, until: Date, reason: string, ip: string): Promise<Deal> {
    return this.tx.run(async (db) => {
      const deal = await this.lock(db, dealId);
      if (deal.status !== 'BUYER_DEFAULT_REVIEW') throw new DomainError('DEAL_WRONG_STATE', 409, { status: deal.status });
      if (until <= this.clock.now()) throw new DomainError('VALIDATION_FAILED', 400, { field: 'until' });
      await this.assertNoPendingPenalty(db, deal.id);
      this.move(deal, 'NOTARY_PENDING');
      const updated = await db.deal.update({ where: { id: deal.id }, data: { status: 'NOTARY_PENDING', notaryDeadlineAt: until, reviewReason: null, buyerRefusedAt: null } });
      await this.closeTasks(db, deal.id, ['BUYER_DEFAULT_REVIEW'], adminId);
      await this.audit.record(db, { actorUserId: adminId, action: 'DEAL_TERM_EXTENDED', targetType: 'deal', targetId: deal.id, reason, ip, data: { until: until.toISOString() } });
      const v = { ...this.vars(deal), until: formatAlmaty(until) };
      for (const userId of [deal.buyerUserId, deal.sellerUserId]) {
        await this.notifications.notify(db, { userId, type: 'DEAL_TERM_EXTENDED', vars: v, lotId: deal.lotId, dealId: deal.id, dedupeKey: `deal-extended:${deal.id}:${until.getTime()}`, sms: true });
      }
      return updated;
    });
  }

  private async assertNoPendingPenalty(db: Db, dealId: string): Promise<void> {
    const pending = await db.approval.findFirst({ where: { actionType: 'PENALTY', refType: 'deal', refId: dealId, status: 'PENDING' }, select: { id: true } });
    if (pending) throw new DomainError('APPROVAL_ALREADY_REQUESTED', 409, { approvalId: pending.id });
  }

  /** First admin: asks to declare the buyer's default. Nothing happens to money or bans until another admin approves. */
  async requestDefault(adminId: string, dealId: string, req: { percent: PenaltyPercent; reason: string; banUntil?: string | null }, ip: string) {
    return this.tx.run(async (db) => {
      const deal = await this.lock(db, dealId);
      if (deal.status !== 'BUYER_DEFAULT_REVIEW') throw new DomainError('DEAL_WRONG_STATE', 409, { status: deal.status });
      await this.assertNoPendingPenalty(db, deal.id);
      if (req.banUntil && new Date(req.banUntil) <= this.clock.now()) throw new DomainError('VALIDATION_FAILED', 400, { field: 'banUntil' });
      const split = penaltySplit(deal.depositTiyn ?? 0n, req.percent);
      const approval = await db.approval.create({
        data: {
          actionType: 'PENALTY',
          refType: 'deal',
          refId: deal.id,
          reason: req.reason,
          requestedBy: adminId,
          payloadJson: { percent: req.percent, banUntil: req.banUntil ?? null, penaltyTiyn: split.penalty.toString(), refundTiyn: split.refundToBuyer.toString() },
        },
      });
      await this.audit.record(db, { actorUserId: adminId, action: 'DEAL_DEFAULT_REQUESTED', targetType: 'deal', targetId: deal.id, reason: req.reason, ip, data: { approvalId: approval.id, percent: req.percent, banUntil: req.banUntil ?? null } });
      return approval;
    });
  }

  /** Second admin: approves (penalty, ban, next offer) or rejects the request. Never the one who asked. */
  async decideDefault(adminId: string, approvalId: string, approve: boolean, note: string | null, ip: string) {
    const found = await this.prisma.approval.findUnique({ where: { id: approvalId } });
    if (!found || found.actionType !== 'PENALTY' || found.refType !== 'deal' || !found.refId) throw new DomainError('NOT_FOUND', 404);
    return this.tx.run(async (db) => {
      const deal = await this.lock(db, found.refId as string);
      await db.$queryRaw`SELECT id FROM approvals WHERE id = ${approvalId}::uuid FOR UPDATE`;
      const approval = await db.approval.findUniqueOrThrow({ where: { id: approvalId } });
      if (approval.status !== 'PENDING') throw new DomainError('APPROVAL_NOT_PENDING', 409, { status: approval.status });
      if (approval.requestedBy === adminId) throw new DomainError('APPROVAL_SAME_ADMIN', 403);
      const now = this.clock.now();
      const decided = await db.approval.update({
        where: { id: approval.id },
        data: { status: approve ? 'APPROVED' : 'REJECTED', approvedBy: adminId, decidedAt: now, decisionNote: note },
      });
      if (!approve) {
        await this.audit.record(db, { actorUserId: adminId, action: 'DEAL_DEFAULT_REJECTED', targetType: 'deal', targetId: deal.id, reason: note, ip, data: { approvalId } });
        return { approval: decided, deal };
      }
      if (deal.status !== 'BUYER_DEFAULT_REVIEW') throw new DomainError('DEAL_WRONG_STATE', 409, { status: deal.status });
      await this.assertNoOpenDispute(db, deal.id);
      const payload = approval.payloadJson as { percent: PenaltyPercent; banUntil: string | null };
      const updated = await this.applyDefault(db, deal, { percent: payload.percent, banUntil: payload.banUntil, reason: approval.reason, approvalId: approval.id, requestedBy: approval.requestedBy, approvedBy: adminId, ip });
      return { approval: decided, deal: updated };
    });
  }

  private async applyDefault(
    db: Db,
    deal: DealWithLot,
    d: { percent: PenaltyPercent; banUntil: string | null; reason: string; approvalId: string; requestedBy: string; approvedBy: string; ip: string },
  ): Promise<Deal> {
    this.move(deal, 'BUYER_DEFAULTED');
    const now = this.clock.now();
    const deposit = await this.ledger.holdBalance(db, deal.sellerUserId, deal.id);
    if (deposit <= 0n || deposit !== deal.depositTiyn) throw new DomainError('LEDGER_RULE_VIOLATED', 500, { rule: 'DEAL_DEPOSIT_MISMATCH' });
    const split = penaltySplit(deposit, d.percent);
    const posted = await this.ledger.post(db, {
      type: 'PENALTY_SPLIT',
      refType: 'deal',
      refId: deal.id,
      idempotencyKey: `deal-penalty:${deal.id}`,
      createdBy: d.requestedBy,
      approvedBy: d.approvedBy,
      memo: `BUYER_DEFAULT ${d.percent}%`,
      postings: penaltyPostings(deal.sellerUserId, deal.id, deal.buyerUserId, deal.buyerParticipationId, deposit, d.percent),
    });
    await db.penalty.create({
      data: {
        dealId: deal.id,
        participationId: deal.buyerParticipationId,
        percent: d.percent,
        amountTiyn: split.penalty,
        toSellerTiyn: split.toSeller,
        toPlatformTiyn: split.toPlatform,
        refundTiyn: split.refundToBuyer,
        reason: d.reason,
        approvalId: d.approvalId,
        journalEntryId: posted.entryId,
      },
    });

    // The part not taken as a penalty goes back to the card it came from.
    await db.$queryRaw`SELECT id FROM participations WHERE id = ${deal.buyerParticipationId}::uuid FOR UPDATE`;
    const part = await db.participation.findUniqueOrThrow({ where: { id: deal.buyerParticipationId }, include: { payments: { where: { status: 'PAID' }, orderBy: { createdAt: 'asc' } } } });
    let left = split.refundToBuyer;
    const lotTitle = titleOf(deal.lot.translations);
    for (const pay of part.payments) {
      if (left <= 0n) break;
      const paid = pay.paidTiyn ?? pay.amountTiyn;
      const amount = paid < left ? paid : left;
      const refund = await this.refunds.create(db, pay, amount, 'PENALTY_REDUCED', { actorUserId: d.approvedBy, lotTitle, ip: d.ip });
      if (refund) left -= amount;
    }
    if (left !== 0n) throw new DomainError('LEDGER_RULE_VIOLATED', 500, { rule: 'PENALTY_REFUND_INCOMPLETE' });
    participationMachine.assertTransition(part.status as ParticipationStatus, 'FORFEITED');
    await db.participation.update({ where: { id: part.id }, data: { status: 'FORFEITED', reason: 'BUYER_DEFAULT' } });

    // Ban of the buyer: the person, or the company they bid for.
    const subject = part.actingOrgId
      ? { type: 'BIN' as const, hash: (await db.organization.findUniqueOrThrow({ where: { id: part.actingOrgId } })).binHash }
      : await personSubject(db, deal.buyerUserId);
    const dedupeKey = `BUYER_DEFAULT:${deal.id}`;
    await db.incident.createMany({
      data: [{ type: 'BUYER_DEFAULT', dealId: deal.id, subjectType: subject.type, subjectHash: subject.hash, actorUserId: d.approvedBy, dedupeKey, evidenceJson: { percent: d.percent, reason: d.reason, reviewReason: deal.reviewReason, approvalId: d.approvalId } }],
      skipDuplicates: true,
    });
    const incident = await db.incident.findUniqueOrThrow({ where: { dedupeKey } });
    await db.blacklistedEntity.createMany({
      data: [{ subjectType: subject.type, subjectHash: subject.hash, incidentId: incident.id, reason: 'BUYER_DEFAULT', startsAt: now, endsAt: d.banUntil ? new Date(d.banUntil) : null, permanent: !d.banUntil, source: 'ADMIN', createdBy: d.approvedBy }],
      skipDuplicates: true,
    });
    await this.revokeSessions(db, [deal.buyerUserId]);

    const updated = await db.deal.update({ where: { id: deal.id }, data: { status: 'BUYER_DEFAULTED', closedAt: now, closedReason: 'BUYER_DEFAULT' } });
    await this.closeTasks(db, deal.id, ['BUYER_DEFAULT_REVIEW'], d.approvedBy);
    await this.audit.record(db, {
      actorUserId: d.approvedBy,
      action: 'DEAL_BUYER_DEFAULTED',
      targetType: 'deal',
      targetId: deal.id,
      reason: d.reason,
      ip: d.ip,
      data: { approvalId: d.approvalId, requestedBy: d.requestedBy, percent: d.percent, penaltyTiyn: split.penalty.toString(), toSellerTiyn: split.toSeller.toString(), toPlatformTiyn: split.toPlatform.toString(), refundTiyn: split.refundToBuyer.toString(), entryId: posted.entryId, incidentId: incident.id, banUntil: d.banUntil },
    });
    const v = this.vars(deal);
    await this.notifications.notify(db, { userId: deal.buyerUserId, type: 'DEAL_BUYER_DEFAULTED', vars: { ...v, amount: formatTiyn(split.penalty) }, lotId: deal.lotId, dealId: deal.id, dedupeKey: `deal-default-buyer:${deal.id}`, sms: true });
    await this.notifications.notify(db, { userId: deal.sellerUserId, type: 'DEAL_BUYER_DEFAULT_SELLER', vars: { ...v, amount: formatTiyn(split.toSeller) }, lotId: deal.lotId, dealId: deal.id, dedupeKey: `deal-default-seller:${deal.id}`, sms: true });

    await this.offerToRunnerUp(db, deal);
    return updated;
  }

  /** Final check of payment and documents → «Завершена»: fee, release to the seller, refund to the runner-up (AT10). */
  async complete(adminId: string, dealId: string, note: string | null, ip: string): Promise<Deal> {
    return this.tx.run(async (db) => {
      const deal = await this.lock(db, dealId);
      if (deal.status === 'COMPLETED') return deal;
      if (deal.status !== 'COMPLETION_PENDING') throw new DomainError('DEAL_WRONG_STATE', 409, { status: deal.status });
      if (!deal.sellerConfirmedAt || !deal.buyerConfirmedAt) throw new DomainError('DEAL_NOT_CONFIRMED_BY_PARTIES', 409, { seller: !!deal.sellerConfirmedAt, buyer: !!deal.buyerConfirmedAt });
      await this.assertNoOpenDispute(db, deal.id);
      this.move(deal, 'COMPLETED');
      const now = this.clock.now();
      const deposit = await this.ledger.holdBalance(db, deal.sellerUserId, deal.id);
      if (deposit <= 0n || deposit !== deal.depositTiyn) throw new DomainError('LEDGER_RULE_VIOLATED', 500, { rule: 'DEAL_DEPOSIT_MISMATCH' });
      const feeBp = deal.lot.feePercentBp;
      const fee = dealFee(deal.priceTenge, feeBp);
      // The seller's entry fee is counted towards the fee in the same entry (docs/08 §2.3).
      const entryFee = await this.fees.current(db, deal.lotId);
      const listing = entryFee?.status === 'PAID' ? { feeId: entryFee.id, amountTiyn: entryFee.amountTiyn } : undefined;
      if (listing) {
        const heldFee = await this.ledger.holdBalance(db, deal.sellerUserId, listing.feeId);
        if (entryFee?.userId !== deal.sellerUserId || heldFee !== listing.amountTiyn) throw new DomainError('LEDGER_RULE_VIOLATED', 500, { rule: 'LISTING_FEE_HOLD_MISMATCH' });
      }
      const s = settleFee(deposit, fee, listing?.amountTiyn ?? 0n);
      const posted = await this.ledger.post(db, {
        type: 'FEE_CHARGE',
        refType: 'deal',
        refId: deal.id,
        idempotencyKey: `deal-complete:${deal.id}`,
        createdBy: adminId,
        memo: listing ? `FEE ${feeBp}bp, LISTING_FEE ${listing.amountTiyn}` : `FEE ${feeBp}bp`,
        postings: completionPostings(deal.sellerUserId, deal.id, deposit, fee, listing),
      });
      if (entryFee && listing) await this.fees.markApplied(db, entryFee, deal.id, posted.entryId);
      const updated = await db.deal.update({
        where: { id: deal.id },
        data: {
          status: 'COMPLETED',
          feeBp,
          feeTiyn: fee,
          feeDebtTiyn: s.sellerDebt,
          listingFeeAppliedTiyn: s.feeFromListing,
          listingFeeReturnedTiyn: s.listingReturned,
          adminReviewedBy: adminId,
          adminReviewedAt: now,
          adminReviewNote: note,
          closedAt: now,
          closedReason: 'COMPLETED',
        },
      });
      // The runner-up was waiting in case this deal failed: now the deposit goes back.
      const runnerUps = await db.participation.findMany({ where: { auctionId: deal.auctionId, status: 'HELD_RUNNER_UP' }, select: { id: true } });
      for (const p of runnerUps) await this.participations.refundParticipation(db, p.id, 'DEAL_COMPLETED', { actorUserId: adminId, ip });
      await this.fees.closeLot(db, deal.lot, 'DEAL_COMPLETED', { actorUserId: adminId, ip });
      await this.closeTasks(db, deal.id, ['FINAL_REVIEW'], adminId);
      if (s.sellerDebt > 0n) await this.openTask(db, 'FEE_DEBT', updated);
      await this.audit.record(db, {
        actorUserId: adminId,
        action: 'DEAL_COMPLETED',
        targetType: 'deal',
        targetId: deal.id,
        reason: note,
        ip,
        data: {
          feeBp,
          feeTiyn: fee.toString(),
          depositTiyn: deposit.toString(),
          listingFeeTiyn: (listing?.amountTiyn ?? 0n).toString(),
          feeFromListingTiyn: s.feeFromListing.toString(),
          feeFromDepositTiyn: s.feeFromDeposit.toString(),
          sellerReleasedTiyn: (s.sellerReleased + s.listingReturned).toString(),
          feeDebtTiyn: s.sellerDebt.toString(),
          entryId: posted.entryId,
          runnerUpRefunded: runnerUps.map((p) => p.id),
        },
      });
      const v = this.vars(deal);
      const released = s.sellerReleased + s.listingReturned;
      await this.notifications.notify(db, { userId: deal.buyerUserId, type: 'DEAL_COMPLETED', vars: v, lotId: deal.lotId, dealId: deal.id, dedupeKey: `deal-completed:${deal.id}` });
      await this.notifications.notify(db, {
        userId: deal.sellerUserId,
        type: s.sellerDebt > 0n ? 'DEAL_COMPLETED_FEE_DEBT' : 'DEAL_COMPLETED_SELLER',
        vars: { ...v, amount: formatTiyn(s.sellerDebt > 0n ? s.sellerDebt : released), fee: formatTiyn(fee) },
        lotId: deal.lotId,
        dealId: deal.id,
        dedupeKey: `deal-completed-seller:${deal.id}`,
        sms: true,
      });
      if (listing) {
        // The breakdown: «Комиссия 5%: X. Из взноса: A, из задатка: B. К выводу: C».
        await this.notifications.notify(db, {
          userId: deal.sellerUserId,
          type: 'LISTING_FEE_APPLIED',
          vars: { ...v, fee: formatTiyn(fee), fromListing: formatTiyn(s.feeFromListing), fromDeposit: formatTiyn(s.feeFromDeposit), amount: formatTiyn(released) },
          lotId: deal.lotId,
          dealId: deal.id,
          dedupeKey: `listing-fee-applied:${deal.id}`,
        });
      }
      return updated;
    });
  }

  /** The seller paid the uncovered part of the fee at the notary: the admin marks the debt as closed. */
  async markFeeDebtPaid(adminId: string, dealId: string, reason: string, ip: string): Promise<Deal> {
    return this.tx.run(async (db) => {
      const deal = await this.lock(db, dealId);
      if (deal.status !== 'COMPLETED' || deal.feeDebtTiyn <= 0n) throw new DomainError('FEE_DEBT_NOT_FOUND', 409);
      if (deal.feeDebtPaidAt) return deal;
      const posted = await this.ledger.post(db, {
        type: 'FEE_CHARGE',
        refType: 'deal',
        refId: deal.id,
        idempotencyKey: `deal-fee-debt-paid:${deal.id}`,
        createdBy: adminId,
        memo: reason,
        postings: feeDebtPaidPostings(deal.feeDebtTiyn),
      });
      const updated = await db.deal.update({ where: { id: deal.id }, data: { feeDebtPaidAt: this.clock.now(), feeDebtPaidBy: adminId } });
      await this.closeTasks(db, deal.id, ['FEE_DEBT'], adminId);
      await this.audit.record(db, { actorUserId: adminId, action: 'DEAL_FEE_DEBT_PAID', targetType: 'deal', targetId: deal.id, reason, ip, data: { amountTiyn: deal.feeDebtTiyn.toString(), entryId: posted.entryId } });
      return updated;
    });
  }

  // ───────────────────────── the runner-up ─────────────────────────

  /** After the winner's default: 24 hours for the runner-up at their own last bid; nobody to offer → re-listing. */
  private async offerToRunnerUp(db: Db, deal: DealWithLot): Promise<void> {
    const part = await db.participation.findFirst({ where: { auctionId: deal.auctionId, status: 'HELD_RUNNER_UP' } });
    const lastBid = part ? await db.bid.findFirst({ where: { auctionId: deal.auctionId, participationId: part.id }, orderBy: { seq: 'desc' } }) : null;
    if (!part || !lastBid) {
      if (part) await this.participations.refundParticipation(db, part.id, 'NO_BACKUP_OFFER');
      await this.relist(db, deal.lot, 'NO_RUNNER_UP');
      return;
    }
    const deadlines = await this.settings.get('deadlines', db);
    const now = this.clock.now();
    const offer = await db.backupOffer.create({
      data: { dealIdPrev: deal.id, auctionId: deal.auctionId, lotId: deal.lotId, participationId: part.id, userId: part.userId, priceTenge: lastBid.amountTenge, expiresAt: backupOfferDeadline(now, deadlines, this.timeScale) },
    });
    await this.audit.record(db, { action: 'BACKUP_OFFER_SENT', targetType: 'deal', targetId: deal.id, data: { offerId: offer.id, participationId: part.id, priceTenge: offer.priceTenge.toString(), expiresAt: offer.expiresAt.toISOString() } });
    await this.notifications.notify(db, {
      userId: part.userId,
      type: 'BACKUP_OFFER',
      vars: { title: titleOf(deal.lot.translations), price: formatTenge(offer.priceTenge), until: formatAlmaty(offer.expiresAt) },
      lotId: deal.lotId,
      dedupeKey: `backup-offer:${offer.id}`,
      sms: true,
    });
  }

  private async lockOffer(db: Db, offerId: string): Promise<BackupOffer> {
    const rows = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM backup_offers WHERE id = ${offerId}::uuid FOR UPDATE`;
    if (rows.length === 0) throw new DomainError('NOT_FOUND', 404);
    return db.backupOffer.findUniqueOrThrow({ where: { id: offerId } });
  }

  /** The runner-up accepts: a new deal at their price with the same order of steps (AT08). */
  async acceptOffer(actor: Actor, offerId: string): Promise<{ offer: BackupOffer; deal: Deal }> {
    return this.tx.run(async (db) => {
      const offer = await this.lockOffer(db, offerId);
      if (offer.userId !== actor.userId) throw new DomainError('NOT_FOUND', 404);
      if (offer.status === 'ACCEPTED' && offer.newDealId) return { offer, deal: await db.deal.findUniqueOrThrow({ where: { id: offer.newDealId } }) };
      const now = this.clock.now();
      if (offer.status !== 'SENT' || now >= offer.expiresAt) throw new DomainError('BACKUP_OFFER_CLOSED', 409, { status: offer.status });
      backupOfferMachine.assertTransition(offer.status as BackupOfferStatus, 'ACCEPTED');
      const prev = await db.deal.findUniqueOrThrow({ where: { id: offer.dealIdPrev } });
      const lot = await db.lot.findUniqueOrThrow({ where: { id: offer.lotId }, include: { translations: true } });
      await db.$queryRaw`SELECT id FROM participations WHERE id = ${offer.participationId}::uuid FOR UPDATE`;
      const part = await db.participation.findUniqueOrThrow({ where: { id: offer.participationId } });
      participationMachine.assertTransition(part.status as ParticipationStatus, 'APPLIED_TO_DEAL');
      await db.participation.update({ where: { id: part.id }, data: { status: 'APPLIED_TO_DEAL' } });
      const deadlines = await this.settings.get('deadlines', db);
      const deal = await db.deal.create({
        data: {
          auctionId: offer.auctionId,
          lotId: offer.lotId,
          buyerParticipationId: part.id,
          buyerUserId: part.userId,
          sellerUserId: prev.sellerUserId,
          sellerOrgId: prev.sellerOrgId,
          priceTenge: offer.priceTenge,
          attemptNo: prev.attemptNo + 1,
          status: 'AWAITING_SELLER',
          sellerDeadlineAt: sellerAnswerDeadline(now, deadlines, this.timeScale),
          sellerBanAt: sellerBanDeadline(now, deadlines, this.timeScale),
        },
      });
      const updated = await db.backupOffer.update({ where: { id: offer.id }, data: { status: 'ACCEPTED', respondedAt: now, newDealId: deal.id } });
      await this.audit.record(db, { actorUserId: actor.userId, action: 'BACKUP_OFFER_ACCEPTED', targetType: 'deal', targetId: deal.id, ip: actor.ip, data: { offerId: offer.id, prevDealId: prev.id, priceTenge: offer.priceTenge.toString() } });
      await this.notifications.notify(db, {
        userId: prev.sellerUserId,
        type: 'BACKUP_OFFER_ACCEPTED',
        vars: { title: titleOf(lot.translations), price: formatTenge(offer.priceTenge), hours: deadlines.sellerAnswerHours },
        lotId: offer.lotId,
        dealId: deal.id,
        dedupeKey: `backup-accepted:${offer.id}`,
        sms: true,
      });
      return { offer: updated, deal };
    });
  }

  declineOffer(actor: Actor, offerId: string): Promise<boolean> {
    return this.closeOffer(offerId, 'DECLINED', actor);
  }

  /** Declined or expired: no penalty (they did not win), the deposit goes back, the flat returns to moderation (AT09). */
  private async closeOffer(offerId: string, to: 'DECLINED' | 'EXPIRED', actor: Actor | null): Promise<boolean> {
    return this.tx.run(async (db) => {
      // Lock order lot → fee → offer (as under a deal lock): the re-listing below moves the entry fee.
      const head = await db.backupOffer.findUnique({ where: { id: offerId }, select: { lotId: true } });
      if (!head) throw new DomainError('NOT_FOUND', 404);
      const { lot } = await this.fees.lock(db, head.lotId);
      const offer = await this.lockOffer(db, offerId);
      if (actor && offer.userId !== actor.userId) throw new DomainError('NOT_FOUND', 404);
      const now = this.clock.now();
      if (offer.status !== 'SENT') {
        if (actor && offer.status !== to) throw new DomainError('BACKUP_OFFER_CLOSED', 409, { status: offer.status });
        return false;
      }
      if (to === 'EXPIRED' && now < offer.expiresAt) return false;
      backupOfferMachine.assertTransition(offer.status as BackupOfferStatus, to);
      await db.backupOffer.update({ where: { id: offer.id }, data: { status: to, respondedAt: now } });
      await this.participations.refundParticipation(db, offer.participationId, to === 'DECLINED' ? 'BACKUP_DECLINED' : 'BACKUP_EXPIRED', { actorUserId: actor?.userId ?? null, ip: actor?.ip ?? null });
      await this.audit.record(db, { actorUserId: actor?.userId ?? null, action: to === 'DECLINED' ? 'BACKUP_OFFER_DECLINED' : 'BACKUP_OFFER_EXPIRED', targetType: 'deal', targetId: offer.dealIdPrev, ip: actor?.ip ?? null, data: { offerId: offer.id } });
      await this.relist(db, lot, to === 'DECLINED' ? 'BACKUP_DECLINED' : 'BACKUP_EXPIRED');
      return true;
    });
  }

  /**
   * The sale did not happen through no fault of the seller: the old lot is closed and a new sale cycle of the same
   * flat goes to moderation (`SUBMITTED`) with the same card, photos and documents.
   */
  private async relist(db: Db, lot: Lot & { translations: LotTranslation[] }, reason: string): Promise<void> {
    // The caller holds the lot and fee locks; the paid entry fee moves to the new lot (docs/08 §2.2).
    const fee = await this.fees.current(db, lot.id);
    await this.fees.closeLot(db, lot, reason, {}, { keepPaidFee: true });
    const now = this.clock.now();
    const next = await db.lot.create({
      data: {
        assetId: lot.assetId,
        // The new sale cycle starts with the same card (a copy: later edits never touch the closed lot).
        category: lot.category,
        city: lot.city,
        addressFull: lot.addressFull,
        addressPublic: lot.addressPublic,
        attrs: lot.attrs as Prisma.InputJsonValue,
        sellerUserId: lot.sellerUserId,
        sellerOrgId: lot.sellerOrgId,
        // Stage 12 (guide §8): the sale basis is part of the card and moves with it.
        saleBasis: lot.saleBasis,
        status: 'SUBMITTED',
        proposedBaseTenge: lot.approvedBaseTenge ?? lot.proposedBaseTenge,
        selfAdvertising: lot.selfAdvertising,
        feePercentBp: lot.feePercentBp,
        sourceLang: lot.sourceLang,
        visibleFields: lot.visibleFields,
        submittedAt: now,
        previousLotId: lot.id,
        translations: { create: lot.translations.map((t) => ({ lang: t.lang, title: t.title, description: t.description, source: t.source })) },
      },
    });
    await db.file.updateMany({ where: { lotId: lot.id, kind: { in: ['PHOTO', 'OWNERSHIP_DOC', 'OTHER'] }, status: 'READY' }, data: { lotId: next.id } });
    const moved = await this.fees.transfer(db, fee, next, reason);
    await this.audit.record(db, { action: 'LOT_RELISTED', targetType: 'lot', targetId: next.id, reason, data: { previousLotId: lot.id, listingFeeId: moved?.id ?? null, listingFeeStatus: moved?.status ?? null } });
    await this.notifications.notify(db, { userId: lot.sellerUserId, type: 'LOT_RELISTED', vars: { title: titleOf(lot.translations) }, lotId: next.id, dedupeKey: `lot-relisted:${lot.id}` });
  }

  // ───────────────────────── demo ─────────────────────────

  /** Demo only: brings the nearest deadline of the deal (or of its pending offer) to "now" and runs the scheduler. */
  async demoSkip(adminId: string, dealId: string, ip: string): Promise<{ status: string; skipped: string | null }> {
    const skipped = await this.tx.run(async (db) => {
      const deal = await this.lock(db, dealId);
      const now = this.clock.now();
      let what: string | null = null;
      if (deal.status === 'AWAITING_SELLER') {
        await db.deal.update({ where: { id: deal.id }, data: { sellerDeadlineAt: now } });
        what = 'SELLER_DEADLINE';
      } else if (deal.status === 'SELLER_SILENT') {
        await db.deal.update({ where: { id: deal.id }, data: { sellerBanAt: now } });
        what = 'SELLER_BAN';
      } else if (deal.status === 'NOTARY_PENDING') {
        await db.deal.update({ where: { id: deal.id }, data: { notaryDeadlineAt: now } });
        what = 'NOTARY_DEADLINE';
      } else if (deal.status === 'BUYER_DEFAULTED') {
        const r = await db.backupOffer.updateMany({ where: { dealIdPrev: deal.id, status: 'SENT' }, data: { expiresAt: now } });
        if (r.count) what = 'BACKUP_OFFER';
      }
      if (what) await this.audit.record(db, { actorUserId: adminId, action: 'DEMO_DEAL_TIME_SKIPPED', targetType: 'deal', targetId: deal.id, ip, data: { what } });
      return what;
    });
    if (skipped) await this.tick();
    const after = await this.prisma.deal.findUniqueOrThrow({ where: { id: dealId } });
    return { status: after.status, skipped };
  }
}
