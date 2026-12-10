import { Inject, Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import sharp from 'sharp';
import { PrismaService } from '../../common/db/prisma.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { DomainError } from '../../common/errors/domain-error';
import { STORAGE_PROVIDER, type StorageProvider, type Visibility } from '../../providers/storage/storage.port';
import { MAX_FILE_BYTES, sniffMime } from './file-type';

/** Kinds a user uploads. RECEIPT (stage 15): the receipt of a transfer by requisites, private (owner and admins). */
export const FILE_KINDS = ['PHOTO', 'OWNERSHIP_DOC', 'POA', 'ID_DOC', 'DISPUTE', 'OTHER', 'RECEIPT'] as const;
/** Kinds an administrator uploads: BANK_PROOF — the bank's confirmation of a payout sent by hand (stage 15). */
export const ADMIN_FILE_KINDS = ['BANK_PROOF'] as const;
/** PROTOCOL and AGREEMENT are built by the server (PDF). */
export type FileKind = (typeof FILE_KINDS)[number] | (typeof ADMIN_FILE_KINDS)[number] | 'PROTOCOL' | 'AGREEMENT';

/** Who may read a private file. Extended by lots/deals/disputes in later stages. */
export type FileAccessRule = (file: { id: string; ownerUserId: string; lotId: string | null; dealId: string | null; kind: string }, userId: string) => Promise<boolean>;

@Injectable()
export class FilesService {
  private readonly accessRules: FileAccessRule[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  addAccessRule(rule: FileAccessRule): void {
    this.accessRules.push(rule);
  }

  /** Validates size and real type, stores, makes a preview for photos. Only photos are public. */
  async upload(ownerUserId: string, kind: FileKind, file: { buffer: Buffer; originalname: string; size: number }) {
    if (file.size > MAX_FILE_BYTES || file.buffer.length > MAX_FILE_BYTES) throw new DomainError('FILE_TOO_LARGE', 413);
    const mime = sniffMime(file.buffer);
    if (!mime) throw new DomainError('FILE_TYPE_NOT_ALLOWED', 415);
    if (kind === 'PHOTO' && mime === 'application/pdf') throw new DomainError('FILE_TYPE_NOT_ALLOWED', 415);
    const visibility: Visibility = kind === 'PHOTO' ? 'PUBLIC' : 'PRIVATE';
    const id = uuidv7();
    const ext = mime.split('/')[1].replace('jpeg', 'jpg');
    const storageKey = `${kind.toLowerCase()}/${id}.${ext}`;
    let previewKey: string | null = null;
    let body = file.buffer;
    if (mime.startsWith('image/')) {
      // Re-encode images: strips EXIF/GPS metadata and anything appended to the file.
      body = await sharp(file.buffer).rotate().toBuffer();
      if (kind === 'PHOTO') {
        previewKey = `${kind.toLowerCase()}/${id}.preview.webp`;
        const preview = await sharp(file.buffer).rotate().resize({ width: 640, height: 480, fit: 'cover' }).webp({ quality: 80 }).toBuffer();
        await this.storage.put(previewKey, preview, 'image/webp', visibility);
      }
    }
    await this.storage.put(storageKey, body, mime, visibility);
    return this.prisma.file.create({
      data: {
        id,
        ownerUserId,
        kind,
        visibility,
        storageKey,
        previewKey,
        originalName: file.originalname.slice(0, 200),
        mime,
        size: body.length,
        sha256: this.crypto.sha256(body),
      },
      select: { id: true, kind: true, mime: true, size: true, originalName: true, visibility: true },
    });
  }

  async canRead(fileId: string, userId: string | undefined, isAdmin: boolean) {
    const file = await this.prisma.file.findUnique({ where: { id: fileId } });
    if (!file || file.status !== 'READY') throw new DomainError('NOT_FOUND', 404);
    if (file.visibility === 'PUBLIC' || isAdmin) return file;
    if (!userId) throw new DomainError('NOT_FOUND', 404);
    if (file.ownerUserId === userId) return file;
    for (const rule of this.accessRules) if (await rule(file, userId)) return file;
    // Never confirm that someone else's private file exists (AT24).
    throw new DomainError('NOT_FOUND', 404);
  }

  /** Short-lived URL (5 minutes) after the access check. */
  async url(fileId: string, userId: string | undefined, isAdmin: boolean, preview = false) {
    const file = await this.canRead(fileId, userId, isAdmin);
    const key = preview && file.previewKey ? file.previewKey : file.storageKey;
    return { url: await this.storage.signedUrl(file.id + (key === file.previewKey ? ':preview' : ''), key, file.visibility as Visibility, 300), expiresInSec: 300 };
  }

  async content(fileIdWithVariant: string) {
    const [fileId, variant] = fileIdWithVariant.split(':');
    const file = await this.prisma.file.findUnique({ where: { id: fileId } });
    if (!file) throw new DomainError('NOT_FOUND', 404);
    const key = variant === 'preview' && file.previewKey ? file.previewKey : file.storageKey;
    const body = await this.storage.get(key, file.visibility as Visibility);
    return { body, mime: variant === 'preview' ? 'image/webp' : file.mime, name: file.originalName };
  }

  get storageProvider(): StorageProvider {
    return this.storage;
  }
}
