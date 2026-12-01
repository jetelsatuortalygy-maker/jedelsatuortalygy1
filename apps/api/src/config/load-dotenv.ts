import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** Loads `.env` from the repo root (and apps/api) without overriding variables already set. */
export function loadDotenv(): void {
  for (const p of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
    if (existsSync(p)) {
      try {
        process.loadEnvFile(p);
      } catch {
        /* ignore malformed file; zod validation reports missing values */
      }
    }
  }
}
