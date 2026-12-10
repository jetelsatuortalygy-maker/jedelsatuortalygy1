import { Injectable, OnModuleInit } from '@nestjs/common';
import type { Approval, Prisma } from '@prisma/client';
import { formatTiyn, paymentRequisitesSchema, requisitesFilled, tengeToTiyn, type PaymentRequisites } from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { NotificationService } from '../notifications/notification.service';
import { ConfirmationService } from '../deals/confirmation.service';
import { ApprovalsService } from '../security/approvals.service';
import { LedgerService } from '../ledger/ledger.service';
import { paymentRequisitesOf } from '../../providers/payments/payment.manual';

interface Actor {
  userId: string;
  ip: string;
}

/** Approvals point at a uuid: the one «object» of the recipient requisites (operator_settings key `paymentRequisites`). */
export const PAYMENT_REQUISITES_REF = '00000000-0000-4000-8000-000000000015';

/** The IBAN shown in lists and notifications: `KZ86 **** **** 0100`. */
function maskIban(iban: string): string {
  return `${iban.slice(0, 4)} **** **** ${iban.slice(-4)}`;
}

/**
 * The recipient's requisites (docs/09 §2.7) and the bank statement check (§2.8). A change is asked by the owner with an
 * SMS code and applied only when a second administrator approves it (`approvals`, PAYMENT_REQUISITES_CHANGE); until
 * then the old requisites stay in force. Every administrator is told about the request: swapping the requisites is the
 * main way to steal the money.
 */
@Injectable()
export class PaymentRequisitesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly notifications: NotificationService,
    private readonly confirmations: ConfirmationService,
    private readonly approvals: ApprovalsService,
    private readonly ledger: LedgerService,
  ) {}

  onModuleInit(): void {
    this.approvals.register('PAYMENT_REQUISITES_CHANGE', {
      lock: async (db) => {
        await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('operator:paymentRequisites'))`;
      },
      approve: (db, a, ctx) => this.apply(db, a, ctx.adminId, ctx.ip),
      reject: async (db, a, ctx) => {
        await this.notifyAdmins(db, 'PAYMENT_REQUISITES_REJECTED', { iban: this.ibanOf(a) }, `requisites-rejected:${a.id}`);
        await this.audit.record(db, { actorUserId: ctx.adminId, action: 'PAYMENT_REQUISITES_CHANGE_REJECTED', targetType: 'operator_settings', targetId: 'paymentRequisites', ip: ctx.ip, data: { approvalId: a.id } });
      },
    });
  }

  private ibanOf(a: Approval): string {
    const p = a.payloadJson as { requisites?: { iban?: string } } | null;
    return p?.requisites?.iban ? maskIban(p.requisites.iban) : '';
  }

  /** Current requisites (or «not filled») and the pending request, for the admin block «Реквизиты для приёма оплаты». */
  async view() {
    const current = await paymentRequisitesOf(this.prisma);
    const pending = await this.prisma.approval.findFirst({ where: { actionType: 'PAYMENT_REQUISITES_CHANGE', status: 'PENDING' }, orderBy: { createdAt: 'desc' } });
    const names = pending ? await this.prisma.personProfile.findMany({ where: { userId: pending.requestedBy }, select: { fullName: true } }) : [];
    return {
      filled: requisitesFilled(current),
      current: current ?? null,
      pending: pending
        ? {
            approvalId: pending.id,
            requisites: (pending.payloadJson as { requisites: PaymentRequisites }).requisites,
            reason: pending.reason,
            requestedBy: pending.requestedBy,
            requestedByName: names[0]?.fullName ?? '',
            createdAt: pending.createdAt,
          }
        : null,
    };
  }

  /** SMS code to the owner's phone for the change request. */
  requestCode(ownerId: string) {
    return this.confirmations.request(ownerId, 'CHANGE_PAYMENT_REQUISITES', 'operator', { textKey: 'sms.OTP_CHANGE_PAYMENT_REQUISITES' });
  }

  /** The owner asks for new requisites; they take effect only after a second administrator approves them. */
  async requestChange(owner: Actor, dto: { requisites: PaymentRequisites; code: string; reason: string }) {
    const requisites = paymentRequisitesSchema.parse(dto.requisites);
    await this.confirmations.consume(owner.userId, 'CHANGE_PAYMENT_REQUISITES', 'operator', dto.code);
    return this.tx.run(async (db) => {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('operator:paymentRequisites'))`;
      const approval = await this.approvals.request(db, {
        actionType: 'PAYMENT_REQUISITES_CHANGE',
        refType: 'operator_settings',
        refId: PAYMENT_REQUISITES_REF,
        payload: { requisites } as Record<string, unknown>,
        reason: dto.reason,
        requestedBy: owner.userId,
        ip: owner.ip,
      });
      await this.notifyAdmins(db, 'PAYMENT_REQUISITES_CHANGE_REQUESTED', { iban: maskIban(requisites.iban), recipient: requisites.recipient }, `requisites-requested:${approval.id}`);
      return { approvalId: approval.id, status: approval.status };
    });
  }

  /** The second administrator approved: the new requisites replace the old ones (audited with both IBAN masks). */
  private async apply(db: Db, a: Approval, adminId: string, ip: string) {
    const { requisites } = a.payloadJson as { requisites: PaymentRequisites };
    const parsed = paymentRequisitesSchema.parse(requisites);
    const before = await paymentRequisitesOf(db);
    await db.operatorSetting.upsert({
      where: { key: 'paymentRequisites' },
      create: { key: 'paymentRequisites', valueJson: parsed as unknown as Prisma.InputJsonValue, updatedBy: adminId },
      update: { valueJson: parsed as unknown as Prisma.InputJsonValue, updatedBy: adminId },
    });
    const oldIban = requisitesFilled(before) ? maskIban(before.iban) : null;
    await this.audit.record(db, {
      actorUserId: adminId,
      action: 'PAYMENT_REQUISITES_CHANGED',
      targetType: 'operator_settings',
      targetId: 'paymentRequisites',
      ip,
      data: { approvalId: a.id, requestedBy: a.requestedBy, oldIban, newIban: maskIban(parsed.iban), recipient: parsed.recipient },
    });
    await this.notifyAdmins(db, 'PAYMENT_REQUISITES_CHANGED', { iban: maskIban(parsed.iban), recipient: parsed.recipient }, `requisites-changed:${a.id}`);
    return { applied: true };
  }

  private async notifyAdmins(db: Db, type: string, vars: Record<string, string | number>, dedupeKey: string): Promise<void> {
    const admins = await db.user.findMany({ where: { roles: { hasSome: ['ADMIN', 'OWNER'] }, status: 'ACTIVE' }, select: { id: true } });
    for (const u of admins) await this.notifications.notify(db, { userId: u.id, type, vars, dedupeKey, sms: true });
  }

  // ───────────────────────── bank statement check (docs/09 §2.8) ─────────────────────────

  /**
   * «Остаток по выписке на дату»: what the bank says against the ledger (−PSP_CLEARING = the money on the recipient's
   * account by the books). A difference raises the existing LEDGER_MISMATCH alert to the owners.
   */
  async bankBalance(admin: Actor, dto: { date: string; balanceTenge: number }) {
    const statement = tengeToTiyn(BigInt(dto.balanceTenge));
    // The books at the end of that Almaty day (UTC+5): everything posted before the next day began.
    const cutoff = new Date(new Date(`${dto.date}T00:00:00+05:00`).getTime() + 86_400_000);
    const ledgerTiyn = await this.ledger.clearingAt(cutoff);
    const diff = statement - ledgerTiyn;
    return this.tx.run(async (db) => {
      const row = await db.bankBalanceCheck.create({
        data: { date: new Date(`${dto.date}T00:00:00Z`), statementTiyn: statement, ledgerTiyn, differenceTiyn: diff, createdBy: admin.userId },
      });
      await this.audit.record(db, {
        actorUserId: admin.userId,
        action: diff === 0n ? 'BANK_BALANCE_MATCHED' : 'BANK_BALANCE_MISMATCH',
        targetType: 'bank_balance_check',
        targetId: row.id,
        ip: admin.ip,
        data: { date: dto.date, statementTiyn: statement.toString(), ledgerTiyn: ledgerTiyn.toString(), differenceTiyn: diff.toString() },
      });
      if (diff !== 0n) {
        const owners = await db.user.findMany({ where: { roles: { has: 'OWNER' }, status: 'ACTIVE' }, select: { id: true } });
        for (const o of owners) {
          await this.notifications.notify(db, { userId: o.id, type: 'LEDGER_MISMATCH', vars: { amount: formatTiyn(diff < 0n ? -diff : diff) }, dedupeKey: `bank-mismatch:${row.id}` });
        }
      }
      return { id: row.id, date: dto.date, statementTiyn: statement, ledgerTiyn, differenceTiyn: diff, ok: diff === 0n, at: this.clock.now() };
    });
  }

  /** The last check, for «Финансы». */
  lastCheck() {
    return this.prisma.bankBalanceCheck.findFirst({ orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] });
  }
}
