import type {
  AttachmentStore,
  CreditStore,
  DmStore,
  ForumStore,
  NotificationStore,
} from '@moiradi/db';
import { AuthService, type AuthStore, MoiradiKernel, resolveRenderEngine } from '@moiradi/kernel';
import {
  ATTACHMENT_STORAGE_TOKEN,
  ATTACHMENT_STORE_TOKEN,
  type StorageDriver,
  coreAttachmentsPlugin,
} from '@moiradi/plugin-attachments';
import {
  CREDIT_STORE_TOKEN,
  type CreditsPluginSettings,
  coreCreditsPlugin,
} from '@moiradi/plugin-credits';
import { DM_STORE_TOKEN, coreDmPlugin } from '@moiradi/plugin-dm';
import { FORUM_STORE_TOKEN, coreForumPlugin } from '@moiradi/plugin-forum';
import { NOTIFICATION_STORE_TOKEN, coreNotificationsPlugin } from '@moiradi/plugin-notifications';
import { type PhpHostClient, phpCompatPlugin } from '@moiradi/plugin-php-compat';
import { definePlugin } from '@moiradi/plugin-sdk';
import { EnvConfigSchema, type RenderMode } from '@moiradi/shared';
import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { registerCoreApiRoutes } from './api-routes.js';
import { registerAuthMiddlewareAndRoutes } from './auth-routes.js';
import { registerCsrfGuard } from './csrf-guard.js';
import { registerStranglerGateway } from './gateway-routes.js';

export interface CreateServerOptions {
  readonly authStore?: AuthStore;
  readonly forumStore?: ForumStore;
  readonly creditStore?: CreditStore;
  readonly creditsSettings?: Partial<CreditsPluginSettings>;
  readonly attachmentStore?: AttachmentStore;
  readonly attachmentStorage?: StorageDriver;
  readonly notificationStore?: NotificationStore;
  readonly dmStore?: DmStore;
  readonly sessionSecret?: string;
  readonly renderMode?: RenderMode;
  readonly phpHostClient?: PhpHostClient;
  readonly onInvalidateCache?: (cacheKey: string) => void | Promise<void>;
}

export async function createServer(options: CreateServerOptions = {}) {
  const env = EnvConfigSchema.parse(process.env);
  const renderMode = options.renderMode ?? env.RENDER_MODE;
  const sessionSecret = options.sessionSecret ?? env.SESSION_SECRET;
  const kernel = new MoiradiKernel();

  // Provide injected Ring-1 stores to plugins via kernel DI without leaking DB drivers
  const storeProviderPlugin = definePlugin({
    manifest: {
      id: '@moiradi/server-stores',
      name: 'Moiradi Server Store Provider',
      version: '0.1.0',
      ring: 1,
    },
    register(ctx) {
      if (options.forumStore) ctx.services.provide(FORUM_STORE_TOKEN, options.forumStore);
      if (options.creditStore) ctx.services.provide(CREDIT_STORE_TOKEN, options.creditStore);
      if (options.attachmentStore) {
        ctx.services.provide(ATTACHMENT_STORE_TOKEN, options.attachmentStore);
      }
      if (options.attachmentStorage) {
        ctx.services.provide(ATTACHMENT_STORAGE_TOKEN, options.attachmentStorage);
      }
      if (options.notificationStore) {
        ctx.services.provide(NOTIFICATION_STORE_TOKEN, options.notificationStore);
      }
      if (options.dmStore) ctx.services.provide(DM_STORE_TOKEN, options.dmStore);
    },
  });

  kernel.registerPlugin(storeProviderPlugin);
  if (options.forumStore) {
    kernel.registerPlugin(coreForumPlugin);
  }
  if (options.creditStore) {
    kernel.registerPlugin(coreCreditsPlugin, {
      enabled: options.creditsSettings?.enabled ?? true,
      rewardRules: options.creditsSettings?.rewardRules ?? [],
    });
  }
  if (options.attachmentStore) {
    kernel.registerPlugin(coreAttachmentsPlugin, {
      signingSecret: sessionSecret,
    });
  }
  if (options.notificationStore) {
    kernel.registerPlugin(coreNotificationsPlugin);
  }
  if (options.dmStore) {
    kernel.registerPlugin(coreDmPlugin);
  }
  if (env.DB_DIALECT === 'mysql') {
    kernel.registerPlugin(phpCompatPlugin, {
      dbDialect: env.DB_DIALECT,
      legacyTablePrefix: env.LEGACY_TABLE_PREFIX,
    });
  }
  await kernel.start();

  const app = Fastify({ logger: env.NODE_ENV !== 'test' });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  if (options.authStore) {
    const authService = new AuthService({
      store: options.authStore,
      sessionSecret,
    });
    registerAuthMiddlewareAndRoutes(app, authService, {
      isProduction: env.NODE_ENV === 'production',
    });
  }

  registerCsrfGuard(app);
  registerCoreApiRoutes(app, kernel);

  app.get('/healthz', async () => ({
    status: 'ok',
    service: 'moiradi',
    renderMode,
  }));

  app.get('/api/v1/system/status', async (request) => ({
    service: 'moiradi',
    renderMode,
    resolvedEngine: resolveRenderEngine(renderMode, request.url),
    kernel: kernel.getStatus(),
  }));

  registerStranglerGateway(app, {
    renderMode,
    kernel,
    ...(options.phpHostClient !== undefined ? { phpHostClient: options.phpHostClient } : {}),
    ...(options.onInvalidateCache !== undefined
      ? { onInvalidateCache: options.onInvalidateCache }
      : {}),
  });

  app.addHook('onClose', async () => {
    await kernel.shutdown();
  });

  return { app, env, kernel };
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  const { app, env } = await createServer();
  await app.listen({ port: env.PORT, host: env.HOST });
}
