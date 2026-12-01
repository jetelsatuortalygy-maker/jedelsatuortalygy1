import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Emitter } from '@socket.io/redis-emitter';
import Redis from 'ioredis';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';

export interface RealtimeEnvelope<T = unknown> {
  eventId: string;
  type: string;
  serverTime: string;
  auctionId?: string;
  version?: number;
  data: T;
}

/**
 * Emits Socket.IO events through Redis so it works from any process (API replica or worker).
 * Rooms: `auction:{id}:public`, `auction:{id}:participants`, `user:{id}`, `admin`.
 */
@Injectable()
export class RealtimeService implements OnModuleDestroy {
  private redis?: Redis;
  private emitter?: Emitter;

  constructor(@Inject(ENV) private readonly env: Env) {}

  private get io(): Emitter {
    if (!this.emitter) {
      this.redis = new Redis(this.env.REDIS_URL, { maxRetriesPerRequest: 3 });
      this.emitter = new Emitter(this.redis);
    }
    return this.emitter;
  }

  emit(room: string | string[], event: string, envelope: RealtimeEnvelope): void {
    this.io.to(room).emit(event, envelope);
  }

  /** Forces every socket of a user to disconnect (ban / session revocation). */
  disconnectUser(userId: string): void {
    this.io.in(`user:${userId}`).disconnectSockets(true);
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis?.quit().catch(() => undefined);
  }
}
