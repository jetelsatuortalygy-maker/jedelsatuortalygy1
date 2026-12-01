import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AppRequest, AuthContext } from '../http/request-context';

export interface AuthRequirement {
  /** Admin panel route: requires an ADMIN session with passed MFA. */
  admin?: boolean;
  /** Any of these roles (for admin routes: ADMIN | OWNER). */
  roles?: string[];
  /** Reject FROZEN accounts (docs/01 §5: frozen seller can only answer on the deal). */
  notFrozen?: boolean;
}

export const AUTH_KEY = 'jso:auth';
export const Auth = (req: AuthRequirement = {}) => SetMetadata(AUTH_KEY, req);
export const AdminAuth = (roles: Array<'ADMIN' | 'OWNER'> = ['ADMIN', 'OWNER']) => SetMetadata(AUTH_KEY, { admin: true, roles });

/** Current auth context; use only on routes protected by @Auth/@AdminAuth. */
export const CurrentAuth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  if (!req.auth) throw new Error('CurrentAuth used on an unprotected route');
  return req.auth;
});

export const ClientIp = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  return (req.ip ?? 'unknown').replace(/^::ffff:/, '');
});
