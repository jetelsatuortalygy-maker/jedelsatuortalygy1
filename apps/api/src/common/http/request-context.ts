import type { Request } from 'express';

export interface AuthContext {
  userId: string;
  sessionId: string;
  kind: 'USER' | 'ADMIN';
  roles: string[];
  /** PERSON or organization id the user acts for. */
  actingSubject: string;
  mfaPassed: boolean;
}

export type AppRequest = Request & { auth?: AuthContext };

export function clientIp(req: Request): string {
  return (req.ip ?? req.socket?.remoteAddress ?? 'unknown').replace(/^::ffff:/, '');
}
