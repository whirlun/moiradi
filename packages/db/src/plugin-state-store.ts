import type { PluginLifecycleState } from '@moiradi/shared';
import type { DbHandle } from './client.js';
import { createMysqlPluginStateStore } from './dialects/mysql/plugin-state-store.js';
import { createPostgresPluginStateStore } from './dialects/postgres/plugin-state-store.js';

export interface PersistedPluginStateRecord {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly ring: number;
  readonly state: PluginLifecycleState;
  readonly settingsJson: Record<string, unknown>;
  readonly installedAt: Date;
  readonly updatedAt: Date;
}

export interface UpsertPluginStateInput {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly ring: number;
  readonly state: PluginLifecycleState;
  readonly settingsJson: Record<string, unknown>;
  readonly now: Date;
}

/**
 * Multi-dialect database store backed by the Ring-0 `mr_plugins` table.
 * Persists plugin enabled/disabled states and AdminCP settings across server restarts.
 */
export interface PluginStateStore {
  listAll(): Promise<readonly PersistedPluginStateRecord[]>;
  upsert(input: UpsertPluginStateInput): Promise<void>;
}

export function createPluginStateStore(handle: DbHandle): PluginStateStore {
  if (handle.dialect === 'mysql') {
    return createMysqlPluginStateStore(handle.db);
  }
  return createPostgresPluginStateStore(handle.db);
}
