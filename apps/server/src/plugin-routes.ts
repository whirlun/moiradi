import type { AdminStore } from '@moiradi/db';
import type { MoiradiKernel } from '@moiradi/kernel';
import type { PluginHttpMethod } from '@moiradi/plugin-sdk';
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

/**
 * Registers the single generic `/api/v1/plugins/:pluginSlug/*` HTTP dispatcher.
 * Plugins declare their own endpoints via `ctx.routes.get/post/put/patch/delete(...)`
 * so the API server never hardcodes plugin-specific routes.
 */
export function registerPluginRoutes(
  app: FastifyInstance,
  kernel: MoiradiKernel,
  options: PluginRoutesOptions = {},
): void {
  const handleDispatch = async (request: FastifyRequest, reply: FastifyReply) => {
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
    const siteLocaleSetting = options.adminStore
      ? await options.adminStore.getSetting('site.locale').catch(() => null)
      : null;
    const siteLocale =
      typeof siteLocaleSetting?.valueJson === 'string' && siteLocaleSetting.valueJson.trim()
        ? siteLocaleSetting.valueJson.trim()
        : undefined;
    const explicitLocale = headers['x-moiradi-locale']?.trim();
    const locale = negotiateAcceptLanguage(
      explicitLocale || headers['accept-language'],
      siteLocale,
    );

    const response = await kernel.dispatchPluginRoute(pluginSlug, method, subPath, {
      query: (request.query ?? {}) as Readonly<Record<string, unknown>>,
      body: request.body,
      headers,
      auth: {
        userId: request.auth?.userId ?? null,
        username: request.auth?.username ?? null,
        roleSlugs: request.auth?.roleSlugs ?? [],
      },
      locale,
    });

    if (!response) {
      return reply.code(404).send({
        error: 'NOT_FOUND',
        message: 'Plugin route not found.',
      });
    }

    if (response.headers) {
      for (const [key, value] of Object.entries(response.headers)) {
        void reply.header(key, value);
      }
    }

    if (response.cookies && response.cookies.length > 0) {
      const serialized = response.cookies.map((c) => {
        const parts = [`${c.name}=${encodeURIComponent(c.value)}`, `Path=${c.path ?? '/'}`];
        if (c.httpOnly !== false) parts.push('HttpOnly');
        parts.push(`SameSite=${c.sameSite ?? 'Lax'}`);
        if (c.maxAgeSeconds !== undefined) parts.push(`Max-Age=${c.maxAgeSeconds}`);
        if (c.secure) parts.push('Secure');
        return parts.join('; ');
      });
      void reply.header('set-cookie', serialized);
    }

    if (response.redirect) {
      return reply.redirect(response.redirect, response.status ?? 302);
    }

    return reply.code(response.status ?? 200).send(response.body);
  };

  for (const method of SUPPORTED_METHODS) {
    app.route({
      method,
      url: '/api/v1/plugins/:pluginSlug',
      handler: handleDispatch,
    });
    app.route({
      method,
      url: '/api/v1/plugins/:pluginSlug/*',
      handler: handleDispatch,
    });
  }

  app.get('/api/v1/plugin-pages/:slug', async (request, reply) => {
    const params = (request.params ?? {}) as Record<string, string | undefined>;
    const { slug = '' } = params;
    const headers = normalizeHeaders(request.headers);
    const siteLocaleSetting = options.adminStore
      ? await options.adminStore.getSetting('site.locale').catch(() => null)
      : null;
    const siteLocale =
      typeof siteLocaleSetting?.valueJson === 'string' && siteLocaleSetting.valueJson.trim()
        ? siteLocaleSetting.valueJson.trim()
        : undefined;
    const explicitLocale = headers['x-moiradi-locale']?.trim();
    const locale = negotiateAcceptLanguage(
      explicitLocale || headers['accept-language'],
      siteLocale,
    );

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
