import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

/** Environment schema. All configuration comes from env; see .env.example for documentation. */
/** Keys shipped in .env.example for local development only. */
const DEV_KEYS = ['AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=', 'AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI='];

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_MODE: z.enum(['demo', 'production']).default('demo'),
    APP_VERSION: z.string().default('0.1.0'),
    PORT: z.coerce.number().int().default(3000),
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().default('redis://localhost:6379'),
    PUBLIC_WEB_URL: z.string().url().default('http://localhost:5173'),
    PUBLIC_ADMIN_URL: z.string().url().default('http://localhost:5174'),
    PUBLIC_API_URL: z.string().url().default('http://localhost:3000'),
    COOKIE_SECURE: bool.default('false'),
    RUN_WORKERS: bool.default('true'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

    // Encryption of personal identifiers (ИИН/БИН/phone). Base64 32-byte keys. Versioned for rotation.
    PII_ENC_KEYS: z.string().min(1).describe('comma list "v1:base64key,v2:base64key"; last is current'),
    PII_HMAC_KEY: z.string().min(1).describe('base64 key for HMAC search index'),
    SESSION_SECRET: z.string().min(16),

    // Providers (docs/02). In production simulators are forbidden. `manual` (stage 14, «до ТОО», docs/09 §0): sign-in by
    // phone and an анкета checked by an administrator — not a simulator, allowed in production.
    IDENTITY_PROVIDER: z.enum(['simulator', 'smartbridge', 'manual']).default('simulator'),
    EDS_PROVIDER: z.enum(['simulator', 'ncalayer']).default('simulator'),
    SMS_PROVIDER: z.enum(['simulator', 'mobizon']).default('simulator'),
    PAYMENT_PROVIDER: z.enum(['simulator', 'freedompay']).default('simulator'),
    STORAGE_PROVIDER: z.enum(['local', 's3', 'database']).default('local'),

    DEMO_TIME_SCALE: z.coerce.number().min(1).default(1),

    // Smart Bridge
    SMARTBRIDGE_BASE_URL: z.string().optional(),
    SMARTBRIDGE_TOKEN: z.string().optional(),
    // Mobizon
    MOBIZON_BASE_URL: z.string().default('https://api.mobizon.kz'),
    MOBIZON_API_KEY: z.string().optional(),
    MOBIZON_SENDER: z.string().optional(),
    // Freedom Pay
    FREEDOMPAY_BASE_URL: z.string().default('https://api.freedompay.kz'),
    FREEDOMPAY_MERCHANT_ID: z.string().optional(),
    FREEDOMPAY_SECRET_KEY: z.string().optional(),
    FREEDOMPAY_PAYOUT_SECRET_KEY: z.string().optional(),
    FREEDOMPAY_TESTING_MODE: bool.default('false'),
    PAYMENT_SIMULATOR_SECRET: z.string().default('demo-webhook-secret'),
    // Storage
    STORAGE_LOCAL_DIR: z.string().default('./var/storage'),
    S3_ENDPOINT: z.string().optional(),
    /** Address browsers use for presigned links (e.g. https://files.example.kz); empty = S3_ENDPOINT. */
    S3_PUBLIC_ENDPOINT: z.string().optional(),
    S3_REGION: z.string().default('kz-ala-1'),
    S3_ACCESS_KEY: z.string().optional(),
    S3_SECRET_KEY: z.string().optional(),
    S3_BUCKET_PUBLIC: z.string().default('public'),
    S3_BUCKET_PRIVATE: z.string().default('private'),
    // Admin
    ADMIN_IP_ALLOWLIST: z.string().default(''),
    ADMIN_SESSION_HOURS: z.coerce.number().default(8),
    USER_SESSION_DAYS: z.coerce.number().default(30),
  })
  .superRefine((env, ctx) => {
    if (env.APP_MODE === 'production') {
      for (const k of ['IDENTITY_PROVIDER', 'EDS_PROVIDER', 'SMS_PROVIDER', 'PAYMENT_PROVIDER'] as const) {
        if (env[k] === 'simulator') {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: [k], message: `${k}=simulator is forbidden when APP_MODE=production` });
        }
      }
      if (DEV_KEYS.some((k) => env.PII_ENC_KEYS.includes(k) || env.PII_HMAC_KEY === k) || env.SESSION_SECRET.startsWith('dev-only')) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['PII_ENC_KEYS'], message: 'demo keys from .env.example are forbidden in production' });
      }
      if (env.STORAGE_PROVIDER === 'database') {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['STORAGE_PROVIDER'], message: 'STORAGE_PROVIDER=database is for hosted demo stands only' });
      }
      if (env.DEMO_TIME_SCALE !== 1) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['DEMO_TIME_SCALE'], message: 'DEMO_TIME_SCALE must be 1 in production' });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}
