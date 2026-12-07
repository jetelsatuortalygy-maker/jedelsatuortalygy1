import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { createHash } from 'node:crypto';
import { from, lastValueFrom, Observable } from 'rxjs';
import { PrismaService } from '../db/prisma.service';
import { DomainError } from '../errors/domain-error';
import { toErrorResponse } from '../errors/domain-error.filter';
import { clientIp, type AppRequest } from '../http/request-context';
import { IDEMPOTENT_KEY } from './idempotent.decorator';

const KEY_RE = /^[A-Za-z0-9_\-:.]{8,128}$/;

/**
 * Same key + same request → stored response (status and body). Same key + different request →
 * IDEMPOTENCY_KEY_REUSED. Concurrent duplicate → IDEMPOTENCY_IN_PROGRESS. Business 4xx results are
 * stored as well (the repeat sees the same outcome); 5xx results are not stored so the client can retry.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const meta = this.reflector.get<{ required: boolean } | undefined>(IDEMPOTENT_KEY, ctx.getHandler());
    if (!meta || ctx.getType() !== 'http') return next.handle();
    return from(this.handle(ctx, next, meta.required));
  }

  private async handle(ctx: ExecutionContext, next: CallHandler, required: boolean): Promise<unknown> {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const key = req.header('idempotency-key');
    if (!key) {
      if (required) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 400);
      return lastValueFrom(next.handle());
    }
    if (!KEY_RE.test(key)) throw new DomainError('VALIDATION_FAILED', 400, { field: 'Idempotency-Key' });

    const scope = req.auth?.userId ?? `anon:${clientIp(req)}`;
    const route = `${req.method} ${req.route?.path ?? req.path}`;
    const requestHash = createHash('sha256')
      .update(JSON.stringify({ route, params: req.params, body: req.body ?? null }))
      .digest('hex');

    try {
      await this.prisma.idempotencyRecord.create({ data: { scope, key, route, requestHash } });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      const existing = await this.prisma.idempotencyRecord.findUnique({ where: { scope_key: { scope, key } } });
      if (!existing) throw new DomainError('IDEMPOTENCY_IN_PROGRESS', 409);
      if (existing.requestHash !== requestHash || existing.route !== route) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 422);
      if (existing.status !== 'DONE') throw new DomainError('IDEMPOTENCY_IN_PROGRESS', 409);
      res.status(existing.statusCode ?? 200);
      res.setHeader('Idempotent-Replay', 'true');
      if ((existing.statusCode ?? 200) >= 400) {
        const body = existing.responseJson as { code: string; details?: Record<string, unknown> };
        throw new DomainError(body.code, existing.statusCode ?? 400, body.details);
      }
      return existing.responseJson;
    }

    try {
      const result = await lastValueFrom(next.handle(), { defaultValue: null });
      const statusCode = res.statusCode || 200;
      // Stored exactly as the client received it (BigInt → number, Date → ISO string), so a replay is identical.
      const stored = result === null || result === undefined ? null : (JSON.parse(JSON.stringify(result)) as Prisma.InputJsonValue);
      await this.prisma.idempotencyRecord.update({
        where: { scope_key: { scope, key } },
        data: { status: 'DONE', statusCode, responseJson: stored ?? Prisma.JsonNull },
      });
      return result;
    } catch (err) {
      const { status, body } = toErrorResponse(err);
      if (status < 500) {
        await this.prisma.idempotencyRecord.update({
          where: { scope_key: { scope, key } },
          data: { status: 'DONE', statusCode: status, responseJson: body as Prisma.InputJsonValue },
        });
      } else {
        await this.prisma.idempotencyRecord.delete({ where: { scope_key: { scope, key } } }).catch(() => undefined);
      }
      throw err;
    }
  }
}
