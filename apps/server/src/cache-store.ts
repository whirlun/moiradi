import { Redis } from 'ioredis';
import { LRUCache } from 'lru-cache';

export interface CacheStore {
  get<T = unknown>(key: string): Promise<T | null>;
  set<T = unknown>(key: string, value: T, ttlSeconds: number): Promise<void>;
  delete(key: string): Promise<void>;
  deleteByPrefix(prefix: string): Promise<void>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

/**
 * Minimal subset of `ioredis` `Redis` used by `RedisCacheStore` (allows mock injection in tests).
 */
export interface RedisCacheClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, expiryMode: 'PX', timeMs: number): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
  scan(
    cursor: string,
    matchToken: 'MATCH',
    pattern: string,
    countToken: 'COUNT',
    count: number,
  ): Promise<[string, string[]]>;
  ping(): Promise<string>;
  quit(): Promise<unknown>;
}

export interface LruCacheStoreOptions {
  /** Maximum number of cached items (default 2,000). */
  readonly maxEntries?: number;
  /** Maximum total serialized byte budget (default 16 MiB) to prevent memory poisoning. */
  readonly maxSizeBytes?: number;
}

/**
 * Production-grade bounded LRU + byte-budgeted + TTL in-memory cache backed by `lru-cache`.
 */
export class LruCacheStore implements CacheStore {
  private readonly lru: LRUCache<string, string>;

  constructor(options: LruCacheStoreOptions = {}) {
    this.lru = new LRUCache<string, string>({
      max: Math.max(16, options.maxEntries ?? 2_000),
      maxSize: Math.max(64 * 1024, options.maxSizeBytes ?? 16 * 1024 * 1024),
      sizeCalculation: (value, key) =>
        Buffer.byteLength(value, 'utf8') + Buffer.byteLength(key, 'utf8'),
      ttl: 60_000,
      ttlAutopurge: true,
    });
  }

  async get<T = unknown>(key: string): Promise<T | null> {
    const raw = this.lru.get(key);
    if (raw === undefined) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      this.lru.delete(key);
      return null;
    }
  }

  async set<T = unknown>(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) {
      this.lru.delete(key);
      return;
    }
    const serialized = JSON.stringify(value);
    this.lru.set(key, serialized, { ttl: Math.trunc(ttlSeconds * 1000) });
  }

  async delete(key: string): Promise<void> {
    this.lru.delete(key);
  }

  async deleteByPrefix(prefix: string): Promise<void> {
    for (const key of this.lru.keys()) {
      if (key.startsWith(prefix)) {
        this.lru.delete(key);
      }
    }
  }

  async ping(): Promise<boolean> {
    return true;
  }

  async close(): Promise<void> {
    this.lru.clear();
  }
}

/**
 * Distributed Redis-backed `CacheStore` built on `ioredis`, using namespaced keys
 * and non-blocking `SCAN` prefix invalidation.
 */
export class RedisCacheStore implements CacheStore {
  private readonly client: RedisCacheClient;
  private readonly namespace: string;
  private readonly ownsClient: boolean;
  private closed = false;

  constructor(
    client: RedisCacheClient,
    namespace = 'moiradi:cache:',
    options: { readonly ownsClient?: boolean } = {},
  ) {
    this.client = client;
    this.namespace = namespace;
    this.ownsClient = options.ownsClient ?? true;
  }

  async get<T = unknown>(key: string): Promise<T | null> {
    const raw = await this.client.get(`${this.namespace}${key}`);
    if (raw === null) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async set<T = unknown>(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) {
      await this.delete(key);
      return;
    }
    await this.client.set(
      `${this.namespace}${key}`,
      JSON.stringify(value),
      'PX',
      Math.trunc(ttlSeconds * 1000),
    );
  }

  async delete(key: string): Promise<void> {
    await this.client.del(`${this.namespace}${key}`);
  }

  async deleteByPrefix(prefix: string): Promise<void> {
    const pattern = `${this.namespace}${prefix}*`;
    let cursor = '0';
    let guard = 0;
    do {
      const [nextCursor, keys] = await this.client.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
      if (keys.length > 0) {
        await this.client.del(...keys);
      }
      cursor = nextCursor;
      guard += 1;
    } while (cursor !== '0' && guard < 1_000);
  }

  async ping(): Promise<boolean> {
    try {
      const res = await this.client.ping();
      return res === 'PONG';
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    if (this.closed || !this.ownsClient) {
      return;
    }
    this.closed = true;
    await this.client.quit();
  }
}

/**
 * Creates a configured `ioredis` client for shared use by `RedisCacheStore` and `@fastify/rate-limit`.
 */
export function createRedisClient(redisUrl: string): Redis {
  return new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
  });
}
