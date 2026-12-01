import type { PrismaClient } from '@prisma/client';
import { seedFoundation } from './foundation';

/** Full demo seed. Each part is idempotent. */
export async function seedAll(prisma: PrismaClient): Promise<void> {
  await seedFoundation(prisma);
}
