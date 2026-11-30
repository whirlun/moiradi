import type { UserStatus } from '@moiradi/shared';
import { and, asc, desc, eq, gte, ilike, inArray, or, sql } from 'drizzle-orm';
import { type AdminStore, buildAdminDashboardStats } from '../../admin-store.js';
import type { ForumRecord, ForumVisibility } from '../../forum-store.js';
import { escapeLikePattern } from '../../search-store.js';
import type { PostgresMoiradiDb } from './client.js';
import { pgMrForums, pgMrPosts, pgMrThreads } from './schema/forum.js';
import {
  pgMrAuditLog,
  pgMrRoleAssignments,
  pgMrRoles,
  pgMrSettings,
  pgMrUsers,
} from './schema/ring0.js';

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

      const userIds = rows.map((r) => r.id);
      const roleRows =
        userIds.length > 0
          ? await db
              .select({ userId: pgMrRoleAssignments.userId, slug: pgMrRoles.slug })
              .from(pgMrRoleAssignments)
              .innerJoin(pgMrRoles, eq(pgMrRoles.id, pgMrRoleAssignments.roleId))
              .where(inArray(pgMrRoleAssignments.userId, userIds))
          : [];
      const rolesByUser = new Map<number, string[]>();
      for (const rr of roleRows) {
        const list = rolesByUser.get(rr.userId) ?? [];
        list.push(rr.slug);
        rolesByUser.set(rr.userId, list);
      }

      return {
        items: rows.map((r) => ({
          ...r,
          status: r.status as UserStatus,
          roleSlugs: rolesByUser.get(r.id) ?? ['member'],
        })),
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

    async setUserRole(userId, roleSlug, now) {
      return db.transaction(async (tx) => {
        const roleRows = await tx
          .select({ id: pgMrRoles.id })
          .from(pgMrRoles)
          .where(eq(pgMrRoles.slug, roleSlug))
          .limit(1);
        const role = roleRows[0];
        if (!role) return false;
        await tx
          .delete(pgMrRoleAssignments)
          .where(
            and(
              eq(pgMrRoleAssignments.userId, userId),
              eq(pgMrRoleAssignments.scopeType, 'global'),
            ),
          );
        await tx.insert(pgMrRoleAssignments).values({
          userId,
          roleId: role.id,
          scopeType: 'global',
          scopeId: null,
          isPrimary: true,
          expiresAt: null,
          createdAt: now,
        });
        return true;
      });
    },

    async createForum(input) {
      const rows = await db
        .insert(pgMrForums)
        .values({
          parentId: input.parentId,
          isCategory: input.isCategory,
          name: input.name,
          slug: input.slug,
          description: input.description,
          rules: null,
          iconUrl: null,
          displayOrder: input.displayOrder,
          visibility: input.visibility,
          themeOverrideId: null,
          threadsCount: 0,
          postsCount: 0,
          todayPostsCount: 0,
          lastPostId: null,
          createdAt: input.now,
          updatedAt: input.now,
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error('Failed to create forum');
      const rec: ForumRecord = {
        ...row,
        visibility: row.visibility as ForumVisibility,
      };
      return rec;
    },

    async updateForum(forumId, input) {
      const existingRows = await db
        .select()
        .from(pgMrForums)
        .where(eq(pgMrForums.id, forumId))
        .limit(1);
      const cur = existingRows[0];
      if (!cur) return null;
      const rows = await db
        .update(pgMrForums)
        .set({
          parentId: input.parentId !== undefined ? input.parentId : cur.parentId,
          isCategory: input.isCategory !== undefined ? input.isCategory : cur.isCategory,
          name: input.name !== undefined ? input.name : cur.name,
          slug: input.slug !== undefined ? input.slug : cur.slug,
          description: input.description !== undefined ? input.description : cur.description,
          visibility: input.visibility !== undefined ? input.visibility : cur.visibility,
          displayOrder: input.displayOrder !== undefined ? input.displayOrder : cur.displayOrder,
          updatedAt: input.now,
        })
        .where(eq(pgMrForums.id, forumId))
        .returning();
      const updated = rows[0];
      return updated ? { ...updated, visibility: updated.visibility as ForumVisibility } : null;
    },

    async getDashboardStats(days, now) {
      const lookbackDays = Math.max(days, 30);
      const since = new Date(now.getTime() - lookbackDays * 86_400_000);
      const [
        recentUsers,
        recentTopics,
        recentPosts,
        userStatusRows,
        roleRows,
        topicCountRows,
        postCountRows,
      ] = await Promise.all([
        db
          .select({ createdAt: pgMrUsers.createdAt })
          .from(pgMrUsers)
          .where(gte(pgMrUsers.createdAt, since)),
        db
          .select({ createdAt: pgMrThreads.createdAt })
          .from(pgMrThreads)
          .where(gte(pgMrThreads.createdAt, since)),
        db
          .select({ createdAt: pgMrPosts.createdAt })
          .from(pgMrPosts)
          .where(gte(pgMrPosts.createdAt, since)),
        db
          .select({ status: pgMrUsers.status, cnt: sql<number>`count(*)` })
          .from(pgMrUsers)
          .groupBy(pgMrUsers.status),
        db
          .select({
            slug: pgMrRoles.slug,
            cnt: sql<number>`count(distinct ${pgMrRoleAssignments.userId})`,
          })
          .from(pgMrRoleAssignments)
          .innerJoin(pgMrRoles, eq(pgMrRoleAssignments.roleId, pgMrRoles.id))
          .where(inArray(pgMrRoles.slug, ['admin', 'moderator', 'super_moderator']))
          .groupBy(pgMrRoles.slug),
        db.select({ cnt: sql<number>`count(*)` }).from(pgMrThreads),
        db.select({ cnt: sql<number>`count(*)` }).from(pgMrPosts),
      ]);

      let active = 0;
      let suspended = 0;
      let banned = 0;
      let totalUsers = 0;
      for (const r of userStatusRows) {
        const c = Number(r.cnt);
        totalUsers += c;
        if (r.status === 'active') active = c;
        else if (r.status === 'suspended') suspended = c;
        else if (r.status === 'banned') banned = c;
      }
      let admins = 0;
      let moderators = 0;
      for (const r of roleRows) {
        const c = Number(r.cnt);
        if (r.slug === 'admin') admins = c;
        else if (r.slug === 'moderator' || r.slug === 'super_moderator') moderators += c;
      }

      return buildAdminDashboardStats({
        days,
        now,
        userCreatedDates: recentUsers.map((r) => r.createdAt),
        topicCreatedDates: recentTopics.map((r) => r.createdAt),
        postCreatedDates: recentPosts.map((r) => r.createdAt),
        totalUsers,
        totalTopics: Number(topicCountRows[0]?.cnt ?? 0),
        totalPosts: Number(postCountRows[0]?.cnt ?? 0),
        memberBreakdown: { admins, moderators, active, suspended, banned },
      });
    },
  };
}
