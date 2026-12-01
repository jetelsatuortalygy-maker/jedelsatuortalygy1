import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { StorageProvider, Visibility } from './storage.port';

/** S3-compatible storage (MinIO on a server in Kazakhstan). Private bucket, presigned GET for 5 minutes. */
export class S3Storage implements StorageProvider {
  readonly name = 's3';
  private readonly client: S3Client;

  constructor(
    private readonly cfg: { endpoint?: string; region: string; accessKey?: string; secretKey?: string; bucketPublic: string; bucketPrivate: string },
  ) {
    this.client = new S3Client({
      endpoint: cfg.endpoint,
      region: cfg.region,
      forcePathStyle: true,
      credentials: cfg.accessKey && cfg.secretKey ? { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey } : undefined,
    });
  }

  private bucket(v: Visibility): string {
    return v === 'PUBLIC' ? this.cfg.bucketPublic : this.cfg.bucketPrivate;
  }

  async put(key: string, body: Buffer, mime: string, visibility: Visibility): Promise<void> {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket(visibility), Key: key, Body: body, ContentType: mime }));
  }

  async get(key: string, visibility: Visibility): Promise<Buffer> {
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket(visibility), Key: key }));
    return Buffer.from(await r.Body!.transformToByteArray());
  }

  signedUrl(_fileId: string, key: string, visibility: Visibility, ttlSeconds: number): Promise<string> {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket(visibility), Key: key }), { expiresIn: ttlSeconds });
  }
}
