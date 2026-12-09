import { randomUUID } from 'node:crypto';
import type {
  AuthenticatedPluginRouteHandler,
  EventHandler,
  HookTransform,
  OAuthProviderRegistration,
  PluginContext,
  PluginDefinition,
  PluginHttpMethod,
  PluginLogger,
  PluginNavRegistration,
  PluginPageRegistration,
  PluginRouteAuthLevel,
  PluginRouteHandler,
  PluginRouteMethodRegistrar,
  PluginRouteOptions,
  PluginRouteRequest,
  PluginRouteResponse,
  PluginStorageEntry,
  PluginStorageListOptions,
  PluginStorageSetOptions,
  ServiceVisibility,
  SlotRegistration,
} from '@moiradi/plugin-sdk';
import {
  MoiradiError,
  type PluginLifecycleState,
  type PluginPageApiResponse,
  type PluginSettingFieldDescriptor,
  type PluginUiPageDescriptor,
  type PluginUiSlotDescriptor,
  type ResolvedNavItem,
  type ResolvedSlotItem,
  type SlotViewerContext,
  createTranslator,
  registerLocale,
  registerLocaleMessages,
  renderSlotNodeToSafeHtml,
  sanitizeSlotHtml,
  sanitizeSlotNode,
  sanitizeUrl,
  unregisterLocaleOwner,
} from '@moiradi/shared';

interface RegisteredPluginRecord {
  readonly definition: PluginDefinition;
  /** Host-granted privilege ring (never trusted from `definition.manifest.ring`). */
  readonly effectiveRing: 1 | 2;
  state: PluginLifecycleState;
  settings: Record<string, unknown>;
  bootDurationMs: number | null;
  readonly providedServices: string[];
  readonly warnings: string[];
  readonly errors: string[];
}

export interface KernelPluginDiagnostic {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly ring: number;
  readonly state: PluginLifecycleState;
  readonly bootDurationMs: number | null;
  readonly providedServices: readonly string[];
  readonly warnings: readonly string[];
  readonly errors: readonly string[];
}

export interface KernelDiagnostics {
  readonly startedAt: string | null;
  readonly uptimeSeconds: number;
  readonly plugins: readonly KernelPluginDiagnostic[];
  readonly services: readonly { readonly token: string; readonly ownerPluginId: string }[];
  readonly hooks: readonly {
    readonly hookName: string;
    readonly owners: readonly { readonly pluginId: string; readonly priority: number }[];
  }[];
  readonly events: readonly {
    readonly eventName: string;
    readonly listenerPluginIds: readonly string[];
  }[];
  readonly slots: readonly {
    readonly slotName: string;
    readonly owners: readonly { readonly pluginId: string }[];
  }[];
}

interface RegisteredHook {
  readonly pluginId: string;
  readonly priority: number;
  readonly handler: HookTransform<unknown, unknown>;
}

interface RegisteredEventHandler {
  readonly pluginId: string;
  readonly handler: EventHandler<unknown>;
}

interface RegisteredSlot {
  readonly pluginId: string;
  readonly registration: SlotRegistration;
}

interface RegisteredPluginRoute {
  readonly pluginId: string;
  readonly method: PluginHttpMethod;
  readonly pattern: string;
  readonly segments: readonly string[];
  readonly specificity: number;
  readonly auth: PluginRouteAuthLevel;
  readonly handler: PluginRouteHandler;
}

function enforceRouteAuth(
  level: PluginRouteAuthLevel,
  auth: PluginRouteRequest['auth'],
): PluginRouteResponse | null {
  if (level === 'public') return null;
  if (auth.userId === null) {
    return {
      status: 401,
      body: { error: 'UNAUTHENTICATED', message: 'Authentication required.' },
    };
  }
  if (level === 'moderator') {
    const isMod =
      auth.roleSlugs.includes('admin') ||
      auth.roleSlugs.includes('super_moderator') ||
      auth.roleSlugs.includes('moderator');
    if (!isMod) {
      return {
        status: 403,
        body: { error: 'FORBIDDEN', message: 'Moderator privileges required.' },
      };
    }
  } else if (level === 'admin') {
    if (!auth.roleSlugs.includes('admin')) {
      return {
        status: 403,
        body: { error: 'FORBIDDEN', message: 'Administrator privileges are required.' },
      };
    }
  }
  return null;
}

function computeRouteSpecificity(segments: readonly string[]): number {
  let score = 0;
  for (const seg of segments) {
    score += seg.startsWith(':') ? 1 : 1000;
  }
  return score;
}

interface RegisteredPluginPage {
  readonly pluginId: string;
  readonly registration: PluginPageRegistration;
}

interface RegisteredOAuthProvider {
  readonly pluginId: string;
  readonly registration: OAuthProviderRegistration;
}

interface RegisteredNavItem {
  readonly pluginId: string;
  readonly registration: PluginNavRegistration;
}

function formatSettingLabel(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_.-]+/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
}

/**
 * Introspects a Zod object `settingsSchema` into declarative field descriptors
 * so AdminCP can auto-generate live configuration forms for every Ring-2 plugin.
 */
function introspectSettingsSchema(schema: unknown): readonly PluginSettingFieldDescriptor[] {
  if (!schema || typeof schema !== 'object') return [];
  const def = (
    schema as {
      _def?: {
        typeName?: string;
        shape?: (() => Record<string, unknown>) | Record<string, unknown>;
      };
    }
  )._def;
  if (!def || def.typeName !== 'ZodObject' || !def.shape) return [];
  const shape = typeof def.shape === 'function' ? def.shape() : def.shape;
  const fields: PluginSettingFieldDescriptor[] = [];

  for (const [key, rawField] of Object.entries(shape)) {
    let cur = rawField as {
      _def?: {
        typeName?: string;
        innerType?: unknown;
        defaultValue?: () => unknown;
        checks?: ReadonlyArray<{ kind?: string; value?: number }>;
        values?: readonly string[];
      };
    };
    let required = true;
    let defaultValue: unknown;

    // Unwrap ZodDefault / ZodOptional
    for (let i = 0; i < 4; i++) {
      const t = cur?._def?.typeName;
      if (t === 'ZodDefault') {
        required = false;
        if (typeof cur._def?.defaultValue === 'function') {
          defaultValue = cur._def.defaultValue();
        }
        cur = cur._def?.innerType as typeof cur;
      } else if (t === 'ZodOptional') {
        required = false;
        cur = cur._def?.innerType as typeof cur;
      } else {
        break;
      }
    }

    const typeName = cur?._def?.typeName;
    if (typeName === 'ZodBoolean') {
      fields.push({
        key,
        kind: 'boolean',
        label: formatSettingLabel(key),
        required,
        ...(defaultValue !== undefined ? { defaultValue } : {}),
      });
    } else if (typeName === 'ZodNumber') {
      const checks = cur._def?.checks ?? [];
      const min = checks.find((c) => c.kind === 'min')?.value;
      const max = checks.find((c) => c.kind === 'max')?.value;
      fields.push({
        key,
        kind: 'number',
        label: formatSettingLabel(key),
        required,
        ...(defaultValue !== undefined ? { defaultValue } : {}),
        ...(min !== undefined ? { min } : {}),
        ...(max !== undefined ? { max } : {}),
      });
    } else if (typeName === 'ZodEnum' && Array.isArray(cur._def?.values)) {
      fields.push({
        key,
        kind: 'enum',
        label: formatSettingLabel(key),
        required,
        ...(defaultValue !== undefined ? { defaultValue } : {}),
        options: [...cur._def.values],
      });
    } else if (typeName === 'ZodString') {
      const isSecret = /(?:secret|password|token|privateKey)$/i.test(key);
      fields.push({
        key,
        kind: 'string',
        label: formatSettingLabel(key),
        required,
        ...(isSecret ? { secret: true } : {}),
        ...(defaultValue !== undefined && !isSecret ? { defaultValue } : {}),
      });
    }
  }

  return fields;
}

function derivePluginRoutePrefix(pluginId: string, explicit?: string): string {
  const raw = explicit?.trim() || pluginId.replace(/^@[^/]+\//, '').replace(/^plugin-/, '');
  return raw.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
}

function normalizeRouteSubPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed === '/') return '/';
  const withLead = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLead.length > 1 && withLead.endsWith('/') ? withLead.slice(0, -1) : withLead;
}

function matchRoutePattern(
  patternSegments: readonly string[],
  requestPath: string,
): Record<string, string> | null {
  const reqSegments = normalizeRouteSubPath(requestPath).split('/').filter(Boolean);
  if (patternSegments.length !== reqSegments.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < patternSegments.length; i++) {
    const p = patternSegments[i] ?? '';
    const r = reqSegments[i] ?? '';
    if (p.startsWith(':')) {
      params[p.slice(1)] = decodeURIComponent(r);
    } else if (p !== r) {
      return null;
    }
  }
  return params;
}

export interface KernelCheckpoint {
  readonly id: string;
  readonly reason: string;
  readonly createdAt: string;
  readonly pluginStates: Readonly<Record<string, PluginLifecycleState>>;
  readonly pluginSettings: Readonly<Record<string, Record<string, unknown>>>;
}

export interface PluginStorageBackend {
  get<T = unknown>(pluginId: string, key: string): Promise<T | null>;
  set<T = unknown>(
    pluginId: string,
    key: string,
    value: T,
    options?: PluginStorageSetOptions,
  ): Promise<void>;
  setIfAbsent<T = unknown>(
    pluginId: string,
    key: string,
    value: T,
    options?: PluginStorageSetOptions,
  ): Promise<boolean>;
  delete(pluginId: string, key: string): Promise<boolean>;
  list<T = unknown>(
    pluginId: string,
    options?: PluginStorageListOptions,
  ): Promise<readonly PluginStorageEntry<T>[]>;
}

/**
 * Fallback in-memory backend for unit tests or DB-less runs.
 * Production servers inject `createPluginKvStore(dbHandle)` backed by `mr_plugin_kv`.
 */
export class InMemoryPluginStorageBackend implements PluginStorageBackend {
  private readonly store = new Map<
    string,
    { value: unknown; expiresAt: Date | null; updatedAt: Date }
  >();

  private compositeKey(pluginId: string, key: string): string {
    return `${pluginId}\0${key}`;
  }

  private isExpired(expiresAt: Date | null, now: Date): boolean {
    return expiresAt !== null && expiresAt.getTime() <= now.getTime();
  }

  async get<T = unknown>(pluginId: string, key: string): Promise<T | null> {
    const ck = this.compositeKey(pluginId, key);
    const entry = this.store.get(ck);
    if (!entry) return null;
    if (this.isExpired(entry.expiresAt, new Date())) {
      this.store.delete(ck);
      return null;
    }
    return structuredClone(entry.value) as T;
  }

  async set<T = unknown>(
    pluginId: string,
    key: string,
    value: T,
    options?: PluginStorageSetOptions,
  ): Promise<void> {
    this.store.set(this.compositeKey(pluginId, key), {
      value: structuredClone(value),
      expiresAt: options?.expiresAt ?? null,
      updatedAt: new Date(),
    });
  }

  async setIfAbsent<T = unknown>(
    pluginId: string,
    key: string,
    value: T,
    options?: PluginStorageSetOptions,
  ): Promise<boolean> {
    const ck = this.compositeKey(pluginId, key);
    const existing = this.store.get(ck);
    const now = new Date();
    if (existing && !this.isExpired(existing.expiresAt, now)) {
      return false;
    }
    this.store.set(ck, {
      value: structuredClone(value),
      expiresAt: options?.expiresAt ?? null,
      updatedAt: now,
    });
    return true;
  }

  async delete(pluginId: string, key: string): Promise<boolean> {
    return this.store.delete(this.compositeKey(pluginId, key));
  }

  async list<T = unknown>(
    pluginId: string,
    options?: PluginStorageListOptions,
  ): Promise<readonly PluginStorageEntry<T>[]> {
    const now = new Date();
    const nsPrefix = `${pluginId}\0`;
    const keyPrefix = options?.prefix ?? '';
    const items: PluginStorageEntry<T>[] = [];
    for (const [ck, entry] of this.store.entries()) {
      if (!ck.startsWith(nsPrefix)) continue;
      if (this.isExpired(entry.expiresAt, now)) {
        this.store.delete(ck);
        continue;
      }
      const key = ck.slice(nsPrefix.length);
      if (keyPrefix && !key.startsWith(keyPrefix)) continue;
      items.push({
        key,
        value: structuredClone(entry.value) as T,
        updatedAt: entry.updatedAt,
      });
    }
    items.sort((a, b) => a.key.localeCompare(b.key));
    const offset = Math.max(0, options?.offset ?? 0);
    const limit = Math.min(1000, Math.max(1, options?.limit ?? 100));
    return items.slice(offset, offset + limit);
  }
}

export interface PersistedPluginStateSnapshot {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly ring: number;
  readonly state: PluginLifecycleState;
  readonly settingsJson: Record<string, unknown>;
}

export interface PluginStateBackend {
  listAll(): Promise<readonly PersistedPluginStateSnapshot[]>;
  upsert(input: PersistedPluginStateSnapshot & { readonly now: Date }): Promise<void>;
}

export interface KernelOptions {
  readonly logger?: PluginLogger;
  readonly pluginStorage?: PluginStorageBackend;
  readonly pluginStateStore?: PluginStateBackend;
}

const defaultLogger: PluginLogger = {
  info(message, meta) {
    console.info(`[moiradi:kernel] ${message}`, meta ?? '');
  },
  warn(message, meta) {
    console.warn(`[moiradi:kernel] ${message}`, meta ?? '');
  },
  error(message, meta) {
    console.error(`[moiradi:kernel] ${message}`, meta ?? '');
  },
};

export class MoiradiKernel {
  private readonly logger: PluginLogger;
  private readonly pluginStorage: PluginStorageBackend;
  private readonly pluginStateStore: PluginStateBackend | null;
  private readonly plugins = new Map<string, RegisteredPluginRecord>();
  private readonly services = new Map<string, unknown>();
  private readonly serviceOwners = new Map<string, string>();
  private readonly serviceVisibilities = new Map<string, ServiceVisibility>();
  private readonly events = new Map<string, RegisteredEventHandler[]>();
  private readonly hooks = new Map<string, RegisteredHook[]>();
  private readonly slots = new Map<string, RegisteredSlot[]>();
  private readonly pluginPages = new Map<string, RegisteredPluginPage>();
  private readonly navItems: RegisteredNavItem[] = [];
  private readonly oauthProviders = new Map<string, RegisteredOAuthProvider>();
  private readonly pluginRoutes = new Map<string, RegisteredPluginRoute[]>();
  private readonly coreRoutes: RegisteredPluginRoute[] = [];
  private readonly routePrefixOwners = new Map<string, string>();
  private readonly scheduledTimers = new Map<string, Set<ReturnType<typeof setInterval>>>();
  private readonly uiBundles = new Map<
    string,
    {
      readonly pluginId: string;
      readonly pluginSlug: string;
      readonly assetsDir: string;
      readonly entry: string;
    }
  >();
  private readonly uiSlots = new Map<string, PluginUiSlotDescriptor[]>();
  private readonly uiPages = new Map<string, PluginUiPageDescriptor>();
  private readonly checkpoints = new Map<string, KernelCheckpoint>();
  private bootOrder: string[] = [];
  private startedAtMs: number | null = null;

  constructor(options: KernelOptions = {}) {
    this.logger = options.logger ?? defaultLogger;
    this.pluginStorage = options.pluginStorage ?? new InMemoryPluginStorageBackend();
    this.pluginStateStore = options.pluginStateStore ?? null;
  }

  /**
   * Registers a Ring-2 extension plugin.
   * Always enforces `effectiveRing = 2`, ignoring any `manifest.ring` self-declaration.
   */
  public registerPlugin(
    definition: PluginDefinition,
    initialSettings: Record<string, unknown> = {},
  ): void {
    this.registerWithRing(definition, initialSettings, 2);
  }

  /**
   * Trusted host-only API to register a built-in Ring-1 core plugin (`effectiveRing = 1`).
   * Grants access to `routeScope: 'core'`, `'internal'` DI services, and runtime-disable protection.
   */
  public registerCorePlugin(
    definition: PluginDefinition,
    initialSettings: Record<string, unknown> = {},
  ): void {
    this.registerWithRing(definition, initialSettings, 1);
  }

  private registerWithRing(
    definition: PluginDefinition,
    initialSettings: Record<string, unknown>,
    effectiveRing: 1 | 2,
  ): void {
    const { id } = definition.manifest;
    if (this.plugins.has(id)) {
      throw new MoiradiError('PLUGIN_DUPLICATE', `Plugin "${id}" is already registered.`, 409);
    }

    if (definition.manifest.routeScope === 'core' && effectiveRing !== 1) {
      throw new MoiradiError(
        'CORE_ROUTE_SCOPE_FORBIDDEN',
        `Plugin "${id}" (Ring ${effectiveRing}) cannot declare routeScope: "core"; only Ring-1 plugins may mount canonical /api/v1/* routes.`,
        403,
      );
    }

    const validatedSettings = definition.settingsSchema
      ? (definition.settingsSchema.parse(initialSettings) as Record<string, unknown>)
      : { ...initialSettings };

    this.plugins.set(id, {
      definition,
      effectiveRing,
      state: 'installed',
      settings: validatedSettings,
      bootDurationMs: null,
      providedServices: [],
      warnings: [],
      errors: [],
    });
  }

  private async persistPluginState(record: RegisteredPluginRecord): Promise<void> {
    if (!this.pluginStateStore) return;
    try {
      await this.pluginStateStore.upsert({
        id: record.definition.manifest.id,
        name: record.definition.manifest.name,
        version: record.definition.manifest.version,
        ring: record.effectiveRing,
        state: record.state,
        settingsJson: structuredClone(record.settings),
        now: new Date(),
      });
    } catch (err) {
      this.logger.warn(`Failed to persist plugin state for "${record.definition.manifest.id}"`, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  public async start(): Promise<void> {
    // Hydrate persisted Ring-2 disabled states and settings from mr_plugins before boot
    if (this.pluginStateStore) {
      try {
        const persisted = await this.pluginStateStore.listAll();
        for (const saved of persisted) {
          const record = this.plugins.get(saved.id);
          if (!record) continue;
          const ring = record.effectiveRing;
          if (saved.settingsJson && typeof saved.settingsJson === 'object') {
            const merged = { ...record.settings, ...saved.settingsJson };
            try {
              record.settings = record.definition.settingsSchema
                ? (record.definition.settingsSchema.parse(merged) as Record<string, unknown>)
                : merged;
            } catch {
              // Keep defaults if persisted settings no longer satisfy updated schema
            }
          }
          if (ring > 1 && saved.state === 'disabled') {
            record.state = 'disabled';
          }
        }
      } catch (err) {
        this.logger.warn('Failed to hydrate persisted plugin states (continuing with defaults)', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    this.bootOrder = this.resolveBootOrder();
    const durations = new Map<string, number>();

    for (const pluginId of this.bootOrder) {
      const record = this.getPluginRecordOrThrow(pluginId);
      if (record.state === 'disabled') continue;
      const ctx = this.createPluginContext(record);
      record.state = 'staged';
      const t0 = performance.now();
      if (record.definition.register) {
        await record.definition.register(ctx);
      }
      durations.set(pluginId, (durations.get(pluginId) ?? 0) + (performance.now() - t0));
    }

    for (const pluginId of this.bootOrder) {
      const record = this.getPluginRecordOrThrow(pluginId);
      if (record.state === 'disabled') continue;
      const ctx = this.createPluginContext(record);
      const t0 = performance.now();
      if (record.definition.boot) {
        await record.definition.boot(ctx);
      }
      durations.set(pluginId, (durations.get(pluginId) ?? 0) + (performance.now() - t0));
      record.state = 'active';
    }

    for (const pluginId of this.bootOrder) {
      const record = this.getPluginRecordOrThrow(pluginId);
      if (record.state === 'disabled') continue;
      const ctx = this.createPluginContext(record);
      const t0 = performance.now();
      if (record.definition.ready) {
        await record.definition.ready(ctx);
      }
      const total = (durations.get(pluginId) ?? 0) + (performance.now() - t0);
      record.bootDurationMs = Math.round(total * 100) / 100;
    }

    this.startedAtMs = Date.now();
  }

  public async shutdown(): Promise<void> {
    for (const timers of this.scheduledTimers.values()) {
      for (const timer of timers) {
        clearInterval(timer);
      }
    }
    this.scheduledTimers.clear();

    const reverseOrder = [...this.bootOrder].reverse();
    for (const pluginId of reverseOrder) {
      const record = this.plugins.get(pluginId);
      if (!record || record.state !== 'active') {
        continue;
      }
      const ctx = this.createPluginContext(record);
      if (record.definition.shutdown) {
        await record.definition.shutdown(ctx);
      }
      record.state = 'disabled';
    }
  }

  public createCheckpoint(reason: string): KernelCheckpoint {
    const pluginStates: Record<string, PluginLifecycleState> = {};
    const pluginSettings: Record<string, Record<string, unknown>> = {};

    for (const [id, record] of this.plugins.entries()) {
      pluginStates[id] = record.state;
      pluginSettings[id] = structuredClone(record.settings);
    }

    const checkpoint: KernelCheckpoint = {
      id: randomUUID(),
      reason,
      createdAt: new Date().toISOString(),
      pluginStates,
      pluginSettings,
    };

    this.checkpoints.set(checkpoint.id, checkpoint);
    return checkpoint;
  }

  public rollbackToCheckpoint(checkpointId: string): KernelCheckpoint {
    const checkpoint = this.checkpoints.get(checkpointId);
    if (!checkpoint) {
      throw new MoiradiError(
        'CHECKPOINT_NOT_FOUND',
        `Checkpoint "${checkpointId}" does not exist.`,
        404,
      );
    }

    for (const [id, record] of this.plugins.entries()) {
      const prevState = checkpoint.pluginStates[id];
      const prevSettings = checkpoint.pluginSettings[id];
      if (prevState !== undefined) {
        record.state = prevState;
      } else {
        record.state = 'rolled_back';
      }
      if (prevSettings !== undefined) {
        record.settings = structuredClone(prevSettings);
      }
    }

    return checkpoint;
  }

  public listCheckpoints(): readonly KernelCheckpoint[] {
    return [...this.checkpoints.values()];
  }

  public getPluginState(pluginId: string): PluginLifecycleState | undefined {
    return this.plugins.get(pluginId)?.state;
  }

  public isPluginActive(pluginId: string): boolean {
    return this.plugins.get(pluginId)?.state === 'active';
  }

  public getPluginSettings(pluginId: string): Record<string, unknown> {
    const record = this.getPluginRecordOrThrow(pluginId);
    return structuredClone(record.settings);
  }

  public updatePluginSettings(pluginId: string, nextSettings: Record<string, unknown>): void {
    const record = this.getPluginRecordOrThrow(pluginId);
    const fields = introspectSettingsSchema(record.definition.settingsSchema);
    const merged: Record<string, unknown> = { ...nextSettings };
    for (const field of fields) {
      if (field.secret) {
        const incoming = merged[field.key];
        if (incoming === undefined || incoming === '') {
          merged[field.key] = record.settings[field.key] ?? '';
        }
      }
    }
    record.settings = record.definition.settingsSchema
      ? (record.definition.settingsSchema.parse(merged) as Record<string, unknown>)
      : merged;
    void this.persistPluginState(record);
  }

  /**
   * Disables a Ring-2 plugin at runtime, invoking `shutdown()`, stripping all
   * hooks/events/slots/services owned by it, and emitting `plugin.disabled`.
   * Ring-1 core plugins and plugins required by other active plugins are protected.
   */
  public async disablePlugin(pluginId: string): Promise<void> {
    const record = this.getPluginRecordOrThrow(pluginId);
    const ring = record.effectiveRing;
    if (ring === 1) {
      throw new MoiradiError(
        'CORE_PLUGIN_PROTECTED',
        `Core plugin "${pluginId}" (Ring 1) cannot be disabled at runtime.`,
        400,
      );
    }

    if (record.state === 'disabled') {
      return;
    }

    // Prevent disabling if another active plugin depends on this plugin
    for (const [otherId, other] of this.plugins.entries()) {
      if (otherId === pluginId || other.state !== 'active') continue;
      const deps = other.definition.manifest.requires ?? {};
      if (pluginId in deps) {
        throw new MoiradiError(
          'PLUGIN_HAS_ACTIVE_DEPENDENTS',
          `Cannot disable "${pluginId}" while active plugin "${otherId}" depends on it.`,
          409,
        );
      }
    }

    const ctx = this.createPluginContext(record);
    if (record.definition.shutdown) {
      try {
        await record.definition.shutdown(ctx);
      } catch (err) {
        this.logger.error(`Plugin "${pluginId}" threw during shutdown`, {
          pluginId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    this.teardownPluginRegistrations(pluginId, record);
    record.state = 'disabled';
    await this.persistPluginState(record);
    await this.emitEvent('plugin.disabled', { pluginId });
  }

  /**
   * Enables a previously disabled or newly registered Ring-2 plugin at runtime,
   * verifying active dependencies, running `register -> boot -> ready`, and
   * emitting `plugin.enabled`. Cleans up partial registrations on failure.
   */
  public async enablePlugin(pluginId: string): Promise<void> {
    const record = this.getPluginRecordOrThrow(pluginId);
    if (record.state === 'active') {
      return;
    }

    const deps = record.definition.manifest.requires ?? {};
    for (const depId of Object.keys(deps)) {
      const dep = this.plugins.get(depId);
      if (!dep || dep.state !== 'active') {
        throw new MoiradiError(
          'PLUGIN_DEPENDENCY_INACTIVE',
          `Cannot enable "${pluginId}": required plugin "${depId}" is not active.`,
          409,
        );
      }
    }

    // Ensure clean slate before re-registering hooks/slots/events/services
    this.teardownPluginRegistrations(pluginId, record);
    record.errors.length = 0;

    const ctx = this.createPluginContext(record);
    const t0 = performance.now();
    try {
      record.state = 'staged';
      if (record.definition.register) {
        await record.definition.register(ctx);
      }
      if (record.definition.boot) {
        await record.definition.boot(ctx);
      }
      record.state = 'active';
      if (record.definition.ready) {
        await record.definition.ready(ctx);
      }
      record.bootDurationMs = Math.round((performance.now() - t0) * 100) / 100;
      if (!this.bootOrder.includes(pluginId)) {
        this.bootOrder.push(pluginId);
      }
      await this.persistPluginState(record);
      await this.emitEvent('plugin.enabled', { pluginId });
    } catch (err) {
      this.teardownPluginRegistrations(pluginId, record);
      record.state = 'failed';
      const msg = err instanceof Error ? err.message : String(err);
      record.errors.push(msg);
      throw new MoiradiError(
        'PLUGIN_ENABLE_FAILED',
        `Failed to enable plugin "${pluginId}": ${msg}`,
        500,
      );
    }
  }

  private teardownPluginRegistrations(pluginId: string, record: RegisteredPluginRecord): void {
    for (const [token, owner] of this.serviceOwners.entries()) {
      if (owner === pluginId) {
        this.serviceOwners.delete(token);
        this.serviceVisibilities.delete(token);
        this.services.delete(token);
      }
    }
    record.providedServices.length = 0;

    for (const [hookName, list] of this.hooks.entries()) {
      const kept = list.filter((entry) => entry.pluginId !== pluginId);
      if (kept.length === 0) this.hooks.delete(hookName);
      else this.hooks.set(hookName, kept);
    }

    for (const [eventName, list] of this.events.entries()) {
      const kept = list.filter((entry) => entry.pluginId !== pluginId);
      if (kept.length === 0) this.events.delete(eventName);
      else this.events.set(eventName, kept);
    }

    for (const [slotName, list] of this.slots.entries()) {
      const kept = list.filter((entry) => entry.pluginId !== pluginId);
      if (kept.length === 0) this.slots.delete(slotName);
      else this.slots.set(slotName, kept);
    }

    for (const [prefix, list] of this.pluginRoutes.entries()) {
      const kept = list.filter((entry) => entry.pluginId !== pluginId);
      if (kept.length === 0) this.pluginRoutes.delete(prefix);
      else this.pluginRoutes.set(prefix, kept);
    }

    for (const [slug, entry] of this.pluginPages.entries()) {
      if (entry.pluginId === pluginId) {
        this.pluginPages.delete(slug);
      }
    }

    for (const [providerId, entry] of this.oauthProviders.entries()) {
      if (entry.pluginId === pluginId) {
        this.oauthProviders.delete(providerId);
      }
    }

    for (let i = this.navItems.length - 1; i >= 0; i--) {
      if (this.navItems[i]?.pluginId === pluginId) {
        this.navItems.splice(i, 1);
      }
    }

    for (let i = this.coreRoutes.length - 1; i >= 0; i--) {
      if (this.coreRoutes[i]?.pluginId === pluginId) {
        this.coreRoutes.splice(i, 1);
      }
    }

    const timers = this.scheduledTimers.get(pluginId);
    if (timers) {
      for (const timer of timers) {
        clearInterval(timer);
      }
      this.scheduledTimers.delete(pluginId);
    }

    for (const [slug, bundle] of this.uiBundles.entries()) {
      if (bundle.pluginId === pluginId) {
        this.uiBundles.delete(slug);
      }
    }
    for (const [slotName, list] of this.uiSlots.entries()) {
      const remaining = list.filter((entry) => entry.pluginId !== pluginId);
      if (remaining.length === 0) {
        this.uiSlots.delete(slotName);
      } else {
        this.uiSlots.set(slotName, remaining);
      }
    }
    for (const [pagePath, page] of this.uiPages.entries()) {
      if (page.pluginId === pluginId) {
        this.uiPages.delete(pagePath);
      }
    }

    unregisterLocaleOwner(pluginId);
  }

  private async executeMatchedRoute(
    candidates: readonly RegisteredPluginRoute[],
    method: PluginHttpMethod,
    normalizedPath: string,
    req: Omit<PluginRouteRequest, 'method' | 'path' | 'params'>,
  ): Promise<PluginRouteResponse | null> {
    const ordered = candidates
      .filter((route) => route.method === method)
      .sort((a, b) => b.specificity - a.specificity);

    for (const route of ordered) {
      const params = matchRoutePattern(route.segments, normalizedPath);
      if (!params) continue;
      const authDenied = enforceRouteAuth(route.auth, req.auth);
      if (authDenied) {
        return authDenied;
      }
      try {
        return await route.handler({
          ...req,
          method,
          path: normalizedPath,
          params,
        });
      } catch (err) {
        if (err instanceof MoiradiError) {
          return {
            status: err.statusCode,
            body: { error: err.code, message: err.message },
          };
        }
        this.logger.error(`Plugin "${route.pluginId}" route handler failed`, {
          pluginId: route.pluginId,
          method,
          path: normalizedPath,
          error: err instanceof Error ? err.message : String(err),
        });
        return {
          status: 500,
          body: { error: 'PLUGIN_ROUTE_ERROR', message: 'Plugin route execution failed.' },
        };
      }
    }

    return null;
  }

  /**
   * Lists canonical Ring-1 routes registered with `routeScope: 'core'` so Fastify can
   * mount them directly under `/api/v1<pattern>` alongside legacy routes during Phase 6.
   */
  public listCoreRoutes(): readonly {
    readonly method: PluginHttpMethod;
    readonly pattern: string;
    readonly pluginId: string;
  }[] {
    return this.coreRoutes.map((r) => ({
      method: r.method,
      pattern: r.pattern,
      pluginId: r.pluginId,
    }));
  }

  /**
   * Dispatches a canonical Ring-1 HTTP request under `/api/v1<apiSubPath>`.
   */
  public async dispatchCoreRoute(
    method: PluginHttpMethod,
    apiSubPath: string,
    req: Omit<PluginRouteRequest, 'method' | 'path' | 'params'>,
  ): Promise<PluginRouteResponse | null> {
    const active = this.coreRoutes.filter((r) => this.plugins.get(r.pluginId)?.state === 'active');
    return this.executeMatchedRoute(active, method, normalizeRouteSubPath(apiSubPath), req);
  }

  /**
   * Dispatches an incoming HTTP request under `/api/v1/plugins/<prefix>/<subPath>` to the
   * owning plugin's registered route handler. Returns `503 PLUGIN_DISABLED` when the owning
   * plugin is currently disabled, or `null` when no plugin route matches.
   */
  public async dispatchPluginRoute(
    prefix: string,
    method: PluginHttpMethod,
    subPath: string,
    req: Omit<PluginRouteRequest, 'method' | 'path' | 'params'>,
  ): Promise<PluginRouteResponse | null> {
    const normalizedPrefix = prefix.trim().toLowerCase();
    const ownerPluginId = this.routePrefixOwners.get(normalizedPrefix);
    if (!ownerPluginId) {
      return null;
    }

    const ownerRecord = this.plugins.get(ownerPluginId);
    if (!ownerRecord || ownerRecord.state !== 'active') {
      return {
        status: 503,
        body: {
          error: 'PLUGIN_DISABLED',
          message: `Plugin "${ownerPluginId}" is currently disabled.`,
        },
      };
    }

    const routes = this.pluginRoutes.get(normalizedPrefix) ?? [];
    return this.executeMatchedRoute(routes, method, normalizeRouteSubPath(subPath), req);
  }

  public getService<TService>(token: string): TService {
    if (!this.services.has(token)) {
      throw new MoiradiError('SERVICE_NOT_FOUND', `Service "${token}" is not registered.`, 500);
    }
    return this.services.get(token) as TService;
  }

  public async emitEvent<TPayload>(event: string, payload: TPayload): Promise<void> {
    const handlers = this.events.get(event) ?? [];
    for (const entry of handlers) {
      const record = this.plugins.get(entry.pluginId);
      if (!record || record.state !== 'active') {
        continue;
      }
      try {
        await entry.handler(payload);
      } catch (err) {
        this.logger.error(`Plugin "${entry.pluginId}" failed handling event "${event}"`, {
          pluginId: entry.pluginId,
          event,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  public async applyHook<TValue, TContext>(
    hookName: string,
    initialValue: TValue,
    context: TContext,
  ): Promise<TValue> {
    const entries = [...(this.hooks.get(hookName) ?? [])].sort((a, b) => a.priority - b.priority);
    let current: unknown = initialValue;

    for (const entry of entries) {
      const record = this.plugins.get(entry.pluginId);
      if (!record || record.state !== 'active') {
        continue;
      }
      try {
        current = await entry.handler(current, context);
      } catch (err) {
        this.logger.error(`Plugin "${entry.pluginId}" failed in hook "${hookName}"`, {
          pluginId: entry.pluginId,
          hookName,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return current as TValue;
  }

  public getSlots(slotName: string): readonly RegisteredSlot[] {
    return (this.slots.get(slotName) ?? [])
      .filter((entry) => this.plugins.get(entry.pluginId)?.state === 'active')
      .sort((a, b) => (a.registration.priority ?? 100) - (b.registration.priority ?? 100));
  }

  public hasSlot(slotName: string): boolean {
    return this.getSlots(slotName).length > 0;
  }

  public getRegisteredSlotNames(): readonly string[] {
    const names: string[] = [];
    for (const [slotName, entries] of this.slots.entries()) {
      if (entries.some((entry) => this.plugins.get(entry.pluginId)?.state === 'active')) {
        names.push(slotName);
      }
    }
    return names;
  }

  /**
   * Resolves all active slot contributions for `slotName` into sanitized `ResolvedSlotItem`s
   * suitable for Native React `<PluginSlot />` rendering.
   */
  public async resolveSlotNodes(
    slotName: string,
    context: SlotViewerContext,
  ): Promise<readonly ResolvedSlotItem[]> {
    const entries = this.getSlots(slotName);
    if (entries.length === 0) {
      return [];
    }

    const out: ResolvedSlotItem[] = [];
    for (const entry of entries) {
      try {
        if (entry.registration.resolveNative) {
          const raw = await entry.registration.resolveNative(context);
          if (!raw) continue;
          const list = Array.isArray(raw) ? raw : [raw];
          for (const node of list) {
            const safe = sanitizeSlotNode(node);
            if (safe) {
              out.push({ ...safe, pluginId: entry.pluginId });
            }
          }
          continue;
        }
        if (entry.registration.legacyHtml) {
          const rawHtml = await entry.registration.legacyHtml(context);
          const safeHtml = sanitizeSlotHtml(rawHtml);
          if (safeHtml) {
            out.push({ kind: 'html', html: safeHtml, pluginId: entry.pluginId });
          }
        }
      } catch (err) {
        this.logger.error(`Plugin "${entry.pluginId}" failed resolving slot "${slotName}"`, {
          pluginId: entry.pluginId,
          slotName,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return out;
  }

  /**
   * Resolves all active slot contributions for `slotName` into sanitized HTML strings
   * for injection into Classic PHP templates (`TS Plugin -> Classic PHP Template`).
   */
  public async resolveLegacySlotHtml(
    slotName: string,
    context: SlotViewerContext,
  ): Promise<string> {
    const entries = this.getSlots(slotName);
    if (entries.length === 0) {
      return '';
    }

    const chunks: string[] = [];
    for (const entry of entries) {
      try {
        if (entry.registration.legacyHtml) {
          const safeHtml = sanitizeSlotHtml(await entry.registration.legacyHtml(context));
          if (safeHtml) chunks.push(safeHtml);
          continue;
        }
        if (entry.registration.resolveNative) {
          const raw = await entry.registration.resolveNative(context);
          if (!raw) continue;
          const list = Array.isArray(raw) ? raw : [raw];
          for (const node of list) {
            const safeHtml = renderSlotNodeToSafeHtml(node);
            if (safeHtml) chunks.push(safeHtml);
          }
        }
      } catch (err) {
        this.logger.error(`Plugin "${entry.pluginId}" failed resolving legacy slot "${slotName}"`, {
          pluginId: entry.pluginId,
          slotName,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return chunks.join('');
  }

  public getOAuthProvider(providerId: string): OAuthProviderRegistration | null {
    const normalized = providerId.trim().toLowerCase();
    const entry = this.oauthProviders.get(normalized);
    if (!entry) return null;
    const owner = this.plugins.get(entry.pluginId);
    if (!owner || owner.state !== 'active') return null;
    return entry.registration;
  }

  public listOAuthProviders(): readonly OAuthProviderRegistration[] {
    const out: OAuthProviderRegistration[] = [];
    for (const entry of this.oauthProviders.values()) {
      const owner = this.plugins.get(entry.pluginId);
      if (owner && owner.state === 'active') {
        out.push(entry.registration);
      }
    }
    return out;
  }

  public hasNavItems(): boolean {
    return this.navItems.some((entry) => this.plugins.get(entry.pluginId)?.state === 'active');
  }

  public resolvePluginAssetsDir(pluginSlug: string): string | null {
    const bundle = this.uiBundles.get(pluginSlug.trim().toLowerCase());
    if (!bundle) return null;
    if (this.plugins.get(bundle.pluginId)?.state !== 'active') return null;
    return bundle.assetsDir;
  }

  public hasUiSlots(slotName: string): boolean {
    const list = this.uiSlots.get(slotName);
    if (!list || list.length === 0) return false;
    return list.some((entry) => this.plugins.get(entry.pluginId)?.state === 'active');
  }

  public getUiSlots(slotName: string): readonly PluginUiSlotDescriptor[] {
    const list = this.uiSlots.get(slotName);
    if (!list || list.length === 0) return [];
    return list
      .filter((entry) => this.plugins.get(entry.pluginId)?.state === 'active')
      .sort((a, b) => a.priority - b.priority);
  }

  public getUiPages(): readonly PluginUiPageDescriptor[] {
    const active: PluginUiPageDescriptor[] = [];
    for (const page of this.uiPages.values()) {
      if (this.plugins.get(page.pluginId)?.state === 'active') {
        active.push(page);
      }
    }
    return active;
  }

  public async resolveNavItems(context: SlotViewerContext): Promise<readonly ResolvedNavItem[]> {
    const active = this.navItems
      .filter((entry) => this.plugins.get(entry.pluginId)?.state === 'active')
      .sort((a, b) => (a.registration.priority ?? 100) - (b.registration.priority ?? 100));

    const out: ResolvedNavItem[] = [];
    for (const entry of active) {
      const safeHref = sanitizeUrl(entry.registration.href);
      if (!safeHref) continue;
      try {
        const label = await entry.registration.resolveLabel(context);
        if (!label || !label.trim()) continue;
        out.push({
          id: entry.registration.id,
          label: label.trim(),
          href: safeHref,
          pluginId: entry.pluginId,
        });
      } catch (err) {
        this.logger.error(`Plugin "${entry.pluginId}" failed resolving nav item`, {
          pluginId: entry.pluginId,
          navId: entry.registration.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return out;
  }

  public async resolvePluginPage(
    slug: string,
    context: SlotViewerContext,
  ): Promise<PluginPageApiResponse | null> {
    const normalized = slug.trim().toLowerCase();
    const entry = this.pluginPages.get(normalized);
    if (!entry) return null;
    const owner = this.plugins.get(entry.pluginId);
    if (!owner || owner.state !== 'active') return null;
    try {
      const resolved = await entry.registration.resolve(context);
      const nodes: ResolvedSlotItem[] = [];
      for (const node of resolved.nodes) {
        const safe = sanitizeSlotNode(node);
        if (safe) {
          nodes.push({ ...safe, pluginId: entry.pluginId });
        }
      }
      return {
        slug: normalized,
        pluginId: entry.pluginId,
        title: resolved.title,
        ...(resolved.description ? { description: resolved.description } : {}),
        nodes,
      };
    } catch (err) {
      this.logger.error(`Plugin "${entry.pluginId}" failed resolving page "/p/${normalized}"`, {
        pluginId: entry.pluginId,
        slug: normalized,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  public getStatus(): {
    readonly plugins: ReadonlyArray<{
      readonly id: string;
      readonly name: string;
      readonly version: string;
      readonly ring: number;
      readonly state: PluginLifecycleState;
      readonly canToggle: boolean;
      readonly settings: Record<string, unknown>;
      readonly settingsFields: readonly PluginSettingFieldDescriptor[];
    }>;
    readonly checkpoints: number;
  } {
    const plugins = [...this.plugins.values()].map((record) => {
      const ring = record.effectiveRing;
      const settingsFields = introspectSettingsSchema(record.definition.settingsSchema);
      const safeSettings = structuredClone(record.settings);
      for (const field of settingsFields) {
        if (field.secret && field.key in safeSettings) {
          safeSettings[field.key] = '';
        }
      }
      return {
        id: record.definition.manifest.id,
        name: record.definition.manifest.name,
        version: record.definition.manifest.version,
        ring,
        state: record.state,
        canToggle: ring > 1,
        settings: safeSettings,
        settingsFields,
      };
    });
    return {
      plugins,
      checkpoints: this.checkpoints.size,
    };
  }

  public getDiagnostics(): KernelDiagnostics {
    const plugins: KernelPluginDiagnostic[] = [...this.plugins.values()].map((record) => ({
      id: record.definition.manifest.id,
      name: record.definition.manifest.name,
      version: record.definition.manifest.version,
      ring: record.effectiveRing,
      state: record.state,
      bootDurationMs: record.bootDurationMs,
      providedServices: [...record.providedServices],
      warnings: [...record.warnings],
      errors: [...record.errors],
    }));

    const services = [...this.serviceOwners.entries()].map(([token, ownerPluginId]) => ({
      token,
      ownerPluginId,
    }));

    const hooks = [...this.hooks.entries()].map(([hookName, list]) => ({
      hookName,
      owners: list.map((h) => ({ pluginId: h.pluginId, priority: h.priority })),
    }));

    const events = [...this.events.entries()].map(([eventName, list]) => ({
      eventName,
      listenerPluginIds: list.map((e) => e.pluginId),
    }));

    const slots = [...this.slots.entries()].map(([slotName, list]) => ({
      slotName,
      owners: list.map((s) => ({ pluginId: s.pluginId })),
    }));

    return {
      startedAt: this.startedAtMs !== null ? new Date(this.startedAtMs).toISOString() : null,
      uptimeSeconds:
        this.startedAtMs !== null
          ? Math.max(0, Math.floor((Date.now() - this.startedAtMs) / 1000))
          : 0,
      plugins,
      services,
      hooks,
      events,
      slots,
    };
  }

  private getPluginRecordOrThrow(pluginId: string): RegisteredPluginRecord {
    const record = this.plugins.get(pluginId);
    if (!record) {
      throw new MoiradiError('PLUGIN_NOT_FOUND', `Plugin "${pluginId}" is not registered.`, 404);
    }
    return record;
  }

  private resolveBootOrder(): string[] {
    const visited = new Set<string>();
    const visiting = new Set<string>();
    const order: string[] = [];

    const visit = (pluginId: string): void => {
      if (visited.has(pluginId)) {
        return;
      }
      if (visiting.has(pluginId)) {
        throw new MoiradiError(
          'PLUGIN_DEPENDENCY_CYCLE',
          `Circular plugin dependency detected involving "${pluginId}".`,
          500,
        );
      }

      const record = this.plugins.get(pluginId);
      if (!record) {
        throw new MoiradiError(
          'PLUGIN_DEPENDENCY_MISSING',
          `Missing required plugin dependency "${pluginId}".`,
          500,
        );
      }

      visiting.add(pluginId);
      const deps = record.definition.manifest.requires ?? {};
      for (const depId of Object.keys(deps)) {
        visit(depId);
      }
      visiting.delete(pluginId);
      visited.add(pluginId);
      order.push(pluginId);
    };

    for (const pluginId of this.plugins.keys()) {
      visit(pluginId);
    }

    return order;
  }

  private createPluginContext(record: RegisteredPluginRecord): PluginContext {
    const pluginId = record.definition.manifest.id;
    const isRing1 = record.effectiveRing === 1;
    const isCoreScope = record.definition.manifest.routeScope === 'core' && isRing1;
    const routePrefix = derivePluginRoutePrefix(pluginId, record.definition.manifest.routePrefix);
    const registerRoute = (
      method: PluginHttpMethod,
      rawPath: string,
      optionsOrHandler: PluginRouteOptions | PluginRouteHandler,
      maybeHandler?: PluginRouteHandler | AuthenticatedPluginRouteHandler,
    ): void => {
      const auth: PluginRouteAuthLevel =
        typeof optionsOrHandler === 'function' ? 'public' : (optionsOrHandler.auth ?? 'public');
      const handler = (
        typeof optionsOrHandler === 'function' ? optionsOrHandler : maybeHandler
      ) as PluginRouteHandler;
      const pattern = normalizeRouteSubPath(rawPath);
      const segments = pattern.split('/').filter(Boolean);
      const specificity = computeRouteSpecificity(segments);

      if (isCoreScope) {
        const conflict = this.coreRoutes.find(
          (r) => r.method === method && r.pattern === pattern && r.pluginId !== pluginId,
        );
        if (conflict) {
          throw new MoiradiError(
            'CORE_ROUTE_CONFLICT',
            `Core route "${method} /api/v1${pattern}" is already owned by "${conflict.pluginId}".`,
            409,
          );
        }
        this.coreRoutes.push({ pluginId, method, pattern, segments, specificity, auth, handler });
        return;
      }

      const existingOwner = this.routePrefixOwners.get(routePrefix);
      if (existingOwner && existingOwner !== pluginId) {
        throw new MoiradiError(
          'PLUGIN_ROUTE_PREFIX_CONFLICT',
          `Route prefix "${routePrefix}" is already owned by plugin "${existingOwner}".`,
          409,
        );
      }
      this.routePrefixOwners.set(routePrefix, pluginId);
      const list = this.pluginRoutes.get(routePrefix) ?? [];
      list.push({ pluginId, method, pattern, segments, specificity, auth, handler });
      this.pluginRoutes.set(routePrefix, list);
    };

    const makeMethodRegistrar = (method: PluginHttpMethod): PluginRouteMethodRegistrar =>
      ((
        path: string,
        optionsOrHandler: PluginRouteOptions | PluginRouteHandler,
        maybeHandler?: PluginRouteHandler | AuthenticatedPluginRouteHandler,
      ) => {
        registerRoute(method, path, optionsOrHandler, maybeHandler);
      }) as PluginRouteMethodRegistrar;
    return {
      pluginId,
      logger: {
        info: (msg, meta) => this.logger.info(`[${pluginId}] ${msg}`, meta),
        warn: (msg, meta) => {
          record.warnings.push(msg);
          this.logger.warn(`[${pluginId}] ${msg}`, meta);
        },
        error: (msg, meta) => {
          record.errors.push(msg);
          this.logger.error(`[${pluginId}] ${msg}`, meta);
        },
      },
      services: {
        provide: (token, service, options) => {
          const existingOwner = this.serviceOwners.get(token);
          if (existingOwner && existingOwner !== pluginId) {
            throw new MoiradiError(
              'SERVICE_OWNERSHIP_CONFLICT',
              `Service "${token}" is already owned by plugin "${existingOwner}".`,
              409,
            );
          }
          const visibility: ServiceVisibility = options?.visibility ?? 'public';
          if (visibility === 'internal' && !isRing1) {
            throw new MoiradiError(
              'INTERNAL_SERVICE_FORBIDDEN',
              `Plugin "${pluginId}" (Ring 2) cannot register internal-only service "${token}".`,
              403,
            );
          }
          this.services.set(token, service);
          this.serviceOwners.set(token, pluginId);
          this.serviceVisibilities.set(token, visibility);
          if (!record.providedServices.includes(token)) {
            record.providedServices.push(token);
          }
        },
        get: <TService>(token: string): TService => {
          if (this.serviceVisibilities.get(token) === 'internal' && !isRing1) {
            throw new MoiradiError(
              'SERVICE_ACCESS_DENIED',
              `Plugin "${pluginId}" (Ring 2) is not permitted to access internal Ring-1 service "${token}".`,
              403,
            );
          }
          return this.getService<TService>(token);
        },
        has: (token) => {
          if (this.serviceVisibilities.get(token) === 'internal' && !isRing1) {
            return false;
          }
          return this.services.has(token);
        },
      },
      events: {
        on: (event, handler) => {
          const list = this.events.get(event) ?? [];
          list.push({ pluginId, handler: handler as EventHandler<unknown> });
          this.events.set(event, list);
        },
        emit: (event, payload) => this.emitEvent(event, payload),
      },
      hooks: {
        register: (hookName, handler, priority = 100) => {
          const list = this.hooks.get(hookName) ?? [];
          list.push({
            pluginId,
            priority,
            handler: handler as HookTransform<unknown, unknown>,
          });
          this.hooks.set(hookName, list);
        },
        apply: (hookName, initialValue, context) => this.applyHook(hookName, initialValue, context),
      },
      slots: {
        register: (slotName, registration) => {
          const list = this.slots.get(slotName) ?? [];
          list.push({ pluginId, registration });
          this.slots.set(slotName, list);
        },
      },
      pages: {
        register: (page) => {
          const normalized = page.slug
            .trim()
            .toLowerCase()
            .replace(/^\/+|\/+$/g, '')
            .replace(/[^a-z0-9_-]/g, '-');
          if (!normalized) return;
          const existing = this.pluginPages.get(normalized);
          if (existing && existing.pluginId !== pluginId) {
            throw new MoiradiError(
              'PLUGIN_PAGE_CONFLICT',
              `Plugin page "/p/${normalized}" is already owned by "${existing.pluginId}".`,
              409,
            );
          }
          this.pluginPages.set(normalized, { pluginId, registration: page });
        },
      },
      nav: {
        register: (item) => {
          if (!item.id.trim() || !item.href.trim()) return;
          this.navItems.push({ pluginId, registration: item });
        },
      },
      routes: {
        get: makeMethodRegistrar('GET'),
        post: makeMethodRegistrar('POST'),
        put: makeMethodRegistrar('PUT'),
        patch: makeMethodRegistrar('PATCH'),
        delete: makeMethodRegistrar('DELETE'),
      },
      auth: {
        registerOAuthProvider: (provider) => {
          const normalized = provider.id.trim().toLowerCase();
          if (!normalized || !/^[a-z0-9_-]+$/.test(normalized)) {
            throw new MoiradiError(
              'INVALID_OAUTH_PROVIDER_ID',
              `Invalid OAuth provider id "${provider.id}".`,
              400,
            );
          }
          const existing = this.oauthProviders.get(normalized);
          if (existing && existing.pluginId !== pluginId) {
            throw new MoiradiError(
              'OAUTH_PROVIDER_CONFLICT',
              `OAuth provider "${normalized}" is already registered by "${existing.pluginId}".`,
              409,
            );
          }
          this.oauthProviders.set(normalized, {
            pluginId,
            registration: { ...provider, id: normalized },
          });
        },
      },
      storage: {
        get: <T = unknown>(key: string) => this.pluginStorage.get<T>(pluginId, key),
        set: <T = unknown>(key: string, value: T, options?: PluginStorageSetOptions) =>
          this.pluginStorage.set(pluginId, key, value, options),
        setIfAbsent: <T = unknown>(key: string, value: T, options?: PluginStorageSetOptions) =>
          this.pluginStorage.setIfAbsent(pluginId, key, value, options),
        delete: (key: string) => this.pluginStorage.delete(pluginId, key),
        list: <T = unknown>(options?: PluginStorageListOptions) =>
          this.pluginStorage.list<T>(pluginId, options),
      },
      scheduler: {
        every: (name, intervalMs, handler) => {
          const safeMs = Math.max(10, Math.trunc(intervalMs));
          const set = this.scheduledTimers.get(pluginId) ?? new Set();
          const timer = setInterval(() => {
            const current = this.plugins.get(pluginId);
            if (!current || current.state !== 'active') return;
            void Promise.resolve(handler()).catch((err) => {
              this.logger.error(`Scheduled task "${name}" in plugin "${pluginId}" failed`, {
                pluginId,
                task: name,
                error: err instanceof Error ? err.message : String(err),
              });
            });
          }, safeMs);
          timer.unref?.();
          set.add(timer);
          this.scheduledTimers.set(pluginId, set);
          return () => {
            clearInterval(timer);
            set.delete(timer);
          };
        },
      },
      ui: {
        registerBundle: (bundle) => {
          const entry = bundle.entry.trim().replace(/^\/+/, '');
          const safeEntryRe = /^(?:[a-z0-9._-]+\/)*[a-z0-9._-]+\.(?:js|mjs)$/i;
          const segments = entry.split('/');
          if (!safeEntryRe.test(entry) || segments.some((seg) => seg === '.' || seg === '..')) {
            throw new MoiradiError(
              'INVALID_UI_BUNDLE_ENTRY',
              `Plugin "${pluginId}" declared an invalid ESM entry "${bundle.entry}".`,
              400,
            );
          }
          const existing = this.uiBundles.get(routePrefix);
          if (existing && existing.pluginId !== pluginId) {
            throw new MoiradiError(
              'UI_BUNDLE_CONFLICT',
              `UI bundle slug "${routePrefix}" is already owned by "${existing.pluginId}".`,
              409,
            );
          }
          this.uiBundles.set(routePrefix, {
            pluginId,
            pluginSlug: routePrefix,
            assetsDir: bundle.assetsDir,
            entry,
          });
        },
        registerSlot: (slot) => {
          const bundle = this.uiBundles.get(routePrefix);
          if (!bundle || bundle.pluginId !== pluginId) {
            throw new MoiradiError(
              'UI_BUNDLE_NOT_REGISTERED',
              `Plugin "${pluginId}" must call ctx.ui.registerBundle() before registerSlot().`,
              400,
            );
          }
          const descriptor: PluginUiSlotDescriptor = {
            pluginId,
            pluginSlug: routePrefix,
            slotName: slot.slotName.trim(),
            entryUrl: `/assets/plugins/${routePrefix}/${bundle.entry}`,
            exportName: slot.exportName?.trim() || 'default',
            priority: slot.priority ?? 10,
          };
          const list = this.uiSlots.get(descriptor.slotName) ?? [];
          list.push(descriptor);
          this.uiSlots.set(descriptor.slotName, list);
        },
        registerPage: (page) => {
          const bundle = this.uiBundles.get(routePrefix);
          if (!bundle || bundle.pluginId !== pluginId) {
            throw new MoiradiError(
              'UI_BUNDLE_NOT_REGISTERED',
              `Plugin "${pluginId}" must call ctx.ui.registerBundle() before registerPage().`,
              400,
            );
          }
          const normalizedPath = page.path.trim().startsWith('/')
            ? page.path.trim()
            : `/${page.path.trim()}`;
          if (
            record.effectiveRing !== 1 &&
            normalizedPath !== `/p/${routePrefix}` &&
            !normalizedPath.startsWith(`/p/${routePrefix}/`)
          ) {
            throw new MoiradiError(
              'UI_PAGE_SCOPE_FORBIDDEN',
              `Ring-2 plugin "${pluginId}" may only register UI pages under "/p/${routePrefix}".`,
              403,
            );
          }
          const existing = this.uiPages.get(normalizedPath);
          if (existing && existing.pluginId !== pluginId) {
            throw new MoiradiError(
              'UI_PAGE_CONFLICT',
              `UI page path "${normalizedPath}" is already registered by "${existing.pluginId}".`,
              409,
            );
          }
          this.uiPages.set(normalizedPath, {
            pluginId,
            pluginSlug: routePrefix,
            path: normalizedPath,
            entryUrl: `/assets/plugins/${routePrefix}/${bundle.entry}`,
            exportName: page.exportName?.trim() || 'default',
            ...(page.title !== undefined ? { title: page.title } : {}),
          });
        },
      },
      i18n: {
        createTranslator: (locale, customCatalogs) => createTranslator(locale, customCatalogs),
        registerLocale: (descriptor, messages) => registerLocale(descriptor, messages, pluginId),
        registerLocaleMessages: (locale, entries) =>
          registerLocaleMessages(locale, entries, pluginId),
      },
      getSettings: async () => structuredClone(record.settings),
    };
  }
}
