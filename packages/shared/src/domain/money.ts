/**
 * Money helpers. All money is stored as integer tiyn (1 ₸ = 100 tiyn) in `bigint`.
 * Lot prices are integer tenge. Never use floats for money.
 */
export const TIYN_PER_TENGE = 100n;

export function tengeToTiyn(tenge: bigint): bigint {
  return tenge * TIYN_PER_TENGE;
}

/** Converts tiyn to tenge; throws if the amount is not a whole number of tenge. */
export function tiynToTenge(tiyn: bigint): bigint {
  if (tiyn % TIYN_PER_TENGE !== 0n) throw new Error(`Amount ${tiyn} tiyn is not a whole number of tenge`);
  return tiyn / TIYN_PER_TENGE;
}

/** Integer division rounding up, for non-negative numerator and positive denominator. */
export function ceilDiv(a: bigint, b: bigint): bigint {
  if (b <= 0n) throw new Error('Denominator must be positive');
  if (a < 0n) throw new Error('Numerator must be non-negative');
  return (a + b - 1n) / b;
}

function groupThousands(digits: string): string {
  // Narrow no-break space is common in KZ/RU typography; we use a regular no-break space for compatibility.
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
}

/** `15900000n` → `15 900 000 ₸` */
export function formatTenge(tenge: bigint | number): string {
  const v = BigInt(tenge);
  const sign = v < 0n ? '−' : '';
  const abs = v < 0n ? -v : v;
  return `${sign}${groupThousands(abs.toString())}\u00a0₸`;
}

/** `159000050n` → `1 590 000,50 ₸`; whole tenge are shown without decimals. */
export function formatTiyn(tiyn: bigint | number): string {
  const v = BigInt(tiyn);
  const sign = v < 0n ? '−' : '';
  const abs = v < 0n ? -v : v;
  const tenge = abs / TIYN_PER_TENGE;
  const rest = abs % TIYN_PER_TENGE;
  const main = groupThousands(tenge.toString());
  return rest === 0n ? `${sign}${main}\u00a0₸` : `${sign}${main},${rest.toString().padStart(2, '0')}\u00a0₸`;
}

/** Converts a bigint money value to a JSON-safe number, refusing unsafe magnitudes. */
export function toSafeNumber(v: bigint): number {
  if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error(`Value ${v} exceeds safe integer range`);
  }
  return Number(v);
}
