import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Auction, Lot, LotTranslation } from '@prisma/client';
import {
  auctionMachine,
  closeBookDecision,
  dueAction,
  dutchScheduleOf,
  evaluateBid,
  evaluateDutchFix,
  formatAlmaty,
  formatTenge,
  nextBid,
  participationMachine,
  pickWinners,
  protocolNumber,
  pseudonym,
  resumeTimers,
  sellerAnswerDeadline,
  sellerBanDeadline,
  startDecision,
  nextReceiptDeadline,
  postponedSchedule,
  receiptDeadline,
  BUSINESS_TZ,
  type PostponeBy,
  type PostponeSource,
  type AssetCategory,
  type SaleBasis,
  type AuctionStatus,
  type BidRejection,
  type DueAction,
  type DutchFixRejection,
  type ParticipationStatus,
} from '@jso/shared';
import { DateTime } from 'luxon';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { OutboxService } from '../../common/outbox/outbox.service';
import { SettingsService } from '../../common/settings/settings.service';
import { NotificationService } from '../notifications/notification.service';
import { ParticipationService, titleOf } from '../wallet/participation.service';
import { ListingFeeService } from '../wallet/listing-fee.service';
import { admittedCountOf, bidKind, enqueueAuctionEvent, publicSnapshot, type BidView, type PublicSnapshot } from './auction.snapshot';
import { publicCardOf } from '../lots/lot-views';
import { bankNames } from '../organizations/bank';
import { defaultNotaryOf } from '../legal/legal.service';
import { assetSummary } from '@jso/i18n';

export const PROTOCOL_PDF_OUTBOX = 'auction.protocol.pdf';

type AuctionWithLot = Auction & { lot: Lot & { translations: LotTranslation[] } };

const REJECTION_STATUS: Record<BidRejection | DutchFixRejection, number> = {
  ACCOUNT_BANNED: 403,
  ACCOUNT_FROZEN: 403,
  SELLER_CANNOT_PARTICIPATE: 403,
  NOT_ADMITTED: 403,
  AUCTION_NOT_STARTED: 409,
  AUCTION_PAUSED: 409,
  AUCTION_ENDED: 409,
  BID_STALE_VERSION: 409,
  BID_ALREADY_LEADER: 409,
  BID_AMOUNT_MISMATCH: 409,
  DUTCH_NOT_ACTIVE: 409,
  DUTCH_ALREADY_FIXED: 409,
};
/** Refusals that come with the fresh snapshot: the client shows the new price and asks to confirm again. */
const WITH_SNAPSHOT: ReadonlySet<string> = new Set(['BID_STALE_VERSION', 'BID_AMOUNT_MISMATCH', 'AUCTION_ENDED', 'AUCTION_PAUSED', 'DUTCH_NOT_ACTIVE', 'DUTCH_ALREADY_FIXED']);

export interface BidResult {
  accepted: true;
  replayed: boolean;
  bid: BidView;
  snapshot: PublicSnapshot;
}

export interface ProtocolJson {
  number: string;
  auctionId: string;
  lotId: string;
  lotTitle: string;
  /** Kind of asset and its short public facts («Toyota Camry, 2021, 45 000 км»). Absent in protocols before stage 9. */
  category?: AssetCategory;
  facts?: string;
  /** Empty for assets without a place (shares, securities, debts). */
  city: string;
  addressPublic: string;
  rulesVersion: number;
  cardVersion: number;
  timerSeconds: number;
  bidStepBp: number;
  startsAt: string;
  startedAt: string | null;
  finishedAt: string;
  startPriceTenge: number;
  finalPriceTenge: number;
  participants: number;
  bids: BidView[];
  winnerNo: number;
  runnerUpNo: number | null;
  /** Stage 11 (docs/08 §3.6); absent in protocols before it. */
  basePriceTenge?: number;
  /** The descent: its schedule and the fixed price (if somebody fixed it); null — published without a descent. */
  dutch?: { startsAt: string; closesAt: string; steps: number; fixedPriceTenge: number | null; fixedByNo: number | null; fixedAt: string | null } | null;
  quorumMin?: number;
  admittedAtClose?: number | null;
  /** Stage 16 (docs/09 §3.7): how many times the auction was postponed and the start before the first postponement. */
  postponements?: number;
  originalStartsAt?: string | null;
  /** Stage 12 (docs/08 §4): the basis of the sale and the bank selling the lot (null for other sellers). */
  saleBasis?: SaleBasis;
  sellerBank?: string | null;
}

/**
 * The auction itself: start, bids, the 50-second timer, pause, the end (docs/01 §2). Every change is one
 * transaction holding the auction row lock, with "now" read after the lock is taken — so two requests can never
 * both see the same price as free, and a late bid can never slip in before the finishing job.
 */
@Injectable()
export class AuctionEngine {
  private readonly logger = new Logger('AuctionEngine');

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly clock: ClockService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly notifications: NotificationService,
    private readonly participations: ParticipationService,
    private readonly fees: ListingFeeService,
  ) {}

  private get timeScale(): number {
    return this.env.APP_MODE === 'demo' ? this.env.DEMO_TIME_SCALE : 1;
  }

  private async lock(db: Db, auctionId: string): Promise<AuctionWithLot> {
    const rows = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM auctions WHERE id = ${auctionId}::uuid FOR UPDATE`;
    if (rows.length === 0) throw new DomainError('NOT_FOUND', 404);
    return db.auction.findUniqueOrThrow({ where: { id: auctionId }, include: { lot: { include: { translations: true } } } });
  }

  private async rules(db: Db) {
    const [pricing, deadlines] = await Promise.all([this.settings.get('pricing', db), this.settings.get('deadlines', db)]);
    return { pricing, deadlines, timer: deadlines.bidTimerSeconds };
  }

  async snapshotOf(a: Auction, db: Db = this.prisma): Promise<PublicSnapshot> {
    const r = await this.rules(db);
    return publicSnapshot(a, r.pricing, r.timer, this.clock.now(), await admittedCountOf(db, a));
  }

  private async leaderNo(db: Db, a: Auction): Promise<number | null> {
    if (!a.leaderParticipationId) return null;
    const p = await db.participation.findUnique({ where: { id: a.leaderParticipationId }, select: { pseudonymNo: true } });
    return p?.pseudonymNo ?? null;
  }

  private async emit(db: Db, type: string, a: Auction, lastBid: BidView | null = null): Promise<PublicSnapshot> {
    const snapshot = await this.snapshotOf(a, db);
    await enqueueAuctionEvent(this.outbox, db, type, snapshot, { leaderNo: await this.leaderNo(db, a), lastBid });
    return snapshot;
  }

  /** People of the selling side: the seller and, for a company lot, its active members. */
  private async isSellerSide(db: Db, lot: Lot, userId: string): Promise<boolean> {
    if (lot.sellerUserId === userId) return true;
    if (!lot.sellerOrgId) return false;
    const m = await db.organizationMember.findFirst({ where: { orgId: lot.sellerOrgId, userId, status: 'ACTIVE' }, select: { id: true } });
    return !!m;
  }

  // ───────────────────────── bids ─────────────────────────

  /**
   * Accepts a bid or refuses it with a reason. `idempotencyKey` makes a repeated request return the first
   * result: no second bid, no second extension of the timer.
   */
  async placeBid(userId: string, auctionId: string, req: { expectedVersion: number; amountTenge: bigint }, idempotencyKey: string, ip: string | null): Promise<BidResult> {
    return this.tx.run(async (db) => {
      const a = await this.lock(db, auctionId);
      const now = this.clock.now(); // after the lock: the order of commits is the order of time
      const r = await this.rules(db);

      const mine = await db.participation.findUnique({ where: { auctionId_userId: { auctionId, userId } } });
      if (mine) {
        const dup = await db.bid.findUnique({ where: { auctionId_idempotencyKey: { auctionId, idempotencyKey } } });
        if (dup && dup.participationId === mine.id) {
          return {
            accepted: true as const,
            replayed: true,
            bid: { seq: dup.seq, amountTenge: Number(dup.amountTenge), pseudonymNo: mine.pseudonymNo ?? 0, acceptedAt: dup.acceptedAt.toISOString(), kind: bidKind(dup.kind) },
            snapshot: publicSnapshot(a, r.pricing, r.timer, now, await admittedCountOf(db, a)),
          };
        }
      }

      const user = await db.user.findUnique({ where: { id: userId }, select: { status: true } });
      if (!user) throw new DomainError('NOT_FOUND', 404);
      const decision = evaluateBid(
        a as Auction & { status: AuctionStatus },
        {
          participationId: mine?.id ?? null,
          participationStatus: (mine?.status as ParticipationStatus | undefined) ?? null,
          isSeller: await this.isSellerSide(db, a.lot, userId),
          userStatus: user.status,
        },
        req,
        now,
        r.timer,
        r.pricing,
      );
      if (!decision.ok) {
        throw new DomainError(decision.code, REJECTION_STATUS[decision.code], WITH_SNAPSHOT.has(decision.code) ? { snapshot: publicSnapshot(a, r.pricing, r.timer, now, await admittedCountOf(db, a)) } : undefined);
      }

      const part = mine!;
      const seq = a.bidsCount + 1;
      const bid = await db.bid.create({
        data: { auctionId, participationId: part.id, seq, amountTenge: decision.amountTenge, acceptedAt: now, endsAt: decision.endsAt, idempotencyKey, auctionVersion: decision.version },
      });
      if (decision.first) auctionMachine.assertTransition(a.status as AuctionStatus, 'ACTIVE');
      const updated = await db.auction.update({
        where: { id: auctionId },
        data: {
          status: 'ACTIVE',
          currentPriceTenge: decision.amountTenge,
          leaderParticipationId: part.id,
          bidsCount: seq,
          version: decision.version,
          endsAt: decision.endsAt,
        },
      });
      await this.audit.record(db, {
        actorUserId: userId,
        action: 'BID_ACCEPTED',
        targetType: 'auction',
        targetId: auctionId,
        ip,
        data: { bidId: bid.id, seq, amountTenge: decision.amountTenge.toString(), version: decision.version, endsAt: decision.endsAt.toISOString(), participationId: part.id },
      });
      const view: BidView = { seq, amountTenge: Number(decision.amountTenge), pseudonymNo: part.pseudonymNo ?? 0, acceptedAt: now.toISOString(), kind: 'ENGLISH' };
      const snapshot = await this.emit(db, 'BID_ACCEPTED', updated, view);

      if (a.leaderParticipationId && a.leaderParticipationId !== part.id) {
        const prev = await db.participation.findUnique({ where: { id: a.leaderParticipationId }, select: { userId: true } });
        if (prev) {
          await this.notifications.notify(db, {
            userId: prev.userId,
            type: 'BID_OUTBID',
            vars: { title: titleOf(a.lot.translations), price: formatTenge(decision.amountTenge) },
            lotId: a.lotId,
            dedupeKey: `outbid:${bid.id}`,
          });
        }
      }
      return { accepted: true as const, replayed: false, bid: view, snapshot };
    });
  }

  // ───────────────────────── the descent: fix the price (docs/08 §3.2) ─────────────────────────

  /**
   * «Зафиксировать цену»: a binding bid №1 at the current price of the descent. The mirror of `placeBid`: the auction
   * row is locked, «now» is read after the lock, the price is recomputed by the server with the same function the
   * screen uses, a repeated request with the same key returns the first result. The descent stops for everybody;
   * the status stays DUTCH (applications are still accepted until the stop), the live session starts from this price.
   */
  async fixDutchPrice(userId: string, auctionId: string, req: { expectedVersion: number; amountTenge: bigint }, idempotencyKey: string, ip: string | null): Promise<BidResult> {
    return this.tx.run(async (db) => {
      const a = await this.lock(db, auctionId);
      const now = this.clock.now();
      const r = await this.rules(db);
      const snap = async () => publicSnapshot(a, r.pricing, r.timer, now, await admittedCountOf(db, a));

      const mine = await db.participation.findUnique({ where: { auctionId_userId: { auctionId, userId } } });
      if (mine) {
        const dup = await db.bid.findUnique({ where: { auctionId_idempotencyKey: { auctionId, idempotencyKey } } });
        if (dup && dup.participationId === mine.id) {
          return {
            accepted: true as const,
            replayed: true,
            bid: { seq: dup.seq, amountTenge: Number(dup.amountTenge), pseudonymNo: mine.pseudonymNo ?? 0, acceptedAt: dup.acceptedAt.toISOString(), kind: bidKind(dup.kind) },
            snapshot: await snap(),
          };
        }
      }

      const user = await db.user.findUnique({ where: { id: userId }, select: { status: true } });
      if (!user) throw new DomainError('NOT_FOUND', 404);
      const decision = evaluateDutchFix(
        a as Auction & { status: AuctionStatus },
        {
          participationId: mine?.id ?? null,
          participationStatus: (mine?.status as ParticipationStatus | undefined) ?? null,
          isSeller: await this.isSellerSide(db, a.lot, userId),
          userStatus: user.status,
        },
        req,
        now,
        dutchScheduleOf(a),
        a.startPriceBp,
      );
      if (!decision.ok) throw new DomainError(decision.code, REJECTION_STATUS[decision.code], WITH_SNAPSHOT.has(decision.code) ? { snapshot: await snap() } : undefined);

      const part = mine!;
      const bid = await db.bid.create({
        data: {
          auctionId,
          participationId: part.id,
          seq: 1,
          kind: 'DUTCH',
          amountTenge: decision.amountTenge,
          acceptedAt: now,
          endsAt: a.firstBidDeadlineAt,
          idempotencyKey,
          auctionVersion: decision.version,
        },
      });
      const updated = await db.auction.update({
        where: { id: auctionId },
        data: { currentPriceTenge: decision.amountTenge, leaderParticipationId: part.id, bidsCount: 1, version: decision.version, dutchFixedAt: now },
      });
      await this.audit.record(db, {
        actorUserId: userId,
        action: 'DUTCH_PRICE_FIXED',
        targetType: 'auction',
        targetId: auctionId,
        ip,
        data: { bidId: bid.id, level: decision.level, amountTenge: decision.amountTenge.toString(), version: decision.version, participationId: part.id },
      });
      const view: BidView = { seq: 1, amountTenge: Number(decision.amountTenge), pseudonymNo: part.pseudonymNo ?? 0, acceptedAt: now.toISOString(), kind: 'DUTCH' };
      const snapshot = await this.emit(db, 'DUTCH_FIXED', updated, view);

      const title = titleOf(a.lot.translations);
      const vars = { title, price: formatTenge(decision.amountTenge), no: part.pseudonymNo ?? 0, when: formatAlmaty(a.startsAt), next: formatTenge(nextBid(decision.amountTenge, r.pricing)) };
      const others = await db.participation.findMany({ where: { auctionId, status: 'ADMITTED', id: { not: part.id } }, select: { userId: true } });
      for (const uid of new Set([...others.map((p) => p.userId), a.lot.sellerUserId])) {
        await this.notifications.notify(db, { userId: uid, type: 'DUTCH_FIXED', vars, lotId: a.lotId, dedupeKey: `dutch-fixed:${auctionId}` });
      }
      await this.notifications.notify(db, { userId, type: 'DUTCH_FIXED_LEADER', vars, lotId: a.lotId, dedupeKey: `dutch-fixed-leader:${auctionId}` });
      return { accepted: true as const, replayed: false, bid: view, snapshot };
    });
  }

  // ───────────────────────── clock-driven transitions ─────────────────────────

  /** The start of the descent has come: the price starts going down (it is a function of time from now on). */
  async startDutch(auctionId: string): Promise<boolean> {
    return this.tx.run(async (db) => {
      const a = await this.lock(db, auctionId);
      const now = this.clock.now();
      if (dueAction(a as Auction & { status: AuctionStatus }, now) !== 'DUTCH_START') return false;
      if (a.lot.status !== 'PUBLISHED') return false;
      auctionMachine.assertTransition(a.status as AuctionStatus, 'DUTCH');
      const updated = await db.auction.update({ where: { id: a.id }, data: { status: 'DUTCH', version: { increment: 1 } } });
      await this.audit.record(db, {
        action: 'AUCTION_DUTCH_STARTED',
        targetType: 'auction',
        targetId: a.id,
        data: { lotId: a.lotId, dutchStartsAt: a.dutchStartsAt?.toISOString() ?? null, admissionClosesAt: a.admissionClosesAt.toISOString(), steps: a.dutchSteps },
      });
      await this.notifications.notify(db, {
        userId: a.lot.sellerUserId,
        type: 'DUTCH_STARTED',
        vars: { title: titleOf(a.lot.translations), base: formatTenge(a.basePriceTenge), start: formatTenge(a.startPriceTenge), until: formatAlmaty(a.admissionClosesAt) },
        lotId: a.lotId,
        dedupeKey: `dutch-started:${a.id}`,
      });
      await this.emit(db, 'DUTCH_STARTED', updated);
      return true;
    });
  }

  /**
   * The stop of applications (D16): the admitted buyers are counted under the auction lock — an admission racing
   * with the stop is decided by whichever takes the lock first. Quorum → READY. No quorum and postponements left
   * (docs/09 §3.7) → the dates move by the auction's own `postpone_days`. Otherwise → NO_QUORUM: every deposit
   * (the fixer's too, A21) and the seller's entry fee go back, the lot is closed and may be listed again.
   * Lock order: auction → lot → fee → participations → accounts.
   */
  async closeBook(auctionId: string): Promise<boolean> {
    return this.tx.run(async (db) => {
      const a = await this.lock(db, auctionId);
      const now = this.clock.now();
      if (dueAction(a as Auction & { status: AuctionStatus }, now) !== 'CLOSE_BOOK') return false;
      if (a.lot.status !== 'PUBLISHED') return false;
      // Payment by requisites (docs/09 §2.3): receipts sent before the stop are still being checked against the bank
      // statement — wait for them, but no later than `closeBookGraceMinutes` before the start.
      const { closeBookGraceMinutes } = await this.settings.get('manualPayments', db);
      if (now.getTime() < a.startsAt.getTime() - closeBookGraceMinutes * 60_000) {
        const onReview = await db.manualTransfer.count({ where: { status: 'ON_REVIEW', payment: { participation: { auctionId: a.id } } } });
        if (onReview > 0) return false;
      }
      const admitted = await db.participation.findMany({ where: { auctionId: a.id, status: 'ADMITTED' }, select: { userId: true }, orderBy: { id: 'asc' } });
      let decision = closeBookDecision(admitted.length, a.quorumMin, {
        action: a.noQuorumAction === 'POSTPONE' ? 'POSTPONE' : 'CANCEL',
        postponedCount: a.postponedCount,
        maxPostpones: a.maxPostpones,
      });
      if (decision === 'POSTPONE') {
        // «До ТОО» (docs/09 §3.7): the dates move, admissions and advances stay, applications are open again.
        const moved = await this.postponeLocked(db, a, { days: a.postponeDays ?? 7 }, 'NO_QUORUM', { admitted: admitted.length });
        if (moved) return true;
        // The server was down for longer than the postponement itself: nothing to move to — cancelled as before.
        decision = 'NO_QUORUM';
      }
      auctionMachine.assertTransition(a.status as AuctionStatus, decision);
      const title = titleOf(a.lot.translations);
      const vars = { title, admitted: admitted.length, quorum: a.quorumMin, when: formatAlmaty(a.startsAt) };
      const people = [...new Set([...admitted.map((p) => p.userId), a.lot.sellerUserId])];

      if (decision === 'READY') {
        const updated = await db.auction.update({ where: { id: a.id }, data: { status: 'READY', admittedAtClose: admitted.length, version: { increment: 1 } } });
        await this.audit.record(db, { action: 'AUCTION_BOOK_CLOSED', targetType: 'auction', targetId: a.id, data: { lotId: a.lotId, admitted: admitted.length, quorumMin: a.quorumMin, fixed: a.bidsCount > 0 } });
        // When the session starts right at the stop (no gap, as in the MVP) «Торги начались» follows at once instead.
        if (a.startsAt.getTime() > now.getTime()) {
          for (const userId of people) {
            await this.notifications.notify(db, { userId, type: 'AUCTION_READY', vars, lotId: a.lotId, dedupeKey: `auction-ready:${a.id}`, sms: true });
          }
        }
        await this.emit(db, 'AUCTION_READY', updated);
        return true;
      }

      const updated = await db.auction.update({
        where: { id: a.id },
        data: { status: 'NO_QUORUM', admittedAtClose: admitted.length, finishedAt: now, cancelReason: 'NO_QUORUM', version: { increment: 1 } },
      });
      const { lot } = await this.fees.lock(db, a.lotId);
      const refunded = await this.participations.refundAllForAuction(db, a.id, 'NO_QUORUM');
      const feeRefunded = await this.fees.refundAuctionNotHeld(db, a.lotId, 'NO_QUORUM');
      await this.fees.closeLot(db, lot, 'NO_QUORUM');
      await this.audit.record(db, {
        action: 'AUCTION_NO_QUORUM',
        targetType: 'auction',
        targetId: a.id,
        data: { lotId: a.lotId, admitted: admitted.length, quorumMin: a.quorumMin, refunded, listingFeeRefunded: feeRefunded, fixedPriceTenge: a.dutchFixedAt ? (a.currentPriceTenge?.toString() ?? null) : null },
      });
      for (const userId of people) {
        const seller = userId === a.lot.sellerUserId;
        await this.notifications.notify(db, { userId, type: seller ? 'AUCTION_NO_QUORUM_SELLER' : 'AUCTION_NO_QUORUM', vars, lotId: a.lotId, dedupeKey: `auction-no-quorum:${a.id}`, sms: true });
      }
      await this.emit(db, 'AUCTION_NO_QUORUM', updated);
      return true;
    });
  }

  // ───────────────────────── postponement («до ТОО», docs/09 §3.7) ─────────────────────────

  /**
   * Moves the dates of an auction whose row lock the caller holds. A descent that began freezes at its level, the
   * fixed price stays, admissions and advances stay, open receipts get the new deadline. `NO_QUORUM` counts towards
   * `max_postpones`; an admin's postponement (`ADMIN`) does not. Returns null when the new dates would already be in
   * the past (only possible after a long outage) — the caller decides what then.
   */
  private async postponeLocked(
    db: Db,
    a: AuctionWithLot,
    by: PostponeBy,
    reason: 'NO_QUORUM' | 'ADMIN',
    who: { admitted: number; actorUserId?: string | null; note?: string | null; ip?: string | null },
  ): Promise<Auction | null> {
    const now = this.clock.now();
    const r = postponedSchedule(a as unknown as PostponeSource, by, now);
    if (!r.ok) {
      if (reason === 'NO_QUORUM') return null;
      throw new DomainError(r.code === 'INVALID_STATE_TRANSITION' ? 'AUCTION_NOT_POSTPONABLE' : 'INVALID_SCHEDULE', r.code === 'INVALID_STATE_TRANSITION' ? 409 : 400, { status: a.status });
    }
    const p = r.plan;
    if (p.status !== a.status) auctionMachine.assertTransition(a.status as AuctionStatus, p.status);
    const no = (await db.auctionPostponement.count({ where: { auctionId: a.id } })) + 1;
    const updated = await db.auction.update({
      where: { id: a.id },
      data: {
        status: p.status,
        startsAt: p.startsAt,
        firstBidDeadlineAt: p.firstBidDeadlineAt,
        admissionClosesAt: p.admissionClosesAt,
        dutchStartsAt: p.dutchStartsAt,
        dutchFrozenAt: p.dutchFrozenAt,
        dutchFrozenLevel: p.dutchFrozenLevel,
        originalStartsAt: a.originalStartsAt ?? a.startsAt,
        admittedAtClose: null,
        ...(reason === 'NO_QUORUM' ? { postponedCount: { increment: 1 } } : {}),
        version: { increment: 1 },
      },
    });
    await db.auctionPostponement.create({
      data: {
        auctionId: a.id,
        no,
        reason,
        fromStartsAt: a.startsAt,
        toStartsAt: p.startsAt,
        fromAdmissionClosesAt: a.admissionClosesAt,
        toAdmissionClosesAt: p.admissionClosesAt,
        admitted: who.admitted,
        quorumMin: a.quorumMin,
        note: who.note ?? null,
        actorUserId: who.actorUserId ?? null,
      },
    });
    // Receipts for an advance (stage 15) are accepted until the new stop minus the review time.
    const ms = await this.settings.get('manualPayments', db);
    const newCap = receiptDeadline(p.admissionClosesAt, ms);
    const open = await db.manualTransfer.findMany({
      where: { status: { in: ['AWAITING_RECEIPT', 'REJECTED', 'ON_REVIEW'] }, payment: { participation: { auctionId: a.id } } },
      select: { id: true, status: true, receiptDeadlineAt: true, auctionDeadlineAt: true },
    });
    for (const t of open) {
      // A deadline cut by the old stop gets a fresh window up to the new cap; an earlier own deadline stays.
      const capped = !!t.auctionDeadlineAt && t.receiptDeadlineAt.getTime() >= t.auctionDeadlineAt.getTime();
      const fresh = nextReceiptDeadline(now, ms, newCap);
      const receiptDeadlineAt = capped && t.status !== 'ON_REVIEW' && fresh > t.receiptDeadlineAt ? fresh : t.receiptDeadlineAt;
      await db.manualTransfer.update({ where: { id: t.id }, data: { auctionDeadlineAt: newCap, receiptDeadlineAt } });
    }
    const postponed = reason === 'NO_QUORUM' ? a.postponedCount + 1 : a.postponedCount;
    await this.audit.record(db, {
      actorUserId: who.actorUserId ?? null,
      action: 'AUCTION_POSTPONED',
      targetType: 'auction',
      targetId: a.id,
      reason: who.note ?? reason,
      ip: who.ip ?? null,
      data: {
        lotId: a.lotId,
        no,
        reason,
        admitted: who.admitted,
        quorumMin: a.quorumMin,
        postponedCount: postponed,
        maxPostpones: a.maxPostpones,
        from: { startsAt: a.startsAt.toISOString(), admissionClosesAt: a.admissionClosesAt.toISOString() },
        to: { startsAt: p.startsAt.toISOString(), admissionClosesAt: p.admissionClosesAt.toISOString() },
        dutchFrozenLevel: p.dutchFrozenLevel,
        receiptsMoved: open.length,
      },
    });
    const admitted = await db.participation.findMany({ where: { auctionId: a.id, status: 'ADMITTED' }, select: { userId: true } });
    const vars = {
      title: titleOf(a.lot.translations),
      admitted: who.admitted,
      quorum: a.quorumMin,
      when: formatAlmaty(p.startsAt),
      until: formatAlmaty(p.admissionClosesAt),
      no: postponed,
      max: a.maxPostpones,
    };
    for (const userId of new Set([...admitted.map((x) => x.userId), a.lot.sellerUserId])) {
      const seller = userId === a.lot.sellerUserId;
      await this.notifications.notify(db, {
        userId,
        type: reason === 'ADMIN' ? (seller ? 'AUCTION_MOVED_SELLER' : 'AUCTION_MOVED') : seller ? 'AUCTION_POSTPONED_SELLER' : 'AUCTION_POSTPONED',
        vars,
        lotId: a.lotId,
        dedupeKey: `auction-postponed:${a.id}:${no}`,
        sms: true,
      });
    }
    await this.emit(db, 'AUCTION_POSTPONED', updated);
    return updated;
  }

  /**
   * «Перенести торги» by an admin (docs/09 §3.7, S166): before the live session, by a number of days or to a new start;
   * the reason is required. The same code as the automatic postponement, not counted towards `max_postpones`.
   */
  async postponeByAdmin(adminId: string, auctionId: string, input: { days?: number; startsAt?: Date; reason: string }, ip: string | null) {
    return this.tx.run(async (db) => {
      const a = await this.lock(db, auctionId);
      if (a.lot.status !== 'PUBLISHED') throw new DomainError('AUCTION_NOT_POSTPONABLE', 409, { status: a.status });
      const admitted = await db.participation.count({ where: { auctionId: a.id, status: 'ADMITTED' } });
      const by: PostponeBy = input.startsAt ? { startsAt: input.startsAt } : { days: input.days ?? 7 };
      const updated = await this.postponeLocked(db, a, by, 'ADMIN', { admitted, actorUserId: adminId, note: input.reason, ip });
      return this.snapshotOf(updated as Auction, db);
    });
  }

  /**
   * The live session begins (docs/08 §3.4). A price fixed on the descent → ACTIVE right away: the fixer leads at that
   * price and the timer runs to the end of the first-bid window. Otherwise → WAIT_FIRST_BID at the start price.
   */
  async start(auctionId: string): Promise<boolean> {
    return this.tx.run(async (db) => {
      const a = await this.lock(db, auctionId);
      const now = this.clock.now();
      if (dueAction(a as Auction & { status: AuctionStatus }, now) !== 'START') return false;
      if (a.lot.status !== 'PUBLISHED') return false;
      const r = await this.rules(db);
      const d = startDecision(a);
      auctionMachine.assertTransition(a.status as AuctionStatus, d.status);
      const updated = await db.auction.update({
        where: { id: a.id },
        data: { status: d.status, startedAt: now, version: { increment: 1 }, ...(d.status === 'ACTIVE' ? { endsAt: d.endsAt } : {}) },
      });
      const fixed = d.status === 'ACTIVE' ? a.currentPriceTenge : null;
      await this.audit.record(db, {
        action: 'AUCTION_STARTED',
        targetType: 'auction',
        targetId: a.id,
        data: { lotId: a.lotId, startsAt: a.startsAt.toISOString(), status: d.status, fixedPriceTenge: fixed?.toString() ?? null },
      });
      const title = titleOf(a.lot.translations);
      const admitted = await db.participation.findMany({ where: { auctionId: a.id, status: 'ADMITTED' }, select: { userId: true } });
      const leaderNo = fixed !== null ? await this.leaderNo(db, a) : null;
      for (const userId of new Set([...admitted.map((p) => p.userId), a.lot.sellerUserId])) {
        if (fixed !== null) {
          await this.notifications.notify(db, {
            userId,
            type: 'AUCTION_STARTED_FIXED',
            vars: { title, price: formatTenge(fixed), no: leaderNo ?? 0, next: formatTenge(nextBid(fixed, r.pricing)) },
            lotId: a.lotId,
            dedupeKey: `auction-started:${a.id}`,
            sms: true,
          });
        } else {
          await this.notifications.notify(db, { userId, type: 'AUCTION_STARTED', vars: { title, price: formatTenge(a.startPriceTenge) }, lotId: a.lotId, dedupeKey: `auction-started:${a.id}`, sms: true });
        }
      }
      await this.emit(db, 'AUCTION_STARTED', updated);
      return true;
    });
  }

  /**
   * Nobody made the first bid in time: «Торги не состоялись», every deposit goes back (AT02) and so does the seller's
   * entry fee (docs/08 §2.2). Lock order: auction → lot → fee → participations → accounts.
   */
  async failUnsold(auctionId: string): Promise<boolean> {
    return this.tx.run(async (db) => {
      const a = await this.lock(db, auctionId);
      const now = this.clock.now();
      if (dueAction(a as Auction & { status: AuctionStatus }, now) !== 'UNSOLD') return false;
      auctionMachine.assertTransition('WAIT_FIRST_BID', 'UNSOLD');
      const updated = await db.auction.update({ where: { id: a.id }, data: { status: 'UNSOLD', finishedAt: now, version: { increment: 1 } } });
      const title = titleOf(a.lot.translations);
      const parts = await db.participation.findMany({ where: { auctionId: a.id, status: 'ADMITTED' }, select: { userId: true } });
      const { lot } = await this.fees.lock(db, a.lotId);
      const refunded = await this.participations.refundAllForAuction(db, a.id, 'AUCTION_UNSOLD');
      const feeRefunded = await this.fees.refundAuctionNotHeld(db, a.lotId, 'AUCTION_UNSOLD');
      await this.fees.closeLot(db, lot, 'AUCTION_UNSOLD');
      await this.audit.record(db, { action: 'AUCTION_UNSOLD', targetType: 'auction', targetId: a.id, data: { lotId: a.lotId, refunded, listingFeeRefunded: feeRefunded } });
      for (const userId of new Set([...parts.map((p) => p.userId), a.lot.sellerUserId])) {
        await this.notifications.notify(db, { userId, type: 'AUCTION_UNSOLD', vars: { title }, lotId: a.lotId, dedupeKey: `auction-unsold:${a.id}` });
      }
      await this.emit(db, 'AUCTION_UNSOLD', updated);
      return true;
    });
  }

  /**
   * The timer ran out: winner, runner-up, protocol, one deal; deposits of everybody else go back.
   * Safe to call any number of times and from several processes: the second call finds FINISHED and does nothing.
   */
  async finish(auctionId: string): Promise<boolean> {
    return this.tx.run(async (db) => {
      const a = await this.lock(db, auctionId);
      const now = this.clock.now();
      if (dueAction(a as Auction & { status: AuctionStatus }, now) !== 'FINISH') return false;
      const r = await this.rules(db);
      const bids = await db.bid.findMany({ where: { auctionId: a.id }, orderBy: { seq: 'asc' }, include: { participation: { select: { pseudonymNo: true, userId: true } } } });
      const { winner, runnerUp } = pickWinners(bids);
      if (!winner || winner.participationId !== a.leaderParticipationId) throw new Error(`auction ${a.id}: leader and last bid disagree`);
      const finalPrice = winner.amountTenge;
      auctionMachine.assertTransition('ACTIVE', 'FINISHED');
      const updated = await db.auction.update({
        where: { id: a.id },
        data: { status: 'FINISHED', finishedAt: now, winnerParticipationId: winner.participationId, runnerUpParticipationId: runnerUp?.participationId ?? null, version: { increment: 1 } },
      });

      // Deposits: the winner's goes to the deal, the runner-up's stays frozen until the deal closes, the rest return.
      const parts = await db.participation.findMany({ where: { auctionId: a.id }, orderBy: { id: 'asc' } });
      const title = titleOf(a.lot.translations);
      const price = formatTenge(finalPrice);
      let refunded = 0;
      for (const p of parts) {
        const st = p.status as ParticipationStatus;
        if (p.id === winner.participationId) {
          participationMachine.assertTransition(st, 'APPLIED_TO_DEAL');
          await db.participation.update({ where: { id: p.id }, data: { status: 'APPLIED_TO_DEAL' } });
        } else if (runnerUp && p.id === runnerUp.participationId) {
          participationMachine.assertTransition(st, 'HELD_RUNNER_UP');
          await db.participation.update({ where: { id: p.id }, data: { status: 'HELD_RUNNER_UP' } });
          await this.notifications.notify(db, { userId: p.userId, type: 'AUCTION_RUNNER_UP', vars: { title, price }, lotId: a.lotId, dedupeKey: `auction-runner-up:${a.id}` });
        } else if (st === 'ADMITTED' || st === 'PENDING_PAYMENT') {
          await this.participations.refundParticipation(db, p.id, 'AUCTION_LOST');
          if (st === 'ADMITTED') {
            refunded++;
            await this.notifications.notify(db, { userId: p.userId, type: 'AUCTION_LOST', vars: { title, price }, lotId: a.lotId, dedupeKey: `auction-lost:${a.id}` });
          }
        }
      }

      const seqRow = await db.$queryRaw<Array<{ n: bigint }>>`SELECT nextval('auction_protocol_seq') AS n`;
      const number = protocolNumber(DateTime.fromJSDate(now, { zone: BUSINESS_TZ }).year, Number(seqRow[0]!.n));
      const winnerNo = bids.find((b) => b.participationId === winner.participationId)!.participation.pseudonymNo ?? 0;
      const runnerUpNo = runnerUp ? (bids.find((b) => b.participationId === runnerUp.participationId)!.participation.pseudonymNo ?? 0) : null;
      const dutchBid = bids.find((b) => b.kind === 'DUTCH') ?? null;
      // The facts of this lot's own card (what was sold), never another lot's of the same asset.
      const card = publicCardOf(a.lot);
      const protocol: ProtocolJson = {
        number,
        auctionId: a.id,
        lotId: a.lotId,
        lotTitle: title,
        category: card.category,
        facts: assetSummary('ru', card.category, card.attrs).join(', '),
        city: a.lot.city,
        addressPublic: a.lot.addressPublic,
        rulesVersion: a.rulesVersion,
        cardVersion: a.lot.cardVersion,
        timerSeconds: r.timer,
        bidStepBp: r.pricing.bidStepBp,
        startsAt: a.startsAt.toISOString(),
        startedAt: a.startedAt ? a.startedAt.toISOString() : null,
        finishedAt: now.toISOString(),
        startPriceTenge: Number(a.startPriceTenge),
        finalPriceTenge: Number(finalPrice),
        participants: parts.filter((p) => p.pseudonymNo !== null).length,
        bids: bids.map((b) => ({ seq: b.seq, amountTenge: Number(b.amountTenge), pseudonymNo: b.participation.pseudonymNo ?? 0, acceptedAt: b.acceptedAt.toISOString(), kind: bidKind(b.kind) })),
        winnerNo,
        runnerUpNo,
        basePriceTenge: Number(a.basePriceTenge),
        dutch: a.dutchStartsAt
          ? {
              startsAt: a.dutchStartsAt.toISOString(),
              closesAt: a.admissionClosesAt.toISOString(),
              steps: a.dutchSteps ?? 0,
              fixedPriceTenge: dutchBid ? Number(dutchBid.amountTenge) : null,
              fixedByNo: dutchBid ? (dutchBid.participation.pseudonymNo ?? 0) : null,
              fixedAt: dutchBid ? dutchBid.acceptedAt.toISOString() : null,
            }
          : null,
        quorumMin: a.quorumMin,
        admittedAtClose: a.admittedAtClose,
        postponements: await db.auctionPostponement.count({ where: { auctionId: a.id } }),
        originalStartsAt: a.originalStartsAt ? a.originalStartsAt.toISOString() : null,
        saleBasis: card.saleBasis,
        sellerBank: a.lot.sellerOrgId ? ((await bankNames(db, [a.lot.sellerOrgId])).get(a.lot.sellerOrgId) ?? null) : null,
      };
      await db.auctionProtocol.create({ data: { auctionId: a.id, number, json: protocol as unknown as Record<string, never> } });

      const winnerUserId = bids.find((b) => b.participationId === winner.participationId)!.participation.userId;
      const deal = await db.deal.create({
        data: {
          auctionId: a.id,
          lotId: a.lotId,
          buyerParticipationId: winner.participationId,
          buyerUserId: winnerUserId,
          sellerUserId: a.lot.sellerUserId,
          sellerOrgId: a.lot.sellerOrgId,
          priceTenge: finalPrice,
          attemptNo: 1,
          status: 'AWAITING_SELLER',
          sellerDeadlineAt: sellerAnswerDeadline(now, r.deadlines, this.timeScale),
          sellerBanAt: sellerBanDeadline(now, r.deadlines, this.timeScale),
        },
      });
      await this.audit.record(db, {
        action: 'AUCTION_FINISHED',
        targetType: 'auction',
        targetId: a.id,
        data: { lotId: a.lotId, protocol: number, finalPriceTenge: finalPrice.toString(), winnerParticipationId: winner.participationId, runnerUpParticipationId: runnerUp?.participationId ?? null, dealId: deal.id, bids: bids.length, refunded },
      });
      // The winner learns at once where the deal will be and in what time (docs/09 §3.6); the exact meeting comes later.
      const notary = await defaultNotaryOf(db);
      await this.notifications.notify(db, {
        userId: winnerUserId,
        type: notary ? 'AUCTION_WON_NOTARY' : 'AUCTION_WON',
        vars: { title, price, name: pseudonym(winnerNo), days: r.deadlines.notaryDays, notary: notary?.name ?? '', address: notary?.address ?? '' },
        lotId: a.lotId,
        dealId: deal.id,
        dedupeKey: `auction-won:${a.id}`,
        sms: true,
      });
      await this.notifications.notify(db, { userId: a.lot.sellerUserId, type: 'AUCTION_SOLD', vars: { title, price, hours: r.deadlines.sellerAnswerHours }, lotId: a.lotId, dealId: deal.id, dedupeKey: `auction-sold:${a.id}`, sms: true });
      await this.outbox.enqueue(db, { type: PROTOCOL_PDF_OUTBOX, payload: { auctionId: a.id }, dedupeKey: `protocol-pdf:${a.id}` });
      await this.emit(db, 'AUCTION_FINISHED', updated);
      return true;
    });
  }

  /** The step the clock asks for now, run under the auction's own lock (each method re-checks it there). */
  private async advance(auctionId: string): Promise<boolean> {
    const a = await this.prisma.auction.findUnique({ where: { id: auctionId } });
    if (!a) return false;
    const action: DueAction | null = dueAction(a as Auction & { status: AuctionStatus }, this.clock.now());
    switch (action) {
      case 'DUTCH_START':
        return this.startDutch(auctionId);
      case 'CLOSE_BOOK':
        return this.closeBook(auctionId);
      case 'START':
        return this.start(auctionId);
      case 'UNSOLD':
        return this.failUnsold(auctionId);
      case 'FINISH':
        return this.finish(auctionId);
      default:
        return false;
    }
  }

  /**
   * One pass of the scheduler: everything whose time has come. Dispatch follows `dueAction` under the lock, not the
   * status of the selection. An auction may take several steps in one pass (SCHEDULED → READY → WAIT_FIRST_BID when
   * the stop of applications equals the start, or after the server was down). Returns how many auctions moved.
   */
  async tick(limit = 50): Promise<number> {
    const now = this.clock.now();
    const due = await this.prisma.auction.findMany({
      where: {
        OR: [
          { status: 'SCHEDULED', OR: [{ dutchStartsAt: { lte: now } }, { admissionClosesAt: { lte: now } }] },
          { status: 'DUTCH', admissionClosesAt: { lte: now } },
          { status: 'READY', startsAt: { lte: now } },
          { status: 'WAIT_FIRST_BID', bidsCount: 0, firstBidDeadlineAt: { lte: now } },
          { status: 'ACTIVE', endsAt: { lte: now } },
        ],
      },
      select: { id: true, status: true },
      orderBy: { updatedAt: 'asc' },
      take: limit,
    });
    let done = 0;
    for (const a of due) {
      let moved = false;
      try {
        // At most the whole chain SCHEDULED → DUTCH → READY → ACTIVE → FINISHED in one pass.
        for (let i = 0; i < 5 && (await this.advance(a.id)); i++) moved = true;
      } catch (e) {
        this.logger.error(`auction ${a.id} (${a.status}) transition failed: ${(e as Error).message}`);
      }
      if (moved) done++;
    }
    return done;
  }

  // ───────────────────────── pause / resume (D10) ─────────────────────────

  private async liveIds(statuses: AuctionStatus[], ids?: string[]): Promise<string[]> {
    const rows = await this.prisma.auction.findMany({ where: { status: { in: statuses }, ...(ids?.length ? { id: { in: ids } } : {}) }, select: { id: true }, orderBy: { id: 'asc' } });
    return rows.map((r) => r.id);
  }

  /** Stops the clock of the chosen (or all) running auctions. Accepted bids stay. */
  async pause(adminId: string, reason: string, ids: string[] | undefined, ip: string | null): Promise<string[]> {
    const paused: string[] = [];
    for (const id of await this.liveIds(['WAIT_FIRST_BID', 'ACTIVE'], ids)) {
      const ok = await this.tx.run(async (db) => {
        const a = await this.lock(db, id);
        const now = this.clock.now();
        const st = a.status as AuctionStatus;
        if (st !== 'WAIT_FIRST_BID' && st !== 'ACTIVE') return false;
        // An auction whose time is already over is finished, not paused.
        if (dueAction(a as Auction & { status: AuctionStatus }, now)) return false;
        auctionMachine.assertTransition(st, 'PAUSED');
        const updated = await db.auction.update({ where: { id }, data: { status: 'PAUSED', pausedFrom: st, pausedAt: now, pausedReason: reason, version: { increment: 1 } } });
        await this.audit.record(db, { actorUserId: adminId, action: 'AUCTION_PAUSED', targetType: 'auction', targetId: id, reason, ip, data: { from: st, priceTenge: a.currentPriceTenge?.toString() ?? null, endsAt: a.endsAt?.toISOString() ?? null } });
        await this.emit(db, 'AUCTION_PAUSED', updated);
        return true;
      });
      if (ok) paused.push(id);
    }
    if (ids?.length && paused.length === 0) throw new DomainError('AUCTION_NOT_RUNNING', 409);
    return paused;
  }

  /**
   * After the database was restored from a backup (docs/ops/backup-restore.md) the newest bids may be missing and the
   * timers of running auctions have expired while the site was down. Finishing them would hand the lot to whoever led
   * in the backup. So before the worker starts, every running auction is paused — including overdue ones, which the
   * ordinary pause leaves to finish — and an administrator resumes each one after checking the bids (D10, AT19).
   */
  async pauseForRecovery(reason: string): Promise<string[]> {
    const paused: string[] = [];
    for (const id of await this.liveIds(['WAIT_FIRST_BID', 'ACTIVE'])) {
      const ok = await this.tx.run(async (db) => {
        const a = await this.lock(db, id);
        const st = a.status as AuctionStatus;
        if (st !== 'WAIT_FIRST_BID' && st !== 'ACTIVE') return false;
        auctionMachine.assertTransition(st, 'PAUSED');
        const now = this.clock.now();
        const updated = await db.auction.update({ where: { id }, data: { status: 'PAUSED', pausedFrom: st, pausedAt: now, pausedReason: reason, version: { increment: 1 } } });
        await this.audit.record(db, {
          action: 'AUCTION_PAUSED',
          targetType: 'auction',
          targetId: id,
          reason,
          data: { from: st, recovery: true, priceTenge: a.currentPriceTenge?.toString() ?? null, endsAt: a.endsAt?.toISOString() ?? null, bidsCount: a.bidsCount },
        });
        await this.emit(db, 'AUCTION_PAUSED', updated);
        return true;
      });
      if (ok) paused.push(id);
    }
    return paused;
  }

  /** Resume: the price is the last accepted bid, a running auction gets a new full timer (AT19). */
  async resume(adminId: string, reason: string, ids: string[] | undefined, ip: string | null): Promise<string[]> {
    const resumed: string[] = [];
    for (const id of await this.liveIds(['PAUSED'], ids)) {
      const ok = await this.tx.run(async (db) => {
        const a = await this.lock(db, id);
        if (a.status !== 'PAUSED' || !a.pausedAt) return false;
        const now = this.clock.now();
        const r = await this.rules(db);
        const from = a.pausedFrom === 'ACTIVE' ? 'ACTIVE' : 'WAIT_FIRST_BID';
        const onlyFixedPrice = a.dutchFixedAt !== null && a.bidsCount === 1;
        const t = resumeTimers({ pausedFrom: from, pausedAt: a.pausedAt, firstBidDeadlineAt: a.firstBidDeadlineAt, onlyFixedPrice }, now, r.timer);
        auctionMachine.assertTransition('PAUSED', t.status);
        const updated = await db.auction.update({
          where: { id },
          data: { status: t.status, firstBidDeadlineAt: t.firstBidDeadlineAt, endsAt: t.endsAt, pausedFrom: null, pausedAt: null, pausedReason: null, version: { increment: 1 } },
        });
        await this.audit.record(db, { actorUserId: adminId, action: 'AUCTION_RESUMED', targetType: 'auction', targetId: id, reason, ip, data: { to: t.status, priceTenge: a.currentPriceTenge?.toString() ?? null, endsAt: t.endsAt?.toISOString() ?? null, pausedAt: a.pausedAt.toISOString() } });
        await this.emit(db, 'AUCTION_RESUMED', updated);
        return true;
      });
      if (ok) resumed.push(id);
    }
    if (ids?.length && resumed.length === 0) throw new DomainError('AUCTION_NOT_PAUSED', 409);
    return resumed;
  }
}
