import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { v7 as uuidv7 } from 'uuid';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import { OutboxRegistry } from '../../common/outbox/outbox.registry';
import { CryptoService } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { ProviderError } from '../../providers/http';
import { IDENTITY_PROVIDER, type IdentityProvider, type PersonVerificationResult } from '../../providers/identity/identity.port';

/**
 * Identity verification via Smart Bridge (async): PENDING → VERIFIED / REJECTED / RETRY.
 * Technical failures never reject a person; a repeated provider answer never creates a second profile.
 */
@Injectable()
export class IdentityService implements OnModuleInit {
  private readonly logger = new Logger('Identity');

  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly outbox: OutboxService,
    private readonly registry: OutboxRegistry,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    @Inject(IDENTITY_PROVIDER) private readonly provider: IdentityProvider,
  ) {}

  onModuleInit(): void {
    this.registry.register('identity.verify_person', (p) => this.runPersonVerification((p as { verificationId: string }).verificationId));
  }

  async createPersonVerification(db: Db, req: { iin: string; consents: Prisma.InputJsonValue; regTokenHash: string }) {
    const v = await db.identityVerification.create({
      data: {
        kind: 'PERSON',
        provider: this.provider.name,
        providerRequestId: uuidv7(),
        subjectEnc: this.crypto.encrypt(req.iin),
        subjectHash: this.crypto.hash('iin', req.iin),
        consentsJson: req.consents,
        regTokenHash: req.regTokenHash,
      },
    });
    await this.enqueue(db, v.id, 1);
    return v;
  }

  async enqueue(db: Db, verificationId: string, attempt: number): Promise<void> {
    await this.outbox.enqueue(db, {
      type: 'identity.verify_person',
      payload: { verificationId },
      dedupeKey: `identity:${verificationId}:${attempt}`,
    });
  }

  /** User pressed «Повторить» after a technical failure. */
  async retry(verificationId: string): Promise<void> {
    await this.tx.run(async (db) => {
      const v = await db.identityVerification.findUniqueOrThrow({ where: { id: verificationId } });
      if (v.status !== 'RETRY') return;
      await db.identityVerification.update({ where: { id: v.id }, data: { status: 'PENDING', errorCode: null } });
      await this.enqueue(db, v.id, v.attempts + 1);
    });
  }

  /** Outbox handler: calls the provider, then applies the answer (idempotently). */
  async runPersonVerification(verificationId: string): Promise<void> {
    const v = await this.prisma.identityVerification.findUnique({ where: { id: verificationId } });
    if (!v || v.status !== 'PENDING' || !v.subjectEnc) return;
    const attempt = v.attempts + 1;
    await this.prisma.identityVerification.update({ where: { id: v.id }, data: { attempts: attempt } });
    const iin = this.crypto.decrypt(v.subjectEnc);
    try {
      const result = await this.provider.verifyPerson({ iin, requestId: v.providerRequestId, consentVersion: '1', attempt });
      await this.applyPersonResult(v.id, result);
      if (result.repeated) await this.applyPersonResult(v.id, result); // provider delivered the same answer twice (AT15)
    } catch (e) {
      const code = e instanceof ProviderError ? e.code : 'PROVIDER_UNAVAILABLE';
      this.logger.warn(`verification ${v.id} technical failure: ${code}`);
      await this.tx.run(async (db) => {
        await db.identityVerification.updateMany({ where: { id: v.id, status: 'PENDING' }, data: { status: 'RETRY', errorCode: code } });
        await this.audit.record(db, { action: 'IDENTITY_PROVIDER_FAILURE', targetType: 'identity_verification', targetId: v.id, data: { code } });
      });
    }
  }

  async applyPersonResult(verificationId: string, r: PersonVerificationResult): Promise<void> {
    await this.tx.run((db) => this.applyPersonResultIn(db, verificationId, r));
  }

  /**
   * The one place a person check gets its answer — from the provider, or (stage 14, manual mode) from an administrator's
   * decision on the анкета, inside the caller's transaction. Returns false for a repeated or late answer (no changes).
   */
  async applyPersonResultIn(
    db: Db,
    verificationId: string,
    r: PersonVerificationResult,
    ctx: { actorUserId?: string | null; ip?: string | null; reason?: string | null; completedAt?: Date } = {},
  ): Promise<boolean> {
    const rows = await db.$queryRawUnsafe<Array<{ status: string }>>(
      `SELECT status FROM identity_verifications WHERE id = $1::uuid FOR UPDATE`,
      verificationId,
    );
    const current = rows[0];
    await db.identityVerification.update({
      where: { id: verificationId },
      data: { responsesCount: { increment: 1 } },
    });
    if (!current || current.status !== 'PENDING') return false; // repeated/late answer: no changes, no duplicates
    await db.identityVerification.update({
      where: { id: verificationId },
      data: {
        status: r.status,
        resultJson: {
          fullName: r.fullName ?? null,
          birthDate: r.birthDate ?? null,
          isResident: r.isResident,
          providerRef: r.providerRef,
        },
        errorCode: r.status === 'REJECTED' ? 'VERIFICATION_REJECTED' : null,
        ...(ctx.completedAt ? { completedAt: ctx.completedAt } : {}),
      },
    });
    await this.audit.record(db, {
      actorUserId: ctx.actorUserId ?? null,
      action: `IDENTITY_${r.status}`,
      targetType: 'identity_verification',
      targetId: verificationId,
      reason: ctx.reason ?? null,
      ip: ctx.ip ?? null,
    });
    return true;
  }

  /** Synchronous company check (БИН): status, name, director and founders. */
  async verifyCompany(bin: string) {
    const requestId = uuidv7();
    try {
      const r = await this.provider.verifyCompany({ bin, requestId });
      await this.prisma.identityVerification.create({
        data: {
          kind: 'COMPANY',
          provider: this.provider.name,
          providerRequestId: requestId,
          subjectEnc: this.crypto.encrypt(bin),
          subjectHash: this.crypto.hash('bin', bin),
          status: r.status,
          resultJson: { name: r.name ?? null, active: r.active ?? null, directorName: r.directorName ?? null },
          attempts: 1,
          responsesCount: 1,
          completedAt: this.clock.now(),
        },
      });
      return r;
    } catch (e) {
      await this.prisma.identityVerification.create({
        data: {
          kind: 'COMPANY',
          provider: this.provider.name,
          providerRequestId: requestId,
          subjectEnc: this.crypto.encrypt(bin),
          subjectHash: this.crypto.hash('bin', bin),
          status: 'RETRY',
          errorCode: e instanceof DomainError ? e.code : 'PROVIDER_UNAVAILABLE',
          attempts: 1,
        },
      });
      throw e;
    }
  }
}
