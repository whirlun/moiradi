import { access, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { StorageDriverKind } from '@moiradi/db';

export interface StorageDriver {
  readonly kind: StorageDriverKind;
  put(key: string, data: Uint8Array, mimeType?: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<boolean>;
  exists(key: string): Promise<boolean>;
}

/**
 * Validates that a storage key is a clean relative POSIX-style path with no
 * directory traversal (`..`), null bytes, backslashes, or leading slashes.
 */
export function assertSafeStorageKey(key: string): void {
  if (!key || key.length > 512) {
    throw new Error('Invalid storage key length');
  }
  if (key.includes('\0') || key.includes('\\') || key.startsWith('/') || key.endsWith('/')) {
    throw new Error('Unsafe storage key format');
  }
  const segments = key.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new Error('Storage key contains disallowed path segment');
    }
  }
}

export class LocalFsStorageDriver implements StorageDriver {
  readonly kind: StorageDriverKind = 'local';
  private readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
  }

  private resolveSafePath(key: string): string {
    assertSafeStorageKey(key);
    const resolved = path.resolve(this.rootDir, key);
    if (!resolved.startsWith(`${this.rootDir}${path.sep}`)) {
      throw new Error('Resolved storage path escapes root directory');
    }
    return resolved;
  }

  async put(key: string, data: Uint8Array, _mimeType?: string): Promise<void> {
    const filePath = this.resolveSafePath(key);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, data);
  }

  async get(key: string): Promise<Uint8Array | null> {
    const filePath = this.resolveSafePath(key);
    try {
      const buf = await readFile(filePath);
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }

  async delete(key: string): Promise<boolean> {
    const filePath = this.resolveSafePath(key);
    try {
      await unlink(filePath);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return false;
      }
      throw err;
    }
  }

  async exists(key: string): Promise<boolean> {
    const filePath = this.resolveSafePath(key);
    try {
      await access(filePath);
      return true;
    } catch {
      return false;
    }
  }
}

export class MemoryStorageDriver implements StorageDriver {
  readonly kind: StorageDriverKind = 'memory';
  private readonly blobs = new Map<string, Uint8Array>();

  async put(key: string, data: Uint8Array, _mimeType?: string): Promise<void> {
    assertSafeStorageKey(key);
    this.blobs.set(key, new Uint8Array(data));
  }

  async get(key: string): Promise<Uint8Array | null> {
    assertSafeStorageKey(key);
    const found = this.blobs.get(key);
    return found ? new Uint8Array(found) : null;
  }

  async delete(key: string): Promise<boolean> {
    assertSafeStorageKey(key);
    return this.blobs.delete(key);
  }

  async exists(key: string): Promise<boolean> {
    assertSafeStorageKey(key);
    return this.blobs.has(key);
  }
}
