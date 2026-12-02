import { Injectable, OnModuleInit } from '@nestjs/common';
import type { Deal, Dispute } from '@prisma/client';
import { disputeMachine, type DisputeStatus } from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { NotificationService } from '../notifications/notification.service';
import { FilesService } from '../files/files.service';
import { DealService } from '../deals/deal.service';
import { titleOf } from '../wallet/participation.service';

/** Deal steps at which something can still be disputed: the seller has agreed and the money has not been settled. */
const DISPUTABLE = ['NOTARY_PENDING', 'COMPLETION_PENDING', 'BUYER_DEFAULT_REVIEW'];
/** The clock never restarts with less than this, so a resolution cannot be followed by an instant overdue. */
const MIN_LEFT_MS = 24 * 3_600_000;

interface Actor {
  userId: string;
  ip: string;
}

/**
 * Disputes on a deal (docs/06 §5). An open dispute stops the deal's clock and blocks completion and penalties;
 * money moves only by the usual deal decisions after the admin has resolved it.
 */
@Injectable()
export class DisputesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly notifications: NotificationService,
    private readonly files: FilesService,
    private readonly deals: DealService,
  ) {}

  onModuleInit(): void {
    // Files of a dispute are open to both parties of the deal (and to admins), to nobody else (AT24).
    this.files.addAccessRule(async (file, userId) => {
      if (file.kind !== 'DISPUTE' || !file.dealId) return false;
      const deal = await this.prisma.deal.findUnique({ where: { id: file.dealId } });
      return !!deal && !!(await this.deals.roleOf(this.prisma, deal, userId));
    });
  }

  private async lockDeal(db: Db, dealId: string): Promise<Deal> {
    await db.$queryRaw`SELECT id FROM deals WHERE id = ${dealId}::uuid FOR UPDATE`;
    const deal = await db.deal.findUnique({ where: { id: dealId } });
    if (!deal) throw new DomainError('DEAL_NOT_FOUND', 404);
    return deal;
  }

  private async attach(db: Db, fileIds: string[], ownerUserId: string, dealId: string, admin: boolean): Promise<void> {
    if (fileIds.length === 0) return;
    const r = await db.file.updateMany({
      where: { id: { in: fileIds }, kind: 'DISPUTE', status: 'READY', dealId: null, ...(admin ? {} : { ownerUserId }) },
      data: { dealId },
    });
    if (r.count !== new Set(fileIds).size) throw new DomainError('VALIDATION_FAILED', 400, { field: 'fileIds' });
  }

  private async lotTitle(db: Db, lotId: string): Promise<string> {
    return titleOf(await db.lotTranslation.findMany({ where: { lotId } }));
  }

  async open(actor: Actor, dealId: string, dto: { reason: string; fileIds: string[] }): Promise<Dispute> {
    return this.tx.run(async (db) => {
      const deal = await this.lockDeal(db, dealId);
      const role = await this.deals.roleOf(db, deal, actor.userId);
      if (!role) throw new DomainError('DEAL_NOT_FOUND', 404);
      if (!DISPUTABLE.includes(deal.status)) throw new DomainError('DISPUTE_NOT_ALLOWED', 409, { status: deal.status });
      const existing = await db.dispute.findFirst({ where: { dealId, status: { not: 'RESOLVED' } }, select: { id: true } });
      if (existing) throw new DomainError('DISPUTE_ALREADY_OPEN', 409, { disputeId: existing.id });
      const now = this.clock.now();
      const left = deal.status === 'NOTARY_PENDING' && deal.notaryDeadlineAt ? BigInt(Math.max(0, deal.notaryDeadlineAt.getTime() - now.getTime())) : null;
      const dispute = await db.dispute.create({ data: { dealId, openedBy: actor.userId, reason: dto.reason, pausedLeftMs: left, createdAt: now } });
      await this.attach(db, dto.fileIds, actor.userId, dealId, false);
      await db.disputeMessage.create({ data: { disputeId: dispute.id, authorId: actor.userId, authorRole: role, body: dto.reason, fileIds: dto.fileIds, createdAt: now } });
      // The clock of the deal stands still until the dispute is resolved.
      if (left !== null) await db.deal.update({ where: { id: dealId }, data: { notaryDeadlineAt: null } });
      await db.adminTask.createMany({ data: [{ type: 'DISPUTE', dealId, lotId: deal.lotId, dedupeKey: `DISPUTE:${dispute.id}` }], skipDuplicates: true });
      await this.audit.record(db, { actorUserId: actor.userId, action: 'DISPUTE_OPENED', targetType: 'deal', targetId: dealId, reason: dto.reason, ip: actor.ip, data: { disputeId: dispute.id, role, files: dto.fileIds.length } });
      const title = await this.lotTitle(db, deal.lotId);
      const other = role === 'SELLER' ? deal.buyerUserId : deal.sellerUserId;
      await this.notifications.notify(db, { userId: other, type: 'DISPUTE_OPENED', vars: { title }, lotId: deal.lotId, dealId, dedupeKey: `dispute-opened:${dispute.id}`, sms: true });
      const admins = await db.user.findMany({ where: { roles: { hasSome: ['ADMIN', 'OWNER'] }, status: 'ACTIVE' }, select: { id: true } });
      for (const a of admins) await this.notifications.notify(db, { userId: a.id, type: 'DISPUTE_TO_REVIEW', vars: { title }, lotId: deal.lotId, dealId, dedupeKey: `dispute-admin:${dispute.id}` });
      return dispute;
    });
  }

  private async lockDispute(db: Db, disputeId: string): Promise<{ dispute: Dispute; deal: Deal }> {
    const found = await db.dispute.findUnique({ where: { id: disputeId }, select: { dealId: true } });
    if (!found) throw new DomainError('DISPUTE_NOT_FOUND', 404);
    const deal = await this.lockDeal(db, found.dealId);
    await db.$queryRaw`SELECT id FROM disputes WHERE id = ${disputeId}::uuid FOR UPDATE`;
    return { dispute: await db.dispute.findUniqueOrThrow({ where: { id: disputeId } }), deal };
  }

  /** A message from a party of the deal or from an admin. The first admin message takes the dispute into review. */
  async message(actor: Actor, disputeId: string, dto: { body: string; fileIds: string[] }, asAdmin: boolean): Promise<void> {
    await this.tx.run(async (db) => {
      const { dispute, deal } = await this.lockDispute(db, disputeId);
      const role = asAdmin ? 'ADMIN' : await this.deals.roleOf(db, deal, actor.userId);
      if (!role) throw new DomainError('DISPUTE_NOT_FOUND', 404);
      if (dispute.status === 'RESOLVED') throw new DomainError('DISPUTE_CLOSED', 409);
      await this.attach(db, dto.fileIds, actor.userId, deal.id, asAdmin);
      const msg = await db.disputeMessage.create({ data: { disputeId, authorId: actor.userId, authorRole: role, body: dto.body, fileIds: dto.fileIds, createdAt: this.clock.now() } });
      if (asAdmin && dispute.status === 'OPEN') {
        disputeMachine.assertTransition('OPEN', 'IN_REVIEW');
        await db.dispute.update({ where: { id: disputeId }, data: { status: 'IN_REVIEW' } });
      }
      await this.audit.record(db, { actorUserId: actor.userId, action: 'DISPUTE_MESSAGE', targetType: 'deal', targetId: deal.id, ip: actor.ip, data: { disputeId, role, files: dto.fileIds.length } });
      const title = await this.lotTitle(db, deal.lotId);
      for (const userId of [deal.sellerUserId, deal.buyerUserId]) {
        if (userId === actor.userId) continue;
        await this.notifications.notify(db, { userId, type: 'DISPUTE_MESSAGE', vars: { title }, lotId: deal.lotId, dealId: deal.id, dedupeKey: `dispute-msg:${msg.id}` });
      }
    });
  }

  /** Admin's decision in words. The deal's clock starts again; money moves only by the usual deal actions afterwards. */
  async resolve(adminId: string, disputeId: string, resolution: string, ip: string): Promise<Dispute> {
    return this.tx.run(async (db) => {
      const { dispute, deal } = await this.lockDispute(db, disputeId);
      if (dispute.status === 'RESOLVED') return dispute;
      disputeMachine.assertTransition(dispute.status as DisputeStatus, 'RESOLVED');
      const now = this.clock.now();
      const updated = await db.dispute.update({ where: { id: disputeId }, data: { status: 'RESOLVED', resolution, resolvedBy: adminId, resolvedAt: now } });
      await db.disputeMessage.create({ data: { disputeId, authorId: adminId, authorRole: 'ADMIN', body: resolution, createdAt: now } });
      if (deal.status === 'NOTARY_PENDING' && deal.notaryDeadlineAt === null) {
        const left = Math.max(Number(dispute.pausedLeftMs ?? 0n), MIN_LEFT_MS);
        await db.deal.update({ where: { id: deal.id }, data: { notaryDeadlineAt: new Date(now.getTime() + left) } });
      }
      await db.adminTask.updateMany({ where: { dedupeKey: `DISPUTE:${disputeId}`, status: 'OPEN' }, data: { status: 'DONE', doneBy: adminId, doneAt: now } });
      await this.audit.record(db, { actorUserId: adminId, action: 'DISPUTE_RESOLVED', targetType: 'deal', targetId: deal.id, reason: resolution, ip, data: { disputeId } });
      const title = await this.lotTitle(db, deal.lotId);
      for (const userId of [deal.sellerUserId, deal.buyerUserId]) {
        await this.notifications.notify(db, { userId, type: 'DISPUTE_RESOLVED', vars: { title }, lotId: deal.lotId, dealId: deal.id, dedupeKey: `dispute-resolved:${disputeId}:${userId}`, sms: true });
      }
      return updated;
    });
  }

  // ───────── views ─────────

  private async view(d: Dispute) {
    const messages = await this.prisma.disputeMessage.findMany({ where: { disputeId: d.id }, orderBy: { createdAt: 'asc' } });
    const fileIds = messages.flatMap((m) => m.fileIds);
    const files = fileIds.length ? await this.prisma.file.findMany({ where: { id: { in: fileIds } }, select: { id: true, originalName: true, mime: true, size: true } }) : [];
    const people = await this.prisma.personProfile.findMany({ where: { userId: { in: [...new Set(messages.map((m) => m.authorId))] } }, select: { userId: true, fullName: true } });
    return {
      id: d.id,
      dealId: d.dealId,
      status: d.status,
      reason: d.reason,
      resolution: d.resolution,
      openedBy: d.openedBy,
      createdAt: d.createdAt,
      resolvedAt: d.resolvedAt,
      messages: messages.map((m) => ({
        id: m.id,
        authorId: m.authorId,
        authorRole: m.authorRole,
        // Parties see the admin as «Администратор», never by name.
        authorName: m.authorRole === 'ADMIN' ? '' : (people.find((p) => p.userId === m.authorId)?.fullName ?? ''),
        body: m.body,
        files: m.fileIds.map((id) => files.find((f) => f.id === id)).filter((f): f is NonNullable<typeof f> => !!f),
        createdAt: m.createdAt,
      })),
    };
  }

  /** The disputes of one deal for its parties (newest first). Strangers get 404. */
  async forDeal(userId: string, dealId: string) {
    const deal = await this.prisma.deal.findUnique({ where: { id: dealId } });
    if (!deal || !(await this.deals.roleOf(this.prisma, deal, userId))) throw new DomainError('DEAL_NOT_FOUND', 404);
    const rows = await this.prisma.dispute.findMany({ where: { dealId }, orderBy: { createdAt: 'desc' } });
    return { canOpen: DISPUTABLE.includes(deal.status) && !rows.some((r) => r.status !== 'RESOLVED'), disputes: await Promise.all(rows.map((r) => this.view(r))) };
  }

  async adminList() {
    const rows = await this.prisma.dispute.findMany({ orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], take: 200 });
    const deals = await this.prisma.deal.findMany({ where: { id: { in: rows.map((r) => r.dealId) } } });
    const lots = await this.prisma.lot.findMany({ where: { id: { in: deals.map((d) => d.lotId) } }, include: { translations: true } });
    const people = await this.prisma.personProfile.findMany({ where: { userId: { in: rows.map((r) => r.openedBy) } }, select: { userId: true, fullName: true } });
    return rows.map((r) => {
      const deal = deals.find((d) => d.id === r.dealId);
      return {
        id: r.id,
        dealId: r.dealId,
        dealStatus: deal?.status ?? '',
        lotTitle: titleOf(lots.find((l) => l.id === deal?.lotId)?.translations ?? []),
        status: r.status,
        reason: r.reason,
        openedByName: people.find((p) => p.userId === r.openedBy)?.fullName ?? '',
        openedByRole: deal ? (deal.buyerUserId === r.openedBy ? 'BUYER' : 'SELLER') : '',
        createdAt: r.createdAt,
        resolvedAt: r.resolvedAt,
      };
    });
  }

  async adminOne(disputeId: string) {
    const d = await this.prisma.dispute.findUnique({ where: { id: disputeId } });
    if (!d) throw new DomainError('DISPUTE_NOT_FOUND', 404);
    const v = await this.view(d);
    const names = await this.prisma.personProfile.findMany({ where: { userId: { in: v.messages.map((m) => m.authorId) } }, select: { userId: true, fullName: true } });
    const deal = await this.prisma.deal.findUnique({ where: { id: d.dealId } });
    return {
      ...v,
      dealStatus: deal?.status ?? '',
      lotTitle: deal ? await this.lotTitle(this.prisma, deal.lotId) : '',
      messages: v.messages.map((m) => ({ ...m, authorName: names.find((n) => n.userId === m.authorId)?.fullName ?? '' })),
    };
  }
}
