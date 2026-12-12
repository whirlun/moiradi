import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type AdminStore,
  type AnalyticsStore,
  type AnnouncementRecord,
  type AttachmentRecord,
  type AttachmentStore,
  type AuditLogRecord,
  type ContentFilterRecord,
  type CreditLedgerRecord,
  type CreditStore,
  type CurrencyRecord,
  DEFAULT_NOTIFICATION_PREFS,
  type DmConversationRecord,
  type DmMessageRecord,
  type DmParticipantRecord,
  type DmStore,
  type ForumRecord,
  type ForumStore,
  type ModerationStore,
  type NotificationRecord,
  type NotificationStore,
  type PostRecord,
  type PublicUserProfile,
  type ReportRecord,
  type SearchStore,
  type SiteSettingRecord,
  type TagRecord,
  type ThemeStore,
  type ThreadRecord,
  type UserAppearancePreferences,
  type UserBalanceRecord,
  type UserNotificationPrefs,
  type UserProfileStore,
  buildAdminDashboardStats,
  toUtcDayKey,
} from '@moiradi/db';
import {
  type AuthSessionRecord,
  type AuthStore,
  type AuthUserSummary,
  ThemeRegistry,
  type VerificationTokenRecord,
  hashPassword,
} from '@moiradi/kernel';
import { MemoryStorageDriver } from '@moiradi/plugin-attachments';
import { checkinPlugin } from '@moiradi/plugin-checkin';
import { groupsPlugin } from '@moiradi/plugin-groups';
import { medalsPlugin } from '@moiradi/plugin-medals';
import { oauthPlugin } from '@moiradi/plugin-oauth';
import { pollsPlugin } from '@moiradi/plugin-polls';
import { tasksPlugin } from '@moiradi/plugin-tasks';
import { createServer } from './index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');

async function main() {
  const now = new Date();
  const passwordHash = await hashPassword('secret123');

  const aliceUser: AuthUserSummary = {
    id: 1,
    username: 'alice',
    displayName: 'Alice',
    email: 'alice@moiradi.dev',
    status: 'active',
    primaryRoleId: 1,
    roleSlugs: ['admin', 'member'],
  };
  const registeredUsers = new Map<
    number,
    {
      user: AuthUserSummary;
      credential: {
        passwordHash: string | null;
        legacyUcHash: string | null;
        legacyUcSalt: string | null;
      };
    }
  >([
    [
      aliceUser.id,
      {
        user: aliceUser,
        credential: {
          passwordHash,
          legacyUcHash: null,
          legacyUcSalt: null,
        },
      },
    ],
  ]);
  let nextUserId = 100;
  const verificationTokens: VerificationTokenRecord[] = [];
  let nextVerifTokenId = 1;

  const sessions = new Map<string, AuthSessionRecord>();
  const authStore: AuthStore = {
    async findUserForLogin(identifier) {
      for (const entry of registeredUsers.values()) {
        if (entry.user.username === identifier || entry.user.email === identifier) {
          return { user: entry.user, credential: entry.credential };
        }
      }
      return null;
    },
    async findUserById(id) {
      return registeredUsers.get(id)?.user ?? null;
    },
    async upgradeCredential(uid, nextHash) {
      const entry = registeredUsers.get(uid);
      if (entry) {
        entry.credential = { passwordHash: nextHash, legacyUcHash: null, legacyUcSalt: null };
      }
    },
    async createSession(session) {
      sessions.set(session.tokenHash, session);
    },
    async findSessionByTokenHash(tokenHash) {
      return sessions.get(tokenHash) ?? null;
    },
    async revokeSessionByTokenHash(tokenHash, revokedAt) {
      const s = sessions.get(tokenHash);
      if (s) sessions.set(tokenHash, { ...s, revokedAt });
    },
    async revokeAllSessionsForUser(uid, revokedAt) {
      for (const [k, s] of sessions.entries()) {
        if (s.userId === uid && s.revokedAt === null) {
          sessions.set(k, { ...s, revokedAt });
        }
      }
    },
    async createUser(input) {
      const user: AuthUserSummary = {
        id: nextUserId++,
        username: input.username,
        displayName: input.displayName,
        email: input.email,
        status: input.status,
        primaryRoleId: 2,
        roleSlugs: ['member'],
      };
      registeredUsers.set(user.id, {
        user,
        credential: {
          passwordHash: input.passwordHash,
          legacyUcHash: null,
          legacyUcSalt: null,
        },
      });
      return user;
    },
    async createVerificationToken(input) {
      const rec: VerificationTokenRecord = {
        id: nextVerifTokenId++,
        userId: input.userId,
        type: input.type,
        identifier: input.identifier,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        consumedAt: null,
        createdAt: input.createdAt,
      };
      verificationTokens.push(rec);
      return rec;
    },
    async consumeVerificationToken(type, tokenHash, currentNow) {
      const idx = verificationTokens.findIndex(
        (t) =>
          t.type === type &&
          t.tokenHash === tokenHash &&
          t.consumedAt === null &&
          t.expiresAt.getTime() > currentNow.getTime(),
      );
      const found = verificationTokens[idx];
      if (!found) return null;
      const updated: VerificationTokenRecord = { ...found, consumedAt: currentNow };
      verificationTokens[idx] = updated;
      return updated;
    },
    async markEmailVerified(uid) {
      const entry = registeredUsers.get(uid);
      if (entry && entry.user.status === 'pending') {
        entry.user = { ...entry.user, status: 'active' };
      }
    },
  };

  const forums = new Map<number, ForumRecord>([
    [
      1,
      {
        id: 1,
        parentId: null,
        isCategory: true,
        name: 'Community',
        slug: 'community',
        description: null,
        rules: null,
        iconUrl: null,
        displayOrder: 1,
        visibility: 'public',
        themeOverrideId: null,
        threadsCount: 0,
        postsCount: 0,
        todayPostsCount: 0,
        lastPostId: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    [
      2,
      {
        id: 2,
        parentId: 1,
        isCategory: false,
        name: 'General Discussion',
        slug: 'general',
        description: 'Everyday discussions and announcements.',
        rules: null,
        iconUrl: null,
        displayOrder: 2,
        visibility: 'public',
        themeOverrideId: null,
        threadsCount: 1,
        postsCount: 1,
        todayPostsCount: 1,
        lastPostId: 1,
        createdAt: now,
        updatedAt: now,
      },
    ],
    [
      3,
      {
        id: 3,
        parentId: 2,
        isCategory: false,
        name: 'Introductions',
        slug: 'introductions',
        description: 'Say hello to the community.',
        rules: null,
        iconUrl: null,
        displayOrder: 3,
        visibility: 'public',
        themeOverrideId: null,
        threadsCount: 0,
        postsCount: 0,
        todayPostsCount: 0,
        lastPostId: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
  ]);

  let nextTid = 2;
  let nextPid = 2;
  const threads = new Map<number, ThreadRecord>([
    [
      1,
      {
        id: 1,
        forumId: 2,
        authorId: 1,
        subject: 'Welcome to Moiradi Full-Stack E2E',
        threadKind: 'discussion',
        status: 'published',
        pinScope: 'forum',
        isFeatured: true,
        isLocked: false,
        viewsCount: 10,
        repliesCount: 0,
        lastPosterId: 1,
        lastPostAt: now,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
    ],
  ]);
  const posts = new Map<number, PostRecord>([
    [
      1,
      {
        id: 1,
        threadId: 1,
        forumId: 2,
        authorId: 1,
        isFirst: true,
        position: 1,
        subject: 'Welcome to Moiradi Full-Stack E2E',
        contentRaw: 'Hello **Moiradi**!',
        contentFormat: 'markdown',
        status: 'published',
        authorIp: '127.0.0.1',
        isAnonymous: false,
        showSignature: true,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
    ],
  ]);
  const reactions = new Set<string>();
  const bookmarks = new Set<string>();

  const forumStore: ForumStore = {
    async listForums() {
      return [...forums.values()];
    },
    async findForumById(id) {
      return forums.get(id) ?? null;
    },
    async listThreads(opt) {
      const items = [...threads.values()].filter(
        (t) =>
          t.forumId === opt.forumId &&
          !t.deletedAt &&
          (opt.includeHidden || t.status === 'published'),
      );
      return { items, total: items.length, page: opt.page ?? 1, pageSize: opt.pageSize ?? 20 };
    },
    async findThreadById(id) {
      return threads.get(id) ?? null;
    },
    async incrementThreadViews(id) {
      const t = threads.get(id);
      if (t) threads.set(id, { ...t, viewsCount: t.viewsCount + 1 });
    },
    async listPosts(opt) {
      const items = [...posts.values()]
        .filter(
          (p) =>
            p.threadId === opt.threadId &&
            p.status !== 'deleted' &&
            (opt.includeHidden || p.status === 'published'),
        )
        .sort((a, b) => a.position - b.position);
      return { items, total: items.length, page: opt.page ?? 1, pageSize: opt.pageSize ?? 20 };
    },
    async findPostById(id) {
      return posts.get(id) ?? null;
    },
    async hasUserRepliedToThread(tid, uid) {
      return [...posts.values()].some((p) => p.threadId === tid && p.authorId === uid);
    },
    async createThreadWithFirstPost(input) {
      const thread: ThreadRecord = {
        id: nextTid++,
        forumId: input.forumId,
        authorId: input.authorId,
        subject: input.subject,
        threadKind: 'discussion',
        status: input.status,
        pinScope: 'none',
        isFeatured: false,
        isLocked: false,
        viewsCount: 0,
        repliesCount: 0,
        lastPosterId: input.authorId,
        lastPostAt: input.now,
        createdAt: input.now,
        updatedAt: input.now,
        deletedAt: null,
      };
      const post: PostRecord = {
        id: nextPid++,
        threadId: thread.id,
        forumId: input.forumId,
        authorId: input.authorId,
        isFirst: true,
        position: 1,
        subject: input.subject,
        contentRaw: input.contentRaw,
        contentFormat: input.contentFormat,
        status: input.status,
        authorIp: input.authorIp,
        isAnonymous: false,
        showSignature: true,
        createdAt: input.now,
        updatedAt: input.now,
        deletedAt: null,
      };
      threads.set(thread.id, thread);
      posts.set(post.id, post);
      if (input.status === 'published') {
        const f = forums.get(input.forumId);
        if (f) {
          forums.set(f.id, {
            ...f,
            threadsCount: f.threadsCount + 1,
            postsCount: f.postsCount + 1,
            todayPostsCount: f.todayPostsCount + 1,
          });
        }
      }
      if (input.tagIds && input.tagIds.length > 0) {
        threadTags.set(thread.id, [...input.tagIds]);
      }
      return { thread, post };
    },
    async createReplyPost(input) {
      const existing = [...posts.values()].filter((p) => p.threadId === input.threadId);
      const post: PostRecord = {
        id: nextPid++,
        threadId: input.threadId,
        forumId: input.forumId,
        authorId: input.authorId,
        isFirst: false,
        position: existing.length + 1,
        subject: input.subject ?? '',
        contentRaw: input.contentRaw,
        contentFormat: input.contentFormat,
        status: input.status,
        authorIp: input.authorIp,
        isAnonymous: false,
        showSignature: true,
        createdAt: input.now,
        updatedAt: input.now,
        deletedAt: null,
      };
      posts.set(post.id, post);
      if (input.status === 'published') {
        const th = threads.get(input.threadId);
        if (th) {
          threads.set(th.id, {
            ...th,
            repliesCount: th.repliesCount + 1,
            lastPosterId: input.authorId,
            lastPostAt: input.now,
            updatedAt: input.now,
          });
        }
        const f = forums.get(input.forumId);
        if (f) {
          forums.set(f.id, {
            ...f,
            postsCount: f.postsCount + 1,
            todayPostsCount: f.todayPostsCount + 1,
          });
        }
      }
      return post;
    },
    async editPost(input) {
      const p = posts.get(input.postId);
      if (!p) return null;
      const updated = { ...p, contentRaw: input.contentRaw, updatedAt: input.now };
      posts.set(p.id, updated);
      return updated;
    },
    async softDeletePost(id, t) {
      const p = posts.get(id);
      if (!p) return false;
      posts.set(id, { ...p, status: 'deleted', deletedAt: t });
      return true;
    },
    async moderateThread(input) {
      const t = threads.get(input.threadId);
      if (!t) return null;
      const nextStatus = input.status ?? t.status;
      const updated: ThreadRecord = {
        ...t,
        ...(input.pinScope !== undefined ? { pinScope: input.pinScope } : {}),
        ...(input.isFeatured !== undefined ? { isFeatured: input.isFeatured } : {}),
        ...(input.isLocked !== undefined ? { isLocked: input.isLocked } : {}),
        status: nextStatus,
        deletedAt:
          nextStatus === 'deleted'
            ? (t.deletedAt ?? input.now)
            : input.status !== undefined
              ? null
              : t.deletedAt,
        updatedAt: input.now,
      };
      threads.set(t.id, updated);
      if (t.status === 'published' && nextStatus === 'deleted') {
        const f = forums.get(t.forumId);
        if (f) {
          forums.set(f.id, { ...f, threadsCount: Math.max(0, f.threadsCount - 1) });
        }
      }
      return updated;
    },
    async listEnabledContentFilters() {
      return contentFilters.filter((f) => f.isEnabled);
    },
    async listTagsForEntity(entityType, entityId) {
      if (entityType !== 'thread') return [];
      const ids = threadTags.get(entityId) ?? [];
      return ids.map((id) => tagsMap.get(id)).filter((t): t is TagRecord => t !== undefined);
    },
    async toggleReaction(userId, entityType, entityId, reaction) {
      const key = `${userId}:${entityType}:${entityId}:${reaction}`;
      if (reactions.has(key)) {
        reactions.delete(key);
        return { active: false };
      }
      reactions.add(key);
      return { active: true };
    },
    async toggleBookmark(userId, entityType, entityId) {
      const key = `${userId}:${entityType}:${entityId}`;
      if (bookmarks.has(key)) {
        bookmarks.delete(key);
        return { bookmarked: false };
      }
      bookmarks.add(key);
      return { bookmarked: true };
    },
  };

  const notifications: NotificationRecord[] = [];
  const notificationStore: NotificationStore = {
    async create(input) {
      const rec: NotificationRecord = {
        id: notifications.length + 1,
        userId: input.userId,
        type: input.type,
        category: input.category ?? 'system',
        actorUserId: input.actorUserId ?? null,
        title: input.title ?? '',
        body: input.body ?? null,
        payloadJson: input.payloadJson ?? {},
        readAt: null,
        createdAt: input.createdAt,
      };
      notifications.unshift(rec);
      return rec;
    },
    async listForUser(input) {
      const items = notifications.filter(
        (n) => n.userId === input.userId && (!input.unreadOnly || n.readAt === null),
      );
      return { items, total: items.length, page: input.page ?? 1, pageSize: input.pageSize ?? 20 };
    },
    async countUnread(userId) {
      return notifications.filter((n) => n.userId === userId && n.readAt === null).length;
    },
    async markRead() {
      return true;
    },
    async markAllRead() {
      return 0;
    },
  };

  const appearances = new Map<number, UserAppearancePreferences>();
  const themeStore: ThemeStore = {
    async listThemes() {
      return [];
    },
    async findThemeById() {
      return null;
    },
    async upsertTheme() {
      throw new Error('not implemented');
    },
    async setThemeStatus() {
      return true;
    },
    async getUserAppearance(uid) {
      return appearances.get(uid) ?? null;
    },
    async upsertUserAppearance(prefs) {
      appearances.set(prefs.userId, prefs);
      return prefs;
    },
  };

  const searchStore: SearchStore = {
    async searchThreads(input) {
      const q = input.query.toLowerCase();
      const hits = [...threads.values()]
        .filter((t) => !t.deletedAt)
        .map((t) => {
          const firstPost = [...posts.values()].find((p) => p.threadId === t.id && p.isFirst);
          return {
            threadId: t.id,
            forumId: t.forumId,
            authorId: t.authorId,
            subject: t.subject,
            contentRaw: firstPost?.contentRaw ?? '',
            repliesCount: t.repliesCount,
            viewsCount: t.viewsCount,
            lastPostAt: t.lastPostAt,
          };
        })
        .filter(
          (h) => h.subject.toLowerCase().includes(q) || h.contentRaw.toLowerCase().includes(q),
        );
      return { items: hits, total: hits.length, page: input.page, pageSize: input.pageSize };
    },
  };

  const siteSettings = new Map<string, SiteSettingRecord>();
  const auditLogs: AuditLogRecord[] = [];
  const adminStore: AdminStore = {
    async getSetting(key) {
      return siteSettings.get(key) ?? null;
    },
    async listSettings() {
      return [...siteSettings.values()];
    },
    async upsertSetting(key, valueJson, updatedAt) {
      const rec: SiteSettingRecord = { key, valueJson, updatedAt };
      siteSettings.set(key, rec);
      return rec;
    },
    async appendAuditLog(input) {
      const rec: AuditLogRecord = {
        id: auditLogs.length + 1,
        actorUserId: input.actorUserId,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        ip: input.ip ?? '',
        metadataJson: input.metadataJson ?? {},
        createdAt: input.createdAt,
      };
      auditLogs.unshift(rec);
      return rec;
    },
    async listAuditLogs(input) {
      const filtered = auditLogs.filter((l) => {
        if (input.action && !l.action.includes(input.action)) return false;
        if (input.targetType && l.targetType !== input.targetType) return false;
        return true;
      });
      const start = (input.page - 1) * input.pageSize;
      return {
        items: filtered.slice(start, start + input.pageSize),
        total: filtered.length,
        page: input.page,
        pageSize: input.pageSize,
      };
    },
    async listUsers(input) {
      const q = input.query?.toLowerCase();
      const all = [...registeredUsers.values()]
        .map((e) => ({
          id: e.user.id,
          username: e.user.username,
          email: e.user.email,
          status: e.user.status,
          roleSlugs: e.user.roleSlugs,
          createdAt: now,
        }))
        .filter((u) => {
          if (input.status && u.status !== input.status) return false;
          if (
            q &&
            !u.username.toLowerCase().includes(q) &&
            !(u.email ?? '').toLowerCase().includes(q)
          ) {
            return false;
          }
          return true;
        });
      const start = (input.page - 1) * input.pageSize;
      return {
        items: all.slice(start, start + input.pageSize),
        total: all.length,
        page: input.page,
        pageSize: input.pageSize,
      };
    },
    async updateUserStatus(userId, status) {
      const entry = registeredUsers.get(userId);
      if (!entry) return false;
      entry.user = { ...entry.user, status };
      return true;
    },
    async setUserRole(userId, roleSlug) {
      const entry = registeredUsers.get(userId);
      if (!entry) return false;
      const roleSlugs = roleSlug === 'member' ? ['member'] : [roleSlug, 'member'];
      entry.user = { ...entry.user, roleSlugs };
      return true;
    },
    async createForum(input) {
      const nextForumId = Math.max(0, ...forums.keys()) + 1;
      const rec: ForumRecord = {
        id: nextForumId,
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
      forums.set(rec.id, rec);
      return rec;
    },
    async updateForum(forumId, input) {
      const cur = forums.get(forumId);
      if (!cur) return null;
      const updated: ForumRecord = {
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
      forums.set(forumId, updated);
      return updated;
    },
    async getDashboardStats(days, nowDate) {
      const usersAll = [...registeredUsers.values()].map((entry) => entry.user);
      const threadsAll = [...threads.values()];
      const postsAll = [...posts.values()];
      let admins = 0;
      let moderators = 0;
      let active = 0;
      let suspended = 0;
      let banned = 0;
      for (const u of usersAll) {
        if (u.status === 'active') active += 1;
        else if (u.status === 'suspended') suspended += 1;
        else if (u.status === 'banned') banned += 1;
        const roles = u.roleSlugs ?? [];
        if (roles.includes('admin')) admins += 1;
        if (roles.includes('moderator') || roles.includes('super_moderator')) moderators += 1;
      }
      return buildAdminDashboardStats({
        days,
        now: nowDate,
        userCreatedDates: usersAll.map(() => now),
        topicCreatedDates: threadsAll.map((t) => t.createdAt),
        postCreatedDates: postsAll.map((p) => p.createdAt),
        totalUsers: usersAll.length,
        totalTopics: threadsAll.length,
        totalPosts: postsAll.length,
        memberBreakdown: { admins, moderators, active, suspended, banned },
      });
    },
  };

  let defaultThemeHash = '01000000';
  try {
    const entryBytes = readFileSync(path.resolve(repoRoot, 'themes/default-native/dist/index.js'));
    defaultThemeHash = createHash('sha256').update(entryBytes).digest('hex').slice(0, 8);
  } catch {
    // fallback if dist not built yet
  }

  const themeRegistry = new ThemeRegistry();
  themeRegistry.register({
    id: 'default-native',
    engine: 'native-ts',
    status: 'active',
    name: 'Moiradi Default',
    version: '0.1.0',
    contentHash: defaultThemeHash,
    author: 'Moiradi Core',
    supportsDesktop: true,
    supportsMobile: true,
    colorSchemes: [
      { id: 'light', name: 'Light' },
      { id: 'dark', name: 'Dark' },
    ],
  });
  themeRegistry.register({
    id: 'e2e-second-theme',
    engine: 'native-ts',
    status: 'staged',
    name: 'E2E Second Theme',
    version: '1.0.0',
    contentHash: 'e2e20000',
    author: 'E2E Author',
    supportsDesktop: true,
    supportsMobile: true,
    colorSchemes: [{ id: 'light', name: 'Light' }],
  });

  const relations = new Set<string>();
  const profilesById = new Map<number, PublicUserProfile>([
    [
      aliceUser.id,
      {
        id: aliceUser.id,
        username: aliceUser.username,
        displayName: aliceUser.displayName,
        avatarUrl: null,
        bio: 'Moiradi core maintainer and community admin.',
        location: null,
        website: null,
        signatureRaw: 'Building Moiradi with TypeScript & React 19',
        roleSlugs: aliceUser.roleSlugs,
        threadsCount: 1,
        postsCount: 1,
        followersCount: 0,
        followingCount: 0,
        createdAt: now,
      },
    ],
  ]);
  const notifPrefsByUser = new Map<number, UserNotificationPrefs>();

  function getOrBuildProfile(userId: number): PublicUserProfile | null {
    const existing = profilesById.get(userId);
    const authEntry = registeredUsers.get(userId);
    let base: PublicUserProfile;
    if (existing) {
      base = existing;
    } else if (authEntry) {
      base = {
        id: authEntry.user.id,
        username: authEntry.user.username,
        displayName: authEntry.user.displayName || authEntry.user.username,
        avatarUrl: null,
        bio: null,
        location: null,
        website: null,
        signatureRaw: null,
        roleSlugs: authEntry.user.roleSlugs,
        threadsCount: 0,
        postsCount: 0,
        followersCount: 0,
        followingCount: 0,
        createdAt: now,
      };
    } else {
      return null;
    }
    return {
      ...base,
      threadsCount: [...threads.values()].filter((t) => t.authorId === userId && !t.deletedAt)
        .length,
      postsCount: [...posts.values()].filter((p) => p.authorId === userId && !p.deletedAt).length,
    };
  }

  const userProfileStore: UserProfileStore = {
    async findPublicProfilesByIds(userIds) {
      const map = new Map<number, PublicUserProfile>();
      for (const id of userIds) {
        const profile = getOrBuildProfile(id);
        if (profile) {
          map.set(id, profile);
        }
      }
      return map;
    },
    async findPublicProfileByUsername(username) {
      for (const entry of registeredUsers.values()) {
        if (entry.user.username === username) {
          return getOrBuildProfile(entry.user.id);
        }
      }
      return null;
    },
    async updateUserProfile(userId, input) {
      const current = getOrBuildProfile(userId);
      if (!current) return null;
      const updated: PublicUserProfile = {
        ...current,
        ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
        ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
        ...(input.bio !== undefined ? { bio: input.bio } : {}),
        ...(input.location !== undefined ? { location: input.location } : {}),
        ...(input.website !== undefined ? { website: input.website } : {}),
        ...(input.signatureRaw !== undefined ? { signatureRaw: input.signatureRaw } : {}),
      };
      profilesById.set(userId, updated);
      const authEntry = registeredUsers.get(userId);
      if (authEntry && input.displayName !== undefined) {
        authEntry.user = { ...authEntry.user, displayName: input.displayName };
      }
      return updated;
    },
    async getNotificationPrefs(userId) {
      return notifPrefsByUser.get(userId) ?? { ...DEFAULT_NOTIFICATION_PREFS };
    },
    async updateNotificationPrefs(userId, patch) {
      const cur = notifPrefsByUser.get(userId) ?? { ...DEFAULT_NOTIFICATION_PREFS };
      const next: UserNotificationPrefs = {
        onReply: patch.onReply ?? cur.onReply,
        onMention: patch.onMention ?? cur.onMention,
        onDm: patch.onDm ?? cur.onDm,
        onFollow: patch.onFollow ?? cur.onFollow,
        onSystem: patch.onSystem ?? cur.onSystem,
      };
      notifPrefsByUser.set(userId, next);
      return next;
    },
    async listActiveSessions(userId, currentNow) {
      return [...sessions.values()]
        .filter(
          (s) =>
            s.userId === userId &&
            s.revokedAt === null &&
            s.expiresAt.getTime() > currentNow.getTime(),
        )
        .map((s) => ({
          id: s.id,
          ip: s.ip,
          userAgent: s.userAgent,
          deviceLabel: s.deviceLabel,
          expiresAt: s.expiresAt,
          lastActiveAt: s.lastActiveAt,
        }));
    },
    async revokeUserSession(userId, sessionId, revokedAt) {
      for (const [tokenHash, s] of sessions.entries()) {
        if (s.userId === userId && s.id === sessionId && s.revokedAt === null) {
          sessions.set(tokenHash, { ...s, revokedAt });
          return true;
        }
      }
      return false;
    },
    async listThreadsByAuthor(userId, page, pageSize) {
      const items = [...threads.values()].filter((t) => t.authorId === userId && !t.deletedAt);
      return { items, total: items.length, page, pageSize };
    },
    async listBookmarkedThreads(userId, page, pageSize) {
      const items = [...threads.values()].filter((t) => bookmarks.has(`${userId}:thread:${t.id}`));
      return { items, total: items.length, page, pageSize };
    },
    async listGuideThreads(tab, page, pageSize) {
      let items = [...threads.values()].filter((t) => !t.deletedAt);
      if (tab === 'featured') items = items.filter((t) => t.isFeatured);
      if (tab === 'hot') items = [...items].sort((a, b) => b.viewsCount - a.viewsCount);
      return { items, total: items.length, page, pageSize };
    },
    async getRelationState(viewerId, targetUserId) {
      return {
        isFollowing: relations.has(`${viewerId}:${targetUserId}:follow`),
        isBlocked: relations.has(`${viewerId}:${targetUserId}:block`),
      };
    },
    async toggleRelation(userId, targetUserId, relationType) {
      const key = `${userId}:${targetUserId}:${relationType}`;
      if (relations.has(key)) {
        relations.delete(key);
        return { active: false };
      }
      relations.add(key);
      return { active: true };
    },
  };

  const dmConversations = new Map<number, DmConversationRecord>([
    [
      1,
      {
        id: 1,
        type: 'direct',
        subject: 'Welcome to Direct Messages',
        creatorId: 2,
        lastMessageAt: now,
        createdAt: now,
      },
    ],
  ]);
  const dmParticipants: DmParticipantRecord[] = [
    {
      id: 1,
      conversationId: 1,
      userId: aliceUser.id,
      lastReadMessageId: 0,
      unreadCount: 1,
      isMuted: false,
      joinedAt: now,
    },
    {
      id: 2,
      conversationId: 1,
      userId: 2,
      lastReadMessageId: 1,
      unreadCount: 0,
      isMuted: false,
      joinedAt: now,
    },
  ];
  const dmMessages: DmMessageRecord[] = [
    {
      id: 1,
      conversationId: 1,
      senderId: 2,
      body: 'Hey Alice! Direct messages are live in the E2E preview server.',
      createdAt: now,
      deletedAt: null,
    },
  ];
  let nextConvId = 2;
  let nextPartId = 3;
  let nextMsgId = 2;

  const dmStore: DmStore = {
    async findOrCreateDirectConversation(userA, userB, t) {
      for (const conv of dmConversations.values()) {
        if (conv.type !== 'direct') continue;
        const members = dmParticipants
          .filter((p) => p.conversationId === conv.id)
          .map((p) => p.userId);
        if (members.includes(userA) && members.includes(userB) && members.length === 2) {
          return conv;
        }
      }
      const conv: DmConversationRecord = {
        id: nextConvId++,
        type: 'direct',
        subject: '',
        creatorId: userA,
        lastMessageAt: t,
        createdAt: t,
      };
      dmConversations.set(conv.id, conv);
      for (const uid of new Set([userA, userB])) {
        dmParticipants.push({
          id: nextPartId++,
          conversationId: conv.id,
          userId: uid,
          lastReadMessageId: 0,
          unreadCount: 0,
          isMuted: false,
          joinedAt: t,
        });
      }
      return conv;
    },
    async createGroupConversation(creatorId, participantIds, subject, t) {
      const conv: DmConversationRecord = {
        id: nextConvId++,
        type: 'group',
        subject,
        creatorId,
        lastMessageAt: t,
        createdAt: t,
      };
      dmConversations.set(conv.id, conv);
      for (const uid of new Set([creatorId, ...participantIds])) {
        dmParticipants.push({
          id: nextPartId++,
          conversationId: conv.id,
          userId: uid,
          lastReadMessageId: 0,
          unreadCount: 0,
          isMuted: false,
          joinedAt: t,
        });
      }
      return conv;
    },
    async listConversationsForUser(userId, page = 1, pageSize = 20) {
      const userParts = dmParticipants.filter((p) => p.userId === userId);
      const items = userParts
        .map((p) => {
          const conv = dmConversations.get(p.conversationId);
          if (!conv) return null;
          return {
            ...conv,
            unreadCount: p.unreadCount,
            lastReadMessageId: p.lastReadMessageId,
            isMuted: p.isMuted,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime());
      const start = (page - 1) * pageSize;
      return { items: items.slice(start, start + pageSize), total: items.length, page, pageSize };
    },
    async listParticipants(conversationId) {
      return dmParticipants.filter((p) => p.conversationId === conversationId);
    },
    async isParticipant(conversationId, userId) {
      return dmParticipants.some((p) => p.conversationId === conversationId && p.userId === userId);
    },
    async isBlockedBetween(userA, userB) {
      return relations.has(`${userA}:${userB}:block`) || relations.has(`${userB}:${userA}:block`);
    },
    async sendMessage(conversationId, senderId, body, t) {
      const msg: DmMessageRecord = {
        id: nextMsgId++,
        conversationId,
        senderId,
        body,
        createdAt: t,
        deletedAt: null,
      };
      dmMessages.push(msg);
      const conv = dmConversations.get(conversationId);
      if (conv) {
        dmConversations.set(conversationId, { ...conv, lastMessageAt: t });
      }
      for (let i = 0; i < dmParticipants.length; i++) {
        const p = dmParticipants[i];
        if (p && p.conversationId === conversationId && p.userId !== senderId) {
          dmParticipants[i] = { ...p, unreadCount: p.unreadCount + 1 };
        }
      }
      return msg;
    },
    async listMessages(conversationId, page = 1, pageSize = 20) {
      const items = dmMessages.filter(
        (m) => m.conversationId === conversationId && m.deletedAt === null,
      );
      const start = (page - 1) * pageSize;
      return { items: items.slice(start, start + pageSize), total: items.length, page, pageSize };
    },
    async markConversationRead(conversationId, userId, lastReadMessageId) {
      for (let i = 0; i < dmParticipants.length; i++) {
        const p = dmParticipants[i];
        if (p && p.conversationId === conversationId && p.userId === userId) {
          dmParticipants[i] = { ...p, lastReadMessageId, unreadCount: 0 };
        }
      }
    },
    async setMuted(conversationId, userId, isMuted) {
      for (let i = 0; i < dmParticipants.length; i++) {
        const p = dmParticipants[i];
        if (p && p.conversationId === conversationId && p.userId === userId) {
          dmParticipants[i] = { ...p, isMuted };
        }
      }
    },
    async softDeleteMessage(messageId, senderId, t) {
      const idx = dmMessages.findIndex((m) => m.id === messageId && m.senderId === senderId);
      const existing = dmMessages[idx];
      if (!existing) return false;
      dmMessages[idx] = { ...existing, deletedAt: t };
      return true;
    },
  };

  const currencies: CurrencyRecord[] = [
    {
      id: 1,
      code: 'gold',
      name: 'Gold',
      unit: 'G',
      isEnabled: true,
      legacySlot: 2,
    },
    {
      id: 2,
      code: 'reputation',
      name: 'Reputation',
      unit: 'pts',
      isEnabled: true,
      legacySlot: 1,
    },
  ];
  const creditBalances = new Map<string, number>([
    [`${aliceUser.id}:1`, 250],
    [`${aliceUser.id}:2`, 42],
  ]);
  const creditLedger: CreditLedgerRecord[] = [
    {
      id: 1,
      userId: aliceUser.id,
      currencyId: 1,
      delta: 200,
      balanceAfter: 200,
      operation: 'welcome_bonus',
      referenceType: 'system',
      referenceId: 'init',
      reason: 'Welcome community bonus',
      createdAt: new Date(now.getTime() - 3600_000),
    },
    {
      id: 2,
      userId: aliceUser.id,
      currencyId: 1,
      delta: 50,
      balanceAfter: 250,
      operation: 'thread_created',
      referenceType: 'thread',
      referenceId: '1',
      reason: 'Published Welcome to Moiradi Full-Stack E2E',
      createdAt: now,
    },
  ];
  let nextLedgerId = 3;

  const creditStore: CreditStore = {
    async listCurrencies(includeDisabled = false) {
      return includeDisabled ? currencies : currencies.filter((c) => c.isEnabled);
    },
    async findCurrencyByCode(code) {
      return currencies.find((c) => c.code === code) ?? null;
    },
    async getUserBalances(userId) {
      const result: UserBalanceRecord[] = currencies.map((c) => ({
        userId,
        currencyId: c.id,
        currencyCode: c.code,
        currencyName: c.name,
        currencyUnit: c.unit,
        balance: creditBalances.get(`${userId}:${c.id}`) ?? 0,
        updatedAt: now,
      }));
      return result;
    },
    async applyLedgerDelta(input) {
      const key = `${input.userId}:${input.currencyId}`;
      const next = (creditBalances.get(key) ?? 0) + input.delta;
      creditBalances.set(key, next);
      const entry: CreditLedgerRecord = {
        id: nextLedgerId++,
        userId: input.userId,
        currencyId: input.currencyId,
        delta: input.delta,
        balanceAfter: next,
        operation: input.operation,
        referenceType: input.referenceType ?? null,
        referenceId: input.referenceId ?? null,
        reason: input.reason ?? '',
        createdAt: input.now,
      };
      creditLedger.unshift(entry);
      return entry;
    },
    async transferBalance(input) {
      const debit = await this.applyLedgerDelta({
        userId: input.fromUserId,
        currencyId: input.currencyId,
        delta: -input.amount,
        operation: 'transfer_out',
        reason: input.reason ?? 'Transfer',
        now: input.now,
      });
      const credit = await this.applyLedgerDelta({
        userId: input.toUserId,
        currencyId: input.currencyId,
        delta: input.amount,
        operation: 'transfer_in',
        reason: input.reason ?? 'Transfer',
        now: input.now,
      });
      return { debit, credit };
    },
    async listLedger(options) {
      const page = options.page ?? 1;
      const pageSize = options.pageSize ?? 20;
      const filtered = creditLedger.filter(
        (l) =>
          l.userId === options.userId &&
          (options.currencyId === undefined || l.currencyId === options.currencyId),
      );
      const start = (page - 1) * pageSize;
      return {
        items: filtered.slice(start, start + pageSize),
        total: filtered.length,
        page,
        pageSize,
      };
    },
  };

  const attachments = new Map<number, AttachmentRecord>();
  let nextAttachmentId = 1;
  const attachmentStore: AttachmentStore = {
    async create(input) {
      const rec: AttachmentRecord = {
        id: nextAttachmentId++,
        ownerUserId: input.ownerUserId,
        entityType: input.entityType,
        entityId: input.entityId,
        filename: input.filename,
        storageDriver: input.storageDriver,
        storageKey: input.storageKey,
        mimeType: input.mimeType,
        fileSize: input.fileSize,
        isImage: input.isImage,
        downloadsCount: 0,
        metadataJson: input.metadataJson ?? {},
        createdAt: input.createdAt,
      };
      attachments.set(rec.id, rec);
      return rec;
    },
    async findById(id) {
      return attachments.get(id) ?? null;
    },
    async listByEntity(entityType, entityId) {
      return [...attachments.values()].filter(
        (a) => a.entityType === entityType && a.entityId === entityId,
      );
    },
    async attachToEntity(attachmentIds, ownerUserId, entityType, entityId) {
      let count = 0;
      for (const id of attachmentIds) {
        const a = attachments.get(id);
        if (a && a.ownerUserId === ownerUserId) {
          attachments.set(id, { ...a, entityType, entityId });
          count++;
        }
      }
      return count;
    },
    async incrementDownloads(id) {
      const a = attachments.get(id);
      if (a) attachments.set(id, { ...a, downloadsCount: a.downloadsCount + 1 });
    },
    async deleteById(id) {
      return attachments.delete(id);
    },
  };
  const attachmentStorage = new MemoryStorageDriver();

  const tagsMap = new Map<number, TagRecord>([
    [1, { id: 1, slug: 'release', name: 'Release', forumId: null, color: '#2563eb' }],
    [2, { id: 2, slug: 'guide', name: 'Guide', forumId: null, color: '#16a34a' }],
    [3, { id: 3, slug: 'discussion', name: 'Discussion', forumId: null, color: '#9333ea' }],
  ]);
  let nextTagId = 4;
  const threadTags = new Map<number, number[]>([[1, [1, 2]]]);

  const announcementsList: AnnouncementRecord[] = [
    {
      id: 1,
      authorId: aliceUser.id,
      title: 'Welcome to Moiradi',
      content: 'Explore topics by tag, report issues to moderators, and customize your profile.',
      scopeForumIds: [],
      displayOrder: 0,
      startsAt: new Date(now.getTime() - 3600_000),
      endsAt: null,
      createdAt: now,
    },
  ];
  let nextAnnouncementId = 2;

  const reportsList: ReportRecord[] = [];
  let nextReportId = 1;

  const contentFilters: ContentFilterRecord[] = [
    {
      id: 1,
      pattern: 'spam_link',
      matchType: 'literal',
      action: 'replace',
      replacement: '[filtered]',
      isEnabled: true,
      createdAt: now,
    },
  ];
  let nextFilterId = 2;

  const moderationStore: ModerationStore = {
    async createReport(input) {
      const rec: ReportRecord = {
        id: nextReportId++,
        reporterId: input.reporterId,
        targetType: input.targetType,
        targetId: input.targetId,
        reason: input.reason,
        status: 'open',
        resolvedBy: null,
        resolutionNote: '',
        createdAt: input.now,
        resolvedAt: null,
      };
      reportsList.unshift(rec);
      return rec;
    },
    async listReports(options) {
      const filtered = options.status
        ? reportsList.filter((r) => r.status === options.status)
        : reportsList;
      const start = (options.page - 1) * options.pageSize;
      return {
        items: filtered.slice(start, start + options.pageSize),
        total: filtered.length,
        page: options.page,
        pageSize: options.pageSize,
      };
    },
    async resolveReport(input) {
      const idx = reportsList.findIndex((r) => r.id === input.reportId);
      const cur = reportsList[idx];
      if (!cur) return null;
      const updated: ReportRecord = {
        ...cur,
        status: input.status,
        resolvedBy: input.resolvedBy,
        resolutionNote: input.resolutionNote,
        resolvedAt: input.now,
      };
      reportsList[idx] = updated;
      return updated;
    },
    async listThreadsByStatus(status, page, pageSize) {
      const filtered = [...threads.values()].filter((t) => t.status === status);
      const start = (page - 1) * pageSize;
      return {
        items: filtered.slice(start, start + pageSize),
        total: filtered.length,
        page,
        pageSize,
      };
    },
    async approveThread(threadId, currentNow) {
      const t = threads.get(threadId);
      if (!t || t.status !== 'pending_review') return null;
      const updated: ThreadRecord = { ...t, status: 'published', updatedAt: currentNow };
      threads.set(threadId, updated);
      for (const [pid, p] of posts.entries()) {
        if (p.threadId === threadId && p.status === 'pending_review') {
          posts.set(pid, { ...p, status: 'published', updatedAt: currentNow });
        }
      }
      const f = forums.get(t.forumId);
      if (f) {
        forums.set(f.id, {
          ...f,
          threadsCount: f.threadsCount + 1,
          postsCount: f.postsCount + 1,
          todayPostsCount: f.todayPostsCount + 1,
        });
      }
      return updated;
    },
    async restoreDeletedThread(threadId, currentNow) {
      const t = threads.get(threadId);
      if (!t || t.status !== 'deleted') return null;
      const updated: ThreadRecord = {
        ...t,
        status: 'published',
        deletedAt: null,
        updatedAt: currentNow,
      };
      threads.set(threadId, updated);
      const f = forums.get(t.forumId);
      if (f) {
        forums.set(f.id, { ...f, threadsCount: f.threadsCount + 1 });
      }
      return updated;
    },
    async listActiveAnnouncements(currentNow, forumId) {
      return announcementsList.filter((a) => {
        if (a.startsAt.getTime() > currentNow.getTime()) return false;
        if (a.endsAt && a.endsAt.getTime() <= currentNow.getTime()) return false;
        if (a.scopeForumIds.length === 0) return true;
        return forumId !== undefined ? a.scopeForumIds.includes(forumId) : true;
      });
    },
    async listAllAnnouncements() {
      return [...announcementsList];
    },
    async createAnnouncement(input) {
      const rec: AnnouncementRecord = {
        id: nextAnnouncementId++,
        authorId: input.authorId,
        title: input.title,
        content: input.content,
        scopeForumIds: [...input.scopeForumIds],
        displayOrder: input.displayOrder,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        createdAt: input.now,
      };
      announcementsList.unshift(rec);
      return rec;
    },
    async updateAnnouncement(id, patch) {
      const idx = announcementsList.findIndex((a) => a.id === id);
      const cur = announcementsList[idx];
      if (!cur) return null;
      const updated: AnnouncementRecord = {
        ...cur,
        title: patch.title !== undefined ? patch.title : cur.title,
        content: patch.content !== undefined ? patch.content : cur.content,
        scopeForumIds:
          patch.scopeForumIds !== undefined ? [...patch.scopeForumIds] : cur.scopeForumIds,
        displayOrder: patch.displayOrder !== undefined ? patch.displayOrder : cur.displayOrder,
      };
      announcementsList[idx] = updated;
      return updated;
    },
    async deleteAnnouncement(id) {
      const idx = announcementsList.findIndex((a) => a.id === id);
      if (idx === -1) return false;
      announcementsList.splice(idx, 1);
      return true;
    },
    async listTags(forumId) {
      return [...tagsMap.values()].filter(
        (t) => forumId === undefined || t.forumId === null || t.forumId === forumId,
      );
    },
    async createTag(input) {
      const rec: TagRecord = {
        id: nextTagId++,
        slug: input.slug,
        name: input.name,
        forumId: input.forumId,
        color: input.color,
      };
      tagsMap.set(rec.id, rec);
      return rec;
    },
    async updateTag(id, patch) {
      const cur = tagsMap.get(id);
      if (!cur) return null;
      const updated: TagRecord = {
        ...cur,
        slug: patch.slug !== undefined ? patch.slug : cur.slug,
        name: patch.name !== undefined ? patch.name : cur.name,
        forumId: patch.forumId !== undefined ? patch.forumId : cur.forumId,
        color: patch.color !== undefined ? patch.color : cur.color,
      };
      tagsMap.set(id, updated);
      return updated;
    },
    async deleteTag(id) {
      return tagsMap.delete(id);
    },
    async listThreadsByTagSlug(slug, page, pageSize) {
      const tag = [...tagsMap.values()].find((t) => t.slug === slug) ?? null;
      if (!tag) {
        return { tag: null, threads: { items: [], total: 0, page, pageSize } };
      }
      const matching = [...threads.values()].filter(
        (th) =>
          th.status === 'published' &&
          th.deletedAt === null &&
          (threadTags.get(th.id) ?? []).includes(tag.id),
      );
      const start = (page - 1) * pageSize;
      return {
        tag,
        threads: {
          items: matching.slice(start, start + pageSize),
          total: matching.length,
          page,
          pageSize,
        },
      };
    },
    async listContentFilters() {
      return [...contentFilters];
    },
    async createContentFilter(input) {
      const rec: ContentFilterRecord = {
        id: nextFilterId++,
        pattern: input.pattern,
        matchType: input.matchType,
        action: input.action,
        replacement: input.replacement,
        isEnabled: input.isEnabled,
        createdAt: input.now,
      };
      contentFilters.unshift(rec);
      return rec;
    },
    async updateContentFilter(id, patch) {
      const idx = contentFilters.findIndex((f) => f.id === id);
      const cur = contentFilters[idx];
      if (!cur) return null;
      const next: ContentFilterRecord = {
        ...cur,
        pattern: patch.pattern ?? cur.pattern,
        matchType: patch.matchType ?? cur.matchType,
        action: patch.action ?? cur.action,
        replacement: patch.replacement ?? cur.replacement,
        isEnabled: patch.isEnabled ?? cur.isEnabled,
      };
      contentFilters[idx] = next;
      return next;
    },
    async deleteContentFilter(id) {
      const idx = contentFilters.findIndex((f) => f.id === id);
      if (idx === -1) return false;
      contentFilters.splice(idx, 1);
      return true;
    },
  };

  const dailyPageviewsMap = new Map<
    string,
    { loggedIn: number; anonymous: number; crawlers: number }
  >();
  const searchLogsList: {
    readonly term: string;
    readonly visitorKey: string;
    readonly createdAt: Date;
  }[] = [];

  const analyticsStore: AnalyticsStore = {
    async flushDailyPageviews(deltas) {
      for (const d of deltas) {
        const cur = dailyPageviewsMap.get(d.statDate) ?? {
          loggedIn: 0,
          anonymous: 0,
          crawlers: 0,
        };
        cur.loggedIn += d.loggedIn;
        cur.anonymous += d.anonymous;
        cur.crawlers += d.crawlers;
        dailyPageviewsMap.set(d.statDate, cur);
      }
    },
    async listDailyPageviews(days, nowDate) {
      const since = toUtcDayKey(new Date(nowDate.getTime() - (Math.max(1, days) - 1) * 86_400_000));
      return [...dailyPageviewsMap.entries()]
        .filter(([date]) => date >= since)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, b]) => ({ date, ...b }));
    },
    async getTotalPageviews() {
      let total = 0;
      for (const b of dailyPageviewsMap.values()) {
        total += b.loggedIn + b.anonymous + b.crawlers;
      }
      return total;
    },
    async recordSearchQuery(input) {
      const term = input.query.trim().toLowerCase().slice(0, 128);
      if (!term) return;
      searchLogsList.push({ term, visitorKey: input.visitorKey, createdAt: input.now });
    },
    async listTopSearchQueries(days, limit, nowDate) {
      const since = nowDate.getTime() - Math.max(1, days) * 86_400_000;
      const byTerm = new Map<string, { searches: number; visitors: Set<string> }>();
      for (const row of searchLogsList) {
        if (row.createdAt.getTime() < since) continue;
        const cur = byTerm.get(row.term) ?? { searches: 0, visitors: new Set<string>() };
        cur.searches += 1;
        cur.visitors.add(row.visitorKey);
        byTerm.set(row.term, cur);
      }
      return [...byTerm.entries()]
        .map(([term, v]) => ({ term, searches: v.searches, uniqueUsers: v.visitors.size }))
        .sort((a, b) => b.searches - a.searches)
        .slice(0, limit);
    },
    async getCommunityHealthExtras(nowDate) {
      const since1d = nowDate.getTime() - 86_400_000;
      const since30d = nowDate.getTime() - 30 * 86_400_000;
      const dauUsers = new Set<number>();
      const mauUsers = new Set<number>();
      for (const p of posts.values()) {
        if (p.authorId === null) continue;
        const ms = p.createdAt.getTime();
        if (ms >= since1d) dauUsers.add(p.authorId);
        if (ms >= since30d) mauUsers.add(p.authorId);
      }
      let unansweredTopics = 0;
      for (const th of threads.values()) {
        if (th.status === 'published' && th.repliesCount === 0) unansweredTopics += 1;
      }
      let uploadsBytes = 0;
      for (const a of attachments.values()) {
        uploadsBytes += a.fileSize;
      }
      return {
        dau: dauUsers.size,
        mau: mauUsers.size,
        unansweredTopics,
        uploadsCount: attachments.size,
        uploadsBytes,
      };
    },
    async pruneOldAnalytics(retentionDays, nowDate) {
      const cutoff = nowDate.getTime() - Math.max(7, retentionDays) * 86_400_000;
      const cutoffKey = toUtcDayKey(new Date(cutoff));
      let deletedRows = 0;
      for (const key of dailyPageviewsMap.keys()) {
        if (key < cutoffKey) {
          dailyPageviewsMap.delete(key);
          deletedRows += 1;
        }
      }
      return { deletedRows };
    },
  };

  const { app } = await createServer({
    autoConnectDb: false,
    renderMode: 'all-native',
    sessionSecret: 'e2e-test-session-secret',
    authStore,
    forumStore,
    creditStore,
    attachmentStore,
    attachmentStorage,
    notificationStore,
    dmStore,
    searchStore,
    adminStore,
    themeStore,
    userProfileStore,
    moderationStore,
    analyticsStore,
    themeRegistry,
    extraPlugins: [
      checkinPlugin,
      pollsPlugin,
      oauthPlugin,
      medalsPlugin,
      tasksPlugin,
      groupsPlugin,
    ],
    staticAssets: {
      themesRootDir: path.resolve(repoRoot, 'themes'),
      webDistDir: path.resolve(repoRoot, 'apps/web/dist'),
      vendorDir: path.resolve(repoRoot, 'apps/web/dist-vendor'),
    },
  });

  // Serve a real React 19 ESM 2nd theme pack for staged preview & zero-restart activation E2E
  const secondThemeJs = `
import { jsx, jsxs } from 'react/jsx-runtime';
import { defineTheme } from '@moiradi/theme-sdk';

function SecondHomePage({ forums, onNavigate }) {
  return jsxs('div', {
    className: 'space-y-4',
    children: [
      jsx('div', { className: 'alert alert-info', children: 'Second Theme Pack Active' }),
      jsx('h1', { className: 'text-xl font-bold', children: 'Boards' }),
      ...forums.map((f) => jsx('div', { children: f.name }, f.id)),
    ],
  });
}

export default defineTheme({
  manifest: {
    id: 'e2e-second-theme',
    name: 'E2E Second Theme',
    version: '1.0.0',
    author: 'E2E Author',
    engine: 'native-ts',
    supportsDesktop: true,
    supportsMobile: true,
    colorSchemes: [{ id: 'light', name: 'Light' }],
  },
  pages: { home: SecondHomePage },
});
`;
  app.get('/themes/e2e-second-theme/e2e20000/index.js', async (_req, reply) =>
    reply.type('text/javascript; charset=utf-8').send(secondThemeJs),
  );
  app.get('/themes/e2e-second-theme/e2e20000/theme.css', async (_req, reply) =>
    reply.type('text/css; charset=utf-8').send('/* e2e-second-theme */'),
  );

  await app.listen({ host: '127.0.0.1', port: 4173 });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
