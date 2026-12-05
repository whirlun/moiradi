import type {
  LocaleDescriptor,
  ScopedLocaleCatalogs,
  SlotNode,
  SlotViewerContext,
  Translator,
} from '@moiradi/shared';
import type { z } from 'zod';

export type { LocaleDescriptor, ScopedLocaleCatalogs, SlotNode, SlotViewerContext, Translator };

export type PluginRing = 1 | 2;

export interface PluginManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly ring?: PluginRing;
  /** Optional URL prefix under `/api/v1/plugins/<routePrefix>/*` (defaults to slug derived from `id`). */
  readonly routePrefix?: string;
  readonly requires?: Readonly<Record<string, string>>;
}

export type EventHandler<TPayload = unknown> = (payload: TPayload) => void | Promise<void>;

export type HookTransform<TValue = unknown, TContext = unknown> = (
  value: TValue,
  context: TContext,
) => TValue | Promise<TValue>;

export interface SlotRegistration {
  readonly priority?: number;
  /** Declarative native TS UI descriptor resolver (preferred; zero raw HTML). */
  readonly resolveNative?: (
    context: SlotViewerContext,
  ) => SlotNode | readonly SlotNode[] | null | Promise<SlotNode | readonly SlotNode[] | null>;
  readonly nativeComponent?: () => Promise<{ default: unknown }>;
  /** Legacy HTML fragment resolver (used for Classic PHP template injection & sanitized fallback). */
  readonly legacyHtml?: (context: SlotViewerContext) => string | Promise<string>;
}

export interface PluginLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export interface ServiceRegistryView {
  provide<TService>(token: string, service: TService): void;
  get<TService>(token: string): TService;
  has(token: string): boolean;
}

export interface EventRegistryView {
  on<TPayload = unknown>(event: string, handler: EventHandler<TPayload>): void;
  emit<TPayload = unknown>(event: string, payload: TPayload): Promise<void>;
}

export interface HookRegistryView {
  register<TValue = unknown, TContext = unknown>(
    hookName: string,
    handler: HookTransform<TValue, TContext>,
    priority?: number,
  ): void;
  apply<TValue = unknown, TContext = unknown>(
    hookName: string,
    initialValue: TValue,
    context: TContext,
  ): Promise<TValue>;
}

export interface SlotRegistryView {
  register(slotName: string, registration: SlotRegistration): void;
}

export interface PluginPageRegistration {
  readonly slug: string;
  readonly resolve: (context: SlotViewerContext) =>
    | {
        readonly title: string;
        readonly description?: string;
        readonly nodes: readonly SlotNode[];
      }
    | Promise<{
        readonly title: string;
        readonly description?: string;
        readonly nodes: readonly SlotNode[];
      }>;
}

export interface PluginNavRegistration {
  readonly id: string;
  readonly href: string;
  readonly priority?: number;
  readonly resolveLabel: (context: SlotViewerContext) => string | null | Promise<string | null>;
}

export interface PluginNavRegistryView {
  register(item: PluginNavRegistration): void;
}

export interface PluginPageRegistryView {
  register(page: PluginPageRegistration): void;
}

export interface PluginI18nView {
  createTranslator(locale?: string | null, customCatalogs?: ScopedLocaleCatalogs): Translator;
  registerLocale(descriptor: LocaleDescriptor, messages?: Readonly<Record<string, string>>): void;
  registerLocaleMessages(locale: string, entries: Readonly<Record<string, string>>): void;
}

export type PluginHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface PluginRouteRequest {
  readonly method: PluginHttpMethod;
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, unknown>>;
  readonly body: unknown;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly auth: {
    readonly userId: number | null;
    readonly username: string | null;
    readonly roleSlugs: readonly string[];
  };
  readonly locale: string;
}

export interface PluginRouteCookie {
  readonly name: string;
  readonly value: string;
  readonly path?: string;
  readonly httpOnly?: boolean;
  readonly secure?: boolean;
  readonly sameSite?: 'Lax' | 'Strict' | 'None';
  readonly maxAgeSeconds?: number;
}

export interface PluginRouteResponse {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly cookies?: readonly PluginRouteCookie[];
  readonly redirect?: string;
  readonly body?: unknown;
}

export type PluginRouteHandler = (
  req: PluginRouteRequest,
) => PluginRouteResponse | Promise<PluginRouteResponse>;

export interface PluginRouteRegistryView {
  get(path: string, handler: PluginRouteHandler): void;
  post(path: string, handler: PluginRouteHandler): void;
  put(path: string, handler: PluginRouteHandler): void;
  patch(path: string, handler: PluginRouteHandler): void;
  delete(path: string, handler: PluginRouteHandler): void;
}

export interface PluginStorageEntry<T = unknown> {
  readonly key: string;
  readonly value: T;
  readonly updatedAt: Date;
}

export interface PluginStorageSetOptions {
  readonly expiresAt?: Date | null;
}

export interface PluginStorageListOptions {
  readonly prefix?: string;
  readonly limit?: number;
  readonly offset?: number;
}

/**
 * Plugin-scoped persistent key-value storage backed by `mr_plugin_kv` (MySQL / PostgreSQL).
 * Every key is automatically isolated to the calling plugin's `pluginId`.
 */
export interface PluginStorageView {
  get<T = unknown>(key: string): Promise<T | null>;
  set<T = unknown>(key: string, value: T, options?: PluginStorageSetOptions): Promise<void>;
  /**
   * Atomically inserts `key` only if it does not already exist (or is expired).
   * Returns `true` if inserted, `false` if an active entry already existed.
   */
  setIfAbsent<T = unknown>(
    key: string,
    value: T,
    options?: PluginStorageSetOptions,
  ): Promise<boolean>;
  delete(key: string): Promise<boolean>;
  list<T = unknown>(options?: PluginStorageListOptions): Promise<readonly PluginStorageEntry<T>[]>;
}

export interface OAuthExternalProfile {
  readonly providerAccountId: string;
  readonly email: string | null;
  /** MUST only be `true` when the OAuth provider explicitly verified ownership of `email`. */
  readonly emailVerified: boolean;
  readonly username: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
}

export interface OAuthProviderConfigSnapshot {
  readonly enabled: boolean;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly publicBaseUrl: string;
  readonly allowAutoRegister: boolean;
}

export interface OAuthProviderRegistration {
  readonly id: string;
  readonly displayName: string;
  readonly authorizeHost: string;
  readonly authorizePath: string;
  readonly tokenHost: string;
  readonly tokenPath: string;
  readonly scopes: readonly string[];
  readonly pkce?: 'S256' | false;
  readonly getConfig: () => Promise<OAuthProviderConfigSnapshot>;
  readonly fetchProfile: (accessToken: string) => Promise<OAuthExternalProfile>;
}

export interface PluginAuthRegistryView {
  registerOAuthProvider(provider: OAuthProviderRegistration): void;
}

export interface PluginContext<TSettings = Record<string, unknown>> {
  readonly pluginId: string;
  readonly logger: PluginLogger;
  readonly services: ServiceRegistryView;
  readonly events: EventRegistryView;
  readonly hooks: HookRegistryView;
  readonly slots: SlotRegistryView;
  readonly pages: PluginPageRegistryView;
  readonly nav: PluginNavRegistryView;
  readonly routes: PluginRouteRegistryView;
  readonly auth: PluginAuthRegistryView;
  readonly storage: PluginStorageView;
  readonly i18n: PluginI18nView;
  readonly getSettings: () => Promise<TSettings>;
}

export interface PluginDefinition<TSettingsSchema extends z.ZodTypeAny = z.ZodTypeAny> {
  readonly manifest: PluginManifest;
  readonly settingsSchema?: TSettingsSchema;
  register?(ctx: PluginContext<z.infer<TSettingsSchema>>): void | Promise<void>;
  boot?(ctx: PluginContext<z.infer<TSettingsSchema>>): void | Promise<void>;
  ready?(ctx: PluginContext<z.infer<TSettingsSchema>>): void | Promise<void>;
  shutdown?(ctx: PluginContext<z.infer<TSettingsSchema>>): void | Promise<void>;
}

export function definePlugin<TSettingsSchema extends z.ZodTypeAny = z.ZodTypeAny>(
  definition: PluginDefinition<TSettingsSchema>,
): PluginDefinition<TSettingsSchema> {
  return definition;
}

export { z } from 'zod';
