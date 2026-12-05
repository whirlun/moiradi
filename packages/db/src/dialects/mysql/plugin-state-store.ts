import type { PluginLifecycleState } from '@moiradi/shared';
import type {
  PersistedPluginStateRecord,
  PluginStateStore,
  UpsertPluginStateInput,
} from '../../plugin-state-store.js';
import type { MysqlMoiradiDb } from './client.js';
import { mrPlugins } from './schema/ring0.js';

export function createMysqlPluginStateStore(db: MysqlMoiradiDb): PluginStateStore {
  return {
    async listAll(): Promise<readonly PersistedPluginStateRecord[]> {
      const rows = await db.select().from(mrPlugins);
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        version: r.version,
        ring: r.ring,
        state: r.state as PluginLifecycleState,
        settingsJson: r.settingsJson ?? {},
        installedAt: r.installedAt,
        updatedAt: r.updatedAt,
      }));
    },

    async upsert(input: UpsertPluginStateInput): Promise<void> {
      await db
        .insert(mrPlugins)
        .values({
          id: input.id,
          name: input.name,
          version: input.version,
          ring: input.ring,
          state: input.state,
          settingsJson: input.settingsJson,
          installedAt: input.now,
          updatedAt: input.now,
        })
        .onDuplicateKeyUpdate({
          set: {
            name: input.name,
            version: input.version,
            ring: input.ring,
            state: input.state,
            settingsJson: input.settingsJson,
            updatedAt: input.now,
          },
        });
    },
  };
}
