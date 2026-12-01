import { Global, Module } from '@nestjs/common';
import { SanctionsService } from './sanctions.service';

@Global()
@Module({ providers: [SanctionsService], exports: [SanctionsService] })
export class SanctionsModule {}
