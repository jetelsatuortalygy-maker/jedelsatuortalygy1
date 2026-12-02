import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildOpenApi } from '../src/bootstrap';
import { grantFirstOwner } from '../src/cli/owner';
import { CryptoService } from '../src/common/crypto/crypto.service';
import { seedDemoUsers } from '../src/seed/demo-users';
import { OpsMetricsService, WORKER_HEARTBEAT_KEY } from '../src/modules/health/ops-metrics.service';
import { RedisService } from '../src/common/redis/redis.service';
import { WalletJobs } from '../src/modules/wallet/wallet.module';
import { createTestApp, flushRedis, resetDb, type TestCtx } from './helpers';

/** Value of one metric line from the Prometheus text format. */
function metric(text: string, name: string): number | undefined {
  const line = text.split('\n').find((l) => l.startsWith(`${name} `) || l.startsWith(`${name}{`));
  return line === undefined ? undefined : Number(line.slice(line.lastIndexOf(' ') + 1));
}

describe('stage 8: operations', () => {
  let ctx: TestCtx;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx);
    await flushRedis(ctx);
  });

  it('docs/openapi.json matches the API (regenerate with `pnpm --filter api build && pnpm --filter api openapi`)', () => {
    const committed: unknown = JSON.parse(readFileSync(resolve(__dirname, '../../../docs/openapi.json'), 'utf8'));
    expect(JSON.parse(JSON.stringify(buildOpenApi(ctx.app)))).toEqual(committed);
  });

  it('/metrics reports the outbox queue, the last ledger reconciliation and the worker heartbeat', async () => {
    const scrape = async () => {
      await new Promise((r) => setTimeout(r, 5_100)); // the snapshot is cached for 5 seconds
      return (await request(ctx.http).get('/metrics').expect(200)).text;
    };
    await ctx.get(RedisService).client.del(WORKER_HEARTBEAT_KEY); // left by a worker that ran on this Redis earlier
    let text = (await request(ctx.http).get('/metrics').expect(200)).text;
    expect(text).toMatch(/jso_app_info\{version="[^"]+",mode="demo"\} 1/);
    expect(metric(text, 'jso_outbox_pending')).toBe(0);
    expect(metric(text, 'jso_outbox_dead')).toBe(0);
    expect(metric(text, 'jso_ledger_reconciliation_ok')).toBe(-1); // never ran
    expect(metric(text, 'jso_worker_heartbeat_age_seconds')).toBe(-1); // no worker yet

    // A due event waiting 10 minutes, one dead letter, a reconciliation and a heartbeat.
    await ctx.prisma.outboxEvent.createMany({
      data: [
        { type: 'TEST', payload: {}, dedupeKey: 'ops-1', createdAt: new Date(Date.now() - 600_000), nextAttemptAt: new Date(Date.now() - 600_000) },
        { type: 'TEST', payload: {}, dedupeKey: 'ops-2', status: 'DEAD', attempts: 10 },
      ],
    });
    expect(await ctx.get(WalletJobs).dailyReconciliation(true)).toBe(true);
    await ctx.get(OpsMetricsService).heartbeat();

    text = await scrape();
    expect(metric(text, 'jso_outbox_pending')).toBe(1);
    expect(metric(text, 'jso_outbox_dead')).toBe(1);
    expect(metric(text, 'jso_outbox_oldest_pending_seconds')).toBeGreaterThanOrEqual(600);
    expect(metric(text, 'jso_ledger_reconciliation_ok')).toBe(1);
    expect(metric(text, 'jso_ledger_reconciliation_age_seconds')).toBeLessThan(60);
    expect(metric(text, 'jso_worker_heartbeat_age_seconds')).toBeLessThan(60);
    // Business metrics never carry personal data.
    expect(text).not.toMatch(/\b\d{12}\b|\+7\d{10}/);
  });

  it('a fresh production installation gets exactly one first owner from the console', async () => {
    const ids = await seedDemoUsers(ctx.prisma, ctx.get(CryptoService));
    const crypto = ctx.get(CryptoService);
    // A production database has no owner yet.
    for (const u of await ctx.prisma.user.findMany({ where: { roles: { has: 'OWNER' } } })) {
      await ctx.prisma.user.update({ where: { id: u.id }, data: { roles: u.roles.filter((r) => r !== 'OWNER') } });
    }
    expect(await grantFirstOwner(ctx.prisma, crypto, '930909300006')).toEqual({ ok: false, reason: 'INVALID_IIN' });
    expect(await grantFirstOwner(ctx.prisma, crypto, '960101300008')).toEqual({ ok: false, reason: 'NOT_REGISTERED' });

    const before = await ctx.prisma.user.findUniqueOrThrow({ where: { id: ids.buyer1 } });
    const [a, b] = await Promise.all([
      grantFirstOwner(ctx.prisma, crypto, '930909300005'), // buyer1
      grantFirstOwner(ctx.prisma, crypto, '880808400000'), // seller, at the same moment
    ]);
    expect([a, b].filter((r) => r.ok)).toHaveLength(1);
    expect([a, b].filter((r) => !r.ok)).toEqual([{ ok: false, reason: 'OWNER_EXISTS' }]);
    const owners = await ctx.prisma.user.findMany({ where: { roles: { has: 'OWNER' } } });
    expect(owners).toHaveLength(1);
    expect(owners[0].roles).toEqual(expect.arrayContaining(['OWNER', 'ADMIN']));
    if (owners[0].id === ids.buyer1) expect(owners[0].sessionVersion).toBe(before.sessionVersion + 1);
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'OWNER_BOOTSTRAPPED', targetId: owners[0].id } })).toBe(1);
  });
});
