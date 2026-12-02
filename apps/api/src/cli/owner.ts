import type { PrismaClient } from '@prisma/client';
import { iinSchema } from '@jso/shared';
import type { CryptoService } from '../common/crypto/crypto.service';

export type FirstOwnerResult = { ok: true; userId: string; fullName: string } | { ok: false; reason: 'OWNER_EXISTS' | 'INVALID_IIN' | 'NOT_REGISTERED' };

/**
 * Makes the very first owner of a fresh production installation (docs/ops/go-live.md). The person registers on the
 * site first (real identity check + SMS), then the server operator runs `node dist/cli/grant-owner.js` and types the
 * ИИН. Works only while there is no owner yet: later administrators are granted by an owner in the admin panel.
 * The TOTP key is set up at the first admin sign-in.
 */
export async function grantFirstOwner(prisma: PrismaClient, crypto: CryptoService, iin: string): Promise<FirstOwnerResult> {
  if (!iinSchema.safeParse(iin).success) return { ok: false, reason: 'INVALID_IIN' };
  return prisma.$transaction(async (db) => {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('jso:first-owner'))`;
    if ((await db.user.count({ where: { roles: { has: 'OWNER' } } })) > 0) return { ok: false, reason: 'OWNER_EXISTS' } as const;
    const person = await db.personProfile.findUnique({ where: { iinHash: crypto.hash('iin', iin) }, include: { user: true } });
    if (!person) return { ok: false, reason: 'NOT_REGISTERED' } as const;
    const roles = [...new Set([...person.user.roles, 'OWNER', 'ADMIN'])];
    await db.user.update({ where: { id: person.userId }, data: { roles, sessionVersion: { increment: 1 } } });
    await db.auditEvent.create({
      data: { action: 'OWNER_BOOTSTRAPPED', targetType: 'user', targetId: person.userId, reason: 'First owner set from the server console' },
    });
    return { ok: true, userId: person.userId, fullName: person.fullName } as const;
  });
}
