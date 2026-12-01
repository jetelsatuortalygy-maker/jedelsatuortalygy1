import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { TxService } from './tx.service';
import { ClockService } from '../clock/clock.service';

@Global()
@Module({
  providers: [PrismaService, TxService, ClockService],
  exports: [PrismaService, TxService, ClockService],
})
export class DbModule {}
