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
});
export type Meta = z.infer<typeof metaSchema>;
