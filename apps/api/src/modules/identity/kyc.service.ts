import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { v7 as uuidv7 } from 'uuid';
import {
  iinBirthDate,
  kycMachine,
  type KycRejectReason,
  type KycStatus,
  type KycSubmitInput,
} from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { CryptoService, maskIin, maskPhone } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { SanctionsService } from '../sanctions/sanctions.service';
import { KycGuard } from '../sanctions/kyc-guard.service';
import { NotificationService } from '../notifications/notification.service';
import { IdentityService } from './identity.service';

/** Passport numbers are shown like ИИН: first two and last two characters. */
export function maskPassport(p: string): string {
  return p.length <= 4 ? '****' : `${p.slice(0, 2)}${'*'.repeat(p.length - 4)}${p.slice(-2)}`;
}

/**
 * The анкета of the «до ТОО» mode (docs/09 §1.3): the person sends ФИО, ИИН (or passport) and a photo of the document;
 * an administrator compares them and decides. The decision goes through the same `identity_verifications` row and the
 * same `applyPersonResult` path as a provider answer, so the switch back to Smart Bridge changes nothing downstream.
 */
@Injectable()
export class KycService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly sanctions: SanctionsService,
    private readonly guard: KycGuard,
    private readonly notifications: NotificationService,
    private readonly identity: IdentityService,
  ) {}

  // ─────────── the person ───────────

  async mine(userId: string) {
    const p = await this.prisma.personProfile.findUnique({ where: { userId } });
    const status: KycStatus = (p?.kycStatus as KycStatus | undefined) ?? 'NONE';
    return {
      status,
      resident: p ? p.isResident : null,
      fullName: p?.fullName ?? null,
      maskedIin: p?.iinEnc ? maskIin(this.crypto.decrypt(p.iinEnc)) : null,
      maskedPassport: p?.passportEnc ? maskPassport(this.crypto.decrypt(p.passportEnc)) : null,
      country: p?.country ?? null,
      submittedAt: p?.kycSubmittedAt ?? null,
      reviewedAt: p?.kycReviewedAt ?? null,
      rejectReason: status === 'REJECTED' ? (p?.kycRejectReason ?? null) : null,
      rejectComment: status === 'REJECTED' ? (p?.kycRejectComment ?? null) : null,
    };
  }

  /** Sends the анкета (first time, or again after a rejection). */
  async submit(userId: string, dto: KycSubmitInput, ip: string) {
    const iin = dto.resident ? dto.iin : null;
    const passport = dto.resident ? null : dto.passportNo;
    const iinHash = iin ? this.crypto.hash('iin', iin) : null;
    const passportHash = passport ? this.crypto.hash('passport', passport) : null;
    // A banned ИИН / passport cannot come back under a new number (docs/09 §1.5).
    await this.sanctions.assertNotBanned([
      { type: 'IIN', hash: iinHash },
      { type: 'PASSPORT', hash: passportHash },
    ]);

    try {
      return await this.tx.run(async (db) => {
        // Two clicks of «Отправить» at once: one анкета.
        await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`kyc:${userId}`}))`;
        const current = await db.personProfile.findUnique({ where: { userId } });
        const from: KycStatus = (current?.kycStatus as KycStatus | undefined) ?? 'NONE';
        if (from === 'VERIFIED') throw new DomainError('KYC_ALREADY_VERIFIED', 409);
        if (from === 'PENDING') throw new DomainError('KYC_PENDING', 409);
        kycMachine.assertTransition(from, 'PENDING');

        if (iinHash) {
          const other = await db.personProfile.findUnique({ where: { iinHash }, select: { userId: true } });
          if (other && other.userId !== userId) throw new DomainError('IIN_ALREADY_REGISTERED', 409);
        }
        if (passportHash) {
          const other = await db.personProfile.findUnique({
            where: { passportHash },
            select: { userId: true },
          });
          if (other && other.userId !== userId) throw new DomainError('PASSPORT_ALREADY_REGISTERED', 409);
        }
        await this.assertOwnIdDocs(db, userId, dto.idDocFileIds);

        const now = this.clock.now();
        const v = await db.identityVerification.create({
          data: {
            userId,
            kind: 'PERSON',
            provider: 'manual',
            providerRequestId: uuidv7(),
            subjectEnc: this.crypto.encrypt((iin ?? passport) as string),
            subjectHash: iinHash ?? passportHash,
            status: 'PENDING',
            resultJson: {
              fullName: dto.fullName,
              isResident: dto.resident,
              country: dto.resident ? 'KZ' : dto.country,
            },
            attempts: 1,
          },
        });
        const data = {
          iinEnc: iin ? this.crypto.encrypt(iin) : null,
          iinHash,
          passportEnc: passport ? this.crypto.encrypt(passport) : null,
          passportHash,
          country: dto.resident ? null : dto.country,
          fullName: dto.fullName,
          birthDate: iin ? iinBirthDate(iin) : null,
          isResident: dto.resident,
          verifiedAt: null,
          verificationId: v.id,
          kycStatus: 'PENDING',
          kycSubmittedAt: now,
          kycReviewedAt: null,
          kycReviewedBy: null,
          kycRejectReason: null,
          kycRejectComment: null,
          idDocFileIds: dto.idDocFileIds,
        };
        if (current) await db.personProfile.update({ where: { userId }, data });
        else await db.personProfile.create({ data: { userId, ...data } });
        await this.audit.record(db, {
          actorUserId: userId,
          actingSubject: 'PERSON',
          action: 'KYC_SUBMITTED',
          targetType: 'identity_verification',
          targetId: v.id,
          ip,
          data: {
            resident: dto.resident,
            iin: iin ? maskIin(iin) : null,
            passport: passport ? maskPassport(passport) : null,
            again: from === 'REJECTED',
          },
        });
        return this.mineIn(db, userId);
      });
    } catch (e) {
      // The unique HMAC index is the last word when two accounts send the same ИИН / passport at the same moment.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new DomainError(iinHash ? 'IIN_ALREADY_REGISTERED' : 'PASSPORT_ALREADY_REGISTERED', 409);
      }
      throw e;
    }
  }

  private async mineIn(db: Db, userId: string) {
    const p = await db.personProfile.findUniqueOrThrow({ where: { userId } });
    return { status: p.kycStatus as KycStatus, submittedAt: p.kycSubmittedAt };
  }

  /** Photos must be the user's own uploads of kind ID_DOC (someone else's file → 404, as if it did not exist). */
  private async assertOwnIdDocs(db: Db, userId: string, ids: string[]): Promise<void> {
    const unique = [...new Set(ids)];
    const files = await db.file.findMany({
      where: { id: { in: unique }, ownerUserId: userId, kind: 'ID_DOC', status: 'READY' },
      select: { id: true },
    });
    if (files.length !== unique.length) throw new DomainError('NOT_FOUND', 404, { what: 'file' });
  }

  // ─────────── the administrator ───────────

  /** Queue «Анкеты»: manual person checks, oldest first. */
  async queue(status: 'PENDING' | 'VERIFIED' | 'REJECTED') {
    const rows = await this.prisma.identityVerification.findMany({
      where: { provider: 'manual', kind: 'PERSON', status },
      orderBy: { createdAt: status === 'PENDING' ? 'asc' : 'desc' },
      take: 200,
    });
    const userIds = [...new Set(rows.flatMap((r) => (r.userId ? [r.userId] : [])))];
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      include: { phones: { where: { isPrimary: true } } },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    return rows.map((v) => {
      const u = v.userId ? byId.get(v.userId) : undefined;
      const result = (v.resultJson ?? {}) as { fullName?: string; isResident?: boolean; country?: string };
      const subject = v.subjectEnc ? this.crypto.decrypt(v.subjectEnc) : null;
      return {
        id: v.id,
        userId: v.userId,
        status: v.status,
        fullName: result.fullName ?? '—',
        resident: result.isResident ?? true,
        country: result.country ?? null,
        maskedSubject: subject
          ? result.isResident === false
            ? maskPassport(subject)
            : maskIin(subject)
          : null,
        maskedPhone: u?.phones[0] ? maskPhone(this.crypto.decrypt(u.phones[0].phoneEnc)) : null,
        createdAt: v.createdAt,
        completedAt: v.completedAt,
      };
    });
  }

  async pendingCount(): Promise<number> {
    return this.prisma.identityVerification.count({
      where: { provider: 'manual', kind: 'PERSON', status: 'PENDING' },
    });
  }

  /**
   * The card of an анкета: the full ИИН / passport next to the photos — the administrator has to compare them, so the
   * view itself is written to the audit (PII_VIEWED).
   */
  async card(adminId: string, verificationId: string, ip: string) {
    const v = await this.prisma.identityVerification.findUnique({ where: { id: verificationId } });
    if (!v || v.provider !== 'manual' || v.kind !== 'PERSON' || !v.userId)
      throw new DomainError('NOT_FOUND', 404);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: v.userId },
      include: { person: true, phones: { where: { isPrimary: true } } },
    });
    const p = user.person;
    const result = (v.resultJson ?? {}) as { fullName?: string; isResident?: boolean; country?: string };
    const subject = v.subjectEnc ? this.crypto.decrypt(v.subjectEnc) : null;
    // The photos of this анкета: the profile keeps the ones of the latest submission.
    const fileIds = p && p.verificationId === v.id ? p.idDocFileIds : [];
    const files = await this.prisma.file.findMany({
      where: { id: { in: fileIds } },
      select: { id: true, mime: true, originalName: true, size: true },
    });
    const history = await this.prisma.identityVerification.findMany({
      where: { userId: v.userId, provider: 'manual', kind: 'PERSON', id: { not: v.id } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true, createdAt: true, completedAt: true, errorCode: true },
    });
    await this.tx.run((db) =>
      this.audit.record(db, {
        actorUserId: adminId,
        action: 'PII_VIEWED',
        targetType: 'identity_verification',
        targetId: v.id,
        ip,
        data: { userId: v.userId },
      }),
    );
    const ban = await this.sanctions.personSubjects(v.userId).then(async (subjects) => {
      try {
        await this.sanctions.assertNotBanned(subjects);
        return null;
      } catch (e) {
        if (e instanceof DomainError && e.code === 'ACCOUNT_BANNED') return e.details ?? {};
        throw e;
      }
    });
    return {
      id: v.id,
      userId: v.userId,
      status: v.status,
      fullName: result.fullName ?? p?.fullName ?? '—',
      resident: result.isResident ?? true,
      country: result.country ?? null,
      iin: result.isResident === false ? null : subject,
      passportNo: result.isResident === false ? subject : null,
      birthDate: result.isResident === false || !subject ? null : iinBirthDate(subject),
      phone: user.phones[0] ? this.crypto.decrypt(user.phones[0].phoneEnc) : null,
      ownCard: v.userId === adminId,
      files,
      submittedAt: v.createdAt,
      decidedAt: v.completedAt,
      decidedBy: p && p.verificationId === v.id ? p.kycReviewedBy : null,
      rejectReason: p && p.verificationId === v.id ? p.kycRejectReason : null,
      rejectComment: p && p.verificationId === v.id ? p.kycRejectComment : null,
      ban,
      history,
    };
  }

  async approve(adminId: string, verificationId: string, comment: string | undefined, ip: string) {
    return this.decide(adminId, verificationId, { approve: true, comment }, ip);
  }

  async reject(
    adminId: string,
    verificationId: string,
    reason: KycRejectReason,
    comment: string | undefined,
    ip: string,
  ) {
    return this.decide(adminId, verificationId, { approve: false, reason, comment }, ip);
  }

  private async decide(
    adminId: string,
    verificationId: string,
    d: { approve: boolean; reason?: KycRejectReason; comment?: string },
    ip: string,
  ) {
    return this.tx.run(async (db) => {
      const v = await db.identityVerification.findUnique({ where: { id: verificationId } });
      if (!v || v.provider !== 'manual' || v.kind !== 'PERSON' || !v.userId)
        throw new DomainError('NOT_FOUND', 404);
      // An administrator never decides on their own анкета (docs/06: nobody approves their own case).
      if (v.userId === adminId) throw new DomainError('KYC_OWN_DECISION', 403);
      const profile = await db.personProfile.findUnique({ where: { userId: v.userId } });
      if (!profile || profile.verificationId !== v.id)
        throw new DomainError('INVALID_STATE_TRANSITION', 409, {
          from: v.status,
          to: d.approve ? 'VERIFIED' : 'REJECTED',
        });
      const to: KycStatus = d.approve ? 'VERIFIED' : 'REJECTED';
      const result = (v.resultJson ?? {}) as { fullName?: string; isResident?: boolean; country?: string };
      const now = this.clock.now();
      const applied = await this.identity.applyPersonResultIn(
        db,
        v.id,
        {
          status: to === 'VERIFIED' ? 'VERIFIED' : 'REJECTED',
          fullName: result.fullName ?? profile.fullName,
          birthDate: profile.birthDate ? profile.birthDate.toISOString().slice(0, 10) : undefined,
          isResident: profile.isResident,
          providerRef: `admin:${adminId}`,
        },
        {
          actorUserId: adminId,
          ip,
          reason: d.approve ? (d.comment ?? null) : [d.reason, d.comment].filter(Boolean).join(': '),
          completedAt: now,
        },
      );
      // A second click, or the other administrator was faster: the first decision stands, nothing changes.
      if (!applied) throw new DomainError('INVALID_STATE_TRANSITION', 409, { from: v.status, to });
      kycMachine.assertTransition(profile.kycStatus as KycStatus, to);
      await db.personProfile.update({
        where: { userId: v.userId },
        data: {
          kycStatus: to,
          kycReviewedAt: now,
          kycReviewedBy: adminId,
          verifiedAt: d.approve ? now : null,
          kycRejectReason: d.approve ? null : (d.reason ?? 'OTHER'),
          kycRejectComment: d.approve ? null : (d.comment ?? null),
        },
      });
      await this.audit.record(db, {
        actorUserId: adminId,
        action: d.approve ? 'KYC_VERIFIED' : 'KYC_REJECTED',
        targetType: 'user',
        targetId: v.userId,
        reason: d.approve ? (d.comment ?? null) : (d.reason ?? null),
        ip,
        data: { verificationId: v.id, comment: d.comment ?? null },
      });
      await this.notifications.notify(db, {
        userId: v.userId,
        type: d.approve ? 'KYC_VERIFIED' : 'KYC_REJECTED',
        dedupeKey: `kyc:${v.id}:${to}`,
        sms: true,
      });
      return { id: v.id, status: to, kycStatus: to };
    });
  }

  /** For the guard on admin tools that need the level of another user (stage 15 receipts). */
  status(userId: string, db?: Db): Promise<KycStatus> {
    return this.guard.status(userId, db);
  }
}
