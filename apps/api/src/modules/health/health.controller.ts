import { Controller, Get, Header, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import Redis from 'ioredis';
import { Inject } from '@nestjs/common';
import { PrismaService } from '../../common/db/prisma.service';
import { metricsRegistry } from '../../common/http/metrics';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';

@ApiExcludeController()
@Controller()
export class HealthController {
  private redis?: Redis;
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get('health')
  async health(@Res() res: Response): Promise<void> {
    const checks: Record<string, 'ok' | 'fail'> = { db: 'fail', redis: 'fail' };
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      checks.db = 'ok';
    } catch {
      /* reported below */
    }
    try {
      this.redis ??= new Redis(this.env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
      if (this.redis.status === 'wait') await this.redis.connect();
      checks.redis = (await this.redis.ping()) === 'PONG' ? 'ok' : 'fail';
    } catch {
      /* reported below */
    }
    const ok = Object.values(checks).every((v) => v === 'ok');
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', checks, time: new Date().toISOString() });
  }

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4')
  async metrics(): Promise<string> {
    return metricsRegistry.metrics();
  }
}
