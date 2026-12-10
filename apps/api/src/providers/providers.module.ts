import { Global, Module } from '@nestjs/common';
import { resolve } from 'node:path';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { PrismaService } from '../common/db/prisma.service';
import { IDENTITY_PROVIDER } from './identity/identity.port';
import { IdentitySimulator } from './identity/identity.simulator';
import { SmartBridgeIdentityProvider } from './identity/identity.smartbridge';
import { ManualIdentityProvider } from './identity/identity.manual';
import { SMS_PROVIDER } from './sms/sms.port';
import { SmsSimulator } from './sms/sms.simulator';
import { MobizonSmsProvider } from './sms/sms.mobizon';
import { EDS_PROVIDER } from './eds/eds.port';
import { EdsSimulator } from './eds/eds.simulator';
import { NcaLayerEdsProvider } from './eds/eds.ncalayer';
import { STORAGE_PROVIDER } from './storage/storage.port';
import { LocalStorage } from './storage/storage.local';
import { S3Storage } from './storage/storage.s3';
import { DatabaseStorage } from './storage/storage.database';
import { RedisService } from '../common/redis/redis.service';
import { PAYMENT_PROVIDER } from './payments/payment.port';
import { PaymentSimulator } from './payments/payment.simulator';
import { FreedomPayProvider } from './payments/payment.freedompay';

/** Chooses real adapters or simulators from env (docs/02 «Провайдеры»). Business code depends on ports only. */
@Global()
@Module({
  providers: [
    {
      provide: IDENTITY_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env) =>
        env.IDENTITY_PROVIDER === 'smartbridge'
          ? new SmartBridgeIdentityProvider(env.SMARTBRIDGE_BASE_URL ?? '', env.SMARTBRIDGE_TOKEN ?? '')
          : env.IDENTITY_PROVIDER === 'manual'
            ? new ManualIdentityProvider()
            : new IdentitySimulator(env.NODE_ENV === 'test' ? 0 : 2000),
    },
    {
      provide: SMS_PROVIDER,
      inject: [ENV, PrismaService],
      useFactory: (env: Env, prisma: PrismaService) =>
        env.SMS_PROVIDER === 'mobizon' ? new MobizonSmsProvider(env.MOBIZON_BASE_URL, env.MOBIZON_API_KEY ?? '', env.MOBIZON_SENDER) : new SmsSimulator(prisma),
    },
    {
      provide: EDS_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env) => (env.EDS_PROVIDER === 'ncalayer' ? new NcaLayerEdsProvider() : new EdsSimulator()),
    },
    {
      provide: STORAGE_PROVIDER,
      inject: [ENV, PrismaService],
      useFactory: (env: Env, prisma: PrismaService) =>
        env.STORAGE_PROVIDER === 'database'
          ? new DatabaseStorage(prisma, env.SESSION_SECRET)
          : env.STORAGE_PROVIDER === 's3'
          ? new S3Storage({
              endpoint: env.S3_ENDPOINT,
              publicEndpoint: env.S3_PUBLIC_ENDPOINT,
              region: env.S3_REGION,
              accessKey: env.S3_ACCESS_KEY,
              secretKey: env.S3_SECRET_KEY,
              bucketPublic: env.S3_BUCKET_PUBLIC,
              bucketPrivate: env.S3_BUCKET_PRIVATE,
            })
          : new LocalStorage(resolve(process.cwd(), env.STORAGE_LOCAL_DIR), env.SESSION_SECRET),
    },
    {
      provide: PAYMENT_PROVIDER,
      inject: [ENV, PrismaService, RedisService],
      useFactory: (env: Env, prisma: PrismaService, redis: RedisService) =>
        env.PAYMENT_PROVIDER === 'freedompay'
          ? new FreedomPayProvider(env.FREEDOMPAY_BASE_URL, env.FREEDOMPAY_MERCHANT_ID ?? '', env.FREEDOMPAY_SECRET_KEY ?? '', env.FREEDOMPAY_TESTING_MODE)
          : new PaymentSimulator(prisma, redis.client, env.PAYMENT_SIMULATOR_SECRET, env.PUBLIC_WEB_URL, env.NODE_ENV === 'test' ? 0 : 3000),
    },
  ],
  exports: [IDENTITY_PROVIDER, SMS_PROVIDER, EDS_PROVIDER, STORAGE_PROVIDER, PAYMENT_PROVIDER],
})
export class ProvidersModule {}
