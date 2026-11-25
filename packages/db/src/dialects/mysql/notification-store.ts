import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { NotificationRecord, NotificationStore } from '../../notification-store.js';
import type { MysqlMoiradiDb } from './client.js';
import { mrNotifications } from './schema/forum.js';

function clampPage(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(value)));
}

export function createMysqlNotificationStore(db: MysqlMoiradiDb): NotificationStore {
  return {
    async create(input) {
      const category = input.category ?? 'system';
      const title = input.title ?? '';
      const payloadJson = input.payloadJson ?? {};
      const actorUserId = input.actorUserId ?? null;

      const inserted = await db.insert(mrNotifications).values({
        userId: input.userId,
        type: input.type,
        category,
        actorUserId,
        title,
        body: input.body,
        payloadJson,
        readAt: null,
        createdAt: input.createdAt,
      });

      const record: NotificationRecord = {
        id: Number(inserted[0].insertId),
        userId: input.userId,
        type: input.type,
        category,
        actorUserId,
        title,
        body: input.body,
        payloadJson,
        readAt: null,
        createdAt: input.createdAt,
      };
      return record;
    },

    async listForUser(options) {
      const page = clampPage(options.page, 1, 10_000);
      const pageSize = clampPage(options.pageSize, 20, 100);
      const offset = (page - 1) * pageSize;

      const conditions = [eq(mrNotifications.userId, options.userId)];
      if (options.unreadOnly) {
        conditions.push(isNull(mrNotifications.readAt));
      }
      if (options.category) {
        conditions.push(eq(mrNotifications.category, options.category));
      }
      const whereClause = and(...conditions);

      const [items, countRows] = await Promise.all([
        db
          .select()
          .from(mrNotifications)
          .where(whereClause)
          .orderBy(desc(mrNotifications.createdAt), desc(mrNotifications.id))
          .limit(pageSize)
          .offset(offset),
        db.select({ count: sql<number>`COUNT(*)` }).from(mrNotifications).where(whereClause),
      ]);

      return {
        items,
        total: Number(countRows[0]?.count ?? 0),
        page,
        pageSize,
      };
    },

    async countUnread(userId) {
      const rows = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(mrNotifications)
        .where(and(eq(mrNotifications.userId, userId), isNull(mrNotifications.readAt)));
      return Number(rows[0]?.count ?? 0);
    },

    async markRead(userId, notificationId, readAt) {
      const res = await db
        .update(mrNotifications)
        .set({ readAt })
        .where(
          and(
            eq(mrNotifications.id, notificationId),
            eq(mrNotifications.userId, userId),
            isNull(mrNotifications.readAt),
          ),
        );
      return Number(res[0].affectedRows ?? 0) > 0;
    },

    async markAllRead(userId, readAt) {
      const res = await db
        .update(mrNotifications)
        .set({ readAt })
        .where(and(eq(mrNotifications.userId, userId), isNull(mrNotifications.readAt)));
      return Number(res[0].affectedRows ?? 0);
    },
  };
}
