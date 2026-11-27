import type { UserStatus } from '@moiradi/shared';
import { and, asc, desc, eq, like, or, sql } from 'drizzle-orm';
import type { AdminStore, AuditLogRecord } from '../../admin-store.js';
import { escapeLikePattern } from '../../search-store.js';
import type { MysqlMoiradiDb } from './client.js';
import { mrAuditLog, mrSettings, mrUsers } from './schema/ring0.js';

export function createMysqlAdminStore(db: MysqlMoiradiDb): AdminStore {
  return {
    async getSetting(key) {
      const rows = await db.select().from(mrSettings).where(eq(mrSettings.key, key)).limit(1);
      return rows[0] ?? null;
    },

    async listSettings() {
      return db.select().from(mrSettings).orderBy(asc(mrSettings.key));
    },

    async upsertSetting(key, valueJson, updatedAt) {
      await db
        .insert(mrSettings)
        .values({ key, valueJson, updatedAt })
        .onDuplicateKeyUpdate({ set: { valueJson, updatedAt } });
      return { key, valueJson, updatedAt };
    },

    async appendAuditLog(input) {
      const ip = input.ip ?? '';
      const metadataJson = input.metadataJson ?? {};
      const [res] = await db.insert(mrAuditLog).values({
        actorUserId: input.actorUserId,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        ip,
        metadataJson,
        createdAt: input.createdAt,
      });
      const record: AuditLogRecord = {
        id: Number(res.insertId),
        actorUserId: input.actorUserId,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        ip,
        metadataJson,
        createdAt: input.createdAt,
      };
      return record;
    },

    async listAuditLogs(input) {
      const conditions = [];
      if (input.action) conditions.push(eq(mrAuditLog.action, input.action));
      if (input.actorUserId !== undefined) {
        conditions.push(eq(mrAuditLog.actorUserId, input.actorUserId));
      }
      if (input.targetType) conditions.push(eq(mrAuditLog.targetType, input.targetType));

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
      const offset = (input.page - 1) * input.pageSize;

      const [rows, countRows] = await Promise.all([
        whereClause
          ? db
              .select()
              .from(mrAuditLog)
              .where(whereClause)
              .orderBy(desc(mrAuditLog.id))
              .limit(input.pageSize)
              .offset(offset)
          : db
              .select()
              .from(mrAuditLog)
              .orderBy(desc(mrAuditLog.id))
              .limit(input.pageSize)
              .offset(offset),
        whereClause
          ? db.select({ count: sql<number>`count(*)` }).from(mrAuditLog).where(whereClause)
          : db.select({ count: sql<number>`count(*)` }).from(mrAuditLog),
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
      if (input.status) conditions.push(eq(mrUsers.status, input.status));
      if (input.query) {
        const pattern = `%${escapeLikePattern(input.query)}%`;
        conditions.push(or(like(mrUsers.username, pattern), like(mrUsers.email, pattern)));
      }
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
      const offset = (input.page - 1) * input.pageSize;

      const [rows, countRows] = await Promise.all([
        whereClause
          ? db
              .select({
                id: mrUsers.id,
                username: mrUsers.username,
                email: mrUsers.email,
                status: mrUsers.status,
                createdAt: mrUsers.createdAt,
              })
              .from(mrUsers)
              .where(whereClause)
              .orderBy(desc(mrUsers.id))
              .limit(input.pageSize)
              .offset(offset)
          : db
              .select({
                id: mrUsers.id,
                username: mrUsers.username,
                email: mrUsers.email,
                status: mrUsers.status,
                createdAt: mrUsers.createdAt,
              })
              .from(mrUsers)
              .orderBy(desc(mrUsers.id))
              .limit(input.pageSize)
              .offset(offset),
        whereClause
          ? db.select({ count: sql<number>`count(*)` }).from(mrUsers).where(whereClause)
          : db.select({ count: sql<number>`count(*)` }).from(mrUsers),
      ]);

      return {
        items: rows.map((r) => ({ ...r, status: r.status as UserStatus })),
        total: Number(countRows[0]?.count ?? 0),
        page: input.page,
        pageSize: input.pageSize,
      };
    },

    async updateUserStatus(userId, status, updatedAt) {
      const [res] = await db
        .update(mrUsers)
        .set({ status, updatedAt })
        .where(eq(mrUsers.id, userId));
      return Number(res.affectedRows ?? 0) > 0;
    },
  };
}
