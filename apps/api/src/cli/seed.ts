import { PrismaClient } from '@prisma/client';
import { seedAll } from '../seed';

/** Demo seed for a built image (`node dist/cli/seed.js`); development uses `pnpm db:seed`. Idempotent. */
const prisma = new PrismaClient();

seedAll(prisma)
  .then(() => console.warn('Seed completed'))
  .catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
