import { Injectable } from '@nestjs/common';
import type { Auction } from '@prisma/client';
import { AUCTION_LIVE, AUCTION_UPCOMING, type AuctionStatus } from '@jso/shared';
import { PrismaService } from '../../common/db/prisma.service';
import { CryptoService, maskIin } from '../../common/crypto/crypto.service';
import { DomainError } from '../../common/errors/domain-error';
import { RealtimeGateway } from '../../common/realtime/realtime.gateway';
import { FilesService } from '../files/files.service';
import { titleOf } from '../wallet/participation.service';
import { AuctionEngine, type ProtocolJson } from './auction.engine';
import { bidKind, type BidView } from './auction.snapshot';

export type Viewer = 'GUEST' | 'BIDDER' | 'SELLER';

/** Read side of the auction: snapshot, history, protocol, the admin monitor. */
@Injectable()
export class AuctionQuery {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly engine: AuctionEngine,
    private readonly files: FilesService,
    private readonly gateway: RealtimeGateway,
  ) {}

  private async visible(auctionId: string) {
    const a = await this.prisma.auction.findUnique({ where: { id: auctionId }, include: { lot: { include: { translations: true } } } });
    if (!a || !['PUBLISHED', 'CLOSED', 'WITHDRAWN'].includes(a.lot.status)) throw new DomainError('NOT_FOUND', 404);
    return a;
  }

  /** Who is looking: a bidder who was admitted (even if the auction is over), the selling side, or a guest. */
  async viewer(a: Auction & { lot: { sellerUserId: string; sellerOrgId: string | null } }, userId?: string) {
    if (!userId) return { role: 'GUEST' as Viewer, participation: null };
    const p = await this.prisma.participation.findUnique({ where: { auctionId_userId: { auctionId: a.id, userId } } });
    if (p && p.pseudonymNo !== null) return { role: 'BIDDER' as Viewer, participation: p };
    if (a.lot.sellerUserId === userId) return { role: 'SELLER' as Viewer, participation: null };
    if (a.lot.sellerOrgId) {
      const m = await this.prisma.organizationMember.findFirst({ where: { orgId: a.lot.sellerOrgId, userId, status: 'ACTIVE' }, select: { id: true } });
      if (m) return { role: 'SELLER' as Viewer, participation: null };
    }
    return { role: 'GUEST' as Viewer, participation: p };
  }

  /** May this user join the participants' room / read the history? */
  async canSeeHistory(auctionId: string, userId?: string): Promise<boolean> {
    const a = await this.prisma.auction.findUnique({ where: { id: auctionId }, include: { lot: true } });
    if (!a) return false;
    return (await this.viewer(a, userId)).role !== 'GUEST';
  }

  /** Current state. Guests get price and timer only; bidders and the seller also get the leader's pseudonym. */
  async snapshot(auctionId: string, userId: string | undefined, lang: string) {
    const a = await this.visible(auctionId);
    const v = await this.viewer(a, userId);
    const snap = await this.engine.snapshotOf(a);
    const leader = v.role !== 'GUEST' && a.leaderParticipationId ? await this.prisma.participation.findUnique({ where: { id: a.leaderParticipationId }, select: { pseudonymNo: true } }) : null;
    const p = v.participation;
    return {
      ...snap,
      lotTitle: titleOf(a.lot.translations, lang),
      role: v.role,
      leaderNo: leader?.pseudonymNo ?? null,
      me: p
        ? {
            participationId: p.id,
            status: p.status,
            pseudonymNo: p.pseudonymNo,
            isLeader: !!a.leaderParticipationId && a.leaderParticipationId === p.id,
            isWinner: a.status === 'FINISHED' && a.winnerParticipationId === p.id,
          }
        : null,
      hasProtocol: a.status === 'FINISHED',
    };
  }

  private async bidViews(auctionId: string): Promise<BidView[]> {
    const bids = await this.prisma.bid.findMany({ where: { auctionId }, orderBy: { seq: 'desc' }, include: { participation: { select: { pseudonymNo: true } } } });
    return bids.map((b) => ({ seq: b.seq, amountTenge: Number(b.amountTenge), pseudonymNo: b.participation.pseudonymNo ?? 0, acceptedAt: b.acceptedAt.toISOString(), kind: bidKind(b.kind) }));
  }

  /** Depersonalized history, newest first. Only for admitted bidders and the seller. */
  async history(auctionId: string, userId: string) {
    const a = await this.visible(auctionId);
    if ((await this.viewer(a, userId)).role === 'GUEST') throw new DomainError('NOT_ADMITTED', 403);
    return { auctionId, version: a.version, items: await this.bidViews(auctionId) };
  }

  /** Protocol of a finished auction with a short-lived link to its PDF. */
  async protocol(auctionId: string, userId: string | undefined, isAdmin: boolean) {
    const a = await this.prisma.auction.findUnique({ where: { id: auctionId }, include: { lot: true, protocol: true } });
    if (!a) throw new DomainError('NOT_FOUND', 404);
    if (!isAdmin && (await this.viewer(a, userId)).role === 'GUEST') throw new DomainError('NOT_FOUND', 404);
    if (!a.protocol) throw new DomainError('PROTOCOL_NOT_READY', 404);
    const pdfUrl = a.protocol.pdfFileId ? (await this.files.url(a.protocol.pdfFileId, undefined, true)).url : null;
    return { ...(a.protocol.json as unknown as ProtocolJson), createdAt: a.protocol.createdAt, pdfUrl };
  }

  // ───────────────────────── admin ─────────────────────────

  /**
   * Live monitor: everything running or paused, every descent, what starts within two days, what ended within the
   * last hour (a cancelled session for lack of quorum included).
   */
  async monitor() {
    const now = Date.now();
    const rows = await this.prisma.auction.findMany({
      where: {
        OR: [
          { status: { in: [...AUCTION_LIVE, 'DUTCH'] } },
          // 48 h: an auction set for «tomorrow afternoon» must be on the monitor already in the morning of the day before.
          { status: { in: ['SCHEDULED', 'READY'] }, startsAt: { lte: new Date(now + 48 * 3600_000) }, lot: { status: 'PUBLISHED' } },
          { status: { in: ['FINISHED', 'UNSOLD', 'NO_QUORUM'] }, finishedAt: { gte: new Date(now - 3600_000) } },
        ],
      },
      include: { lot: { include: { translations: true } }, participations: { where: { pseudonymNo: { not: null } }, select: { id: true, pseudonymNo: true } } },
      orderBy: [{ startsAt: 'asc' }],
      take: 100,
    });
    const order: Record<string, number> = { ACTIVE: 0, WAIT_FIRST_BID: 1, PAUSED: 2, DUTCH: 3, READY: 4, SCHEDULED: 5, FINISHED: 6, UNSOLD: 7, NO_QUORUM: 8 };
    const items = await Promise.all(
      rows.map(async (a) => ({
        ...(await this.engine.snapshotOf(a)),
        lotTitle: titleOf(a.lot.translations),
        admitted: a.participations.length,
        leaderNo: a.participations.find((p) => p.id === a.leaderParticipationId)?.pseudonymNo ?? null,
        online: ([...AUCTION_LIVE, ...AUCTION_UPCOMING] as readonly string[]).includes(a.status)
          ? { viewers: await this.gateway.roomSize(`auction:${a.id}:public`), bidders: await this.gateway.roomSize(`auction:${a.id}:participants`) }
          : { viewers: 0, bidders: 0 },
        pausedAt: a.pausedAt,
      })),
    );
    items.sort((x, y) => (order[x.status] ?? 9) - (order[y.status] ?? 9));
    return { serverTime: new Date().toISOString(), items };
  }

  /** The history of postponements with the admin who moved the dates (docs/09 §3.7). */
  async postponements(auctionId: string) {
    const a = await this.prisma.auction.findUnique({ where: { id: auctionId }, select: { id: true, postponedCount: true, maxPostpones: true, noQuorumAction: true, originalStartsAt: true, startsAt: true } });
    if (!a) throw new DomainError('NOT_FOUND', 404);
    const rows = await this.prisma.auctionPostponement.findMany({ where: { auctionId }, orderBy: { no: 'asc' } });
    const actors = await this.prisma.user.findMany({
      where: { id: { in: rows.map((r) => r.actorUserId).filter((x): x is string => !!x) } },
      select: { id: true, person: { select: { fullName: true } } },
    });
    const name = new Map(actors.map((u) => [u.id, u.person?.fullName ?? '']));
    return {
      auctionId: a.id,
      noQuorumAction: a.noQuorumAction,
      postponedCount: a.postponedCount,
      maxPostpones: a.maxPostpones,
      originalStartsAt: a.originalStartsAt,
      startsAt: a.startsAt,
      items: rows.map((r) => ({
        no: r.no,
        reason: r.reason,
        fromStartsAt: r.fromStartsAt,
        toStartsAt: r.toStartsAt,
        fromAdmissionClosesAt: r.fromAdmissionClosesAt,
        toAdmissionClosesAt: r.toAdmissionClosesAt,
        admitted: r.admitted,
        quorumMin: r.quorumMin,
        note: r.note,
        actorName: r.actorUserId ? (name.get(r.actorUserId) ?? '') : null,
        createdAt: r.createdAt,
      })),
    };
  }

  /** Every accepted bid with the real person behind the pseudonym (admins only). */
  async adminBids(auctionId: string) {
    const a = await this.prisma.auction.findUnique({ where: { id: auctionId }, include: { lot: { include: { translations: true } }, protocol: { select: { number: true } } } });
    if (!a) throw new DomainError('NOT_FOUND', 404);
    const bids = await this.prisma.bid.findMany({
      where: { auctionId },
      orderBy: { seq: 'desc' },
      include: { participation: { select: { pseudonymNo: true, userId: true, user: { select: { person: { select: { fullName: true, iinEnc: true } } } } } } },
    });
    return {
      ...(await this.engine.snapshotOf(a)),
      status: a.status as AuctionStatus,
      lotTitle: titleOf(a.lot.translations),
      protocolNumber: a.protocol?.number ?? null,
      pausedReason: a.pausedReason,
      bids: bids.map((b) => {
        const person = b.participation.user.person;
        const iin = person?.iinEnc ? this.crypto.decrypt(person.iinEnc) : null;
        return {
          seq: b.seq,
          amountTenge: Number(b.amountTenge),
          pseudonymNo: b.participation.pseudonymNo ?? 0,
          acceptedAt: b.acceptedAt.toISOString(),
          endsAt: b.endsAt.toISOString(),
          kind: bidKind(b.kind),
          userId: b.participation.userId,
          fullName: person?.fullName ?? '',
          maskedIin: iin ? maskIin(iin) : null,
        };
      }),
    };
  }
}
