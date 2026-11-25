import type { NotificationStore } from '@moiradi/db';
import { definePlugin } from '@moiradi/plugin-sdk';
import { NotificationService } from './service.js';

export const NOTIFICATION_SERVICE_TOKEN = 'notifications.service';
export const NOTIFICATION_STORE_TOKEN = 'db.notificationStore';

interface ForumPostCreatedPayload {
  readonly actorUserId?: number;
  readonly thread?: {
    readonly id: number;
    readonly authorId: number | null;
    readonly subject: string;
  };
  readonly post?: { readonly id: number; readonly contentRaw: string };
}

export const coreNotificationsPlugin = definePlugin({
  manifest: {
    id: '@moiradi/plugin-notifications',
    name: 'Moiradi Notifications',
    version: '0.1.0',
    ring: 1,
  },

  boot(ctx) {
    if (!ctx.services.has(NOTIFICATION_STORE_TOKEN)) {
      ctx.logger.warn('NotificationStore not provided; skipping NotificationService registration');
      return;
    }

    const store = ctx.services.get<NotificationStore>(NOTIFICATION_STORE_TOKEN);
    const service = new NotificationService({ store, events: ctx.events });
    ctx.services.provide(NOTIFICATION_SERVICE_TOKEN, service);

    // Auto-notify thread author when another user replies
    ctx.events.on<ForumPostCreatedPayload>('forum.post.created', async (payload) => {
      const thread = payload.thread;
      const post = payload.post;
      const actorId = payload.actorUserId;
      if (!thread || !post || !thread.authorId || !actorId || thread.authorId === actorId) {
        return;
      }
      await service.notify({
        userId: thread.authorId,
        type: 'forum.reply',
        category: 'forum',
        actorUserId: actorId,
        title: `New reply in "${thread.subject}"`,
        body: post.contentRaw.slice(0, 200),
        payloadJson: { threadId: thread.id, postId: post.id },
      });
    });

    ctx.logger.info('Core Notifications plugin booted');
  },
});

export * from './service.js';
