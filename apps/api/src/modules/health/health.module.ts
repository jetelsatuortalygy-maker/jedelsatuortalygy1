import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { OpsMetricsService } from './ops-metrics.service';

@Module({ controllers: [HealthController], providers: [OpsMetricsService], exports: [OpsMetricsService] })
export class HealthModule {}
