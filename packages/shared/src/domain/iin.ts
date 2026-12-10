/**
 * ИИН / БИН validation (12 digits, control digit by the official two-pass weights algorithm).
 * The same algorithm applies to БИН.
 */
const W1 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const W2 = [3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2];

export function iinControlDigit(first11: string): number | null {
  if (!/^\d{11}$/.test(first11)) return null;
  const d = [...first11].map(Number);
  let c = d.reduce((a, x, i) => a + x * W1[i], 0) % 11;
  if (c === 10) {
    c = d.reduce((a, x, i) => a + x * W2[i], 0) % 11;
    if (c === 10) return null;
  }
  return c;
}

/** Checksum only — shared by ИИН and БИН. */
function hasValidChecksum(v: string): boolean {
  if (!/^\d{12}$/.test(v)) return false;
  const c = iinControlDigit(v.slice(0, 11));
  return c !== null && c === Number(v[11]);
}

/** ИИН: valid checksum and digits 5–6 are a day of month (so a БИН, whose 5th digit is 4–6, is never taken for a ИИН). */
export function isValidIin(v: string): boolean {
  return hasValidChecksum(v) && ['0', '1', '2', '3'].includes(v[4]);
}

/** БИН has the same checksum; the 5th digit (type) is 4, 5 or 6 for legal entities. */
export function isValidBin(v: string): boolean {
  return hasValidChecksum(v) && ['4', '5', '6'].includes(v[4]);
}

/** Birth date encoded in a ИИН (YYMMDD + century digit at position 7). Returns null if not decodable. */
export function iinBirthDate(iin: string): Date | null {
  if (!/^\d{12}$/.test(iin)) return null;
  const yy = Number(iin.slice(0, 2));
  const mm = Number(iin.slice(2, 4));
  const dd = Number(iin.slice(4, 6));
  const c = Number(iin[6]);
  const century = c === 1 || c === 2 ? 1800 : c === 3 || c === 4 ? 1900 : c === 5 || c === 6 ? 2000 : null;
  if (!century || mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const d = new Date(Date.UTC(century + yy, mm - 1, dd));
  return d.getUTCMonth() === mm - 1 ? d : null;
}

/** Normalizes a Kazakhstan mobile number to E.164 `+7XXXXXXXXXX`; returns null if invalid. */
export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  let d = digits;
  if (d.length === 11 && d.startsWith('8')) d = `7${d.slice(1)}`;
  if (d.length === 10) d = `7${d}`;
  if (!/^7[67]\d{9}$/.test(d)) return null;
  return `+${d}`;
}

/**
 * Any international mobile number in E.164 (`+` and 8–15 digits), for non-residents in the «до ТОО» mode when the
 * setting `auth.allowForeignPhones` is on. Kazakhstan numbers still go through `normalizePhone` first.
 */
export function normalizeIntlPhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('+')) return null;
  const d = trimmed.slice(1).replace(/[\s()-]/g, '');
  if (!/^[1-9]\d{7,14}$/.test(d)) return null;
  return `+${d}`;
}

/** Passport number of a non-resident: letters and digits only, upper case, 5–20 characters. */
export function normalizePassportNo(raw: string): string | null {
  const v = raw.replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z0-9]{5,20}$/.test(v) ? v : null;
}
