import { Injectable } from '@nestjs/common';
import { payoutBlockUntil, type Lang } from '@jso/shared';
import { PrismaService } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { CryptoService, maskPhone } from '../../common/crypto/crypto.service';
import { SettingsService } from '../../common/settings/settings.service';
import { DomainError } from '../../common/errors/domain-error';
import { NotificationService } from '../notifications/notification.service';
import { OtpService } from '../auth/otp.service';
import { ConfirmationService } from '../deals/confirmation.service';

interface Actor {
  userId: string;
  ip: string;
}

const STEP = 'CHANGE_PHONE_NEW';

/**
 * Phone change (docs/06 §2–§3): a code to the old number proves the owner, a code to the new number proves the
 * number. After the change withdrawals are closed for 24 hours and the old number gets an SMS about it.
 */
@Injectable()
export class PhoneChangeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly crypto: CryptoService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationService,
    private readonly otp: OtpService,
    private readonly confirmations: ConfirmationService,
  ) {}

  /** Step 1: code to the current phone. */
  requestCode(userId: string) {
    return this.confirmations.request(userId, 'CHANGE_PHONE', userId, { textKey: 'sms.OTP_CHANGE_PHONE' });
  }

  private ref(userId: string): string {
    return `phone-change:${userId}`;
  }

  /** Step 2: the old phone's code is checked, a code goes to the new number. */
  async start(actor: Actor, newPhone: string, code: string) {
    const phoneHash = this.crypto.hash('phone', newPhone);
    if (await this.prisma.phone.findFirst({ where: { phoneHash, isPrimary: true } })) throw new DomainError('PHONE_ALREADY_USED', 409);
    await this.confirmations.consume(actor.userId, 'CHANGE_PHONE', actor.userId, code);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.userId } });
    const r = await this.tx.run(async (db) => {
      const issued = await this.otp.issue(db, { phone: newPhone, phoneHash, purpose: 'PHONE_BIND', lang: user.lang as Lang, actionRef: this.ref(actor.userId) });
      await db.confirmation.updateMany({ where: { userId: actor.userId, action: STEP, usedAt: null }, data: { usedAt: this.clock.now() } });
      await db.confirmation.create({ data: { userId: actor.userId, action: STEP, actionRef: phoneHash, expiresAt: new Date(this.clock.now().getTime() + issued.ttlSec * 1000) } });
      await this.audit.record(db, { actorUserId: actor.userId, action: 'PHONE_CHANGE_STARTED', targetType: 'user', targetId: actor.userId, ip: actor.ip });
      return issued;
    });
    return { maskedPhone: maskPhone(newPhone), ...r };
  }

  /** Step 3: the new number's code. The number becomes the primary one; the old one stays in history. */
  async complete(actor: Actor, newPhone: string, code: string) {
    const phoneHash = this.crypto.hash('phone', newPhone);
    const now = this.clock.now();
    const step = await this.prisma.confirmation.findFirst({ where: { userId: actor.userId, action: STEP, actionRef: phoneHash, usedAt: null, expiresAt: { gt: now } } });
    if (!step) throw new DomainError('PHONE_CHANGE_NOT_STARTED', 409);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.userId } });
    await this.otp.verify({ phoneHash, purpose: 'PHONE_BIND', code, actionRef: this.ref(actor.userId), allowDemoCode: user.demoAccount });
    const cfg = await this.settings.get('security');
    return this.tx.run(async (db) => {
      await db.$queryRaw`SELECT id FROM users WHERE id = ${actor.userId}::uuid FOR UPDATE`;
      const fresh = await db.user.findUniqueOrThrow({ where: { id: actor.userId }, include: { phones: { where: { isPrimary: true } } } });
      if (await db.phone.findFirst({ where: { phoneHash, isPrimary: true } })) throw new DomainError('PHONE_ALREADY_USED', 409);
      const used = await db.confirmation.updateMany({ where: { id: step.id, usedAt: null }, data: { usedAt: now } });
      if (used.count !== 1) throw new DomainError('PHONE_CHANGE_NOT_STARTED', 409);
      const old = fresh.phones[0];
      await db.phone.updateMany({ where: { userId: actor.userId, isPrimary: true }, data: { isPrimary: false } });
      await db.phone.create({ data: { userId: actor.userId, phoneEnc: this.crypto.encrypt(newPhone), phoneHash, verifiedAt: now } });
      const until = payoutBlockUntil(fresh.payoutBlockedUntil, now, cfg.withdrawCooldownHours);
      await db.user.update({ where: { id: actor.userId }, data: { payoutBlockedUntil: until, payoutBlockedReason: 'PHONE_CHANGED' } });
      await this.audit.record(db, {
        actorUserId: actor.userId,
        action: 'PHONE_CHANGED',
        targetType: 'user',
        targetId: actor.userId,
        ip: actor.ip,
        data: { newPhone: maskPhone(newPhone), payoutBlockedUntil: until?.toISOString() ?? null },
      });
      await this.notifications.notify(db, { userId: actor.userId, type: 'PHONE_CHANGED', vars: { phone: maskPhone(newPhone), hours: cfg.withdrawCooldownHours }, dedupeKey: `phone-changed:${step.id}` });
      // The previous owner of the access must learn about the change even if the account was taken over.
      if (old) {
        await this.notifications.sendSmsToPhone(db, {
          phone: this.crypto.decrypt(old.phoneEnc),
          textKey: 'sms.PHONE_CHANGED_OLD',
          vars: { phone: maskPhone(newPhone) },
          lang: fresh.lang as Lang,
          dedupeKey: `phone-changed-old:${step.id}`,
        });
      }
      return { maskedPhone: maskPhone(newPhone), blockedUntil: until };
    });
  }
}
