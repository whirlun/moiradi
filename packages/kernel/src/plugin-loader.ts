import type { PluginDefinition } from '@moiradi/plugin-sdk';
import { MoiradiError } from '@moiradi/shared';
import type { MoiradiKernel } from './kernel.js';

function isPluginDefinition(candidate: unknown): candidate is PluginDefinition {
  if (!candidate || typeof candidate !== 'object') return false;
  const manifest = (candidate as { manifest?: unknown }).manifest;
  if (!manifest || typeof manifest !== 'object') return false;
  const m = manifest as Record<string, unknown>;
  const { id, name, version } = m;
  return (
    typeof id === 'string' &&
    id.trim().length > 0 &&
    typeof name === 'string' &&
    name.trim().length > 0 &&
    typeof version === 'string' &&
    version.trim().length > 0
  );
}

/**
 * Dynamically loads a Ring-2 plugin from an ESM module specifier (file URL or package name),
 * validates its manifest, forces `ring: 2` isolation for externally loaded plugins,
 * and returns the validated `PluginDefinition`.
 */
export async function loadPluginFromModule(specifier: string): Promise<PluginDefinition> {
  let mod: Record<string, unknown>;
  try {
    mod = (await import(specifier)) as Record<string, unknown>;
  } catch (err) {
    throw new MoiradiError(
      'PLUGIN_LOAD_FAILED',
      `Unable to import plugin module "${specifier}": ${err instanceof Error ? err.message : String(err)}`,
      500,
    );
  }

  const { default: defaultExport, plugin: namedPlugin } = mod;
  const raw = isPluginDefinition(defaultExport)
    ? defaultExport
    : isPluginDefinition(namedPlugin)
      ? namedPlugin
      : null;

  if (!raw) {
    throw new MoiradiError(
      'PLUGIN_INVALID_EXPORT',
      `Module "${specifier}" does not export a valid Moiradi PluginDefinition (expected default or named "plugin" export).`,
      400,
    );
  }

  // External runtime-loaded plugins are strictly Ring 2 (privilege ring is host-granted via registerPlugin)
  return {
    ...raw,
    manifest: {
      id: raw.manifest.id,
      name: raw.manifest.name,
      version: raw.manifest.version,
      ...(raw.manifest.routePrefix !== undefined ? { routePrefix: raw.manifest.routePrefix } : {}),
      ...(raw.manifest.requires !== undefined ? { requires: raw.manifest.requires } : {}),
    },
  };
}

/**
 * Loads an external Ring-2 plugin module, registers it with the kernel, and optionally
 * enables it immediately if `autoEnable` is true (defaults to true).
 */
export async function installPluginFromModule(
  kernel: MoiradiKernel,
  specifier: string,
  options: {
    readonly initialSettings?: Record<string, unknown>;
    readonly autoEnable?: boolean;
  } = {},
): Promise<PluginDefinition> {
  const definition = await loadPluginFromModule(specifier);
  kernel.registerPlugin(definition, options.initialSettings ?? {});
  if (options.autoEnable ?? true) {
    await kernel.enablePlugin(definition.manifest.id);
  }
  return definition;
}
