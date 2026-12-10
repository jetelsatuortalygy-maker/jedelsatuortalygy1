import { Body, Controller, HttpCode, Post, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import {
  edsRegisterSchema,
  edsVerifySchema,
  langSchema,
  loginCodeSchema,
  loginVerifySchema,
  phoneCodeSchema,
  phoneSchema,
  phoneVerifySchema,
  registerCompleteSchema,
  registerPhoneSchema,
  registerStartSchema,
} from '@jso/shared';
import { Auth, CurrentAuth } from '../../common/auth/auth.decorators';
import { Client } from '../../common/http/client';
import type { AuthContext } from '../../common/http/request-context';
import { AuthService, type ClientInfo } from './auth.service';

const tokenSchema = z.object({ token: z.string().min(10) });

@ApiTags('auth')
@Controller('api/v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Step 1: ИИН + accepted documents → identity check starts (async). */
  @Post('register/start')
  start(@Body() body: unknown, @Client() client: ClientInfo) {
    return this.auth.registerStart(registerStartSchema.parse(body), client);
  }

  @Post('register/status')
  @HttpCode(200)
  status(@Body() body: unknown) {
    return this.auth.registerStatus(tokenSchema.parse(body).token);
  }

  @Post('register/retry')
  @HttpCode(200)
  retry(@Body() body: unknown) {
    return this.auth.registerRetry(tokenSchema.parse(body).token);
  }

  /** Step 2: phone → SMS code (PHONE_BIND). */
  @Post('register/phone')
  @HttpCode(200)
  phone(@Body() body: unknown, @Client() client: ClientInfo) {
    const dto = registerPhoneSchema.parse(body);
    return this.auth.registerPhone(dto.token, dto.phone, client);
  }

  /** Step 3: code → account + session. */
  @Post('register/complete')
  complete(@Body() body: unknown, @Client() client: ClientInfo, @Res({ passthrough: true }) res: Response) {
    return this.auth.registerComplete(registerCompleteSchema.parse(body), client, res);
  }

  /** Stage 14 («до ТОО»): one flow for sign-in and registration — phone → SMS code. */
  @Post('phone/code')
  @HttpCode(200)
  phoneCode(@Body() body: unknown, @Client() client: ClientInfo) {
    return this.auth.phoneCode(phoneCodeSchema.parse(body), client);
  }

  /** Code (+ the current document versions) → session; `isNew: true` when the number opened a new account. */
  @Post('phone/verify')
  @HttpCode(200)
  phoneVerify(
    @Body() body: unknown,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) res: Response,
  ) {
    const dto = phoneVerifySchema.parse(body);
    return this.auth.phoneVerify(dto, { ...client, fingerprint: dto.fingerprint }, res);
  }

  @Post('code')
  @HttpCode(200)
  code(@Body() body: unknown, @Client() client: ClientInfo) {
    return this.auth.loginCode(loginCodeSchema.parse(body).identifier, client);
  }

  @Post('verify')
  @HttpCode(200)
  verify(@Body() body: unknown, @Client() client: ClientInfo, @Res({ passthrough: true }) res: Response) {
    const dto = loginVerifySchema.parse(body);
    return this.auth.loginVerify(dto, { ...client, fingerprint: dto.fingerprint }, res);
  }

  @Post('logout')
  @HttpCode(200)
  @Auth()
  logout(@CurrentAuth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    return this.auth.logout(auth.sessionId, res);
  }

  @Post('eds/challenge')
  @HttpCode(200)
  edsChallenge() {
    return this.auth.edsChallenge();
  }

  @Post('eds/verify')
  @HttpCode(200)
  edsVerify(@Body() body: unknown, @Client() client: ClientInfo, @Res({ passthrough: true }) res: Response) {
    return this.auth.edsVerify(edsVerifySchema.parse(body), client, res);
  }

  @Post('eds/register/phone')
  @HttpCode(200)
  edsPhone(@Body() body: unknown, @Client() client: ClientInfo) {
    const dto = z.object({ token: z.string().min(10), phone: phoneSchema, lang: langSchema.default('en') }).parse(body);
    return this.auth.edsRegisterPhone(dto.token, dto.phone, dto.lang, client);
  }

  @Post('eds/register/complete')
  edsComplete(@Body() body: unknown, @Client() client: ClientInfo, @Res({ passthrough: true }) res: Response) {
    return this.auth.edsRegisterComplete(edsRegisterSchema.parse(body), client, res);
  }
}
