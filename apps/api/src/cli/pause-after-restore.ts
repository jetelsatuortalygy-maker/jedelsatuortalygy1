import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { installBigIntJson } from '../common/http/json';
import { AuctionEngine } from '../modules/auctions/auction.engine';

/**
 * Run by infra/backup/restore.sh after a restore, before the API and the worker start:
 * pauses every running auction so that none finishes on a timer that expired while the site was down.
 * Administrators resume each auction after the check in docs/ops/backup-restore.md («После восстановления»).
 */
async function main(): Promise<void> {
  installBigIntJson();
  process.env.RUN_WORKERS = 'false';
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const ids = await app.get(AuctionEngine).pauseForRecovery('Восстановление базы из резервной копии: проверка ставок');
    console.warn(`Auctions paused for the post-restore check: ${ids.length}${ids.length ? ` (${ids.join(', ')})` : ''}`);
  } finally {
    await app.close();
  }
}

void main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});
