import { Injectable } from '@nestjs/common';
import { kycDenial, type KycAction, type KycStatus } from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { DomainError } from '../../common/errors/domain-error';

/**
 * The account level (docs/09 §1.3) read from the database at every protected action — never cached in the session,
 * so an анкета approved a minute ago opens the buttons at once and nothing is open before the decision.
 */
@Injectable()
export class KycGuard {
  constructor(private readonly prisma: PrismaService) {}

  async status(userId: string, db: Db = this.prisma): Promise<KycStatus> {
    const p = await db.personProfile.findUnique({ where: { userId }, select: { kycStatus: true } });
    return (p?.kycStatus as KycStatus | undefined) ?? 'NONE';
  }

  /** KYC_REQUIRED (fill in or fix the анкета) or KYC_PENDING (wait for the administrator), 403. */
  async assert(userId: string, action: KycAction, db: Db = this.prisma): Promise<void> {
    const status = await this.status(userId, db);
    const code = kycDenial(status, action);
    if (code) throw new DomainError(code, 403, { action, kycStatus: status });
  }
}
