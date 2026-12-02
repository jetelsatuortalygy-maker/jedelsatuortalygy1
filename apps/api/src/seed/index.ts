import type { PrismaClient } from '@prisma/client';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { loadEnv } from '../config/env';
import { CryptoService } from '../common/crypto/crypto.service';
import { seedFoundation } from './foundation';
import { seedDemoUsers } from './demo-users';
import { seedDemoLots, type StoreFn } from './demo-lots';
import { DEMO_TOTP_SECRET } from './demo-accounts';
import { seedDemoWallet } from './demo-wallet';
import { seedDemoDeal } from './demo-deal';

/** Full demo seed. Each part is idempotent. */
export async function seedAll(prisma: PrismaClient): Promise<Record<string, string>> {
  const env = loadEnv();
  const crypto = new CryptoService(env);
  await seedFoundation(prisma);
  const baseDir = resolve(process.cwd(), env.STORAGE_LOCAL_DIR);
  const store: StoreFn | undefined =
    env.STORAGE_PROVIDER === 'local'
      ? async (key, body, visibility) => {
          const p = resolve(baseDir, visibility.toLowerCase(), key);
          await mkdir(dirname(p), { recursive: true });
          await writeFile(p, body);
        }
      : undefined;
  const ids = await seedDemoUsers(prisma, crypto, { storePdf: store ? (key, body) => store(key, body, 'PRIVATE') : undefined });
  await seedDemoLots(prisma, ids, store);
  await seedDemoWallet(prisma, ids, store);
  await seedDemoDeal(prisma, ids, crypto, store);
  if (env.NODE_ENV !== 'test') {
    console.warn(`Demo admins: TOTP secret ${DEMO_TOTP_SECRET} (or code 000000 in demo mode). SMS code for demo accounts: 000000.`);
  }
  return ids;
}
