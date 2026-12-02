import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { ENV } from './config/config.module';
import type { Env } from './config/env';
import { installBigIntJson } from './common/http/json';
import { RedisIoAdapter } from './common/realtime/redis-io.adapter';
import { metricsMiddleware } from './common/http/metrics.middleware';

/** Creates and configures the HTTP app (used by main.ts and integration tests). */
export async function createApp(opts: { withRedisAdapter?: boolean } = {}): Promise<INestApplication> {
  installBigIntJson();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true, rawBody: true });
  const env = app.get<Env>(ENV);
  app.useLogger(app.get(Logger));
  app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:'], scriptSrc: ["'self'", "'unsafe-inline'"], styleSrc: ["'self'", "'unsafe-inline'"] },
      },
      hsts: env.COOKIE_SECURE ? { maxAge: 31536000, includeSubDomains: true } : false,
    }),
  );
  app.use(cookieParser());
  app.use(metricsMiddleware);
  app.enableCors({ origin: [env.PUBLIC_WEB_URL, env.PUBLIC_ADMIN_URL], credentials: true });
  app.enableShutdownHooks();

  if (opts.withRedisAdapter !== false) {
    const adapter = new RedisIoAdapter(app);
    await adapter.connect(env.REDIS_URL);
    app.useWebSocketAdapter(adapter);
  }

  SwaggerModule.setup('api/docs', app, buildOpenApi(app), { jsonDocumentUrl: 'api/docs-json' });
  return app;
}

/** The OpenAPI document served on /api/docs and exported to docs/openapi.json (`pnpm --filter api openapi`). */
export function buildOpenApi(app: INestApplication): OpenAPIObject {
  return SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Жедел Сату Орталығы API')
      .setDescription('MVP API. Errors: `{ code, details? }`; clients translate `code`. Money: integers (tiyn / tenge).')
      .setVersion(app.get<Env>(ENV).APP_VERSION)
      .build(),
  );
}
