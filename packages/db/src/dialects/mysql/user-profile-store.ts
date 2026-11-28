import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { PublicUserProfile, UserProfileStore } from '../../user-profile-store.js';
import type { MysqlMoiradiDb } from './client.js';
import { mrBookmarks, mrThreads, mrUserRelations, mrUserStats } from './schema/forum.js';
import { mrRoleAssignments, mrRoles, mrUserProfiles, mrUsers } from './schema/ring0.js';

export function createMysqlUserProfileStore(db: MysqlMoiradiDb): UserProfileStore {
  async function hydrateProfiles(
    userRows: readonly (typeof mrUsers.$inferSelect)[],
  ): Promise<Map<number, PublicUserProfile>> {
    const result = new Map<number, PublicUserProfile>();
    if (userRows.length === 0) return result;
    const ids = userRows.map((u) => u.id);

    const [profileRows, statsRows, roleRows] = await Promise.all([
      db.select().from(mrUserProfiles).where(inArray(mrUserProfiles.userId, ids)),
      db.select().from(mrUserStats).where(inArray(mrUserStats.userId, ids)),
      db
        .select({ userId: mrRoleAssignments.userId, slug: mrRoles.slug })
        .from(mrRoleAssignments)
        .innerJoin(mrRoles, eq(mrRoles.id, mrRoleAssignments.roleId))
        .where(inArray(mrRoleAssignments.userId, ids)),
    ]);

    const profileMap = new Map(profileRows.map((p) => [p.userId, p]));
    const statsMap = new Map(statsRows.map((s) => [s.userId, s]));
    const roleMap = new Map<number, string[]>();
    for (const r of roleRows) {
      const list = roleMap.get(r.userId) ?? [];
      list.push(r.slug);
      roleMap.set(r.userId, list);
    }

    for (const u of userRows) {
      const p = profileMap.get(u.id);
      const s = statsMap.get(u.id);
      result.set(u.id, {
        id: u.id,
        username: u.username,
        displayName: u.displayName || u.username,
        avatarUrl: u.avatarUrl,
        bio: p?.bio ?? null,
        location: p?.location ?? null,
        website: p?.website ?? null,
        signatureRaw: p?.signatureRaw ?? null,
        roleSlugs: roleMap.get(u.id) ?? ['member'],
        threadsCount: s?.threadsCount ?? 0,
        postsCount: s?.postsCount ?? 0,
        followersCount: s?.followersCount ?? 0,
        followingCount: s?.followingCount ?? 0,
        createdAt: u.createdAt,
      });
    }
    return result;
  }

  return {
    async findPublicProfilesByIds(userIds) {
      const unique = [...new Set(userIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
      if (unique.length === 0) return new Map();
      const rows = await db.select().from(mrUsers).where(inArray(mrUsers.id, unique));
      return hydrateProfiles(rows);
    },

    async findPublicProfileByUsername(username) {
      const rows = await db.select().from(mrUsers).where(eq(mrUsers.username, username)).limit(1);
      const map = await hydrateProfiles(rows);
      const first = rows[0];
      return first ? (map.get(first.id) ?? null) : null;
    },

    async listThreadsByAuthor(userId, page, pageSize) {
      const whereClause = and(
        eq(mrThreads.authorId, userId),
        eq(mrThreads.status, 'published'),
        isNull(mrThreads.deletedAt),
      );
      const offset = (page - 1) * pageSize;
      const [items, countRows] = await Promise.all([
        db
          .select()
          .from(mrThreads)
          .where(whereClause)
          .orderBy(desc(mrThreads.lastPostAt))
          .limit(pageSize)
          .offset(offset),
        db.select({ count: sql<number>`count(*)` }).from(mrThreads).where(whereClause),
      ]);
      return { items, total: Number(countRows[0]?.count ?? 0), page, pageSize };
    },

    async listBookmarkedThreads(userId, page, pageSize) {
      const whereClause = and(
        eq(mrBookmarks.userId, userId),
        eq(mrBookmarks.targetType, 'thread'),
        eq(mrThreads.status, 'published'),
        isNull(mrThreads.deletedAt),
      );
      const offset = (page - 1) * pageSize;
      const [rows, countRows] = await Promise.all([
        db
          .select({ thread: mrThreads })
          .from(mrBookmarks)
          .innerJoin(mrThreads, eq(mrThreads.id, mrBookmarks.targetId))
          .where(whereClause)
          .orderBy(desc(mrBookmarks.createdAt))
          .limit(pageSize)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)` })
          .from(mrBookmarks)
          .innerJoin(mrThreads, eq(mrThreads.id, mrBookmarks.targetId))
          .where(whereClause),
      ]);
      return {
        items: rows.map((r) => r.thread),
        total: Number(countRows[0]?.count ?? 0),
        page,
        pageSize,
      };
    },

    async listGuideThreads(tab, page, pageSize) {
      const conditions = [eq(mrThreads.status, 'published'), isNull(mrThreads.deletedAt)];
      if (tab === 'featured') {
        conditions.push(eq(mrThreads.isFeatured, true));
      }
      const whereClause = and(...conditions);
      const offset = (page - 1) * pageSize;
      const orderBy =
        tab === 'hot'
          ? [desc(mrThreads.repliesCount), desc(mrThreads.viewsCount), desc(mrThreads.lastPostAt)]
          : [desc(mrThreads.lastPostAt)];

      const [items, countRows] = await Promise.all([
        db
          .select()
          .from(mrThreads)
          .where(whereClause)
          .orderBy(...orderBy)
          .limit(pageSize)
          .offset(offset),
        db.select({ count: sql<number>`count(*)` }).from(mrThreads).where(whereClause),
      ]);
      return { items, total: Number(countRows[0]?.count ?? 0), page, pageSize };
    },

    async getRelationState(viewerId, targetUserId) {
      const rows = await db
        .select({ relationType: mrUserRelations.relationType })
        .from(mrUserRelations)
        .where(
          and(eq(mrUserRelations.userId, viewerId), eq(mrUserRelations.targetUserId, targetUserId)),
        );
      return {
        isFollowing: rows.some((r) => r.relationType === 'follow'),
        isBlocked: rows.some((r) => r.relationType === 'block'),
      };
    },

    async toggleRelation(userId, targetUserId, relationType, now) {
      const existing = await db
        .select({ relationType: mrUserRelations.relationType })
        .from(mrUserRelations)
        .where(
          and(
            eq(mrUserRelations.userId, userId),
            eq(mrUserRelations.targetUserId, targetUserId),
            eq(mrUserRelations.relationType, relationType),
          ),
        )
        .limit(1);

      if (existing.length > 0) {
        await db
          .delete(mrUserRelations)
          .where(
            and(
              eq(mrUserRelations.userId, userId),
              eq(mrUserRelations.targetUserId, targetUserId),
              eq(mrUserRelations.relationType, relationType),
            ),
          );
        return { active: false };
      }

      await db.insert(mrUserRelations).values({
        userId,
        targetUserId,
        relationType,
        createdAt: now,
      });
      return { active: true };
    },
  };
}
