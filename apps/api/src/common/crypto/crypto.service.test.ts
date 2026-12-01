import { describe, expect, it } from 'vitest';
import { CryptoService, maskIin, maskPhone } from './crypto.service';

const k1 = Buffer.alloc(32, 7).toString('base64');
const k2 = Buffer.alloc(32, 9).toString('base64');
const hmac = Buffer.alloc(32, 3).toString('base64');

describe('CryptoService', () => {
  it('encrypts/decrypts with versioned keys and supports rotation', () => {
    const old = new CryptoService({ PII_ENC_KEYS: `v1:${k1}`, PII_HMAC_KEY: hmac });
    const ct = old.encrypt('990101300013');
    expect(Buffer.from(ct).toString('utf8')).not.toContain('990101300013');
    const rotated = new CryptoService({ PII_ENC_KEYS: `v1:${k1},v2:${k2}`, PII_HMAC_KEY: hmac });
    expect(rotated.decrypt(ct)).toBe('990101300013');
    expect(rotated.needsRotation(ct)).toBe(true);
    const ct2 = rotated.encrypt('990101300013');
    expect(rotated.keyVersionOf(ct2)).toBe(2);
    expect(rotated.decrypt(ct2)).toBe('990101300013');
  });

  it('detects tampering', () => {
    const c = new CryptoService({ PII_ENC_KEYS: `v1:${k1}`, PII_HMAC_KEY: hmac });
    const ct = c.encrypt('secret');
    ct[ct.length - 1] ^= 1;
    expect(() => c.decrypt(ct)).toThrow();
  });

  it('HMAC index is deterministic and namespaced', () => {
    const c = new CryptoService({ PII_ENC_KEYS: `v1:${k1}`, PII_HMAC_KEY: hmac });
    expect(c.hash('iin', '1')).toBe(c.hash('iin', '1'));
    expect(c.hash('iin', '1')).not.toBe(c.hash('phone', '1'));
  });

  it('rejects bad keys', () => {
    expect(() => new CryptoService({ PII_ENC_KEYS: 'v1:short', PII_HMAC_KEY: hmac })).toThrow();
    expect(() => new CryptoService({ PII_ENC_KEYS: `v1:${k1}`, PII_HMAC_KEY: 'AA==' })).toThrow();
  });

  it('masks PII', () => {
    expect(maskIin('990101300012')).toBe('9901******12');
    expect(maskPhone('+77000000021')).toBe('+7700*****21');
  });
});
