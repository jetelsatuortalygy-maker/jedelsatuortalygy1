import { randomUUID } from 'node:crypto';
import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/db/prisma.service';
import { installBigIntJson } from '../src/common/http/json';
import { seedFoundation } from '../src/seed/foundation';
import { applyMvpRules } from '../src/seed/rules';
import { ClockService } from '../src/common/clock/clock.service';
import { SettingsService } from '../src/common/settings/settings.service';

export interface TestCtx {
  app: INestApplication;
  prisma: PrismaService;
  clock: ClockService;
  http: ReturnType<INestApplication['getHttpServer']>;
  get<T>(token: Type<T> | string | symbol): T;
  close(): Promise<void>;
}

export async function createTestApp(
  extra: { controllers?: Type<unknown>[]; providers?: Type<unknown>[] } = {},
): Promise<TestCtx> {
  installBigIntJson();
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers: extra.controllers ?? [],
    providers: extra.providers ?? [],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    logger: process.env.TEST_LOG ? ['error'] : false,
    rawBody: true,
  });
  app.set('trust proxy', 1);
  app.use(cookieParser());
  await app.init();
  const prisma = app.get(PrismaService);
  return {
    app,
    prisma,
    clock: app.get(ClockService),
    http: app.getHttpServer(),
    get: <T>(t: Type<T> | string | symbol) => app.get<T>(t as Type<T>),
    close: () => app.close(),
  };
}

/**
 * Wipes all business data (TRUNCATE bypasses append-only row triggers) and re-seeds foundation rows. The suites
 * written before stage 16 run on the MVP rules (10% deposit, cancellation without a quorum, 5 days for the deal);
 * `{ rules: 'current' }` keeps the «до ТОО» defaults (docs/09 §3).
 */
export async function resetDb(ctx: TestCtx, o: { rules?: 'mvp' | 'current' } = {}): Promise<void> {
  const tables = await ctx.prisma.$queryRawUnsafe<Array<{ tablename: string }>>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
  );
  await ctx.prisma.$executeRawUnsafe(
    `TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`,
  );
  await seedFoundation(ctx.prisma);
  if ((o.rules ?? 'mvp') === 'mvp') await applyMvpRules(ctx.prisma);
  ctx.app.get(SettingsService).invalidate();
  ctx.clock.reset();
}

// ─────────── stage 2 helpers ───────────
import request from 'supertest';
import { CryptoService } from '../src/common/crypto/crypto.service';
import { seedDemoLots } from '../src/seed/demo-lots';
import { seedDemoWallet } from '../src/seed/demo-wallet';
import { OutboxWorker } from '../src/common/outbox/outbox.worker';
import { seedDemoUsers } from '../src/seed/demo-users';
import { RedisService } from '../src/common/redis/redis.service';

export async function seedDemo(ctx: TestCtx): Promise<Record<string, string>> {
  const ids = await seedDemoUsers(ctx.prisma, ctx.get(CryptoService));
  await seedDemoLots(ctx.prisma, ids);
  await seedDemoWallet(ctx.prisma, ids);
  return ids;
}

export async function drain(ctx: TestCtx): Promise<void> {
  await ctx.get(OutboxWorker).drain();
}

/** Clears rate-limit counters and EDS/MFA tokens between tests. */
export async function flushRedis(ctx: TestCtx): Promise<void> {
  const r = ctx.get(RedisService).client;
  const keys = await r.keys('rl:*');
  if (keys.length) await r.del(...keys);
}

/** Last SMS code sent to a phone (demo SMS inbox). */
export async function lastCode(ctx: TestCtx, phone: string): Promise<string> {
  await drain(ctx);
  const sms = await ctx.prisma.demoSms.findFirst({ where: { phone }, orderBy: { createdAt: 'desc' } });
  const m = sms?.text.match(/\b(\d{6})\b/);
  if (!m) throw new Error(`no code for ${phone}`);
  return m[1];
}

export interface Agent {
  agent: ReturnType<typeof request.agent>;
  csrf: () => string;
  post: (url: string, body?: unknown, headers?: Record<string, string>) => request.Test;
  get: (url: string) => request.Test;
  del: (url: string) => request.Test;
  put: (url: string, body?: unknown) => request.Test;
  patch: (url: string, body?: unknown) => request.Test;
}

/** Supertest agent that keeps cookies and sends the CSRF header automatically. */
export function agentFor(ctx: TestCtx, kind: 'USER' | 'ADMIN' = 'USER'): Agent {
  const agent = request.agent(ctx.http);
  const cookieName = kind === 'USER' ? 'jso_csrf' : 'jso_admin_csrf';
  const csrf = () => {
    const jar = (
      agent as unknown as { jar: { getCookie: (n: string, o: unknown) => { value: string } | undefined } }
    ).jar;
    return (
      jar.getCookie(cookieName, { domain: '127.0.0.1', path: '/', secure: false, script: false })?.value ?? ''
    );
  };
  return {
    agent,
    csrf,
    post: (url, body, headers = {}) =>
      agent
        .post(url)
        .set({ 'X-CSRF-Token': csrf(), ...headers })
        .send((body ?? {}) as object),
    get: (url) => agent.get(url),
    del: (url) => agent.delete(url).set('X-CSRF-Token', csrf()),
    put: (url, body) =>
      agent
        .put(url)
        .set('X-CSRF-Token', csrf())
        .send((body ?? {}) as object),
    patch: (url, body) =>
      agent
        .patch(url)
        .set('X-CSRF-Token', csrf())
        .send((body ?? {}) as object),
  };
}

export async function loginAs(
  ctx: TestCtx,
  identifier: string,
  phone: string,
  fingerprint = 'fp-test-device-1',
): Promise<Agent> {
  const a = agentFor(ctx);
  await a.post('/api/v1/auth/code', { identifier }).expect(200);
  const code = await lastCode(ctx, phone);
  await a.post('/api/v1/auth/verify', { identifier, code, fingerprint }).expect(200);
  return a;
}

export async function adminLogin(ctx: TestCtx, iin: string): Promise<Agent> {
  const a = agentFor(ctx, 'ADMIN');
  await a.post('/api/v1/admin/auth/code', { iin }).expect(200);
  const v = await a.post('/api/v1/admin/auth/verify', { iin, code: '000000' }).expect(200);
  await a.post('/api/v1/admin/auth/mfa', { mfaToken: v.body.mfaToken, totp: '000000' }).expect(200);
  return a;
}

/**
 * Pays the seller's entry fee of a draft through the payment simulator (docs/08 §2) — the fast way for tests that
 * need a lot in moderation. The fee is never switched off globally in tests. Returns the payment id (null: waived).
 */
export async function payListingFee(seller: Agent, lotId: string): Promise<string | null> {
  const r = await seller.post(`/api/v1/lots/${lotId}/listing-fee/pay`, {}, { 'Idempotency-Key': randomUUID() }).expect(200);
  if (!r.body.redirectUrl) return null;
  const simId = String(r.body.redirectUrl).split('/').pop();
  await seller.post(`/api/v1/demo/pay/${simId}`, { action: 'success' }).expect(200);
  return r.body.paymentId as string;
}

// ─────────── stage 11 helpers ───────────
import { DEFAULT_AUCTION_SETTINGS } from '@jso/shared';
import type { Prisma } from '@prisma/client';

/**
 * The MVP set-up of one test file (guide §9): applications stop at the start, no descent, quorum 1. Production
 * defaults stay as they are; a file opts in by calling this after `resetDb` (the settings live in the database).
 */
export async function mvpSettings(ctx: TestCtx): Promise<void> {
  await ctx.app.get(SettingsService).set(ctx.prisma, 'auction', { ...DEFAULT_AUCTION_SETTINGS, quorumMin: 1, dutchEnabled: false }, null);
}

/**
 * Turns a seeded auction into an MVP one for the file's scenario: the session starts at `startsAt` (default — in one
 * second), applications stop at the start, no descent, quorum 1.
 */
export async function mvpAuction(
  ctx: TestCtx,
  auctionId: string,
  o: { startsAt?: Date; windowMs?: number; data?: Prisma.AuctionUpdateInput } = {},
): Promise<{ startsAt: Date; firstBidDeadlineAt: Date }> {
  const startsAt = o.startsAt ?? new Date(ctx.clock.now().getTime() + 1000);
  const firstBidDeadlineAt = new Date(startsAt.getTime() + (o.windowMs ?? 30 * 60_000));
  await ctx.prisma.auction.update({
    where: { id: auctionId },
    data: { status: 'SCHEDULED', startsAt, firstBidDeadlineAt, admissionClosesAt: startsAt, dutchStartsAt: null, dutchSteps: null, quorumMin: 1, ...o.data },
  });
  return { startsAt, firstBidDeadlineAt };
}
