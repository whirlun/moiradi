import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { ThreadRecord } from '../../forum-store.js';
import {
  DEFAULT_NOTIFICATION_PREFS,
  type PublicUserProfile,
  type UserNotificationPrefs,
  type UserProfileStore,
} from '../../user-profile-store.js';
import type { PostgresMoiradiDb } from './client.js';
import { pgMrBookmarks, pgMrThreads, pgMrUserRelations, pgMrUserStats } from './schema/forum.js';
import {
  pgMrRoleAssignments,
  pgMrRoles,
  pgMrUserPreferences,
  pgMrUserProfiles,
  pgMrUserSessions,
  pgMrUsers,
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

function toThreadRecord(row: typeof pgMrThreads.$inferSelect): ThreadRecord {
  return {
    ...row,
    status: row.status as ThreadRecord['status'],
    pinScope: row.pinScope as ThreadRecord['pinScope'],
  };
}

export function createPostgresUserProfileStore(db: PostgresMoiradiDb): UserProfileStore {
  async function hydrateProfiles(
    userRows: readonly (typeof pgMrUsers.$inferSelect)[],
  ): Promise<Map<number, PublicUserProfile>> {
    const result = new Map<number, PublicUserProfile>();
    if (userRows.length === 0) return result;
    const ids = userRows.map((u) => u.id);

    const [profileRows, statsRows, roleRows] = await Promise.all([
      db.select().from(pgMrUserProfiles).where(inArray(pgMrUserProfiles.userId, ids)),
      db.select().from(pgMrUserStats).where(inArray(pgMrUserStats.userId, ids)),
      db
        .select({ userId: pgMrRoleAssignments.userId, slug: pgMrRoles.slug })
        .from(pgMrRoleAssignments)
        .innerJoin(pgMrRoles, eq(pgMrRoles.id, pgMrRoleAssignments.roleId))
        .where(inArray(pgMrRoleAssignments.userId, ids)),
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
      const rows = await db.select().from(pgMrUsers).where(inArray(pgMrUsers.id, unique));
      return hydrateProfiles(rows);
    },

    async findPublicProfileByUsername(username) {
      const rows = await db
        .select()
        .from(pgMrUsers)
        .where(eq(pgMrUsers.username, username))
        .limit(1);
      const map = await hydrateProfiles(rows);
      const first = rows[0];
      return first ? (map.get(first.id) ?? null) : null;
    },

    async updateUserProfile(userId, input) {
      await db.transaction(async (tx) => {
        const userUpdates: Partial<typeof pgMrUsers.$inferInsert> = { updatedAt: input.now };
        if (input.displayName !== undefined) userUpdates.displayName = input.displayName;
        if (input.avatarUrl !== undefined) userUpdates.avatarUrl = input.avatarUrl;
        await tx.update(pgMrUsers).set(userUpdates).where(eq(pgMrUsers.id, userId));

        const existingProfile = await tx
          .select()
          .from(pgMrUserProfiles)
          .where(eq(pgMrUserProfiles.userId, userId))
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
            .update(pgMrUserProfiles)
            .set({
              bio: nextBio,
              location: nextLocation,
              website: nextWebsite,
              signatureRaw: nextSig,
            })
            .where(eq(pgMrUserProfiles.userId, userId));
        } else {
          await tx.insert(pgMrUserProfiles).values({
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

      const rows = await db.select().from(pgMrUsers).where(eq(pgMrUsers.id, userId)).limit(1);
      const map = await hydrateProfiles(rows);
      return map.get(userId) ?? null;
    },

    async getNotificationPrefs(userId) {
      const rows = await db
        .select({ notificationPrefs: pgMrUserPreferences.notificationPrefs })
        .from(pgMrUserPreferences)
        .where(eq(pgMrUserPreferences.userId, userId))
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
      await db
        .insert(pgMrUserPreferences)
        .values({
          userId,
          desktopThemeId: null,
          mobileThemeId: null,
          colorScheme: null,
          renderMode: 'site-default',
          notificationPrefs: { ...merged },
          privacyPrefs: {},
        })
        .onConflictDoUpdate({
          target: pgMrUserPreferences.userId,
          set: { notificationPrefs: { ...merged } },
        });
      return merged;
    },

    async listActiveSessions(userId, now) {
      return db
        .select({
          id: pgMrUserSessions.id,
          ip: pgMrUserSessions.ip,
          userAgent: pgMrUserSessions.userAgent,
          deviceLabel: pgMrUserSessions.deviceLabel,
          expiresAt: pgMrUserSessions.expiresAt,
          lastActiveAt: pgMrUserSessions.lastActiveAt,
        })
        .from(pgMrUserSessions)
        .where(
          and(
            eq(pgMrUserSessions.userId, userId),
            isNull(pgMrUserSessions.revokedAt),
            gt(pgMrUserSessions.expiresAt, now),
          ),
        )
        .orderBy(desc(pgMrUserSessions.lastActiveAt));
    },

    async revokeUserSession(userId, sessionId, now) {
      const rows = await db
        .update(pgMrUserSessions)
        .set({ revokedAt: now })
        .where(
          and(
            eq(pgMrUserSessions.id, sessionId),
            eq(pgMrUserSessions.userId, userId),
            isNull(pgMrUserSessions.revokedAt),
          ),
        )
        .returning({ id: pgMrUserSessions.id });
      return rows.length > 0;
    },

    async listThreadsByAuthor(userId, page, pageSize) {
      const whereClause = and(
        eq(pgMrThreads.authorId, userId),
        eq(pgMrThreads.status, 'published'),
        isNull(pgMrThreads.deletedAt),
      );
      const offset = (page - 1) * pageSize;
      const [rows, countRows] = await Promise.all([
        db
          .select()
          .from(pgMrThreads)
          .where(whereClause)
          .orderBy(desc(pgMrThreads.lastPostAt))
          .limit(pageSize)
          .offset(offset),
        db.select({ count: sql<number>`count(*)` }).from(pgMrThreads).where(whereClause),
      ]);
      return {
        items: rows.map(toThreadRecord),
        total: Number(countRows[0]?.count ?? 0),
        page,
        pageSize,
      };
    },

    async listBookmarkedThreads(userId, page, pageSize) {
      const whereClause = and(
        eq(pgMrBookmarks.userId, userId),
        eq(pgMrBookmarks.targetType, 'thread'),
        eq(pgMrThreads.status, 'published'),
        isNull(pgMrThreads.deletedAt),
      );
      const offset = (page - 1) * pageSize;
      const [rows, countRows] = await Promise.all([
        db
          .select({ thread: pgMrThreads })
          .from(pgMrBookmarks)
          .innerJoin(pgMrThreads, eq(pgMrThreads.id, pgMrBookmarks.targetId))
          .where(whereClause)
          .orderBy(desc(pgMrBookmarks.createdAt))
          .limit(pageSize)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)` })
          .from(pgMrBookmarks)
          .innerJoin(pgMrThreads, eq(pgMrThreads.id, pgMrBookmarks.targetId))
          .where(whereClause),
      ]);
      return {
        items: rows.map((r) => toThreadRecord(r.thread)),
        total: Number(countRows[0]?.count ?? 0),
        page,
        pageSize,
      };
    },

    async listGuideThreads(tab, page, pageSize) {
      const conditions = [eq(pgMrThreads.status, 'published'), isNull(pgMrThreads.deletedAt)];
      if (tab === 'featured') {
        conditions.push(eq(pgMrThreads.isFeatured, true));
      }
      const whereClause = and(...conditions);
      const offset = (page - 1) * pageSize;
      const orderBy =
        tab === 'hot'
          ? [
              desc(pgMrThreads.repliesCount),
              desc(pgMrThreads.viewsCount),
              desc(pgMrThreads.lastPostAt),
            ]
          : [desc(pgMrThreads.lastPostAt)];

      const [rows, countRows] = await Promise.all([
        db
          .select()
          .from(pgMrThreads)
          .where(whereClause)
          .orderBy(...orderBy)
          .limit(pageSize)
          .offset(offset),
        db.select({ count: sql<number>`count(*)` }).from(pgMrThreads).where(whereClause),
      ]);
      return {
        items: rows.map(toThreadRecord),
        total: Number(countRows[0]?.count ?? 0),
        page,
        pageSize,
      };
    },

    async getRelationState(viewerId, targetUserId) {
      const rows = await db
        .select({ relationType: pgMrUserRelations.relationType })
        .from(pgMrUserRelations)
        .where(
          and(
            eq(pgMrUserRelations.userId, viewerId),
            eq(pgMrUserRelations.targetUserId, targetUserId),
          ),
        );
      return {
        isFollowing: rows.some((r) => r.relationType === 'follow'),
        isBlocked: rows.some((r) => r.relationType === 'block'),
      };
    },

    async toggleRelation(userId, targetUserId, relationType, now) {
      const existing = await db
        .select({ relationType: pgMrUserRelations.relationType })
        .from(pgMrUserRelations)
        .where(
          and(
            eq(pgMrUserRelations.userId, userId),
            eq(pgMrUserRelations.targetUserId, targetUserId),
            eq(pgMrUserRelations.relationType, relationType),
          ),
        )
        .limit(1);

      if (existing.length > 0) {
        await db
          .delete(pgMrUserRelations)
          .where(
            and(
              eq(pgMrUserRelations.userId, userId),
              eq(pgMrUserRelations.targetUserId, targetUserId),
              eq(pgMrUserRelations.relationType, relationType),
            ),
          );
        return { active: false };
      }

      await db.insert(pgMrUserRelations).values({
        userId,
        targetUserId,
        relationType,
        createdAt: now,
      });
      return { active: true };
    },
  };
}
