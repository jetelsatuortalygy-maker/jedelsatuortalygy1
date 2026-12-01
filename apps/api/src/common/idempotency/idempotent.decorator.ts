import { SetMetadata } from '@nestjs/common';

export const IDEMPOTENT_KEY = 'jso:idempotent';

/** Marks a POST route as requiring an `Idempotency-Key` header (docs/02). */
export const Idempotent = (opts: { required?: boolean } = {}) => SetMetadata(IDEMPOTENT_KEY, { required: opts.required ?? true });
