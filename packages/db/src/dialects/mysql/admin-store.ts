import type { UserStatus } from '@moiradi/shared';
import { and, asc, desc, eq, gte, inArray, like, or, sql } from 'drizzle-orm';
import {
  type AdminStore,
  type AuditLogRecord,
  buildAdminDashboardStats,
} from '../../admin-store.js';
import type { ForumRecord } from '../../forum-store.js';
import { escapeLikePattern } from '../../search-store.js';
import type { MysqlMoiradiDb } from './client.js';
import { mrForums, mrPosts, mrThreads } from './schema/forum.js';
import { mrAuditLog, mrRoleAssignments, mrRoles, mrSettings, mrUsers } from './schema/ring0.js';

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

      const userIds = rows.map((r) => r.id);
      const roleRows =
        userIds.length > 0
          ? await db
              .select({ userId: mrRoleAssignments.userId, slug: mrRoles.slug })
              .from(mrRoleAssignments)
              .innerJoin(mrRoles, eq(mrRoles.id, mrRoleAssignments.roleId))
              .where(inArray(mrRoleAssignments.userId, userIds))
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
      const [res] = await db
        .update(mrUsers)
        .set({ status, updatedAt })
        .where(eq(mrUsers.id, userId));
      return Number(res.affectedRows ?? 0) > 0;
    },

    async setUserRole(userId, roleSlug, now) {
      return db.transaction(async (tx) => {
        const roleRows = await tx
          .select({ id: mrRoles.id })
          .from(mrRoles)
          .where(eq(mrRoles.slug, roleSlug))
          .limit(1);
        const role = roleRows[0];
        if (!role) return false;
        await tx
          .delete(mrRoleAssignments)
          .where(
            and(eq(mrRoleAssignments.userId, userId), eq(mrRoleAssignments.scopeType, 'global')),
          );
        await tx.insert(mrRoleAssignments).values({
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
      const [res] = await db.insert(mrForums).values({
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
        metadataJson: {},
        createdAt: input.now,
        updatedAt: input.now,
      });
      const rec: ForumRecord = {
        id: Number(res.insertId),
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
      };
      return rec;
    },

    async updateForum(forumId, input) {
      const rows = await db.select().from(mrForums).where(eq(mrForums.id, forumId)).limit(1);
      const cur = rows[0];
      if (!cur) return null;
      const next: ForumRecord = {
        ...cur,
        parentId: input.parentId !== undefined ? input.parentId : cur.parentId,
        isCategory: input.isCategory !== undefined ? input.isCategory : cur.isCategory,
        name: input.name !== undefined ? input.name : cur.name,
        slug: input.slug !== undefined ? input.slug : cur.slug,
        description: input.description !== undefined ? input.description : cur.description,
        visibility: input.visibility !== undefined ? input.visibility : cur.visibility,
        displayOrder: input.displayOrder !== undefined ? input.displayOrder : cur.displayOrder,
        updatedAt: input.now,
      };
      await db
        .update(mrForums)
        .set({
          parentId: next.parentId,
          isCategory: next.isCategory,
          name: next.name,
          slug: next.slug,
          description: next.description,
          visibility: next.visibility,
          displayOrder: next.displayOrder,
          updatedAt: input.now,
        })
        .where(eq(mrForums.id, forumId));
      return next;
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
          .select({ createdAt: mrUsers.createdAt })
          .from(mrUsers)
          .where(gte(mrUsers.createdAt, since)),
        db
          .select({ createdAt: mrThreads.createdAt })
          .from(mrThreads)
          .where(gte(mrThreads.createdAt, since)),
        db
          .select({ createdAt: mrPosts.createdAt })
          .from(mrPosts)
          .where(gte(mrPosts.createdAt, since)),
        db
          .select({ status: mrUsers.status, cnt: sql<number>`count(*)` })
          .from(mrUsers)
          .groupBy(mrUsers.status),
        db
          .select({
            slug: mrRoles.slug,
            cnt: sql<number>`count(distinct ${mrRoleAssignments.userId})`,
          })
          .from(mrRoleAssignments)
          .innerJoin(mrRoles, eq(mrRoleAssignments.roleId, mrRoles.id))
          .where(inArray(mrRoles.slug, ['admin', 'moderator', 'super_moderator']))
          .groupBy(mrRoles.slug),
        db.select({ cnt: sql<number>`count(*)` }).from(mrThreads),
        db.select({ cnt: sql<number>`count(*)` }).from(mrPosts),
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
