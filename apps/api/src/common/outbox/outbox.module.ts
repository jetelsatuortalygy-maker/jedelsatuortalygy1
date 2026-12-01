import { Global, Module } from '@nestjs/common';
import { OutboxService } from './outbox.service';
import { OutboxRegistry } from './outbox.registry';
import { OutboxWorker } from './outbox.worker';
import { AuditService } from '../audit/audit.service';

@Global()
@Module({
  providers: [OutboxService, OutboxRegistry, OutboxWorker, AuditService],
  exports: [OutboxService, OutboxRegistry, OutboxWorker, AuditService],
})
export class OutboxModule {}
