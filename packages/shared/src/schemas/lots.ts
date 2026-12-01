import { z } from 'zod';
import { LANGS } from '../meta';
import { LOT_PUBLIC_FIELDS } from '../domain/lot';

const tenge = z.coerce
  .bigint({ message: 'INVALID_PRICE' })
  .refine((v) => v >= 1_000_000n && v <= 100_000_000_000n, { message: 'INVALID_PRICE' });

/** Cadastral number: digits separated by colons (e.g. 20:316:012:345:67), normalized without spaces. */
export const cadastralSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/\s+/g, ''))
  .refine((v) => /^\d{2}:\d{3}:\d{3}:\d{1,4}(:\d{1,4})?$/.test(v), { message: 'INVALID_CADASTRAL' });

export const lotCardSchema = z.object({
  cadastralNumber: cadastralSchema,
  city: z.string().trim().min(2).max(80),
  addressFull: z.string().trim().min(5).max(300),
  addressPublic: z.string().trim().min(2).max(200),
  areaM2: z
    .string()
    .trim()
    .regex(/^\d{1,5}([.,]\d{1,2})?$/, 'INVALID_AREA')
    .transform((v) => v.replace(',', '.'))
    .refine((v) => Number(v) > 0, { message: 'INVALID_AREA' }),
  rooms: z.coerce.number().int().min(1).max(50),
  floor: z.coerce.number().int().min(-5).max(200),
  floorsTotal: z.coerce.number().int().min(1).max(200),
  proposedBaseTenge: tenge,
  selfAdvertising: z.boolean().default(false),
  sourceLang: z.enum(LANGS).default('ru'),
  title: z.string().trim().min(5).max(200),
  description: z.string().trim().min(20).max(10_000),
});
export const createLotSchema = lotCardSchema.refine((v) => v.floor <= v.floorsTotal, {
  message: 'INVALID_FLOOR',
  path: ['floor'],
});
export const updateLotSchema = lotCardSchema
  .partial()
  .refine((v) => v.floor === undefined || v.floorsTotal === undefined || v.floor <= v.floorsTotal, {
    message: 'INVALID_FLOOR',
    path: ['floor'],
  });

export const attachFileSchema = z.object({ fileId: z.string().uuid() });
export const reasonSchema = z.object({ reason: z.string().trim().min(3).max(1000) });

export const translationsSchema = z.object(
  Object.fromEntries(
    LANGS.map((l) => [
      l,
      z.object({
        title: z.string().trim().min(2).max(200),
        description: z.string().trim().min(2).max(10_000),
      }),
    ]),
  ) as Record<(typeof LANGS)[number], z.ZodObject<{ title: z.ZodString; description: z.ZodString }>>,
);

export const publishLotSchema = z
  .object({
    approvedBaseTenge: tenge,
    selfAdvertising: z.boolean(),
    startsAt: z.coerce.date(),
    firstBidDeadlineAt: z.coerce.date(),
    visibleFields: z.array(z.enum(LOT_PUBLIC_FIELDS)).min(1),
  })
  .refine((v) => v.firstBidDeadlineAt > v.startsAt, {
    message: 'INVALID_SCHEDULE',
    path: ['firstBidDeadlineAt'],
  });

export const catalogQuerySchema = z.object({
  city: z.string().trim().max(80).optional(),
  rooms: z.coerce.number().int().min(1).max(50).optional(),
  priceMin: z.coerce.bigint().optional(),
  priceMax: z.coerce.bigint().optional(),
  status: z.enum(['SCHEDULED', 'RUNNING', 'FINISHED', 'ALL']).default('ALL'),
  lang: z.enum(LANGS).default('ru'),
  page: z.coerce.number().int().min(1).default(1),
});
