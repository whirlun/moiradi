import type { S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { S3StorageDriver } from './s3-storage.js';

function createFakeS3Client(): S3Client {
  const objects = new Map<string, Uint8Array>();
  return {
    async send(command: {
      constructor: { name: string };
      input: { Bucket?: string; Key?: string; Body?: Uint8Array };
    }) {
      const key = `${command.input.Bucket ?? ''}/${command.input.Key ?? ''}`;
      switch (command.constructor.name) {
        case 'PutObjectCommand':
          objects.set(key, new Uint8Array(command.input.Body ?? []));
          return {};
        case 'GetObjectCommand': {
          const found = objects.get(key);
          if (!found) {
            const err = new Error('NoSuchKey');
            err.name = 'NoSuchKey';
            throw err;
          }
          return {
            Body: {
              async transformToByteArray() {
                return new Uint8Array(found);
              },
            },
          };
        }
        case 'HeadObjectCommand': {
          if (!objects.has(key)) {
            const err = new Error('NotFound');
            err.name = 'NotFound';
            throw err;
          }
          return {};
        }
        case 'DeleteObjectCommand':
          objects.delete(key);
          return {};
        default:
          throw new Error(`Unexpected command: ${command.constructor.name}`);
      }
    },
  } as unknown as S3Client;
}

describe('S3StorageDriver (Unit 7.6)', () => {
  it('supports put, get, exists, delete with keyPrefix and rejects unsafe traversal keys', async () => {
    const driver = new S3StorageDriver({
      bucket: 'moiradi-uploads',
      region: 'auto',
      keyPrefix: 'prod/attachments',
      client: createFakeS3Client(),
    });

    expect(driver.kind).toBe('s3');
    expect(await driver.exists('2026/hello.txt')).toBe(false);
    expect(await driver.get('2026/hello.txt')).toBeNull();

    const payload = new TextEncoder().encode('hello s3');
    await driver.put('2026/hello.txt', payload, 'text/plain');
    expect(await driver.exists('2026/hello.txt')).toBe(true);

    const downloaded = await driver.get('2026/hello.txt');
    expect(new TextDecoder().decode(downloaded ?? new Uint8Array())).toBe('hello s3');

    expect(await driver.delete('2026/hello.txt')).toBe(true);
    expect(await driver.delete('2026/hello.txt')).toBe(false);

    await expect(driver.put('../escape.txt', payload)).rejects.toThrow();
  });
});
