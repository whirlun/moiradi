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

export interface PluginI18nView {
  createTranslator(locale?: string | null, customCatalogs?: ScopedLocaleCatalogs): Translator;
  registerLocale(descriptor: LocaleDescriptor, messages?: Readonly<Record<string, string>>): void;
  registerLocaleMessages(locale: string, entries: Readonly<Record<string, string>>): void;
}

export interface PluginContext<TSettings = Record<string, unknown>> {
  readonly pluginId: string;
  readonly logger: PluginLogger;
  readonly services: ServiceRegistryView;
  readonly events: EventRegistryView;
  readonly hooks: HookRegistryView;
  readonly slots: SlotRegistryView;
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
