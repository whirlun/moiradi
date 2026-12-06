import type {
  DmConversationRecord,
  DmMessageRecord,
  DmParticipantRecord,
  DmStore,
  NotificationRecord,
  NotificationStore,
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
        username: 'bob',
        email: 'bob@example.com',
        displayName: 'Bob',
        status: 'active',
        roleSlugs: ['member'],
        primaryRoleId: 2,
      },
    ],
    [
      3,
      {
        id: 3,
        username: 'charlie',
        email: 'charlie@example.com',
        displayName: 'Charlie',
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

function createInMemoryNotificationStore(seed: NotificationRecord[] = []): NotificationStore {
  const rows: NotificationRecord[] = [...seed];
  let nextId = rows.reduce((max, r) => Math.max(max, r.id), 0) + 1;
  return {
    async create(input) {
      const rec: NotificationRecord = {
        id: nextId++,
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
      rows.push(rec);
      return rec;
    },
    async listForUser(options) {
      const page = options.page ?? 1;
      const pageSize = options.pageSize ?? 20;
      const filtered = rows
        .filter(
          (r) =>
            r.userId === options.userId &&
            (!options.unreadOnly || r.readAt === null) &&
            (!options.category || r.category === options.category),
        )
        .reverse();
      const start = (page - 1) * pageSize;
      return {
        items: filtered.slice(start, start + pageSize),
        total: filtered.length,
        page,
        pageSize,
      };
    },
    async countUnread(userId) {
      return rows.filter((r) => r.userId === userId && r.readAt === null).length;
    },
    async markRead(userId, notificationId, readAt) {
      const idx = rows.findIndex(
        (r) => r.id === notificationId && r.userId === userId && r.readAt === null,
      );
      if (idx === -1) return false;
      const existing = rows[idx];
      if (!existing) return false;
      rows[idx] = { ...existing, readAt };
      return true;
    },
    async markAllRead(userId, readAt) {
      let count = 0;
      for (let i = 0; i < rows.length; i += 1) {
        const cur = rows[i];
        if (cur && cur.userId === userId && cur.readAt === null) {
          rows[i] = { ...cur, readAt };
          count += 1;
        }
      }
      return count;
    },
  };
}

function createInMemoryDmStore(blockedPairs: readonly [number, number][] = []): DmStore {
  const convs = new Map<number, DmConversationRecord>();
  const participants: DmParticipantRecord[] = [];
  const messages: DmMessageRecord[] = [];
  let nextConvId = 1;
  let nextPartId = 1;
  let nextMsgId = 1;

  return {
    async findOrCreateDirectConversation(userA, userB, now) {
      for (const conv of convs.values()) {
        if (conv.type !== 'direct') continue;
        const members = participants
          .filter((p) => p.conversationId === conv.id)
          .map((p) => p.userId);
        if (members.includes(userA) && members.includes(userB)) {
          return conv;
        }
      }
      const conv: DmConversationRecord = {
        id: nextConvId++,
        type: 'direct',
        subject: '',
        creatorId: userA,
        lastMessageAt: now,
        createdAt: now,
      };
      convs.set(conv.id, conv);
      for (const uid of [userA, userB]) {
        participants.push({
          id: nextPartId++,
          conversationId: conv.id,
          userId: uid,
          lastReadMessageId: 0,
          unreadCount: 0,
          isMuted: false,
          joinedAt: now,
        });
      }
      return conv;
    },
    async createGroupConversation(creatorId, participantIds, subject, now) {
      const conv: DmConversationRecord = {
        id: nextConvId++,
        type: 'group',
        subject,
        creatorId,
        lastMessageAt: now,
        createdAt: now,
      };
      convs.set(conv.id, conv);
      for (const uid of Array.from(new Set([creatorId, ...participantIds]))) {
        participants.push({
          id: nextPartId++,
          conversationId: conv.id,
          userId: uid,
          lastReadMessageId: 0,
          unreadCount: 0,
          isMuted: false,
          joinedAt: now,
        });
      }
      return conv;
    },
    async listConversationsForUser(userId, page = 1, pageSize = 20) {
      const mine = participants
        .filter((p) => p.userId === userId)
        .map((p) => {
          const conv = convs.get(p.conversationId);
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
      return { items: mine.slice(start, start + pageSize), total: mine.length, page, pageSize };
    },
    async listParticipants(conversationId) {
      return participants.filter((p) => p.conversationId === conversationId);
    },
    async isParticipant(conversationId, userId) {
      return participants.some((p) => p.conversationId === conversationId && p.userId === userId);
    },
    async isBlockedBetween(userA, userB) {
      return blockedPairs.some(
        ([a, b]) => (a === userA && b === userB) || (a === userB && b === userA),
      );
    },
    async sendMessage(conversationId, senderId, body, now) {
      const msg: DmMessageRecord = {
        id: nextMsgId++,
        conversationId,
        senderId,
        body,
        createdAt: now,
        deletedAt: null,
      };
      messages.push(msg);
      const conv = convs.get(conversationId);
      if (conv) convs.set(conversationId, { ...conv, lastMessageAt: now });
      for (let i = 0; i < participants.length; i += 1) {
        const p = participants[i];
        if (!p || p.conversationId !== conversationId) continue;
        if (p.userId === senderId) {
          participants[i] = { ...p, lastReadMessageId: msg.id, unreadCount: 0 };
        } else {
          participants[i] = { ...p, unreadCount: p.unreadCount + 1 };
        }
      }
      return msg;
    },
    async listMessages(conversationId, page = 1, pageSize = 50) {
      const list = messages.filter((m) => m.conversationId === conversationId && !m.deletedAt);
      const start = (page - 1) * pageSize;
      return { items: list.slice(start, start + pageSize), total: list.length, page, pageSize };
    },
    async markConversationRead(conversationId, userId, lastReadMessageId) {
      const idx = participants.findIndex(
        (p) => p.conversationId === conversationId && p.userId === userId,
      );
      const cur = participants[idx];
      if (cur) {
        participants[idx] = { ...cur, lastReadMessageId, unreadCount: 0 };
      }
    },
    async setMuted(conversationId, userId, isMuted) {
      const idx = participants.findIndex(
        (p) => p.conversationId === conversationId && p.userId === userId,
      );
      const cur = participants[idx];
      if (cur) {
        participants[idx] = { ...cur, isMuted };
      }
    },
    async softDeleteMessage(messageId, senderId, now) {
      const idx = messages.findIndex(
        (m) => m.id === messageId && m.senderId === senderId && !m.deletedAt,
      );
      const cur = messages[idx];
      if (!cur) return false;
      messages[idx] = { ...cur, deletedAt: now };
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

describe('Unit 6.3 HTTP Contract: /api/v1/notifications & /api/v1/dm/*', () => {
  it('enforces notifications auth, filters, CSRF, single mark-read, and read-all literal precedence', async () => {
    const hash = await hashPassword('secret123');
    const now = new Date('2026-12-05T12:00:00.000Z');
    const notificationStore = createInMemoryNotificationStore([
      {
        id: 1,
        userId: 1,
        type: 'forum.reply',
        category: 'forum',
        actorUserId: 2,
        title: 'New reply',
        body: 'Bob replied',
        payloadJson: { threadId: 10 },
        readAt: null,
        createdAt: now,
      },
      {
        id: 2,
        userId: 1,
        type: 'system.notice',
        category: 'system',
        actorUserId: null,
        title: 'Welcome',
        body: 'Hello Alice',
        payloadJson: {},
        readAt: null,
        createdAt: now,
      },
      {
        id: 3,
        userId: 1,
        type: 'forum.mention',
        category: 'forum',
        actorUserId: 2,
        title: 'Mentioned',
        body: '@alice check this',
        payloadJson: { threadId: 11 },
        readAt: null,
        createdAt: now,
      },
    ]);

    const { app } = await createServer({
      renderMode: 'all-native',
      authStore: createContractAuthStore(hash),
      notificationStore,
    });

    try {
      // Guest -> 401
      const guestList = await app.inject({ method: 'GET', url: '/api/v1/notifications' });
      expect(guestList.statusCode).toBe(401);

      const alice = await loginAs(app, 'alice');

      // List all with unreadCount
      const listAll = await app.inject({
        method: 'GET',
        url: '/api/v1/notifications?page=1&pageSize=10',
        headers: { cookie: alice.cookie },
      });
      expect(listAll.statusCode).toBe(200);
      expect(listAll.json()).toMatchObject({
        total: 3,
        unreadCount: 3,
        page: 1,
        pageSize: 10,
      });

      // Category filter
      const forumOnly = await app.inject({
        method: 'GET',
        url: '/api/v1/notifications?category=forum',
        headers: { cookie: alice.cookie },
      });
      expect(forumOnly.statusCode).toBe(200);
      expect(forumOnly.json()).toMatchObject({ total: 2, unreadCount: 3 });

      // Mark single read without CSRF -> 403
      const noCsrf = await app.inject({
        method: 'POST',
        url: '/api/v1/notifications/1/read',
        headers: { cookie: alice.cookie },
      });
      expect(noCsrf.statusCode).toBe(403);

      // Invalid notification id -> 400
      const badId = await app.inject({
        method: 'POST',
        url: '/api/v1/notifications/not-a-number/read',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      });
      expect(badId.statusCode).toBe(400);

      // Mark single read -> 200 { ok: true, marked: true }, second time marked: false
      const mark1 = await app.inject({
        method: 'POST',
        url: '/api/v1/notifications/1/read',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      });
      expect(mark1.statusCode).toBe(200);
      expect(mark1.json()).toEqual({ ok: true, marked: true });

      const mark1Again = await app.inject({
        method: 'POST',
        url: '/api/v1/notifications/1/read',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      });
      expect(mark1Again.statusCode).toBe(200);
      expect(mark1Again.json()).toEqual({ ok: true, marked: false });

      // UnreadOnly filter reflects 2 remaining unread
      const unreadList = await app.inject({
        method: 'GET',
        url: '/api/v1/notifications?unreadOnly=true',
        headers: { cookie: alice.cookie },
      });
      expect(unreadList.statusCode).toBe(200);
      expect(unreadList.json()).toMatchObject({ total: 2, unreadCount: 2 });

      // Literal /read-all route (must not collide with /:id/read)
      const readAll = await app.inject({
        method: 'POST',
        url: '/api/v1/notifications/read-all',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      });
      expect(readAll.statusCode).toBe(200);
      expect(readAll.json()).toEqual({ ok: true, count: 2 });

      const afterReadAll = await app.inject({
        method: 'GET',
        url: '/api/v1/notifications?unreadOnly=true',
        headers: { cookie: alice.cookie },
      });
      expect(afterReadAll.statusCode).toBe(200);
      expect(afterReadAll.json()).toMatchObject({ total: 0, unreadCount: 0 });
    } finally {
      await app.close();
    }
  });

  it('enforces DM auth, CSRF, direct creation, blocked rejection, messaging, non-participant 403, and mark-read', async () => {
    const hash = await hashPassword('secret123');
    // Alice (1) and Charlie (3) are blocked
    const dmStore = createInMemoryDmStore([[1, 3]]);

    const { app } = await createServer({
      renderMode: 'all-native',
      authStore: createContractAuthStore(hash),
      dmStore,
    });

    try {
      // Guest -> 401
      const guestConvs = await app.inject({ method: 'GET', url: '/api/v1/dm/conversations' });
      expect(guestConvs.statusCode).toBe(401);

      const alice = await loginAs(app, 'alice');
      const bob = await loginAs(app, 'bob');
      const charlie = await loginAs(app, 'charlie');

      // Direct DM without CSRF -> 403
      const noCsrf = await app.inject({
        method: 'POST',
        url: '/api/v1/dm/conversations/direct',
        headers: { cookie: alice.cookie },
        payload: { targetUserId: 2 },
      });
      expect(noCsrf.statusCode).toBe(403);

      // Direct DM with self -> 400 VALIDATION_ERROR
      const selfDm = await app.inject({
        method: 'POST',
        url: '/api/v1/dm/conversations/direct',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: { targetUserId: 1 },
      });
      expect(selfDm.statusCode).toBe(400);
      expect((selfDm.json() as { error: string }).error).toBe('VALIDATION_ERROR');

      // Direct DM with blocked user (charlie=3) -> 403 USER_BLOCKED
      const blockedDm = await app.inject({
        method: 'POST',
        url: '/api/v1/dm/conversations/direct',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: { targetUserId: 3 },
      });
      expect(blockedDm.statusCode).toBe(403);
      expect((blockedDm.json() as { error: string }).error).toBe('USER_BLOCKED');

      // Direct DM with bob (2) -> 201 { conversation }
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/dm/conversations/direct',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: { targetUserId: 2 },
      });
      expect(created.statusCode).toBe(201);
      const { conversation } = created.json() as { conversation: { id: number; type: string } };
      expect(conversation.id).toBe(1);
      expect(conversation.type).toBe('direct');

      // List conversations for alice
      const convList = await app.inject({
        method: 'GET',
        url: '/api/v1/dm/conversations?page=1&pageSize=10',
        headers: { cookie: alice.cookie },
      });
      expect(convList.statusCode).toBe(200);
      expect(convList.json()).toMatchObject({ total: 1, page: 1, pageSize: 10 });

      // Send empty message -> 400
      const emptyMsg = await app.inject({
        method: 'POST',
        url: `/api/v1/dm/conversations/${conversation.id}/messages`,
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: { body: '' },
      });
      expect(emptyMsg.statusCode).toBe(400);

      // Send valid message -> 201 { message }
      const sent = await app.inject({
        method: 'POST',
        url: `/api/v1/dm/conversations/${conversation.id}/messages`,
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: { body: 'Hi Bob!' },
      });
      expect(sent.statusCode).toBe(201);
      const { message } = sent.json() as { message: { id: number; body: string } };
      expect(message.body).toBe('Hi Bob!');

      // Non-participant (charlie) cannot list, send, or mark read -> 403 FORBIDDEN
      const charlieList = await app.inject({
        method: 'GET',
        url: `/api/v1/dm/conversations/${conversation.id}/messages`,
        headers: { cookie: charlie.cookie },
      });
      expect(charlieList.statusCode).toBe(403);
      expect((charlieList.json() as { error: string }).error).toBe('FORBIDDEN');

      const charlieSend = await app.inject({
        method: 'POST',
        url: `/api/v1/dm/conversations/${conversation.id}/messages`,
        headers: { cookie: charlie.cookie, 'x-csrf-token': charlie.csrfToken },
        payload: { body: 'Intruder!' },
      });
      expect(charlieSend.statusCode).toBe(403);
      expect((charlieSend.json() as { error: string }).error).toBe('FORBIDDEN');

      const charlieRead = await app.inject({
        method: 'POST',
        url: `/api/v1/dm/conversations/${conversation.id}/read`,
        headers: { cookie: charlie.cookie, 'x-csrf-token': charlie.csrfToken },
        payload: { lastReadMessageId: message.id },
      });
      expect(charlieRead.statusCode).toBe(403);
      expect((charlieRead.json() as { error: string }).error).toBe('FORBIDDEN');

      // Participant (bob) lists messages and marks read
      const bobList = await app.inject({
        method: 'GET',
        url: `/api/v1/dm/conversations/${conversation.id}/messages?page=1&pageSize=20`,
        headers: { cookie: bob.cookie },
      });
      expect(bobList.statusCode).toBe(200);
      expect(bobList.json()).toMatchObject({
        total: 1,
        items: [expect.objectContaining({ id: message.id, body: 'Hi Bob!' })],
      });

      const bobRead = await app.inject({
        method: 'POST',
        url: `/api/v1/dm/conversations/${conversation.id}/read`,
        headers: { cookie: bob.cookie, 'x-csrf-token': bob.csrfToken },
        payload: { lastReadMessageId: message.id },
      });
      expect(bobRead.statusCode).toBe(200);
      expect(bobRead.json()).toEqual({ ok: true });
    } finally {
      await app.close();
    }
  });
});
