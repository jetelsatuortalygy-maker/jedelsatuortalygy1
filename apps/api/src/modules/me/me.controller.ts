import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { actingSubjectSchema, langSchema } from '@jso/shared';
import { Auth, CurrentAuth } from '../../common/auth/auth.decorators';
import type { AuthContext } from '../../common/http/request-context';
import { PrismaService } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { RealtimeService } from '../../common/realtime/realtime.service';
import { SanctionsService } from '../sanctions/sanctions.service';
import { MeService } from './me.service';

@ApiTags('me')
@Controller('api/v1/me')
@Auth()
export class MeController {
  constructor(
    private readonly me: MeService,
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
    private readonly clock: ClockService,
    private readonly sanctions: SanctionsService,
    private readonly realtime: RealtimeService,
  ) {}

  @Get()
  get(@CurrentAuth() auth: AuthContext) {
    return this.me.view(auth.userId, auth.actingSubject);
  }

  @Patch()
  async update(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    const dto = z.object({ lang: langSchema }).parse(body);
    await this.prisma.user.update({ where: { id: auth.userId }, data: { lang: dto.lang } });
    return this.me.view(auth.userId, auth.actingSubject);
  }

  @Get('sessions')
  async sessions(@CurrentAuth() auth: AuthContext) {
    const rows = await this.prisma.session.findMany({
      where: { userId: auth.userId, kind: 'USER', revokedAt: null, expiresAt: { gt: this.clock.now() } },
      orderBy: { lastSeenAt: 'desc' },
    });
    return rows.map((s) => ({ id: s.id, current: s.id === auth.sessionId, ip: s.ip, userAgent: s.userAgent, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt }));
  }

  @Delete('sessions/:id')
  async revoke(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.prisma.session.updateMany({ where: { id, userId: auth.userId, revokedAt: null }, data: { revokedAt: this.clock.now() } });
    if (r.count === 0) throw new DomainError('NOT_FOUND', 404);
    return { ok: true };
  }

  /** «Выйти на всех устройствах»: session_version++ revokes every session including sockets; a new one is not issued. */
  @Post('sessions/revoke-all')
  @HttpCode(200)
  async revokeAll(@CurrentAuth() auth: AuthContext) {
    await this.tx.run(async (db) => {
      await db.user.update({ where: { id: auth.userId }, data: { sessionVersion: { increment: 1 } } });
      await db.session.updateMany({ where: { userId: auth.userId, revokedAt: null, kind: 'USER' }, data: { revokedAt: this.clock.now() } });
      await this.audit.record(db, { actorUserId: auth.userId, action: 'SESSIONS_REVOKED_ALL', targetType: 'user', targetId: auth.userId });
    });
    this.realtime.disconnectUser(auth.userId);
    return { ok: true };
  }

  /** Choose «действую как: физлицо / ТОО». Only ACTIVE memberships of non-banned companies. */
  @Post('acting-subject')
  @HttpCode(200)
  async actingSubject(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    const { subject } = actingSubjectSchema.parse(body);
    if (subject !== 'PERSON') {
      const m = await this.prisma.organizationMember.findUnique({ where: { orgId_userId: { orgId: subject, userId: auth.userId } }, include: { org: true } });
      const now = this.clock.now();
      // A company added without Smart Bridge waits for the administrator's check of its document (stage 14).
      if (m && m.status === 'PENDING_REVIEW' && m.org.verificationStatus !== 'VERIFIED')
        throw new DomainError('ORG_NOT_VERIFIED', 403);
      if (!m || m.status !== 'ACTIVE' || (m.validUntil && m.validUntil <= now))
        throw new DomainError('ORG_NOT_MEMBER', 403);
      await this.sanctions.assertNotBanned([{ type: 'BIN', hash: m.org.binHash }]);
    }
    await this.tx.run(async (db) => {
      await db.session.update({ where: { id: auth.sessionId }, data: { actingSubject: subject } });
      await this.audit.record(db, { actorUserId: auth.userId, actingSubject: subject, action: 'ACTING_SUBJECT_CHANGED', targetType: 'session', targetId: auth.sessionId });
    });
    return this.me.view(auth.userId, subject);
  }

  /** Masked phone + flag whether a full value can be revealed (never sent in clear by default). */
  @Get('phone')
  async phone(@CurrentAuth() auth: AuthContext) {
    const p = await this.prisma.phone.findFirst({ where: { userId: auth.userId, isPrimary: true } });
    return { maskedPhone: p ? this.crypto.decrypt(p.phoneEnc).replace(/^(\+\d{4})\d+(\d{2})$/, '$1*****$2') : null };
  }
}
