import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  LANGS,
  approvalDecisionSchema,
  buyerDefaultSchema,
  dealExtendSchema,
  dealReasonSchema,
  dealRefuseSchema,
  finalReviewSchema,
  notaryMeetingSchema,
} from '@jso/shared';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { AdminAuth, Auth, ClientIp, CurrentAuth } from '../../common/auth/auth.decorators';
import type { AuthContext } from '../../common/http/request-context';
import { Idempotent } from '../../common/idempotency/idempotent.decorator';
import { DomainError } from '../../common/errors/domain-error';
import { DealQuery } from './deal.query';
import { DealService } from './deal.service';

const langQuery = z.object({ lang: z.enum(LANGS).default('ru') });
const actor = (a: AuthContext, ip: string) => ({ userId: a.userId, actingSubject: a.actingSubject, ip });

/**
 * The parties' side of a deal. No `notFrozen` here on purpose: a seller frozen for silence must still be able
 * to answer on this very deal (docs/01 §5).
 */
@ApiTags('deals')
@Controller('api/v1')
@Auth()
export class DealController {
  constructor(
    private readonly deals: DealService,
    private readonly query: DealQuery,
  ) {}

  @Get('me/deals')
  list(@CurrentAuth() a: AuthContext, @Query() q: unknown) {
    return this.query.myList(a.userId, langQuery.parse(q).lang);
  }

  @Get('deals/:id')
  one(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: unknown) {
    return this.query.one(a.userId, id, langQuery.parse(q).lang);
  }

  @Post('deals/:id/agree')
  @Idempotent()
  @HttpCode(200)
  async agree(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string) {
    const d = await this.deals.sellerAgree(actor(a, ip), id);
    return { id: d.id, status: d.status };
  }

  /** Sends the SMS code that confirms a refusal (seller: before answering; buyer: after the agreement). */
  @Post('deals/:id/refuse/code')
  @HttpCode(200)
  async refuseCode(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { role } = z.object({ role: z.enum(['SELLER', 'BUYER']) }).parse(body);
    return this.deals.requestCode(a.userId, id, role);
  }

  @Post('deals/:id/refuse')
  @Idempotent()
  @HttpCode(200)
  async refuse(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const d = await this.deals.sellerRefuse(actor(a, ip), id, dealRefuseSchema.parse(body).code);
    return { id: d.id, status: d.status };
  }

  @Post('deals/:id/buyer-refuse')
  @Idempotent()
  @HttpCode(200)
  async buyerRefuse(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const d = await this.deals.buyerRefuse(actor(a, ip), id, dealRefuseSchema.parse(body).code);
    return { id: d.id, status: d.status };
  }

  @Post('deals/:id/confirm')
  @Idempotent()
  @HttpCode(200)
  async confirm(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string) {
    const d = await this.deals.confirmCompletion(actor(a, ip), id);
    return { id: d.id, status: d.status, sellerConfirmed: !!d.sellerConfirmedAt, buyerConfirmed: !!d.buyerConfirmedAt };
  }

  @Post('backup-offers/:id/accept')
  @Idempotent()
  @HttpCode(200)
  async accept(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string) {
    const r = await this.deals.acceptOffer(actor(a, ip), id);
    return { offerId: r.offer.id, status: r.offer.status, dealId: r.deal.id };
  }

  @Post('backup-offers/:id/decline')
  @Idempotent()
  @HttpCode(200)
  async decline(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string) {
    await this.deals.declineOffer(actor(a, ip), id);
    return { offerId: id, status: 'DECLINED' };
  }
}

@ApiTags('admin: deals')
@Controller('api/v1/admin')
@AdminAuth()
export class AdminDealController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly deals: DealService,
    private readonly query: DealQuery,
  ) {}

  @Get('deals')
  board(@Query() q: unknown) {
    return this.query.board(langQuery.parse(q).lang);
  }

  @Get('deals/:id')
  one(@Param('id', ParseUUIDPipe) id: string, @Query() q: unknown) {
    return this.query.adminOne(id, langQuery.parse(q).lang);
  }

  @Post('deals/:id/meeting')
  @HttpCode(200)
  async meeting(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const d = await this.deals.setMeeting(a.userId, id, notaryMeetingSchema.parse(body), ip);
    return { id: d.id, status: d.status };
  }

  /** «Договор подписан, оплата остатка подтверждена» — also the review outcome «Сделка состоялась». */
  @Post('deals/:id/signed')
  @Idempotent()
  @HttpCode(200)
  async signed(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const { reason } = z.object({ reason: z.string().trim().max(1000).optional() }).parse(body ?? {});
    const d = await this.deals.markSigned(a.userId, id, reason ?? null, ip);
    return { id: d.id, status: d.status };
  }

  @Post('deals/:id/extend')
  @Idempotent()
  @HttpCode(200)
  async extend(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const dto = dealExtendSchema.parse(body);
    const d = await this.deals.extend(a.userId, id, new Date(dto.until), dto.reason, ip);
    return { id: d.id, status: d.status, notaryDeadlineAt: d.notaryDeadlineAt };
  }

  /** First of two admins: asks for the buyer's default (penalty and ban). */
  @Post('deals/:id/default')
  @Idempotent()
  @HttpCode(200)
  async requestDefault(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const ap = await this.deals.requestDefault(a.userId, id, buyerDefaultSchema.parse(body), ip);
    return { approvalId: ap.id, status: ap.status };
  }

  /** Second admin: approve or reject. */
  @Post('approvals/:id/decide')
  @Idempotent()
  @HttpCode(200)
  async decide(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const dto = approvalDecisionSchema.parse(body);
    const r = await this.deals.decideDefault(a.userId, id, dto.approve, dto.note ?? null, ip);
    return { approvalId: r.approval.id, status: r.approval.status, dealStatus: r.deal.status };
  }

  @Post('deals/:id/complete')
  @Idempotent()
  @HttpCode(200)
  async complete(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const dto = finalReviewSchema.parse(body);
    const d = await this.deals.complete(a.userId, id, dto.note ?? null, ip);
    return { id: d.id, status: d.status, feeTiyn: d.feeTiyn, feeDebtTiyn: d.feeDebtTiyn };
  }

  @Post('deals/:id/fee-debt-paid')
  @Idempotent()
  @HttpCode(200)
  async feeDebtPaid(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const d = await this.deals.markFeeDebtPaid(a.userId, id, dealReasonSchema.parse(body).reason, ip);
    return { id: d.id, feeDebtPaid: !!d.feeDebtPaidAt };
  }

  /** Demo only: brings the nearest deadline of the deal to "now" (24 h, 72 h, notary term, the runner-up's 24 h). */
  @Post('demo/deals/:id/skip')
  @HttpCode(200)
  skip(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string) {
    if (this.env.APP_MODE !== 'demo') throw new DomainError('DEMO_ONLY', 404);
    return this.deals.demoSkip(a.userId, id, ip);
  }
}
