import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildOpenApi, createApp } from '../bootstrap';

/**
 * Writes the OpenAPI document to docs/openapi.json (or the path given as the first argument).
 * Needs the usual environment (DATABASE_URL, REDIS_URL): the app is assembled exactly as in production.
 *   pnpm --filter api build && pnpm --filter api openapi
 */
async function main(): Promise<void> {
  const out = resolve(process.argv[2] ?? resolve(__dirname, '../../../../docs/openapi.json'));
  const app = await createApp({ withRedisAdapter: false });
  try {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(buildOpenApi(app), null, 2)}\n`);
    console.warn(`OpenAPI written to ${out}`);
  } finally {
    await app.close();
  }
}

void main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});
