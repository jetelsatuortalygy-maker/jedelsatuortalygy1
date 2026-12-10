import { describe, expect, it } from 'vitest';
import {
  KYC_PENDING_ACTIONS,
  KYC_STATUSES,
  KYC_VERIFIED_ACTIONS,
  kycAllows,
  kycDenial,
  kycMachine,
  type KycAction,
} from './kyc';

const ALL: KycAction[] = [...KYC_PENDING_ACTIONS, ...KYC_VERIFIED_ACTIONS];

describe('kyc machine', () => {
  it('allows only the documented transitions', () => {
    const allowed = new Set(['NONE>PENDING', 'PENDING>VERIFIED', 'PENDING>REJECTED', 'REJECTED>PENDING']);
    for (const from of KYC_STATUSES) {
      for (const to of KYC_STATUSES) expect(kycMachine.can(from, to)).toBe(allowed.has(`${from}>${to}`));
    }
    expect(kycMachine.isTerminal('VERIFIED')).toBe(true);
    expect(() => kycMachine.assertTransition('VERIFIED', 'PENDING')).toThrow();
  });
});

describe('kycAllows / kycDenial', () => {
  it('NONE and REJECTED may do nothing protected → KYC_REQUIRED', () => {
    for (const s of ['NONE', 'REJECTED'] as const) {
      for (const a of ALL) {
        expect(kycAllows(s, a)).toBe(false);
        expect(kycDenial(s, a)).toBe('KYC_REQUIRED');
      }
    }
  });

  it('PENDING may draft, apply and upload a receipt; the rest waits for the admin → KYC_PENDING', () => {
    for (const a of KYC_PENDING_ACTIONS) {
      expect(kycAllows('PENDING', a)).toBe(true);
      expect(kycDenial('PENDING', a)).toBeNull();
    }
    for (const a of KYC_VERIFIED_ACTIONS) {
      expect(kycAllows('PENDING', a)).toBe(false);
      expect(kycDenial('PENDING', a)).toBe('KYC_PENDING');
    }
  });

  it('VERIFIED may do everything', () => {
    for (const a of ALL) {
      expect(kycAllows('VERIFIED', a)).toBe(true);
      expect(kycDenial('VERIFIED', a)).toBeNull();
    }
  });
});
