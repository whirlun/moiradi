import type { DbHandle } from './client.js';
import { createMysqlPluginKvStore } from './dialects/mysql/plugin-kv-store.js';
import { createPostgresPluginKvStore } from './dialects/postgres/plugin-kv-store.js';

export interface PluginKvEntry<T = unknown> {
  readonly key: string;
  readonly value: T;
  readonly updatedAt: Date;
}

export interface PluginKvSetOptions {
  readonly expiresAt?: Date | null;
}

export interface PluginKvListOptions {
  readonly prefix?: string;
  readonly limit?: number;
  readonly offset?: number;
}

/**
 * Multi-dialect database store backed by the Ring-0 `mr_plugin_kv` table.
 * Every operation is strictly scoped by `pluginId` so Ring-2 plugins cannot
 * read or mutate another plugin's persisted state.
 */
export interface PluginKvStore {
  get<T = unknown>(pluginId: string, key: string): Promise<T | null>;
  set<T = unknown>(
    pluginId: string,
    key: string,
    value: T,
    options?: PluginKvSetOptions,
  ): Promise<void>;
  /**
   * Atomically inserts `(pluginId, key)` only if it does not already exist (or is expired).
   * Returns `true` if inserted, `false` if an active key already existed.
   */
  setIfAbsent<T = unknown>(
    pluginId: string,
    key: string,
    value: T,
    options?: PluginKvSetOptions,
  ): Promise<boolean>;
  delete(pluginId: string, key: string): Promise<boolean>;
  list<T = unknown>(
    pluginId: string,
    options?: PluginKvListOptions,
  ): Promise<readonly PluginKvEntry<T>[]>;
}

export function createPluginKvStore(handle: DbHandle): PluginKvStore {
  if (handle.dialect === 'mysql') {
    return createMysqlPluginKvStore(handle.db);
  }
  return createPostgresPluginKvStore(handle.db);
}
