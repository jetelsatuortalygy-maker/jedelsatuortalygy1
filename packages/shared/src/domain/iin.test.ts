import { describe, expect, it } from 'vitest';
import { iinBirthDate, isValidBin, isValidIin, normalizePhone } from './iin';

describe('ИИН/БИН', () => {
  it('accepts demo identifiers from docs/05', () => {
    for (const v of [
      '900101300007',
      '850515400002',
      '880808400000',
      '930909300005',
      '000101500001',
      '800101300958',
    ]) {
      expect(isValidIin(v), v).toBe(true);
    }
    expect(isValidBin('150540000126')).toBe(true);
    expect(isValidBin('190640000157')).toBe(true);
  });
  it('rejects wrong checksum, length, letters', () => {
    expect(isValidIin('900101300008')).toBe(false);
    expect(isValidIin('90010130000')).toBe(false);
    expect(isValidIin('90010130000a')).toBe(false);
    expect(isValidBin('900101300007')).toBe(false);
  });
  it('decodes birth date', () => {
    expect(iinBirthDate('900101300007')?.toISOString().slice(0, 10)).toBe('1990-01-01');
    expect(iinBirthDate('000101500001')?.toISOString().slice(0, 10)).toBe('2000-01-01');
  });
  it('normalizes phones', () => {
    expect(normalizePhone('+7 700 000 00 21')).toBe('+77000000021');
    expect(normalizePhone('87000000021')).toBe('+77000000021');
    expect(normalizePhone('7000000021')).toBe('+77000000021');
    expect(normalizePhone('+1 555 123')).toBeNull();
  });
});

describe('ИИН vs БИН are disjoint', () => {
  it('a БИН is never accepted as a ИИН and vice versa', () => {
    expect(isValidBin('150540000126')).toBe(true);
    expect(isValidIin('150540000126')).toBe(false);
    expect(isValidIin('950505300012')).toBe(true);
    expect(isValidBin('950505300012')).toBe(false);
  });
});
