import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { StorageProvider, Visibility } from './storage.port';

/**
 * Local filesystem storage (development / demo without MinIO). Signed URLs point back to the API
 * (`/api/v1/files/:id/content?exp=…&sig=…`) and are HMAC-signed with an expiry.
 */
export class LocalStorage implements StorageProvider {
  readonly name: string = 'local';
  constructor(
    private readonly dir: string,
    private readonly secret: string,
  ) {}

  private path(key: string, visibility: Visibility): string {
    if (key.includes('..')) throw new Error('invalid key');
    return resolve(this.dir, visibility.toLowerCase(), key);
  }

  async put(key: string, body: Buffer, _mime: string, visibility: Visibility): Promise<void> {
    const p = this.path(key, visibility);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, body);
  }

  get(key: string, visibility: Visibility): Promise<Buffer> {
    return readFile(this.path(key, visibility));
  }

  async signedUrl(fileId: string, _key: string, _visibility: Visibility, ttlSeconds: number): Promise<string> {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    return `/api/v1/files/${fileId}/content?exp=${exp}&sig=${this.sign(fileId, exp)}`;
  }

  sign(fileId: string, exp: number): string {
    return createHmac('sha256', this.secret).update(`${fileId}:${exp}`).digest('base64url');
  }

  verify(fileId: string, exp: number, sig: string): boolean {
    if (!Number.isFinite(exp) || exp < Date.now() / 1000) return false;
    const a = Buffer.from(this.sign(fileId, exp));
    const b = Buffer.from(sig);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
