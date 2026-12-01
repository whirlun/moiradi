import { and, asc, eq, gt, isNull, like, lte, or } from 'drizzle-orm';
import type {
  PluginKvEntry,
  PluginKvListOptions,
  PluginKvSetOptions,
  PluginKvStore,
} from '../../plugin-kv-store.js';
import type { MysqlMoiradiDb } from './client.js';
import { mrPluginKv } from './schema/ring0.js';

function escapeLikePrefix(prefix: string): string {
  return prefix.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function createMysqlPluginKvStore(db: MysqlMoiradiDb): PluginKvStore {
  return {
    async get<T = unknown>(pluginId: string, key: string): Promise<T | null> {
      const now = new Date();
      const rows = await db
        .select({ valueJson: mrPluginKv.valueJson })
        .from(mrPluginKv)
        .where(
          and(
            eq(mrPluginKv.pluginId, pluginId),
            eq(mrPluginKv.key, key),
            or(isNull(mrPluginKv.expiresAt), gt(mrPluginKv.expiresAt, now)),
          ),
        )
        .limit(1);
      const row = rows[0];
      return row ? (row.valueJson as T) : null;
    },

    async set<T = unknown>(
      pluginId: string,
      key: string,
      value: T,
      options?: PluginKvSetOptions,
    ): Promise<void> {
      const now = new Date();
      const expiresAt = options?.expiresAt ?? null;
      await db
        .insert(mrPluginKv)
        .values({
          pluginId,
          key,
          valueJson: value,
          expiresAt,
          updatedAt: now,
        })
        .onDuplicateKeyUpdate({
          set: {
            valueJson: value,
            expiresAt,
            updatedAt: now,
          },
        });
    },

    async setIfAbsent<T = unknown>(
      pluginId: string,
      key: string,
      value: T,
      options?: PluginKvSetOptions,
    ): Promise<boolean> {
      const now = new Date();
      const expiresAt = options?.expiresAt ?? null;
      // Purge expired row for this key first so expired locks/entries can be reclaimed
      await db
        .delete(mrPluginKv)
        .where(
          and(
            eq(mrPluginKv.pluginId, pluginId),
            eq(mrPluginKv.key, key),
            lte(mrPluginKv.expiresAt, now),
          ),
        );

      const [result] = await db.insert(mrPluginKv).ignore().values({
        pluginId,
        key,
        valueJson: value,
        expiresAt,
        updatedAt: now,
      });
      return Number(result.affectedRows ?? 0) > 0;
    },

    async delete(pluginId: string, key: string): Promise<boolean> {
      const [result] = await db
        .delete(mrPluginKv)
        .where(and(eq(mrPluginKv.pluginId, pluginId), eq(mrPluginKv.key, key)));
      return Number(result.affectedRows ?? 0) > 0;
    },

    async list<T = unknown>(
      pluginId: string,
      options?: PluginKvListOptions,
    ): Promise<readonly PluginKvEntry<T>[]> {
      const now = new Date();
      const conditions = [
        eq(mrPluginKv.pluginId, pluginId),
        or(isNull(mrPluginKv.expiresAt), gt(mrPluginKv.expiresAt, now)),
      ];
      if (options?.prefix) {
        conditions.push(like(mrPluginKv.key, `${escapeLikePrefix(options.prefix)}%`));
      }
      const limit = Math.min(1000, Math.max(1, options?.limit ?? 100));
      const offset = Math.max(0, options?.offset ?? 0);
      const rows = await db
        .select({
          key: mrPluginKv.key,
          valueJson: mrPluginKv.valueJson,
          updatedAt: mrPluginKv.updatedAt,
        })
        .from(mrPluginKv)
        .where(and(...conditions))
        .orderBy(asc(mrPluginKv.key))
        .limit(limit)
        .offset(offset);
      return rows.map((row) => ({
        key: row.key,
        value: row.valueJson as T,
        updatedAt: row.updatedAt,
      }));
    },
  };
}
