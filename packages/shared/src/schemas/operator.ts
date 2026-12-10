import { z } from 'zod';

/**
 * The company and the default notary (docs/09 §3.6, §3.8), kept in `operator_settings` and edited by the owner.
 * Empty strings are allowed: the screens hide an empty field. Free texts shown to visitors come in four languages.
 */
const line = z.string().trim().max(300);
const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === '' || /^https:\/\/[^\s]+$/.test(v), { message: 'INVALID_URL' });
const localized = (max: number) =>
  z
    .object({
      ru: z.string().trim().max(max),
      kk: z.string().trim().max(max),
      en: z.string().trim().max(max),
      zh: z.string().trim().max(max),
    })
    .strict();

export const companyInfoSchema = z
  .object({
    name: line,
    address: line,
    phone: line,
    email: line,
    hours: line,
    whatsapp: line,
    telegram: line,
    mapUrl: httpsUrl,
    /** «О нас» — a short text for the about page and the home page. */
    about: localized(2000),
    /** Free text such as «ТОО в процессе регистрации»; empty — no mark. */
    status: localized(300),
  })
  .strict();
export type CompanyInfo = z.infer<typeof companyInfoSchema>;

export const notaryInfoSchema = z
  .object({
    name: line,
    address: line,
    phone: line,
    hours: line,
    mapUrl: httpsUrl,
    note: z.string().trim().max(500),
  })
  .strict();
export type NotaryInfo = z.infer<typeof notaryInfoSchema>;

/** Keys of `operator_settings` anybody may read (`GET /operator`); the rest is for the admin or the payer only. */
export const PUBLIC_OPERATOR_KEYS = ['company', 'support', 'legalName', 'bin', 'address', 'notary'] as const;
export type PublicOperatorKey = (typeof PUBLIC_OPERATOR_KEYS)[number];

/** A notary is usable when the owner filled at least the name and the address. */
export const notaryFilled = (n: Partial<NotaryInfo> | null | undefined): n is NotaryInfo =>
  !!n &&
  typeof n.name === 'string' &&
  typeof n.address === 'string' &&
  n.name.trim() !== '' &&
  n.address.trim() !== '' &&
  !/^\[.*\]$/.test(n.name.trim());
