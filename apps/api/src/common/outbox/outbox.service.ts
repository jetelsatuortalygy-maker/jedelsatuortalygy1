import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { Db } from '../db/prisma.service';

export interface OutboxInput {
  type: string;
  payload: Prisma.InputJsonValue;
  /** Unique key: the same logical event is never enqueued twice. */
  dedupeKey: string;
  /** Deliver not earlier than this many milliseconds from now. */
  delayMs?: number;
}

/** Writes outbox events inside the business transaction. External calls happen only after commit. */
@Injectable()
export class OutboxService {
  async enqueue(db: Db, ...events: OutboxInput[]): Promise<void> {
    if (events.length === 0) return;
    await db.outboxEvent.createMany({
      data: events.map((e) => ({
        type: e.type,
        payload: e.payload,
        dedupeKey: e.dedupeKey,
        ...(e.delayMs ? { nextAttemptAt: new Date(Date.now() + e.delayMs) } : {}),
      })),
      skipDuplicates: true,
    });
    // Delivered on commit; wakes the worker immediately.
    await db.$executeRawUnsafe(`SELECT pg_notify('outbox', '')`);
  }
}
