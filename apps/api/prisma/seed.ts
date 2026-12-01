import { PrismaClient } from '@prisma/client';
import { seedAll } from '../src/seed';

const prisma = new PrismaClient();

seedAll(prisma)
  .then(() => console.warn('Seed completed'))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
