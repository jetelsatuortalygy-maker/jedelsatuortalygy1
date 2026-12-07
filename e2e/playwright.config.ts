import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const rootEnv = resolve(__dirname, '../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);
const E2E_DB = process.env.E2E_DATABASE_URL ?? 'postgresql://jso:jso@localhost:5432/jso_e2e?schema=public';
process.env.E2E_DATABASE_URL = E2E_DB;

const apiEnv = {
  ...process.env,
  DATABASE_URL: E2E_DB,
  NODE_ENV: 'production',
  APP_MODE: 'demo',
  RUN_WORKERS: 'true',
  LOG_LEVEL: 'warn',
  PORT: '3100',
  PUBLIC_WEB_URL: 'http://localhost:4173',
  PUBLIC_ADMIN_URL: 'http://localhost:4174',
} as Record<string, string>;


/** Set to test a deployed stand instead of the locally started apps (docs/ops/acceptance.md). */
const STAND = process.env.E2E_WEB_URL;

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: STAND ?? 'http://localhost:4173',
    ignoreHTTPSErrors: Boolean(STAND),
    // A test stand with Caddy's own certificates: contexts opened inside tests trust it too.
    launchOptions: STAND ? { args: ['--ignore-certificate-errors'] } : {},
    trace: 'off',
    locale: 'ru-RU',
    timezoneId: 'Asia/Almaty',
  },
  projects: [
    // @phone: a scenario that only makes sense on a phone screen (runs in the mobile project only).
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, grepInvert: /@phone/ },
    { name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 } }, grep: /@mobile|@screens|@phone/ },
  ],
  webServer: STAND ? [] : [
    {
      command: 'pnpm --filter api start',
      url: 'http://localhost:3100/health',
      env: apiEnv,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: 'pnpm --filter web preview --port 4173 --strictPort',
      url: 'http://localhost:4173',
      env: { ...process.env, VITE_API_PROXY: 'http://localhost:3100' } as Record<string, string>,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'pnpm --filter admin preview --port 4174 --strictPort',
      url: 'http://localhost:4174',
      env: { ...process.env, VITE_API_PROXY: 'http://localhost:3100' } as Record<string, string>,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
