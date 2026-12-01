import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { PgListener } from '../db/pg-listener';
import { PrismaService } from '../db/prisma.service';
import { OutboxRegistry } from './outbox.registry';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { Metrics } from '../http/metrics';

interface ClaimedRow {
  id: string;
  type: string;
  payload: unknown;
  attempts: number;
}

export const OUTBOX_MAX_ATTEMPTS = 10;

/**
 * Outbox worker: polls every 500 ms (and wakes on LISTEN outbox), claims due events with
 * FOR UPDATE SKIP LOCKED and a lease, runs handlers, retries with exponential backoff,
 * and moves events to DEAD after OUTBOX_MAX_ATTEMPTS (dead-letter → admin alert via metric/log).
 */
@Injectable()
export class OutboxWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Outbox');
  private timer?: NodeJS.Timeout;
  private running = false;
  private stopped = false;
  private listener?: PgListener;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: OutboxRegistry,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.env.RUN_WORKERS || this.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), 500);
    try {
      this.listener = new PgListener(this.env.DATABASE_URL);
      await this.listener.listen('outbox', () => void this.tick());
    } catch (e) {
      this.logger.warn(`LISTEN outbox unavailable, polling only: ${(e as Error).message}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.listener?.close();
  }

  /** Processes one batch. Public for tests. Returns the number of processed events. */
  async tick(limit = 50): Promise<number> {
    if (this.running || this.stopped) return 0;
    this.running = true;
    try {
      const rows = await this.prisma.$queryRawUnsafe<ClaimedRow[]>(
        `UPDATE outbox_events SET attempts = attempts + 1, next_attempt_at = now() + interval '60 seconds'
         WHERE id IN (
           SELECT id FROM outbox_events WHERE status = 'PENDING' AND next_attempt_at <= now()
           ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED
         )
         RETURNING id, type, payload, attempts`,
        limit,
      );
      rows.sort((a, b) => (a.id < b.id ? -1 : 1));
      for (const row of rows) await this.process(row);
      return rows.length;
    } finally {
      this.running = false;
    }
  }

  /** Drains the queue completely (tests and demo tooling). */
  async drain(maxRounds = 20): Promise<void> {
    for (let i = 0; i < maxRounds; i++) {
      // One second back: the column keeps milliseconds, and now() rounded up would not be due yet for the tick below.
      await this.prisma.$executeRawUnsafe(`UPDATE outbox_events SET next_attempt_at = now() - interval '1 second' WHERE status = 'PENDING' AND attempts = 0`);
      const n = await this.tick(500);
      if (n === 0) return;
    }
  }

  private async process(row: ClaimedRow): Promise<void> {
    const handler = this.registry.get(row.type);
    try {
      if (!handler) throw new Error(`No outbox handler for ${row.type}`);
      await handler(row.payload, { id: row.id, type: row.type, attempts: row.attempts });
      await this.prisma.outboxEvent.update({ where: { id: row.id }, data: { status: 'DONE', processedAt: new Date(), lastError: null } });
      Metrics.outboxProcessed.inc({ type: row.type, result: 'ok' });
    } catch (e) {
      const message = (e as Error).message?.slice(0, 1000) ?? 'error';
      const dead = row.attempts >= OUTBOX_MAX_ATTEMPTS;
      const backoffSec = Math.min(3600, 2 ** row.attempts);
      await this.prisma.outboxEvent.update({
        where: { id: row.id },
        data: { status: dead ? 'DEAD' : 'PENDING', lastError: message, nextAttemptAt: new Date(Date.now() + backoffSec * 1000) },
      });
      Metrics.outboxProcessed.inc({ type: row.type, result: dead ? 'dead' : 'retry' });
      if (dead) this.logger.error(`Outbox event ${row.id} (${row.type}) moved to DEAD: ${message}`);
      else this.logger.warn(`Outbox event ${row.id} (${row.type}) failed, retry in ${backoffSec}s: ${message}`);
    }
  }
}
