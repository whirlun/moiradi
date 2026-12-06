import type { ForumStore, ModerationStore, UserProfileStore } from '@moiradi/db';
import { definePlugin } from '@moiradi/plugin-sdk';
import { type PostAttachmentServiceView, registerForumRoutes } from './forum-routes.js';
import { registerModerationRoutes } from './mod-routes.js';
import { ForumService } from './service.js';

export const FORUM_SERVICE_TOKEN = 'forum.service';
export const FORUM_STORE_TOKEN = 'db.forumStore';
export const USER_PROFILE_STORE_TOKEN = 'db.userProfileStore';
export const MODERATION_STORE_TOKEN = 'db.moderationStore';

export const coreForumPlugin = definePlugin({
  manifest: {
    id: '@moiradi/plugin-forum',
    name: 'Moiradi Core Forum',
    version: '0.1.0',
    routeScope: 'core',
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

    const forumService = ctx.services.has(FORUM_SERVICE_TOKEN)
      ? ctx.services.get<ForumService>(FORUM_SERVICE_TOKEN)
      : undefined;
    const userProfileStore = ctx.services.has(USER_PROFILE_STORE_TOKEN)
      ? ctx.services.get<UserProfileStore>(USER_PROFILE_STORE_TOKEN)
      : undefined;
    const modStore = ctx.services.has(MODERATION_STORE_TOKEN)
      ? ctx.services.get<ModerationStore>(MODERATION_STORE_TOKEN)
      : undefined;

    registerForumRoutes(ctx, {
      forumService,
      userProfileStore,
      getAttachmentService: () =>
        ctx.services.has('attachments.service')
          ? ctx.services.get<PostAttachmentServiceView>('attachments.service')
          : undefined,
    });

    if (modStore) {
      registerModerationRoutes(ctx, {
        modStore,
        forumService,
        userProfileStore,
      });
    }

    ctx.logger.info('Core Forum plugin booted');
  },
});

export * from './service.js';
