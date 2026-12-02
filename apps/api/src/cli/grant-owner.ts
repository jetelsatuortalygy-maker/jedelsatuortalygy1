import { createInterface } from 'node:readline/promises';
import { PrismaClient } from '@prisma/client';
import { CryptoService } from '../common/crypto/crypto.service';
import { loadEnv } from '../config/env';
import { grantFirstOwner } from './owner';

/**
 * `docker compose -f docker-compose.prod.yml run --rm api node dist/cli/grant-owner.js`
 * Asks for the ИИН on the console (not as an argument, so it stays out of the shell history and process list).
 */
async function main(): Promise<void> {
  const env = loadEnv();
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const iin = (await rl.question('ИИН of the registered person who becomes the owner: ')).trim();
  rl.close();
  const prisma = new PrismaClient();
  try {
    const r = await grantFirstOwner(prisma, new CryptoService(env), iin);
    if (r.ok) {
      console.warn(`Owner: ${r.fullName}. Sign in to the admin panel with this ИИН; the TOTP key is shown at the first sign-in.`);
    } else {
      const why = {
        OWNER_EXISTS: 'an owner already exists — grant administrators in the admin panel («Администраторы»)',
        INVALID_IIN: 'the ИИН is not valid',
        NOT_REGISTERED: 'nobody with this ИИН is registered — register on the site first',
      }[r.reason];
      console.error(`Not done: ${why}.`);
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});
