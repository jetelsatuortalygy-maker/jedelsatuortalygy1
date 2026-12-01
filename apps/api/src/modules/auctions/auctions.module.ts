import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminAuctionController, AuctionController } from './auction.controller';
import { AuctionEngine } from './auction.engine';
import { AuctionJobs } from './auction.jobs';
import { AuctionQuery } from './auction.query';

@Module({
  imports: [FilesModule, NotificationsModule, WalletModule],
  controllers: [AuctionController, AdminAuctionController],
  providers: [AuctionEngine, AuctionQuery, AuctionJobs],
  exports: [AuctionEngine, AuctionQuery],
})
export class AuctionsModule {}
