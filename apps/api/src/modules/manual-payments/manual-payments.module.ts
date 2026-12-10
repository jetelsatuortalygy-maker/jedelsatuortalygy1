import { Inject, Injectable, Logger, Module, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { LegalModule } from '../legal/legal.module';
import { ConfirmationsModule } from '../deals/confirmation.service';
import { SecurityModule } from '../security/security.module';
import { WalletModule } from '../wallet/wallet.module';
import { AgreementsService } from './agreements.service';
import { AdminManualPaymentsController, ManualPaymentsController } from './manual-payments.controller';
import { ManualPayoutsService } from './manual-payouts.service';
import { ManualTransfersService } from './manual-transfers.service';
import { PaymentRequisitesService } from './payment-requisites.service';

/** Once a minute: overdue receipt checks, expired transfers, overdue payouts by hand (docs/09 §2.3–2.5). */
@Injectable()
export class ManualPaymentsJobs implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('ManualPaymentsJobs');
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly transfers: ManualTransfersService,
    private readonly payouts: ManualPayoutsService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.env.RUN_WORKERS || this.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), 60_000);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    await this.transfers.sweep().catch((e: Error) => this.logger.warn(`transfers sweep failed: ${e.message}`));
    await this.payouts.sweepOverdue().catch((e: Error) => this.logger.warn(`payouts sweep failed: ${e.message}`));
  }
}

@Module({
  imports: [WalletModule, SecurityModule, LegalModule, ConfirmationsModule],
  controllers: [ManualPaymentsController, AdminManualPaymentsController],
  providers: [ManualTransfersService, ManualPayoutsService, PaymentRequisitesService, AgreementsService, ManualPaymentsJobs],
  exports: [ManualTransfersService, ManualPayoutsService, AgreementsService],
})
export class ManualPaymentsModule {}
