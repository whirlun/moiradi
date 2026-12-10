import helmet from '@fastify/helmet';
import type { FastifyInstance } from 'fastify';

export interface SecurityHeadersOptions {
  readonly isProduction: boolean;
}

/**
 * Registers official `@fastify/helmet` security headers (CSP, HSTS in production,
 * X-Frame-Options, Referrer-Policy, X-Content-Type-Options) plus `Permissions-Policy`
 * and `X-Request-Id` correlation headers on every response.
 */
export async function registerSecurityHeaders(
  app: FastifyInstance,
  options: SecurityHeadersOptions,
): Promise<void> {
  await app.register(helmet, {
    global: true,
    crossOriginEmbedderPolicy: false,
    frameguard: { action: 'sameorigin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: options.isProduction
      ? { maxAge: 31_536_000, includeSubDomains: true, preload: false }
      : false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'self'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
  });

  app.addHook('onSend', async (request, reply, payload) => {
    if (!reply.hasHeader('permissions-policy')) {
      reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    }
    if (!reply.hasHeader('x-request-id')) {
      reply.header('X-Request-Id', request.id);
    }
    return payload;
  });
}
