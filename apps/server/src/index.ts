import { createHash, randomUUID } from 'node:crypto';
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
  ensureMysqlSchema,
} from '@moiradi/db';
import {
  AuthService,
  type AuthStore,
  MoiradiKernel,
  ThemeRegistry,
  resolveRenderEngine,
} from '@moiradi/kernel';
import {
  ADMIN_KERNEL_CONTROL_TOKEN,
  ADMIN_PAGEVIEW_TRACKER_TOKEN,
  ADMIN_STORE_TOKEN,
  ADMIN_THEME_REGISTRY_TOKEN,
  type AdminKernelControlPort,
  coreAdminPlugin,
} from '@moiradi/plugin-admin';
import {
  ATTACHMENT_STORAGE_TOKEN,
  ATTACHMENT_STORE_TOKEN,
  S3StorageDriver,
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
import {
  PhpHostClient,
  phpCompatPlugin,
  registerLegacyPhpSlotBridge,
} from '@moiradi/plugin-php-compat';
import { type PluginDefinition, definePlugin } from '@moiradi/plugin-sdk';
import { SEARCH_STORE_TOKEN, coreSearchPlugin } from '@moiradi/plugin-search';
import { EnvConfigSchema, MoiradiError, type RenderMode } from '@moiradi/shared';
import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Redis } from 'ioredis';
import { registerAuthMiddlewareAndRoutes } from './auth-routes.js';
import {
  type CacheStore,
  LruCacheStore,
  RedisCacheStore,
  createRedisClient,
} from './cache-store.js';
import { registerCsrfGuard } from './csrf-guard.js';
import { loadExternalRing2Plugins } from './external-plugins.js';
import { registerStranglerGateway } from './gateway-routes.js';
import {
  type HealthController,
  installGracefulShutdown,
  registerHealthRoutes,
} from './health-routes.js';
import { registerOAuthRoutes } from './oauth-routes.js';
import { registerPageviewTracker } from './pageview-tracker.js';
import { registerPluginRoutes } from './plugin-routes.js';
import { type RateLimitRule, registerRateLimitGuard } from './rate-limiter.js';
import { registerResponseCache } from './response-cache.js';
import { registerSecurityHeaders } from './security-headers.js';
import { registerSlotRoutes } from './slot-routes.js';
import {
  type StaticAssetsOptions,
  registerPluginAssetRoutes,
  registerStaticAssetRoutes,
} from './static-assets.js';
import { registerThemeRoutes } from './theme-routes.js';
import { registerUserRoutes } from './user-routes.js';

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
  readonly redisClient?: Redis;
  readonly cacheStore?: CacheStore;
  readonly rateLimitRules?: readonly RateLimitRule[];
  readonly rateLimitWindowMs?: number;
  readonly enableRateLimit?: boolean;
  readonly enableResponseCache?: boolean;
  readonly onInvalidateCache?: (cacheKey: string) => void | Promise<void>;
  readonly trustProxy?: boolean | string;
  readonly isProduction?: boolean;
  readonly checkDb?: () => Promise<void>;
  readonly checkRedis?: () => Promise<void>;
  /** Optional directory containing externally installed Ring-2 plugins (defaults to `PLUGINS_DIR` or `<DATA_DIR>/plugins` outside tests). */
  readonly externalPluginsDir?: string | null;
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
    const { AUTO_MIGRATE } = process.env;
    if (ownedDbHandle.dialect === 'mysql' && AUTO_MIGRATE !== 'false') {
      await ensureMysqlSchema(ownedDbHandle.pool, {
        legacyTablePrefix: env.LEGACY_TABLE_PREFIX,
      });
    }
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
    let defaultNativeHash = '01000000';
    const candidateThemeDirs = [
      ...(options.staticAssets?.externalThemesDir ? [options.staticAssets.externalThemesDir] : []),
      ...(options.staticAssets?.themesRootDir ? [options.staticAssets.themesRootDir] : []),
    ];
    for (const dir of candidateThemeDirs) {
      try {
        const [jsBuf, cssBuf] = await Promise.all([
          readFile(path.join(dir, 'default-native', 'dist', 'index.js')),
          readFile(path.join(dir, 'default-native', 'dist', 'theme.css')).catch(() =>
            Buffer.alloc(0),
          ),
        ]);
        defaultNativeHash = createHash('sha256')
          .update(jsBuf)
          .update(cssBuf)
          .digest('hex')
          .slice(0, 12);
        break;
      } catch {
        // Try next theme directory or fall back to static hash in unit tests
      }
    }
    themeRegistry.register({
      id: 'default-native',
      engine: 'native-ts',
      status: 'active',
      name: 'Moiradi Default',
      version: '0.1.0',
      contentHash: defaultNativeHash,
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
        emitEvent: (event, payload) => kernel.emitEvent(event, payload),
      })
    : undefined;

  const SAFE_REQUEST_ID_RE = /^[a-zA-Z0-9._-]{1,64}$/;
  const isProduction = options.isProduction ?? env.NODE_ENV === 'production';

  const app = Fastify({
    trustProxy: options.trustProxy ?? env.TRUST_PROXY,
    genReqId: (req) => {
      const header = req.headers['x-request-id'];
      if (typeof header === 'string') {
        const trimmed = header.trim();
        if (SAFE_REQUEST_ID_RE.test(trimmed)) {
          return trimmed;
        }
      }
      return randomUUID();
    },
    logger:
      env.NODE_ENV !== 'test'
        ? {
            redact: [
              'req.headers.cookie',
              'req.headers.authorization',
              'req.headers["x-csrf-token"]',
            ],
          }
        : false,
    bodyLimit: 16 * 1024 * 1024, // 16 MiB to accommodate base64-encoded uploads up to 10 MiB
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler((err, request, reply) => {
    if (err instanceof MoiradiError) {
      return reply.code(err.statusCode).send({
        error: err.code,
        message: err.message,
      });
    }
    const statusCode =
      typeof (err as { readonly statusCode?: unknown }).statusCode === 'number'
        ? (err as { readonly statusCode: number }).statusCode
        : 500;
    if (statusCode >= 400 && statusCode < 500) {
      const errField = (err as { readonly error?: unknown }).error;
      const codeField = (err as { readonly code?: unknown }).code;
      const code =
        typeof errField === 'string' && errField.length > 0
          ? errField
          : typeof codeField === 'string' && codeField.length > 0
            ? codeField
            : 'BAD_REQUEST';
      return reply.code(statusCode).send({
        error: code,
        message: err instanceof Error ? err.message : 'Invalid request.',
      });
    }
    request.log.error({ err }, 'Unhandled server error');
    return reply.code(500).send({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'An internal server error occurred.',
    });
  });

  const pageviewTracker = registerPageviewTracker(app, analyticsStore);

  const kernelControl: AdminKernelControlPort = {
    getStatus: () => kernel.getStatus(),
    getDiagnostics: () => kernel.getDiagnostics(),
    enablePlugin: (id) => kernel.enablePlugin(id),
    disablePlugin: (id) => kernel.disablePlugin(id),
    updatePluginSettings: (id, settings) => kernel.updatePluginSettings(id, settings),
    hasService: (token) => {
      try {
        kernel.getService(token);
        return true;
      } catch {
        return false;
      }
    },
  };

  const resolvedAttachmentStorage: StorageDriver | undefined =
    options.attachmentStorage ??
    (env.STORAGE_DRIVER === 's3'
      ? (() => {
          if (!env.S3_BUCKET) {
            throw new Error('STORAGE_DRIVER=s3 requires S3_BUCKET to be set.');
          }
          return new S3StorageDriver({
            bucket: env.S3_BUCKET,
            region: env.S3_REGION,
            forcePathStyle: env.S3_FORCE_PATH_STYLE,
            ...(env.S3_ENDPOINT !== undefined ? { endpoint: env.S3_ENDPOINT } : {}),
            ...(env.S3_ACCESS_KEY_ID !== undefined ? { accessKeyId: env.S3_ACCESS_KEY_ID } : {}),
            ...(env.S3_SECRET_ACCESS_KEY !== undefined
              ? { secretAccessKey: env.S3_SECRET_ACCESS_KEY }
              : {}),
            ...(env.S3_KEY_PREFIX !== undefined ? { keyPrefix: env.S3_KEY_PREFIX } : {}),
          });
        })()
      : undefined);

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
      if (resolvedAttachmentStorage) {
        ctx.services.provide(ATTACHMENT_STORAGE_TOKEN, resolvedAttachmentStorage, internal);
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
      ctx.services.provide(ADMIN_KERNEL_CONTROL_TOKEN, kernelControl, internal);
      ctx.services.provide(ADMIN_THEME_REGISTRY_TOKEN, themeRegistry, internal);
      ctx.services.provide(ADMIN_PAGEVIEW_TRACKER_TOKEN, pageviewTracker, internal);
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
      storageRootDir: path.join(env.DATA_DIR, 'attachments'),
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
  kernel.registerCorePlugin(coreAdminPlugin);
  const resolvedPhpHostClient: PhpHostClient | undefined =
    options.phpHostClient ??
    (env.PHP_BRIDGE_SECRET
      ? env.PHP_HOST_SOCKET
        ? new PhpHostClient({
            socketPath: env.PHP_HOST_SOCKET,
            secret: env.PHP_BRIDGE_SECRET,
            timeoutMs: env.PHP_HOST_TIMEOUT_MS,
          })
        : env.PHP_HOST_URL
          ? new PhpHostClient({
              baseUrl: env.PHP_HOST_URL,
              secret: env.PHP_BRIDGE_SECRET,
              timeoutMs: env.PHP_HOST_TIMEOUT_MS,
            })
          : undefined
      : undefined);

  if (env.DB_DIALECT === 'mysql') {
    kernel.registerCorePlugin(phpCompatPlugin, {
      dbDialect: env.DB_DIALECT,
      legacyTablePrefix: env.LEGACY_TABLE_PREFIX,
    });
    if (resolvedPhpHostClient) {
      const legacySlotBridgePlugin = definePlugin({
        manifest: {
          id: '@moiradi/php-slot-bridge',
          name: 'Legacy PHP Slot Bridge',
          version: '0.1.0',
        },
        register(ctx) {
          registerLegacyPhpSlotBridge(ctx, {
            phpHostClient: resolvedPhpHostClient,
            enabledSlots: [
              'header.actions',
              'forum.top',
              'thread.above_posts',
              'thread.below_post',
              'footer',
            ],
          });
        },
      });
      kernel.registerCorePlugin(legacySlotBridgePlugin);
    }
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

  const externalPluginsDir =
    options.externalPluginsDir !== undefined
      ? options.externalPluginsDir
      : env.NODE_ENV !== 'test'
        ? (env.PLUGINS_DIR ?? path.join(env.DATA_DIR, 'plugins'))
        : null;
  if (externalPluginsDir) {
    const extResult = await loadExternalRing2Plugins(externalPluginsDir);
    for (const plugin of extResult.loaded) {
      kernel.registerPlugin(plugin);
    }
    for (const failure of extResult.failed) {
      app.log.warn(
        { dir: failure.dir, reason: failure.reason },
        'Skipped invalid external Ring-2 plugin',
      );
    }
  }
  await kernel.start();

  const { REDIS_URL: rawRedisUrl } = process.env;
  let ownedRedisClient: Redis | null = null;
  if (!options.redisClient && env.NODE_ENV !== 'test' && rawRedisUrl?.trim()) {
    ownedRedisClient = createRedisClient(env.REDIS_URL);
  }
  const redisClient = options.redisClient ?? ownedRedisClient ?? undefined;

  const cacheStore =
    options.cacheStore ??
    (redisClient
      ? new RedisCacheStore(redisClient, 'moiradi:cache:', { ownsClient: false })
      : new LruCacheStore());

  await registerSecurityHeaders(app, { isProduction });

  await registerRateLimitGuard(app, {
    ...(redisClient !== undefined ? { redis: redisClient } : {}),
    ...(options.rateLimitRules !== undefined ? { rules: options.rateLimitRules } : {}),
    ...(options.rateLimitWindowMs !== undefined ? { timeWindowMs: options.rateLimitWindowMs } : {}),
    ...(options.enableRateLimit !== undefined ? { enabled: options.enableRateLimit } : {}),
  });

  if (authService) {
    registerAuthMiddlewareAndRoutes(app, authService, {
      isProduction,
    });
    await registerOAuthRoutes(app, kernel, {
      authService,
      sessionSecret,
      isProduction,
      ...(oauthAccountStore !== undefined ? { oauthAccountStore } : {}),
      ...(options.oauthExchangeTokenOverride !== undefined
        ? { exchangeTokenOverride: options.oauthExchangeTokenOverride }
        : {}),
    });
  }

  registerCsrfGuard(app, { sessionSecret });
  registerResponseCache(app, {
    cache: cacheStore,
    kernel,
    ...(options.enableResponseCache !== undefined ? { enabled: options.enableResponseCache } : {}),
  });
  registerThemeRoutes(app, {
    themeRegistry,
    ...(themeStore !== undefined ? { themeStore } : {}),
  });
  registerUserRoutes(app, kernel, userProfileStore);
  registerSlotRoutes(app, kernel, {
    ...(forumStore !== undefined ? { forumStore } : {}),
    ...(adminStore !== undefined ? { adminStore } : {}),
  });
  registerPluginRoutes(app, kernel, {
    ...(adminStore !== undefined ? { adminStore } : {}),
  });

  // Structured 503 FEATURE_UNAVAILABLE fallbacks for unbooted optional subsystems
  const registerUnavailableFallback = (
    prefix: string,
    feature: string,
    pluginId: string,
    label: string,
  ): void => {
    const handler = async (
      _request: unknown,
      reply: { code: (c: number) => { send: (b: unknown) => unknown } },
    ) =>
      reply.code(503).send({
        error: 'FEATURE_UNAVAILABLE',
        feature,
        pluginId,
        message: `${label} is currently unavailable or not enabled on this server.`,
      });
    app.all(prefix, handler);
    app.all(`${prefix}/*`, handler);
  };
  if (!searchStore) {
    registerUnavailableFallback('/api/v1/search', 'search', '@moiradi/plugin-search', 'Search');
  }
  if (!creditStore) {
    registerUnavailableFallback(
      '/api/v1/credits',
      'credits',
      '@moiradi/plugin-credits',
      'Points & Rewards',
    );
  }
  if (!attachmentStore) {
    registerUnavailableFallback(
      '/api/v1/attachments',
      'attachments',
      '@moiradi/plugin-attachments',
      'Attachments',
    );
  }
  if (!notificationStore) {
    registerUnavailableFallback(
      '/api/v1/notifications',
      'notifications',
      '@moiradi/plugin-notifications',
      'Notifications',
    );
  }
  if (!dmStore) {
    registerUnavailableFallback('/api/v1/dm', 'dm', '@moiradi/plugin-dm', 'Direct Messages');
  }
  if (!moderationStore) {
    registerUnavailableFallback(
      '/api/v1/mod',
      'moderation',
      '@moiradi/plugin-forum',
      'Moderation & Tags',
    );
  }
  registerPluginAssetRoutes(app, kernel);
  if (options.staticAssets) {
    registerStaticAssetRoutes(app, options.staticAssets);
  }

  const phpHostUrlForHealth = env.PHP_HOST_URL;
  const health: HealthController = registerHealthRoutes(app, {
    renderMode,
    kernel,
    dbHandle,
    redisClient: redisClient ?? null,
    ...(options.checkDb !== undefined ? { checkDb: options.checkDb } : {}),
    ...(options.checkRedis !== undefined ? { checkRedis: options.checkRedis } : {}),
    ...(phpHostUrlForHealth && !options.phpHostClient
      ? {
          checkPhpHost: async () => {
            const res = await fetch(`${phpHostUrlForHealth.replace(/\/+$/, '')}/healthz`);
            if (!res.ok) {
              throw new Error(`PHP host /healthz returned HTTP ${res.status}`);
            }
          },
        }
      : {}),
  });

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
    isProduction,
    ...(themeStore !== undefined ? { themeStore } : {}),
    ...(adminStore !== undefined ? { adminStore } : {}),
    ...(authService !== undefined ? { authService } : {}),
    ...(userProfileStore !== undefined ? { userProfileStore } : {}),
    ...(moderationStore !== undefined ? { moderationStore } : {}),
    ...(resolvedPhpHostClient !== undefined ? { phpHostClient: resolvedPhpHostClient } : {}),
    ...(phpHostUrlForHealth !== undefined ? { phpHostBaseUrl: phpHostUrlForHealth } : {}),
    ...(vendorImportMap !== undefined ? { vendorImportMap } : {}),
    ...(options.onInvalidateCache !== undefined
      ? { onInvalidateCache: options.onInvalidateCache }
      : {}),
  });

  app.addHook('onClose', async () => {
    await kernel.shutdown();
    await cacheStore.close();
    if (ownedRedisClient) {
      await ownedRedisClient.quit();
    }
    if (ownedDbHandle) {
      await ownedDbHandle.close();
    }
  });

  return { app, env, kernel, health };
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const { DATA_DIR: rawDataDir, THEMES_DIR: rawThemesDir } = process.env;
  const dataDir = rawDataDir?.trim() || './data';
  const externalThemesDir = rawThemesDir?.trim() || path.join(dataDir, 'themes');
  const { app, env, health } = await createServer({
    staticAssets: {
      themesRootDir: path.resolve(repoRoot, 'themes'),
      externalThemesDir: path.resolve(externalThemesDir),
      webDistDir: path.resolve(repoRoot, 'apps/web/dist'),
      vendorDir: path.resolve(repoRoot, 'apps/web/dist-vendor'),
    },
  });
  installGracefulShutdown(app, health);
  await app.listen({ port: env.PORT, host: env.HOST });
}
