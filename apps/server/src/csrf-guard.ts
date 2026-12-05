import { timingSafeEqual } from 'node:crypto';
import { verifyCsrfToken } from '@moiradi/kernel';
import type { FastifyInstance } from 'fastify';

export const CSRF_HEADER_NAME = 'x-csrf-token';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const CSRF_EXEMPT_PATHS = new Set(['/api/v1/auth/login']);

function tokensEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/**
 * Enforces 128-bit session-bound CSRF token verification (`X-CSRF-Token`) on all
 * state-mutating `/api/v1/*` requests for authenticated sessions, accepting both
 * the current and previous 30-minute rolling window when `sessionSecret` is provided.
 */
export function registerCsrfGuard(
  app: FastifyInstance,
  options: { readonly sessionSecret?: string } = {},
): void {
  app.addHook('preHandler', async (request, reply) => {
    if (!MUTATING_METHODS.has(request.method)) {
      return;
    }
    const pathname = request.url.split('?')[0] ?? request.url;
    if (!pathname.startsWith('/api/v1/') || CSRF_EXEMPT_PATHS.has(pathname)) {
      return;
    }
    if (!request.auth || request.auth.userId === null) {
      return;
    }

    const headerVal = request.headers[CSRF_HEADER_NAME];
    const provided = Array.isArray(headerVal) ? headerVal[0] : headerVal;
    const expected = request.auth.csrfToken;

    const valid =
      Boolean(provided) &&
      (options.sessionSecret
        ? verifyCsrfToken(
            provided as string,
            request.auth.sessionId,
            request.auth.userId,
            request.auth.username,
            options.sessionSecret,
          )
        : Boolean(expected) && tokensEqual(provided as string, expected));

    if (!valid) {
      return reply.code(403).send({
        error: 'CSRF_INVALID',
        message: 'Missing or invalid X-CSRF-Token header.',
      });
    }
  });
}
