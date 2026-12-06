import type {
  AnnouncementRecord,
  ContentFilterRecord,
  ModerationStore,
  PublicUserProfile,
  ReportRecord,
  TagRecord,
  ThreadRecord,
  UserProfileStore,
} from '@moiradi/db';
import {
  type AuthSessionRecord,
  type AuthStore,
  type AuthUserSummary,
  type StoredCredential,
  hashPassword,
} from '@moiradi/kernel';
import { describe, expect, it } from 'vitest';
import { createServer } from './index.js';

function createContractAuthStore(pwHash: string): AuthStore {
  const users = new Map<number, AuthUserSummary>([
    [
      1,
      {
        id: 1,
        username: 'alice',
        email: 'alice@example.com',
        displayName: 'Alice',
        status: 'active',
        roleSlugs: ['member'],
        primaryRoleId: 2,
      },
    ],
    [
      2,
      {
        id: 2,
        username: 'mod',
        email: 'mod@example.com',
        displayName: 'Moderator',
        status: 'active',
        roleSlugs: ['moderator'],
        primaryRoleId: 3,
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

function makeThread(id: number, overrides: Partial<ThreadRecord> = {}): ThreadRecord {
  const now = new Date('2026-12-06T00:00:00.000Z');
  return {
    id,
    forumId: 1,
    authorId: 1,
    subject: `Thread #${id}`,
    threadKind: 'discussion',
    status: 'published',
    pinScope: 'none',
    isFeatured: false,
    isLocked: false,
    viewsCount: 10,
    repliesCount: 2,
    lastPosterId: null,
    lastPostAt: now,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function createInMemoryUserProfileStore(): UserProfileStore {
  const aliceProfile: PublicUserProfile = {
    id: 1,
    username: 'alice',
    displayName: 'Alice',
    avatarUrl: null,
    bio: null,
    location: null,
    website: null,
    signatureRaw: null,
    roleSlugs: ['member'],
    threadsCount: 1,
    postsCount: 1,
    followersCount: 0,
    followingCount: 0,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
  };
  const sampleThreads = [makeThread(101)];
  return {
    async findPublicProfilesByIds(ids) {
      const map = new Map<number, PublicUserProfile>();
      if (ids.includes(1)) map.set(1, aliceProfile);
      return map;
    },
    async findPublicProfileByUsername(username) {
      return username === 'alice' ? aliceProfile : null;
    },
    async updateUserProfile() {
      return aliceProfile;
    },
    async getNotificationPrefs() {
      return { onReply: true, onMention: true, onDm: true, onFollow: true, onSystem: true };
    },
    async updateNotificationPrefs() {
      return { onReply: true, onMention: true, onDm: true, onFollow: true, onSystem: true };
    },
    async listActiveSessions() {
      return [];
    },
    async revokeUserSession() {
      return false;
    },
    async listThreadsByAuthor(_uid, page, pageSize) {
      return { items: sampleThreads, total: 1, page, pageSize };
    },
    async listBookmarkedThreads(_uid, page, pageSize) {
      return { items: sampleThreads, total: 1, page, pageSize };
    },
    async listGuideThreads(_tab, page, pageSize) {
      return { items: sampleThreads, total: 1, page, pageSize };
    },
    async getRelationState() {
      return { isFollowing: false, isBlocked: false };
    },
    async toggleRelation() {
      return { active: true };
    },
  };
}

function createInMemoryModerationStore(): ModerationStore {
  const reports: ReportRecord[] = [];
  const announcements: AnnouncementRecord[] = [];
  const tags: TagRecord[] = [];
  const filters: ContentFilterRecord[] = [];
  const pendingThread = makeThread(201, { status: 'pending_review' });
  const deletedThread = makeThread(202, { status: 'deleted' });
  let nextId = 1;

  return {
    async createReport(input) {
      const r: ReportRecord = {
        id: nextId++,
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
      reports.push(r);
      return r;
    },
    async listReports({ status, page, pageSize }) {
      const items = status ? reports.filter((r) => r.status === status) : reports;
      return { items, total: items.length, page, pageSize };
    },
    async resolveReport(input) {
      const idx = reports.findIndex((r) => r.id === input.reportId);
      const cur = reports[idx];
      if (!cur) return null;
      const updated: ReportRecord = {
        ...cur,
        status: input.status,
        resolvedBy: input.resolvedBy,
        resolutionNote: input.resolutionNote,
        resolvedAt: input.now,
      };
      reports[idx] = updated;
      return updated;
    },
    async listThreadsByStatus(status, page, pageSize) {
      const items = status === 'deleted' ? [deletedThread] : [pendingThread];
      return { items, total: items.length, page, pageSize };
    },
    async approveThread(threadId) {
      return threadId === pendingThread.id ? { ...pendingThread, status: 'published' } : null;
    },
    async restoreDeletedThread(threadId) {
      return threadId === deletedThread.id ? { ...deletedThread, status: 'published' } : null;
    },
    async listActiveAnnouncements() {
      return announcements;
    },
    async listAllAnnouncements() {
      return announcements;
    },
    async createAnnouncement(input) {
      const a: AnnouncementRecord = {
        id: nextId++,
        authorId: input.authorId,
        title: input.title,
        content: input.content,
        scopeForumIds: input.scopeForumIds,
        displayOrder: input.displayOrder,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        createdAt: input.now,
      };
      announcements.push(a);
      return a;
    },
    async updateAnnouncement(id, patch) {
      const idx = announcements.findIndex((a) => a.id === id);
      const cur = announcements[idx];
      if (!cur) return null;
      const updated: AnnouncementRecord = { ...cur, ...patch };
      announcements[idx] = updated;
      return updated;
    },
    async deleteAnnouncement(id) {
      const idx = announcements.findIndex((a) => a.id === id);
      if (idx === -1) return false;
      announcements.splice(idx, 1);
      return true;
    },
    async listTags() {
      return tags;
    },
    async createTag(input) {
      const t: TagRecord = {
        id: nextId++,
        slug: input.slug,
        name: input.name,
        forumId: input.forumId,
        color: input.color,
      };
      tags.push(t);
      return t;
    },
    async updateTag(id, patch) {
      const idx = tags.findIndex((t) => t.id === id);
      const cur = tags[idx];
      if (!cur) return null;
      const updated: TagRecord = { ...cur, ...patch };
      tags[idx] = updated;
      return updated;
    },
    async deleteTag(id) {
      const idx = tags.findIndex((t) => t.id === id);
      if (idx === -1) return false;
      tags.splice(idx, 1);
      return true;
    },
    async listThreadsByTagSlug(slug, page, pageSize) {
      const tag = tags.find((t) => t.slug === slug) ?? null;
      return {
        tag,
        threads: { items: tag ? [makeThread(101)] : [], total: tag ? 1 : 0, page, pageSize },
      };
    },
    async listContentFilters() {
      return filters;
    },
    async createContentFilter(input) {
      const f: ContentFilterRecord = {
        id: nextId++,
        pattern: input.pattern,
        matchType: input.matchType,
        action: input.action,
        replacement: input.replacement,
        isEnabled: input.isEnabled,
        createdAt: input.now,
      };
      filters.push(f);
      return f;
    },
    async updateContentFilter(id, patch) {
      const idx = filters.findIndex((f) => f.id === id);
      const cur = filters[idx];
      if (!cur) return null;
      const updated: ContentFilterRecord = { ...cur, ...patch };
      filters[idx] = updated;
      return updated;
    },
    async deleteContentFilter(id) {
      const idx = filters.findIndex((f) => f.id === id);
      if (idx === -1) return false;
      filters.splice(idx, 1);
      return true;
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

describe('Unit 6.5 HTTP Contract: guide, bookmarks, content, tags, announcements, reports & /api/v1/mod/*', () => {
  it('enforces auth, CSRF, author enrichment, tag lookup, reports, and moderator RBAC across all endpoints', async () => {
    const hash = await hashPassword('secret123');
    const { app } = await createServer({
      renderMode: 'all-native',
      authStore: createContractAuthStore(hash),
      userProfileStore: createInMemoryUserProfileStore(),
      moderationStore: createInMemoryModerationStore(),
    });

    try {
      const alice = await loginAs(app, 'alice');
      const mod = await loginAs(app, 'mod');

      // --- Guide & Bookmarks ---
      const guideRes = await app.inject({ method: 'GET', url: '/api/v1/guide?tab=latest' });
      expect(guideRes.statusCode).toBe(200);
      expect(guideRes.json()).toMatchObject({
        tab: 'latest',
        total: 1,
        items: [
          expect.objectContaining({
            id: 101,
            author: expect.objectContaining({ username: 'alice' }),
          }),
        ],
      });

      const guestBm = await app.inject({ method: 'GET', url: '/api/v1/bookmarks' });
      expect(guestBm.statusCode).toBe(401);

      const aliceBm = await app.inject({
        method: 'GET',
        url: '/api/v1/bookmarks',
        headers: { cookie: alice.cookie },
      });
      expect(aliceBm.statusCode).toBe(200);
      expect(aliceBm.json()).toMatchObject({ total: 1 });

      // --- Content preview & BBCode convert ---
      const guestPreview = await app.inject({
        method: 'POST',
        url: '/api/v1/content/preview',
        payload: { contentRaw: '**hello**', contentFormat: 'markdown' },
      });
      expect(guestPreview.statusCode).toBe(401);

      const previewRes = await app.inject({
        method: 'POST',
        url: '/api/v1/content/preview',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: { contentRaw: '**hello**', contentFormat: 'markdown' },
      });
      expect(previewRes.statusCode).toBe(200);
      expect((previewRes.json() as { html: string }).html).toContain('<strong>hello</strong>');

      const convertRes = await app.inject({
        method: 'POST',
        url: '/api/v1/content/convert',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: { contentRaw: '[b]hi[/b]' },
      });
      expect(convertRes.statusCode).toBe(200);
      expect((convertRes.json() as { markdown: string }).markdown).toContain('**hi**');

      // --- Member forbidden on /api/v1/mod/* ---
      const memberModQueue = await app.inject({
        method: 'GET',
        url: '/api/v1/mod/queue?tab=pending',
        headers: { cookie: alice.cookie },
      });
      expect(memberModQueue.statusCode).toBe(403);

      // --- Reports lifecycle ---
      const createReport = await app.inject({
        method: 'POST',
        url: '/api/v1/reports',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: { targetType: 'thread', targetId: 101, reason: 'Spam link' },
      });
      expect(createReport.statusCode).toBe(201);
      const { report } = createReport.json() as { report: { id: number } };

      const listReports = await app.inject({
        method: 'GET',
        url: '/api/v1/mod/reports?status=open',
        headers: { cookie: mod.cookie },
      });
      expect(listReports.statusCode).toBe(200);
      expect(listReports.json()).toMatchObject({ total: 1 });

      const resolveReport = await app.inject({
        method: 'PATCH',
        url: `/api/v1/mod/reports/${report.id}`,
        headers: { cookie: mod.cookie, 'x-csrf-token': mod.csrfToken },
        payload: { status: 'resolved', resolutionNote: 'Handled' },
      });
      expect(resolveReport.statusCode).toBe(200);
      expect(resolveReport.json()).toMatchObject({ report: { status: 'resolved' } });

      // --- Mod Queue, Approve & Restore ---
      const modQueue = await app.inject({
        method: 'GET',
        url: '/api/v1/mod/queue?tab=pending',
        headers: { cookie: mod.cookie },
      });
      expect(modQueue.statusCode).toBe(200);
      expect(modQueue.json()).toMatchObject({ total: 1 });

      const approve = await app.inject({
        method: 'POST',
        url: '/api/v1/mod/threads/201/approve',
        headers: { cookie: mod.cookie, 'x-csrf-token': mod.csrfToken },
      });
      expect(approve.statusCode).toBe(200);
      expect(approve.json()).toMatchObject({ thread: { id: 201, status: 'published' } });

      const restore = await app.inject({
        method: 'POST',
        url: '/api/v1/mod/threads/202/restore',
        headers: { cookie: mod.cookie, 'x-csrf-token': mod.csrfToken },
      });
      expect(restore.statusCode).toBe(200);
      expect(restore.json()).toMatchObject({ thread: { id: 202, status: 'published' } });

      // --- Announcements CRUD + Public Read ---
      const createAnn = await app.inject({
        method: 'POST',
        url: '/api/v1/mod/announcements',
        headers: { cookie: mod.cookie, 'x-csrf-token': mod.csrfToken },
        payload: { title: 'Maintenance', content: 'Tonight at midnight' },
      });
      expect(createAnn.statusCode).toBe(201);
      const { announcement } = createAnn.json() as { announcement: { id: number } };

      const publicAnn = await app.inject({ method: 'GET', url: '/api/v1/announcements' });
      expect(publicAnn.statusCode).toBe(200);
      expect((publicAnn.json() as { items: unknown[] }).items).toHaveLength(1);

      const patchAnn = await app.inject({
        method: 'PATCH',
        url: `/api/v1/mod/announcements/${announcement.id}`,
        headers: { cookie: mod.cookie, 'x-csrf-token': mod.csrfToken },
        payload: { title: 'Updated Maintenance' },
      });
      expect(patchAnn.statusCode).toBe(200);
      expect(patchAnn.json()).toMatchObject({ announcement: { title: 'Updated Maintenance' } });

      const delAnn = await app.inject({
        method: 'DELETE',
        url: `/api/v1/mod/announcements/${announcement.id}`,
        headers: { cookie: mod.cookie, 'x-csrf-token': mod.csrfToken },
      });
      expect(delAnn.statusCode).toBe(200);

      // --- Tags CRUD + Public Lookup ---
      const missingTag = await app.inject({ method: 'GET', url: '/api/v1/tags/nope/threads' });
      expect(missingTag.statusCode).toBe(404);

      const createTag = await app.inject({
        method: 'POST',
        url: '/api/v1/mod/tags',
        headers: { cookie: mod.cookie, 'x-csrf-token': mod.csrfToken },
        payload: { slug: 'News', name: 'News' },
      });
      expect(createTag.statusCode).toBe(201);
      const { tag } = createTag.json() as { tag: { id: number; slug: string } };
      expect(tag.slug).toBe('news');

      const tagThreads = await app.inject({ method: 'GET', url: '/api/v1/tags/news/threads' });
      expect(tagThreads.statusCode).toBe(200);
      expect(tagThreads.json()).toMatchObject({ tag: { slug: 'news' }, threads: { total: 1 } });

      const delTag = await app.inject({
        method: 'DELETE',
        url: `/api/v1/mod/tags/${tag.id}`,
        headers: { cookie: mod.cookie, 'x-csrf-token': mod.csrfToken },
      });
      expect(delTag.statusCode).toBe(200);

      // --- Content Filters CRUD ---
      const createFilter = await app.inject({
        method: 'POST',
        url: '/api/v1/mod/filters',
        headers: { cookie: mod.cookie, 'x-csrf-token': mod.csrfToken },
        payload: {
          pattern: 'badword',
          matchType: 'literal',
          action: 'replace',
          replacement: '***',
        },
      });
      expect(createFilter.statusCode).toBe(201);
      const { filter } = createFilter.json() as { filter: { id: number } };

      const listFilters = await app.inject({
        method: 'GET',
        url: '/api/v1/mod/filters',
        headers: { cookie: mod.cookie },
      });
      expect(listFilters.statusCode).toBe(200);
      expect((listFilters.json() as { items: unknown[] }).items).toHaveLength(1);

      const patchFilter = await app.inject({
        method: 'PATCH',
        url: `/api/v1/mod/filters/${filter.id}`,
        headers: { cookie: mod.cookie, 'x-csrf-token': mod.csrfToken },
        payload: { isEnabled: false },
      });
      expect(patchFilter.statusCode).toBe(200);
      expect(patchFilter.json()).toMatchObject({ filter: { isEnabled: false } });

      const delFilter = await app.inject({
        method: 'DELETE',
        url: `/api/v1/mod/filters/${filter.id}`,
        headers: { cookie: mod.cookie, 'x-csrf-token': mod.csrfToken },
      });
      expect(delFilter.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
