import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService, type Db } from './prisma.service';

export interface TxOptions {
  /** SERIALIZABLE for money; READ COMMITTED + SELECT … FOR UPDATE for auctions/deals (docs/02). */
  isolation?: 'Serializable' | 'ReadCommitted' | 'RepeatableRead';
  retries?: number;
  timeoutMs?: number;
}

const RETRYABLE_PG = new Set(['40001', '40P01']);

export function isRetryable(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2034') return true;
    const meta = err.meta as { code?: string } | undefined;
    if (meta?.code && RETRYABLE_PG.has(meta.code)) return true;
  }
  const msg = err instanceof Error ? err.message : '';
  return /could not serialize access|deadlock detected|40001|40P01/.test(msg);
}

/** Runs `fn` in one PostgreSQL transaction, retrying serialization failures/deadlocks up to 3 times. */
@Injectable()
export class TxService {
  constructor(private readonly prisma: PrismaService) {}

  async run<T>(fn: (db: Db) => Promise<T>, opts: TxOptions = {}): Promise<T> {
    const retries = opts.retries ?? 3;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.$transaction(fn, {
          isolationLevel: Prisma.TransactionIsolationLevel[opts.isolation ?? 'ReadCommitted'],
          timeout: opts.timeoutMs ?? 15_000,
          maxWait: 10_000,
        });
      } catch (err) {
        if (attempt < retries && isRetryable(err)) {
          await new Promise((r) => setTimeout(r, 10 * 2 ** attempt + Math.random() * 20));
          continue;
        }
        throw err;
      }
    }
  }
}
