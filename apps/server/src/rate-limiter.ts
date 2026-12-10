import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';

export interface RateLimitRule {
  readonly id: string;
  readonly methods: readonly string[];
  readonly match: (pathname: string) => boolean;
  readonly limit: number;
  readonly keyBy: 'ip' | 'userOrIp';
}

export const DEFAULT_RATE_LIMIT_RULES: readonly RateLimitRule[] = [
  {
    id: 'auth-login',
    methods: ['POST'],
    match: (p) => p === '/api/v1/auth/login',
    limit: 15,
    keyBy: 'ip',
  },
  {
    id: 'auth-register',
    methods: ['POST'],
    match: (p) => p === '/api/v1/auth/register',
    limit: 5,
    keyBy: 'ip',
  },
  {
    id: 'auth-reset',
    methods: ['POST'],
    match: (p) => p.startsWith('/api/v1/auth/password-reset/'),
    limit: 5,
    keyBy: 'ip',
  },
  {
    id: 'uploads',
    methods: ['POST'],
    match: (p) => p === '/api/v1/attachments' || p === '/api/v1/settings/avatar',
    limit: 20,
    keyBy: 'userOrIp',
  },
  {
    id: 'reports',
    methods: ['POST'],
    match: (p) => p === '/api/v1/reports',
    limit: 10,
    keyBy: 'userOrIp',
  },
  {
    id: 'search',
    methods: ['GET'],
    match: (p) => p === '/api/v1/search',
    limit: 40,
    keyBy: 'userOrIp',
  },
  {
    id: 'plugin-mutations',
    methods: ['POST', 'PUT', 'PATCH', 'DELETE'],
    match: (p) => p.startsWith('/api/v1/plugins/'),
    limit: 30,
    keyBy: 'userOrIp',
  },
];

export interface RateLimitGuardOptions {
  /** Optional `ioredis` instance; when provided, `@fastify/rate-limit` executes atomic Lua `EVAL` scripts in Redis. */
  readonly redis?: Redis;
  readonly rules?: readonly RateLimitRule[];
  /** Window duration in milliseconds (default 60,000ms = 1 minute). */
  readonly timeWindowMs?: number;
  /** Maximum in-memory LRU entries when running without Redis (default 10,000). */
  readonly cacheSize?: number;
  readonly enabled?: boolean;
}

function findMatchingRule(
  request: FastifyRequest,
  rules: readonly RateLimitRule[],
): RateLimitRule | undefined {
  const pathname = (request.url.split('?')[0] ?? '/').trim();
  return rules.find((r) => r.methods.includes(request.method) && r.match(pathname));
}

function resolveClientIdentity(request: FastifyRequest, keyBy: 'ip' | 'userOrIp'): string {
  if (keyBy === 'userOrIp' && request.auth && request.auth.userId !== null) {
    return `u:${request.auth.userId}`;
  }
  return `ip:${request.ip || 'unknown'}`;
}

/**
 * Registers the official `@fastify/rate-limit` plugin using:
 * - Built-in atomic Lua `EVAL` script when an `ioredis` client is supplied, or
 * - Built-in bounded `lru-cache` store in single-node/dev/test mode.
 *
 * Runs at `preHandler` so `request.auth` is already populated for `userOrIp` keying.
 */
export async function registerRateLimitGuard(
  app: FastifyInstance,
  options: RateLimitGuardOptions = {},
): Promise<void> {
  if (options.enabled === false) return;
  const rules = options.rules ?? DEFAULT_RATE_LIMIT_RULES;
  const timeWindow = options.timeWindowMs ?? 60_000;

  await app.register(rateLimit, {
    global: true,
    hook: 'preHandler',
    cache: options.cacheSize ?? 10_000,
    timeWindow,
    nameSpace: 'moiradi:rl:',
    ...(options.redis !== undefined ? { redis: options.redis } : {}),
    allowList: (request) => findMatchingRule(request, rules) === undefined,
    max: (request) => findMatchingRule(request, rules)?.limit ?? 300,
    keyGenerator: (request) => {
      const rule = findMatchingRule(request, rules);
      if (!rule) return `global:${request.ip || 'unknown'}`;
      return `${rule.id}:${resolveClientIdentity(request, rule.keyBy)}`;
    },
    errorResponseBuilder: (_request, context) => ({
      statusCode: context.statusCode,
      error: 'TOO_MANY_REQUESTS',
      message: 'Too many requests. Please slow down and try again shortly.',
      retryAfterSeconds: Math.max(1, Math.ceil(context.ttl / 1000)),
    }),
  });
}
