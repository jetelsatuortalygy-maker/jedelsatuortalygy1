import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { ClientInfo } from '../../modules/auth/auth.service';
import { clientIp, type AppRequest } from './request-context';

/** IP + user agent of the caller (fingerprint comes from the body). */
export const Client = createParamDecorator((_: unknown, ctx: ExecutionContext): ClientInfo => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  return { ip: clientIp(req), userAgent: req.header('user-agent') ?? undefined };
});
