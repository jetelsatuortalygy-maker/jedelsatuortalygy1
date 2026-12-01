import { Body, Controller, Post } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Idempotent } from '../src/common/idempotency/idempotent.decorator';
import { DomainError } from '../src/common/errors/domain-error';
import { OutboxService } from '../src/common/outbox/outbox.service';
import { OutboxRegistry } from '../src/common/outbox/outbox.registry';
import { OUTBOX_MAX_ATTEMPTS, OutboxWorker } from '../src/common/outbox/outbox.worker';
import { AuditService } from '../src/common/audit/audit.service';
import { TxService } from '../src/common/db/tx.service';
import { createTestApp, resetDb, type TestCtx } from './helpers';

let counter = 0;

@Controller('test')
class TestController {
  @Post('counter')
  @Idempotent()
  inc(@Body() body: { by?: number }) {
    counter += body.by ?? 1;
    return { counter };
  }

  @Post('fail')
  @Idempotent()
  fail() {
    counter += 1;
    throw new DomainError('ACCESS_DENIED', 403);
  }
}

describe('foundation (integration)', () => {
  let ctx: TestCtx;
  beforeAll(async () => {
    ctx = await createTestApp({ controllers: [TestController] });
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx);
    counter = 0;
  });

  it('GET /api/v1/meta reports demo mode and server time', async () => {
    const res = await request(ctx.http).get('/api/v1/meta').expect(200);
    expect(res.body.mode).toBe('demo');
    expect(res.body.langs).toEqual(['kk', 'ru', 'en', 'zh-Hans']);
    expect(Math.abs(Date.parse(res.body.serverTime) - Date.now())).toBeLessThan(5000);
  });

  it('GET /health checks db and redis', async () => {
    const res = await request(ctx.http).get('/health');
    expect(res.body.checks.db).toBe('ok');
    expect(res.body.checks.redis).toBe('ok');
  });

  it('legal placeholders exist in 4 languages and rules come from settings', async () => {
    const list = await request(ctx.http).get('/api/v1/legal?lang=kk').expect(200);
    expect(list.body).toHaveLength(6);
    const doc = await request(ctx.http).get('/api/v1/legal/DEPOSIT_TERMS?lang=zh-Hans').expect(200);
    expect(doc.body.bodyMd).toContain('运营公司');
    await request(ctx.http).get('/api/v1/legal/NOPE').expect(400);
    const rules = await request(ctx.http).get('/api/v1/rules').expect(200);
    expect(rules.body.pricing.startPriceBp).toBe(5300);
  });

  it('idempotency: same key → same response, no double effect', async () => {
    const a = await request(ctx.http)
      .post('/test/counter')
      .set('Idempotency-Key', 'key-00000001')
      .send({ by: 5 })
      .expect(201);
    const b = await request(ctx.http)
      .post('/test/counter')
      .set('Idempotency-Key', 'key-00000001')
      .send({ by: 5 })
      .expect(201);
    expect(a.body).toEqual({ counter: 5 });
    expect(b.body).toEqual({ counter: 5 });
    expect(b.headers['idempotent-replay']).toBe('true');
    expect(counter).toBe(5);
  });

  it('idempotency: key reused for a different body → IDEMPOTENCY_KEY_REUSED', async () => {
    await request(ctx.http)
      .post('/test/counter')
      .set('Idempotency-Key', 'key-00000002')
      .send({ by: 1 })
      .expect(201);
    const r = await request(ctx.http)
      .post('/test/counter')
      .set('Idempotency-Key', 'key-00000002')
      .send({ by: 2 })
      .expect(422);
    expect(r.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('idempotency: key required; business errors are replayed', async () => {
    const r = await request(ctx.http).post('/test/counter').send({}).expect(400);
    expect(r.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    await request(ctx.http).post('/test/fail').set('Idempotency-Key', 'key-00000003').expect(403);
    const again = await request(ctx.http)
      .post('/test/fail')
      .set('Idempotency-Key', 'key-00000003')
      .expect(403);
    expect(again.body.code).toBe('ACCESS_DENIED');
    expect(counter).toBe(1);
  });

  it('idempotency: parallel duplicates execute once', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        request(ctx.http).post('/test/counter').set('Idempotency-Key', 'key-parallel1').send({ by: 1 }),
      ),
    );
    expect(counter).toBe(1);
    const ok = results.filter((r) => r.status === 201);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    for (const r of results) expect([201, 409]).toContain(r.status);
  });

  it('audit_events are append-only', async () => {
    const tx = ctx.get(TxService);
    await tx.run((db) =>
      ctx.get(AuditService).record(db, { action: 'TEST', targetType: 'x', targetId: '1' }),
    );
    await expect(ctx.prisma.$executeRawUnsafe(`UPDATE audit_events SET action = 'HACK'`)).rejects.toThrow(
      /append-only/,
    );
    await expect(ctx.prisma.$executeRawUnsafe(`DELETE FROM audit_events`)).rejects.toThrow(/append-only/);
  });

  it('outbox: dedupe, delivery after commit, retries and dead-letter', async () => {
    const registry = ctx.get(OutboxRegistry);
    const worker = ctx.get(OutboxWorker);
    const outbox = ctx.get(OutboxService);
    const seen: unknown[] = [];
    let failures = 0;
    registry.register('test.ok', async (p) => void seen.push(p));
    registry.register('test.flaky', async () => {
      failures++;
      throw new Error('boom');
    });

    await ctx.get(TxService).run(async (db) => {
      await outbox.enqueue(db, { type: 'test.ok', payload: { n: 1 }, dedupeKey: 'ok-1' });
      await outbox.enqueue(db, { type: 'test.ok', payload: { n: 1 }, dedupeKey: 'ok-1' });
    });
    // Rolled back transaction → nothing is delivered.
    await ctx
      .get(TxService)
      .run(async (db) => {
        await outbox.enqueue(db, { type: 'test.ok', payload: { n: 2 }, dedupeKey: 'ok-2' });
        throw new Error('rollback');
      })
      .catch(() => undefined);

    // Earlier test files may have left their own events in the shared test database: process everything due.
    await worker.drain();
    expect(seen).toEqual([{ n: 1 }]);

    await ctx
      .get(TxService)
      .run((db) => outbox.enqueue(db, { type: 'test.flaky', payload: {}, dedupeKey: 'flaky-1' }));
    for (let i = 0; i < OUTBOX_MAX_ATTEMPTS; i++) {
      await ctx.prisma.$executeRawUnsafe(
        `UPDATE outbox_events SET next_attempt_at = now() - interval '1 second' WHERE dedupe_key = 'flaky-1'`,
      );
      await worker.tick(500);
    }
    const row = await ctx.prisma.outboxEvent.findUniqueOrThrow({ where: { dedupeKey: 'flaky-1' } });
    expect(row.status).toBe('DEAD');
    expect(failures).toBe(OUTBOX_MAX_ATTEMPTS);
    expect(row.lastError).toBe('boom');
  });
});
