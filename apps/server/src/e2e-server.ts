import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AdminStore,
  AuditLogRecord,
  ForumRecord,
  ForumStore,
  NotificationRecord,
  NotificationStore,
  PostRecord,
  SearchStore,
  SiteSettingRecord,
  ThemeStore,
  ThreadRecord,
  UserAppearancePreferences,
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
      const updated = { ...t, isLocked: input.isLocked ?? t.isLocked };
      threads.set(t.id, updated);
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

  const { app } = await createServer({
    autoConnectDb: false,
    renderMode: 'all-native',
    sessionSecret: 'e2e-test-session-secret',
    authStore,
    forumStore,
    notificationStore,
    searchStore,
    adminStore,
    themeStore,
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
