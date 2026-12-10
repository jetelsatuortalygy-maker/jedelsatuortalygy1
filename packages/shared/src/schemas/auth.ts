import { z } from 'zod';
import { isValidBin, isValidIin, normalizePassportNo, normalizePhone } from '../domain/iin';
import { KYC_REJECT_REASONS } from '../domain/kyc';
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

/** Admin sign-in by ИИН or (stage 14, «до ТОО») by phone; TOTP follows in both cases. */
const adminWho = { iin: iinSchema.optional(), phone: phoneSchema.optional() };
const oneWho = (v: { iin?: string; phone?: string }) => !!v.iin !== !!v.phone;
export const adminCodeSchema = z.object(adminWho).refine(oneWho, { message: 'INVALID_IIN' });
export const adminVerifySchema = z
  .object({ ...adminWho, code: otpCodeSchema })
  .refine(oneWho, { message: 'INVALID_IIN' });
export const adminMfaSchema = z.object({ mfaToken: z.string().min(10), totp: z.string().regex(/^\d{6}$/) });

// ─────────── stage 14: sign-in by phone, анкета (docs/09 §1) ───────────

const acceptedDocumentsSchema = z
  .array(z.object({ type: z.string(), version: z.number().int().positive() }))
  .max(10);

/**
 * The phone stays raw here: the server normalizes it (a Kazakhstan number, or an international one when the
 * setting `auth.allowForeignPhones` is on) and answers INVALID_PHONE otherwise.
 */
export const phoneCodeSchema = z.object({
  phone: z.string().trim().min(5).max(32),
  lang: langSchema.default('ru'),
});
export const phoneVerifySchema = z.object({
  phone: z.string().trim().min(5).max(32),
  code: otpCodeSchema,
  lang: langSchema.default('ru'),
  /** Current versions of the offer, personal-data consent and privacy policy shown under the code field (D22). */
  acceptedDocuments: acceptedDocumentsSchema.optional(),
  fingerprint: fingerprintSchema,
});

const fullNameSchema = z.string().trim().min(5).max(200);
const idDocFilesSchema = z.array(z.string().uuid()).min(1).max(2);
export const passportNoSchema = z.string().transform((v, ctx) => {
  const p = normalizePassportNo(v);
  if (!p) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'INVALID_VALUE' });
    return z.NEVER;
  }
  return p;
});

/** The анкета: a resident gives ФИО + ИИН, a non-resident ФИО in Latin letters + country + passport; 1–2 photos. */
export const kycSubmitSchema = z.discriminatedUnion('resident', [
  z.object({
    resident: z.literal(true),
    fullName: fullNameSchema,
    iin: iinSchema,
    idDocFileIds: idDocFilesSchema,
  }),
  z.object({
    resident: z.literal(false),
    fullName: fullNameSchema.regex(/^[A-Za-z][A-Za-z .'-]+$/, 'INVALID_VALUE'),
    country: z
      .string()
      .trim()
      .regex(/^[A-Z]{2}$/, 'INVALID_VALUE')
      .refine((c) => c !== 'KZ', 'INVALID_VALUE'),
    passportNo: passportNoSchema,
    idDocFileIds: idDocFilesSchema,
  }),
]);
export type KycSubmitInput = z.infer<typeof kycSubmitSchema>;

export const kycRejectSchema = z.object({
  reason: z.enum(KYC_REJECT_REASONS),
  comment: z.string().trim().max(1000).optional(),
});
export const kycApproveSchema = z.object({ comment: z.string().trim().max(1000).optional() });

/** Adding a company without Smart Bridge (manual mode): the admin checks the document, as with a power of attorney. */
export const createOrganizationManualSchema = z.object({
  bin: binSchema,
  name: z.string().trim().min(2).max(300),
  role: z.enum(['DIRECTOR', 'REPRESENTATIVE']),
  docFileId: z.string().uuid(),
  validUntil: z.coerce.date().optional(),
  bank: z.boolean().optional(),
});

export type RegisterStart = z.infer<typeof registerStartSchema>;
