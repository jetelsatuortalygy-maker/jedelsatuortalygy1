import type { PrismaService } from '../../common/db/prisma.service';
import type { SmsProvider } from './sms.port';

/** Mobizon simulator: nothing leaves the server; messages land in `demo_sms_outbox` (SMS inbox in the demo panel). */
export class SmsSimulator implements SmsProvider {
  readonly name = 'simulator';
  constructor(private readonly prisma: PrismaService) {}

  async send(req: { phone: string; text: string; dedupeKey: string }): Promise<{ providerMessageId: string }> {
    const row = await this.prisma.demoSms.upsert({
      where: { dedupeKey: req.dedupeKey },
      create: { phone: req.phone, text: req.text, dedupeKey: req.dedupeKey },
      update: {},
    });
    return { providerMessageId: `sim-${row.id}` };
  }
}
