import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../../../.env');
if (existsSync(root)) process.loadEnvFile(root);
process.env.NODE_ENV = 'test';
process.env.APP_MODE = process.env.APP_MODE ?? 'demo';
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.RUN_WORKERS = 'false';
process.env.LOG_LEVEL = 'silent';
// Stages 1–13 run against the identity simulator whatever .env says; phone-auth tests switch to `manual` themselves.
process.env.IDENTITY_PROVIDER = 'simulator';
// Same for payments: card payments run on the simulator; manual-payments tests switch to `manual` themselves.
process.env.PAYMENT_PROVIDER = 'simulator';
