import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../../common/db/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { OpsMetrics, setOpsSource, type OpsSnapshot } from '../../common/http/metrics';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';

export const WORKER_HEARTBEAT_KEY = 'jso:worker:heartbeat';
const HEARTBEAT_EVERY_MS = 15_000;

/**
 * Feeds the monitoring (docs/ops/monitoring.md):
 * - the worker process writes a heartbeat to Redis every 15 seconds;
 * - every process answers /metrics with the outbox queue, the last ledger reconciliation and the heartbeat age,
 *   read from the shared database and Redis, so any API replica reports the same numbers.
 */
@Injectable()
export class OpsMetricsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('OpsMetrics');
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    OpsMetrics.appInfo.reset();
    OpsMetrics.appInfo.set({ version: this.env.APP_VERSION, mode: this.env.APP_MODE }, 1);
    setOpsSource(() => this.snapshot());
    if (this.env.RUN_WORKERS && this.env.NODE_ENV !== 'test') {
      const beat = () => void this.heartbeat().catch((e) => this.logger.warn((e as Error).message));
      beat();
      this.timer = setInterval(beat, HEARTBEAT_EVERY_MS);
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    setOpsSource(null);
  }

  async heartbeat(): Promise<void> {
    await this.redis.client.set(WORKER_HEARTBEAT_KEY, String(Date.now()), 'EX', 3600);
  }

  async snapshot(): Promise<OpsSnapshot> {
    const [queue] = await this.prisma.$queryRaw<Array<{ pending: bigint; dead: bigint; oldest: Date | null }>>`
      SELECT count(*) FILTER (WHERE status = 'PENDING') AS pending,
             count(*) FILTER (WHERE status = 'DEAD') AS dead,
             min(created_at) FILTER (WHERE status = 'PENDING' AND next_attempt_at <= now()) AS oldest
      FROM outbox_events`;
    const last = await this.prisma.auditEvent.findFirst({
      where: { action: { in: ['LEDGER_RECONCILED', 'LEDGER_RECONCILIATION_FAILED'] } },
      orderBy: { at: 'desc' },
      select: { action: true, at: true },
    });
    const beat = await this.redis.client.get(WORKER_HEARTBEAT_KEY);
    const now = Date.now();
    const age = (t: number) => Math.max(0, Math.round((now - t) / 1000));
    return {
      outboxPending: Number(queue?.pending ?? 0),
      outboxDead: Number(queue?.dead ?? 0),
      outboxOldestPendingSeconds: queue?.oldest ? age(queue.oldest.getTime()) : 0,
      ledgerReconciliationOk: last ? (last.action === 'LEDGER_RECONCILED' ? 1 : 0) : -1,
      ledgerReconciliationAgeSeconds: last ? age(last.at.getTime()) : -1,
      workerHeartbeatAgeSeconds: beat ? age(Number(beat)) : -1,
    };
  }
}
