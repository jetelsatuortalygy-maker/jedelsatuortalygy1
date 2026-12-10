import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Approval, Payout } from '@prisma/client';
import {
  formatTiyn,
  maskRequisite,
  normalizeRequisite,
  payoutBlockUntil,
  payoutBlocked,
  payoutHoldPostings,
  payoutMachine,
  payoutReleasePostings,
  payoutSentPostings,
  type PayoutStatus,
  type RequisiteType,
  kycDenial,
  type KycStatus,
} from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { CryptoService, maskIin } from '../../common/crypto/crypto.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import { OutboxRegistry } from '../../common/outbox/outbox.registry';
import { OUTBOX_MAX_ATTEMPTS } from '../../common/outbox/outbox.worker';
import { SettingsService } from '../../common/settings/settings.service';
import { DomainError } from '../../common/errors/domain-error';
import { NotificationService } from '../notifications/notification.service';
import { LedgerService } from '../ledger/ledger.service';
import { SanctionsService } from '../sanctions/sanctions.service';
import { ConfirmationService } from '../deals/confirmation.service';
import { PAYMENT_PROVIDER, PAYMENT_PROVIDERS, type PaymentProvider, type PaymentProviders } from '../../providers/payments/payment.port';
import { ApprovalsService } from './approvals.service';

interface Actor {
  userId: string;
  ip: string;
}

/**
 * Payout requisites and withdrawals (docs/06 §1–§4). A withdrawal is confirmed by an SMS code, freezes the
 * amount, waits for two different admins and only then goes to the bank (through the outbox, after commit).
 */
@Injectable()
export class PayoutsService implements OnModuleInit {
  private readonly logger = new Logger('Payouts');

  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly crypto: CryptoService,
    private readonly outbox: OutboxService,
    private readonly registry: OutboxRegistry,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationService,
    private readonly ledger: LedgerService,
    private readonly sanctions: SanctionsService,
    private readonly confirmations: ConfirmationService,
    private readonly approvals: ApprovalsService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(PAYMENT_PROVIDERS) private readonly providers: PaymentProviders,
  ) {}

  onModuleInit(): void {
    this.registry.register('payout.execute', (p, meta) => this.execute((p as { payoutId: string }).payoutId, meta.attempts));
    this.approvals.register('PAYOUT', {
      lock: async (db, a) => {
        await db.$queryRaw`SELECT id FROM payouts WHERE id = ${a.refId}::uuid FOR UPDATE`;
      },
      approve: (db, a, ctx) => this.onApproved(db, a, ctx.adminId, ctx.ip),
      reject: (db, a, ctx) => this.onRejected(db, a, ctx.adminId, ctx.note, ctx.ip),
    });
  }

  private async lock(db: Db, payoutId: string): Promise<Payout> {
    await db.$queryRaw`SELECT id FROM payouts WHERE id = ${payoutId}::uuid FOR UPDATE`;
    const p = await db.payout.findUnique({ where: { id: payoutId } });
    if (!p) throw new DomainError('PAYOUT_NOT_FOUND', 404);
    return p;
  }

  // ───────── requisites ─────────

  async requisites(userId: string) {
    const [user, r] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { person: { select: { fullName: true } } } }),
      this.prisma.payoutRequisite.findFirst({ where: { userId, status: 'ACTIVE' } }),
    ]);
    const now = this.clock.now();
    return {
      requisites: r ? { id: r.id, type: r.type, masked: r.masked, holderName: r.holderName, verified: !!r.verifiedAt, createdAt: r.createdAt } : null,
      holderName: user.person?.fullName ?? '',
      blockedUntil: payoutBlocked(user.payoutBlockedUntil, now) ? user.payoutBlockedUntil : null,
      blockedReason: payoutBlocked(user.payoutBlockedUntil, now) ? user.payoutBlockedReason : null,
    };
  }

  requisitesCode(userId: string) {
    return this.confirmations.request(userId, 'CHANGE_REQUISITES', userId, { textKey: 'sms.OTP_CHANGE_REQUISITES' });
  }

  /**
   * Adds or replaces the requisites. The holder is always the verified owner of the account (same ИИН), and
   * any change closes withdrawals for 24 hours, so a hijacked session cannot redirect the money at once.
   */
  async setRequisites(actor: Actor, dto: { type: RequisiteType; value: string; code: string }) {
    const value = normalizeRequisite(dto.type, dto.value);
    if (!value) throw new DomainError('REQUISITES_INVALID', 400, { type: dto.type });
    await this.confirmations.consume(actor.userId, 'CHANGE_REQUISITES', actor.userId, dto.code);
    const cfg = await this.settings.get('security');
    return this.tx.run(async (db) => {
      await db.$queryRaw`SELECT id FROM users WHERE id = ${actor.userId}::uuid FOR UPDATE`;
      const user = await db.user.findUniqueOrThrow({ where: { id: actor.userId }, include: { person: { select: { fullName: true } } } });
      const now = this.clock.now();
      const replaced = await db.payoutRequisite.updateMany({ where: { userId: actor.userId, status: 'ACTIVE' }, data: { status: 'REPLACED' } });
      const masked = maskRequisite(dto.type, value);
      const row = await db.payoutRequisite.create({
        data: { userId: actor.userId, type: dto.type, masked, valueEnc: this.crypto.encrypt(value), holderName: user.person?.fullName ?? '', verifiedAt: now },
      });
      const until = payoutBlockUntil(user.payoutBlockedUntil, now, cfg.withdrawCooldownHours);
      await db.user.update({ where: { id: actor.userId }, data: { payoutBlockedUntil: until, payoutBlockedReason: 'REQUISITES_CHANGED' } });
      await this.audit.record(db, {
        actorUserId: actor.userId,
        action: replaced.count ? 'REQUISITES_CHANGED' : 'REQUISITES_ADDED',
        targetType: 'user',
        targetId: actor.userId,
        ip: actor.ip,
        data: { requisitesId: row.id, type: dto.type, masked, payoutBlockedUntil: until?.toISOString() ?? null },
      });
      await this.notifications.notify(db, { userId: actor.userId, type: 'REQUISITES_CHANGED', vars: { masked, hours: cfg.withdrawCooldownHours }, dedupeKey: `requisites:${row.id}`, sms: true });
      return { id: row.id, type: row.type, masked, blockedUntil: until };
    });
  }

  // ───────── the user's side ─────────

  async myList(userId: string) {
    const rows = await this.prisma.payout.findMany({ where: { userId }, include: { manualPayout: true }, orderBy: { createdAt: 'desc' }, take: 50 });
    const reqs = await this.prisma.payoutRequisite.findMany({ where: { id: { in: rows.map((r) => r.requisitesId) } }, select: { id: true, masked: true } });
    return rows.map((p) => ({
      id: p.id,
      amountTiyn: p.amountTiyn,
      status: p.status,
      masked: reqs.find((r) => r.id === p.requisitesId)?.masked ?? '',
      closeReason: p.status === 'REJECTED' || (p.status === 'FAILED' && p.manualPayout) ? p.closeReason : null,
      createdAt: p.createdAt,
      sentAt: p.sentAt,
      // Stage 15: a payout sent by hand — «Отправим до …», then «Отправлено, операция №…».
      dueAt: p.manualPayout?.status === 'TODO' ? p.manualPayout.dueAt : null,
      bankRef: p.manualPayout?.bankRef ?? null,
    }));
  }

  /** SMS with the amount in it: «Код … для вывода 746 584 ₸» (docs/06 §2). */
  async requestCode(userId: string, amountTiyn: bigint) {
    await this.assertMayWithdraw(this.prisma, userId, amountTiyn, null);
    return this.confirmations.request(userId, 'PAYOUT', amountTiyn.toString(), { textKey: 'sms.OTP_PAYOUT', vars: { amount: formatTiyn(amountTiyn) } });
  }

  private async assertMayWithdraw(db: Db, userId: string, amountTiyn: bigint, ip: string | null) {
    const user = await db.user.findUniqueOrThrow({
      where: { id: userId },
      include: { person: true, memberships: { where: { status: 'ACTIVE' }, include: { org: true } } },
    });
    if (user.status === 'FROZEN')
      throw new DomainError('ACCOUNT_FROZEN', 403, { reason: user.frozenReason ?? '' });
    // Money leaves the platform only to a verified person (stage 14, docs/09 §1.3).
    const kycStatus = (user.person?.kycStatus as KycStatus | undefined) ?? 'NONE';
    const denied = kycDenial(kycStatus, 'WITHDRAW');
    if (denied) throw new DomainError(denied, 403, { action: 'WITHDRAW', kycStatus });
    await this.sanctions.assertNotBanned(
      [
        { type: 'IIN', hash: user.person?.iinHash },
        { type: 'EDS', hash: user.person?.certSubjectHash },
        { type: 'PASSPORT', hash: user.person?.passportHash },
        ...user.memberships.map((m) => ({ type: 'BIN' as const, hash: m.org.binHash })),
        ...(ip ? [{ type: 'IP' as const, hash: ip }] : []),
      ],
      db,
    );
    const requisites = await db.payoutRequisite.findFirst({ where: { userId, status: 'ACTIVE' } });
    if (!requisites) throw new DomainError('REQUISITES_REQUIRED', 409);
    const now = this.clock.now();
    if (payoutBlocked(user.payoutBlockedUntil, now)) {
      throw new DomainError('PAYOUT_COOLDOWN', 409, { until: user.payoutBlockedUntil?.toISOString(), reason: user.payoutBlockedReason });
    }
    const { availableTiyn } = await this.ledger.userBalances(userId, db);
    if (amountTiyn > availableTiyn) throw new DomainError('PAYOUT_INSUFFICIENT_FUNDS', 409, { availableTiyn: availableTiyn.toString() });
    return { user, requisites };
  }

  /** Confirms the withdrawal with the SMS code and freezes the amount until the admins decide. */
  async request(actor: Actor, amountTiyn: bigint, code: string): Promise<Payout> {
    await this.assertMayWithdraw(this.prisma, actor.userId, amountTiyn, actor.ip);
    // A mismatch between the ledger and the provider stops all payouts until somebody looks (docs/06 §1).
    if (!(await this.ledger.reconcile()).ok) throw new DomainError('PAYOUTS_PAUSED', 503);
    await this.confirmations.consume(actor.userId, 'PAYOUT', amountTiyn.toString(), code);
    return this.tx.run(async (db) => {
      await db.$queryRaw`SELECT id FROM users WHERE id = ${actor.userId}::uuid FOR UPDATE`;
      const { requisites } = await this.assertMayWithdraw(db, actor.userId, amountTiyn, actor.ip);
      const payout = await db.payout.create({ data: { userId: actor.userId, amountTiyn, requisitesId: requisites.id } });
      const posted = await this.ledger.post(db, {
        type: 'PAYOUT_HOLD',
        refType: 'payout',
        refId: payout.id,
        idempotencyKey: `payout-hold:${payout.id}`,
        createdBy: actor.userId,
        memo: requisites.masked,
        postings: payoutHoldPostings(actor.userId, payout.id, amountTiyn),
      });
      await this.audit.record(db, {
        actorUserId: actor.userId,
        action: 'PAYOUT_REQUESTED',
        targetType: 'payout',
        targetId: payout.id,
        ip: actor.ip,
        data: { amountTiyn: amountTiyn.toString(), requisitesId: requisites.id, masked: requisites.masked, entryId: posted.entryId },
      });
      const admins = await db.user.findMany({ where: { roles: { hasSome: ['ADMIN', 'OWNER'] }, status: 'ACTIVE' }, select: { id: true } });
      for (const a of admins) await this.notifications.notify(db, { userId: a.id, type: 'PAYOUT_TO_APPROVE', vars: { amount: formatTiyn(amountTiyn) }, dedupeKey: `payout-new:${payout.id}` });
      return payout;
    });
  }

  private move(p: Payout, to: PayoutStatus): void {
    try {
      payoutMachine.assertTransition(p.status as PayoutStatus, to);
    } catch {
      throw new DomainError('PAYOUT_WRONG_STATE', 409, { status: p.status });
    }
  }

  /** Returns the frozen amount to the available balance. Idempotent per payout. */
  private async release(db: Db, p: Payout, to: 'REJECTED' | 'CANCELLED' | 'FAILED', reason: string | null, actorId: string | null): Promise<Payout> {
    this.move(p, to);
    await this.ledger.post(db, {
      type: 'PAYOUT_RELEASE',
      refType: 'payout',
      refId: p.id,
      idempotencyKey: `payout-release:${p.id}`,
      createdBy: actorId,
      memo: reason ?? to,
      postings: payoutReleasePostings(p.userId, p.id, p.amountTiyn),
    });
    return db.payout.update({ where: { id: p.id }, data: { status: to, closeReason: reason, decidedAt: p.decidedAt ?? this.clock.now(), ...(to === 'FAILED' ? { lastError: reason } : {}) } });
  }

  /** The owner changes their mind while nobody has decided yet. */
  async cancel(actor: Actor, payoutId: string): Promise<Payout> {
    return this.tx.run(async (db) => {
      const p = await this.lock(db, payoutId);
      if (p.userId !== actor.userId) throw new DomainError('PAYOUT_NOT_FOUND', 404);
      if (p.status === 'CANCELLED') return p;
      const updated = await this.release(db, p, 'CANCELLED', null, actor.userId);
      await this.approvals.cancelPending(db, 'PAYOUT', 'payout', p.id);
      await this.audit.record(db, { actorUserId: actor.userId, action: 'PAYOUT_CANCELLED', targetType: 'payout', targetId: p.id, ip: actor.ip });
      return updated;
    });
  }

  // ───────── admins ─────────

  /** First admin: «выплатить». Nothing is sent until a different admin approves. */
  async requestApproval(adminId: string, payoutId: string, reason: string, ip: string): Promise<Approval> {
    return this.tx.run(async (db) => {
      const p = await this.lock(db, payoutId);
      if (p.status !== 'AWAITING_APPROVAL') throw new DomainError('PAYOUT_WRONG_STATE', 409, { status: p.status });
      return this.approvals.request(db, { actionType: 'PAYOUT', refType: 'payout', refId: p.id, payload: { amountTiyn: p.amountTiyn.toString(), userId: p.userId }, reason, requestedBy: adminId, ip });
    });
  }

  /** Any admin may refuse a payout on their own: refusing moves no money out. */
  async reject(adminId: string, payoutId: string, reason: string, ip: string): Promise<Payout> {
    return this.tx.run(async (db) => {
      const p = await this.lock(db, payoutId);
      if (p.status === 'REJECTED') return p;
      if (p.status !== 'AWAITING_APPROVAL') throw new DomainError('PAYOUT_WRONG_STATE', 409, { status: p.status });
      await this.approvals.cancelPending(db, 'PAYOUT', 'payout', p.id);
      return this.closeRejected(db, p, adminId, reason, ip);
    });
  }

  private async closeRejected(db: Db, p: Payout, adminId: string, reason: string | null, ip: string): Promise<Payout> {
    const updated = await this.release(db, p, 'REJECTED', reason, adminId);
    await this.audit.record(db, { actorUserId: adminId, action: 'PAYOUT_REJECTED', targetType: 'payout', targetId: p.id, reason, ip, data: { amountTiyn: p.amountTiyn.toString() } });
    await this.notifications.notify(db, { userId: p.userId, type: 'PAYOUT_REJECTED', vars: { amount: formatTiyn(p.amountTiyn), reason: reason ?? '' }, dedupeKey: `payout-rejected:${p.id}`, sms: true });
    return updated;
  }

  private async onApproved(db: Db, approval: Approval, adminId: string, ip: string) {
    const p = await db.payout.findUniqueOrThrow({ where: { id: approval.refId as string } });
    this.move(p, 'APPROVED');
    // The owner may have been banned or frozen while the request was waiting.
    await this.assertOwnerClean(db, p.userId);
    // While the books do not balance no money leaves the platform: the second approval waits too (docs/06 §1).
    if (!(await this.ledger.reconcile()).ok) throw new DomainError('PAYOUTS_PAUSED', 503);
    // The adapter is fixed at the approval (S211): a worker that restarts with another PAYMENT_PROVIDER mid-switch
    // still sends this payout the way the approving administrators saw it (by hand in the «до ТОО» mode).
    await db.payout.update({ where: { id: p.id }, data: { status: 'APPROVED', approvalId: approval.id, decidedAt: this.clock.now(), provider: this.provider.name } });
    await this.outbox.enqueue(db, { type: 'payout.execute', payload: { payoutId: p.id }, dedupeKey: `payout.execute:${p.id}` });
    await this.audit.record(db, {
      actorUserId: adminId,
      action: 'PAYOUT_APPROVED',
      targetType: 'payout',
      targetId: p.id,
      ip,
      data: { amountTiyn: p.amountTiyn.toString(), approvalId: approval.id, requestedBy: approval.requestedBy },
    });
    return { payoutId: p.id, payoutStatus: 'APPROVED' };
  }

  private async onRejected(db: Db, approval: Approval, adminId: string, note: string | null, ip: string) {
    const p = await db.payout.findUniqueOrThrow({ where: { id: approval.refId as string } });
    if (p.status !== 'AWAITING_APPROVAL') throw new DomainError('PAYOUT_WRONG_STATE', 409, { status: p.status });
    await this.closeRejected(db, p, adminId, note, ip);
    return { payoutId: p.id, payoutStatus: 'REJECTED' };
  }

  private async assertOwnerClean(db: Db, userId: string): Promise<void> {
    const user = await db.user.findUniqueOrThrow({ where: { id: userId }, include: { person: true } });
    if (user.status === 'FROZEN') throw new DomainError('ACCOUNT_FROZEN', 403, { reason: user.frozenReason ?? '' });
    await this.sanctions.assertNotBanned(
      [
        { type: 'IIN', hash: user.person?.iinHash },
        { type: 'EDS', hash: user.person?.certSubjectHash },
        { type: 'PASSPORT', hash: user.person?.passportHash },
      ],
      db,
    );
  }

  /** Outbox handler: sends an approved payout to the bank. Technical errors are retried with backoff. */
  async execute(payoutId: string, attempt: number): Promise<void> {
    const p = await this.prisma.payout.findUnique({ where: { id: payoutId } });
    if (!p || p.status !== 'APPROVED') return;
    const r = await this.prisma.payoutRequisite.findUniqueOrThrow({ where: { id: p.requisitesId } });
    const provider = p.provider && this.providers.has(p.provider) ? this.providers.get(p.provider) : this.provider;
    try {
      const res = await provider.payout({
        requisites: { type: r.type as RequisiteType, token: this.crypto.decrypt(r.valueEnc), holderName: r.holderName },
        amountTiyn: p.amountTiyn,
        idempotencyKey: `payout:${p.id}`,
      });
      if (res.status === 'SUCCEEDED') await this.markSent(p.id, res.providerPayoutId);
      else if (res.status === 'FAILED') await this.markFailed(p.id, res.error ?? 'declined by the provider', res.providerPayoutId);
      else {
        // The bank answers later: the money stays frozen. Never release it on a guess: an admin checks with the bank.
        await this.prisma.payout.update({ where: { id: p.id }, data: { providerPayoutId: res.providerPayoutId, attempts: { increment: 1 }, lastError: 'PROCESSING at the provider' } });
      }
    } catch (e) {
      const message = (e as Error).message.slice(0, 500);
      if (attempt >= OUTBOX_MAX_ATTEMPTS) {
        await this.markFailed(p.id, message);
        return;
      }
      await this.prisma.payout.updateMany({ where: { id: p.id, status: 'APPROVED' }, data: { attempts: { increment: 1 }, lastError: message } });
      throw e;
    }
  }

  private async markSent(payoutId: string, providerPayoutId: string): Promise<void> {
    await this.tx.run((db) => this.markSentIn(db, payoutId, providerPayoutId));
  }

  /**
   * APPROVED → SENT with the PAYOUT entry, in the caller's transaction. Stage 15: an administrator who sent the money
   * by hand calls it with the bank operation (`manual`), and the owner gets «Отправлено, операция №…».
   */
  async markSentIn(db: Db, payoutId: string, providerPayoutId: string, manual?: { bankRef: string; adminId: string }): Promise<void> {
    const p = await this.lock(db, payoutId);
    if (p.status === 'SENT') return;
    this.move(p, 'SENT');
    const approval = p.approvalId ? await db.approval.findUnique({ where: { id: p.approvalId } }) : null;
    const posted = await this.ledger.post(db, {
      type: 'PAYOUT',
      refType: 'payout',
      refId: p.id,
      idempotencyKey: `payout-sent:${p.id}`,
      createdBy: approval?.requestedBy ?? null,
      approvedBy: approval?.approvedBy ?? null,
      memo: providerPayoutId,
      postings: payoutSentPostings(p.userId, p.id, p.amountTiyn),
    });
    await db.payout.update({ where: { id: p.id }, data: { status: 'SENT', providerPayoutId, sentAt: this.clock.now(), lastError: null, attempts: { increment: 1 } } });
    await this.audit.record(db, {
      actorUserId: manual?.adminId ?? null,
      action: 'PAYOUT_SENT',
      targetType: 'payout',
      targetId: p.id,
      data: { amountTiyn: p.amountTiyn.toString(), providerPayoutId, entryId: posted.entryId, ...(manual ? { bankRef: manual.bankRef, manual: true } : {}) },
    });
    await this.notifications.notify(db, {
      userId: p.userId,
      type: manual ? 'PAYOUT_SENT_MANUAL' : 'PAYOUT_SENT',
      vars: { amount: formatTiyn(p.amountTiyn), ref: manual?.bankRef ?? '' },
      dedupeKey: `payout-sent:${p.id}`,
      sms: true,
    });
  }

  /** The bank declined (or retries are exhausted): the money is available to the owner again. */
  private async markFailed(payoutId: string, error: string, providerPayoutId?: string): Promise<void> {
    await this.tx.run((db) => this.markFailedIn(db, payoutId, error, providerPayoutId));
    this.logger.warn(`Payout ${payoutId} failed: ${error}`);
  }

  /**
   * APPROVED → FAILED: the money is available to the owner again. Stage 15: «Не удалось» of an administrator who could
   * not send it by hand (`manual`): the owner is asked to fix the requisites.
   */
  async markFailedIn(db: Db, payoutId: string, error: string, providerPayoutId?: string, manual?: { adminId: string }): Promise<void> {
    const p = await this.lock(db, payoutId);
    if (p.status !== 'APPROVED') return;
    await this.release(db, p, 'FAILED', error.slice(0, 500), manual?.adminId ?? null);
    if (providerPayoutId) await db.payout.update({ where: { id: p.id }, data: { providerPayoutId } });
    await this.audit.record(db, { actorUserId: manual?.adminId ?? null, action: 'PAYOUT_FAILED', targetType: 'payout', targetId: p.id, data: { error: error.slice(0, 500), manual: !!manual } });
    await this.notifications.notify(db, {
      userId: p.userId,
      type: manual ? 'PAYOUT_FAILED_REQUISITES' : 'PAYOUT_FAILED',
      vars: { amount: formatTiyn(p.amountTiyn), reason: error.slice(0, 200) },
      dedupeKey: `payout-failed:${p.id}`,
      sms: true,
    });
  }

  async adminList(status?: string) {
    const rows = await this.prisma.payout.findMany({ where: status ? { status } : {}, orderBy: { createdAt: 'desc' }, take: 300 });
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, include: { person: true } });
    const reqs = await this.prisma.payoutRequisite.findMany({ where: { id: { in: rows.map((r) => r.requisitesId) } } });
    const pending = await this.prisma.approval.findMany({ where: { actionType: 'PAYOUT', refType: 'payout', refId: { in: rows.map((r) => r.id) }, status: 'PENDING' } });
    const names = await this.prisma.personProfile.findMany({ where: { userId: { in: pending.map((a) => a.requestedBy) } }, select: { userId: true, fullName: true } });
    return rows.map((p) => {
      const u = users.find((x) => x.id === p.userId);
      const iin = u?.person?.iinEnc ? this.crypto.decrypt(u.person.iinEnc) : null;
      const r = reqs.find((x) => x.id === p.requisitesId);
      const a = pending.find((x) => x.refId === p.id);
      return {
        id: p.id,
        userId: p.userId,
        fullName: u?.person?.fullName ?? '',
        maskedIin: iin ? maskIin(iin) : null,
        amountTiyn: p.amountTiyn,
        status: p.status,
        requisites: r ? { type: r.type, masked: r.masked, holderName: r.holderName, createdAt: r.createdAt } : null,
        approval: a ? { id: a.id, requestedBy: a.requestedBy, requestedByName: names.find((n) => n.userId === a.requestedBy)?.fullName ?? '', reason: a.reason } : null,
        providerPayoutId: p.providerPayoutId,
        lastError: p.lastError,
        closeReason: p.closeReason,
        createdAt: p.createdAt,
        decidedAt: p.decidedAt,
        sentAt: p.sentAt,
      };
    });
  }

  /** Demo only: lifts the 24-hour withdrawal block so the whole path can be clicked through at once. */
  async demoLiftCooldown(adminId: string, userId: string, ip: string): Promise<void> {
    await this.tx.run(async (db) => {
      await db.user.update({ where: { id: userId }, data: { payoutBlockedUntil: null, payoutBlockedReason: null } });
      await this.audit.record(db, { actorUserId: adminId, action: 'DEMO_PAYOUT_COOLDOWN_LIFTED', targetType: 'user', targetId: userId, ip });
    });
  }
}
