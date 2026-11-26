import type {
  AttachmentRecord,
  AttachmentStore,
  CreditLedgerRecord,
  CreditStore,
  CurrencyRecord,
  DmConversationRecord,
  DmMessageRecord,
  DmParticipantRecord,
  DmStore,
  ForumRecord,
  ForumStore,
  NotificationRecord,
  NotificationStore,
  PostRecord,
  ThreadRecord,
} from '@moiradi/db';
import {
  type AuthSessionRecord,
  type AuthStore,
  type AuthUserSummary,
  hashPassword,
} from '@moiradi/kernel';
import { MemoryStorageDriver } from '@moiradi/plugin-attachments';
import { describe, expect, it } from 'vitest';
import { createServer } from './index.js';

function createTestStores(passwordHash: string) {
  const now = new Date('2026-11-24T12:00:00Z');
  const users: AuthUserSummary[] = [
    {
      id: 10,
      username: 'alice',
      displayName: 'Alice',
      email: 'alice@moiradi.dev',
      status: 'active',
      primaryRoleId: 2,
      roleSlugs: ['member'],
    },
    {
      id: 20,
      username: 'bob',
      displayName: 'Bob',
      email: 'bob@moiradi.dev',
      status: 'active',
      primaryRoleId: 1,
      roleSlugs: ['moderator'],
    },
  ];
  const sessions = new Map<string, AuthSessionRecord>();

  const authStore: AuthStore = {
    async findUserForLogin(identifier) {
      const user = users.find((u) => u.username === identifier || u.email === identifier);
      if (!user) return null;
      return {
        user,
        credential: { passwordHash, legacyUcHash: null, legacyUcSalt: null },
      };
    },
    async findUserById(userId) {
      return users.find((u) => u.id === userId) ?? null;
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

  const forums = new Map<number, ForumRecord>([
    [
      2,
      {
        id: 2,
        parentId: null,
        isCategory: false,
        name: 'General',
        slug: 'general',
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
  ]);
  const threads = new Map<number, ThreadRecord>();
  const posts = new Map<number, PostRecord>();
  let nextTid = 1;
  let nextPid = 1;

  const forumStore: ForumStore = {
    async listForums() {
      return [...forums.values()];
    },
    async findForumById(id) {
      return forums.get(id) ?? null;
    },
    async listThreads(opt) {
      const items = [...threads.values()].filter((t) => t.forumId === opt.forumId);
      return { items, total: items.length, page: 1, pageSize: 20 };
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
      return { items, total: items.length, page: 1, pageSize: 20 };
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
      const post: PostRecord = {
        id: nextPid++,
        threadId: input.threadId,
        forumId: input.forumId,
        authorId: input.authorId,
        isFirst: false,
        position: 2,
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
    async toggleReaction() {
      return { active: true };
    },
    async toggleBookmark() {
      return { bookmarked: true };
    },
  };

  const currencies: CurrencyRecord[] = [
    { id: 1, code: 'gold', name: 'Gold', unit: 'G', isEnabled: true, legacySlot: 2 },
  ];
  const balances = new Map<string, number>();
  const ledger: CreditLedgerRecord[] = [];
  let nextLedgerId = 1;

  const creditStore: CreditStore = {
    async listCurrencies() {
      return currencies;
    },
    async findCurrencyByCode(code) {
      return currencies.find((c) => c.code === code) ?? null;
    },
    async getUserBalances(uid) {
      const bal = balances.get(`${uid}:1`);
      return bal === undefined
        ? []
        : [
            {
              userId: uid,
              currencyId: 1,
              currencyCode: 'gold',
              currencyName: 'Gold',
              currencyUnit: 'G',
              balance: bal,
              updatedAt: now,
            },
          ];
    },
    async applyLedgerDelta(input) {
      const key = `${input.userId}:${input.currencyId}`;
      const next = (balances.get(key) ?? 0) + input.delta;
      balances.set(key, next);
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
      ledger.push(entry);
      return entry;
    },
    async transferBalance(input) {
      const debit = await this.applyLedgerDelta({
        userId: input.fromUserId,
        currencyId: input.currencyId,
        delta: -input.amount,
        operation: 'transfer_out',
        now: input.now,
      });
      const credit = await this.applyLedgerDelta({
        userId: input.toUserId,
        currencyId: input.currencyId,
        delta: input.amount,
        operation: 'transfer_in',
        now: input.now,
      });
      return { debit, credit };
    },
    async listLedger(opt) {
      const items = ledger.filter((e) => e.userId === opt.userId);
      return { items, total: items.length, page: 1, pageSize: 20 };
    },
  };

  const attachMap = new Map<number, AttachmentRecord>();
  let nextAid = 1;
  const attachmentStore: AttachmentStore = {
    async create(input) {
      const rec: AttachmentRecord = {
        id: nextAid++,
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
      attachMap.set(rec.id, rec);
      return rec;
    },
    async findById(id) {
      return attachMap.get(id) ?? null;
    },
    async listByEntity(et, eid) {
      return [...attachMap.values()].filter((a) => a.entityType === et && a.entityId === eid);
    },
    async attachToEntity() {
      return 0;
    },
    async incrementDownloads(id) {
      const a = attachMap.get(id);
      if (a) attachMap.set(id, { ...a, downloadsCount: a.downloadsCount + 1 });
    },
    async deleteById(id) {
      return attachMap.delete(id);
    },
  };

  const notifs: NotificationRecord[] = [];
  let nextNid = 1;
  const notificationStore: NotificationStore = {
    async create(input) {
      const rec: NotificationRecord = {
        id: nextNid++,
        userId: input.userId,
        type: input.type,
        category: input.category ?? 'system',
        actorUserId: input.actorUserId ?? null,
        title: input.title ?? '',
        body: input.body,
        payloadJson: input.payloadJson ?? {},
        readAt: null,
        createdAt: input.createdAt,
      };
      notifs.push(rec);
      return rec;
    },
    async listForUser(opt) {
      const items = notifs.filter((n) => n.userId === opt.userId && (!opt.unreadOnly || !n.readAt));
      return { items, total: items.length, page: 1, pageSize: 20 };
    },
    async countUnread(uid) {
      return notifs.filter((n) => n.userId === uid && !n.readAt).length;
    },
    async markRead() {
      return true;
    },
    async markAllRead(uid, readAt) {
      let c = 0;
      for (let i = 0; i < notifs.length; i += 1) {
        const cur = notifs[i];
        if (cur && cur.userId === uid && !cur.readAt) {
          notifs[i] = { ...cur, readAt };
          c += 1;
        }
      }
      return c;
    },
  };

  const convs = new Map<number, DmConversationRecord>();
  const parts: DmParticipantRecord[] = [];
  const msgs: DmMessageRecord[] = [];
  let nextCid = 1;
  let nextMid = 1;
  const dmStore: DmStore = {
    async findOrCreateDirectConversation(a, b, t) {
      const conv: DmConversationRecord = {
        id: nextCid++,
        type: 'direct',
        subject: '',
        creatorId: a,
        lastMessageAt: t,
        createdAt: t,
      };
      convs.set(conv.id, conv);
      parts.push(
        {
          id: 1,
          conversationId: conv.id,
          userId: a,
          lastReadMessageId: 0,
          unreadCount: 0,
          isMuted: false,
          joinedAt: t,
        },
        {
          id: 2,
          conversationId: conv.id,
          userId: b,
          lastReadMessageId: 0,
          unreadCount: 0,
          isMuted: false,
          joinedAt: t,
        },
      );
      return conv;
    },
    async createGroupConversation() {
      throw new Error('unused');
    },
    async listConversationsForUser(uid) {
      const items = parts
        .filter((p) => p.userId === uid)
        .map((p) => {
          const c = convs.get(p.conversationId);
          return c
            ? {
                ...c,
                unreadCount: p.unreadCount,
                lastReadMessageId: p.lastReadMessageId,
                isMuted: p.isMuted,
              }
            : null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      return { items, total: items.length, page: 1, pageSize: 20 };
    },
    async listParticipants(cid) {
      return parts.filter((p) => p.conversationId === cid);
    },
    async isParticipant(cid, uid) {
      return parts.some((p) => p.conversationId === cid && p.userId === uid);
    },
    async isBlockedBetween() {
      return false;
    },
    async sendMessage(cid, sid, body, t) {
      const m: DmMessageRecord = {
        id: nextMid++,
        conversationId: cid,
        senderId: sid,
        body,
        createdAt: t,
        deletedAt: null,
      };
      msgs.push(m);
      return m;
    },
    async listMessages(cid) {
      const items = msgs.filter((m) => m.conversationId === cid);
      return { items, total: items.length, page: 1, pageSize: 50 };
    },
    async markConversationRead() {},
    async setMuted() {},
    async softDeleteMessage() {
      return true;
    },
  };

  return { authStore, forumStore, creditStore, attachmentStore, notificationStore, dmStore };
}

describe('Phase 2 /api/v1/* REST API & 128-bit CSRF guard', () => {
  it('enforces CSRF on mutating calls and orchestrates forum, credits, notifications, attachments, and DM end-to-end', async () => {
    const pwHash = await hashPassword('pass12345');
    const stores = createTestStores(pwHash);

    const { app } = await createServer({
      ...stores,
      attachmentStorage: new MemoryStorageDriver(),
      sessionSecret: 'test-session-secret-0123456789abcdef',
      creditsSettings: {
        enabled: true,
        rewardRules: [{ event: 'forum.thread.created', currencyCode: 'gold', delta: 10 }],
      },
    });

    async function loginAs(identifier: string) {
      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { identifier, password: 'pass12345' },
      });
      expect(loginRes.statusCode).toBe(200);
      const cookie = String(loginRes.headers['set-cookie']).split(';')[0] ?? '';
      const meRes = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { cookie },
      });
      const csrfToken = (meRes.json() as { auth: { csrfToken: string } }).auth.csrfToken;
      return { cookie, csrfToken };
    }

    const alice = await loginAs('alice');
    const bob = await loginAs('bob');

    // 1. Mutating API call WITHOUT X-CSRF-Token is blocked with 403 CSRF_INVALID
    const blockedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/forums/2/threads',
      headers: { cookie: alice.cookie },
      payload: { subject: 'No CSRF', contentRaw: 'Should fail' },
    });
    expect(blockedRes.statusCode).toBe(403);
    expect((blockedRes.json() as { error: string }).error).toBe('CSRF_INVALID');

    // 2. Alice creates thread WITH X-CSRF-Token -> 201 + auto-receives +10 gold via kernel event
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/forums/2/threads',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { subject: 'Hello Moiradi', contentRaw: '**GFM** body\n\n[hide]Secret[/hide]' },
    });
    expect(createRes.statusCode).toBe(201);
    const threadId = (createRes.json() as { thread: { id: number } }).thread.id;

    const balRes = await app.inject({
      method: 'GET',
      url: '/api/v1/credits/balances',
      headers: { cookie: alice.cookie },
    });
    expect(balRes.statusCode).toBe(200);
    expect((balRes.json() as { balances: Array<{ balance: number }> }).balances[0]?.balance).toBe(
      10,
    );

    // 3. Bob replies -> Alice automatically receives unread forum.reply notification
    const replyRes = await app.inject({
      method: 'POST',
      url: `/api/v1/threads/${threadId}/replies`,
      headers: { cookie: bob.cookie, 'x-csrf-token': bob.csrfToken },
      payload: { contentRaw: 'Great thread!' },
    });
    expect(replyRes.statusCode).toBe(201);

    const notifRes = await app.inject({
      method: 'GET',
      url: '/api/v1/notifications',
      headers: { cookie: alice.cookie },
    });
    expect((notifRes.json() as { unreadCount: number }).unreadCount).toBe(1);

    // 4. Bob reads thread -> rendered GFM HTML + unlocked [hide]
    const threadRes = await app.inject({
      method: 'GET',
      url: `/api/v1/threads/${threadId}`,
      headers: { cookie: bob.cookie },
    });
    const firstPostHtml = (threadRes.json() as { posts: { items: Array<{ html: string }> } }).posts
      .items[0]?.html;
    expect(firstPostHtml).toContain('<strong>GFM</strong>');
    expect(firstPostHtml).toContain('mr-hidden-unlocked');

    // 5. Alice uploads PNG attachment & downloads via signed token with nosniff header
    const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString(
      'base64',
    );
    const uploadRes = await app.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { filename: 'avatar.png', contentBase64: pngBase64 },
    });
    expect(uploadRes.statusCode).toBe(201);
    const downloadUrl = (uploadRes.json() as { downloadUrl: string }).downloadUrl;

    const dlRes = await app.inject({
      method: 'GET',
      url: downloadUrl,
      headers: { cookie: alice.cookie },
    });
    expect(dlRes.statusCode).toBe(200);
    expect(dlRes.headers['x-content-type-options']).toBe('nosniff');
    expect(dlRes.headers['content-type']).toBe('image/png');

    // 6. Alice starts DM with Bob and sends a message
    const dmConvRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dm/conversations/direct',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { targetUserId: 20 },
    });
    expect(dmConvRes.statusCode).toBe(201);
    const convId = (dmConvRes.json() as { conversation: { id: number } }).conversation.id;

    const dmMsgRes = await app.inject({
      method: 'POST',
      url: `/api/v1/dm/conversations/${convId}/messages`,
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { body: 'Hi Bob via DM!' },
    });
    expect(dmMsgRes.statusCode).toBe(201);

    // 7. Content preview (Markdown & BBCode) + opt-in BBCode -> Markdown conversion
    const previewRes = await app.inject({
      method: 'POST',
      url: '/api/v1/content/preview',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: {
        contentRaw: '**Safe** <script>alert(1)</script>',
        contentFormat: 'markdown',
      },
    });
    expect(previewRes.statusCode).toBe(200);
    const previewHtml = (previewRes.json() as { html: string }).html;
    expect(previewHtml).toContain('<strong>Safe</strong>');
    expect(previewHtml).not.toContain('<script>');

    const convertRes = await app.inject({
      method: 'POST',
      url: '/api/v1/content/convert',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      payload: { contentRaw: '[b]Hello[/b] [url=https://example.com]site[/url]' },
    });
    expect(convertRes.statusCode).toBe(200);
    expect((convertRes.json() as { markdown: string }).markdown).toContain('**Hello**');

    await app.close();
  });
});
