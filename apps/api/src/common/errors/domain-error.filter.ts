import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { InvalidTransitionError } from '@jso/shared';
import { ZodError } from 'zod';
import { DomainError } from './domain-error';

/** Maps every error to `{ code, message?, details? }`. Never leaks stack traces or PII. */
@Catch()
export class DomainErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(err: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') throw err;
    const res = host.switchToHttp().getResponse<Response>();
    const { status, body } = toErrorResponse(err);
    if (status >= 500) this.logger.error(err instanceof Error ? err.stack ?? err.message : String(err));
    res.status(status).json(body);
  }
}

/** `instanceof` is unreliable when zod is loaded both as CJS and ESM (shared package vs api). */
function isZodError(err: unknown): err is ZodError {
  return err instanceof ZodError || (err instanceof Error && err.name === 'ZodError' && Array.isArray((err as ZodError).issues));
}

export function toErrorResponse(err: unknown): { status: number; body: { code: string; message?: string; details?: unknown } } {
  if (err instanceof DomainError) return { status: err.httpStatus, body: { code: err.code, details: err.details } };
  if (err instanceof InvalidTransitionError)
    return { status: 409, body: { code: 'INVALID_STATE_TRANSITION', details: { from: err.from, to: err.to } } };
  if (isZodError(err))
    return {
      status: 400,
      body: { code: 'VALIDATION_FAILED', details: { issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) } },
    };
  if (err instanceof HttpException) {
    const status = err.getStatus();
    const code = status === 404 ? 'NOT_FOUND' : status === 401 ? 'UNAUTHENTICATED' : status === 403 ? 'ACCESS_DENIED' : status === 429 ? 'RATE_LIMITED' : status >= 500 ? 'INTERNAL' : 'VALIDATION_FAILED';
    return { status, body: { code } };
  }
  return { status: 500, body: { code: 'INTERNAL' } };
}
