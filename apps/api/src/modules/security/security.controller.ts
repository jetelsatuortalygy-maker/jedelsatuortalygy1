import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import {
  PAYOUT_STATUSES,
  adjustmentSchema,
  approvalDecisionSchema,
  auditQuerySchema,
  codeSchema,
  disputeMessageSchema,
  disputeOpenSchema,
  disputeResolveSchema,
  manualBanSchema,
  payoutCodeSchema,
  payoutRequestSchema,
  phoneSchema,
  reasonSchema,
  refundOverrideSchema,
  requisiteSchema,
} from '@jso/shared';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { AdminAuth, Auth, ClientIp, CurrentAuth } from '../../common/auth/auth.decorators';
import type { AuthContext } from '../../common/http/request-context';
import { Idempotent } from '../../common/idempotency/idempotent.decorator';
import { DomainError } from '../../common/errors/domain-error';
import { ApprovalsService } from './approvals.service';
import { AuditQuery } from './audit.query';
import { DisputesService } from './disputes.service';
import { MoneyAdminService } from './money-admin.service';
import { PayoutsService } from './payouts.service';
import { PhoneChangeService } from './phone-change.service';
import { SanctionsAdminService } from './sanctions-admin.service';

const actor = (a: AuthContext, ip: string) => ({ userId: a.userId, ip });
const newPhoneSchema = z.object({ newPhone: phoneSchema, code: codeSchema.shape.code });

/** Requisites, withdrawals and the phone change of the signed-in user. Every step is confirmed by an SMS code. */
@ApiTags('security')
@Controller('api/v1/me')
@Auth()
export class MySecurityController {
  constructor(
    private readonly payouts: PayoutsService,
    private readonly phones: PhoneChangeService,
  ) {}

  @Get('requisites')
  requisites(@CurrentAuth() a: AuthContext) {
    return this.payouts.requisites(a.userId);
  }

  @Post('requisites/code')
  @HttpCode(200)
  requisitesCode(@CurrentAuth() a: AuthContext) {
    return this.payouts.requisitesCode(a.userId);
  }

  @Post('requisites')
  @HttpCode(200)
  setRequisites(@CurrentAuth() a: AuthContext, @Body() body: unknown, @ClientIp() ip: string) {
    return this.payouts.setRequisites(actor(a, ip), requisiteSchema.parse(body));
  }

  @Get('payouts')
  myPayouts(@CurrentAuth() a: AuthContext) {
    return this.payouts.myList(a.userId);
  }

  @Post('payouts/code')
  @HttpCode(200)
  payoutCode(@CurrentAuth() a: AuthContext, @Body() body: unknown) {
    return this.payouts.requestCode(a.userId, BigInt(payoutCodeSchema.parse(body).amountTiyn));
  }

  @Post('payouts')
  @Idempotent()
  @HttpCode(200)
  async payout(@CurrentAuth() a: AuthContext, @Body() body: unknown, @ClientIp() ip: string) {
    const dto = payoutRequestSchema.parse(body);
    const p = await this.payouts.request(actor(a, ip), BigInt(dto.amountTiyn), dto.code);
    return { id: p.id, status: p.status, amountTiyn: p.amountTiyn };
  }

  @Delete('payouts/:id')
  async cancel(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string) {
    const p = await this.payouts.cancel(actor(a, ip), id);
    return { id: p.id, status: p.status };
  }

  @Post('phone/change/code')
  @HttpCode(200)
  phoneCode(@CurrentAuth() a: AuthContext) {
    return this.phones.requestCode(a.userId);
  }

  @Post('phone/change/start')
  @HttpCode(200)
  phoneStart(@CurrentAuth() a: AuthContext, @Body() body: unknown, @ClientIp() ip: string) {
    const dto = newPhoneSchema.parse(body);
    return this.phones.start(actor(a, ip), dto.newPhone, dto.code);
  }

  @Post('phone/change/complete')
  @HttpCode(200)
  phoneComplete(@CurrentAuth() a: AuthContext, @Body() body: unknown, @ClientIp() ip: string) {
    const dto = newPhoneSchema.parse(body);
    return this.phones.complete(actor(a, ip), dto.newPhone, dto.code);
  }
}

/** Disputes of the parties of a deal. A frozen seller may still write here: it is about their own deal. */
@ApiTags('security')
@Controller('api/v1')
@Auth()
export class DisputeController {
  constructor(private readonly disputes: DisputesService) {}

  @Get('deals/:id/disputes')
  list(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.disputes.forDeal(a.userId, id);
  }

  @Post('deals/:id/disputes')
  @Idempotent()
  @HttpCode(200)
  async open(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const d = await this.disputes.open(actor(a, ip), id, disputeOpenSchema.parse(body));
    return { id: d.id, status: d.status };
  }

  @Post('disputes/:id/messages')
  @Idempotent()
  @HttpCode(200)
  async message(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    await this.disputes.message(actor(a, ip), id, disputeMessageSchema.parse(body), false);
    return { ok: true };
  }
}

@ApiTags('admin: security')
@Controller('api/v1/admin')
@AdminAuth()
export class AdminSecurityController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly approvals: ApprovalsService,
    private readonly payouts: PayoutsService,
    private readonly disputes: DisputesService,
    private readonly sanctions: SanctionsAdminService,
    private readonly money: MoneyAdminService,
    private readonly audit: AuditQuery,
  ) {}

  // ───────── approvals (four eyes) ─────────

  @Get('approvals')
  approvalsList(@Query() q: unknown) {
    return this.approvals.list(z.object({ status: z.enum(['PENDING', 'DECIDED']).default('PENDING') }).parse(q).status);
  }

  /** The second admin: approve or reject. The one who asked gets APPROVAL_SAME_ADMIN. */
  @Post('approvals/:id/decide')
  @Idempotent()
  @HttpCode(200)
  async decide(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const dto = approvalDecisionSchema.parse(body);
    const r = await this.approvals.decide(a.userId, id, dto.approve, dto.note ?? null, ip);
    return { approvalId: r.approval.id, status: r.approval.status, actionType: r.approval.actionType, ...r.extra };
  }

  // ───────── payouts ─────────

  @Get('payouts')
  payoutsList(@Query() q: unknown) {
    return this.payouts.adminList(z.object({ status: z.enum(PAYOUT_STATUSES).optional() }).parse(q).status);
  }

  /** First admin: «выплатить». */
  @Post('payouts/:id/approve')
  @Idempotent()
  @HttpCode(200)
  async payoutApprove(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const ap = await this.payouts.requestApproval(a.userId, id, reasonSchema.parse(body).reason, ip);
    return { approvalId: ap.id, status: ap.status };
  }

  @Post('payouts/:id/reject')
  @Idempotent()
  @HttpCode(200)
  async payoutReject(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const p = await this.payouts.reject(a.userId, id, reasonSchema.parse(body).reason, ip);
    return { id: p.id, status: p.status };
  }

  /** Demo only: lifts the 24-hour block after a change of requisites or phone, so the path can be shown at once. */
  @Post('users/:id/demo/lift-payout-cooldown')
  @HttpCode(200)
  async liftCooldown(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string) {
    if (this.env.APP_MODE !== 'demo') throw new DomainError('NOT_FOUND', 404);
    await this.payouts.demoLiftCooldown(a.userId, id, ip);
    return { ok: true };
  }

  // ───────── manual money actions ─────────

  @Post('ledger/adjustments')
  @Idempotent()
  @HttpCode(200)
  async adjustment(@CurrentAuth() a: AuthContext, @Body() body: unknown, @ClientIp() ip: string) {
    const ap = await this.money.requestAdjustment(a.userId, adjustmentSchema.parse(body), ip);
    return { approvalId: ap.id, status: ap.status };
  }

  @Get('refund-overrides/candidates')
  refundable() {
    return this.money.refundable();
  }

  @Post('refund-overrides')
  @Idempotent()
  @HttpCode(200)
  async refundOverride(@CurrentAuth() a: AuthContext, @Body() body: unknown, @ClientIp() ip: string) {
    const ap = await this.money.requestRefund(a.userId, refundOverrideSchema.parse(body), ip);
    return { approvalId: ap.id, status: ap.status };
  }

  // ───────── disputes ─────────

  @Get('disputes')
  disputesList() {
    return this.disputes.adminList();
  }

  @Get('disputes/:id')
  disputeOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.disputes.adminOne(id);
  }

  @Post('disputes/:id/messages')
  @Idempotent()
  @HttpCode(200)
  async disputeMessage(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    await this.disputes.message(actor(a, ip), id, disputeMessageSchema.parse(body), true);
    return { ok: true };
  }

  @Post('disputes/:id/resolve')
  @Idempotent()
  @HttpCode(200)
  async disputeResolve(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const d = await this.disputes.resolve(a.userId, id, disputeResolveSchema.parse(body).resolution, ip);
    return { id: d.id, status: d.status };
  }

  // ───────── sanctions ─────────

  @Get('sanctions')
  async sanctionsList() {
    const [bans, incidents] = await Promise.all([this.sanctions.list(), this.sanctions.incidents()]);
    return { bans, incidents };
  }

  @Post('sanctions')
  @Idempotent()
  @HttpCode(200)
  async ban(@CurrentAuth() a: AuthContext, @Body() body: unknown, @ClientIp() ip: string) {
    const b = await this.sanctions.ban(a.userId, manualBanSchema.parse(body), ip);
    return { id: b.id, status: b.status };
  }

  /** First admin asks to lift a ban; a different admin decides in the approvals queue. */
  @Post('sanctions/:id/unban')
  @Idempotent()
  @HttpCode(200)
  async unban(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const ap = await this.sanctions.requestUnban(a.userId, id, reasonSchema.parse(body).reason, ip);
    return { approvalId: ap.id, status: ap.status };
  }

  @Get('users/:id/relations')
  userRelations(@Param('id', ParseUUIDPipe) id: string) {
    return this.sanctions.relationsOfUser(id);
  }

  @Get('lots/:id/relations')
  lotRelations(@Param('id', ParseUUIDPipe) id: string) {
    return this.sanctions.relationsOfLot(id);
  }

  // ───────── audit ─────────

  @Get('audit')
  auditList(@Query() q: unknown) {
    return this.audit.list(auditQuerySchema.parse(q));
  }

  @Get('audit/export.csv')
  @Header('Cache-Control', 'no-store')
  async auditCsv(@Query() q: unknown, @Res() res: Response) {
    const csv = await this.audit.csv(auditQuerySchema.parse(q));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="audit.csv"');
    res.send(csv);
  }
}
