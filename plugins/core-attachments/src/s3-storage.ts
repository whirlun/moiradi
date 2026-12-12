import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { StorageDriverKind } from '@moiradi/db';
import { type StorageDriver, assertSafeStorageKey } from './storage.js';

export interface S3StorageConfig {
  readonly bucket: string;
  readonly region: string;
  readonly endpoint?: string;
  readonly accessKeyId?: string;
  readonly secretAccessKey?: string;
  readonly forcePathStyle?: boolean;
  readonly keyPrefix?: string;
  /** Optional injected S3Client (for testing or custom AWS SDK configuration). */
  readonly client?: S3Client;
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const e = err as {
    readonly name?: string;
    readonly Code?: string;
    readonly $metadata?: { readonly httpStatusCode?: number };
  };
  return (
    e.name === 'NoSuchKey' ||
    e.name === 'NotFound' ||
    e.Code === 'NoSuchKey' ||
    e.$metadata?.httpStatusCode === 404
  );
}

/**
 * S3-compatible object storage driver backed by the official `@aws-sdk/client-s3`.
 * Works with AWS S3, Cloudflare R2, MinIO, DigitalOcean Spaces, and Backblaze B2.
 */
export class S3StorageDriver implements StorageDriver {
  readonly kind: StorageDriverKind = 's3';
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly keyPrefix: string;

  constructor(config: S3StorageConfig) {
    if (!config.bucket.trim()) {
      throw new Error('S3StorageDriver requires a non-empty bucket name');
    }
    this.bucket = config.bucket.trim();
    this.keyPrefix = config.keyPrefix ? config.keyPrefix.replace(/^\/+|\/+$/g, '') : '';
    this.client =
      config.client ??
      new S3Client({
        region: config.region || 'auto',
        ...(config.endpoint ? { endpoint: config.endpoint } : {}),
        ...(config.forcePathStyle !== undefined ? { forcePathStyle: config.forcePathStyle } : {}),
        ...(config.accessKeyId && config.secretAccessKey
          ? {
              credentials: {
                accessKeyId: config.accessKeyId,
                secretAccessKey: config.secretAccessKey,
              },
            }
          : {}),
      });
  }

  private toObjectKey(key: string): string {
    assertSafeStorageKey(key);
    return this.keyPrefix ? `${this.keyPrefix}/${key}` : key;
  }

  async put(key: string, data: Uint8Array, mimeType?: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.toObjectKey(key),
        Body: data,
        ...(mimeType ? { ContentType: mimeType } : {}),
      }),
    );
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      const res = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: this.toObjectKey(key),
        }),
      );
      if (!res.Body) {
        return null;
      }
      return await res.Body.transformToByteArray();
    } catch (err) {
      if (isNotFoundError(err)) {
        return null;
      }
      throw err;
    }
  }

  async delete(key: string): Promise<boolean> {
    const objectKey = this.toObjectKey(key);
    const present = await this.exists(key);
    if (!present) {
      return false;
    }
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
      }),
    );
    return true;
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: this.toObjectKey(key),
        }),
      );
      return true;
    } catch (err) {
      if (isNotFoundError(err)) {
        return false;
      }
      throw err;
    }
  }
}
