import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/db/prisma.service';
import { installBigIntJson } from '../src/common/http/json';
import { seedFoundation } from '../src/seed/foundation';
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

export async function createTestApp(extra: { controllers?: Type<unknown>[]; providers?: Type<unknown>[] } = {}): Promise<TestCtx> {
  installBigIntJson();
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers: extra.controllers ?? [],
    providers: extra.providers ?? [],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false, rawBody: true });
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

/** Wipes all business data (TRUNCATE bypasses append-only row triggers) and re-seeds foundation rows. */
export async function resetDb(ctx: TestCtx): Promise<void> {
  const tables = await ctx.prisma.$queryRawUnsafe<Array<{ tablename: string }>>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
  );
  await ctx.prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  await seedFoundation(ctx.prisma);
  ctx.app.get(SettingsService).invalidate();
  ctx.clock.reset();
}
