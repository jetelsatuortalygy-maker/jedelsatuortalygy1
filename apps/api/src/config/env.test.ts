import { describe, expect, it } from 'vitest';
import { loadEnv } from './env';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  PII_ENC_KEYS: `v1:${Buffer.alloc(32, 5).toString('base64')}`,
  PII_HMAC_KEY: Buffer.alloc(32, 6).toString('base64'),
  SESSION_SECRET: 'a-very-long-secret-value',
};

describe('env', () => {
  it('demo mode allows simulators', () => {
    expect(loadEnv({ ...base, APP_MODE: 'demo' }).IDENTITY_PROVIDER).toBe('simulator');
  });

  it('production refuses simulators', () => {
    expect(() => loadEnv({ ...base, APP_MODE: 'production' })).toThrow(/forbidden when APP_MODE=production/);
  });

  it('production refuses demo keys', () => {
    expect(() =>
      loadEnv({
        ...base,
        APP_MODE: 'production',
        IDENTITY_PROVIDER: 'smartbridge',
        EDS_PROVIDER: 'ncalayer',
        SMS_PROVIDER: 'mobizon',
        PAYMENT_PROVIDER: 'freedompay',
        PII_HMAC_KEY: 'AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=',
      }),
    ).toThrow(/demo keys/);
  });

  it('production accepts the manual identity check of the «до ТОО» mode (stage 14)', () => {
    const env = loadEnv({
      ...base,
      APP_MODE: 'production',
      IDENTITY_PROVIDER: 'manual',
      EDS_PROVIDER: 'ncalayer',
      SMS_PROVIDER: 'mobizon',
      PAYMENT_PROVIDER: 'freedompay',
    });
    expect(env.IDENTITY_PROVIDER).toBe('manual');
  });

  it('production with real providers passes', () => {
    const env = loadEnv({
      ...base,
      APP_MODE: 'production',
      IDENTITY_PROVIDER: 'smartbridge',
      EDS_PROVIDER: 'ncalayer',
      SMS_PROVIDER: 'mobizon',
      PAYMENT_PROVIDER: 'freedompay',
    });
    expect(env.APP_MODE).toBe('production');
  });

  it('database file storage is for demo stands only', () => {
    expect(loadEnv({ ...base, STORAGE_PROVIDER: 'database' }).STORAGE_PROVIDER).toBe('database');
    expect(() =>
      loadEnv({
        ...base,
        APP_MODE: 'production',
        IDENTITY_PROVIDER: 'smartbridge',
        EDS_PROVIDER: 'ncalayer',
        SMS_PROVIDER: 'mobizon',
        PAYMENT_PROVIDER: 'freedompay',
        STORAGE_PROVIDER: 'database',
      }),
    ).toThrow(/demo stands only/);
  });
});
