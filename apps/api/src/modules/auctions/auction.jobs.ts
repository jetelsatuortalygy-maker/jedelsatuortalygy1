import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { OutboxRegistry } from '../../common/outbox/outbox.registry';
import { OutboxService } from '../../common/outbox/outbox.service';
import { RealtimeService } from '../../common/realtime/realtime.service';
import { RoomAuthorizer } from '../../common/realtime/room-authorizer';
import { FilesService } from '../files/files.service';
import { AuctionEngine, PROTOCOL_PDF_OUTBOX, type ProtocolJson } from './auction.engine';
import { AuctionQuery } from './auction.query';
import { ADMISSIONS_EVENT, AUCTION_EVENT, enqueueAuctionEvent, type AdmissionsEventPayload, type AuctionEventPayload } from './auction.snapshot';
import { SettingsService } from '../../common/settings/settings.service';
import type { Auction } from '@prisma/client';
import type { Db } from '../../common/db/prisma.service';
import { renderProtocolPdf } from './protocol.pdf';

const PARTICIPANTS_ROOM = /^auction:([0-9a-f-]{36}):participants$/;
const OPERATOR_NAME = 'Жедел Сату Орталығы';

/** Background side of the auctions: the scheduler tick, socket broadcasts, protocol PDFs, room access. */
@Injectable()
export class AuctionJobs implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('AuctionJobs');
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly registry: OutboxRegistry,
    private readonly realtime: RealtimeService,
    private readonly rooms: RoomAuthorizer,
    private readonly files: FilesService,
    private readonly engine: AuctionEngine,
    private readonly query: AuctionQuery,
    private readonly settings: SettingsService,
  ) {}

  onModuleInit(): void {
    // Guests get price and timer; the participants' room also gets the leader and the bid itself.
    this.registry.register(AUCTION_EVENT, async (p) => {
      const e = p as unknown as AuctionEventPayload;
      const base = { eventId: uuidv7(), type: e.type, serverTime: new Date().toISOString(), auctionId: e.snapshot.auctionId, version: e.snapshot.version };
      this.realtime.emit(`auction:${e.snapshot.auctionId}:public`, 'auction', { ...base, data: { snapshot: e.snapshot } });
      this.realtime.emit(`auction:${e.snapshot.auctionId}:participants`, 'auction.private', { ...base, data: { snapshot: e.snapshot, leaderNo: e.leaderNo, lastBid: e.lastBid } });
    });
    // «Заявок: X из Y»: the version of the auction does not change, the clients just update the counter.
    this.registry.register(ADMISSIONS_EVENT, async (p) => {
      const e = p as unknown as AdmissionsEventPayload;
      this.realtime.emit(`auction:${e.auctionId}:public`, 'auction', {
        eventId: uuidv7(),
        type: 'ADMISSIONS_CHANGED',
        serverTime: new Date().toISOString(),
        auctionId: e.auctionId,
        version: e.version,
        data: { admittedCount: e.admittedCount, quorumMin: e.quorumMin },
      });
    });
    this.registry.register(PROTOCOL_PDF_OUTBOX, (p) => this.buildProtocolPdf((p as { auctionId: string }).auctionId));

    this.rooms.addRule(async (userId, room) => {
      const m = PARTICIPANTS_ROOM.exec(room);
      if (!m) return undefined;
      return this.query.canSeeHistory(m[1]!, userId);
    });
    this.files.addAccessRule(async (file, userId) => {
      if (file.kind !== 'PROTOCOL' || !file.lotId) return false;
      const a = await this.prisma.auction.findUnique({ where: { lotId: file.lotId }, select: { id: true } });
      return !!a && this.query.canSeeHistory(a.id, userId);
    });
  }

  onApplicationBootstrap(): void {
    if (!this.env.RUN_WORKERS || this.env.NODE_ENV === 'test') return;
    // Deadlines are checked four times a second; a bid after the deadline is refused by the bid itself anyway.
    this.timer = setInterval(() => void this.safeTick(), 250);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async safeTick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.engine.tick();
    } catch (e) {
      this.logger.warn(`tick failed: ${(e as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  /** Renders the PDF from the stored protocol and attaches it. Repeats are harmless. */
  async buildProtocolPdf(auctionId: string): Promise<void> {
    const row = await this.prisma.auctionProtocol.findUnique({ where: { auctionId }, include: { auction: { include: { lot: true } } } });
    if (!row || row.pdfFileId) return;
    const json = row.json as unknown as ProtocolJson;
    const buffer = await renderProtocolPdf(json, OPERATOR_NAME);
    const file = await this.files.upload(row.auction.lot.sellerUserId, 'PROTOCOL', { buffer, originalname: `protocol-${json.number}.pdf`, size: buffer.length });
    await this.prisma.file.update({ where: { id: file.id }, data: { lotId: row.auction.lotId } });
    await this.prisma.auctionProtocol.update({ where: { auctionId }, data: { pdfFileId: file.id } });
  }

  // ───────────────────────── demo buttons (APP_MODE=demo only) ─────────────────────────

  private async lockForDemo(db: Db, auctionId: string): Promise<Auction> {
    const rows = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM auctions WHERE id = ${auctionId}::uuid FOR UPDATE`;
    if (rows.length === 0) throw new DomainError('NOT_FOUND', 404);
    return db.auction.findUniqueOrThrow({ where: { id: auctionId } });
  }

  /** Moves the schedule of an auction, keeping the length of the first-bid window, and tells everybody watching. */
  private async reschedule(
    db: Db,
    a: Auction,
    adminId: string,
    ip: string | null,
    action: string,
    next: { startsAt: Date; admissionClosesAt: Date; dutchStartsAt: Date | null; dutchSteps: number | null },
  ) {
    const window = Math.max(60_000, a.firstBidDeadlineAt.getTime() - a.startsAt.getTime());
    const updated = await db.auction.update({
      where: { id: a.id },
      data: {
        ...next,
        // Without a descent there is nothing frozen either (docs/09 §3.7).
        ...(next.dutchStartsAt ? {} : { dutchFrozenAt: null, dutchFrozenLevel: null }),
        firstBidDeadlineAt: new Date(next.startsAt.getTime() + window),
        version: { increment: 1 },
      },
    });
    await this.audit.record(db, {
      actorUserId: adminId,
      action,
      targetType: 'auction',
      targetId: a.id,
      ip,
      data: {
        from: { startsAt: a.startsAt.toISOString(), admissionClosesAt: a.admissionClosesAt.toISOString(), dutchStartsAt: a.dutchStartsAt?.toISOString() ?? null },
        to: { startsAt: next.startsAt.toISOString(), admissionClosesAt: next.admissionClosesAt.toISOString(), dutchStartsAt: next.dutchStartsAt?.toISOString() ?? null },
      },
    });
    const snapshot = await this.engine.snapshotOf(updated, db);
    await enqueueAuctionEvent(this.outbox, db, 'AUCTION_RESCHEDULED', snapshot);
    return snapshot;
  }

  /**
   * Demo: «начать через N секунд». Before the live session only; applications close no later than the new start, a
   * descent that would begin after that is dropped. The first-bid window keeps its length.
   */
  async demoStartSoon(adminId: string, auctionId: string, seconds: number, ip: string | null) {
    return this.tx.run(async (db) => {
      const a = await this.lockForDemo(db, auctionId);
      if (!['SCHEDULED', 'DUTCH', 'READY'].includes(a.status)) throw new DomainError('INVALID_STATE_TRANSITION', 409, { status: a.status });
      const now = this.clock.now();
      const startsAt = new Date(now.getTime() + seconds * 1000);
      const admissionClosesAt = a.admissionClosesAt < startsAt ? a.admissionClosesAt : startsAt;
      const keepDutch = !!a.dutchStartsAt && a.dutchStartsAt < admissionClosesAt;
      return this.reschedule(db, a, adminId, ip, 'DEMO_AUCTION_START_MOVED', {
        startsAt,
        admissionClosesAt,
        dutchStartsAt: keepDutch ? a.dutchStartsAt : null,
        dutchSteps: keepDutch ? a.dutchSteps : null,
      });
    });
  }

  /**
   * Demo: «спуск за 2 минуты» — the descent starts now (from the base price again), applications close in 120 s,
   * the live session starts 30 s later. Only before the stop of applications, and only without bids or on the
   * descent (a fixed price stays fixed).
   */
  async demoDutchSoon(adminId: string, auctionId: string, ip: string | null) {
    return this.tx.run(async (db) => {
      const a = await this.lockForDemo(db, auctionId);
      if (!(a.status === 'DUTCH' || (a.status === 'SCHEDULED' && a.bidsCount === 0))) throw new DomainError('INVALID_STATE_TRANSITION', 409, { status: a.status });
      const now = this.clock.now();
      const steps = a.dutchSteps ?? (await this.settings.get('auction', db)).dutchSteps;
      // A descent frozen by a postponement starts over too: that is what the demo button is for.
      if (a.dutchFrozenAt) await db.auction.update({ where: { id: a.id }, data: { dutchFrozenAt: null, dutchFrozenLevel: null } });
      return this.reschedule(db, a, adminId, ip, 'DEMO_AUCTION_DUTCH_SOON', {
        dutchStartsAt: now,
        dutchSteps: steps,
        admissionClosesAt: new Date(now.getTime() + 120_000),
        startsAt: new Date(now.getTime() + 150_000),
      });
    });
  }

  /**
   * Demo: «закрыть приём заявок сейчас» — the quorum is counted right away (by the scheduler, under the lock), the live
   * session is in 20 s. Only before the stop of applications, and only without bids or on the descent.
   */
  async demoCloseBookNow(adminId: string, auctionId: string, ip: string | null) {
    const snapshot = await this.tx.run(async (db) => {
      const a = await this.lockForDemo(db, auctionId);
      if (!(a.status === 'DUTCH' || (a.status === 'SCHEDULED' && a.bidsCount === 0))) throw new DomainError('INVALID_STATE_TRANSITION', 409, { status: a.status });
      const now = this.clock.now();
      const keepDutch = !!a.dutchStartsAt && a.dutchStartsAt < now;
      return this.reschedule(db, a, adminId, ip, 'DEMO_AUCTION_BOOK_CLOSED', {
        admissionClosesAt: now,
        startsAt: new Date(now.getTime() + 20_000),
        dutchStartsAt: keepDutch ? a.dutchStartsAt : null,
        dutchSteps: keepDutch ? a.dutchSteps : null,
      });
    });
    // The stop itself is the engine's ordinary step: the same code as at the scheduled moment.
    await this.engine.closeBook(auctionId);
    const a = await this.prisma.auction.findUniqueOrThrow({ where: { id: auctionId } });
    return { ...snapshot, ...(await this.engine.snapshotOf(a)) };
  }
}
