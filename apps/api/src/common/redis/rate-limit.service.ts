import { Injectable } from '@nestjs/common';
import { DomainError } from '../errors/domain-error';
import { RedisService } from './redis.service';

/** Redis-backed rate limits for public mutations (docs/06 §8). */
@Injectable()
export class RateLimitService {
  constructor(private readonly redis: RedisService) {}

  async consume(bucket: string, id: string, limit: number, windowSec: number): Promise<void> {
    const n = await this.redis.hit(`${bucket}:${id}`, windowSec);
    if (n > limit) throw new DomainError('RATE_LIMITED', 429, { retryAfterSec: windowSec });
  }
}
