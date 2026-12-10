import { Controller, Get, Inject } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { LANGS, type Meta } from '@jso/shared';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { ClockService } from '../../common/clock/clock.service';

@ApiTags('meta')
@Controller('api/v1/meta')
export class MetaController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly clock: ClockService,
  ) {}

  /** App mode (demo banner), version and server time (clients estimate clock skew). */
  @Get()
  meta(): Meta {
    return {
      mode: this.env.APP_MODE,
      version: this.env.APP_VERSION,
      serverTime: this.clock.now().toISOString(),
      langs: [...LANGS],
      demoTimeScale: this.env.APP_MODE === 'demo' ? this.env.DEMO_TIME_SCALE : 1,
      identity: this.env.IDENTITY_PROVIDER === 'manual' ? 'manual' : 'provider',
      // Stage 15: PAYMENT_PROVIDER=manual = transfer by requisites with a receipt; otherwise card payments.
      payments: this.env.PAYMENT_PROVIDER === 'manual' ? 'manual' : 'card',
    };
  }
}
