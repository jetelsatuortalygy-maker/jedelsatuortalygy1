import { describe, expect, it } from 'vitest';
import {
  agreementNumber,
  amountInWordsRu,
  manualTransferMachine,
  nextReceiptDeadline,
  numberToWordsRu,
  paymentRequisitesSchema,
  receiptDeadline,
  REF_CODE_RE,
  refCode,
  requisitesFilled,
  reviewDueAt,
  transferPurpose,
  transferRejectSchema,
} from './manual-transfer';
import {
  payFromBalancePostings,
  refundDestination,
  refundToBalancePostings,
  validatePostings,
} from './ledger';

/** Almaty is UTC+5 all year. */
const almaty = (iso: string) => new Date(`${iso}+05:00`);

describe('reviewDueAt', () => {
  it('round the clock: submitted + reviewHours', () => {
    expect(
      reviewDueAt(almaty('2026-12-10T23:30:00'), { reviewHours: 2, workHours: null }).toISOString(),
    ).toBe(almaty('2026-12-11T01:30:00').toISOString());
  });

  const window = { from: '09:00', to: '21:00' };
  it('inside the window', () => {
    expect(reviewDueAt(almaty('2026-12-10T10:15:00'), { reviewHours: 2, workHours: window })).toEqual(
      almaty('2026-12-10T12:15:00'),
    );
  });
  it('before the window opens: counts from the opening', () => {
    expect(reviewDueAt(almaty('2026-12-10T06:00:00'), { reviewHours: 2, workHours: window })).toEqual(
      almaty('2026-12-10T11:00:00'),
    );
  });
  it('after the window: next morning', () => {
    expect(reviewDueAt(almaty('2026-12-10T22:40:00'), { reviewHours: 2, workHours: window })).toEqual(
      almaty('2026-12-11T11:00:00'),
    );
  });
  it('the tail moves to the next day', () => {
    expect(reviewDueAt(almaty('2026-12-10T20:00:00'), { reviewHours: 2, workHours: window })).toEqual(
      almaty('2026-12-11T10:00:00'),
    );
  });
  it('exactly at the closing time: next morning', () => {
    expect(reviewDueAt(almaty('2026-12-10T21:00:00'), { reviewHours: 2, workHours: window })).toEqual(
      almaty('2026-12-11T11:00:00'),
    );
  });
  it('ends exactly at the closing time', () => {
    expect(reviewDueAt(almaty('2026-12-10T19:00:00'), { reviewHours: 2, workHours: window })).toEqual(
      almaty('2026-12-10T21:00:00'),
    );
  });
  it('across the new year and midnight', () => {
    expect(reviewDueAt(almaty('2026-12-31T23:59:00'), { reviewHours: 3, workHours: window })).toEqual(
      almaty('2027-01-01T12:00:00'),
    );
  });
  it('longer than one window', () => {
    expect(reviewDueAt(almaty('2026-12-10T09:00:00'), { reviewHours: 14, workHours: window })).toEqual(
      almaty('2026-12-11T11:00:00'),
    );
  });
});

describe('receipt deadlines', () => {
  it('advance: the stop of applications minus the review time', () => {
    expect(receiptDeadline(almaty('2026-12-12T12:00:00'), { reviewHours: 2 })).toEqual(
      almaty('2026-12-12T10:00:00'),
    );
  });
  it('next receipt: own term, never after the auction deadline', () => {
    const from = almaty('2026-12-10T10:00:00');
    expect(nextReceiptDeadline(from, { awaitReceiptHours: 24 }, null)).toEqual(almaty('2026-12-11T10:00:00'));
    expect(nextReceiptDeadline(from, { awaitReceiptHours: 24 }, almaty('2026-12-10T18:00:00'))).toEqual(
      almaty('2026-12-10T18:00:00'),
    );
    expect(nextReceiptDeadline(from, { awaitReceiptHours: 24 }, almaty('2026-12-20T18:00:00'))).toEqual(
      almaty('2026-12-11T10:00:00'),
    );
  });
});

describe('payment code and agreement number', () => {
  it('JSO- plus six symbols without look-alikes', () => {
    const code = refCode(new Uint8Array([0, 8, 13, 31, 32, 255]));
    expect(code).toBe('JSO-AJP9A9');
    expect(code).toMatch(REF_CODE_RE);
    for (let i = 0; i < 200; i++) {
      const c = refCode(crypto.getRandomValues(new Uint8Array(6)));
      expect(c).toMatch(REF_CODE_RE);
      expect(c.slice(4)).not.toMatch(/[01OI]/);
    }
  });
  it('needs six bytes', () => {
    expect(() => refCode(new Uint8Array(5))).toThrow();
  });
  it('agreement number', () => {
    expect(agreementNumber(2026, 123)).toBe('СВ-2026-000123');
    expect(agreementNumber(2027, 1234567n)).toBe('СВ-2027-1234567');
  });
  it('purpose from the template', () => {
    expect(transferPurpose('Аванс за участие, код {code}', 'JSO-AAAAAA')).toBe(
      'Аванс за участие, код JSO-AAAAAA',
    );
    expect(transferPurpose('Оплата', 'JSO-AAAAAA')).toBe('Оплата JSO-AAAAAA');
  });
});

describe('amount in words', () => {
  it.each([
    [0, 'ноль'],
    [1, 'один'],
    [2, 'два'],
    [5, 'пять'],
    [11, 'одиннадцать'],
    [12, 'двенадцать'],
    [13, 'тринадцать'],
    [14, 'четырнадцать'],
    [21, 'двадцать один'],
    [100, 'сто'],
    [1000, 'одна тысяча'],
    [2000, 'две тысячи'],
    [5000, 'пять тысяч'],
    [11_000, 'одиннадцать тысяч'],
    [21_000, 'двадцать одна тысяча'],
    [22_000, 'двадцать две тысячи'],
    [112_000, 'сто двенадцать тысяч'],
    [300_000, 'триста тысяч'],
    [1_000_000, 'один миллион'],
    [2_000_001, 'два миллиона один'],
    [5_400_000, 'пять миллионов четыреста тысяч'],
    [14_000_000, 'четырнадцать миллионов'],
    [1_000_000_000, 'один миллиард'],
    [3_002_014_021, 'три миллиарда два миллиона четырнадцать тысяч двадцать один'],
  ])('%i → %s', (n, words) => {
    expect(numberToWordsRu(n)).toBe(words);
  });
  it('tenge and tiyn', () => {
    expect(amountInWordsRu(30_000_000n)).toBe('Триста тысяч тенге 00 тиын');
    expect(amountInWordsRu(105n)).toBe('Один тенге 05 тиын');
    expect(amountInWordsRu(0n)).toBe('Ноль тенге 00 тиын');
    expect(() => amountInWordsRu(-1n)).toThrow();
  });
});

describe('transfer status machine', () => {
  it('rejected may be sent again; confirmed is final', () => {
    expect(manualTransferMachine.can('REJECTED', 'ON_REVIEW')).toBe(true);
    expect(manualTransferMachine.can('ON_REVIEW', 'CONFIRMED')).toBe(true);
    expect(manualTransferMachine.can('AWAITING_RECEIPT', 'CONFIRMED')).toBe(false);
    expect(manualTransferMachine.isTerminal('CONFIRMED')).toBe(true);
    expect(manualTransferMachine.can('ON_REVIEW', 'CANCELLED')).toBe(false);
  });
  it('OTHER needs a note', () => {
    expect(transferRejectSchema.safeParse({ reason: 'OTHER' }).success).toBe(false);
    expect(transferRejectSchema.safeParse({ reason: 'OTHER', note: 'чек от другого банка' }).success).toBe(
      true,
    );
    expect(transferRejectSchema.safeParse({ reason: 'UNREADABLE' }).success).toBe(true);
  });
});

describe('requisites of the recipient', () => {
  const ok = {
    recipient: 'ТОО «Пример»',
    iinBin: '160540000128',
    bank: 'АО «Банк»',
    iban: 'KZ86 125K ZT50 0410 0100',
    bik: 'caspkzka',
    kbe: '17',
    purposeTemplate: 'Аванс, код {code}',
  };
  it('placeholders are «not filled»', () => {
    expect(requisitesFilled({ ...ok, iban: '[IBAN]' })).toBe(false);
    expect(requisitesFilled(null)).toBe(false);
    expect(requisitesFilled({ ...ok, bik: '' })).toBe(false);
    expect(requisitesFilled(ok)).toBe(true);
  });
  it('IBAN is checked and normalised', () => {
    const r = paymentRequisitesSchema.parse(ok);
    expect(r.iban).toBe('KZ86125KZT5004100100');
    expect(r.bik).toBe('CASPKZKA');
    expect(paymentRequisitesSchema.safeParse({ ...ok, iban: 'KZ00125KZT5004100100' }).success).toBe(false);
    expect(paymentRequisitesSchema.safeParse({ ...ok, iinBin: '12345' }).success).toBe(false);
  });
});

describe('balance postings', () => {
  it('refund to the balance and pay from it are balanced', () => {
    validatePostings(refundToBalancePostings('u', 'h', 30_000_000n));
    validatePostings(payFromBalancePostings('u', 'h', 30_000_000n));
  });
  it('no zero or negative amounts', () => {
    expect(() => refundToBalancePostings('u', 'h', 0n)).toThrow();
    expect(() => payFromBalancePostings('u', 'h', -1n)).toThrow();
  });
  it('where refunds go', () => {
    expect(refundDestination('manual')).toBe('BALANCE');
    expect(refundDestination('balance')).toBe('BALANCE');
    expect(refundDestination('simulator')).toBe('SOURCE');
    expect(refundDestination('freedompay')).toBe('SOURCE');
  });
});
