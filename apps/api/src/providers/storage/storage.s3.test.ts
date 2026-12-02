import { describe, expect, it } from 'vitest';
import { S3Storage } from './storage.s3';

describe('S3Storage presigned links', () => {
  const cfg = { region: 'kz-ala-1', accessKey: 'test-access', secretKey: 'test-secret-key-123', bucketPublic: 'public', bucketPrivate: 'private' };

  it('signs links for the public files domain while uploads go to the internal endpoint', async () => {
    const s = new S3Storage({ ...cfg, endpoint: 'http://minio:9000', publicEndpoint: 'https://files.example.kz' });
    const url = new URL(await s.signedUrl('f1', 'docs/a.pdf', 'PRIVATE', 300));
    expect(url.origin).toBe('https://files.example.kz');
    expect(url.pathname).toBe('/private/docs/a.pdf');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('without a public endpoint the links use the storage endpoint', async () => {
    const s = new S3Storage({ ...cfg, endpoint: 'http://localhost:9000' });
    const url = new URL(await s.signedUrl('f1', 'p/1.webp', 'PUBLIC', 60));
    expect(url.origin).toBe('http://localhost:9000');
    expect(url.pathname).toBe('/public/p/1.webp');
  });
});
