import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';

/**
 * Recreates the schema of the dedicated TEST database (its name must contain "test") and applies
 * all migrations with `prisma migrate deploy`. The dev database is never touched.
 */
export default async function setup(): Promise<void> {
  const root = resolve(__dirname, '../../../.env');
  if (existsSync(root)) process.loadEnvFile(root);
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is required for integration tests');
  const dbName = new URL(url).pathname.slice(1);
  if (!/test/.test(dbName))
    throw new Error('TEST_DATABASE_URL must point to a database whose name contains "test"');
  const admin = new Client({ connectionString: url.replace(/\/[^/?]+(\?.*)?$/, '/postgres') });
  await admin.connect();
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (exists.rowCount === 0) await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();
  const client = new Client({ connectionString: url.replace(/\?.*$/, '') });
  await client.connect();
  await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await client.end();
  execSync('npx prisma migrate deploy', {
    cwd: resolve(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
    stdio: 'pipe',
  });
}
