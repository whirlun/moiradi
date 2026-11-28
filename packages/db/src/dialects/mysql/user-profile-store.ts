import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import {
  DEFAULT_NOTIFICATION_PREFS,
  type PublicUserProfile,
  type UserNotificationPrefs,
  type UserProfileStore,
} from '../../user-profile-store.js';
import type { MysqlMoiradiDb } from './client.js';
import { mrBookmarks, mrThreads, mrUserRelations, mrUserStats } from './schema/forum.js';
import {
  mrRoleAssignments,
  mrRoles,
  mrUserPreferences,
  mrUserProfiles,
  mrUserSessions,
  mrUsers,
} from './schema/ring0.js';

function normalizeNotifPrefs(
  raw: Record<string, unknown> | null | undefined,
): UserNotificationPrefs {
  const { onReply, onMention, onDm, onFollow, onSystem } = raw ?? {};
  return {
    onReply: typeof onReply === 'boolean' ? onReply : DEFAULT_NOTIFICATION_PREFS.onReply,
    onMention: typeof onMention === 'boolean' ? onMention : DEFAULT_NOTIFICATION_PREFS.onMention,
    onDm: typeof onDm === 'boolean' ? onDm : DEFAULT_NOTIFICATION_PREFS.onDm,
    onFollow: typeof onFollow === 'boolean' ? onFollow : DEFAULT_NOTIFICATION_PREFS.onFollow,
    onSystem: typeof onSystem === 'boolean' ? onSystem : DEFAULT_NOTIFICATION_PREFS.onSystem,
  };
}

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

    async updateUserProfile(userId, input) {
      await db.transaction(async (tx) => {
        const userUpdates: Partial<typeof mrUsers.$inferInsert> = { updatedAt: input.now };
        if (input.displayName !== undefined) userUpdates.displayName = input.displayName;
        if (input.avatarUrl !== undefined) userUpdates.avatarUrl = input.avatarUrl;
        await tx.update(mrUsers).set(userUpdates).where(eq(mrUsers.id, userId));

        const existingProfile = await tx
          .select()
          .from(mrUserProfiles)
          .where(eq(mrUserProfiles.userId, userId))
          .limit(1);
        const cur = existingProfile[0];
        const nextBio = input.bio !== undefined ? input.bio : (cur?.bio ?? null);
        const nextLocation =
          input.location !== undefined ? input.location : (cur?.location ?? null);
        const nextWebsite = input.website !== undefined ? input.website : (cur?.website ?? null);
        const nextSig =
          input.signatureRaw !== undefined ? input.signatureRaw : (cur?.signatureRaw ?? null);

        if (cur) {
          await tx
            .update(mrUserProfiles)
            .set({
              bio: nextBio,
              location: nextLocation,
              website: nextWebsite,
              signatureRaw: nextSig,
            })
            .where(eq(mrUserProfiles.userId, userId));
        } else {
          await tx.insert(mrUserProfiles).values({
            userId,
            bio: nextBio,
            location: nextLocation,
            website: nextWebsite,
            signatureRaw: nextSig,
            signatureHtml: null,
            customFields: {},
          });
        }
      });

      const rows = await db.select().from(mrUsers).where(eq(mrUsers.id, userId)).limit(1);
      const map = await hydrateProfiles(rows);
      return map.get(userId) ?? null;
    },

    async getNotificationPrefs(userId) {
      const rows = await db
        .select({ notificationPrefs: mrUserPreferences.notificationPrefs })
        .from(mrUserPreferences)
        .where(eq(mrUserPreferences.userId, userId))
        .limit(1);
      return normalizeNotifPrefs(rows[0]?.notificationPrefs);
    },

    async updateNotificationPrefs(userId, patch) {
      const current = await this.getNotificationPrefs(userId);
      const merged: UserNotificationPrefs = {
        onReply: patch.onReply ?? current.onReply,
        onMention: patch.onMention ?? current.onMention,
        onDm: patch.onDm ?? current.onDm,
        onFollow: patch.onFollow ?? current.onFollow,
        onSystem: patch.onSystem ?? current.onSystem,
      };
      const existing = await db
        .select({ userId: mrUserPreferences.userId })
        .from(mrUserPreferences)
        .where(eq(mrUserPreferences.userId, userId))
        .limit(1);
      if (existing.length > 0) {
        await db
          .update(mrUserPreferences)
          .set({ notificationPrefs: { ...merged } })
          .where(eq(mrUserPreferences.userId, userId));
      } else {
        await db.insert(mrUserPreferences).values({
          userId,
          desktopThemeId: null,
          mobileThemeId: null,
          colorScheme: null,
          renderMode: 'site-default',
          notificationPrefs: { ...merged },
          privacyPrefs: {},
        });
      }
      return merged;
    },

    async listActiveSessions(userId, now) {
      const rows = await db
        .select({
          id: mrUserSessions.id,
          ip: mrUserSessions.ip,
          userAgent: mrUserSessions.userAgent,
          deviceLabel: mrUserSessions.deviceLabel,
          expiresAt: mrUserSessions.expiresAt,
          lastActiveAt: mrUserSessions.lastActiveAt,
        })
        .from(mrUserSessions)
        .where(
          and(
            eq(mrUserSessions.userId, userId),
            isNull(mrUserSessions.revokedAt),
            gt(mrUserSessions.expiresAt, now),
          ),
        )
        .orderBy(desc(mrUserSessions.lastActiveAt));
      return rows;
    },

    async revokeUserSession(userId, sessionId, now) {
      const rows = await db
        .select({ id: mrUserSessions.id })
        .from(mrUserSessions)
        .where(
          and(
            eq(mrUserSessions.id, sessionId),
            eq(mrUserSessions.userId, userId),
            isNull(mrUserSessions.revokedAt),
          ),
        )
        .limit(1);
      if (rows.length === 0) return false;
      await db
        .update(mrUserSessions)
        .set({ revokedAt: now })
        .where(and(eq(mrUserSessions.id, sessionId), eq(mrUserSessions.userId, userId)));
      return true;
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
