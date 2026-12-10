import type { ForumStore } from '@moiradi/db';
import {
  type AuthSessionRecord,
  type AuthStore,
  type StoredCredential,
  hashPassword,
} from '@moiradi/kernel';
import { describe, expect, it } from 'vitest';
import { LruCacheStore, type RedisCacheClient, RedisCacheStore } from './cache-store.js';
import { createServer } from './index.js';

function createMockRedisCacheClient(): RedisCacheClient {
  const kv = new Map<string, { value: string; expiresAtMs: number | null }>();
  return {
    async get(key) {
      const e = kv.get(key);
      if (!e) return null;
      if (e.expiresAtMs !== null && Date.now() >= e.expiresAtMs) {
        kv.delete(key);
        return null;
      }
      return e.value;
    },
    async set(key, value, _mode, timeMs) {
      kv.set(key, { value, expiresAtMs: Date.now() + timeMs });
      return 'OK';
    },
    async del(...keys) {
      let n = 0;
      for (const k of keys) {
        if (kv.delete(k)) n += 1;
      }
      return n;
    },
    async scan(_cursor, _match, pattern) {
      const prefix = pattern.replace(/\*$/, '');
      const matched = [...kv.keys()].filter((k) => k.startsWith(prefix));
      return ['0', matched];
    },
    async ping() {
      return 'PONG';
    },
    async quit() {
      kv.clear();
    },
  };
}

function createMinimalAuthStore(pwHash: string): AuthStore {
  const user = {
    id: 1,
    username: 'alice',
    email: 'alice@example.com',
    displayName: 'Alice',
    status: 'active' as const,
    roleSlugs: ['member'],
    primaryRoleId: 2,
  };
  const cred: StoredCredential = { passwordHash: pwHash, legacyUcHash: null, legacyUcSalt: null };
  const sessions = new Map<string, AuthSessionRecord>();
  return {
    async findUserForLogin(id) {
      return id === 'alice' ? { user, credential: cred } : null;
    },
    async findUserById(uid) {
      return uid === 1 ? user : null;
    },
    async upgradeCredential() {},
    async createSession(s) {
      sessions.set(s.tokenHash, s);
    },
    async findSessionByTokenHash(h) {
      return sessions.get(h) ?? null;
    },
    async revokeSessionByTokenHash() {},
    async revokeAllSessionsForUser() {},
  };
}

describe('Unit 7.1: lru-cache, ioredis CacheStore, @fastify/rate-limit, and ResponseCache', () => {
  it('LruCacheStore & RedisCacheStore enforce LRU eviction, TTL, and prefix invalidation', async () => {
    const lru = new LruCacheStore({ maxEntries: 16 });
    await lru.set('forums:a', { ok: 1 }, 10);
    await lru.set('forums:b', { ok: 2 }, 10);
    await lru.set('tags:c', { ok: 3 }, 10);
    expect(await lru.get('forums:a')).toEqual({ ok: 1 });

    // Prefix invalidation clears forums:* only
    await lru.deleteByPrefix('forums:');
    expect(await lru.get('forums:a')).toBeNull();
    expect(await lru.get('forums:b')).toBeNull();
    expect(await lru.get('tags:c')).toEqual({ ok: 3 });

    // LRU capacity bound (maxEntries = 16) evicts oldest untouched keys
    for (let i = 0; i < 20; i += 1) {
      await lru.set(`k:${i}`, i, 30);
    }
    expect(await lru.get('tags:c')).toBeNull();
    expect(await lru.get('k:19')).toBe(19);
    expect(await lru.ping()).toBe(true);
    await lru.close();

    // RedisCacheStore parity via ioredis-compatible client
    const redisCache = new RedisCacheStore(createMockRedisCacheClient());
    await redisCache.set('forums:/api/v1/forums', { v: 1 }, 30);
    await redisCache.set('tags:/api/v1/tags', { v: 2 }, 30);
    expect(await redisCache.get('forums:/api/v1/forums')).toEqual({ v: 1 });
    await redisCache.deleteByPrefix('forums:');
    expect(await redisCache.get('forums:/api/v1/forums')).toBeNull();
    expect(await redisCache.get('tags:/api/v1/tags')).toEqual({ v: 2 });
    expect(await redisCache.ping()).toBe(true);
    await redisCache.close();
  });

  it('enforces @fastify/rate-limit 429 headers and read-through caching with event-driven invalidation', async () => {
    const pwHash = await hashPassword('secret123');
    let listForumsCalls = 0;
    const stubForumStore = {
      async listForums() {
        listForumsCalls += 1;
        return [
          {
            id: 1,
            parentId: null,
            isCategory: false,
            name: 'General',
            slug: 'general',
            description: null,
            rules: null,
            iconUrl: null,
            themeOverrideId: null,
            displayOrder: 0,
            visibility: 'public' as const,
            threadsCount: listForumsCalls,
            postsCount: 0,
            todayPostsCount: 0,
            lastPostId: null,
            createdAt: new Date('2026-12-01T00:00:00.000Z'),
            updatedAt: new Date('2026-12-01T00:00:00.000Z'),
          },
        ];
      },
    } as unknown as ForumStore;

    const { app, kernel } = await createServer({
      renderMode: 'all-native',
      authStore: createMinimalAuthStore(pwHash),
      forumStore: stubForumStore,
      rateLimitRules: [
        {
          id: 'auth-login',
          methods: ['POST'],
          match: (p) => p === '/api/v1/auth/login',
          limit: 2,
          keyBy: 'ip',
        },
      ],
    });

    try {
      // --- @fastify/rate-limit on POST /api/v1/auth/login ---
      const r1 = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { identifier: 'alice', password: 'wrong' },
      });
      expect(r1.statusCode).toBe(401);
      expect(r1.headers['x-ratelimit-limit']).toBe('2');
      expect(r1.headers['x-ratelimit-remaining']).toBe('1');

      const r2 = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { identifier: 'alice', password: 'wrong' },
      });
      expect(r2.statusCode).toBe(401);
      expect(r2.headers['x-ratelimit-remaining']).toBe('0');

      const r3 = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { identifier: 'alice', password: 'secret123' },
      });
      expect(r3.statusCode).toBe(429);
      expect(r3.headers['retry-after']).toBeDefined();
      expect((r3.json() as { error: string }).error).toBe('TOO_MANY_REQUESTS');

      // --- Read-through LRU cache on GET /api/v1/forums + event invalidation ---
      const f1 = await app.inject({ method: 'GET', url: '/api/v1/forums' });
      expect(f1.statusCode).toBe(200);
      expect(f1.headers['x-moiradi-cache']).toBe('MISS');
      expect(listForumsCalls).toBe(1);

      const f2 = await app.inject({ method: 'GET', url: '/api/v1/forums' });
      expect(f2.statusCode).toBe(200);
      expect(f2.headers['x-moiradi-cache']).toBe('HIT');
      expect(listForumsCalls).toBe(1);

      // Emit domain event -> invalidates forums:* cache
      await kernel.emitEvent('forum.thread.created', { forumId: 1 });

      const f3 = await app.inject({ method: 'GET', url: '/api/v1/forums' });
      expect(f3.statusCode).toBe(200);
      expect(f3.headers['x-moiradi-cache']).toBe('MISS');
      expect(listForumsCalls).toBe(2);
    } finally {
      await app.close();
    }
  });
});
