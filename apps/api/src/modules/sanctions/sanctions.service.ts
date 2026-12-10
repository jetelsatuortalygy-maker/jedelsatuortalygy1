import { Injectable } from '@nestjs/common';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';

export type SubjectType = 'IIN' | 'BIN' | 'IP' | 'EDS' | 'PHONE' | 'PASSPORT';

/**
 * Registry checks (docs/01 §6). Checked at login, acting-subject switch, admission, every bid,
 * lot creation and payouts. Repeated registration of the same ИИН/БИН cannot bypass a ban (HMAC lookup).
 */
@Injectable()
export class SanctionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  private ipCache: { at: number; rows: Array<{ subjectHash: string; reason: string; startsAt: Date; endsAt: Date | null; permanent: boolean }> } | null = null;

  /** Drops the short in-memory list of IP bans (called after a ban is added or lifted). */
  invalidateIpCache(): void {
    this.ipCache = null;
  }

  /**
   * IP bans are checked on every request, so the list is kept in memory for a few seconds. The term itself is
   * compared at the moment of the check, so an expired ban stops working exactly on time (AT23).
   */
  async assertIpNotBanned(ip: string): Promise<void> {
    if (!this.ipCache || Date.now() - this.ipCache.at > 3000) {
      const rows = await this.prisma.blacklistedEntity.findMany({
        where: { subjectType: 'IP', status: 'ACTIVE' },
        select: { subjectHash: true, reason: true, startsAt: true, endsAt: true, permanent: true },
      });
      this.ipCache = { at: Date.now(), rows };
    }
    const now = this.clock.now();
    const ban = this.ipCache.rows.find((b) => b.subjectHash === ip && b.startsAt <= now && (b.permanent || (b.endsAt !== null && b.endsAt > now)));
    if (ban) throw new DomainError('ACCOUNT_BANNED', 403, { reason: ban.reason, subjectType: 'IP', until: ban.permanent ? null : ban.endsAt?.toISOString() });
  }

  async activeBan(type: SubjectType, subjectHash: string, db: Db = this.prisma) {
    const now = this.clock.now();
    return db.blacklistedEntity.findFirst({
      where: {
        subjectType: type,
        subjectHash,
        status: 'ACTIVE',
        startsAt: { lte: now },
        OR: [{ permanent: true }, { endsAt: { gt: now } }],
      },
      orderBy: { startsAt: 'desc' },
    });
  }

  /** Throws ACCOUNT_BANNED with the reason if any of the subjects is banned. */
  async assertNotBanned(subjects: Array<{ type: SubjectType; hash: string | null | undefined }>, db: Db = this.prisma): Promise<void> {
    for (const s of subjects) {
      if (!s.hash) continue;
      const ban = await this.activeBan(s.type, s.hash, db);
      if (ban) {
        throw new DomainError('ACCOUNT_BANNED', 403, {
          reason: ban.reason,
          subjectType: s.type,
          until: ban.permanent ? null : ban.endsAt?.toISOString(),
        });
      }
    }
  }

  /**
   * Everything a person can be banned by (docs/09 §1.5): ИИН, ЭЦП certificate, passport of a non-resident and every phone
   * number of the account. A ban on the ИИН therefore closes every number of that person (A39) without extra rows.
   */
  async personSubjects(
    userId: string,
    db: Db = this.prisma,
  ): Promise<Array<{ type: SubjectType; hash: string | null | undefined }>> {
    const [person, phones] = await Promise.all([
      db.personProfile.findUnique({
        where: { userId },
        select: { iinHash: true, certSubjectHash: true, passportHash: true },
      }),
      db.phone.findMany({ where: { userId }, select: { phoneHash: true } }),
    ]);
    return [
      { type: 'IIN', hash: person?.iinHash },
      { type: 'EDS', hash: person?.certSubjectHash },
      { type: 'PASSPORT', hash: person?.passportHash },
      ...phones.map((p) => ({ type: 'PHONE' as const, hash: p.phoneHash })),
    ];
  }

  /**
   * The seller of a lot (ИИН/ЭЦП of the person and БИН of the company they act for) must not be banned, and the
   * account must not be banned. Used by the seller flow, moderation and the seller's entry fee.
   */
  async assertSellerNotBanned(lot: { sellerUserId: string; sellerOrgId: string | null }, db: Db = this.prisma): Promise<void> {
    const person = await db.personProfile.findUnique({ where: { userId: lot.sellerUserId } });
    const subjects: Array<{ type: SubjectType; hash: string | null | undefined }> = [
      { type: 'IIN', hash: person?.iinHash },
      { type: 'EDS', hash: person?.certSubjectHash },
      { type: 'PASSPORT', hash: person?.passportHash },
    ];
    if (lot.sellerOrgId) {
      const org = await db.organization.findUnique({ where: { id: lot.sellerOrgId } });
      subjects.push({ type: 'BIN', hash: org?.binHash });
    }
    const user = await db.user.findUniqueOrThrow({ where: { id: lot.sellerUserId } });
    if (user.status === 'BANNED') throw new DomainError('ACCOUNT_BANNED', 403, { reason: user.frozenReason ?? '' });
    await this.assertNotBanned(subjects, db);
  }
}
