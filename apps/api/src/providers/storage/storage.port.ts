export type Visibility = 'PUBLIC' | 'PRIVATE';

/** File storage port: private bucket + short-lived signed URLs (docs/02 «Файлы»). */
export interface StorageProvider {
  readonly name: string;
  put(key: string, body: Buffer, mime: string, visibility: Visibility): Promise<void>;
  get(key: string, visibility: Visibility): Promise<Buffer>;
  /** URL valid for `ttlSeconds` (5 minutes for private files). */
  signedUrl(fileId: string, key: string, visibility: Visibility, ttlSeconds: number): Promise<string>;
}
export const STORAGE_PROVIDER = Symbol('STORAGE_PROVIDER');
