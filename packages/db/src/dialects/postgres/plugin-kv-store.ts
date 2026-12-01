import { and, asc, eq, gt, isNull, like, lte, or } from 'drizzle-orm';
import type {
  PluginKvEntry,
  PluginKvListOptions,
  PluginKvSetOptions,
  PluginKvStore,
} from '../../plugin-kv-store.js';
import type { PostgresMoiradiDb } from './client.js';
import { pgMrPluginKv } from './schema/ring0.js';

function escapeLikePrefix(prefix: string): string {
  return prefix.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function createPostgresPluginKvStore(db: PostgresMoiradiDb): PluginKvStore {
  return {
    async get<T = unknown>(pluginId: string, key: string): Promise<T | null> {
      const now = new Date();
      const rows = await db
        .select({ valueJson: pgMrPluginKv.valueJson })
        .from(pgMrPluginKv)
        .where(
          and(
            eq(pgMrPluginKv.pluginId, pluginId),
            eq(pgMrPluginKv.key, key),
            or(isNull(pgMrPluginKv.expiresAt), gt(pgMrPluginKv.expiresAt, now)),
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
        .insert(pgMrPluginKv)
        .values({
          pluginId,
          key,
          valueJson: value,
          expiresAt,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [pgMrPluginKv.pluginId, pgMrPluginKv.key],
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
      await db
        .delete(pgMrPluginKv)
        .where(
          and(
            eq(pgMrPluginKv.pluginId, pluginId),
            eq(pgMrPluginKv.key, key),
            lte(pgMrPluginKv.expiresAt, now),
          ),
        );

      const inserted = await db
        .insert(pgMrPluginKv)
        .values({
          pluginId,
          key,
          valueJson: value,
          expiresAt,
          updatedAt: now,
        })
        .onConflictDoNothing({
          target: [pgMrPluginKv.pluginId, pgMrPluginKv.key],
        })
        .returning({ key: pgMrPluginKv.key });
      return inserted.length > 0;
    },

    async delete(pluginId: string, key: string): Promise<boolean> {
      const deleted = await db
        .delete(pgMrPluginKv)
        .where(and(eq(pgMrPluginKv.pluginId, pluginId), eq(pgMrPluginKv.key, key)))
        .returning({ key: pgMrPluginKv.key });
      return deleted.length > 0;
    },

    async list<T = unknown>(
      pluginId: string,
      options?: PluginKvListOptions,
    ): Promise<readonly PluginKvEntry<T>[]> {
      const now = new Date();
      const conditions = [
        eq(pgMrPluginKv.pluginId, pluginId),
        or(isNull(pgMrPluginKv.expiresAt), gt(pgMrPluginKv.expiresAt, now)),
      ];
      if (options?.prefix) {
        conditions.push(like(pgMrPluginKv.key, `${escapeLikePrefix(options.prefix)}%`));
      }
      const limit = Math.min(1000, Math.max(1, options?.limit ?? 100));
      const offset = Math.max(0, options?.offset ?? 0);
      const rows = await db
        .select({
          key: pgMrPluginKv.key,
          valueJson: pgMrPluginKv.valueJson,
          updatedAt: pgMrPluginKv.updatedAt,
        })
        .from(pgMrPluginKv)
        .where(and(...conditions))
        .orderBy(asc(pgMrPluginKv.key))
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
