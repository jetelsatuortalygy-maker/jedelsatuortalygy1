import { PrismaClient } from '@prisma/client';
import { seedFoundation } from '../seed/foundation';

/**
 * Reference data every installation needs, demo or production: platform settings, legal document placeholders (v1)
 * and operator requisites placeholders. Idempotent — never overwrites what the owner has edited. Run by the `migrate`
 * service after the migrations (infra/docker-compose.prod.yml).
 */
const prisma = new PrismaClient();

seedFoundation(prisma)
  .then(() => console.warn('Foundation data is in place'))
  .catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
