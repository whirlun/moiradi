import type { UserStatus } from '@moiradi/shared';
import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm';
import type { AdminStore } from '../../admin-store.js';
import { escapeLikePattern } from '../../search-store.js';
import type { PostgresMoiradiDb } from './client.js';
import { pgMrAuditLog, pgMrSettings, pgMrUsers } from './schema/ring0.js';

export function createPostgresAdminStore(db: PostgresMoiradiDb): AdminStore {
  return {
    async getSetting(key) {
      const rows = await db.select().from(pgMrSettings).where(eq(pgMrSettings.key, key)).limit(1);
      return rows[0] ?? null;
    },

    async listSettings() {
      return db.select().from(pgMrSettings).orderBy(asc(pgMrSettings.key));
    },

    async upsertSetting(key, valueJson, updatedAt) {
      await db.insert(pgMrSettings).values({ key, valueJson, updatedAt }).onConflictDoUpdate({
        target: pgMrSettings.key,
        set: { valueJson, updatedAt },
      });
      return { key, valueJson, updatedAt };
    },

    async appendAuditLog(input) {
      const ip = input.ip ?? '';
      const metadataJson = input.metadataJson ?? {};
      const rows = await db
        .insert(pgMrAuditLog)
        .values({
          actorUserId: input.actorUserId,
          action: input.action,
          targetType: input.targetType,
          targetId: input.targetId,
          ip,
          metadataJson,
          createdAt: input.createdAt,
        })
        .returning();
      const inserted = rows[0];
      if (!inserted) {
        throw new Error('Failed to insert audit log row');
      }
      return inserted;
    },

    async listAuditLogs(input) {
      const conditions = [];
      if (input.action) conditions.push(eq(pgMrAuditLog.action, input.action));
      if (input.actorUserId !== undefined) {
        conditions.push(eq(pgMrAuditLog.actorUserId, input.actorUserId));
      }
      if (input.targetType) conditions.push(eq(pgMrAuditLog.targetType, input.targetType));

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
      const offset = (input.page - 1) * input.pageSize;

      const [rows, countRows] = await Promise.all([
        whereClause
          ? db
              .select()
              .from(pgMrAuditLog)
              .where(whereClause)
              .orderBy(desc(pgMrAuditLog.id))
              .limit(input.pageSize)
              .offset(offset)
          : db
              .select()
              .from(pgMrAuditLog)
              .orderBy(desc(pgMrAuditLog.id))
              .limit(input.pageSize)
              .offset(offset),
        whereClause
          ? db.select({ count: sql<number>`count(*)` }).from(pgMrAuditLog).where(whereClause)
          : db.select({ count: sql<number>`count(*)` }).from(pgMrAuditLog),
      ]);

      return {
        items: rows,
        total: Number(countRows[0]?.count ?? 0),
        page: input.page,
        pageSize: input.pageSize,
      };
    },

    async listUsers(input) {
      const conditions = [];
      if (input.status) conditions.push(eq(pgMrUsers.status, input.status));
      if (input.query) {
        const pattern = `%${escapeLikePattern(input.query)}%`;
        conditions.push(or(ilike(pgMrUsers.username, pattern), ilike(pgMrUsers.email, pattern)));
      }
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
      const offset = (input.page - 1) * input.pageSize;

      const [rows, countRows] = await Promise.all([
        whereClause
          ? db
              .select({
                id: pgMrUsers.id,
                username: pgMrUsers.username,
                email: pgMrUsers.email,
                status: pgMrUsers.status,
                createdAt: pgMrUsers.createdAt,
              })
              .from(pgMrUsers)
              .where(whereClause)
              .orderBy(desc(pgMrUsers.id))
              .limit(input.pageSize)
              .offset(offset)
          : db
              .select({
                id: pgMrUsers.id,
                username: pgMrUsers.username,
                email: pgMrUsers.email,
                status: pgMrUsers.status,
                createdAt: pgMrUsers.createdAt,
              })
              .from(pgMrUsers)
              .orderBy(desc(pgMrUsers.id))
              .limit(input.pageSize)
              .offset(offset),
        whereClause
          ? db.select({ count: sql<number>`count(*)` }).from(pgMrUsers).where(whereClause)
          : db.select({ count: sql<number>`count(*)` }).from(pgMrUsers),
      ]);

      return {
        items: rows.map((r) => ({ ...r, status: r.status as UserStatus })),
        total: Number(countRows[0]?.count ?? 0),
        page: input.page,
        pageSize: input.pageSize,
      };
    },

    async updateUserStatus(userId, status, updatedAt) {
      const rows = await db
        .update(pgMrUsers)
        .set({ status, updatedAt })
        .where(eq(pgMrUsers.id, userId))
        .returning({ id: pgMrUsers.id });
      return rows.length > 0;
    },
  };
}
