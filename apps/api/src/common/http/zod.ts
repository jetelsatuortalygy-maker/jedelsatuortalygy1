import type { ZodType, ZodTypeDef } from 'zod';

/** Parses input with a zod schema; ZodError is mapped to VALIDATION_FAILED by the error filter. */
export function parse<T>(schema: ZodType<T, ZodTypeDef, unknown>, input: unknown): T {
  return schema.parse(input);
}
