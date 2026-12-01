import { Inject, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { CryptoService } from '../crypto/crypto.service';
import type { Db } from '../db/prisma.service';
import { ClockService } from '../clock/clock.service';
import { COOKIES, type SessionKind } from './cookies';

export interface NewSession {
  userId: string;
  kind: SessionKind;
  actingSubject?: string;
  mfaPassed?: boolean;
  fingerprint?: string;
  ip?: string;
  userAgent?: string;
}

/** Opaque session tokens in httpOnly cookies; DB stores only hashes (docs/02 «Авторизация»). */
@Injectable()
export class SessionService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly crypto: CryptoService,
    private readonly clock: ClockService,
  ) {}

  async create(db: Db, s: NewSession): Promise<{ id: string; token: string; csrf: string; expiresAt: Date }> {
    const user = await db.user.findUniqueOrThrow({ where: { id: s.userId }, select: { sessionVersion: true } });
    const token = this.crypto.randomToken(32);
    const csrf = this.crypto.randomToken(24);
    const ttlMs = s.kind === 'ADMIN' ? this.env.ADMIN_SESSION_HOURS * 3600_000 : this.env.USER_SESSION_DAYS * 86400_000;
    const expiresAt = new Date(this.clock.now().getTime() + ttlMs);
    const row = await db.session.create({
      data: {
        userId: s.userId,
        tokenHash: this.crypto.sha256(token),
        csrfHash: this.crypto.sha256(csrf),
        sessionVersion: user.sessionVersion,
        kind: s.kind,
        mfaPassed: s.mfaPassed ?? false,
        actingSubject: s.actingSubject ?? 'PERSON',
        deviceFingerprint: s.fingerprint ? this.crypto.sha256(s.fingerprint) : null,
        ip: s.ip,
        userAgent: s.userAgent?.slice(0, 300),
        expiresAt,
      },
    });
    return { id: row.id, token, csrf, expiresAt };
  }

  setCookies(res: Response, kind: SessionKind, token: string, csrf: string, expiresAt: Date): void {
    const base = { secure: this.env.COOKIE_SECURE, sameSite: 'lax' as const, path: '/', expires: expiresAt };
    res.cookie(COOKIES[kind].sid, token, { ...base, httpOnly: true });
    res.cookie(COOKIES[kind].csrf, csrf, { ...base, httpOnly: false });
  }

  clearCookies(res: Response, kind: SessionKind): void {
    res.clearCookie(COOKIES[kind].sid, { path: '/' });
    res.clearCookie(COOKIES[kind].csrf, { path: '/' });
  }
}
