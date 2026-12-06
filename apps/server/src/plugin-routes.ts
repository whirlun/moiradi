import type { AdminStore } from '@moiradi/db';
import type { MoiradiKernel } from '@moiradi/kernel';
import type { PluginHttpMethod, PluginRouteResponse } from '@moiradi/plugin-sdk';
import { negotiateAcceptLanguage } from '@moiradi/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export interface PluginRoutesOptions {
  readonly adminStore?: AdminStore;
}

const SUPPORTED_METHODS: readonly PluginHttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

function normalizeHeaders(
  raw: FastifyRequest['headers'],
): Readonly<Record<string, string | undefined>> {
  const normalized: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (Array.isArray(value)) {
      normalized[key] = value.join(',');
    } else if (typeof value === 'string') {
      normalized[key] = value;
    } else {
      normalized[key] = undefined;
    }
  }
  return normalized;
}

async function resolveRequestLocale(
  headers: Readonly<Record<string, string | undefined>>,
  adminStore?: AdminStore,
): Promise<string> {
  const siteLocaleSetting = adminStore
    ? await adminStore.getSetting('site.locale').catch(() => null)
    : null;
  const siteLocale =
    typeof siteLocaleSetting?.valueJson === 'string' && siteLocaleSetting.valueJson.trim()
      ? siteLocaleSetting.valueJson.trim()
      : undefined;
  const explicitLocale = headers['x-moiradi-locale']?.trim();
  return negotiateAcceptLanguage(explicitLocale || headers['accept-language'], siteLocale);
}

const SAFE_COOKIE_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function isSafePluginRedirect(target: string): boolean {
  if (!target || /[\r\n]/.test(target)) return false;
  if (target.startsWith('/') && !target.startsWith('//')) return true;
  try {
    const parsed = new URL(target);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function sendPluginRouteResponse(reply: FastifyReply, response: PluginRouteResponse) {
  if (response.headers) {
    for (const [key, value] of Object.entries(response.headers)) {
      if (/[\r\n]/.test(key) || /[\r\n]/.test(value)) continue;
      void reply.header(key, value);
    }
  }

  if (response.cookies && response.cookies.length > 0) {
    const serialized = response.cookies
      .filter((c) => SAFE_COOKIE_NAME_RE.test(c.name) && !/[\r\n;]/.test(c.path ?? '/'))
      .map((c) => {
        const parts = [`${c.name}=${encodeURIComponent(c.value)}`, `Path=${c.path ?? '/'}`];
        if (c.httpOnly !== false) parts.push('HttpOnly');
        parts.push(`SameSite=${c.sameSite ?? 'Lax'}`);
        if (c.maxAgeSeconds !== undefined) parts.push(`Max-Age=${c.maxAgeSeconds}`);
        if (c.secure) parts.push('Secure');
        return parts.join('; ');
      });
    if (serialized.length > 0) {
      void reply.header('set-cookie', serialized);
    }
  }

  if (response.redirect) {
    if (!isSafePluginRedirect(response.redirect)) {
      return reply.code(400).send({
        error: 'INVALID_REDIRECT',
        message: 'Plugin attempted an unsafe redirect target',
      });
    }
    return reply.redirect(response.redirect, response.status ?? 302);
  }

  if (response.rawBody !== undefined) {
    if (response.contentType) {
      void reply.type(response.contentType);
    }
    const payload =
      response.rawBody instanceof Uint8Array ? Buffer.from(response.rawBody) : response.rawBody;
    return reply.code(response.status ?? 200).send(payload);
  }

  return reply.code(response.status ?? 200).send(response.body);
}

/**
 * Registers the unified HTTP dispatcher for:
 * 1. Ring-2 sandboxed plugin routes (`/api/v1/plugins/:pluginSlug/*`)
 * 2. Ring-1 canonical core plugin routes (`/api/v1<pattern>`)
 * 3. Standalone plugin pages (`/api/v1/plugin-pages/:slug`)
 */
export function registerPluginRoutes(
  app: FastifyInstance,
  kernel: MoiradiKernel,
  options: PluginRoutesOptions = {},
): void {
  const handlePluginDispatch = async (request: FastifyRequest, reply: FastifyReply) => {
    const method = request.method.toUpperCase() as PluginHttpMethod;
    if (!SUPPORTED_METHODS.includes(method)) {
      return reply.code(405).send({
        error: 'METHOD_NOT_ALLOWED',
        message: `HTTP method "${request.method}" is not supported for plugin routes.`,
      });
    }

    const params = (request.params ?? {}) as Record<string, string | undefined>;
    const { pluginSlug = '' } = params;
    const wildcard = params['*'] ?? '';
    const subPath = wildcard ? `/${wildcard}` : '/';

    const headers = normalizeHeaders(request.headers);
    const locale = await resolveRequestLocale(headers, options.adminStore);

    const response = await kernel.dispatchPluginRoute(pluginSlug, method, subPath, {
      query: (request.query ?? {}) as Readonly<Record<string, unknown>>,
      body: request.body,
      headers,
      auth: {
        userId: request.auth?.userId ?? null,
        username: request.auth?.username ?? null,
        roleSlugs: request.auth?.roleSlugs ?? [],
      },
      ip: request.ip,
      locale,
    });

    if (!response) {
      return reply.code(404).send({
        error: 'NOT_FOUND',
        message: 'Plugin route not found.',
      });
    }

    return sendPluginRouteResponse(reply, response);
  };

  for (const method of SUPPORTED_METHODS) {
    app.route({
      method,
      url: '/api/v1/plugins/:pluginSlug',
      handler: handlePluginDispatch,
    });
    app.route({
      method,
      url: '/api/v1/plugins/:pluginSlug/*',
      handler: handlePluginDispatch,
    });
  }

  // Mount Ring-1 canonical routes (`routeScope: 'core'`) through the exact same pipeline
  const mountedCoreKeys = new Set<string>();
  for (const coreRoute of kernel.listCoreRoutes()) {
    const url = `/api/v1${coreRoute.pattern}`;
    const key = `${coreRoute.method} ${url}`;
    if (mountedCoreKeys.has(key)) continue;
    mountedCoreKeys.add(key);

    app.route({
      method: coreRoute.method,
      url,
      handler: async (request, reply) => {
        const method = request.method.toUpperCase() as PluginHttpMethod;
        const pathname =
          (request.url.split('?')[0] ?? request.url).replace(/^\/api\/v1/, '') || '/';
        const headers = normalizeHeaders(request.headers);
        const locale = await resolveRequestLocale(headers, options.adminStore);

        const response = await kernel.dispatchCoreRoute(method, pathname, {
          query: (request.query ?? {}) as Readonly<Record<string, unknown>>,
          body: request.body,
          headers,
          auth: {
            userId: request.auth?.userId ?? null,
            username: request.auth?.username ?? null,
            roleSlugs: request.auth?.roleSlugs ?? [],
          },
          ip: request.ip,
          locale,
        });

        if (!response) {
          return reply.code(404).send({
            error: 'NOT_FOUND',
            message: 'Route not found.',
          });
        }

        return sendPluginRouteResponse(reply, response);
      },
    });
  }

  app.get('/api/v1/plugin-pages/:slug', async (request, reply) => {
    const params = (request.params ?? {}) as Record<string, string | undefined>;
    const { slug = '' } = params;
    const headers = normalizeHeaders(request.headers);
    const locale = await resolveRequestLocale(headers, options.adminStore);

    reply.header('cache-control', 'private, no-store');
    reply.header('vary', 'Cookie, Accept-Language, X-Moiradi-Locale');

    const page = await kernel.resolvePluginPage(slug, {
      userId: request.auth?.userId ?? null,
      username: request.auth?.username ?? null,
      roleSlugs: request.auth?.roleSlugs ?? ['guest'],
      locale,
      path: `/p/${slug}`,
    });

    if (!page) {
      return reply.code(404).send({
        error: 'PLUGIN_PAGE_NOT_FOUND',
        message: `Plugin page "/p/${slug}" not found.`,
      });
    }
    return reply.code(200).send(page);
  });
}
