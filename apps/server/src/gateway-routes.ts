import { type MoiradiKernel, type RequestAuthContext, resolveRenderEngine } from '@moiradi/kernel';
import {
  type ClassicRoute,
  type PhpHostClient,
  buildContextEnvelope,
  classicToNativePath,
  nativeToClassicRoute,
  parseClassicRoute,
  replayBridgeSideEffects,
} from '@moiradi/plugin-php-compat';
import type { RenderMode } from '@moiradi/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { parseCookieHeader } from './auth-routes.js';

export interface StranglerGatewayOptions {
  readonly renderMode: RenderMode;
  readonly kernel: MoiradiKernel;
  readonly phpHostClient?: PhpHostClient;
  readonly onInvalidateCache?: (cacheKey: string) => void | Promise<void>;
}

function getFallbackGuestAuth(request: FastifyRequest): RequestAuthContext {
  if (request.auth) {
    return request.auth;
  }
  return {
    userId: null,
    username: '',
    primaryRoleId: null,
    roleSlugs: ['guest'],
    sessionId: '',
    csrfToken: '00000000000000000000000000000000',
    clientIp: request.ip,
  };
}

function normalizeHeaders(raw: FastifyRequest['headers']): Readonly<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') {
      result[k] = v;
    } else if (Array.isArray(v)) {
      result[k] = v.join(', ');
    }
  }
  return result;
}

async function dispatchToPhpHost(
  request: FastifyRequest,
  reply: FastifyReply,
  classicRoute: ClassicRoute,
  options: StranglerGatewayOptions,
): Promise<FastifyReply> {
  if (!options.phpHostClient) {
    return reply.code(503).send({
      error: 'PHP_COMPAT_UNAVAILABLE',
      message: 'PHP Compatibility Host is not configured for this server.',
    });
  }

  const mode = classicRoute.script === 'plugin' ? 'run-plugin' : 'render-template';
  const auth = getFallbackGuestAuth(request);
  const cookies = parseCookieHeader(request.headers.cookie);

  const envelope = buildContextEnvelope({
    mode,
    auth,
    method: request.method,
    url: request.url,
    classicRoute,
    headers: normalizeHeaders(request.headers),
    cookies,
    ...(typeof request.body === 'string' ? { body: request.body } : {}),
  });

  const bridgeRes = await options.phpHostClient.invoke(envelope);
  const setCookieHeaders = await replayBridgeSideEffects(bridgeRes.sideEffects, {
    emitEvent: (name, payload) => options.kernel.emitEvent(name, payload),
    ...(options.onInvalidateCache !== undefined
      ? { onInvalidateCache: options.onInvalidateCache }
      : {}),
  });

  reply.header('x-moiradi-engine', 'discuz-php');
  reply.header('content-type', bridgeRes.contentType);
  for (const [k, v] of Object.entries(bridgeRes.headers)) {
    reply.header(k, v);
  }
  if (setCookieHeaders.length > 0) {
    reply.header('set-cookie', [...setCookieHeaders]);
  }

  return reply.code(bridgeRes.status).send(bridgeRes.body ?? '');
}

/**
 * Registers the 3-mode Strangler-Fig fallback handler (`all-native`, `all-classic`, `hybrid`).
 * API routes (`/api/*`) and `/healthz` registered earlier take precedence.
 */
export function registerStranglerGateway(
  app: FastifyInstance,
  options: StranglerGatewayOptions,
): void {
  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith('/api/')) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'API route not found.' });
    }

    const classicParsed = parseClassicRoute(request.url);
    const resolvedEngine = resolveRenderEngine(options.renderMode, request.url);

    // Legacy plugin.php & AJAX popup requests always stay on PHP Host when available
    const mustUsePhpHost =
      classicParsed !== null &&
      (classicParsed.script === 'plugin' || classicParsed.isAjax || classicParsed.script === 'api');

    if (resolvedEngine === 'discuz-php' || mustUsePhpHost) {
      const targetRoute = classicParsed ?? nativeToClassicRoute(request.url);
      if (!targetRoute) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Route not found.' });
      }
      return dispatchToPhpHost(request, reply, targetRoute, options);
    }

    // Native TS UI engine (Phase 3 will mount React 19 SSR Theme Engine here)
    const canonicalNativePath =
      classicParsed !== null ? (classicToNativePath(classicParsed) ?? request.url) : request.url;

    reply.header('x-moiradi-engine', 'native-ts');
    reply.header('x-moiradi-native-path', canonicalNativePath);
    return reply
      .code(200)
      .type('text/html; charset=utf-8')
      .send(
        `<!doctype html><html><head><title>Moiradi</title></head><body><div id="moiradi-root" data-path="${canonicalNativePath}">Moiradi Native UI (${options.renderMode})</div></body></html>`,
      );
  });
}
