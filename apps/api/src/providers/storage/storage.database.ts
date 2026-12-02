import type { PrismaClient } from '@prisma/client';
import { LocalStorage } from './storage.local';
import type { Visibility } from './storage.port';

/**
 * Hosted demo stands only (free hosting without S3 or a persistent disk): file bytes live in PostgreSQL
 * (`stored_blobs`). Signed URLs and their check are the same as local storage (`/api/v1/files/:id/content`).
 * The API refuses STORAGE_PROVIDER=database when APP_MODE=production.
 */
export class DatabaseStorage extends LocalStorage {
  override readonly name = 'database';
  constructor(
    private readonly prisma: Pick<PrismaClient, 'storedBlob'>,
    secret: string,
  ) {
    super('', secret);
  }

  override async put(key: string, body: Buffer, _mime: string, visibility: Visibility): Promise<void> {
    if (key.includes('..')) throw new Error('invalid key');
    const data = new Uint8Array(body);
    await this.prisma.storedBlob.upsert({
      where: { visibility_key: { visibility, key } },
      create: { visibility, key, data },
      update: { data },
    });
  }

  override async get(key: string, visibility: Visibility): Promise<Buffer> {
    const row = await this.prisma.storedBlob.findUnique({ where: { visibility_key: { visibility, key } } });
    if (!row) throw Object.assign(new Error(`ENOENT: ${visibility}/${key}`), { code: 'ENOENT' });
    return Buffer.from(row.data);
  }
}
