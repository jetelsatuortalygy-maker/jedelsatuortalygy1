import { Inject, Injectable, Logger, Module, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { AccountsModule } from '../accounts.module';
import { WalletModule } from '../wallet/wallet.module';
import { ConfirmationsModule } from './confirmation.service';
import { AdminDealController, DealController } from './deal.controller';
import { DealQuery } from './deal.query';
import { DealService } from './deal.service';

/** Deal deadlines (24 h, 72 h, the notary term, the runner-up's 24 h) are checked once a second. */
@Injectable()
export class DealJobs implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('DealJobs');
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly deals: DealService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.env.RUN_WORKERS || this.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.safeTick(), 1000);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async safeTick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.deals.tick();
    } catch (e) {
      this.logger.warn(`tick failed: ${(e as Error).message}`);
    } finally {
      this.busy = false;
    }
  }
}

@Module({
  imports: [AccountsModule, WalletModule, ConfirmationsModule],
  controllers: [DealController, AdminDealController],
  providers: [DealService, DealQuery, DealJobs],
  exports: [DealService, DealQuery, ConfirmationsModule],
})
export class DealsModule {}
