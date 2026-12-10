import { z } from 'zod';

export const LANGS = ['kk', 'ru', 'en', 'zh-Hans'] as const;
export type Lang = (typeof LANGS)[number];
export const langSchema = z.enum(LANGS);

export const appModeSchema = z.enum(['demo', 'production']);
export type AppMode = z.infer<typeof appModeSchema>;

export const metaSchema = z.object({
  mode: appModeSchema,
  version: z.string(),
  serverTime: z.string(),
  langs: z.array(langSchema),
  demoTimeScale: z.number(),
  /** Stage 14 («до ТОО»): `manual` = phone sign-in and an анкета checked by an admin; `provider` = Smart Bridge / ЭЦП. */
  identity: z.enum(['manual', 'provider']),
  /** Stage 15: `manual` = transfer by requisites with a receipt; `card` = card payment through the provider. */
  payments: z.enum(['manual', 'card']),
});
export type Meta = z.infer<typeof metaSchema>;
