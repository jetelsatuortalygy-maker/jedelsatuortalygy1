import { Inject, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { authenticator } from 'otplib';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { CryptoService, maskPhone } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { DomainError } from '../../common/errors/domain-error';
import { SessionService } from '../../common/auth/session.service';
import { RateLimitService } from '../../common/redis/rate-limit.service';
import { RedisService } from '../../common/redis/redis.service';
import { SanctionsService } from '../sanctions/sanctions.service';
import { OtpService, DEMO_CODE } from '../auth/otp.service';
import type { ClientInfo } from '../auth/auth.service';

authenticator.options = { window: 1 };

/** Admin sign-in: ИИН → SMS code → TOTP (mandatory). Admin sessions are short (8 h) and separate. */
@Injectable()
export class AdminAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
    private readonly rate: RateLimitService,
    private readonly redis: RedisService,
    private readonly sanctions: SanctionsService,
    private readonly otp: OtpService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** An administrator by ИИН, or (stage 14, «до ТОО») by the main phone of the account. TOTP follows in both cases. */
  private async adminBy(who: { iin?: string; phone?: string }) {
    const include = { phones: { where: { isPrimary: true } }, adminMfa: true } as const;
    let user;
    if (who.iin) {
      const iinHash = this.crypto.hash('iin', who.iin);
      await this.sanctions.assertNotBanned([{ type: 'IIN', hash: iinHash }]);
      user = (
        await this.prisma.personProfile.findUnique({ where: { iinHash }, include: { user: { include } } })
      )?.user;
    } else if (who.phone) {
      const phoneHash = this.crypto.hash('phone', who.phone);
      const phone = await this.prisma.phone.findFirst({ where: { phoneHash, isPrimary: true } });
      if (phone) await this.sanctions.assertNotBanned(await this.sanctions.personSubjects(phone.userId));
      user = phone ? await this.prisma.user.findUnique({ where: { id: phone.userId }, include }) : null;
    }
    if (!user || !user.roles.some((r) => r === 'ADMIN' || r === 'OWNER') || !user.phones[0])
      throw new DomainError('NOT_ADMIN', 403);
    return user;
  }

  private checkIp(ip: string): void {
    const allow = this.env.ADMIN_IP_ALLOWLIST.split(',').map((s) => s.trim()).filter(Boolean);
    if (allow.length && !allow.includes(ip)) throw new DomainError('ADMIN_IP_DENIED', 403);
  }

  async code(who: { iin?: string; phone?: string }, client: ClientInfo) {
    this.checkIp(client.ip);
    await this.rate.consume('admin-login-ip', client.ip, 20, 600);
    const user = await this.adminBy(who);
    const phone = this.crypto.decrypt(user.phones[0].phoneEnc);
    const r = await this.tx.run((db) => this.otp.issue(db, { phone, phoneHash: user.phones[0].phoneHash, purpose: 'ADMIN_LOGIN', lang: user.lang as 'ru' }));
    return { maskedPhone: maskPhone(phone), ...r };
  }

  /** SMS code OK → returns a short MFA token; if TOTP is not set up yet, also an enrollment secret. */
  async verify(who: { iin?: string; phone?: string }, code: string, client: ClientInfo) {
    this.checkIp(client.ip);
    const user = await this.adminBy(who);
    await this.otp.verify({
      phoneHash: user.phones[0].phoneHash,
      purpose: 'ADMIN_LOGIN',
      code,
      allowDemoCode: user.demoAccount,
    });
    const mfaToken = this.crypto.randomToken(32);
    await this.redis.client.set(`mfa:${this.crypto.sha256(mfaToken)}`, user.id, 'EX', 300);
    if (user.adminMfa?.enabledAt) return { mfaToken, enrollment: null };
    let secret: string;
    if (user.adminMfa) secret = this.crypto.decrypt(user.adminMfa.totpSecretEnc);
    else {
      secret = authenticator.generateSecret();
      await this.prisma.adminMfa.create({ data: { userId: user.id, totpSecretEnc: this.crypto.encrypt(secret) } });
    }
    const label = (who.iin ?? who.phone ?? '').slice(-4);
    return { mfaToken, enrollment: { secret, otpauthUrl: authenticator.keyuri(label, 'JSO Admin', secret) } };
  }

  async mfa(mfaToken: string, totp: string, client: ClientInfo, res: Response) {
    const key = `mfa:${this.crypto.sha256(mfaToken)}`;
    const userId = await this.redis.client.get(key);
    if (!userId) throw new DomainError('MFA_REQUIRED', 401);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { adminMfa: true } });
    if (!user.adminMfa) throw new DomainError('MFA_REQUIRED', 401);
    const secret = this.crypto.decrypt(user.adminMfa.totpSecretEnc);
    const demoOk = this.env.APP_MODE === 'demo' && user.demoAccount && totp === DEMO_CODE;
    if (!demoOk && !authenticator.check(totp, secret)) {
      await this.rate.consume('admin-mfa', userId, 5, 900);
      throw new DomainError('MFA_INVALID', 401);
    }
    await this.redis.client.del(key);
    const session = await this.tx.run(async (db) => {
      if (!user.adminMfa!.enabledAt) await db.adminMfa.update({ where: { userId }, data: { enabledAt: new Date() } });
      await this.audit.record(db, { actorUserId: userId, action: 'ADMIN_LOGIN', targetType: 'user', targetId: userId, ip: client.ip });
      return this.sessions.create(db, { userId, kind: 'ADMIN', mfaPassed: true, ip: client.ip, userAgent: client.userAgent });
    });
    this.sessions.setCookies(res, 'ADMIN', session.token, session.csrf, session.expiresAt);
    return { ok: true };
  }
}
