import type { PrismaClient } from '@prisma/client';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { loadEnv } from '../config/env';
import { CryptoService } from '../common/crypto/crypto.service';
import { applyMvpRules } from './rules';
import { seedFoundation } from './foundation';
import { seedDemoUsers } from './demo-users';
import { seedDemoLots, type StoreFn } from './demo-lots';
import { DEMO_TOTP_SECRET } from './demo-accounts';
import { seedDemoWallet } from './demo-wallet';
import { seedDemoDeal } from './demo-deal';
import { seedDemoAssets } from './demo-assets';
import { seedDemoBanks } from './demo-banks';
import { seedDemoDutch } from './demo-dutch';
import { seedDemoKyc } from './demo-kyc';
import { seedDemoManualPayments } from './demo-manual';
import { seedDemoPreToo } from './demo-pretoo';
import { S3Storage } from '../providers/storage/storage.s3';

const mimeOf = (key: string): string =>
  key.endsWith('.pdf') ? 'application/pdf' : key.endsWith('.webp') ? 'image/webp' : key.endsWith('.png') ? 'image/png' : 'image/jpeg';

/** Full demo seed. Each part is idempotent. */
export async function seedAll(prisma: PrismaClient): Promise<Record<string, string>> {
  const env = loadEnv();
  const crypto = new CryptoService(env);
  await seedFoundation(prisma);
  // The e2e database runs the regression suites written for the MVP rules (guide stage 16 §9).
  if (process.env.SEED_RULES === 'mvp') await applyMvpRules(prisma);
  const baseDir = resolve(process.cwd(), env.STORAGE_LOCAL_DIR);
  const s3 =
    env.STORAGE_PROVIDER === 's3'
      ? new S3Storage({
          endpoint: env.S3_ENDPOINT,
          region: env.S3_REGION,
          accessKey: env.S3_ACCESS_KEY,
          secretKey: env.S3_SECRET_KEY,
          bucketPublic: env.S3_BUCKET_PUBLIC,
          bucketPrivate: env.S3_BUCKET_PRIVATE,
        })
      : null;
  // Demo photos and documents go to the same storage the API reads (local folder in development, MinIO on a server).
  const store: StoreFn = s3
    ? (key, body, visibility) => s3.put(key, body, mimeOf(key), visibility)
    : async (key, body, visibility) => {
        const p = resolve(baseDir, visibility.toLowerCase(), key);
        await mkdir(dirname(p), { recursive: true });
        await writeFile(p, body);
      };
  const ids = await seedDemoUsers(prisma, crypto, { storePdf: (key, body) => store(key, body, 'PRIVATE') });
  await seedDemoLots(prisma, ids, store);
  await seedDemoWallet(prisma, ids, store);
  await seedDemoDutch(prisma, ids);
  await seedDemoDeal(prisma, ids, crypto, store);
  await seedDemoAssets(prisma, ids, store);
  await seedDemoBanks(prisma, ids, crypto, store);
  await seedDemoKyc(prisma, crypto, ids, store);
  await seedDemoManualPayments(prisma);
  await seedDemoPreToo(prisma, ids, store);
  if (env.NODE_ENV !== 'test') {
    console.warn(`Demo admins: TOTP secret ${DEMO_TOTP_SECRET} (or code 000000 in demo mode). SMS code for demo accounts: 000000.`);
  }
  return ids;
}
