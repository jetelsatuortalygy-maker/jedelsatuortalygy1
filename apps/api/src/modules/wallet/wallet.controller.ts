import { Body, Controller, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  adminJournalQuerySchema,
  adminListingFeeRefundSchema,
  adminPaymentsQuerySchema,
  adminRefundsQuerySchema,
  applySchema,
  demoPayActionSchema,
  LANGS,
  listingFeeWaiveSchema,
  pageSchema,
  exitParticipationSchema,
  payFromBalanceSchema,
  reasonSchema,
  termsCodeSchema,
} from '@jso/shared';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { AdminAuth, Auth, ClientIp, CurrentAuth } from '../../common/auth/auth.decorators';
import type { AuthContext } from '../../common/http/request-context';
import { Idempotent } from '../../common/idempotency/idempotent.decorator';
import { DomainError } from '../../common/errors/domain-error';
import { OutboxService } from '../../common/outbox/outbox.service';
import { PrismaService } from '../../common/db/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { PAYMENT_PROVIDER, PAYMENT_PROVIDERS, type PaymentProvider, type PaymentProviders } from '../../providers/payments/payment.port';
import { PaymentSimulator, SIM_REFUND_FAIL_KEY, SIM_WEBHOOK_OUTBOX } from '../../providers/payments/payment.simulator';
import { ParticipationService } from './participation.service';
import { PaymentsService } from './payments.service';
import { RefundsService } from './refunds.service';
import { WalletService } from './wallet.service';
import { ListingFeeService } from './listing-fee.service';
import { PaymentTermsService } from './payment-terms.service';
import { ParticipationExitService } from './participation-exit.service';

const langQuery = z.object({ lang: z.enum(LANGS).default('ru') });
const payFromSchema = z.object({ payFrom: z.enum(['TRANSFER', 'BALANCE']).optional() });

@ApiTags('participation')
@Controller('api/v1')
export class ParticipationController {
  constructor(
    private readonly participations: ParticipationService,
    private readonly payments: PaymentsService,
    private readonly wallet: WalletService,
    private readonly terms: PaymentTermsService,
    private readonly exits: ParticipationExitService,
  ) {}

  @Get('auctions/:id/participation')
  @Auth()
  state(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: unknown) {
    return this.participations.state(a.userId, a.actingSubject, id, langQuery.parse(q).lang);
  }

  /** «До ТОО»: the SMS code that accepts the advance terms of this auction (docs/09 §1.2). */
  @Post('auctions/:id/participation/code')
  @Auth({ notFrozen: true })
  @HttpCode(200)
  applyCode(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    if (!this.payments.manual) throw new DomainError('NOT_MANUAL_MODE', 404);
    const { payFrom } = payFromSchema.parse(body ?? {});
    return this.terms.requestTermsCode(a.userId, { kind: 'auction', auctionId: id }, payFrom === 'BALANCE');
  }

  /** Apply for an auction (accepting the deposit terms and the public offer; in the «до ТОО» mode with the SMS code). */
  @Post('auctions/:id/participation')
  @Auth({ notFrozen: true })
  @HttpCode(200)
  async apply(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Query() q: unknown, @ClientIp() ip: string) {
    applySchema.parse(body);
    const lang = langQuery.parse(q).lang;
    if (!this.payments.manual) return this.participations.apply(a.userId, a.actingSubject, id, lang, ip);
    const existing = await this.participations.existing(a.userId, id);
    if (existing) return existing;
    const code = termsCodeSchema.partial().parse(body).code;
    const { payFrom } = payFromSchema.parse(body);
    const proof = await this.terms.consumeTermsCode(a.userId, { kind: 'auction', auctionId: id }, code);
    const part = await this.participations.apply(a.userId, a.actingSubject, id, lang, ip, proof);
    if (payFrom !== 'BALANCE') return part;
    // One code: the application and the advance from the balance (docs/09 §2.5). If the balance is short, the
    // participation stays awaiting payment and the error says why; a transfer is still possible.
    const payment = await this.payments.payDepositFromBalance(a.userId, a.actingSubject, part.id, proof, lang, ip);
    return { ...part, payment };
  }

  /** Start (or continue) the deposit payment: returns the provider's payment page. */
  @Post('participations/:id/deposit')
  @Auth({ notFrozen: true })
  @Idempotent()
  @HttpCode(200)
  deposit(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string) {
    return this.payments.startDeposit(a.userId, a.actingSubject, id, ip);
  }

  /** Stage 15: SMS code to pay the whole advance from the available balance. */
  @Post('participations/:id/deposit/from-balance/code')
  @Auth({ notFrozen: true })
  @HttpCode(200)
  balanceCode(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.terms.requestBalanceCode(a.userId, { kind: 'participation', participationId: id });
  }

  /** Stage 15 (docs/09 §2.5): the advance from the balance; admission at once, no receipt. */
  @Post('participations/:id/deposit/from-balance')
  @Auth({ notFrozen: true })
  @Idempotent()
  @HttpCode(200)
  async fromBalance(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Query() q: unknown, @ClientIp() ip: string) {
    const { code } = payFromBalanceSchema.parse(body);
    const proof = await this.terms.consumeBalanceCode(a.userId, { kind: 'participation', participationId: id }, code);
    return this.payments.payDepositFromBalance(a.userId, a.actingSubject, id, proof, langQuery.parse(q).lang, ip);
  }

  /** Stage 16 (docs/09 §3.7): the SMS code for «Выйти и вернуть аванс» of a postponed auction. */
  @Post('participations/:id/exit/code')
  @Auth()
  @HttpCode(200)
  exitCode(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.exits.requestCode(a.userId, id);
  }

  /** Leaves a postponed auction: the advance goes back at once (to the balance in the «до ТОО» mode). */
  @Post('participations/:id/exit')
  @Auth()
  @Idempotent()
  @HttpCode(200)
  exit(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const { code } = exitParticipationSchema.parse(body);
    return this.exits.exit(a.userId, id, code, ip);
  }

  @Get('payments/:id')
  @Auth()
  payment(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.get(a.userId, id);
  }

  /** The browser came back from the payment page: the server asks the provider itself. */
  @Post('payments/:id/sync')
  @Auth()
  @HttpCode(200)
  sync(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.sync(id, a.userId);
  }

  @Get('me/wallet')
  @Auth()
  myWallet(@CurrentAuth() a: AuthContext, @Query() q: unknown) {
    return this.wallet.wallet(a.userId, langQuery.parse(q).lang);
  }

  @Get('me/wallet/entries')
  @Auth()
  myEntries(@CurrentAuth() a: AuthContext, @Query() q: unknown) {
    const p = pageSchema.merge(langQuery).parse(q);
    return this.wallet.entries(a.userId, p.lang, p.page, p.pageSize);
  }

  @Get('me/participations')
  @Auth()
  myParticipations(@CurrentAuth() a: AuthContext, @Query() q: unknown) {
    return this.participations.myList(a.userId, langQuery.parse(q).lang);
  }
}

/**
 * The seller's entry fee of a lot (docs/08 §2): state, card payment, refund while the lot is a draft. Only the seller
 * who created the lot (its money is on that user's balance); a stranger gets 404.
 */
@ApiTags('seller')
@Controller('api/v1/lots')
export class ListingFeeController {
  constructor(
    private readonly fees: ListingFeeService,
    private readonly payments: PaymentsService,
    private readonly terms: PaymentTermsService,
  ) {}

  @Get(':id/listing-fee')
  @Auth()
  state(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.fees.viewForSeller(a.userId, id);
  }

  /** «До ТОО»: the SMS code that accepts the guarantee deposit terms of this lot (docs/09 §1.2). */
  @Post(':id/listing-fee/code')
  @Auth({ notFrozen: true })
  @HttpCode(200)
  payCode(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    if (!this.payments.manual) throw new DomainError('NOT_MANUAL_MODE', 404);
    return this.terms.requestTermsCode(a.userId, { kind: 'lot', lotId: id });
  }

  /**
   * Start (or continue) paying the fee: returns the provider's payment page; a fee not required is waived at once.
   * «До ТОО»: a new payment needs the SMS code (`code`) that accepts the guarantee deposit terms.
   */
  @Post(':id/listing-fee/pay')
  @Auth({ notFrozen: true })
  @Idempotent()
  @HttpCode(200)
  async pay(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Query() q: unknown, @ClientIp() ip: string) {
    if (!this.payments.manual) return this.payments.startListingFee(a.userId, a.actingSubject, id, ip);
    const view = await this.fees.viewForSeller(a.userId, id);
    // An open transfer is continued without a new code; a fee that is not required is waived as before.
    if (view.payment?.status === 'PENDING' || !view.payable || !view.required) return this.payments.startListingFee(a.userId, a.actingSubject, id, ip);
    const code = termsCodeSchema.partial().parse(body ?? {}).code;
    const proof = await this.terms.consumeTermsCode(a.userId, { kind: 'lot', lotId: id }, code);
    return this.payments.startListingFee(a.userId, a.actingSubject, id, ip, { proof, lang: langQuery.parse(q).lang });
  }

  /** Stage 15: SMS code to pay the whole guarantee deposit from the available balance. */
  @Post(':id/listing-fee/pay-from-balance/code')
  @Auth({ notFrozen: true })
  @HttpCode(200)
  balanceCode(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.terms.requestBalanceCode(a.userId, { kind: 'lot', lotId: id });
  }

  /** Stage 15 (docs/09 §2.5): the guarantee deposit from the balance; PAID at once, no receipt. */
  @Post(':id/listing-fee/pay-from-balance')
  @Auth({ notFrozen: true })
  @Idempotent()
  @HttpCode(200)
  async payFromBalance(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Query() q: unknown, @ClientIp() ip: string) {
    const { code } = payFromBalanceSchema.parse(body);
    const proof = await this.terms.consumeBalanceCode(a.userId, { kind: 'lot', lotId: id }, code);
    return this.payments.payListingFeeFromBalance(a.userId, a.actingSubject, id, proof, langQuery.parse(q).lang, ip);
  }

  /** «Вернуть взнос»: only a PAID fee of a draft or a lot returned for changes. */
  @Post(':id/listing-fee/refund')
  @Auth({ notFrozen: true })
  @Idempotent()
  @HttpCode(200)
  refund(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string) {
    return this.fees.refundBySeller(a.userId, id, { actorUserId: a.userId, actingSubject: a.actingSubject, ip });
  }
}

/** Provider notifications. Public route: authenticity is proven by the signature only. */
@ApiTags('webhooks')
@Controller('api/v1/webhooks')
export class WebhooksController {
  constructor(
    private readonly payments: PaymentsService,
    @Inject(PAYMENT_PROVIDERS) private readonly providers: PaymentProviders,
  ) {}

  @Post('freedompay')
  @HttpCode(200)
  async freedompay(@Req() req: RawBodyRequest<Request>, @Headers() headers: Record<string, string>, @ClientIp() ip: string, @Res() res: Response) {
    const raw = req.rawBody ?? Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));
    // Freedom Pay's notifications are checked with its own key also after a switch to transfers (go-live §7); a stand
    // without its keys serves the current provider here (the demo simulator signs for this address).
    const from = this.providers.has('freedompay') ? 'freedompay' : this.providers.current.name;
    await this.payments.handleWebhook(headers, raw, ip, from);
    const out = this.providers.get(from).webhookResponse(true);
    res.type(out.contentType).send(out.body);
  }
}

/** The simulated payment form (docs/05). Exists only with the simulator in demo mode. */
@ApiTags('demo')
@Controller('api/v1/demo/pay')
export class DemoPayController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly payments: PaymentsService,
    private readonly outbox: OutboxService,
    private readonly prisma: PrismaService,
  ) {}

  private sim(): PaymentSimulator {
    if (this.env.APP_MODE !== 'demo' || !(this.provider instanceof PaymentSimulator)) throw new DomainError('DEMO_ONLY', 404);
    return this.provider;
  }

  @Get(':id')
  async info(@Param('id') id: string) {
    const op = await this.sim().operation(id);
    if (!op || op.kind !== 'PAYMENT') throw new DomainError('NOT_FOUND', 404);
    return { id: op.id, amountTiyn: op.amountTiyn, description: op.description, status: op.status, returnUrl: op.returnUrl };
  }

  /** success | fail | delayed (notification 30 s later) | double (the same notification twice). */
  @Post(':id')
  @HttpCode(200)
  async act(@Param('id') id: string, @Body() body: unknown, @ClientIp() ip: string) {
    const sim = this.sim();
    const { action } = demoPayActionSchema.parse(body);
    const hook = await sim.decide(id, action !== 'fail');
    if (!hook) throw new DomainError('NOT_FOUND', 404);
    const op = await sim.operation(id);
    if (action === 'delayed') {
      await this.outbox.enqueue(this.prisma, { type: SIM_WEBHOOK_OUTBOX, payload: { ...hook }, dedupeKey: `sim-webhook:${id}`, delayMs: 30_000 });
    } else {
      const deliveries = action === 'double' ? 2 : 1;
      for (let i = 0; i < deliveries; i++) await this.payments.handleWebhook(hook.headers, Buffer.from(hook.body), ip, 'simulator');
    }
    return { status: op?.status, returnUrl: op?.returnUrl };
  }
}

@ApiTags('admin')
@Controller('api/v1/admin')
@AdminAuth()
export class AdminWalletController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly wallet: WalletService,
    private readonly refunds: RefundsService,
    private readonly participations: ParticipationService,
    private readonly fees: ListingFeeService,
    private readonly redis: RedisService,
  ) {}

  @Get('payments')
  payments(@Query() q: unknown) {
    return this.wallet.adminPayments(adminPaymentsQuerySchema.parse(q));
  }

  @Get('refunds')
  refundsList(@Query() q: unknown) {
    return this.wallet.adminRefunds(adminRefundsQuerySchema.parse(q));
  }

  @Post('refunds/:id/retry')
  @Idempotent()
  @HttpCode(200)
  async retry(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    await this.refunds.retry(a.userId, id, reasonSchema.parse(body).reason, ip);
    return { ok: true };
  }

  /** Waive the seller's entry fee of a lot that has not paid it (audited, with a reason). */
  @Post('lots/:id/listing-fee/waive')
  @Idempotent()
  @HttpCode(200)
  waive(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    return this.fees.adminWaive(a.userId, id, listingFeeWaiveSchema.parse(body).reason, ip);
  }

  /**
   * «Вернуть взнос продавца» (S146): a PAID fee of a lot no auction depends on goes back to the seller's card, with a
   * reason (audited). Repeating with the same Idempotency-Key gives the same answer.
   */
  @Post('lots/:id/listing-fee/refund')
  @Idempotent()
  @HttpCode(200)
  adminRefund(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @ClientIp() ip: string) {
    return this.fees.adminRefund(a.userId, id, adminListingFeeRefundSchema.parse(body).reason, ip);
  }

  @Get('lots/:id/participations')
  admissions(@Param('id', ParseUUIDPipe) id: string) {
    return this.participations.adminListForLot(id);
  }

  @Get('finance')
  finance() {
    return this.wallet.adminFinance();
  }

  @Get('finance/journal')
  journal(@Query() q: unknown) {
    return this.wallet.adminJournal(adminJournalQuerySchema.parse(q));
  }

  /** Demo switch: make the simulated bank decline refunds (to try the manual retry). */
  @Get('demo/psp')
  async pspMode() {
    if (this.env.APP_MODE !== 'demo') throw new DomainError('DEMO_ONLY', 404);
    return { refundFail: (await this.redis.client.get(SIM_REFUND_FAIL_KEY)) === '1' };
  }

  @Post('demo/psp')
  @HttpCode(200)
  async setPspMode(@Body() body: unknown) {
    if (this.env.APP_MODE !== 'demo') throw new DomainError('DEMO_ONLY', 404);
    const { refundFail } = z.object({ refundFail: z.boolean() }).parse(body);
    if (refundFail) await this.redis.client.set(SIM_REFUND_FAIL_KEY, '1');
    else await this.redis.client.del(SIM_REFUND_FAIL_KEY);
    return { refundFail };
  }
}
