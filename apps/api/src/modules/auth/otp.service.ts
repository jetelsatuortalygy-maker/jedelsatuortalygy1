import { Inject, Injectable } from '@nestjs/common';
import { createHmac, randomInt } from 'node:crypto';
import type { Lang } from '@jso/shared';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { SettingsService } from '../../common/settings/settings.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { NotificationService } from '../notifications/notification.service';

export type OtpPurpose = 'LOGIN' | 'CONFIRM_ACTION' | 'PHONE_BIND' | 'ADMIN_LOGIN';

/** Universal demo code (docs/05, A6): only for seed accounts and only when APP_MODE=demo. */
export const DEMO_CODE = '000000';

/**
 * One-time SMS codes (docs/01 §8): 6 digits, 5 min TTL, single use, stored as HMAC, max 5 attempts then
 * a 15-minute lock, at most one SMS per 60 s per phone and purpose.
 */
@Injectable()
export class OtpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly settings: SettingsService,
    private readonly crypto: CryptoService,
    private readonly notifications: NotificationService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private hashCode(id: string, code: string): string {
    return createHmac('sha256', this.env.SESSION_SECRET).update(`${id}:${code}`).digest('hex');
  }

  private async assertNotLocked(db: Db, phoneHash: string, purpose: OtpPurpose): Promise<void> {
    const lock = await db.otpLock.findUnique({ where: { phoneHash_purpose: { phoneHash, purpose } } });
    if (lock && lock.lockedUntil > this.clock.now()) {
      throw new DomainError('OTP_LOCKED', 429, { until: lock.lockedUntil.toISOString() });
    }
  }

  /** Issues a code and queues the SMS (after commit). Returns the resend delay. */
  async issue(
    db: Db,
    req: { phone: string; phoneHash: string; purpose: OtpPurpose; lang: Lang; actionRef?: string; textKey?: string; vars?: Record<string, string | number> },
  ): Promise<{ resendAfterSec: number; ttlSec: number }> {
    const cfg = await this.settings.get('otp', db);
    await this.assertNotLocked(db, req.phoneHash, req.purpose);
    const now = this.clock.now();
    const last = await db.otpCode.findFirst({ where: { phoneHash: req.phoneHash, purpose: req.purpose }, orderBy: { createdAt: 'desc' } });
    if (last) {
      const waited = (now.getTime() - last.createdAt.getTime()) / 1000;
      if (waited < cfg.resendSeconds) throw new DomainError('OTP_TOO_SOON', 429, { seconds: Math.ceil(cfg.resendSeconds - waited) });
    }
    const code = String(randomInt(0, 10 ** cfg.length)).padStart(cfg.length, '0');
    const row = await db.otpCode.create({
      data: { phoneHash: req.phoneHash, purpose: req.purpose, codeHash: 'pending', expiresAt: new Date(now.getTime() + cfg.ttlSeconds * 1000), actionRef: req.actionRef, createdAt: now },
    });
    await db.otpCode.update({ where: { id: row.id }, data: { codeHash: this.hashCode(row.id, code) } });
    await this.notifications.sendOtpSms(db, {
      phone: req.phone,
      code,
      textKey: req.textKey ?? `sms.OTP_${req.purpose}`,
      vars: req.vars,
      lang: req.lang,
      dedupeKey: `otp:${row.id}`,
    });
    return { resendAfterSec: cfg.resendSeconds, ttlSec: cfg.ttlSeconds };
  }

  /**
   * Verifies and consumes a code. Wrong code → attempts+1 (OTP_INVALID with attempts left); the 5th
   * failure locks the phone for this purpose. Expired/used → OTP_EXPIRED.
   * Runs in its own committed transaction so failed attempts are counted even if the caller rolls back.
   */
  async verify(req: {
    phoneHash: string;
    purpose: OtpPurpose;
    code: string;
    actionRef?: string;
    allowDemoCode?: boolean;
  }): Promise<{ otpId: string | null }> {
    const cfg = await this.settings.get('otp');
    const result = await this.prisma.$transaction(async (db) => {
      await this.assertNotLocked(db, req.phoneHash, req.purpose);
      const now = this.clock.now();
      const rows = await db.$queryRawUnsafe<Array<{ id: string; code_hash: string; expires_at: Date; attempts: number; consumed_at: Date | null; action_ref: string | null }>>(
        `SELECT id, code_hash, expires_at, attempts, consumed_at, action_ref FROM otp_codes
         WHERE phone_hash = $1 AND purpose = $2 ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        req.phoneHash,
        req.purpose,
      );
      const otp = rows[0];
      const demoOk = req.allowDemoCode && this.env.APP_MODE === 'demo' && req.code === DEMO_CODE;
      if (demoOk) {
        if (otp && !otp.consumed_at)
          await db.otpCode.update({ where: { id: otp.id }, data: { consumedAt: now } });
        return { ok: otp?.id ?? null };
      }
      if (!otp || otp.consumed_at || otp.expires_at <= now) return 'expired' as const;
      if (req.actionRef !== undefined && otp.action_ref !== req.actionRef) return 'expired' as const;
      if (!this.crypto.safeEqual(this.hashCode(otp.id, req.code), otp.code_hash)) {
        const attempts = otp.attempts + 1;
        await db.otpCode.update({ where: { id: otp.id }, data: { attempts } });
        if (attempts >= cfg.maxAttempts) {
          const lockedUntil = new Date(now.getTime() + cfg.lockMinutes * 60_000);
          await db.otpLock.upsert({
            where: { phoneHash_purpose: { phoneHash: req.phoneHash, purpose: req.purpose } },
            create: { phoneHash: req.phoneHash, purpose: req.purpose, lockedUntil },
            update: { lockedUntil },
          });
          await db.otpCode.update({ where: { id: otp.id }, data: { consumedAt: now } });
          return 'locked' as const;
        }
        return { left: cfg.maxAttempts - attempts };
      }
      await db.otpCode.update({ where: { id: otp.id }, data: { consumedAt: now } });
      return { ok: otp.id };
    });
    // The id of the consumed code is the proof of a consent given by entering it (D22).
    if (typeof result === 'object' && 'ok' in result) return { otpId: result.ok ?? null };
    if (result === 'expired') throw new DomainError('OTP_EXPIRED', 400);
    if (result === 'locked') throw new DomainError('OTP_LOCKED', 429);
    throw new DomainError('OTP_INVALID', 400, { left: result.left });
  }
}
