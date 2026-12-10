import type { MoiradiKernel } from '@moiradi/kernel';
import type { FastifyInstance } from 'fastify';
import type { CacheStore } from './cache-store.js';

export interface ResponseCacheRule {
  readonly prefix: string;
  readonly match: (pathname: string) => boolean;
  readonly ttlSeconds: number;
}

const DEFAULT_CACHE_RULES: readonly ResponseCacheRule[] = [
  {
    prefix: 'forums:',
    match: (p) => p === '/api/v1/forums',
    ttlSeconds: 30,
  },
  {
    prefix: 'announcements:',
    match: (p) => p === '/api/v1/announcements',
    ttlSeconds: 30,
  },
  {
    prefix: 'tags:',
    match: (p) => p === '/api/v1/tags',
    ttlSeconds: 30,
  },
];

export interface ResponseCacheOptions {
  readonly cache: CacheStore;
  readonly kernel: MoiradiKernel;
  readonly enabled?: boolean;
  readonly rules?: readonly ResponseCacheRule[];
}

/**
 * Registers a read-through JSON response cache for hot public GET endpoints,
 * with automatic event-driven & mutation-driven invalidation.
 */
export function registerResponseCache(app: FastifyInstance, options: ResponseCacheOptions): void {
  if (options.enabled === false) return;
  const rules = options.rules ?? DEFAULT_CACHE_RULES;
  const { cache, kernel } = options;

  // Event-driven invalidation for domain mutations
  const invalidateForums = () => cache.deleteByPrefix('forums:');
  const invalidateAnnouncements = () => cache.deleteByPrefix('announcements:');
  const invalidateTags = () => cache.deleteByPrefix('tags:');

  const origEmit = kernel.emitEvent.bind(kernel);
  kernel.emitEvent = async (event, payload) => {
    await origEmit(event, payload);
    if (
      event === 'forum.thread.created' ||
      event === 'forum.post.created' ||
      event === 'forum.thread.deleted' ||
      event === 'admin.setting.updated'
    ) {
      await invalidateForums();
    }
  };

  app.addHook('onRequest', async (request, reply) => {
    if (request.method !== 'GET') return;
    const pathname = request.url.split('?')[0] ?? '/';
    const matched = rules.find((r) => r.match(pathname));
    if (!matched) return;

    const cacheKey = `${matched.prefix}${request.url}`;
    const cached = await cache.get<string>(cacheKey);
    if (cached !== null) {
      reply.header('Content-Type', 'application/json; charset=utf-8');
      reply.header('X-Moiradi-Cache', 'HIT');
      return reply.code(200).send(cached);
    }
    reply.header('X-Moiradi-Cache', 'MISS');
  });

  app.addHook('onSend', async (request, reply, payload) => {
    if (reply.statusCode >= 400) return payload;
    const pathname = request.url.split('?')[0] ?? '/';

    // Mutation-driven invalidation for admin/mod writes
    if (request.method !== 'GET') {
      if (pathname.startsWith('/api/v1/admin/forums')) {
        await invalidateForums();
      } else if (pathname.startsWith('/api/v1/mod/announcements')) {
        await invalidateAnnouncements();
      } else if (pathname.startsWith('/api/v1/mod/tags')) {
        await invalidateTags();
      }
      return payload;
    }

    if (reply.getHeader('x-moiradi-cache') !== 'MISS') {
      return payload;
    }
    const matched = rules.find((r) => r.match(pathname));
    if (!matched || typeof payload !== 'string') {
      return payload;
    }
    await cache.set(`${matched.prefix}${request.url}`, payload, matched.ttlSeconds);
    return payload;
  });
}
