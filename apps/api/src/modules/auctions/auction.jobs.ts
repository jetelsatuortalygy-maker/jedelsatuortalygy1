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
import { AUCTION_EVENT, enqueueAuctionEvent, type AuctionEventPayload } from './auction.snapshot';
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
  ) {}

  onModuleInit(): void {
    // Guests get price and timer; the participants' room also gets the leader and the bid itself.
    this.registry.register(AUCTION_EVENT, async (p) => {
      const e = p as unknown as AuctionEventPayload;
      const base = { eventId: uuidv7(), type: e.type, serverTime: new Date().toISOString(), auctionId: e.snapshot.auctionId, version: e.snapshot.version };
      this.realtime.emit(`auction:${e.snapshot.auctionId}:public`, 'auction', { ...base, data: { snapshot: e.snapshot } });
      this.realtime.emit(`auction:${e.snapshot.auctionId}:participants`, 'auction.private', { ...base, data: { snapshot: e.snapshot, leaderNo: e.leaderNo, lastBid: e.lastBid } });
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

  /** Demo: «начать через N секунд». The first-bid window keeps its length. */
  async demoStartSoon(adminId: string, auctionId: string, seconds: number, ip: string | null) {
    return this.tx.run(async (db) => {
      const rows = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM auctions WHERE id = ${auctionId}::uuid FOR UPDATE`;
      if (rows.length === 0) throw new DomainError('NOT_FOUND', 404);
      const a = await db.auction.findUniqueOrThrow({ where: { id: auctionId } });
      if (a.status !== 'SCHEDULED') throw new DomainError('INVALID_STATE_TRANSITION', 409, { status: a.status });
      const now = this.clock.now();
      const startsAt = new Date(now.getTime() + seconds * 1000);
      const window = Math.max(60_000, a.firstBidDeadlineAt.getTime() - a.startsAt.getTime());
      const updated = await db.auction.update({ where: { id: auctionId }, data: { startsAt, firstBidDeadlineAt: new Date(startsAt.getTime() + window), version: { increment: 1 } } });
      await this.audit.record(db, { actorUserId: adminId, action: 'DEMO_AUCTION_START_MOVED', targetType: 'auction', targetId: auctionId, ip, data: { from: a.startsAt.toISOString(), to: startsAt.toISOString() } });
      const snapshot = await this.engine.snapshotOf(updated, db);
      await enqueueAuctionEvent(this.outbox, db, 'AUCTION_RESCHEDULED', snapshot);
      return snapshot;
    });
  }
}
