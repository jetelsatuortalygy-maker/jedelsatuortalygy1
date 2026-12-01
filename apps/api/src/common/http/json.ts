/**
 * BigInt → JSON. Money in API responses is an integer number (tiyn or tenge); we refuse values
 * outside the safe integer range instead of silently losing precision.
 */
export function installBigIntJson(): void {
  const proto = BigInt.prototype as unknown as { toJSON?: () => number };
  if (proto.toJSON) return;
  proto.toJSON = function (this: bigint) {
    const n = Number(this);
    if (!Number.isSafeInteger(n)) throw new Error(`BigInt ${this.toString()} is not JSON-safe`);
    return n;
  };
}
