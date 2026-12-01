import type { ErrorCode } from '@jso/shared';

/** Business error with a stable code. Clients translate the code (packages/i18n `errors.<CODE>`). */
export class DomainError extends Error {
  constructor(
    public readonly code: ErrorCode | string,
    public readonly httpStatus = 400,
    public readonly details?: Record<string, unknown>,
  ) {
    super(code);
  }
}

export const notFound = (what?: string) => new DomainError('NOT_FOUND', 404, what ? { what } : undefined);
export const accessDenied = (details?: Record<string, unknown>) => new DomainError('ACCESS_DENIED', 403, details);
