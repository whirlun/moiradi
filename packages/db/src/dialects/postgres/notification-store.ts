import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { NotificationStore } from '../../notification-store.js';
import type { PostgresMoiradiDb } from './client.js';
import { pgMrNotifications } from './schema/forum.js';

function clampPage(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(value)));
}

export function createPostgresNotificationStore(db: PostgresMoiradiDb): NotificationStore {
  return {
    async create(input) {
      const [row] = await db
        .insert(pgMrNotifications)
        .values({
          userId: input.userId,
          type: input.type,
          category: input.category ?? 'system',
          actorUserId: input.actorUserId ?? null,
          title: input.title ?? '',
          body: input.body,
          payloadJson: input.payloadJson ?? {},
          readAt: null,
          createdAt: input.createdAt,
        })
        .returning();
      if (!row) {
        throw new Error('Failed to insert notification');
      }
      return row;
    },

    async listForUser(options) {
      const page = clampPage(options.page, 1, 10_000);
      const pageSize = clampPage(options.pageSize, 20, 100);
      const offset = (page - 1) * pageSize;

      const conditions = [eq(pgMrNotifications.userId, options.userId)];
      if (options.unreadOnly) {
        conditions.push(isNull(pgMrNotifications.readAt));
      }
      if (options.category) {
        conditions.push(eq(pgMrNotifications.category, options.category));
      }
      const whereClause = and(...conditions);

      const [items, countRows] = await Promise.all([
        db
          .select()
          .from(pgMrNotifications)
          .where(whereClause)
          .orderBy(desc(pgMrNotifications.createdAt), desc(pgMrNotifications.id))
          .limit(pageSize)
          .offset(offset),
        db.select({ count: sql<number>`COUNT(*)` }).from(pgMrNotifications).where(whereClause),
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
        .from(pgMrNotifications)
        .where(and(eq(pgMrNotifications.userId, userId), isNull(pgMrNotifications.readAt)));
      return Number(rows[0]?.count ?? 0);
    },

    async markRead(userId, notificationId, readAt) {
      const updated = await db
        .update(pgMrNotifications)
        .set({ readAt })
        .where(
          and(
            eq(pgMrNotifications.id, notificationId),
            eq(pgMrNotifications.userId, userId),
            isNull(pgMrNotifications.readAt),
          ),
        )
        .returning({ id: pgMrNotifications.id });
      return updated.length > 0;
    },

    async markAllRead(userId, readAt) {
      const updated = await db
        .update(pgMrNotifications)
        .set({ readAt })
        .where(and(eq(pgMrNotifications.userId, userId), isNull(pgMrNotifications.readAt)))
        .returning({ id: pgMrNotifications.id });
      return updated.length;
    },
  };
}
