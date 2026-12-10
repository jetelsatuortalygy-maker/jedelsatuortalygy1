import { Global, Module } from '@nestjs/common';
import { SanctionsService } from './sanctions.service';
import { KycGuard } from './kyc-guard.service';

@Global()
@Module({ providers: [SanctionsService, KycGuard], exports: [SanctionsService, KycGuard] })
export class SanctionsModule {}
