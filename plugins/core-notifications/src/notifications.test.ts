import type { NotificationRecord, NotificationStore } from '@moiradi/db';
import { MoiradiKernel } from '@moiradi/kernel';
import { definePlugin } from '@moiradi/plugin-sdk';
import { describe, expect, it } from 'vitest';
import {
  NOTIFICATION_SERVICE_TOKEN,
  NOTIFICATION_STORE_TOKEN,
  type NotificationService,
  USER_LOOKUP_TOKEN,
  coreNotificationsPlugin,
  extractMentionedUsernames,
} from './index.js';

function createMemoryNotificationStore(): NotificationStore {
  const rows: NotificationRecord[] = [];
  let nextId = 1;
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

describe('@moiradi/plugin-notifications', () => {
  it('auto-notifies thread authors on replies (skipping self-replies) and tracks read state', async () => {
    const store = createMemoryNotificationStore();
    let emitEvent: ((event: string, payload: unknown) => Promise<void>) | undefined;

    const harness = definePlugin({
      manifest: { id: 'notif-harness', name: 'Harness', version: '0.1.0', ring: 2 },
      register(ctx) {
        ctx.services.provide(NOTIFICATION_STORE_TOKEN, store);
        ctx.services.provide(USER_LOOKUP_TOKEN, {
          async findUserIdByUsername(username: string) {
            const directory: Record<string, number> = { alice: 10, bob: 20, charlie: 30 };
            return Object.hasOwn(directory, username) ? (directory[username] ?? null) : null;
          },
        });
        emitEvent = (event, payload) => ctx.events.emit(event, payload);
      },
    });

    const kernel = new MoiradiKernel();
    kernel.registerPlugin(harness);
    kernel.registerPlugin(coreNotificationsPlugin);
    await kernel.start();

    const notifs = kernel.getService<NotificationService>(NOTIFICATION_SERVICE_TOKEN);

    // Self-reply does not notify
    await emitEvent?.('forum.post.created', {
      actorUserId: 10,
      thread: { id: 1, authorId: 10, subject: 'Hello' },
      post: { id: 2, contentRaw: 'My own reply' },
    });
    expect(await notifs.countUnread(10)).toBe(0);

    // Reply by user 20 notifies thread author 10 AND mentioned @charlie (30) without duplicating @alice (10)
    await emitEvent?.('forum.post.created', {
      actorUserId: 20,
      thread: { id: 1, authorId: 10, subject: 'Hello' },
      post: { id: 3, contentRaw: 'Nice post @alice, cc @charlie!' },
    });
    expect(await notifs.countUnread(10)).toBe(1);
    expect(await notifs.countUnread(30)).toBe(1);
    const charlieList = await notifs.listForUser({ userId: 30, unreadOnly: true });
    expect(charlieList.items[0]?.type).toBe('forum.mention');

    const list = await notifs.listForUser({ userId: 10, unreadOnly: true });
    expect(list.items[0]?.type).toBe('forum.reply');
    expect(await notifs.markRead(10, list.items[0]?.id ?? 0)).toBe(true);
    expect(await notifs.countUnread(10)).toBe(0);

    expect(extractMentionedUsernames('Hi @alice and @bob_1, cc @alice')).toEqual([
      'alice',
      'bob_1',
    ]);
  });
});
