import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { kycApproveSchema, kycRejectSchema, kycSubmitSchema } from '@jso/shared';
import { AdminAuth, Auth, CurrentAuth } from '../../common/auth/auth.decorators';
import { Idempotent } from '../../common/idempotency/idempotent.decorator';
import { Client } from '../../common/http/client';
import type { AuthContext } from '../../common/http/request-context';
import type { ClientInfo } from '../auth/auth.service';
import { KycService } from './kyc.service';

/** The person's анкета (docs/09 §1.3). */
@ApiTags('me')
@Controller('api/v1/me/kyc')
@Auth()
export class KycController {
  constructor(private readonly kyc: KycService) {}

  @Get()
  get(@CurrentAuth() auth: AuthContext) {
    return this.kyc.mine(auth.userId);
  }

  @Post()
  @HttpCode(200)
  @Idempotent()
  submit(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Client() client: ClientInfo) {
    return this.kyc.submit(auth.userId, kycSubmitSchema.parse(body), client.ip);
  }
}

/** «Верификации → Анкеты» in the admin panel: compare the photo with the анкета and decide. */
@ApiTags('admin')
@Controller('api/v1/admin/kyc')
@AdminAuth()
export class AdminKycController {
  constructor(private readonly kyc: KycService) {}

  @Get()
  queue(@Query() q: unknown) {
    const { status } = z
      .object({ status: z.enum(['PENDING', 'VERIFIED', 'REJECTED']).default('PENDING') })
      .parse(q);
    return this.kyc.queue(status);
  }

  @Get('count')
  async count() {
    return { pending: await this.kyc.pendingCount() };
  }

  @Get(':id')
  card(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.kyc.card(auth.userId, id, client.ip);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Idempotent()
  approve(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Client() client: ClientInfo,
  ) {
    return this.kyc.approve(auth.userId, id, kycApproveSchema.parse(body ?? {}).comment, client.ip);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Idempotent()
  reject(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Client() client: ClientInfo,
  ) {
    const dto = kycRejectSchema.parse(body);
    return this.kyc.reject(auth.userId, id, dto.reason, dto.comment, client.ip);
  }
}
