import { Inject, Injectable, Logger, Module, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { AccountsModule } from '../accounts.module';
import { DealsModule } from '../deals/deals.module';
import { FilesModule } from '../files/files.module';
import { LedgerModule } from '../ledger/ledger.module';
import { WalletModule } from '../wallet/wallet.module';
import { AuditQuery } from './audit.query';
import { DisputesService } from './disputes.service';
import { IpBanGuard } from './ip-ban.guard';
import { MoneyAdminService } from './money-admin.service';
import { PayoutsService } from './payouts.service';
import { PhoneChangeService } from './phone-change.service';
import { SanctionsAdminService } from './sanctions-admin.service';
import { AdminSecurityController, DisputeController, MySecurityController } from './security.controller';

/** Timed bans are marked as expired once a minute (the checks themselves compare the term on every request). */
@Injectable()
export class SecurityJobs implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('SecurityJobs');
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly sanctions: SanctionsAdminService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.env.RUN_WORKERS || this.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.sanctions.expire().catch((e: Error) => this.logger.warn(`expire failed: ${e.message}`)), 60_000);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }
}

@Module({
  imports: [AccountsModule, LedgerModule, WalletModule, DealsModule, FilesModule],
  controllers: [MySecurityController, DisputeController, AdminSecurityController],
  providers: [PayoutsService, PhoneChangeService, DisputesService, SanctionsAdminService, MoneyAdminService, AuditQuery, SecurityJobs, { provide: APP_GUARD, useClass: IpBanGuard }],
  exports: [PayoutsService, DisputesService, SanctionsAdminService, MoneyAdminService, PhoneChangeService],
})
export class SecurityModule {}
