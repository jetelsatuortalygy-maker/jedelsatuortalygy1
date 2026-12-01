import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { isRetryable } from './tx.service';

describe('isRetryable', () => {
  it('retries serialization failures and deadlocks only', () => {
    expect(isRetryable(new Prisma.PrismaClientKnownRequestError('x', { code: 'P2034', clientVersion: '6' }))).toBe(true);
    expect(isRetryable(new Error('could not serialize access due to concurrent update'))).toBe(true);
    expect(isRetryable(new Error('deadlock detected'))).toBe(true);
    expect(isRetryable(new Error('unique constraint'))).toBe(false);
  });
});
