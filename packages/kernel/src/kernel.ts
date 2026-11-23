import { randomUUID } from 'node:crypto';
import type {
  EventHandler,
  HookTransform,
  PluginContext,
  PluginDefinition,
  PluginLogger,
  SlotRegistration,
} from '@moiradi/plugin-sdk';
import { MoiradiError, type PluginLifecycleState } from '@moiradi/shared';

interface RegisteredPluginRecord {
  readonly definition: PluginDefinition;
  state: PluginLifecycleState;
  settings: Record<string, unknown>;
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
  private readonly events = new Map<string, RegisteredEventHandler[]>();
  private readonly hooks = new Map<string, RegisteredHook[]>();
  private readonly slots = new Map<string, RegisteredSlot[]>();
  private readonly checkpoints = new Map<string, KernelCheckpoint>();
  private bootOrder: string[] = [];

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
    });
  }

  public async start(): Promise<void> {
    this.bootOrder = this.resolveBootOrder();

    for (const pluginId of this.bootOrder) {
      const record = this.getPluginRecordOrThrow(pluginId);
      const ctx = this.createPluginContext(record);
      record.state = 'staged';
      if (record.definition.register) {
        await record.definition.register(ctx);
      }
    }

    for (const pluginId of this.bootOrder) {
      const record = this.getPluginRecordOrThrow(pluginId);
      const ctx = this.createPluginContext(record);
      if (record.definition.boot) {
        await record.definition.boot(ctx);
      }
      record.state = 'active';
    }

    for (const pluginId of this.bootOrder) {
      const record = this.getPluginRecordOrThrow(pluginId);
      const ctx = this.createPluginContext(record);
      if (record.definition.ready) {
        await record.definition.ready(ctx);
      }
    }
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
    return (this.slots.get(slotName) ?? []).filter(
      (entry) => this.plugins.get(entry.pluginId)?.state === 'active',
    );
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
        warn: (msg, meta) => this.logger.warn(`[${pluginId}] ${msg}`, meta),
        error: (msg, meta) => this.logger.error(`[${pluginId}] ${msg}`, meta),
      },
      services: {
        provide: (token, service) => {
          this.services.set(token, service);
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
