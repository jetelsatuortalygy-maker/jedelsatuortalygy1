import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService } from '../db/prisma.service';
import { CryptoService } from '../crypto/crypto.service';
import { ClockService } from '../clock/clock.service';
import { DomainError } from '../errors/domain-error';
import { clientIp, type AppRequest } from '../http/request-context';
import { AUTH_KEY, type AuthRequirement } from './auth.decorators';
import { COOKIES, type SessionKind } from './cookies';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Global guard. Identifies the caller from the session cookie on every request (optional auth) and
 * enforces @Auth/@AdminAuth: session valid and not revoked, `session_version` matches (ban/logout-all
 * revokes instantly), CSRF double-submit for mutations, account not banned/frozen, admin MFA + roles + IP allowlist.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly clock: ClockService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const need = this.reflector.getAllAndOverride<AuthRequirement | undefined>(AUTH_KEY, [ctx.getHandler(), ctx.getClass()]);
    const kind: SessionKind = need?.admin || req.path.startsWith('/api/v1/admin/') ? 'ADMIN' : 'USER';
    const token = req.cookies?.[COOKIES[kind].sid] as string | undefined;

    if (token) await this.identify(req, token, kind, !!need);
    if (!need) return true;
    if (!req.auth) throw new DomainError('UNAUTHENTICATED', 401);

    if (MUTATING.has(req.method)) {
      const header = req.header('x-csrf-token') ?? '';
      const session = await this.prisma.session.findUnique({ where: { id: req.auth.sessionId }, select: { csrfHash: true } });
      if (!header || !session || !this.crypto.safeEqual(this.crypto.sha256(header), session.csrfHash)) {
        throw new DomainError('CSRF_INVALID', 403);
      }
    }

    if (need.admin) {
      if (req.auth.kind !== 'ADMIN' || !req.auth.mfaPassed) throw new DomainError('UNAUTHENTICATED', 401);
      const allow = this.env.ADMIN_IP_ALLOWLIST.split(',').map((s) => s.trim()).filter(Boolean);
      if (allow.length && !allow.includes(clientIp(req))) throw new DomainError('ADMIN_IP_DENIED', 403);
    }
    if (need.roles?.length && !need.roles.some((r) => req.auth!.roles.includes(r))) throw new DomainError('NOT_ADMIN', 403);
    if (need.notFrozen) {
      const user = await this.prisma.user.findUniqueOrThrow({ where: { id: req.auth.userId }, select: { status: true, frozenReason: true } });
      if (user.status === 'FROZEN') throw new DomainError('ACCOUNT_FROZEN', 403, { reason: user.frozenReason ?? '' });
    }
    return true;
  }

  private async identify(req: AppRequest, token: string, kind: SessionKind, strict: boolean): Promise<void> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: this.crypto.sha256(token) },
      include: { user: { select: { id: true, status: true, sessionVersion: true, roles: true } } },
    });
    const now = this.clock.now();
    if (!session || session.kind !== kind || session.revokedAt || session.expiresAt <= now) return;
    if (session.sessionVersion !== session.user.sessionVersion) {
      if (strict) throw new DomainError('UNAUTHENTICATED', 401, { reason: 'SESSION_REVOKED' });
      return;
    }
    if (session.user.status === 'BANNED') {
      if (strict) throw new DomainError('ACCOUNT_BANNED', 403, { reason: 'BANNED' });
      return;
    }
    req.auth = {
      userId: session.userId,
      sessionId: session.id,
      kind: session.kind as SessionKind,
      roles: session.user.roles,
      actingSubject: session.actingSubject,
      mfaPassed: session.mfaPassed,
    };
    if (now.getTime() - session.lastSeenAt.getTime() > 60_000) {
      await this.prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: now } }).catch(() => undefined);
    }
  }
}
