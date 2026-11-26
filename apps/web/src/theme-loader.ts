import {
  type ThemeComponentMap,
  type ThemeDefinition,
  ThemeManifestSchema,
} from '@moiradi/theme-sdk';

export interface LoadedThemeResult {
  readonly theme: ThemeDefinition;
  readonly usedFallback: boolean;
  readonly fallbackReason?: string;
}

export interface LoadActiveThemeOptions {
  readonly fallback: ThemeDefinition;
  readonly safeMode?: boolean;
  readonly timeoutMs?: number;
  readonly importer?: () => Promise<unknown>;
}

const DISALLOWED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isSafeModeRequested(search: string): boolean {
  if (!search) return false;
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  return params.get('theme') === 'safe';
}

function mergeComponentMaps(
  base: ThemeComponentMap | undefined,
  override: ThemeComponentMap | undefined,
): ThemeComponentMap {
  const merged: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  if (base) {
    for (const [key, val] of Object.entries(base)) {
      if (!DISALLOWED_KEYS.has(key) && val !== undefined) {
        merged[key] = val;
      }
    }
  }
  if (override) {
    for (const [key, val] of Object.entries(override)) {
      if (!DISALLOWED_KEYS.has(key) && val !== undefined) {
        merged[key] = val;
      }
    }
  }
  return merged;
}

/**
 * Safely merges a partial theme pack over the built-in `default-native` fallback
 * while blocking prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
 */
export function resolveThemePack(
  active: ThemeDefinition,
  fallback: ThemeDefinition,
): ThemeDefinition {
  const pages = mergeComponentMaps(fallback.pages, active.pages);
  const layouts = mergeComponentMaps(fallback.layouts, active.layouts);
  const components = mergeComponentMaps(fallback.components, active.components);
  const Layout = active.Layout ?? fallback.Layout;

  return {
    manifest: active.manifest,
    ...(active.extends !== undefined ? { extends: active.extends } : {}),
    ...(Layout !== undefined ? { Layout } : {}),
    layouts,
    pages,
    components,
  };
}

function extractThemeCandidate(mod: unknown): ThemeDefinition | null {
  if (typeof mod !== 'object' || mod === null) {
    return null;
  }
  const candidate =
    'default' in mod && typeof (mod as { default?: unknown }).default === 'object'
      ? (mod as { default: unknown }).default
      : mod;

  if (typeof candidate !== 'object' || candidate === null || !('manifest' in candidate)) {
    return null;
  }

  const parsedManifest = ThemeManifestSchema.safeParse(
    (candidate as { manifest?: unknown }).manifest,
  );
  if (!parsedManifest.success) {
    return null;
  }

  const obj = candidate as Partial<ThemeDefinition>;
  return {
    manifest: parsedManifest.data,
    ...(typeof obj.extends === 'string' ? { extends: obj.extends } : {}),
    ...(obj.Layout !== undefined ? { Layout: obj.Layout } : {}),
    ...(obj.layouts && typeof obj.layouts === 'object' ? { layouts: obj.layouts } : {}),
    ...(obj.pages && typeof obj.pages === 'object' ? { pages: obj.pages } : {}),
    ...(obj.components && typeof obj.components === 'object' ? { components: obj.components } : {}),
  };
}

/**
 * Dynamically loads `@moiradi/theme-active` with timeout + manifest validation + safe fallback.
 */
export async function loadActiveThemePack(
  options: LoadActiveThemeOptions,
): Promise<LoadedThemeResult> {
  if (options.safeMode) {
    return {
      theme: options.fallback,
      usedFallback: true,
      fallbackReason: 'safe_mode',
    };
  }

  const timeoutMs = options.timeoutMs ?? 4_000;
  const importer =
    options.importer ??
    (() => {
      const specifier = '@moiradi/theme-active';
      return import(/* @vite-ignore */ specifier);
    });

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const mod = await Promise.race([
      importer(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Theme load timed out')), timeoutMs);
      }),
    ]);

    const parsed = extractThemeCandidate(mod);
    if (!parsed) {
      return {
        theme: options.fallback,
        usedFallback: true,
        fallbackReason: 'invalid_theme_manifest',
      };
    }

    return {
      theme: resolveThemePack(parsed, options.fallback),
      usedFallback: false,
    };
  } catch (err) {
    return {
      theme: options.fallback,
      usedFallback: true,
      fallbackReason: err instanceof Error ? err.message : 'theme_load_failed',
    };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
