import { Global, Injectable, Module } from '@nestjs/common';
import type { Approval } from '@prisma/client';
import type { ApprovalAction } from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';

type Extra = Record<string, unknown>;

/**
 * What stands behind one kind of approval. `lock` takes the row locks of the target before the approval row
 * (one lock order everywhere); `approve` / `reject` run in the same transaction as the decision.
 */
export interface ApprovalExecutor {
  lock?(db: Db, approval: Approval): Promise<void>;
  approve(db: Db, approval: Approval, ctx: { adminId: string; ip: string }): Promise<Extra | void>;
  reject?(db: Db, approval: Approval, ctx: { adminId: string; ip: string; note: string | null }): Promise<Extra | void>;
  /** Full replacement of the decision (the deal's penalty flow keeps its own transaction and lock order). */
  decide?(adminId: string, approvalId: string, approve: boolean, note: string | null, ip: string): Promise<{ approval: Approval; extra?: Extra }>;
}

/**
 * Four eyes (docs/06 §4): one admin asks, another one decides. The rule «not the same person» is checked here
 * and by a CHECK constraint in the database.
 */
@Injectable()
export class ApprovalsService {
  private readonly executors = new Map<string, ApprovalExecutor>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
  ) {}

  register(action: ApprovalAction, executor: ApprovalExecutor): void {
    this.executors.set(action, executor);
  }

  /** Creates a pending request inside the caller's transaction. One pending request per object and action. */
  async request(
    db: Db,
    r: { actionType: ApprovalAction; refType: string; refId: string; payload: Extra; reason: string; requestedBy: string; ip?: string | null },
  ): Promise<Approval> {
    const pending = await db.approval.findFirst({ where: { actionType: r.actionType, refType: r.refType, refId: r.refId, status: 'PENDING' }, select: { id: true } });
    if (pending) throw new DomainError('APPROVAL_ALREADY_REQUESTED', 409, { approvalId: pending.id });
    const approval = await db.approval.create({
      data: { actionType: r.actionType, refType: r.refType, refId: r.refId, reason: r.reason, requestedBy: r.requestedBy, payloadJson: r.payload as object },
    });
    await this.audit.record(db, {
      actorUserId: r.requestedBy,
      action: 'APPROVAL_REQUESTED',
      targetType: 'approval',
      targetId: approval.id,
      reason: r.reason,
      ip: r.ip ?? null,
      data: { actionType: r.actionType, refType: r.refType, refId: r.refId },
    });
    return approval;
  }

  /** The request was overtaken by events (e.g. the user cancelled the payout). */
  async cancelPending(db: Db, actionType: ApprovalAction, refType: string, refId: string): Promise<void> {
    await db.approval.updateMany({ where: { actionType, refType, refId, status: 'PENDING' }, data: { status: 'CANCELLED' } });
  }

  async decide(adminId: string, approvalId: string, approve: boolean, note: string | null, ip: string): Promise<{ approval: Approval; extra: Extra }> {
    const found = await this.prisma.approval.findUnique({ where: { id: approvalId } });
    if (!found) throw new DomainError('APPROVAL_NOT_FOUND', 404);
    const executor = this.executors.get(found.actionType);
    if (!executor) throw new DomainError('APPROVAL_NOT_FOUND', 404, { actionType: found.actionType });
    if (executor.decide) {
      const r = await executor.decide(adminId, approvalId, approve, note, ip);
      return { approval: r.approval, extra: r.extra ?? {} };
    }
    return this.tx.run(async (db) => {
      await executor.lock?.(db, found);
      await db.$queryRaw`SELECT id FROM approvals WHERE id = ${approvalId}::uuid FOR UPDATE`;
      const approval = await db.approval.findUniqueOrThrow({ where: { id: approvalId } });
      if (approval.status !== 'PENDING') throw new DomainError('APPROVAL_NOT_PENDING', 409, { status: approval.status });
      if (approval.requestedBy === adminId) throw new DomainError('APPROVAL_SAME_ADMIN', 403);
      const decided = await db.approval.update({
        where: { id: approval.id },
        data: { status: approve ? 'APPROVED' : 'REJECTED', approvedBy: adminId, decidedAt: this.clock.now(), decisionNote: note },
      });
      const extra = approve ? await executor.approve(db, decided, { adminId, ip }) : await executor.reject?.(db, decided, { adminId, ip, note });
      await this.audit.record(db, {
        actorUserId: adminId,
        action: approve ? 'APPROVAL_APPROVED' : 'APPROVAL_REJECTED',
        targetType: 'approval',
        targetId: approval.id,
        reason: note,
        ip,
        data: { actionType: approval.actionType, refType: approval.refType, refId: approval.refId, requestedBy: approval.requestedBy },
      });
      return { approval: decided, extra: extra ?? {} };
    });
  }

  /** Queue for the admin panel: pending first, then the recently decided ones. */
  async list(status: 'PENDING' | 'DECIDED') {
    const rows = await this.prisma.approval.findMany({
      where: status === 'PENDING' ? { status: 'PENDING' } : { status: { not: 'PENDING' } },
      orderBy: status === 'PENDING' ? { createdAt: 'asc' } : { decidedAt: 'desc' },
      take: 200,
    });
    const ids = [...new Set(rows.flatMap((r) => [r.requestedBy, ...(r.approvedBy ? [r.approvedBy] : [])]))];
    const people = await this.prisma.personProfile.findMany({ where: { userId: { in: ids } }, select: { userId: true, fullName: true } });
    const name = new Map(people.map((p) => [p.userId, p.fullName]));
    return rows.map((r) => ({
      id: r.id,
      actionType: r.actionType,
      refType: r.refType,
      refId: r.refId,
      payload: r.payloadJson,
      reason: r.reason,
      status: r.status,
      requestedBy: r.requestedBy,
      requestedByName: name.get(r.requestedBy) ?? '',
      approvedByName: r.approvedBy ? (name.get(r.approvedBy) ?? '') : '',
      decisionNote: r.decisionNote,
      createdAt: r.createdAt,
      decidedAt: r.decidedAt,
    }));
  }
}

@Global()
@Module({ providers: [ApprovalsService], exports: [ApprovalsService] })
export class ApprovalsModule {}
