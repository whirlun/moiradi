import type {
  AdminStore,
  AuditLogRecord,
  ForumRecord,
  PublicUserProfile,
  SiteSettingRecord,
  ThemeStore,
  UserAppearancePreferences,
  UserNotificationPrefs,
  UserProfileStore,
} from '@moiradi/db';
import {
  type AuthSessionRecord,
  type AuthStore,
  type AuthUserSummary,
  type StoredCredential,
  hashPassword,
} from '@moiradi/kernel';
import { definePlugin, z } from '@moiradi/plugin-sdk';
import { describe, expect, it } from 'vitest';
import { createServer } from './index.js';

function createContractAuthStore(pwHash: string): AuthStore {
  const users = new Map<number, AuthUserSummary>([
    [
      1,
      {
        id: 1,
        username: 'admin',
        email: 'admin@example.com',
        displayName: 'Admin',
        status: 'active',
        roleSlugs: ['admin'],
        primaryRoleId: 1,
      },
    ],
    [
      2,
      {
        id: 2,
        username: 'alice',
        email: 'alice@example.com',
        displayName: 'Alice',
        status: 'active',
        roleSlugs: ['member'],
        primaryRoleId: 2,
      },
    ],
  ]);
  const cred: StoredCredential = { passwordHash: pwHash, legacyUcHash: null, legacyUcSalt: null };
  const sessions = new Map<string, AuthSessionRecord>();

  return {
    async findUserForLogin(id) {
      for (const u of users.values()) {
        if (id === u.username || id === u.email) return { user: u, credential: cred };
      }
      return null;
    },
    async findUserById(uid) {
      return users.get(uid) ?? null;
    },
    async upgradeCredential() {},
    async createSession(s) {
      sessions.set(s.tokenHash, s);
    },
    async findSessionByTokenHash(hash) {
      return sessions.get(hash) ?? null;
    },
    async revokeSessionByTokenHash(hash, revokedAt) {
      const s = sessions.get(hash);
      if (s) sessions.set(hash, { ...s, revokedAt });
    },
    async revokeAllSessionsForUser() {},
  };
}

function createInMemoryAdminStore(): AdminStore {
  const settings = new Map<string, SiteSettingRecord>();
  const logs: AuditLogRecord[] = [];
  const forums = new Map<number, ForumRecord>();
  let nextLogId = 1;
  let nextForumId = 1;

  return {
    async getSetting(key) {
      return settings.get(key) ?? null;
    },
    async listSettings() {
      return [...settings.values()];
    },
    async upsertSetting(key, valueJson, updatedAt) {
      const rec: SiteSettingRecord = { key, valueJson, updatedAt };
      settings.set(key, rec);
      return rec;
    },
    async appendAuditLog(input) {
      const rec: AuditLogRecord = {
        id: nextLogId++,
        actorUserId: input.actorUserId,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        ip: input.ip ?? '',
        metadataJson: input.metadataJson ?? {},
        createdAt: input.createdAt,
      };
      logs.unshift(rec);
      return rec;
    },
    async listAuditLogs(input) {
      const filtered = logs.filter((l) => !input.action || l.action === input.action);
      return {
        items: filtered,
        total: filtered.length,
        page: input.page,
        pageSize: input.pageSize,
      };
    },
    async listUsers(input) {
      const items = [
        {
          id: 1,
          username: 'admin',
          email: 'admin@example.com',
          status: 'active' as const,
          roleSlugs: ['admin'],
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
        },
        {
          id: 2,
          username: 'alice',
          email: 'alice@example.com',
          status: 'active' as const,
          roleSlugs: ['member'],
          createdAt: new Date('2026-12-02T00:00:00.000Z'),
        },
      ];
      return { items, total: items.length, page: input.page, pageSize: input.pageSize };
    },
    async updateUserStatus(userId) {
      return userId === 1 || userId === 2;
    },
    async setUserRole(userId) {
      return userId === 2;
    },
    async createForum(input) {
      const rec: ForumRecord = {
        id: nextForumId++,
        parentId: input.parentId,
        isCategory: input.isCategory,
        name: input.name,
        slug: input.slug,
        description: input.description,
        rules: null,
        iconUrl: null,
        themeOverrideId: null,
        displayOrder: input.displayOrder,
        visibility: input.visibility,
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
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
        updatedAt: input.now,
      };
      forums.set(forumId, updated);
      return updated;
    },
    async getDashboardStats(days) {
      const empty = { today: 0, last7d: 0, last30d: 0, total: 2 };
      return {
        days,
        daily: [{ date: '2026-12-06', newUsers: 1, newTopics: 2, newPosts: 3 }],
        metrics: { newUsers: empty, newTopics: empty, newPosts: empty },
        memberBreakdown: { admins: 1, moderators: 0, active: 2, suspended: 0, banned: 0 },
      };
    },
  };
}

function createInMemoryThemeStore(): ThemeStore {
  const prefs = new Map<number, UserAppearancePreferences>();
  return {
    async listThemes() {
      return [];
    },
    async findThemeById() {
      return null;
    },
    async upsertTheme(input) {
      return {
        id: input.id,
        engine: input.engine,
        status: input.status ?? 'active',
        name: input.name,
        version: input.version,
        contentHash: input.contentHash ?? null,
        author: input.author ?? '',
        supportsDesktop: input.supportsDesktop ?? true,
        supportsMobile: input.supportsMobile ?? true,
        colorSchemes: input.colorSchemes ?? [],
        metadataJson: input.metadataJson ?? {},
        createdAt: input.now,
        updatedAt: input.now,
      };
    },
    async setThemeStatus() {
      return true;
    },
    async getUserAppearance(userId) {
      return prefs.get(userId) ?? null;
    },
    async upsertUserAppearance(input) {
      prefs.set(input.userId, input);
      return input;
    },
  };
}

function createInMemoryProfileStore(): UserProfileStore {
  let aliceProfile: PublicUserProfile = {
    id: 2,
    username: 'alice',
    displayName: 'Alice',
    avatarUrl: null,
    bio: 'Hello',
    location: null,
    website: null,
    signatureRaw: null,
    roleSlugs: ['member'],
    threadsCount: 0,
    postsCount: 0,
    followersCount: 0,
    followingCount: 0,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
  };
  let notifPrefs: UserNotificationPrefs = {
    onReply: true,
    onMention: true,
    onDm: true,
    onFollow: true,
    onSystem: true,
  };
  const sessions = [
    {
      id: 'sess-1',
      ip: '127.0.0.1',
      userAgent: 'Vitest',
      deviceLabel: 'Test',
      expiresAt: new Date('2027-01-01T00:00:00.000Z'),
      lastActiveAt: new Date('2026-12-06T00:00:00.000Z'),
    },
  ];
  return {
    async findPublicProfilesByIds(ids) {
      const m = new Map<number, PublicUserProfile>();
      if (ids.includes(2)) m.set(2, aliceProfile);
      return m;
    },
    async findPublicProfileByUsername(username) {
      return username === 'alice' ? aliceProfile : null;
    },
    async updateUserProfile(userId, input) {
      if (userId !== 2) return null;
      aliceProfile = {
        ...aliceProfile,
        ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
        ...(input.bio !== undefined ? { bio: input.bio } : {}),
      };
      return aliceProfile;
    },
    async getNotificationPrefs() {
      return notifPrefs;
    },
    async updateNotificationPrefs(_uid, patch) {
      notifPrefs = { ...notifPrefs, ...patch };
      return notifPrefs;
    },
    async listActiveSessions() {
      return sessions;
    },
    async revokeUserSession(_uid, sessionId) {
      const idx = sessions.findIndex((s) => s.id === sessionId);
      if (idx === -1) return false;
      sessions.splice(idx, 1);
      return true;
    },
    async listThreadsByAuthor(_uid, page, pageSize) {
      return { items: [], total: 0, page, pageSize };
    },
    async listBookmarkedThreads(_uid, page, pageSize) {
      return { items: [], total: 0, page, pageSize };
    },
    async listGuideThreads(_tab, page, pageSize) {
      return { items: [], total: 0, page, pageSize };
    },
    async getRelationState() {
      return { isFollowing: false, isBlocked: false };
    },
    async toggleRelation() {
      return { active: true };
    },
  };
}

async function loginAs(
  app: Awaited<ReturnType<typeof createServer>>['app'],
  identifier: string,
): Promise<{ cookie: string; csrfToken: string }> {
  const loginRes = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { identifier, password: 'secret123' },
  });
  const setCookie = loginRes.headers['set-cookie'];
  const cookie = Array.isArray(setCookie)
    ? setCookie.map((c) => c.split(';')[0] ?? '').join('; ')
    : (String(setCookie ?? '').split(';')[0] ?? '');
  const meRes = await app.inject({
    method: 'GET',
    url: '/api/v1/auth/me',
    headers: { cookie },
  });
  const {
    auth: { csrfToken },
  } = meRes.json() as { auth: { csrfToken: string } };
  return { cookie, csrfToken };
}

describe('Unit 6.6 HTTP Contract: /api/v1/admin/* & Ring-0 themes/users/settings', () => {
  it('enforces admin RBAC, stats CSV/JSON export, plugin lifecycle, theme checkpoints, and Ring-0 user/theme routes', async () => {
    const hash = await hashPassword('secret123');
    const togglePlugin = definePlugin({
      manifest: { id: '@moiradi/plugin-toggle-test', name: 'Toggle Test', version: '0.1.0' },
      settingsSchema: z.object({ greeting: z.string().default('hi') }),
      boot() {},
    });

    const { app } = await createServer({
      renderMode: 'all-native',
      authStore: createContractAuthStore(hash),
      adminStore: createInMemoryAdminStore(),
      themeStore: createInMemoryThemeStore(),
      userProfileStore: createInMemoryProfileStore(),
      extraPlugins: [togglePlugin],
    });

    try {
      const admin = await loginAs(app, 'admin');
      const alice = await loginAs(app, 'alice');

      // --- Member forbidden on /api/v1/admin/* ---
      const memberAdmin = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/settings',
        headers: { cookie: alice.cookie },
      });
      expect(memberAdmin.statusCode).toBe(403);

      const memberDiag = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/diagnostics',
        headers: { cookie: alice.cookie },
      });
      expect(memberDiag.statusCode).toBe(403);

      // --- Admin settings ---
      const putSetting = await app.inject({
        method: 'PUT',
        url: '/api/v1/admin/settings/site.name',
        headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrfToken },
        payload: { value: 'Moiradi Forum' },
      });
      expect(putSetting.statusCode).toBe(200);

      const listSettings = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/settings',
        headers: { cookie: admin.cookie },
      });
      expect(listSettings.statusCode).toBe(200);
      expect(listSettings.json()).toMatchObject({
        settings: [expect.objectContaining({ key: 'site.name', valueJson: 'Moiradi Forum' })],
      });

      // --- Admin users (self-ban blocked, role change succeeds) ---
      const listUsers = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/users',
        headers: { cookie: admin.cookie },
      });
      expect(listUsers.statusCode).toBe(200);
      expect(listUsers.json()).toMatchObject({ total: 2 });

      const selfBan = await app.inject({
        method: 'PATCH',
        url: '/api/v1/admin/users/1/status',
        headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrfToken },
        payload: { status: 'banned' },
      });
      expect(selfBan.statusCode).toBe(400);

      const setRole = await app.inject({
        method: 'PATCH',
        url: '/api/v1/admin/users/2/role',
        headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrfToken },
        payload: { roleSlug: 'moderator' },
      });
      expect(setRole.statusCode).toBe(200);

      // --- Admin forums CRUD ---
      const createForum = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/forums',
        headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrfToken },
        payload: { name: 'General', slug: 'General' },
      });
      expect(createForum.statusCode).toBe(201);
      const { forum } = createForum.json() as { forum: { id: number; slug: string } };
      expect(forum.slug).toBe('general');

      const patchForum = await app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/forums/${forum.id}`,
        headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrfToken },
        payload: { name: 'General Chat' },
      });
      expect(patchForum.statusCode).toBe(200);
      expect(patchForum.json()).toMatchObject({ forum: { name: 'General Chat' } });

      // --- Admin stats & CSV/JSON export ---
      const statsRes = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/stats?days=7',
        headers: { cookie: admin.cookie },
      });
      expect(statsRes.statusCode).toBe(200);
      expect(statsRes.json()).toMatchObject({ days: 7 });

      const csvRes = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/stats/export?days=7&format=csv',
        headers: { cookie: admin.cookie },
      });
      expect(csvRes.statusCode).toBe(200);
      expect(csvRes.headers['content-type']).toContain('text/csv');
      expect(csvRes.headers['content-disposition']).toBe(
        'attachment; filename="moiradi-stats-7d.csv"',
      );
      expect(csvRes.body).toContain('date,logged_in_views');

      const jsonRes = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/stats/export?days=7&format=json',
        headers: { cookie: admin.cookie },
      });
      expect(jsonRes.statusCode).toBe(200);
      expect(jsonRes.headers['content-type']).toContain('application/json');
      expect(jsonRes.headers['content-disposition']).toBe(
        'attachment; filename="moiradi-stats-7d.json"',
      );

      // --- Admin plugins lifecycle & settings ---
      const listPlugins = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/plugins',
        headers: { cookie: admin.cookie },
      });
      expect(listPlugins.statusCode).toBe(200);

      const disablePlugin = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/plugins/disable',
        headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrfToken },
        payload: { pluginId: '@moiradi/plugin-toggle-test' },
      });
      expect(disablePlugin.statusCode).toBe(200);

      const enablePlugin = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/plugins/enable',
        headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrfToken },
        payload: { pluginId: '@moiradi/plugin-toggle-test' },
      });
      expect(enablePlugin.statusCode).toBe(200);

      const updatePluginSettings = await app.inject({
        method: 'PATCH',
        url: '/api/v1/admin/plugins/settings',
        headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrfToken },
        payload: { pluginId: '@moiradi/plugin-toggle-test', settings: { greeting: 'hola' } },
      });
      expect(updatePluginSettings.statusCode).toBe(200);

      // --- Admin themes checkpoints/rollback/activate ---
      const adminThemes = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/themes',
        headers: { cookie: admin.cookie },
      });
      expect(adminThemes.statusCode).toBe(200);

      const createCp = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/themes/checkpoints',
        headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrfToken },
      });
      expect(createCp.statusCode).toBe(201);
      const { checkpoint } = createCp.json() as { checkpoint: { id: string } };

      const rollbackCp = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/themes/checkpoints/${checkpoint.id}/rollback`,
        headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrfToken },
      });
      expect(rollbackCp.statusCode).toBe(200);

      const activateTheme = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/themes/default-native/activate',
        headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrfToken },
      });
      expect(activateTheme.statusCode).toBe(200);

      // --- Admin audit logs & diagnostics ---
      const auditLogs = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/audit-logs',
        headers: { cookie: admin.cookie },
      });
      expect(auditLogs.statusCode).toBe(200);
      expect((auditLogs.json() as { total: number }).total).toBeGreaterThan(0);

      const diag = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/diagnostics',
        headers: { cookie: admin.cookie },
      });
      expect(diag.statusCode).toBe(200);
      expect(diag.json()).toMatchObject({ themesCount: 1 });

      // --- Ring-0 Themes & Appearance ---
      const publicThemes = await app.inject({ method: 'GET', url: '/api/v1/themes' });
      expect(publicThemes.statusCode).toBe(200);

      const getApp = await app.inject({
        method: 'GET',
        url: '/api/v1/appearance',
        headers: { cookie: alice.cookie },
      });
      expect(getApp.statusCode).toBe(200);

      const patchApp = await app.inject({
        method: 'PATCH',
        url: '/api/v1/appearance',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: { colorScheme: 'dark' },
      });
      expect(patchApp.statusCode).toBe(200);
      expect(patchApp.json()).toMatchObject({ colorScheme: 'dark' });

      // --- Ring-0 Users & Settings ---
      const userProfile = await app.inject({ method: 'GET', url: '/api/v1/users/alice' });
      expect(userProfile.statusCode).toBe(200);
      expect(userProfile.json()).toMatchObject({ profile: { username: 'alice' } });

      const followRes = await app.inject({
        method: 'POST',
        url: '/api/v1/users/1/follow',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      });
      expect(followRes.statusCode).toBe(200);

      const blockRes = await app.inject({
        method: 'POST',
        url: '/api/v1/users/1/block',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      });
      expect(blockRes.statusCode).toBe(200);

      const getProfile = await app.inject({
        method: 'GET',
        url: '/api/v1/settings/profile',
        headers: { cookie: alice.cookie },
      });
      expect(getProfile.statusCode).toBe(200);

      const patchProfile = await app.inject({
        method: 'PATCH',
        url: '/api/v1/settings/profile',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: { displayName: 'Alice Updated' },
      });
      expect(patchProfile.statusCode).toBe(200);
      expect(patchProfile.json()).toMatchObject({ profile: { displayName: 'Alice Updated' } });

      const getNotifPrefs = await app.inject({
        method: 'GET',
        url: '/api/v1/settings/notifications',
        headers: { cookie: alice.cookie },
      });
      expect(getNotifPrefs.statusCode).toBe(200);

      const patchNotifPrefs = await app.inject({
        method: 'PATCH',
        url: '/api/v1/settings/notifications',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: { onDm: false },
      });
      expect(patchNotifPrefs.statusCode).toBe(200);
      expect(patchNotifPrefs.json()).toMatchObject({ prefs: { onDm: false } });

      const listSessions = await app.inject({
        method: 'GET',
        url: '/api/v1/settings/sessions',
        headers: { cookie: alice.cookie },
      });
      expect(listSessions.statusCode).toBe(200);

      const revokeSess = await app.inject({
        method: 'DELETE',
        url: '/api/v1/settings/sessions/sess-1',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      });
      expect(revokeSess.statusCode).toBe(200);
      expect(revokeSess.json()).toEqual({ ok: true });
    } finally {
      await app.close();
    }
  });
});
