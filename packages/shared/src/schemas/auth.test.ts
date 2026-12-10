import { describe, expect, it } from 'vitest';
import { adminCodeSchema, kycSubmitSchema, phoneVerifySchema } from './auth';
import { normalizeIntlPhone, normalizePassportNo } from '../domain/iin';

const FILE = '0193a3b4-5c6d-7e8f-9a0b-1c2d3e4f5a6b';

describe('stage 14 schemas', () => {
  it('resident анкета needs a valid ИИН and 1–2 photos', () => {
    expect(
      kycSubmitSchema.safeParse({
        resident: true,
        fullName: 'Иванов Иван',
        iin: '900101300016',
        idDocFileIds: [FILE],
      }).success,
    ).toBe(false);
    const ok = kycSubmitSchema.safeParse({
      resident: true,
      fullName: 'Иванов Иван',
      iin: '900101300017',
      idDocFileIds: [FILE],
    });
    expect(ok.success).toBe(true);
    expect(
      kycSubmitSchema.safeParse({
        resident: true,
        fullName: 'Иванов Иван',
        iin: '900101300017',
        idDocFileIds: [],
      }).success,
    ).toBe(false);
    expect(
      kycSubmitSchema.safeParse({
        resident: true,
        fullName: 'Иванов Иван',
        iin: '900101300017',
        idDocFileIds: [FILE, FILE, FILE],
      }).success,
    ).toBe(false);
  });

  it('non-resident анкета: Latin name, ISO country other than KZ, passport normalized', () => {
    const r = kycSubmitSchema.safeParse({
      resident: false,
      fullName: 'John Smith',
      country: 'GB',
      passportNo: ' ab 123-4567 ',
      idDocFileIds: [FILE],
    });
    expect(r.success).toBe(true);
    if (r.success && !r.data.resident) expect(r.data.passportNo).toBe('AB1234567');
    expect(
      kycSubmitSchema.safeParse({
        resident: false,
        fullName: 'Джон Смит',
        country: 'GB',
        passportNo: 'AB1234567',
        idDocFileIds: [FILE],
      }).success,
    ).toBe(false);
    expect(
      kycSubmitSchema.safeParse({
        resident: false,
        fullName: 'John Smith',
        country: 'KZ',
        passportNo: 'AB1234567',
        idDocFileIds: [FILE],
      }).success,
    ).toBe(false);
    expect(
      kycSubmitSchema.safeParse({
        resident: false,
        fullName: 'John Smith',
        country: 'gb',
        passportNo: 'AB1234567',
        idDocFileIds: [FILE],
      }).success,
    ).toBe(false);
  });

  it('phone verify accepts optional documents and a 6-digit code', () => {
    expect(phoneVerifySchema.safeParse({ phone: '+77010000000', code: '123456' }).success).toBe(true);
    expect(phoneVerifySchema.safeParse({ phone: '+77010000000', code: '12345' }).success).toBe(false);
    expect(
      phoneVerifySchema.safeParse({
        phone: '+77010000000',
        code: '123456',
        acceptedDocuments: [{ type: 'PUBLIC_OFFER', version: 2 }],
      }).success,
    ).toBe(true);
  });

  it('admin sign-in takes exactly one of ИИН or phone', () => {
    expect(adminCodeSchema.safeParse({ iin: '900101300017' }).success).toBe(true);
    expect(adminCodeSchema.safeParse({ phone: '8 701 000 00 00' }).success).toBe(true);
    expect(adminCodeSchema.safeParse({}).success).toBe(false);
    expect(adminCodeSchema.safeParse({ iin: '900101300017', phone: '+77010000000' }).success).toBe(false);
  });
});

describe('phone and passport helpers', () => {
  it('normalizeIntlPhone accepts E.164 only', () => {
    expect(normalizeIntlPhone('+44 20 7946 0958')).toBe('+442079460958');
    expect(normalizeIntlPhone('442079460958')).toBeNull();
    expect(normalizeIntlPhone('+0123456789')).toBeNull();
    expect(normalizeIntlPhone('+1234567')).toBeNull();
    expect(normalizeIntlPhone('+1234567890123456')).toBeNull();
  });
  it('normalizePassportNo', () => {
    expect(normalizePassportNo('n 12345')).toBe('N12345');
    expect(normalizePassportNo('1234')).toBeNull();
    expect(normalizePassportNo('АБ12345')).toBeNull();
  });
});
