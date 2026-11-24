import { AuthService, type AuthStore, MoiradiKernel, resolveRenderEngine } from '@moiradi/kernel';
import { phpCompatPlugin } from '@moiradi/plugin-php-compat';
import { EnvConfigSchema } from '@moiradi/shared';
import Fastify from 'fastify';
import { registerAuthMiddlewareAndRoutes } from './auth-routes.js';

export interface CreateServerOptions {
  readonly authStore?: AuthStore;
  readonly sessionSecret?: string;
}

export async function createServer(options: CreateServerOptions = {}) {
  const env = EnvConfigSchema.parse(process.env);
  const kernel = new MoiradiKernel();
  if (env.DB_DIALECT === 'mysql') {
    kernel.registerPlugin(phpCompatPlugin, {
      dbDialect: env.DB_DIALECT,
      legacyTablePrefix: env.LEGACY_TABLE_PREFIX,
    });
  }
  await kernel.start();

  const app = Fastify({ logger: env.NODE_ENV !== 'test' });

  if (options.authStore) {
    const authService = new AuthService({
      store: options.authStore,
      sessionSecret: options.sessionSecret ?? env.SESSION_SECRET,
    });
    registerAuthMiddlewareAndRoutes(app, authService, {
      isProduction: env.NODE_ENV === 'production',
    });
  }

  app.get('/healthz', async () => ({
    status: 'ok',
    service: 'moiradi',
    renderMode: env.RENDER_MODE,
  }));

  app.get('/api/v1/system/status', async (request) => ({
    service: 'moiradi',
    renderMode: env.RENDER_MODE,
    resolvedEngine: resolveRenderEngine(env.RENDER_MODE, request.url),
    kernel: kernel.getStatus(),
  }));

  app.addHook('onClose', async () => {
    await kernel.shutdown();
  });

  return { app, env, kernel };
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  const { app, env } = await createServer();
  await app.listen({ port: env.PORT, host: env.HOST });
}
