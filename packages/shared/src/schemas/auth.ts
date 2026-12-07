import { z } from 'zod';
import { isValidBin, isValidIin, normalizePhone } from '../domain/iin';
import { langSchema } from '../meta';

export const iinSchema = z.string().trim().refine(isValidIin, { message: 'INVALID_IIN' });
export const binSchema = z.string().trim().refine(isValidBin, { message: 'INVALID_BIN' });
export const phoneSchema = z.string().transform((v, ctx) => {
  const p = normalizePhone(v);
  if (!p) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'INVALID_PHONE' });
    return z.NEVER;
  }
  return p;
});
export const otpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'INVALID_CODE');
export const fingerprintSchema = z.string().min(8).max(200).optional();

export const registerStartSchema = z.object({
  iin: iinSchema,
  lang: langSchema.default('ru'),
  acceptedDocuments: z.array(z.object({ type: z.string(), version: z.number().int().positive() })).min(1),
});
export const registerPhoneSchema = z.object({ token: z.string().min(10), phone: phoneSchema });
export const registerCompleteSchema = z.object({
  token: z.string().min(10),
  phone: phoneSchema,
  code: otpCodeSchema,
  fingerprint: fingerprintSchema,
});

export const loginCodeSchema = z.object({
  identifier: z
    .string()
    .trim()
    .regex(/^\d{12}$/, 'INVALID_IIN'),
});
export const loginVerifySchema = z.object({
  identifier: z
    .string()
    .trim()
    .regex(/^\d{12}$/),
  code: otpCodeSchema,
  fingerprint: fingerprintSchema,
});

export const edsVerifySchema = z.object({
  nonce: z.string().min(10),
  cms: z.string().min(10),
  fingerprint: fingerprintSchema,
});
export const edsRegisterSchema = z.object({
  token: z.string().min(10),
  phone: phoneSchema,
  code: otpCodeSchema,
  lang: langSchema.default('en'),
  acceptedDocuments: z.array(z.object({ type: z.string(), version: z.number().int().positive() })).min(1),
  fingerprint: fingerprintSchema,
});

/**
 * Add an organization by БИН. `bank: true` (stage 12) — «это банк»: the organization asks for bank accreditation, which
 * an administrator grants after checking the licence (until then it is an ordinary company).
 */
export const createOrganizationSchema = z.object({ bin: binSchema, bank: z.boolean().optional() });
export const submitPoaSchema = z.object({ poaFileId: z.string().uuid(), validUntil: z.coerce.date() });
export const actingSubjectSchema = z.object({ subject: z.union([z.literal('PERSON'), z.string().uuid()]) });

export const adminCodeSchema = z.object({ iin: iinSchema });
export const adminVerifySchema = z.object({ iin: iinSchema, code: otpCodeSchema });
export const adminMfaSchema = z.object({ mfaToken: z.string().min(10), totp: z.string().regex(/^\d{6}$/) });

export type RegisterStart = z.infer<typeof registerStartSchema>;
