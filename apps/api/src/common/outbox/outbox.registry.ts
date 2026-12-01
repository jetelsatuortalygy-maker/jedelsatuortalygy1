import { Injectable } from '@nestjs/common';

export type OutboxHandler = (payload: unknown, meta: { id: string; type: string; attempts: number }) => Promise<void>;

/** Modules register handlers for outbox event types at init. */
@Injectable()
export class OutboxRegistry {
  private readonly handlers = new Map<string, OutboxHandler>();

  register(type: string, handler: OutboxHandler): void {
    if (this.handlers.has(type)) throw new Error(`Outbox handler for ${type} already registered`);
    this.handlers.set(type, handler);
  }

  get(type: string): OutboxHandler | undefined {
    return this.handlers.get(type);
  }
}
