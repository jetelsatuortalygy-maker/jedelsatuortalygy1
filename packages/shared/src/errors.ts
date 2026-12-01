/**
 * API error codes. The API returns `{ code, message?, details? }`; clients translate `code`
 * via packages/i18n (`errors.<CODE>`). Keep this list in sync with the dictionaries (tested).
 */
export const ERROR_CODES = [
  'INTERNAL',
  'VALIDATION_FAILED',
  'NOT_FOUND',
  'UNAUTHENTICATED',
  'ACCESS_DENIED',
  'CSRF_INVALID',
  'RATE_LIMITED',
  'IDEMPOTENCY_KEY_REQUIRED',
  'IDEMPOTENCY_KEY_REUSED',
  'IDEMPOTENCY_IN_PROGRESS',
  'INVALID_STATE_TRANSITION',
  'DEMO_ONLY',
  // stage 2: identity & auth
  'INVALID_IIN',
  'INVALID_BIN',
  'INVALID_PHONE',
  'INVALID_CODE',
  'ACCOUNT_NOT_FOUND',
  'IIN_ALREADY_REGISTERED',
  'PHONE_ALREADY_USED',
  'OTP_INVALID',
  'OTP_EXPIRED',
  'OTP_LOCKED',
  'OTP_TOO_SOON',
  'VERIFICATION_PENDING',
  'VERIFICATION_REJECTED',
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_TIMEOUT',
  'REGISTRATION_NOT_FOUND',
  'CONSENT_REQUIRED',
  'ACCOUNT_FROZEN',
  'ACCOUNT_BANNED',
  'MFA_REQUIRED',
  'MFA_INVALID',
  'NOT_ADMIN',
  'ADMIN_IP_DENIED',
  'ORG_NOT_MEMBER',
  'ORG_ALREADY_MEMBER',
  'ORG_NOT_DIRECTOR',
  'EDS_INVALID',
  'FILE_TOO_LARGE',
  'FILE_TYPE_NOT_ALLOWED',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  code: ErrorCode | string;
  message?: string;
  details?: Record<string, unknown>;
}
