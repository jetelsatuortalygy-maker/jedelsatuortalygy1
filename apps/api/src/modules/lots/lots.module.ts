import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module';
import { SanctionsModule } from '../sanctions/sanctions.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AdminLotsController, CatalogController, SellerLotsController, SellerPortfolioController } from './lots.controller';
import { LotGuards, LotsService } from './lots.service';
import { LotsAdminService } from './lots-admin.service';
import { CatalogService } from './catalog.service';
import { WalletModule } from '../wallet/wallet.module';

@Module({
  imports: [FilesModule, SanctionsModule, NotificationsModule, WalletModule],
  controllers: [CatalogController, SellerLotsController, SellerPortfolioController, AdminLotsController],
  providers: [LotGuards, LotsService, LotsAdminService, CatalogService],
  exports: [LotGuards, LotsService],
})
export class LotsModule {}
