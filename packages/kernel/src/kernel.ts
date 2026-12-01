import { randomUUID } from 'node:crypto';
import type {
  EventHandler,
  HookTransform,
  PluginContext,
  PluginDefinition,
  PluginLogger,
  SlotRegistration,
} from '@moiradi/plugin-sdk';
import {
  MoiradiError,
  type PluginLifecycleState,
  type ResolvedSlotItem,
  type SlotViewerContext,
  renderSlotNodeToSafeHtml,
  sanitizeSlotHtml,
  sanitizeSlotNode,
} from '@moiradi/shared';

interface RegisteredPluginRecord {
  readonly definition: PluginDefinition;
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

export interface KernelCheckpoint {
  readonly id: string;
  readonly reason: string;
  readonly createdAt: string;
  readonly pluginStates: Readonly<Record<string, PluginLifecycleState>>;
  readonly pluginSettings: Readonly<Record<string, Record<string, unknown>>>;
}

export interface KernelOptions {
  readonly logger?: PluginLogger;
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
  private readonly plugins = new Map<string, RegisteredPluginRecord>();
  private readonly services = new Map<string, unknown>();
  private readonly serviceOwners = new Map<string, string>();
  private readonly events = new Map<string, RegisteredEventHandler[]>();
  private readonly hooks = new Map<string, RegisteredHook[]>();
  private readonly slots = new Map<string, RegisteredSlot[]>();
  private readonly checkpoints = new Map<string, KernelCheckpoint>();
  private bootOrder: string[] = [];
  private startedAtMs: number | null = null;

  constructor(options: KernelOptions = {}) {
    this.logger = options.logger ?? defaultLogger;
  }

  public registerPlugin(
    definition: PluginDefinition,
    initialSettings: Record<string, unknown> = {},
  ): void {
    const { id } = definition.manifest;
    if (this.plugins.has(id)) {
      throw new MoiradiError('PLUGIN_DUPLICATE', `Plugin "${id}" is already registered.`, 409);
    }

    const validatedSettings = definition.settingsSchema
      ? (definition.settingsSchema.parse(initialSettings) as Record<string, unknown>)
      : { ...initialSettings };

    this.plugins.set(id, {
      definition,
      state: 'installed',
      settings: validatedSettings,
      bootDurationMs: null,
      providedServices: [],
      warnings: [],
      errors: [],
    });
  }

  public async start(): Promise<void> {
    this.bootOrder = this.resolveBootOrder();
    const durations = new Map<string, number>();

    for (const pluginId of this.bootOrder) {
      const record = this.getPluginRecordOrThrow(pluginId);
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

  public updatePluginSettings(pluginId: string, nextSettings: Record<string, unknown>): void {
    const record = this.getPluginRecordOrThrow(pluginId);
    record.settings = record.definition.settingsSchema
      ? (record.definition.settingsSchema.parse(nextSettings) as Record<string, unknown>)
      : { ...nextSettings };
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

  public getStatus(): {
    readonly plugins: ReadonlyArray<{
      readonly id: string;
      readonly version: string;
      readonly state: PluginLifecycleState;
    }>;
    readonly checkpoints: number;
  } {
    const plugins = [...this.plugins.values()].map((record) => ({
      id: record.definition.manifest.id,
      version: record.definition.manifest.version,
      state: record.state,
    }));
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
      ring: record.definition.manifest.ring ?? 2,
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
        provide: (token, service) => {
          this.services.set(token, service);
          this.serviceOwners.set(token, pluginId);
          if (!record.providedServices.includes(token)) {
            record.providedServices.push(token);
          }
        },
        get: <TService>(token: string): TService => this.getService<TService>(token),
        has: (token) => this.services.has(token),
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
      getSettings: async () => structuredClone(record.settings),
    };
  }
}
