import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  bankBalanceSchema,
  manualOpFailedSchema,
  manualOpSentSchema,
  manualPayoutsQuerySchema,
  manualTransfersQuerySchema,
  receiptSubmitSchema,
  requisitesChangeSchema,
  transferConfirmSchema,
  transferRejectSchema,
} from '@jso/shared';
import { AdminAuth, Auth, ClientIp, CurrentAuth } from '../../common/auth/auth.decorators';
import type { AuthContext } from '../../common/http/request-context';
import { Idempotent } from '../../common/idempotency/idempotent.decorator';
import { AgreementsService } from './agreements.service';
import { ManualPayoutsService } from './manual-payouts.service';
import { ManualTransfersService } from './manual-transfers.service';
import { PaymentRequisitesService } from './payment-requisites.service';

const actor = (a: AuthContext, ip: string) => ({ userId: a.userId, ip });

/** The payer's side of a transfer by requisites (docs/09 §2.2) and their deposit agreements (§2.6). */
@ApiTags('manual-payments')
@Controller('api/v1')
@Auth()
export class ManualPaymentsController {
  constructor(
    private readonly transfers: ManualTransfersService,
    private readonly agreements: AgreementsService,
  ) {}

  @Get('payments/:id/transfer')
  transfer(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.transfers.payerView(a.userId, id);
  }

  @Post('payments/:id/transfer/receipt')
  @Idempotent()
  @HttpCode(200)
  receipt(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    return this.transfers.submitReceipt(actor(a, ip), id, receiptSubmitSchema.parse(body));
  }

  @Post('payments/:id/transfer/cancel')
  @HttpCode(200)
  cancel(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string) {
    return this.transfers.cancel(actor(a, ip), id);
  }

  @Get('me/transfers')
  myOpen(@CurrentAuth() a: AuthContext) {
    return this.transfers.openForUser(a.userId);
  }

  @Get('me/agreements')
  myAgreements(@CurrentAuth() a: AuthContext) {
    return this.agreements.mine(a.userId);
  }

  @Get('me/agreements/:id/file')
  agreementFile(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.agreements.fileUrl(id, a.userId, false);
  }
}

/** Administrators: receipts against the bank statement, withdrawals sent by hand, the recipient requisites, bank balance. */
@ApiTags('admin')
@Controller('api/v1/admin')
@AdminAuth()
export class AdminManualPaymentsController {
  constructor(
    private readonly transfers: ManualTransfersService,
    private readonly payouts: ManualPayoutsService,
    private readonly requisites: PaymentRequisitesService,
    private readonly agreements: AgreementsService,
  ) {}

  @Get('manual-transfers')
  list(@Query() q: unknown) {
    return this.transfers.adminList(manualTransfersQuerySchema.parse(q).status);
  }

  @Get('manual-transfers/counters')
  counters() {
    return this.transfers.counters();
  }

  @Get('manual-transfers/:id')
  one(@Param('id', ParseUUIDPipe) id: string) {
    return this.transfers.adminOne(id);
  }

  @Post('manual-transfers/:id/confirm')
  @Idempotent()
  @HttpCode(200)
  confirm(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const dto = transferConfirmSchema.parse(body);
    return this.transfers.confirm(actor(a, ip), id, { receivedTenge: dto.receivedTenge, bankRef: dto.bankRef });
  }

  @Post('manual-transfers/:id/reject')
  @HttpCode(200)
  reject(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    return this.transfers.reject(actor(a, ip), id, transferRejectSchema.parse(body));
  }

  @Get('manual-payouts')
  payoutsList(@Query() q: unknown) {
    return this.payouts.list(manualPayoutsQuerySchema.parse(q).status);
  }

  /** Full requisites of the recipient for the bank app; every opening is audited. */
  @Post('manual-payouts/:id/reveal')
  @HttpCode(200)
  reveal(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string) {
    return this.payouts.reveal(actor(a, ip), id);
  }

  @Post('manual-payouts/:id/sent')
  @Idempotent()
  @HttpCode(200)
  sent(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    return this.payouts.sent(actor(a, ip), id, manualOpSentSchema.parse(body));
  }

  @Post('manual-payouts/:id/failed')
  @HttpCode(200)
  failed(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    return this.payouts.failed(actor(a, ip), id, manualOpFailedSchema.parse(body));
  }

  @Get('agreements/:id/file')
  agreementFile(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.agreements.fileUrl(id, a.userId, true);
  }

  @Get('operator/payment-requisites')
  paymentRequisites() {
    return this.requisites.view();
  }

  @Post('operator/payment-requisites/code')
  @AdminAuth(['OWNER'])
  @HttpCode(200)
  paymentRequisitesCode(@CurrentAuth() a: AuthContext) {
    return this.requisites.requestCode(a.userId);
  }

  /** Owner + SMS code → a request that a second administrator approves; the old requisites stay in force until then. */
  @Put('operator/payment-requisites')
  @AdminAuth(['OWNER'])
  @HttpCode(200)
  changePaymentRequisites(@CurrentAuth() a: AuthContext, @Body() body: unknown, @ClientIp() ip: string) {
    return this.requisites.requestChange(actor(a, ip), requisitesChangeSchema.parse(body));
  }

  /** The last «остаток по выписке» check, for «Финансы». */
  @Get('finance/bank-balance')
  lastBankBalance() {
    return this.requisites.lastCheck();
  }

  @Post('finance/bank-balance')
  @HttpCode(200)
  bankBalance(@CurrentAuth() a: AuthContext, @Body() body: unknown, @ClientIp() ip: string) {
    return this.requisites.bankBalance(actor(a, ip), bankBalanceSchema.parse(body));
  }
}
