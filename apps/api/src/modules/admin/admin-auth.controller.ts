import { Body, Controller, Get, HttpCode, Post, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { adminCodeSchema, adminMfaSchema, adminVerifySchema } from '@jso/shared';
import { AdminAuth, CurrentAuth } from '../../common/auth/auth.decorators';
import { Client } from '../../common/http/client';
import type { AuthContext } from '../../common/http/request-context';
import type { ClientInfo } from '../auth/auth.service';
import { AuthService } from '../auth/auth.service';
import { MeService } from '../me/me.service';
import { AdminAuthService } from './admin-auth.service';

@ApiTags('admin-auth')
@Controller('api/v1/admin/auth')
export class AdminAuthController {
  constructor(
    private readonly adminAuth: AdminAuthService,
    private readonly auth: AuthService,
    private readonly me: MeService,
  ) {}

  @Post('code')
  @HttpCode(200)
  code(@Body() body: unknown, @Client() client: ClientInfo) {
    return this.adminAuth.code(adminCodeSchema.parse(body), client);
  }

  @Post('verify')
  @HttpCode(200)
  verify(@Body() body: unknown, @Client() client: ClientInfo) {
    const dto = adminVerifySchema.parse(body);
    return this.adminAuth.verify({ iin: dto.iin, phone: dto.phone }, dto.code, client);
  }

  @Post('mfa')
  @HttpCode(200)
  mfa(@Body() body: unknown, @Client() client: ClientInfo, @Res({ passthrough: true }) res: Response) {
    const dto = adminMfaSchema.parse(body);
    return this.adminAuth.mfa(dto.mfaToken, dto.totp, client, res);
  }

  @Get('me')
  @AdminAuth()
  async whoami(@CurrentAuth() auth: AuthContext) {
    return this.me.view(auth.userId, 'PERSON');
  }

  @Post('logout')
  @HttpCode(200)
  @AdminAuth()
  logout(@CurrentAuth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    return this.auth.logout(auth.sessionId, res, 'ADMIN');
  }
}
