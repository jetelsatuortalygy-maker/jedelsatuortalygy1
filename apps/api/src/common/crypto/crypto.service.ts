import { Inject, Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';

/**
 * PII protection (docs/03, docs/06 §8): AES-256-GCM for reversible storage with a key version
 * byte (key rotation), and HMAC-SHA256 for search/uniqueness. Keys come from env only.
 * Ciphertext layout: [1 byte key version][12 bytes IV][16 bytes tag][ciphertext].
 */
@Injectable()
export class CryptoService {
  private readonly keys = new Map<number, Buffer>();
  private readonly currentVersion: number;
  private readonly hmacKey: Buffer;

  constructor(@Inject(ENV) env: Pick<Env, 'PII_ENC_KEYS' | 'PII_HMAC_KEY'>) {
    let last = 0;
    for (const part of env.PII_ENC_KEYS.split(',').map((s) => s.trim()).filter(Boolean)) {
      const m = /^v(\d+):(.+)$/.exec(part);
      if (!m) throw new Error('PII_ENC_KEYS must look like "v1:<base64>"');
      const key = Buffer.from(m[2], 'base64');
      if (key.length !== 32) throw new Error(`PII key v${m[1]} must be 32 bytes`);
      const v = Number(m[1]);
      if (v < 1 || v > 255) throw new Error('key version must be 1..255');
      this.keys.set(v, key);
      last = v;
    }
    if (!last) throw new Error('No PII encryption keys configured');
    this.currentVersion = last;
    this.hmacKey = Buffer.from(env.PII_HMAC_KEY, 'base64');
    if (this.hmacKey.length < 32) throw new Error('PII_HMAC_KEY must be at least 32 bytes');
  }

  encrypt(plain: string): Uint8Array<ArrayBuffer> {
    const key = this.keys.get(this.currentVersion)!;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return new Uint8Array(Buffer.concat([Buffer.from([this.currentVersion]), iv, cipher.getAuthTag(), ct]));
  }

  decrypt(data: Buffer | Uint8Array): string {
    const buf = Buffer.from(data);
    const key = this.keys.get(buf[0]);
    if (!key) throw new Error(`Unknown PII key version ${buf[0]}`);
    const decipher = createDecipheriv('aes-256-gcm', key, buf.subarray(1, 13));
    decipher.setAuthTag(buf.subarray(13, 29));
    return Buffer.concat([decipher.update(buf.subarray(29)), decipher.final()]).toString('utf8');
  }

  keyVersionOf(data: Buffer | Uint8Array): number {
    return Buffer.from(data)[0];
  }

  needsRotation(data: Buffer | Uint8Array): boolean {
    return this.keyVersionOf(data) !== this.currentVersion;
  }

  /** Deterministic HMAC index for lookups and uniqueness (namespace separates ИИН from phones etc.). */
  hash(namespace: 'iin' | 'bin' | 'phone' | 'cert' | 'ip' | 'passport', value: string): string {
    return createHmac('sha256', this.hmacKey).update(`${namespace}:${value}`).digest('hex');
  }

  sha256(value: string | Buffer): string {
    return createHash('sha256').update(value).digest('hex');
  }

  randomToken(bytes = 32): string {
    return randomBytes(bytes).toString('base64url');
  }

  safeEqual(a: string, b: string): boolean {
    const ab = Buffer.from(a);
    const bb = Buffer.from(b);
    return ab.length === bb.length && timingSafeEqual(ab, bb);
  }
}

/** `990101300012` → `9901******12` */
export function maskIin(iin: string): string {
  if (iin.length < 6) return '*'.repeat(iin.length);
  return `${iin.slice(0, 4)}${'*'.repeat(iin.length - 6)}${iin.slice(-2)}`;
}

/** `+77000000021` → `+7700*****21` */
export function maskPhone(phone: string): string {
  if (phone.length < 7) return '*'.repeat(phone.length);
  return `${phone.slice(0, 5)}${'*'.repeat(phone.length - 7)}${phone.slice(-2)}`;
}
