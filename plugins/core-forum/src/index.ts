import type { ForumStore } from '@moiradi/db';
import { definePlugin } from '@moiradi/plugin-sdk';
import { ForumService } from './service.js';

export const FORUM_SERVICE_TOKEN = 'forum.service';
export const FORUM_STORE_TOKEN = 'db.forumStore';

export const coreForumPlugin = definePlugin({
  manifest: {
    id: '@moiradi/plugin-forum',
    name: 'Moiradi Core Forum',
    version: '0.1.0',
    ring: 1,
  },

  register(ctx) {
    if (ctx.services.has(FORUM_STORE_TOKEN) && !ctx.services.has(FORUM_SERVICE_TOKEN)) {
      const store = ctx.services.get<ForumStore>(FORUM_STORE_TOKEN);
      ctx.services.provide(
        FORUM_SERVICE_TOKEN,
        new ForumService({
          store,
          events: ctx.events,
          hooks: ctx.hooks,
        }),
      );
    }
  },

  boot(ctx) {
    if (ctx.services.has(FORUM_STORE_TOKEN) && !ctx.services.has(FORUM_SERVICE_TOKEN)) {
      const store = ctx.services.get<ForumStore>(FORUM_STORE_TOKEN);
      ctx.services.provide(
        FORUM_SERVICE_TOKEN,
        new ForumService({
          store,
          events: ctx.events,
          hooks: ctx.hooks,
        }),
      );
    }
    ctx.logger.info('Core Forum plugin booted');
  },
});

export * from './service.js';
