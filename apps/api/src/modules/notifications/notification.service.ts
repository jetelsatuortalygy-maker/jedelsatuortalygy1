import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { translate } from '@jso/i18n';
import type { Lang } from '@jso/shared';
import { v7 as uuidv7 } from 'uuid';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import { OutboxRegistry } from '../../common/outbox/outbox.registry';
import { CryptoService } from '../../common/crypto/crypto.service';
import { RealtimeService } from '../../common/realtime/realtime.service';
import { SMS_PROVIDER, type SmsProvider } from '../../providers/sms/sms.port';

export interface NotifyInput {
  userId: string;
  /** Notification type; texts live in i18n `notifications.<type>.title/body` and `sms.<type>`. */
  type: string;
  vars?: Record<string, string | number>;
  dedupeKey: string;
  sms?: boolean;
  lotId?: string;
  dealId?: string;
}

interface SmsPayload {
  phoneEnc?: string; // base64 ciphertext (OTP to a phone not yet bound)
  userId?: string;
  textKey: string;
  vars: Record<string, string | number>;
  secretEnc?: string; // OTP code, encrypted at rest in the outbox
  lang?: Lang;
  dedupeKey: string;
}

/**
 * In-cabinet notifications (always) + SMS for critical events (docs/01 §9). `dedupe_key` prevents
 * duplicates. SMS and realtime pushes go through the outbox, after commit. Texts in 4 languages.
 */
@Injectable()
export class NotificationService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly registry: OutboxRegistry,
    private readonly crypto: CryptoService,
    private readonly realtime: RealtimeService,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
  ) {}

  onModuleInit(): void {
    this.registry.register('sms.send', (p) => this.deliverSms(p as SmsPayload));
    this.registry.register('realtime.user', async (p) => {
      const { userId, event, data } = p as { userId: string; event: string; data: unknown };
      this.realtime.emit(`user:${userId}`, event, { eventId: uuidv7(), type: event, serverTime: new Date().toISOString(), data });
    });
  }

  async notify(db: Db, n: NotifyInput): Promise<void> {
    const vars = n.vars ?? {};
    const created = await db.notification.createMany({
      data: [{ userId: n.userId, type: n.type, payloadJson: vars as Prisma.InputJsonValue, lotId: n.lotId, dealId: n.dealId, dedupeKey: n.dedupeKey }],
      skipDuplicates: true,
    });
    if (created.count === 0) return; // already notified
    await this.outbox.enqueue(db, {
      type: 'realtime.user',
      payload: { userId: n.userId, event: 'notification', data: { type: n.type, vars } },
      dedupeKey: `rt:notif:${n.userId}:${n.dedupeKey}`,
    });
    if (n.sms) {
      await this.outbox.enqueue(db, {
        type: 'sms.send',
        payload: { userId: n.userId, textKey: `sms.${n.type}`, vars, dedupeKey: `sms:${n.userId}:${n.dedupeKey}` } satisfies SmsPayload,
        dedupeKey: `sms:${n.userId}:${n.dedupeKey}`,
      });
    }
  }

  /** Mass notification to all active users (e.g. «Назначено время торгов»), inserted in batches. */
  async notifyAll(db: Db, type: string, vars: Record<string, string | number>, dedupeKey: string, extra: { lotId?: string } = {}): Promise<number> {
    const n = await db.$executeRawUnsafe(
      `INSERT INTO notifications (id, user_id, type, payload_json, lot_id, dedupe_key, created_at)
       SELECT gen_random_uuid(), u.id, $1, $2::jsonb, $3::uuid, $4, now() FROM users u WHERE u.status <> 'BANNED'
       ON CONFLICT (user_id, dedupe_key) DO NOTHING`,
      type,
      JSON.stringify(vars),
      extra.lotId ?? null,
      dedupeKey,
    );
    return n;
  }

  /** Plain SMS to a number that is not (or no longer) the user's primary phone, e.g. the old number after a change. */
  async sendSmsToPhone(db: Db, req: { phone: string; textKey: string; vars?: Record<string, string | number>; lang: Lang; dedupeKey: string }): Promise<void> {
    await this.outbox.enqueue(db, {
      type: 'sms.send',
      payload: { phoneEnc: Buffer.from(this.crypto.encrypt(req.phone)).toString('base64'), textKey: req.textKey, vars: req.vars ?? {}, lang: req.lang, dedupeKey: req.dedupeKey } satisfies SmsPayload,
      dedupeKey: req.dedupeKey,
    });
  }

  /** SMS with a one-time code (encrypted in the outbox, decrypted only by the sender). */
  async sendOtpSms(db: Db, req: { phone: string; code: string; textKey: string; vars?: Record<string, string | number>; lang: Lang; dedupeKey: string }): Promise<void> {
    await this.outbox.enqueue(db, {
      type: 'sms.send',
      payload: {
        phoneEnc: Buffer.from(this.crypto.encrypt(req.phone)).toString('base64'),
        secretEnc: Buffer.from(this.crypto.encrypt(req.code)).toString('base64'),
        textKey: req.textKey,
        vars: req.vars ?? {},
        lang: req.lang,
        dedupeKey: req.dedupeKey,
      } satisfies SmsPayload,
      dedupeKey: req.dedupeKey,
    });
  }

  private async deliverSms(p: SmsPayload): Promise<void> {
    let phone: string | undefined;
    let lang: Lang = p.lang ?? 'ru';
    if (p.phoneEnc) phone = this.crypto.decrypt(Buffer.from(p.phoneEnc, 'base64'));
    else if (p.userId) {
      const user = await this.prisma.user.findUnique({ where: { id: p.userId }, include: { phones: { where: { isPrimary: true } } } });
      if (!user || user.phones.length === 0) return; // nothing to send to
      phone = this.crypto.decrypt(user.phones[0].phoneEnc);
      lang = user.lang as Lang;
    }
    if (!phone) return;
    const vars = { ...p.vars };
    if (p.secretEnc) vars.code = this.crypto.decrypt(Buffer.from(p.secretEnc, 'base64'));
    await this.sms.send({ phone, text: translate(lang, p.textKey, vars), dedupeKey: p.dedupeKey });
  }
}
