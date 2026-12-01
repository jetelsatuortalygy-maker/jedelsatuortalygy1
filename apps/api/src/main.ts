import { createApp } from './bootstrap';
import { ENV } from './config/config.module';
import type { Env } from './config/env';

async function main(): Promise<void> {
  const app = await createApp();
  const env = app.get<Env>(ENV);
  await app.listen(env.PORT, '0.0.0.0');
}

void main();
