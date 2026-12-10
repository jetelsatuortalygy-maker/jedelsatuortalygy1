import { Injectable } from '@nestjs/common';
import { canExit, formatTiyn, type ExitRejection, type ParticipationStatus } from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { OutboxService } from '../../common/outbox/outbox.service';
import { ConfirmationService } from '../deals/confirmation.service';
import { enqueueAdmissionsChanged } from '../auctions/auction.snapshot';
import { ParticipationService, titleOf } from './participation.service';

export const EXIT_REASON = 'EXIT_AFTER_POSTPONE';

const EXIT_STATUS: Record<ExitRejection, number> = {
  NOT_ADMITTED: 409,
  EXIT_NOT_ALLOWED: 409,
  DUTCH_FIX_BINDING: 409,
};

/**
 * «Выйти и вернуть аванс» (docs/09 §3.7): an admitted participant of a postponed auction leaves while applications are
 * open and gets the advance back at once (to the balance in the «до ТОО» mode, to the card otherwise). Confirmed by an
 * SMS code bound to the participation. The pseudonym is never given to anybody else.
 */
@Injectable()
export class ParticipationExitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly confirmations: ConfirmationService,
    private readonly participations: ParticipationService,
  ) {}

  /** The participation of this user (a stranger's id is «not found»), with its auction. */
  private async own(db: Db, userId: string, participationId: string) {
    const p = await db.participation.findUnique({
      where: { id: participationId },
      include: { auction: { include: { lot: { include: { translations: true } } } } },
    });
    if (!p || p.userId !== userId) throw new DomainError('NOT_FOUND', 404);
    return p;
  }

  private check(p: Awaited<ReturnType<ParticipationExitService['own']>>, now: Date): void {
    const why = canExit({
      participationStatus: p.status as ParticipationStatus,
      auctionStatus: p.auction.status,
      postponed: !!p.auction.originalStartsAt,
      admissionClosesAt: p.auction.admissionClosesAt,
      now,
      isLeaderOrFixer: p.auction.leaderParticipationId === p.id,
    });
    if (why) throw new DomainError(why, EXIT_STATUS[why], { auctionStatus: p.auction.status });
  }

  /** Sends the code; refuses at once when leaving is not possible (no code is wasted). */
  async requestCode(userId: string, participationId: string) {
    const p = await this.own(this.prisma, userId, participationId);
    this.check(p, this.clock.now());
    return this.confirmations.request(userId, 'EXIT_AUCTION', p.id, {
      textKey: 'sms.OTP_EXIT_AUCTION',
      vars: { amount: formatTiyn(p.depositTiyn), title: titleOf(p.auction.lot.translations) },
    });
  }

  /**
   * Burns the code, then under the auction lock (taken before the participation's, as everywhere) checks again: the
   * stop of applications, a fix of the price or an earlier exit may have won the race. ADMITTED → REFUNDED.
   */
  async exit(userId: string, participationId: string, code: string, ip: string | null) {
    const head = await this.own(this.prisma, userId, participationId);
    this.check(head, this.clock.now());
    const proof = await this.confirmations.consume(userId, 'EXIT_AUCTION', head.id, code);
    return this.tx.run(async (db) => {
      await db.$queryRaw`SELECT id FROM auctions WHERE id = ${head.auctionId}::uuid FOR UPDATE`;
      const p = await this.own(db, userId, participationId);
      const now = this.clock.now();
      this.check(p, now);
      await this.participations.refundParticipation(db, p.id, EXIT_REASON, { actorUserId: userId, ip });
      await db.participation.update({ where: { id: p.id }, data: { exitedAt: now } });
      await this.audit.record(db, {
        actorUserId: userId,
        action: 'PARTICIPATION_EXITED',
        targetType: 'participation',
        targetId: p.id,
        reason: EXIT_REASON,
        ip,
        data: {
          auctionId: p.auctionId,
          lotId: p.auction.lotId,
          depositTiyn: p.depositTiyn.toString(),
          pseudonymNo: p.pseudonymNo,
          postponedCount: p.auction.postponedCount,
          otpCodeId: proof.otpCodeId,
          phoneMasked: proof.phoneMasked,
        },
      });
      // «Заявок: X из Y» goes down for everybody watching.
      await enqueueAdmissionsChanged(this.outbox, db, p.auctionId, `exited:${p.id}`);
      return { id: p.id, status: 'REFUNDED' as const, exitedAt: now, depositTiyn: p.depositTiyn };
    });
  }
}
