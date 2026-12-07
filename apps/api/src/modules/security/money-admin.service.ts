import { Injectable, OnModuleInit } from '@nestjs/common';
import type { Approval } from '@prisma/client';
import { AUCTION_UPCOMING, adjustmentPostings, formatTiyn } from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { DomainError } from '../../common/errors/domain-error';
import { NotificationService } from '../notifications/notification.service';
import { LedgerService } from '../ledger/ledger.service';
import { ParticipationService } from '../wallet/participation.service';
import { ApprovalsService } from './approvals.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import { enqueueAdmissionsChanged } from '../auctions/auction.snapshot';

/** Before the live session: applications open, the descent, or the quorum collected and the session ahead. */
const BEFORE_SESSION: readonly string[] = AUCTION_UPCOMING;

/**
 * Manual money actions of the admins (docs/06 §4): a correction of a balance and a forced return of a deposit.
 * Both only ask; the money moves when a different admin approves, and the entry keeps both names.
 */
@Injectable()
export class MoneyAdminService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
    private readonly ledger: LedgerService,
    private readonly participations: ParticipationService,
    private readonly approvals: ApprovalsService,
    private readonly outbox: OutboxService,
  ) {}

  onModuleInit(): void {
    this.approvals.register('MANUAL_ADJUSTMENT', {
      lock: async (db, a) => {
        await db.$queryRaw`SELECT id FROM users WHERE id = ${a.refId}::uuid FOR UPDATE`;
      },
      approve: (db, a, ctx) => this.applyAdjustment(db, a, ctx.adminId, ctx.ip),
    });
    this.approvals.register('REFUND_OVERRIDE', {
      lock: async (db, a) => {
        const auctionId = (a.payloadJson as { auctionId: string }).auctionId;
        await db.$queryRaw`SELECT id FROM auctions WHERE id = ${auctionId}::uuid FOR UPDATE`;
      },
      approve: (db, a, ctx) => this.applyRefund(db, a, ctx.adminId, ctx.ip),
    });
  }

  // ───────── balance correction ─────────

  private async assertCovered(db: Db, userId: string, amountTiyn: bigint): Promise<void> {
    if (amountTiyn < 0n) {
      const { availableTiyn } = await this.ledger.userBalances(userId, db);
      if (availableTiyn < -amountTiyn) throw new DomainError('ADJUSTMENT_INSUFFICIENT_FUNDS', 409, { side: 'USER', availableTiyn: availableTiyn.toString() });
    } else {
      const { platformRevenueTiyn: revenueTiyn } = await this.ledger.platformBalances(db);
      if (revenueTiyn < amountTiyn) throw new DomainError('ADJUSTMENT_INSUFFICIENT_FUNDS', 409, { side: 'PLATFORM', availableTiyn: revenueTiyn.toString() });
    }
  }

  async requestAdjustment(adminId: string, dto: { userId: string; amountTiyn: string; reason: string }, ip: string): Promise<Approval> {
    const amount = BigInt(dto.amountTiyn);
    return this.tx.run(async (db) => {
      const user = await db.user.findUnique({ where: { id: dto.userId }, select: { id: true } });
      if (!user) throw new DomainError('NOT_FOUND', 404);
      // Nobody corrects their own balance, even through a colleague.
      if (dto.userId === adminId) throw new DomainError('VALIDATION_FAILED', 400, { field: 'userId', reason: 'SELF' });
      await this.assertCovered(db, dto.userId, amount);
      return this.approvals.request(db, { actionType: 'MANUAL_ADJUSTMENT', refType: 'user', refId: dto.userId, payload: { amountTiyn: amount.toString() }, reason: dto.reason, requestedBy: adminId, ip });
    });
  }

  private async applyAdjustment(db: Db, approval: Approval, adminId: string, ip: string) {
    const userId = approval.refId as string;
    if (userId === adminId) throw new DomainError('APPROVAL_SAME_ADMIN', 403);
    const amount = BigInt((approval.payloadJson as { amountTiyn: string }).amountTiyn);
    await this.assertCovered(db, userId, amount);
    const posted = await this.ledger.post(db, {
      type: 'ADJUSTMENT',
      refType: 'approval',
      refId: approval.id,
      idempotencyKey: `adjustment:${approval.id}`,
      createdBy: approval.requestedBy,
      approvedBy: adminId,
      memo: approval.reason,
      postings: adjustmentPostings(userId, amount),
    });
    await this.audit.record(db, {
      actorUserId: adminId,
      action: 'LEDGER_ADJUSTED',
      targetType: 'user',
      targetId: userId,
      reason: approval.reason,
      ip,
      data: { amountTiyn: amount.toString(), approvalId: approval.id, requestedBy: approval.requestedBy, entryId: posted.entryId },
    });
    await this.notifications.notify(db, {
      userId,
      type: amount > 0n ? 'BALANCE_CREDITED' : 'BALANCE_DEBITED',
      vars: { amount: formatTiyn(amount < 0n ? -amount : amount), reason: approval.reason },
      dedupeKey: `adjustment:${approval.id}`,
    });
    return { entryId: posted.entryId };
  }

  // ───────── forced return of a deposit ─────────

  /**
   * Only a deposit that no step of a deal depends on can be returned by hand: a participant before the live session
   * (applications open, the descent, or the quorum collected) who is not the leader by a price fixed on the descent,
   * or the held second place while no offer is in front of them. The winner's deposit follows the deal and its own
   * rules. The auction row is locked first (lock order: auction → participation → accounts).
   */
  private async assertRefundable(db: Db, participationId: string) {
    const head = await db.participation.findUnique({ where: { id: participationId }, select: { auctionId: true } });
    if (!head) throw new DomainError('NOT_FOUND', 404);
    await db.$queryRaw`SELECT id FROM auctions WHERE id = ${head.auctionId}::uuid FOR UPDATE`;
    const p = await db.participation.findUniqueOrThrow({ where: { id: participationId }, include: { auction: true } });
    const waiting = p.status === 'ADMITTED' && BEFORE_SESSION.includes(p.auction.status) && p.auction.leaderParticipationId !== p.id;
    const offer = await db.backupOffer.findFirst({ where: { participationId, status: 'SENT' }, select: { id: true } });
    const held = p.status === 'HELD_RUNNER_UP' && !offer;
    if (!waiting && !held) throw new DomainError('REFUND_OVERRIDE_NOT_ALLOWED', 409, { status: p.status, auctionStatus: p.auction.status });
    return p;
  }

  async requestRefund(adminId: string, dto: { participationId: string; reason: string }, ip: string): Promise<Approval> {
    return this.tx.run(async (db) => {
      const p = await this.assertRefundable(db, dto.participationId);
      return this.approvals.request(db, {
        actionType: 'REFUND_OVERRIDE',
        refType: 'participation',
        refId: p.id,
        payload: { auctionId: p.auctionId, userId: p.userId, depositTiyn: p.depositTiyn.toString() },
        reason: dto.reason,
        requestedBy: adminId,
        ip,
      });
    });
  }

  private async applyRefund(db: Db, approval: Approval, adminId: string, ip: string) {
    const p = await this.assertRefundable(db, approval.refId as string);
    await this.participations.refundParticipation(db, p.id, 'ADMIN_OVERRIDE', { actorUserId: adminId, ip });
    await enqueueAdmissionsChanged(this.outbox, db, p.auctionId, `refund-forced:${p.id}`);
    await this.audit.record(db, {
      actorUserId: adminId,
      action: 'REFUND_FORCED',
      targetType: 'participation',
      targetId: p.id,
      reason: approval.reason,
      ip,
      data: { approvalId: approval.id, requestedBy: approval.requestedBy, userId: p.userId, depositTiyn: p.depositTiyn.toString() },
    });
    return { participationId: p.id };
  }

  /** Deposits an admin may ask to return by hand, for the picker in the admin panel. */
  async refundable() {
    const rows = await this.prisma.participation.findMany({
      where: { OR: [{ status: 'HELD_RUNNER_UP' }, { status: 'ADMITTED', auction: { status: { in: [...BEFORE_SESSION] } } }] },
      include: { user: { include: { person: { select: { fullName: true } } } }, auction: { include: { lot: { include: { translations: true } } } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const offers = await this.prisma.backupOffer.findMany({ where: { participationId: { in: rows.map((r) => r.id) }, status: 'SENT' }, select: { participationId: true } });
    return rows
      .filter((r) => !offers.some((o) => o.participationId === r.id))
      .map((r) => ({
        participationId: r.id,
        userId: r.userId,
        fullName: r.user.person?.fullName ?? '',
        status: r.status,
        depositTiyn: r.depositTiyn,
        lotId: r.auction.lotId,
        lotTitle: r.auction.lot.translations.find((t) => t.lang === 'ru')?.title ?? r.auction.lot.translations[0]?.title ?? '',
      }));
  }
}
