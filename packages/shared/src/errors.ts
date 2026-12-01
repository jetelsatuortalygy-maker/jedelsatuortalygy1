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
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  code: ErrorCode | string;
  message?: string;
  details?: Record<string, unknown>;
}
