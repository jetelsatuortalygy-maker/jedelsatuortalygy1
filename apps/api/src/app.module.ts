import { Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { ConfigModule, ENV } from './config/config.module';
import type { Env } from './config/env';
import { DbModule } from './common/db/db.module';
import { OutboxModule } from './common/outbox/outbox.module';
import { CryptoModule } from './common/crypto/crypto.module';
import { RealtimeModule } from './common/realtime/realtime.module';
import { SettingsModule } from './common/settings/settings.module';
import { DomainErrorFilter } from './common/errors/domain-error.filter';
import { IdempotencyInterceptor } from './common/idempotency/idempotency.interceptor';
import { HealthModule } from './modules/health/health.module';
import { MetaModule } from './modules/meta/meta.module';
import { LegalModule } from './modules/legal/legal.module';
import { RedisModule } from './common/redis/redis.module';
import { AuthCoreModule } from './common/auth/auth-core.module';
import { ProvidersModule } from './providers/providers.module';
import { SanctionsModule } from './modules/sanctions/sanctions.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { FilesModule } from './modules/files/files.module';
import { LotsModule } from './modules/lots/lots.module';
import { AccountsModule } from './modules/accounts.module';
import { LedgerModule } from './modules/ledger/ledger.module';
import { WalletModule } from './modules/wallet/wallet.module';
import { AuctionsModule } from './modules/auctions/auctions.module';
import { DealsModule } from './modules/deals/deals.module';
import { ApprovalsModule } from './modules/security/approvals.service';
import { SecurityModule } from './modules/security/security.module';
import { ManualPaymentsModule } from './modules/manual-payments/manual-payments.module';

/** Paths never logged in clear text (docs/06 §8). */
export const LOG_REDACT = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  '*.iin',
  '*.bin',
  '*.phone',
  '*.code',
  '*.token',
];

@Module({
  imports: [
    ConfigModule,
    LoggerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        pinoHttp: {
          level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
          redact: { paths: LOG_REDACT, censor: '***' },
          transport: env.NODE_ENV === 'development' ? { target: 'pino-pretty', options: { singleLine: true } } : undefined,
          autoLogging: { ignore: (req) => req.url === '/health' || req.url === '/metrics' },
        },
      }),
    }),
    DbModule,
    OutboxModule,
    CryptoModule,
    RealtimeModule,
    SettingsModule,
    HealthModule,
    MetaModule,
    LegalModule,
    RedisModule,
    AuthCoreModule,
    ProvidersModule,
    SanctionsModule,
    ApprovalsModule,
    NotificationsModule,
    FilesModule,
    AccountsModule,
    LedgerModule,
    WalletModule,
    AuctionsModule,
    DealsModule,
    SecurityModule,
    ManualPaymentsModule,
    LotsModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: DomainErrorFilter },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
})
export class AppModule {}
