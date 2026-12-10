// Recreates the E2E database (name must contain "e2e"), applies migrations and the demo seed.
// Runs before Playwright starts the web servers.
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = dirname(fileURLToPath(import.meta.url));
const rootEnv = resolve(here, '../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);
const url = process.env.E2E_DATABASE_URL ?? 'postgresql://jso:jso@localhost:5432/jso_e2e?schema=public';
const name = new URL(url).pathname.slice(1);
if (!/e2e/.test(name)) throw new Error('E2E_DATABASE_URL must point to a database whose name contains "e2e"');

const admin = new pg.Client({ connectionString: url.replace(/\/[^/?]+(\?.*)?$/, '/postgres') });
await admin.connect();
const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
if (exists.rowCount === 0) await admin.query(`CREATE DATABASE "${name}"`);
await admin.end();
const db = new pg.Client({ connectionString: url.replace(/\?.*$/, '') });
await db.connect();
await db.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
await db.end();
const apiDir = resolve(here, '../apps/api');
// The regression specs were written for the MVP rules; the stage-16 specs use auctions seeded with the new ones.
const env = { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: '1', SEED_RULES: 'mvp' };
execSync('npx prisma migrate deploy', { cwd: apiDir, env, stdio: 'inherit' });
execSync('npx tsx prisma/seed.ts', { cwd: apiDir, env, stdio: 'inherit' });
