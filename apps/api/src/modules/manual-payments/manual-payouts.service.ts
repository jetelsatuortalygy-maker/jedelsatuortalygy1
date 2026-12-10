import { Injectable } from '@nestjs/common';
import { formatTiyn, manualPayoutMachine, type ManualPayoutStatus } from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { CryptoService, maskIin } from '../../common/crypto/crypto.service';
import { DomainError } from '../../common/errors/domain-error';
import { NotificationService } from '../notifications/notification.service';
import { PayoutsService } from '../security/payouts.service';
import { MANUAL_TASKS } from './manual-transfers.service';

interface Actor {
  userId: string;
  ip: string;
}

/**
 * Payouts sent by hand (docs/09 §2.5). After two admins approved a withdrawal the manual provider puts it here
 * («К отправке»); an administrator sends the money from the bank and marks «Отправлено» (bank operation + its
 * confirmation file) or «Не удалось» (the money is available to the owner again). Money moves only through
 * `PayoutsService.markSentIn / markFailedIn`.
 */
@Injectable()
export class ManualPayoutsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly crypto: CryptoService,
    private readonly notifications: NotificationService,
    private readonly payouts: PayoutsService,
  ) {}

  async list(status: ManualPayoutStatus | 'ALL') {
    const rows = await this.prisma.manualPayout.findMany({
      where: status === 'ALL' ? {} : { status },
      orderBy: status === 'TODO' ? [{ dueAt: 'asc' }] : [{ createdAt: 'desc' }],
      take: 300,
    });
    const people = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.userId, ...(r.doneBy ? [r.doneBy] : [])]))] } }, include: { person: true } });
    const now = this.clock.now();
    return {
      serverTime: now,
      items: rows.map((m) => {
        const u = people.find((x) => x.id === m.userId);
        const iin = u?.person?.iinEnc ? this.crypto.decrypt(u.person.iinEnc) : null;
        return {
          id: m.id,
          payoutId: m.payoutId,
          userId: m.userId,
          fullName: u?.person?.fullName ?? '',
          maskedIin: iin ? maskIin(iin) : null,
          amountTiyn: m.amountTiyn,
          requisitesType: m.requisitesType,
          requisitesMasked: m.requisitesMasked,
          holderName: m.holderName,
          status: m.status,
          dueAt: m.dueAt,
          overdue: m.status === 'TODO' && m.dueAt < now,
          bankRef: m.bankRef,
          proofFileId: m.proofFileId,
          doneByName: m.doneBy ? (people.find((x) => x.id === m.doneBy)?.person?.fullName ?? '') : '',
          doneAt: m.doneAt,
          failReason: m.failReason,
          createdAt: m.createdAt,
        };
      }),
    };
  }

  /** The full account number, for the transfer itself. Every reveal is audited (docs/06: PII only by a reason). */
  async reveal(admin: Actor, id: string) {
    const m = await this.prisma.manualPayout.findUnique({ where: { id } });
    if (!m) throw new DomainError('NOT_FOUND', 404);
    await this.tx.run((db) => this.audit.record(db, { actorUserId: admin.userId, action: 'PII_VIEWED', targetType: 'manual_payout', targetId: m.id, ip: admin.ip, data: { field: 'requisites' } }));
    return { id: m.id, type: m.requisitesType, value: this.crypto.decrypt(m.requisitesEnc), holderName: m.holderName };
  }

  private async lock(db: Db, id: string) {
    const rows = await db.$queryRaw<Array<{ payout_id: string }>>`SELECT payout_id FROM manual_payouts WHERE id = ${id}::uuid`;
    if (!rows[0]) throw new DomainError('NOT_FOUND', 404);
    // Lock order: payout → manual operation (as the approval and the provider callback lock the payout first).
    await db.$queryRaw`SELECT id FROM payouts WHERE id = ${rows[0].payout_id}::uuid FOR UPDATE`;
    await db.$queryRaw`SELECT id FROM manual_payouts WHERE id = ${id}::uuid FOR UPDATE`;
    return db.manualPayout.findUniqueOrThrow({ where: { id } });
  }

  /** «Отправлено»: the bank operation number and the bank's confirmation (file of kind BANK_PROOF, uploaded by an admin). */
  async sent(admin: Actor, id: string, dto: { bankRef: string; proofFileId: string }) {
    return this.tx.run(async (db) => {
      const m = await this.lock(db, id);
      if (m.status === 'SENT' && m.bankRef === dto.bankRef) return { id: m.id, status: m.status };
      if (!manualPayoutMachine.can(m.status as ManualPayoutStatus, 'SENT')) throw new DomainError('MANUAL_PAYOUT_WRONG_STATE', 409, { status: m.status });
      const file = await db.file.findUnique({ where: { id: dto.proofFileId } });
      if (!file || file.kind !== 'BANK_PROOF' || file.status !== 'READY') throw new DomainError('RECEIPT_FILE_INVALID', 400);
      const now = this.clock.now();
      await db.manualPayout.update({ where: { id: m.id }, data: { status: 'SENT', bankRef: dto.bankRef, proofFileId: file.id, doneBy: admin.userId, doneAt: now } });
      await this.payouts.markSentIn(db, m.payoutId, `manual:${dto.bankRef}`, { bankRef: dto.bankRef, adminId: admin.userId });
      await this.closeTask(db, m.id, admin.userId);
      await this.audit.record(db, { actorUserId: admin.userId, action: 'MANUAL_PAYOUT_SENT', targetType: 'manual_payout', targetId: m.id, ip: admin.ip, data: { payoutId: m.payoutId, bankRef: dto.bankRef, proofFileId: file.id } });
      return { id: m.id, status: 'SENT' as const };
    });
  }

  /** «Не удалось»: the bank refused (wrong account, closed card…). The money returns to the owner's available balance. */
  async failed(admin: Actor, id: string, dto: { reason: string }) {
    return this.tx.run(async (db) => {
      const m = await this.lock(db, id);
      if (m.status === 'FAILED') return { id: m.id, status: m.status };
      if (!manualPayoutMachine.can(m.status as ManualPayoutStatus, 'FAILED')) throw new DomainError('MANUAL_PAYOUT_WRONG_STATE', 409, { status: m.status });
      await db.manualPayout.update({ where: { id: m.id }, data: { status: 'FAILED', failReason: dto.reason, doneBy: admin.userId, doneAt: this.clock.now() } });
      await this.payouts.markFailedIn(db, m.payoutId, dto.reason, undefined, { adminId: admin.userId });
      await this.closeTask(db, m.id, admin.userId);
      await this.audit.record(db, { actorUserId: admin.userId, action: 'MANUAL_PAYOUT_FAILED', targetType: 'manual_payout', targetId: m.id, reason: dto.reason, ip: admin.ip, data: { payoutId: m.payoutId } });
      return { id: m.id, status: 'FAILED' as const };
    });
  }

  private async closeTask(db: Db, id: string, adminId: string): Promise<void> {
    await db.adminTask.updateMany({ where: { dedupeKey: `${MANUAL_TASKS.payoutOverdue}:${id}`, status: 'OPEN' }, data: { status: 'DONE', doneBy: adminId, doneAt: this.clock.now() } });
  }

  /** Worker: a payout not sent within `payoutHours` gets a task and an alert to the admins, once. */
  async sweepOverdue(limit = 100): Promise<number> {
    const now = this.clock.now();
    const rows = await this.prisma.manualPayout.findMany({ where: { status: 'TODO', dueAt: { lt: now }, overdueNotifiedAt: null }, take: limit });
    for (const m of rows) {
      await this.tx.run(async (db) => {
        const n = await db.manualPayout.updateMany({ where: { id: m.id, status: 'TODO', overdueNotifiedAt: null }, data: { overdueNotifiedAt: now } });
        if (n.count === 0) return;
        await db.adminTask.createMany({ data: [{ type: MANUAL_TASKS.payoutOverdue, dedupeKey: `${MANUAL_TASKS.payoutOverdue}:${m.id}` }], skipDuplicates: true });
        const admins = await db.user.findMany({ where: { roles: { hasSome: ['ADMIN', 'OWNER'] }, status: 'ACTIVE' }, select: { id: true } });
        for (const a of admins) {
          await this.notifications.notify(db, { userId: a.id, type: 'MANUAL_PAYOUT_OVERDUE', vars: { amount: formatTiyn(m.amountTiyn) }, dedupeKey: `manual-payout-overdue:${m.id}` });
        }
        await this.audit.record(db, { action: 'MANUAL_PAYOUT_OVERDUE', targetType: 'manual_payout', targetId: m.id, data: { dueAt: m.dueAt.toISOString() } });
      });
    }
    return rows.length;
  }
}
