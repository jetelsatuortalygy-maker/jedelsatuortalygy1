import { Body, Controller, Get, HttpCode, Inject, Post, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { DomainError } from '../../common/errors/domain-error';
import { SessionService } from '../../common/auth/session.service';
import { Client } from '../../common/http/client';
import type { ClientInfo } from '../auth/auth.service';
import { MeService } from '../me/me.service';
import { SanctionsService } from '../sanctions/sanctions.service';
import { DEMO_KYC_ACCOUNTS, DEMO_ACCOUNTS } from '../../seed/demo-accounts';

/** Demo panel: SMS inbox and one-click sign-in for seed accounts. Disabled outside APP_MODE=demo. */
@ApiTags('demo')
@Controller('api/v1/demo')
export class DemoController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
    private readonly me: MeService,
    private readonly sanctions: SanctionsService,
  ) {}

  private assertDemo(): void {
    if (this.env.APP_MODE !== 'demo') throw new DomainError('DEMO_ONLY', 404);
  }

  @Get('sms')
  async sms() {
    this.assertDemo();
    const rows = await this.prisma.demoSms.findMany({ orderBy: { createdAt: 'desc' }, take: 50 });
    return rows.map((r) => ({ id: r.id, phone: r.phone, text: r.text, createdAt: r.createdAt }));
  }

  @Get('accounts')
  async accounts() {
    this.assertDemo();
    const out = [];
    for (const a of DEMO_ACCOUNTS) {
      const p = await this.prisma.personProfile.findFirst({
        where: a.iin ? { iinHash: this.crypto.hash('iin', a.iin) } : { certSubjectHash: this.crypto.hash('cert', a.cert!) },
        include: { user: true },
      });
      if (p)
        out.push({
          key: a.key,
          userId: p.userId,
          fullName: p.fullName,
          iin: a.iin ?? null,
          cert: a.cert ?? null,
          phone: a.phone,
          roles: a.roles,
          label: a.label,
          status: p.user.status,
          kycStatus: p.kycStatus,
        });
    }
    // Stage 14: accounts opened by phone (some have no profile yet), found by their number.
    for (const a of DEMO_KYC_ACCOUNTS) {
      const ph = await this.prisma.phone.findFirst({
        where: { phoneHash: this.crypto.hash('phone', a.phone), isPrimary: true },
        include: { user: { include: { person: true } } },
      });
      if (ph) {
        out.push({
          key: a.key,
          userId: ph.userId,
          fullName: ph.user.person?.fullName ?? '',
          iin: a.iin ?? null,
          cert: null,
          phone: a.phone,
          roles: [] as string[],
          label: a.label,
          status: ph.user.status,
          kycStatus: ph.user.person?.kycStatus ?? 'NONE',
        });
      }
    }
    return out;
  }

  /** One-click sign-in (demo only, seed accounts only). `admin: true` opens an admin session (MFA considered passed). */
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Client() client: ClientInfo, @Res({ passthrough: true }) res: Response) {
    this.assertDemo();
    const { userId, admin } = z.object({ userId: z.string().uuid(), admin: z.boolean().default(false) }).parse(body);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.demoAccount) throw new DomainError('NOT_FOUND', 404);
    // The shortcut skips the SMS code, never the sanctions: a banned person gets the same refusal as on a normal sign-in.
    await this.sanctions.assertNotBanned(await this.sanctions.personSubjects(userId));
    if (user.status === 'BANNED') throw new DomainError('ACCOUNT_BANNED', 403, { reason: 'BANNED' });
    if (admin && !user.roles.some((r) => r === 'ADMIN' || r === 'OWNER')) throw new DomainError('NOT_ADMIN', 403);
    const kind = admin ? 'ADMIN' : 'USER';
    const s = await this.tx.run(async (db) => {
      await this.audit.record(db, { actorUserId: userId, action: 'DEMO_QUICK_LOGIN', targetType: 'user', targetId: userId, ip: client.ip, data: { kind } });
      return this.sessions.create(db, { userId, kind, mfaPassed: admin, ip: client.ip, userAgent: client.userAgent });
    });
    this.sessions.setCookies(res, kind, s.token, s.csrf, s.expiresAt);
    return this.me.view(userId, 'PERSON');
  }
}
