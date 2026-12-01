import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { installBigIntJson } from './common/http/json';

/**
 * Background worker process (production): outbox delivery, deadline jobs and sweepers.
 * Run API replicas with RUN_WORKERS=false and one or more workers with RUN_WORKERS=true.
 */
async function main(): Promise<void> {
  installBigIntJson();
  process.env.RUN_WORKERS = 'true';
  const app = await NestFactory.createApplicationContext(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
}

void main();
