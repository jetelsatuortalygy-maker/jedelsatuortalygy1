import { Inject, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import {
  isValidBin,
  isValidIin,
  normalizeIntlPhone,
  normalizePhone,
  payoutBlockUntil,
  type Lang,
} from '@jso/shared';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { CryptoService, maskIin, maskPhone } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { SettingsService } from '../../common/settings/settings.service';
import { DomainError } from '../../common/errors/domain-error';
import { SessionService } from '../../common/auth/session.service';
import { RateLimitService } from '../../common/redis/rate-limit.service';
import { RedisService } from '../../common/redis/redis.service';
import { SanctionsService, type SubjectType } from '../sanctions/sanctions.service';
import { NotificationService } from '../notifications/notification.service';
import { IdentityService } from '../identity/identity.service';
import { LegalService, type LegalType } from '../legal/legal.service';
import { MeService } from '../me/me.service';
import { OtpService } from './otp.service';
import { EDS_PROVIDER, type EdsProvider } from '../../providers/eds/eds.port';

/** Documents a person must accept to register (current versions). */
export const REGISTRATION_DOCS: LegalType[] = ['PUBLIC_OFFER', 'PERSONAL_DATA_CONSENT', 'PRIVACY_POLICY'];
const REGISTRATION_TTL_MS = 60 * 60_000;

export interface ClientInfo {
  ip: string;
  userAgent?: string;
  fingerprint?: string;
}

interface ResolvedSubject {
  userId: string;
  phone: string;
  phoneHash: string;
  lang: Lang;
  demoAccount: boolean;
  actingSubject: string;
  subjects: Array<{ type: SubjectType; hash: string }>;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly settings: SettingsService,
    private readonly sessions: SessionService,
    private readonly rate: RateLimitService,
    private readonly redis: RedisService,
    private readonly sanctions: SanctionsService,
    private readonly notifications: NotificationService,
    private readonly identity: IdentityService,
    private readonly legal: LegalService,
    private readonly me: MeService,
    private readonly otp: OtpService,
    @Inject(EDS_PROVIDER) private readonly eds: EdsProvider,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ─────────── consents ───────────

  private async checkConsents(accepted: Array<{ type: string; version: number }>, db: Db = this.prisma) {
    const out: Array<{ type: string; version: number }> = [];
    for (const type of REGISTRATION_DOCS) {
      const version = await this.legal.currentVersion(type, db);
      if (!accepted.some((a) => a.type === type && a.version === version)) throw new DomainError('CONSENT_REQUIRED', 400, { type, version });
      out.push({ type, version });
    }
    return out;
  }

  // ─────────── registration (resident by ИИН) ───────────

  async registerStart(
    dto: { iin: string; lang: Lang; acceptedDocuments: Array<{ type: string; version: number }> },
    client: ClientInfo,
  ) {
    // «До ТОО» (docs/09 §1.1): without Smart Bridge an account is opened by phone; the ИИН goes into the анкета.
    if (this.env.IDENTITY_PROVIDER === 'manual') throw new DomainError('REGISTRATION_BY_PHONE_ONLY', 409);
    await this.rate.consume('register', client.ip, 20, 600);
    const consents = await this.checkConsents(dto.acceptedDocuments);
    const iinHash = this.crypto.hash('iin', dto.iin);
    await this.sanctions.assertNotBanned([{ type: 'IIN', hash: iinHash }]);
    if (await this.prisma.personProfile.findUnique({ where: { iinHash } })) throw new DomainError('IIN_ALREADY_REGISTERED', 409);
    const token = this.crypto.randomToken(32);
    const v = await this.tx.run(async (db) => {
      const created = await this.identity.createPersonVerification(db, {
        iin: dto.iin,
        consents: { documents: consents, lang: dto.lang, ip: client.ip },
        regTokenHash: this.crypto.sha256(token),
      });
      await this.audit.record(db, { action: 'REGISTRATION_STARTED', targetType: 'identity_verification', targetId: created.id, ip: client.ip, data: { iin: maskIin(dto.iin) } });
      return created;
    });
    return { registrationId: v.id, token, status: v.status };
  }

  private async findRegistration(token: string, db: Db = this.prisma) {
    const v = await db.identityVerification.findFirst({ where: { regTokenHash: this.crypto.sha256(token), kind: 'PERSON' } });
    if (!v || v.completedAt || this.clock.now().getTime() - v.createdAt.getTime() > REGISTRATION_TTL_MS) {
      throw new DomainError('REGISTRATION_NOT_FOUND', 404);
    }
    return v;
  }

  async registerStatus(token: string) {
    const v = await this.findRegistration(token);
    const result = (v.resultJson ?? {}) as { fullName?: string | null };
    return {
      registrationId: v.id,
      status: v.status,
      errorCode: v.errorCode,
      fullName: v.status === 'VERIFIED' ? result.fullName ?? null : null,
      maskedIin: v.subjectEnc ? maskIin(this.crypto.decrypt(v.subjectEnc)) : null,
    };
  }

  async registerRetry(token: string) {
    const v = await this.findRegistration(token);
    if (v.status !== 'RETRY') throw new DomainError('INVALID_STATE_TRANSITION', 409, { from: v.status, to: 'PENDING' });
    await this.identity.retry(v.id);
    return this.registerStatus(token);
  }

  async registerPhone(token: string, phone: string, client: ClientInfo) {
    await this.rate.consume('otp-ip', client.ip, 30, 600);
    const v = await this.findRegistration(token);
    if (v.status === 'PENDING' || v.status === 'RETRY') throw new DomainError('VERIFICATION_PENDING', 409);
    if (v.status !== 'VERIFIED') throw new DomainError('VERIFICATION_REJECTED', 403);
    const phoneHash = this.crypto.hash('phone', phone);
    if (await this.prisma.phone.findFirst({ where: { phoneHash, isPrimary: true } })) throw new DomainError('PHONE_ALREADY_USED', 409);
    const lang = ((v.consentsJson as { lang?: Lang } | null)?.lang ?? 'ru') as Lang;
    const r = await this.tx.run((db) => this.otp.issue(db, { phone, phoneHash, purpose: 'PHONE_BIND', lang, actionRef: v.id }));
    return { maskedPhone: maskPhone(phone), ...r };
  }

  async registerComplete(dto: { token: string; phone: string; code: string; fingerprint?: string }, client: ClientInfo, res: Response) {
    const v = await this.findRegistration(dto.token);
    if (v.status !== 'VERIFIED') throw new DomainError('VERIFICATION_PENDING', 409);
    const phoneHash = this.crypto.hash('phone', dto.phone);
    await this.otp.verify({ phoneHash, purpose: 'PHONE_BIND', code: dto.code, actionRef: v.id });
    const iin = this.crypto.decrypt(v.subjectEnc!);
    const iinHash = this.crypto.hash('iin', iin);
    await this.sanctions.assertNotBanned([{ type: 'IIN', hash: iinHash }]);
    const consents = v.consentsJson as { documents: Array<{ type: string; version: number }>; lang: Lang };
    const result = v.resultJson as { fullName: string; birthDate: string | null; isResident: boolean };

    const { userId, session } = await this.tx.run(async (db) => {
      const locked = await db.$queryRawUnsafe<Array<{ completed_at: Date | null }>>(`SELECT completed_at FROM identity_verifications WHERE id = $1::uuid FOR UPDATE`, v.id);
      if (locked[0]?.completed_at) throw new DomainError('REGISTRATION_NOT_FOUND', 404);
      if (await db.personProfile.findUnique({ where: { iinHash } })) throw new DomainError('IIN_ALREADY_REGISTERED', 409);
      if (await db.phone.findFirst({ where: { phoneHash, isPrimary: true } })) throw new DomainError('PHONE_ALREADY_USED', 409);
      const user = await db.user.create({ data: { lang: consents.lang ?? 'ru' } });
      await db.personProfile.create({
        data: {
          userId: user.id,
          iinEnc: this.crypto.encrypt(iin),
          iinHash,
          fullName: result.fullName,
          birthDate: result.birthDate ? new Date(result.birthDate) : null,
          isResident: result.isResident,
          verifiedAt: this.clock.now(),
          kycStatus: 'VERIFIED',
          verificationId: v.id,
        },
      });
      await db.phone.create({ data: { userId: user.id, phoneEnc: this.crypto.encrypt(dto.phone), phoneHash, verifiedAt: this.clock.now() } });
      await db.consent.createMany({
        data: consents.documents.map((d) => ({ userId: user.id, documentType: d.type, version: d.version, lang: consents.lang ?? 'ru', ip: client.ip })),
      });
      await db.identityVerification.update({ where: { id: v.id }, data: { userId: user.id, completedAt: this.clock.now(), regTokenHash: null } });
      if (dto.fingerprint) await db.knownDevice.create({ data: { userId: user.id, fingerprintHash: this.crypto.sha256(dto.fingerprint) } });
      await this.audit.record(db, { actorUserId: user.id, actingSubject: 'PERSON', action: 'USER_REGISTERED', targetType: 'user', targetId: user.id, ip: client.ip });
      await this.notifications.notify(db, { userId: user.id, type: 'PROFILE_VERIFIED', dedupeKey: `profile-verified:${user.id}` });
      const s = await this.sessions.create(db, { userId: user.id, kind: 'USER', fingerprint: dto.fingerprint, ip: client.ip, userAgent: client.userAgent });
      return { userId: user.id, session: s };
    });
    this.sessions.setCookies(res, 'USER', session.token, session.csrf, session.expiresAt);
    return this.me.view(userId, 'PERSON');
  }

  // ─────────── stage 14: sign-in and registration by phone («до ТОО», docs/09 §1.1–1.2) ───────────

  /** A Kazakhstan number, or an international one when `auth.allowForeignPhones` is on (A36). */
  private async normalizeLoginPhone(raw: string): Promise<string> {
    const kz = normalizePhone(raw);
    if (kz) return kz;
    const intl = (await this.settings.get('auth')).allowForeignPhones ? normalizeIntlPhone(raw) : null;
    if (!intl) throw new DomainError('INVALID_PHONE', 400);
    return intl;
  }

  /** The account that owns the number as its main phone, if any. */
  private primaryOwner(phoneHash: string, db: Db = this.prisma) {
    return db.phone.findFirst({ where: { phoneHash, isPrimary: true }, include: { user: true } });
  }

  /** Current versions of the registration documents the user has not accepted yet (a new offer version, D22). */
  private async missingConsents(
    userId: string | null,
    db: Db = this.prisma,
  ): Promise<Array<{ type: LegalType; version: number }>> {
    const out: Array<{ type: LegalType; version: number }> = [];
    for (const type of REGISTRATION_DOCS) {
      const version = await this.legal.currentVersion(type, db);
      const has = userId
        ? await db.consent.findFirst({ where: { userId, documentType: type, version }, select: { id: true } })
        : null;
      if (!has) out.push({ type, version });
    }
    return out;
  }

  /** Same answer and the same work for a known and a new number: the response never tells whether an account exists. */
  async phoneCode(dto: { phone: string; lang: Lang }, client: ClientInfo) {
    await this.rate.consume('login-ip', client.ip, 30, 600);
    const phone = await this.normalizeLoginPhone(dto.phone);
    await this.rate.consume('login-id', this.crypto.sha256(phone), 10, 600);
    const phoneHash = this.crypto.hash('phone', phone);
    const owner = await this.primaryOwner(phoneHash);
    // A banned number, or the number of a banned person (ИИН / passport / ЭЦП), gets the ban screen (A39).
    await this.sanctions.assertNotBanned(
      owner ? await this.sanctions.personSubjects(owner.userId) : [{ type: 'PHONE', hash: phoneHash }],
    );
    const lang = (owner?.user.lang as Lang | undefined) ?? dto.lang;
    const site = new URL(this.env.PUBLIC_WEB_URL).host;
    const r = await this.tx.run((db) =>
      this.otp.issue(db, {
        phone,
        phoneHash,
        purpose: 'LOGIN',
        lang,
        textKey: 'sms.OTP_PHONE_LOGIN',
        vars: { site },
      }),
    );
    return { maskedPhone: maskPhone(phone), ...r };
  }

  /**
   * Code OK → sign in, or open an account for a new number. Entering the code accepts the offer, the personal-data
   * consent and the privacy policy shown under the field (D22): the consents keep the code id, masked phone, IP and
   * browser as the proof. A new version of a document is accepted the same way at the next sign-in.
   */
  async phoneVerify(
    dto: {
      phone: string;
      code: string;
      lang: Lang;
      acceptedDocuments?: Array<{ type: string; version: number }>;
      fingerprint?: string;
    },
    client: ClientInfo,
    res: Response,
  ) {
    await this.rate.consume('login-ip', client.ip, 30, 600);
    const phone = await this.normalizeLoginPhone(dto.phone);
    const phoneHash = this.crypto.hash('phone', phone);
    const owner = await this.primaryOwner(phoneHash);
    await this.sanctions.assertNotBanned(
      owner ? await this.sanctions.personSubjects(owner.userId) : [{ type: 'PHONE', hash: phoneHash }],
    );
    // Documents are checked before the code is spent, so a missing consent costs the person no new SMS.
    const needed = await this.missingConsents(owner?.userId ?? null);
    const accepted = dto.acceptedDocuments ?? [];
    const notAccepted = needed.filter(
      (d) => !accepted.some((a) => a.type === d.type && a.version === d.version),
    );
    if (notAccepted.length)
      throw new DomainError('CONSENT_REQUIRED', 400, {
        type: notAccepted[0].type,
        version: notAccepted[0].version,
        documents: notAccepted,
      });
    const { otpId } = await this.otp.verify({
      phoneHash,
      purpose: 'LOGIN',
      code: dto.code,
      allowDemoCode: owner?.user.demoAccount ?? false,
    });
    const proof = {
      method: 'SMS_CODE',
      otpCodeId: otpId,
      phoneMasked: maskPhone(phone),
      ip: client.ip,
      userAgent: client.userAgent?.slice(0, 300) ?? null,
    };

    const result = await this.tx.run(async (db) => {
      // Two identical requests for a new number at once: the lock on the number lets exactly one open the account.
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`phone:${phoneHash}`}))`;
      const existing = await this.primaryOwner(phoneHash, db);
      if (existing) {
        const missing = await this.missingConsents(existing.userId, db);
        if (missing.length) {
          await db.consent.createMany({
            data: missing.map((d) => ({
              userId: existing.userId,
              documentType: d.type,
              version: d.version,
              lang: dto.lang,
              ...proof,
            })),
          });
          await this.audit.record(db, {
            actorUserId: existing.userId,
            action: 'CONSENTS_ACCEPTED_BY_SMS',
            targetType: 'user',
            targetId: existing.userId,
            ip: client.ip,
            data: { documents: missing },
          });
        }
        return { userId: existing.userId, isNew: false as const };
      }
      const user = await db.user.create({ data: { lang: dto.lang } });
      await db.phone.create({
        data: {
          userId: user.id,
          phoneEnc: this.crypto.encrypt(phone),
          phoneHash,
          verifiedAt: this.clock.now(),
        },
      });
      await db.consent.createMany({
        data: needed.map((d) => ({
          userId: user.id,
          documentType: d.type,
          version: d.version,
          lang: dto.lang,
          ...proof,
        })),
      });
      if (dto.fingerprint)
        await db.knownDevice.create({
          data: { userId: user.id, fingerprintHash: this.crypto.sha256(dto.fingerprint) },
        });
      await this.audit.record(db, {
        actorUserId: user.id,
        actingSubject: 'PERSON',
        action: 'USER_REGISTERED',
        targetType: 'user',
        targetId: user.id,
        ip: client.ip,
        data: { method: 'PHONE', phone: maskPhone(phone), documents: needed },
      });
      const session = await this.sessions.create(db, {
        userId: user.id,
        kind: 'USER',
        actingSubject: 'PERSON',
        fingerprint: dto.fingerprint,
        ip: client.ip,
        userAgent: client.userAgent,
      });
      return { userId: user.id, isNew: true as const, session };
    });
    if (result.isNew) {
      this.sessions.setCookies(
        res,
        'USER',
        result.session.token,
        result.session.csrf,
        result.session.expiresAt,
      );
      return { ...(await this.me.view(result.userId, 'PERSON')), isNew: true };
    }
    return {
      ...(await this.startSession(result.userId, 'PERSON', dto.fingerprint, client, res, 'LOGIN_PHONE')),
      isNew: false,
    };
  }

  // ─────────── login by ИИН / БИН + SMS ───────────

  private async resolve(identifier: string): Promise<ResolvedSubject> {
    if (isValidIin(identifier)) {
      const iinHash = this.crypto.hash('iin', identifier);
      const profile = await this.prisma.personProfile.findUnique({
        where: { iinHash },
        include: { user: { include: { phones: { where: { isPrimary: true } } } } },
      });
      if (!profile) {
        await this.sanctions.assertNotBanned([{ type: 'IIN', hash: iinHash }]);
        throw new DomainError('ACCOUNT_NOT_FOUND', 404);
      }
      return this.subjectOf(profile.user, 'PERSON', [{ type: 'IIN', hash: iinHash }]);
    }
    if (isValidBin(identifier)) {
      const binHash = this.crypto.hash('bin', identifier);
      const org = await this.prisma.organization.findUnique({
        where: { binHash },
        include: { members: { where: { status: 'ACTIVE' }, orderBy: [{ role: 'asc' }, { createdAt: 'asc' }], include: { user: { include: { phones: { where: { isPrimary: true } }, person: true } } } } },
      });
      if (!org) {
        await this.sanctions.assertNotBanned([{ type: 'BIN', hash: binHash }]);
        throw new DomainError('ACCOUNT_NOT_FOUND', 404);
      }
      // BIN login sends the code to the director (or the first active representative) — decision S7.
      const member = org.members[0];
      if (!member) throw new DomainError('ACCOUNT_NOT_FOUND', 404);
      return this.subjectOf(member.user, org.id, [
        { type: 'BIN', hash: binHash },
        ...(member.user.person?.iinHash ? [{ type: 'IIN' as const, hash: member.user.person.iinHash }] : []),
      ]);
    }
    throw new DomainError('INVALID_IIN', 400);
  }

  private subjectOf(
    user: { id: string; lang: string; demoAccount: boolean; phones: Array<{ phoneEnc: Uint8Array; phoneHash: string }> },
    actingSubject: string,
    subjects: Array<{ type: SubjectType; hash: string }>,
  ): ResolvedSubject {
    const phone = user.phones[0];
    if (!phone) throw new DomainError('ACCOUNT_NOT_FOUND', 404);
    return {
      userId: user.id,
      phone: this.crypto.decrypt(phone.phoneEnc),
      phoneHash: phone.phoneHash,
      lang: user.lang as Lang,
      demoAccount: user.demoAccount,
      actingSubject,
      subjects,
    };
  }

  async loginCode(identifier: string, client: ClientInfo) {
    await this.rate.consume('login-ip', client.ip, 30, 600);
    await this.rate.consume('login-id', this.crypto.sha256(identifier), 10, 600);
    const s = await this.resolve(identifier);
    await this.sanctions.assertNotBanned(s.subjects);
    const r = await this.tx.run((db) => this.otp.issue(db, { phone: s.phone, phoneHash: s.phoneHash, purpose: 'LOGIN', lang: s.lang }));
    return { maskedPhone: maskPhone(s.phone), ...r };
  }

  async loginVerify(dto: { identifier: string; code: string; fingerprint?: string }, client: ClientInfo, res: Response) {
    await this.rate.consume('login-ip', client.ip, 30, 600);
    const s = await this.resolve(dto.identifier);
    await this.sanctions.assertNotBanned(s.subjects);
    await this.otp.verify({ phoneHash: s.phoneHash, purpose: 'LOGIN', code: dto.code, allowDemoCode: s.demoAccount });
    return this.startSession(s.userId, s.actingSubject, dto.fingerprint, client, res, 'LOGIN');
  }

  private async startSession(userId: string, actingSubject: string, fingerprint: string | undefined, client: ClientInfo, res: Response, action: string) {
    const session = await this.tx.run(async (db) => {
      const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
      if (user.status === 'BANNED') throw new DomainError('ACCOUNT_BANNED', 403, { reason: 'BANNED' });
      if (fingerprint) {
        const fpHash = this.crypto.sha256(fingerprint);
        const created = await db.knownDevice.createMany({ data: [{ userId, fingerprintHash: fpHash }], skipDuplicates: true });
        const hadDevices = (await db.knownDevice.count({ where: { userId } })) > 1;
        if (created.count === 1 && hadDevices) {
          await this.notifications.notify(db, {
            userId,
            type: 'NEW_DEVICE',
            vars: { device: (client.userAgent ?? '').slice(0, 60), ip: client.ip },
            dedupeKey: `new-device:${fpHash}`,
            sms: true,
          });
          // A sign-in from an unknown device closes withdrawals for a while (docs/06 §3); 0 hours switches it off.
          const hours = (await this.settings.get('security', db)).newDeviceWithdrawCooldownHours;
          if (hours > 0) {
            const now = this.clock.now();
            await db.user.update({ where: { id: userId }, data: { payoutBlockedUntil: payoutBlockUntil(user.payoutBlockedUntil, now, hours), payoutBlockedReason: 'NEW_DEVICE' } });
          }
        }
      }
      await this.audit.record(db, { actorUserId: userId, actingSubject, action, targetType: 'user', targetId: userId, ip: client.ip });
      return this.sessions.create(db, { userId, kind: 'USER', actingSubject, fingerprint, ip: client.ip, userAgent: client.userAgent });
    });
    this.sessions.setCookies(res, 'USER', session.token, session.csrf, session.expiresAt);
    return this.me.view(userId, actingSubject);
  }

  async logout(sessionId: string, res: Response, kind: 'USER' | 'ADMIN' = 'USER') {
    await this.prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: this.clock.now() } });
    this.sessions.clearCookies(res, kind);
    return { ok: true };
  }

  // ─────────── ЭЦП (non-residents with a temporary certificate; residents may also sign in) ───────────

  async edsChallenge() {
    const { nonce } = await this.eds.createChallenge();
    await this.redis.client.set(`eds:nonce:${nonce}`, '1', 'EX', 300);
    return { nonce, expiresInSec: 300 };
  }

  async edsVerify(dto: { nonce: string; cms: string; fingerprint?: string }, client: ClientInfo, res: Response) {
    await this.rate.consume('eds-ip', client.ip, 30, 600);
    const issued = await this.redis.client.getdel(`eds:nonce:${dto.nonce}`);
    if (!issued) throw new DomainError('EDS_INVALID', 400, { reason: 'NONCE' });
    const cert = await this.eds.verifySignature({ nonce: dto.nonce, cms: dto.cms });
    if (cert.isResident) {
      const iinHash = this.crypto.hash('iin', cert.subjectId);
      await this.sanctions.assertNotBanned([{ type: 'IIN', hash: iinHash }]);
      const profile = await this.prisma.personProfile.findUnique({ where: { iinHash } });
      if (!profile) throw new DomainError('ACCOUNT_NOT_FOUND', 404);
      return { status: 'LOGGED_IN' as const, me: await this.startSession(profile.userId, 'PERSON', dto.fingerprint, client, res, 'LOGIN_EDS') };
    }
    const certHash = this.crypto.hash('cert', cert.subjectId);
    await this.sanctions.assertNotBanned([{ type: 'EDS', hash: certHash }]);
    const profile = await this.prisma.personProfile.findUnique({ where: { certSubjectHash: certHash } });
    if (profile) return { status: 'LOGGED_IN' as const, me: await this.startSession(profile.userId, 'PERSON', dto.fingerprint, client, res, 'LOGIN_EDS') };
    const token = this.crypto.randomToken(32);
    await this.redis.client.set(`eds:reg:${this.crypto.sha256(token)}`, JSON.stringify({ subjectId: cert.subjectId, fullName: cert.fullName, certSerial: cert.certSerial }), 'EX', 1800);
    return { status: 'REGISTRATION_REQUIRED' as const, token, fullName: cert.fullName };
  }

  private async edsRegistration(token: string): Promise<{ subjectId: string; fullName: string; certSerial: string }> {
    const raw = await this.redis.client.get(`eds:reg:${this.crypto.sha256(token)}`);
    if (!raw) throw new DomainError('REGISTRATION_NOT_FOUND', 404);
    return JSON.parse(raw) as { subjectId: string; fullName: string; certSerial: string };
  }

  async edsRegisterPhone(token: string, phone: string, lang: Lang, client: ClientInfo) {
    await this.rate.consume('otp-ip', client.ip, 30, 600);
    await this.edsRegistration(token);
    const phoneHash = this.crypto.hash('phone', phone);
    if (await this.prisma.phone.findFirst({ where: { phoneHash, isPrimary: true } })) throw new DomainError('PHONE_ALREADY_USED', 409);
    const r = await this.tx.run((db) =>
      this.otp.issue(db, { phone, phoneHash, purpose: 'PHONE_BIND', lang, actionRef: `eds:${this.crypto.sha256(token).slice(0, 32)}` }),
    );
    return { maskedPhone: maskPhone(phone), ...r };
  }

  async edsRegisterComplete(
    dto: { token: string; phone: string; code: string; lang: Lang; acceptedDocuments: Array<{ type: string; version: number }>; fingerprint?: string },
    client: ClientInfo,
    res: Response,
  ) {
    const reg = await this.edsRegistration(dto.token);
    const consents = await this.checkConsents(dto.acceptedDocuments);
    const phoneHash = this.crypto.hash('phone', dto.phone);
    await this.otp.verify({ phoneHash, purpose: 'PHONE_BIND', code: dto.code, actionRef: `eds:${this.crypto.sha256(dto.token).slice(0, 32)}` });
    const certHash = this.crypto.hash('cert', reg.subjectId);
    const userId = await this.tx.run(async (db) => {
      if (await db.personProfile.findUnique({ where: { certSubjectHash: certHash } })) throw new DomainError('IIN_ALREADY_REGISTERED', 409);
      if (await db.phone.findFirst({ where: { phoneHash, isPrimary: true } })) throw new DomainError('PHONE_ALREADY_USED', 409);
      const user = await db.user.create({ data: { lang: dto.lang } });
      await db.personProfile.create({
        data: {
          userId: user.id,
          certSubjectHash: certHash,
          fullName: reg.fullName,
          isResident: false,
          verifiedAt: this.clock.now(),
          kycStatus: 'VERIFIED',
        },
      });
      await db.identityVerification.create({
        data: {
          userId: user.id,
          kind: 'EDS',
          provider: this.eds.name,
          providerRequestId: reg.certSerial + ':' + user.id,
          subjectHash: certHash,
          status: 'VERIFIED',
          resultJson: { fullName: reg.fullName, isResident: false },
          attempts: 1,
          responsesCount: 1,
          completedAt: this.clock.now(),
        },
      });
      await db.phone.create({ data: { userId: user.id, phoneEnc: this.crypto.encrypt(dto.phone), phoneHash, verifiedAt: this.clock.now() } });
      await db.consent.createMany({ data: consents.map((d) => ({ userId: user.id, documentType: d.type, version: d.version, lang: dto.lang, ip: client.ip })) });
      if (dto.fingerprint) await db.knownDevice.create({ data: { userId: user.id, fingerprintHash: this.crypto.sha256(dto.fingerprint) } });
      await this.audit.record(db, { actorUserId: user.id, action: 'USER_REGISTERED_EDS', targetType: 'user', targetId: user.id, ip: client.ip });
      return user.id;
    });
    await this.redis.client.del(`eds:reg:${this.crypto.sha256(dto.token)}`);
    return this.startSession(userId, 'PERSON', dto.fingerprint, client, res, 'LOGIN_EDS');
  }
}
