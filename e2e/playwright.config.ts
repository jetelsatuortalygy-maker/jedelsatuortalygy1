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
  // Stages 1–13 run against the simulators whatever .env says (stages 14–15 have their own stack below).
  IDENTITY_PROVIDER: 'simulator',
  PAYMENT_PROVIDER: 'simulator',
  NODE_ENV: 'production',
  APP_MODE: 'demo',
  RUN_WORKERS: 'true',
  LOG_LEVEL: 'warn',
  PORT: '3100',
  PUBLIC_WEB_URL: 'http://localhost:4173',
  PUBLIC_ADMIN_URL: 'http://localhost:4174',
} as Record<string, string>;

/**
 * Stages 14–15 («до ТОО»): a second API on the same database with IDENTITY_PROVIDER=manual (sign-in by phone, the
 * анкета checked by an administrator) and PAYMENT_PROVIDER=manual (transfer by requisites with a receipt), with its own
 * site and admin. Its workers are off: the first API delivers the outbox and runs the timers.
 */
const manualApiEnv = {
  ...apiEnv,
  IDENTITY_PROVIDER: 'manual',
  PAYMENT_PROVIDER: 'manual',
  RUN_WORKERS: 'false',
  PORT: '3101',
  PUBLIC_WEB_URL: 'http://localhost:4175',
  PUBLIC_ADMIN_URL: 'http://localhost:4176',
} as Record<string, string>;
const PHONE_AUTH = /(phone-auth|manual-pay|pre-too)\.spec\.ts/;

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
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, grepInvert: /@phone/, testIgnore: PHONE_AUTH },
    {
      name: 'mobile',
      use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 } },
      grep: /@mobile|@screens|@phone/,
      testIgnore: PHONE_AUTH,
    },
    // Stage 14 on the manual stack: 1440 px and 375 px.
    {
      name: 'manual-desktop',
      testMatch: PHONE_AUTH,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, baseURL: STAND ?? 'http://localhost:4175' },
    },
    {
      name: 'manual-mobile',
      testMatch: PHONE_AUTH,
      use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 }, baseURL: STAND ?? 'http://localhost:4175' },
    },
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
    {
      command: 'pnpm --filter api start',
      url: 'http://localhost:3101/health',
      env: manualApiEnv,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: 'pnpm --filter web preview --port 4175 --strictPort',
      url: 'http://localhost:4175',
      env: { ...process.env, VITE_API_PROXY: 'http://localhost:3101' } as Record<string, string>,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'pnpm --filter admin preview --port 4176 --strictPort',
      url: 'http://localhost:4176',
      env: { ...process.env, VITE_API_PROXY: 'http://localhost:3101' } as Record<string, string>,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
