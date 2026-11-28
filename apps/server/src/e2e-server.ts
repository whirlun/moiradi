import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AdminStore,
  AuditLogRecord,
  DmConversationRecord,
  DmMessageRecord,
  DmParticipantRecord,
  DmStore,
  ForumRecord,
  ForumStore,
  NotificationRecord,
  NotificationStore,
  PostRecord,
  PublicUserProfile,
  SearchStore,
  SiteSettingRecord,
  ThemeStore,
  ThreadRecord,
  UserAppearancePreferences,
  UserProfileStore,
} from '@moiradi/db';
import {
  type AuthSessionRecord,
  type AuthStore,
  type AuthUserSummary,
  ThemeRegistry,
  hashPassword,
} from '@moiradi/kernel';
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
  let aliceCred = {
    passwordHash,
    legacyUcHash: null as string | null,
    legacyUcSalt: null as string | null,
  };

  const sessions = new Map<string, AuthSessionRecord>();
  const authStore: AuthStore = {
    async findUserForLogin(identifier) {
      if (identifier === aliceUser.username || identifier === aliceUser.email) {
        return { user: aliceUser, credential: aliceCred };
      }
      return null;
    },
    async findUserById(id) {
      return id === aliceUser.id ? aliceUser : null;
    },
    async upgradeCredential(_uid, nextHash) {
      aliceCred = { passwordHash: nextHash, legacyUcHash: null, legacyUcSalt: null };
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
    async revokeAllSessionsForUser() {},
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
      const items = [...threads.values()].filter((t) => t.forumId === opt.forumId && !t.deletedAt);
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
        .filter((p) => p.threadId === opt.threadId && p.status === 'published')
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
      return [];
    },
    async listTagsForEntity() {
      return [];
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
      return {
        items: auditLogs,
        total: auditLogs.length,
        page: input.page,
        pageSize: input.pageSize,
      };
    },
    async listUsers(input) {
      return {
        items: [
          {
            id: aliceUser.id,
            username: aliceUser.username,
            email: aliceUser.email,
            status: 'active',
            createdAt: now,
          },
        ],
        total: 1,
        page: input.page,
        pageSize: input.pageSize,
      };
    },
    async updateUserStatus() {
      return true;
    },
  };

  const themeRegistry = new ThemeRegistry();
  themeRegistry.register({
    id: 'default-native',
    engine: 'native-ts',
    status: 'active',
    name: 'Moiradi Default',
    version: '0.1.0',
    contentHash: '01000000',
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
  const aliceProfile: PublicUserProfile = {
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
  };

  const userProfileStore: UserProfileStore = {
    async findPublicProfilesByIds(userIds) {
      const map = new Map<number, PublicUserProfile>();
      if (userIds.includes(aliceProfile.id)) {
        map.set(aliceProfile.id, {
          ...aliceProfile,
          threadsCount: [...threads.values()].filter((t) => t.authorId === aliceProfile.id).length,
          postsCount: [...posts.values()].filter((p) => p.authorId === aliceProfile.id).length,
        });
      }
      return map;
    },
    async findPublicProfileByUsername(username) {
      if (username !== aliceProfile.username) return null;
      return {
        ...aliceProfile,
        threadsCount: [...threads.values()].filter((t) => t.authorId === aliceProfile.id).length,
        postsCount: [...posts.values()].filter((p) => p.authorId === aliceProfile.id).length,
      };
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

  const { app } = await createServer({
    autoConnectDb: false,
    renderMode: 'all-native',
    sessionSecret: 'e2e-test-session-secret',
    authStore,
    forumStore,
    notificationStore,
    dmStore,
    searchStore,
    adminStore,
    themeStore,
    userProfileStore,
    themeRegistry,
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
