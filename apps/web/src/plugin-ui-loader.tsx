import type { PluginUiPageDescriptor, PluginUiSlotDescriptor } from '@moiradi/shared';
import { type ComponentType, type ReactNode, useEffect, useState } from 'react';
import { PluginSlotErrorBoundary } from './theme-boundary.js';

export type PluginUiModuleImporter = (entryUrl: string) => Promise<Record<string, unknown>>;

export interface PluginUiComponentProps {
  readonly pluginId: string;
  readonly pluginSlug: string;
  readonly path?: string;
  readonly onNavigate?: (path: string) => void;
}

export interface LoadPluginUiOptions {
  readonly importer?: PluginUiModuleImporter;
  readonly timeoutMs?: number;
}

const SAFE_ENTRY_URL_RE =
  /^\/assets\/plugins\/[a-z0-9][a-z0-9_-]{0,63}\/(?:[a-z0-9._-]+\/)*[a-z0-9._-]+\.(?:js|mjs)$/i;
const SAFE_EXPORT_NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;
const DISALLOWED_EXPORT_NAMES = new Set(['__proto__', 'constructor', 'prototype']);
const DEFAULT_LOAD_TIMEOUT_MS = 5_000;

const moduleCache = new Map<string, Promise<Record<string, unknown>>>();

export function clearPluginUiModuleCache(): void {
  moduleCache.clear();
}

export function isPluginUiSafeMode(search: string): boolean {
  if (!search) return false;
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  return params.get('plugins') === 'safe' || params.get('safe') === '1';
}

export function isSafePluginUiEntryUrl(entryUrl: string): boolean {
  if (!SAFE_ENTRY_URL_RE.test(entryUrl)) return false;
  const segments = entryUrl.split('/');
  for (const seg of segments) {
    if (seg === '.' || seg === '..') return false;
  }
  return true;
}

export async function defaultPluginUiImporter(entryUrl: string): Promise<Record<string, unknown>> {
  if (!isSafePluginUiEntryUrl(entryUrl)) {
    throw new Error(`Refusing to load invalid plugin UI module specifier: ${entryUrl}`);
  }
  return (await import(/* @vite-ignore */ entryUrl)) as Record<string, unknown>;
}

/**
 * Dynamically imports a plugin's ESM UI bundle (sharing the host's vendor import map),
 * enforcing strict `/assets/plugins/<slug>/*.js|mjs` specifier validation, own-property
 * export resolution (blocking prototype keys), and a load timeout with cache eviction.
 */
export async function loadPluginUiComponent(
  entryUrl: string,
  exportName = 'default',
  optionsOrImporter?: LoadPluginUiOptions | PluginUiModuleImporter,
): Promise<ComponentType<PluginUiComponentProps>> {
  if (!isSafePluginUiEntryUrl(entryUrl)) {
    throw new Error(`Refusing to load invalid plugin UI module specifier: ${entryUrl}`);
  }
  if (!SAFE_EXPORT_NAME_RE.test(exportName) || DISALLOWED_EXPORT_NAMES.has(exportName)) {
    throw new Error(`Refusing to resolve disallowed plugin UI export name: "${exportName}"`);
  }

  const options: LoadPluginUiOptions =
    typeof optionsOrImporter === 'function'
      ? { importer: optionsOrImporter }
      : (optionsOrImporter ?? {});
  const importer = options.importer ?? defaultPluginUiImporter;
  const timeoutMs = options.timeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS;

  let pending = moduleCache.get(entryUrl);
  if (!pending) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    pending = Promise.race([
      importer(entryUrl),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Plugin UI module "${entryUrl}" load timed out`)),
          timeoutMs,
        );
      }),
    ])
      .finally(() => {
        if (timer !== undefined) clearTimeout(timer);
      })
      .catch((err) => {
        moduleCache.delete(entryUrl);
        throw err;
      });
    moduleCache.set(entryUrl, pending);
  }

  const mod = await pending;
  if (typeof mod !== 'object' || mod === null || !Object.hasOwn(mod, exportName)) {
    throw new Error(
      `Plugin UI module "${entryUrl}" does not export a React component named "${exportName}".`,
    );
  }
  const candidate = mod[exportName];
  if (typeof candidate !== 'function') {
    throw new Error(
      `Plugin UI module "${entryUrl}" does not export a React component named "${exportName}".`,
    );
  }
  return candidate as ComponentType<PluginUiComponentProps>;
}

export interface DynamicPluginSlotProps {
  readonly descriptor: PluginUiSlotDescriptor;
  readonly onNavigate?: (path: string) => void;
  readonly importer?: PluginUiModuleImporter;
  readonly timeoutMs?: number;
  readonly safeMode?: boolean;
  readonly fallback?: ReactNode;
  readonly onError?: (error: Error, pluginId: string) => void;
}

function DynamicPluginComponentRunner({
  pluginId,
  pluginSlug,
  entryUrl,
  exportName,
  path,
  onNavigate,
  importer,
  timeoutMs,
  loadingFallback,
}: {
  readonly pluginId: string;
  readonly pluginSlug: string;
  readonly entryUrl: string;
  readonly exportName: string;
  readonly path?: string;
  readonly onNavigate?: (path: string) => void;
  readonly importer?: PluginUiModuleImporter;
  readonly timeoutMs?: number;
  readonly loadingFallback?: ReactNode;
}) {
  const [Loaded, setLoaded] = useState<ComponentType<PluginUiComponentProps> | null>(null);
  const [loadError, setLoadError] = useState<Error | null>(null);

  useEffect(() => {
    let active = true;
    loadPluginUiComponent(entryUrl, exportName, {
      ...(importer !== undefined ? { importer } : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    })
      .then((Comp) => {
        if (active) setLoaded(() => Comp);
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof Error ? err : new Error(String(err)));
      });
    return () => {
      active = false;
    };
  }, [entryUrl, exportName, importer, timeoutMs]);

  if (loadError) {
    throw loadError;
  }
  if (!Loaded) {
    return <>{loadingFallback ?? null}</>;
  }
  return (
    <Loaded
      pluginId={pluginId}
      pluginSlug={pluginSlug}
      {...(path !== undefined ? { path } : {})}
      {...(onNavigate !== undefined ? { onNavigate } : {})}
    />
  );
}

/**
 * Renders a dynamically loaded ESM plugin slot component inside an isolated
 * `PluginSlotErrorBoundary` so a throwing plugin can never crash the host shell.
 */
export function DynamicPluginSlot({
  descriptor,
  onNavigate,
  importer,
  timeoutMs,
  safeMode,
  fallback,
  onError,
}: DynamicPluginSlotProps) {
  const inSafeMode =
    safeMode ?? (typeof window !== 'undefined' && isPluginUiSafeMode(window.location.search));
  if (inSafeMode) {
    return null;
  }
  return (
    <PluginSlotErrorBoundary
      pluginId={descriptor.pluginId}
      {...(fallback !== undefined ? { fallback } : {})}
      {...(onError !== undefined ? { onError } : {})}
    >
      <DynamicPluginComponentRunner
        pluginId={descriptor.pluginId}
        pluginSlug={descriptor.pluginSlug}
        entryUrl={descriptor.entryUrl}
        exportName={descriptor.exportName}
        {...(onNavigate !== undefined ? { onNavigate } : {})}
        {...(importer !== undefined ? { importer } : {})}
        {...(timeoutMs !== undefined ? { timeoutMs } : {})}
      />
    </PluginSlotErrorBoundary>
  );
}

export interface DynamicPluginPageProps {
  readonly descriptor: PluginUiPageDescriptor;
  readonly onNavigate?: (path: string) => void;
  readonly importer?: PluginUiModuleImporter;
  readonly timeoutMs?: number;
  readonly safeMode?: boolean;
  readonly fallback?: ReactNode;
  readonly loadingFallback?: ReactNode;
  readonly onError?: (error: Error, pluginId: string) => void;
}

/**
 * Renders a dynamically loaded ESM plugin page inside an isolated `PluginSlotErrorBoundary`.
 */
export function DynamicPluginPage({
  descriptor,
  onNavigate,
  importer,
  timeoutMs,
  safeMode,
  fallback,
  loadingFallback,
  onError,
}: DynamicPluginPageProps) {
  const inSafeMode =
    safeMode ?? (typeof window !== 'undefined' && isPluginUiSafeMode(window.location.search));
  if (inSafeMode) {
    return <>{fallback ?? null}</>;
  }
  return (
    <PluginSlotErrorBoundary
      pluginId={descriptor.pluginId}
      {...(fallback !== undefined ? { fallback } : {})}
      {...(onError !== undefined ? { onError } : {})}
    >
      <DynamicPluginComponentRunner
        pluginId={descriptor.pluginId}
        pluginSlug={descriptor.pluginSlug}
        entryUrl={descriptor.entryUrl}
        exportName={descriptor.exportName}
        path={descriptor.path}
        {...(onNavigate !== undefined ? { onNavigate } : {})}
        {...(importer !== undefined ? { importer } : {})}
        {...(timeoutMs !== undefined ? { timeoutMs } : {})}
        {...(loadingFallback !== undefined ? { loadingFallback } : {})}
      />
    </PluginSlotErrorBoundary>
  );
}
