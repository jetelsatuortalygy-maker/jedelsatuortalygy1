import { Body, Controller, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { LANGS, bidSchema, dutchFixSchema, pauseSchema, postponeAuctionSchema } from '@jso/shared';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { AdminAuth, Auth, ClientIp, CurrentAuth } from '../../common/auth/auth.decorators';
import type { AppRequest, AuthContext } from '../../common/http/request-context';
import { Idempotent } from '../../common/idempotency/idempotent.decorator';
import { DomainError } from '../../common/errors/domain-error';
import { AuctionEngine } from './auction.engine';
import { AuctionQuery } from './auction.query';
import { AuctionJobs } from './auction.jobs';

const langQuery = z.object({ lang: z.enum(LANGS).default('ru') });
const userOf = (req: AppRequest): string | undefined => (req.auth?.kind === 'USER' ? req.auth.userId : undefined);

@ApiTags('auctions')
@Controller('api/v1/auctions')
export class AuctionController {
  constructor(
    private readonly engine: AuctionEngine,
    private readonly query: AuctionQuery,
  ) {}

  /** Public: price, timer, status, version. Signed-in bidders also see who leads and their own position. */
  @Get(':id/snapshot')
  snapshot(@Req() req: AppRequest, @Param('id', ParseUUIDPipe) id: string, @Query() q: unknown) {
    return this.query.snapshot(id, userOf(req), langQuery.parse(q).lang);
  }

  @Get(':id/history')
  @Auth()
  history(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.query.history(id, a.userId);
  }

  @Get(':id/protocol')
  @Auth()
  protocol(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.query.protocol(id, a.userId, false);
  }

  /** A bid for exactly the amount the buyer confirmed, against the version they saw. */
  @Post(':id/bids')
  @Auth({ notFrozen: true })
  @Idempotent()
  @HttpCode(201)
  bid(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Headers('idempotency-key') key: string, @ClientIp() ip: string) {
    return this.engine.placeBid(a.userId, id, bidSchema.parse(body), key, ip);
  }

  /**
   * «Зафиксировать цену» on the descent (docs/08 §3.2): a binding bid №1 at the level price the buyer saw, against
   * the version they saw. Same guards and idempotency as a bid.
   */
  @Post(':id/dutch-fix')
  @Auth({ notFrozen: true })
  @Idempotent()
  @HttpCode(201)
  dutchFix(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Headers('idempotency-key') key: string, @ClientIp() ip: string) {
    return this.engine.fixDutchPrice(a.userId, id, dutchFixSchema.parse(body), key, ip);
  }
}

@ApiTags('admin: auctions')
@Controller('api/v1/admin')
@AdminAuth()
export class AdminAuctionController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly engine: AuctionEngine,
    private readonly query: AuctionQuery,
    private readonly jobs: AuctionJobs,
  ) {}

  @Get('auctions/monitor')
  monitor() {
    return this.query.monitor();
  }

  @Get('auctions/:id/bids')
  bids(@Param('id', ParseUUIDPipe) id: string) {
    return this.query.adminBids(id);
  }

  @Get('auctions/:id/protocol')
  protocol(@Param('id', ParseUUIDPipe) id: string) {
    return this.query.protocol(id, undefined, true);
  }

  /** Pause the listed auctions, or every running one when the list is empty (D10). */
  @Post('auctions/pause')
  @Idempotent()
  @HttpCode(200)
  async pause(@CurrentAuth() a: AuthContext, @Body() body: unknown, @ClientIp() ip: string) {
    const dto = pauseSchema.parse(body);
    return { auctionIds: await this.engine.pause(a.userId, dto.reason, dto.auctionIds, ip) };
  }

  @Post('auctions/resume')
  @Idempotent()
  @HttpCode(200)
  async resume(@CurrentAuth() a: AuthContext, @Body() body: unknown, @ClientIp() ip: string) {
    const dto = pauseSchema.parse(body);
    return { auctionIds: await this.engine.resume(a.userId, dto.reason, dto.auctionIds, ip) };
  }

  /**
   * «Перенести торги» (docs/09 §3.7): before the live session, by days or to a new start, with a reason. Admissions
   * and advances stay; participants and the seller get an SMS. Not counted towards the automatic postponements.
   */
  @Post('auctions/:id/postpone')
  @Idempotent()
  @HttpCode(200)
  postpone(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const dto = postponeAuctionSchema.parse(body);
    return this.engine.postponeByAdmin(a.userId, id, dto, ip);
  }

  /** The postponements of an auction, the first one first (by the system or an admin). */
  @Get('auctions/:id/postponements')
  postponements(@Param('id', ParseUUIDPipe) id: string) {
    return this.query.postponements(id);
  }

  /** Demo only: move the start of a scheduled auction to "in N seconds" so the bidding can be shown right away. */
  @Post('demo/auctions/:id/start-soon')
  @HttpCode(200)
  async startSoon(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    if (this.env.APP_MODE !== 'demo') throw new DomainError('DEMO_ONLY', 404);
    const { seconds } = z.object({ seconds: z.coerce.number().int().min(0).max(3600).default(10) }).parse(body ?? {});
    return this.jobs.demoStartSoon(a.userId, id, seconds, ip);
  }

  /** Demo only: «спуск за 2 минуты» — the descent now, applications for 120 s, the session 30 s after the stop. */
  @Post('demo/auctions/:id/dutch-soon')
  @HttpCode(200)
  async dutchSoon(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string) {
    if (this.env.APP_MODE !== 'demo') throw new DomainError('DEMO_ONLY', 404);
    return this.jobs.demoDutchSoon(a.userId, id, ip);
  }

  /** Demo only: «закрыть приём заявок сейчас» — the quorum is counted now, the session in 20 s (if there is a quorum). */
  @Post('demo/auctions/:id/close-book-now')
  @HttpCode(200)
  async closeBookNow(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string) {
    if (this.env.APP_MODE !== 'demo') throw new DomainError('DEMO_ONLY', 404);
    return this.jobs.demoCloseBookNow(a.userId, id, ip);
  }
}
