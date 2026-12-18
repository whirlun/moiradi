import { access, readFile, readdir, realpath } from 'node:fs/promises';
import * as nodeModule from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PluginDefinition } from '@moiradi/plugin-sdk';

const RING2_ALLOWED_HOST_PACKAGES = new Set(['@moiradi/plugin-sdk', '@moiradi/shared']);
const registeredExternalRoots = new Set<string>();

/**
 * Registers a Node 22 ESM `registerHooks` resolver scoped strictly to external plugin
 * directories so Ring-2 plugins mounted under `/data/plugins/` can resolve
 * `@moiradi/plugin-sdk` and `@moiradi/shared` from the host's `/app/node_modules`
 * while remaining air-gapped from Ring-0/Ring-1 internal packages.
 */
function ensureExternalSdkResolveHook(realPluginsRoot: string): void {
  const rootUrlPrefix = `${pathToFileURL(realPluginsRoot).href.replace(/\/+$/, '')}/`;
  if (registeredExternalRoots.has(rootUrlPrefix)) {
    return;
  }
  const maybeRegisterHooks = (
    nodeModule as unknown as {
      readonly registerHooks?: (hooks: {
        readonly resolve?: (
          specifier: string,
          context: { readonly parentURL?: string },
          nextResolve: (specifier: string, context?: { readonly parentURL?: string }) => unknown,
        ) => unknown;
      }) => void;
    }
  ).registerHooks;

  if (typeof maybeRegisterHooks !== 'function') {
    return;
  }
  registeredExternalRoots.add(rootUrlPrefix);
  maybeRegisterHooks({
    resolve(specifier, context, nextResolve) {
      if (
        context.parentURL?.startsWith(rootUrlPrefix) &&
        RING2_ALLOWED_HOST_PACKAGES.has(specifier)
      ) {
        return nextResolve(specifier, { ...context, parentURL: import.meta.url });
      }
      return nextResolve(specifier, context);
    },
  });
}

export interface ExternalPluginLoadError {
  readonly dir: string;
  readonly reason: string;
}

export interface ExternalPluginsLoadResult {
  readonly loaded: readonly PluginDefinition[];
  readonly failed: readonly ExternalPluginLoadError[];
}

function isPluginDefinition(value: unknown): value is PluginDefinition {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const candidate = value as { readonly manifest?: unknown };
  if (!candidate.manifest || typeof candidate.manifest !== 'object') {
    return false;
  }
  const { id, name, version } = candidate.manifest as {
    readonly id?: unknown;
    readonly name?: unknown;
    readonly version?: unknown;
  };
  return (
    typeof id === 'string' &&
    id.trim().length > 0 &&
    typeof name === 'string' &&
    name.trim().length > 0 &&
    typeof version === 'string' &&
    version.trim().length > 0
  );
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function resolvePluginEntryPoint(pluginDir: string): Promise<string | null> {
  const pkgPath = path.join(pluginDir, 'package.json');
  if (await fileExists(pkgPath)) {
    const raw = await readFile(pkgPath, 'utf8');
    const pkg = JSON.parse(raw) as {
      readonly main?: unknown;
      readonly exports?: unknown;
    };
    let relEntry: string | null = null;
    if (pkg.exports && typeof pkg.exports === 'object') {
      const dotExport = (pkg.exports as Record<string, unknown>)['.'];
      if (typeof dotExport === 'string') {
        relEntry = dotExport;
      } else if (dotExport && typeof dotExport === 'object') {
        const imp = (dotExport as { readonly import?: unknown; readonly default?: unknown }).import;
        const def = (dotExport as { readonly import?: unknown; readonly default?: unknown })
          .default;
        if (typeof imp === 'string') relEntry = imp;
        else if (typeof def === 'string') relEntry = def;
      }
    }
    if (!relEntry && typeof pkg.main === 'string') {
      relEntry = pkg.main;
    }
    if (relEntry) {
      return path.resolve(pluginDir, relEntry);
    }
  }

  for (const fallback of ['dist/index.js', 'index.js', 'index.mjs']) {
    const candidate = path.join(pluginDir, fallback);
    if (await fileExists(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Discovers and imports external Ring-2 plugins from a persistent directory (e.g. `/data/plugins`).
 * Every entry path is verified via `realpath` to prevent symlink escapes outside `pluginsDir`.
 * Callers MUST register returned definitions via `kernel.registerPlugin()` (never Ring-1).
 */
export async function loadExternalRing2Plugins(
  pluginsDir: string,
): Promise<ExternalPluginsLoadResult> {
  const loaded: PluginDefinition[] = [];
  const failed: ExternalPluginLoadError[] = [];

  if (!(await fileExists(pluginsDir))) {
    return { loaded, failed };
  }

  const realRoot = await realpath(pluginsDir);
  ensureExternalSdkResolveHook(realRoot);
  const entries = await readdir(realRoot, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.name.startsWith('.')) {
      continue;
    }
    if (!entry.isDirectory() && !entry.isSymbolicLink()) {
      continue;
    }

    const pluginDir = path.join(realRoot, entry.name);
    try {
      const realPluginDir = await realpath(pluginDir);
      if (realPluginDir !== realRoot && !realPluginDir.startsWith(`${realRoot}${path.sep}`)) {
        failed.push({ dir: entry.name, reason: 'Symlink escapes plugins directory' });
        continue;
      }

      const entryPath = await resolvePluginEntryPoint(realPluginDir);
      if (!entryPath) {
        failed.push({ dir: entry.name, reason: 'No valid entry point found' });
        continue;
      }

      const realEntry = await realpath(entryPath);
      if (!realEntry.startsWith(`${realPluginDir}${path.sep}`)) {
        failed.push({ dir: entry.name, reason: 'Entry point escapes plugin directory' });
        continue;
      }

      const mod = (await import(pathToFileURL(realEntry).href)) as Record<string, unknown>;
      const { default: defaultExport } = mod;
      const candidate = isPluginDefinition(defaultExport)
        ? defaultExport
        : Object.values(mod).find((val) => isPluginDefinition(val));
      if (!candidate) {
        failed.push({
          dir: entry.name,
          reason: 'Module does not export a valid PluginDefinition',
        });
        continue;
      }

      loaded.push(candidate);
    } catch (err) {
      failed.push({
        dir: entry.name,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { loaded, failed };
}
