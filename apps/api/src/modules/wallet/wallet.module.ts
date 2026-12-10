import { Inject, Injectable, Logger, Module, OnApplicationBootstrap, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { OutboxRegistry } from '../../common/outbox/outbox.registry';
import { RedisService } from '../../common/redis/redis.service';
import { PAYMENT_PROVIDERS, type PaymentProviders } from '../../providers/payments/payment.port';
import { PaymentSimulator, SIM_WEBHOOK_OUTBOX, type SimWebhook } from '../../providers/payments/payment.simulator';
import { SanctionsModule } from '../sanctions/sanctions.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { NotificationService } from '../notifications/notification.service';
import { LegalModule } from '../legal/legal.module';
import { ConfirmationsModule } from '../deals/confirmation.service';
import { ParticipationExitService } from './participation-exit.service';
import { PaymentTermsService } from './payment-terms.service';
import { LedgerService } from '../ledger/ledger.service';
import { ParticipationService } from './participation.service';
import { PaymentsService } from './payments.service';
import { RefundsService } from './refunds.service';
import { ListingFeeService } from './listing-fee.service';
import { WalletService } from './wallet.service';
import { AdminWalletController, DemoPayController, ListingFeeController, ParticipationController, WebhooksController } from './wallet.controller';

/** Background duties of the money module: lost notifications and the daily reconciliation (docs/06 §1). */
@Injectable()
export class WalletJobs implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('WalletJobs');
  private timers: NodeJS.Timeout[] = [];

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(PAYMENT_PROVIDERS) private readonly providers: PaymentProviders,
    private readonly registry: OutboxRegistry,
    private readonly payments: PaymentsService,
    private readonly ledger: LedgerService,
    private readonly redis: RedisService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
  ) {}

  onModuleInit(): void {
    // Simulated bank notifications travel through the same handler as real ones.
    this.registry.register(SIM_WEBHOOK_OUTBOX, async (p) => {
      const hook = p as SimWebhook;
      // The simulator may no longer be the current provider (a demo stand switched to transfers): its refunds still end.
      const sim = this.providers.has('simulator') ? this.providers.get('simulator') : null;
      if (sim instanceof PaymentSimulator) {
        const body = JSON.parse(hook.body) as { kind: string; providerId: string };
        if (body.kind === 'REFUND') await sim.markRefundDone(body.providerId);
      }
      await this.payments.handleWebhook(hook.headers, Buffer.from(hook.body), 'simulator', 'simulator');
    });
  }

  onApplicationBootstrap(): void {
    if (!this.env.RUN_WORKERS || this.env.NODE_ENV === 'test') return;
    this.timers.push(setInterval(() => void this.payments.sweepPending().catch((e) => this.logger.warn((e as Error).message)), 60_000));
    this.timers.push(setInterval(() => void this.dailyReconciliation().catch((e) => this.logger.warn((e as Error).message)), 10 * 60_000));
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearInterval(t);
  }

  /** Once per Almaty day, after 03:00. A mismatch is audited and the owners are alerted. */
  async dailyReconciliation(force = false): Promise<boolean | null> {
    const almaty = new Date(Date.now() + 5 * 3600_000);
    const day = almaty.toISOString().slice(0, 10);
    if (!force) {
      if (almaty.getUTCHours() < 3) return null;
      const first = await this.redis.client.set(`ledger:reconciled:${day}`, '1', 'EX', 3 * 86_400, 'NX');
      if (first !== 'OK') return null;
    }
    const r = await this.ledger.reconcile();
    await this.tx.run(async (db) => {
      await this.audit.record(db, {
        action: r.ok ? 'LEDGER_RECONCILED' : 'LEDGER_RECONCILIATION_FAILED',
        targetType: 'ledger',
        data: {
          day,
          totalTiyn: r.totalTiyn.toString(),
          cacheMismatches: r.cacheMismatches.length,
          unbalancedEntries: r.unbalancedEntries,
          clearingLedgerTiyn: r.clearingLedgerTiyn.toString(),
          clearingExpectedTiyn: r.clearingExpectedTiyn.toString(),
          listingFeesHeldTiyn: r.listingFeesHeldTiyn.toString(),
          listingFeesExpectedTiyn: r.listingFeesExpectedTiyn.toString(),
        },
      });
      if (!r.ok) {
        const owners = await db.user.findMany({ where: { roles: { has: 'OWNER' }, status: 'ACTIVE' }, select: { id: true } });
        for (const o of owners) await this.notifications.notify(db, { userId: o.id, type: 'LEDGER_MISMATCH', dedupeKey: `ledger-mismatch:${day}` });
      }
    });
    if (!r.ok) this.logger.error(`Ledger reconciliation failed for ${day}`);
    return r.ok;
  }
}

/** Wallet, deposit payments, admission and refunds (stage 4); the seller's entry fee (stage 10). */
@Module({
  imports: [SanctionsModule, NotificationsModule, LegalModule, ConfirmationsModule],
  controllers: [ParticipationController, ListingFeeController, WebhooksController, DemoPayController, AdminWalletController],
  providers: [RefundsService, ParticipationService, ParticipationExitService, ListingFeeService, PaymentsService, PaymentTermsService, WalletService, WalletJobs],
  exports: [ParticipationService, PaymentsService, RefundsService, ListingFeeService, PaymentTermsService, WalletService, WalletJobs],
})
export class WalletModule {}
