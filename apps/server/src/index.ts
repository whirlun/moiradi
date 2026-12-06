import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type AdminStore,
  type AnalyticsStore,
  type AttachmentStore,
  type CreditStore,
  type DbHandle,
  type DmStore,
  type ForumStore,
  type ModerationStore,
  type NotificationStore,
  type OAuthAccountStore,
  type PluginKvStore,
  type PluginStateStore,
  type SearchStore,
  type ThemeStore,
  type UserProfileStore,
  createAdminStore,
  createAnalyticsStore,
  createAttachmentStore,
  createAuthStore,
  createCreditStore,
  createDb,
  createDmStore,
  createForumStore,
  createModerationStore,
  createNotificationStore,
  createOAuthAccountStore,
  createPluginKvStore,
  createPluginStateStore,
  createSearchStore,
  createThemeStore,
  createUserProfileStore,
} from '@moiradi/db';
import {
  AuthService,
  type AuthStore,
  MoiradiKernel,
  ThemeRegistry,
  resolveRenderEngine,
} from '@moiradi/kernel';
import { ADMIN_STORE_TOKEN, coreAdminPlugin } from '@moiradi/plugin-admin';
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
import {
  FORUM_STORE_TOKEN,
  MODERATION_STORE_TOKEN,
  USER_PROFILE_STORE_TOKEN,
  coreForumPlugin,
} from '@moiradi/plugin-forum';
import {
  NOTIFICATION_STORE_TOKEN,
  USER_LOOKUP_TOKEN,
  type UserLookupPort,
  coreNotificationsPlugin,
} from '@moiradi/plugin-notifications';
import { type PhpHostClient, phpCompatPlugin } from '@moiradi/plugin-php-compat';
import { type PluginDefinition, definePlugin } from '@moiradi/plugin-sdk';
import { SEARCH_STORE_TOKEN, coreSearchPlugin } from '@moiradi/plugin-search';
import { EnvConfigSchema, type RenderMode } from '@moiradi/shared';
import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { registerCoreApiRoutes } from './api-routes.js';
import { registerAuthMiddlewareAndRoutes } from './auth-routes.js';
import { registerCsrfGuard } from './csrf-guard.js';
import { registerStranglerGateway } from './gateway-routes.js';
import { registerOAuthRoutes } from './oauth-routes.js';
import { registerPluginRoutes } from './plugin-routes.js';
import { registerSlotRoutes } from './slot-routes.js';
import { type StaticAssetsOptions, registerStaticAssetRoutes } from './static-assets.js';

export interface CreateServerOptions {
  readonly dbHandle?: DbHandle;
  /** When true (default outside `NODE_ENV=test` if no stores are injected), auto-connects DB from env. */
  readonly autoConnectDb?: boolean;
  readonly authStore?: AuthStore;
  readonly forumStore?: ForumStore;
  readonly creditStore?: CreditStore;
  readonly creditsSettings?: Partial<CreditsPluginSettings>;
  readonly attachmentStore?: AttachmentStore;
  readonly attachmentStorage?: StorageDriver;
  readonly notificationStore?: NotificationStore;
  readonly dmStore?: DmStore;
  readonly searchStore?: SearchStore;
  readonly adminStore?: AdminStore;
  readonly themeStore?: ThemeStore;
  readonly userProfileStore?: UserProfileStore;
  readonly moderationStore?: ModerationStore;
  readonly analyticsStore?: AnalyticsStore;
  readonly pluginKvStore?: PluginKvStore;
  readonly pluginStateStore?: PluginStateStore;
  readonly oauthAccountStore?: OAuthAccountStore;
  readonly oauthExchangeTokenOverride?: (
    providerId: string,
    code: string,
  ) => Promise<{ readonly accessToken: string }>;
  readonly themeRegistry?: ThemeRegistry;
  readonly userLookup?: UserLookupPort;
  readonly sessionSecret?: string;
  readonly renderMode?: RenderMode;
  readonly phpHostClient?: PhpHostClient;
  readonly staticAssets?: StaticAssetsOptions;
  readonly vendorImportMap?: Readonly<Record<string, string>>;
  readonly extraPlugins?: readonly PluginDefinition[];
  /** Trusted host-only Ring-1 core plugins (e.g. test harnesses). Never expose to untrusted input. */
  readonly extraCorePlugins?: readonly PluginDefinition[];
  readonly onInvalidateCache?: (cacheKey: string) => void | Promise<void>;
}

export async function createServer(options: CreateServerOptions = {}) {
  const env = EnvConfigSchema.parse(process.env);
  const renderMode = options.renderMode ?? env.RENDER_MODE;
  const sessionSecret = options.sessionSecret ?? env.SESSION_SECRET;

  const hasInjectedStores = Boolean(
    options.authStore ||
      options.forumStore ||
      options.creditStore ||
      options.attachmentStore ||
      options.notificationStore ||
      options.dmStore,
  );
  const shouldAutoConnect =
    options.autoConnectDb ?? (!options.dbHandle && !hasInjectedStores && env.NODE_ENV !== 'test');

  let ownedDbHandle: DbHandle | null = null;
  let dbHandle: DbHandle | null = options.dbHandle ?? null;
  if (!dbHandle && shouldAutoConnect) {
    ownedDbHandle = createDb({
      dialect: env.DB_DIALECT,
      host: env.DB_HOST,
      port: env.DB_PORT,
      database: env.DB_NAME,
      user: env.DB_USER,
      password: env.DB_PASSWORD,
    });
    dbHandle = ownedDbHandle;
  }

  const authStore = options.authStore ?? (dbHandle ? createAuthStore(dbHandle) : undefined);
  const forumStore = options.forumStore ?? (dbHandle ? createForumStore(dbHandle) : undefined);
  const creditStore = options.creditStore ?? (dbHandle ? createCreditStore(dbHandle) : undefined);
  const attachmentStore =
    options.attachmentStore ?? (dbHandle ? createAttachmentStore(dbHandle) : undefined);
  const notificationStore =
    options.notificationStore ?? (dbHandle ? createNotificationStore(dbHandle) : undefined);
  const dmStore = options.dmStore ?? (dbHandle ? createDmStore(dbHandle) : undefined);
  const searchStore = options.searchStore ?? (dbHandle ? createSearchStore(dbHandle) : undefined);
  const adminStore = options.adminStore ?? (dbHandle ? createAdminStore(dbHandle) : undefined);
  const themeStore = options.themeStore ?? (dbHandle ? createThemeStore(dbHandle) : undefined);
  const userProfileStore =
    options.userProfileStore ?? (dbHandle ? createUserProfileStore(dbHandle) : undefined);
  const moderationStore =
    options.moderationStore ?? (dbHandle ? createModerationStore(dbHandle) : undefined);
  const analyticsStore =
    options.analyticsStore ?? (dbHandle ? createAnalyticsStore(dbHandle) : undefined);
  const pluginKvStore =
    options.pluginKvStore ?? (dbHandle ? createPluginKvStore(dbHandle) : undefined);
  const pluginStateStore =
    options.pluginStateStore ?? (dbHandle ? createPluginStateStore(dbHandle) : undefined);
  const oauthAccountStore =
    options.oauthAccountStore ?? (dbHandle ? createOAuthAccountStore(dbHandle) : undefined);

  const themeRegistry = options.themeRegistry ?? new ThemeRegistry();
  if (!themeRegistry.get('default-native')) {
    themeRegistry.register({
      id: 'default-native',
      engine: 'native-ts',
      status: 'active',
      name: 'Moiradi Default',
      version: '0.1.0',
      contentHash: '01000000',
      author: 'Moiradi Core',
      supportsDesktop: true,
      supportsMobile: true,
      colorSchemes: [
        { id: 'light', name: 'Light' },
        { id: 'dark', name: 'Dark' },
      ],
    });
  }

  const userLookup: UserLookupPort | undefined =
    options.userLookup ??
    (authStore
      ? {
          async findUserIdByUsername(username) {
            const found = await authStore.findUserForLogin(username);
            return found ? found.user.id : null;
          },
        }
      : undefined);

  const kernel = new MoiradiKernel({
    ...(pluginKvStore !== undefined ? { pluginStorage: pluginKvStore } : {}),
    ...(pluginStateStore !== undefined ? { pluginStateStore } : {}),
  });

  const authService = authStore
    ? new AuthService({
        store: authStore,
        sessionSecret,
        applyHook: (name, initialValue, context) => kernel.applyHook(name, initialValue, context),
      })
    : undefined;

  // Provide Ring-1 internal stores & core services (air-gapped from Ring-2 via visibility: 'internal')
  const storeProviderPlugin = definePlugin({
    manifest: {
      id: '@moiradi/server-stores',
      name: 'Moiradi Server Store Provider',
      version: '0.1.0',
    },
    register(ctx) {
      const internal = { visibility: 'internal' as const };
      if (authService) ctx.services.provide('core.auth.service', authService, internal);
      if (forumStore) ctx.services.provide(FORUM_STORE_TOKEN, forumStore, internal);
      if (creditStore) ctx.services.provide(CREDIT_STORE_TOKEN, creditStore, internal);
      if (attachmentStore) ctx.services.provide(ATTACHMENT_STORE_TOKEN, attachmentStore, internal);
      if (options.attachmentStorage) {
        ctx.services.provide(ATTACHMENT_STORAGE_TOKEN, options.attachmentStorage, internal);
      }
      if (notificationStore) {
        ctx.services.provide(NOTIFICATION_STORE_TOKEN, notificationStore, internal);
      }
      if (dmStore) ctx.services.provide(DM_STORE_TOKEN, dmStore, internal);
      if (searchStore) ctx.services.provide(SEARCH_STORE_TOKEN, searchStore, internal);
      if (analyticsStore) ctx.services.provide('core.analytics.store', analyticsStore, internal);
      if (userProfileStore) {
        ctx.services.provide(USER_PROFILE_STORE_TOKEN, userProfileStore, internal);
      }
      if (moderationStore) {
        ctx.services.provide(MODERATION_STORE_TOKEN, moderationStore, internal);
      }
      if (adminStore) ctx.services.provide(ADMIN_STORE_TOKEN, adminStore, internal);
      if (userLookup) ctx.services.provide(USER_LOOKUP_TOKEN, userLookup, internal);
    },
  });

  kernel.registerCorePlugin(storeProviderPlugin);
  kernel.registerCorePlugin(coreForumPlugin);
  if (creditStore) {
    kernel.registerCorePlugin(coreCreditsPlugin, {
      enabled: options.creditsSettings?.enabled ?? true,
      rewardRules: options.creditsSettings?.rewardRules ?? [],
      ...(options.creditsSettings?.defaultHideCurrencyCode !== undefined
        ? { defaultHideCurrencyCode: options.creditsSettings.defaultHideCurrencyCode }
        : {}),
      ...(options.creditsSettings?.disabledHidePolicy !== undefined
        ? { disabledHidePolicy: options.creditsSettings.disabledHidePolicy }
        : {}),
    });
  }
  if (attachmentStore) {
    kernel.registerCorePlugin(coreAttachmentsPlugin, {
      signingSecret: sessionSecret,
    });
  }
  if (notificationStore) {
    kernel.registerCorePlugin(coreNotificationsPlugin);
  }
  if (dmStore) {
    kernel.registerCorePlugin(coreDmPlugin);
  }
  if (searchStore) {
    kernel.registerCorePlugin(coreSearchPlugin);
  }
  if (adminStore) {
    kernel.registerCorePlugin(coreAdminPlugin);
  }
  if (env.DB_DIALECT === 'mysql') {
    kernel.registerCorePlugin(phpCompatPlugin, {
      dbDialect: env.DB_DIALECT,
      legacyTablePrefix: env.LEGACY_TABLE_PREFIX,
    });
  }
  if (options.extraCorePlugins) {
    for (const plugin of options.extraCorePlugins) {
      kernel.registerCorePlugin(plugin);
    }
  }
  if (options.extraPlugins) {
    for (const plugin of options.extraPlugins) {
      kernel.registerPlugin(plugin);
    }
  }
  await kernel.start();

  const app = Fastify({
    logger: env.NODE_ENV !== 'test',
    bodyLimit: 16 * 1024 * 1024, // 16 MiB to accommodate base64-encoded uploads up to 10 MiB
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  if (authService) {
    registerAuthMiddlewareAndRoutes(app, authService, {
      isProduction: env.NODE_ENV === 'production',
    });
    await registerOAuthRoutes(app, kernel, {
      authService,
      sessionSecret,
      isProduction: env.NODE_ENV === 'production',
      ...(oauthAccountStore !== undefined ? { oauthAccountStore } : {}),
      ...(options.oauthExchangeTokenOverride !== undefined
        ? { exchangeTokenOverride: options.oauthExchangeTokenOverride }
        : {}),
    });
  }

  registerCsrfGuard(app, { sessionSecret });
  registerCoreApiRoutes(app, kernel, {
    themeRegistry,
    ...(themeStore !== undefined ? { themeStore } : {}),
    ...(userProfileStore !== undefined ? { userProfileStore } : {}),
    ...(moderationStore !== undefined ? { moderationStore } : {}),
    ...(analyticsStore !== undefined ? { analyticsStore } : {}),
  });
  registerSlotRoutes(app, kernel, {
    ...(forumStore !== undefined ? { forumStore } : {}),
    ...(adminStore !== undefined ? { adminStore } : {}),
  });
  registerPluginRoutes(app, kernel, {
    ...(adminStore !== undefined ? { adminStore } : {}),
  });
  if (options.staticAssets) {
    registerStaticAssetRoutes(app, options.staticAssets);
  }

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

  let vendorImportMap = options.vendorImportMap;
  if (!vendorImportMap && options.staticAssets?.vendorDir) {
    try {
      const raw = await readFile(
        path.resolve(options.staticAssets.vendorDir, 'vendor-manifest.json'),
        'utf8',
      );
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object') {
        vendorImportMap = parsed as Readonly<Record<string, string>>;
      }
    } catch {
      // Vendor manifest is optional in unit tests
    }
  }

  registerStranglerGateway(app, {
    renderMode,
    kernel,
    themeRegistry,
    ...(themeStore !== undefined ? { themeStore } : {}),
    ...(adminStore !== undefined ? { adminStore } : {}),
    ...(options.phpHostClient !== undefined ? { phpHostClient: options.phpHostClient } : {}),
    ...(vendorImportMap !== undefined ? { vendorImportMap } : {}),
    ...(options.onInvalidateCache !== undefined
      ? { onInvalidateCache: options.onInvalidateCache }
      : {}),
  });

  app.addHook('onClose', async () => {
    await kernel.shutdown();
    if (ownedDbHandle) {
      await ownedDbHandle.close();
    }
  });

  return { app, env, kernel };
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const { app, env } = await createServer({
    staticAssets: {
      themesRootDir: path.resolve(repoRoot, 'themes'),
      webDistDir: path.resolve(repoRoot, 'apps/web/dist'),
      vendorDir: path.resolve(repoRoot, 'apps/web/dist-vendor'),
    },
  });
  await app.listen({ port: env.PORT, host: env.HOST });
}
