import type { DmStore, UserProfileStore } from '@moiradi/db';
import { type PluginRouteResponse, definePlugin, z } from '@moiradi/plugin-sdk';
import { DmError, DmService } from './service.js';

export const DM_SERVICE_TOKEN = 'dm.service';
export const DM_STORE_TOKEN = 'db.dmStore';
export const DM_USER_PROFILE_STORE_TOKEN = 'db.userProfileStore';

const positiveInt = z.coerce.number().int().positive();

const paginationQuerySchema = z.object({
  page: positiveInt.optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const conversationIdParamsSchema = z.object({
  conversationId: positiveInt,
});

const startDirectDmBodySchema = z
  .object({
    targetUserId: z.number().int().positive().optional(),
    targetUsername: z.string().trim().min(1).max(64).optional(),
  })
  .refine((v) => v.targetUserId !== undefined || v.targetUsername !== undefined, {
    message: 'Provide targetUserId or targetUsername',
  });

const sendDmBodySchema = z.object({
  body: z.string().min(1).max(10_000),
});

const markDmReadBodySchema = z.object({
  lastReadMessageId: z.number().int().nonnegative(),
});

function mapDmError(err: unknown): PluginRouteResponse {
  if (err instanceof DmError) {
    const status =
      err.code === 'NOT_FOUND'
        ? 404
        : err.code === 'FORBIDDEN' || err.code === 'USER_BLOCKED'
          ? 403
          : 400;
    return { status, body: { error: err.code, message: err.message } };
  }
  throw err;
}

export const coreDmPlugin = definePlugin({
  manifest: {
    id: '@moiradi/plugin-dm',
    name: 'Moiradi Direct Messages',
    version: '0.1.0',
    routeScope: 'core',
  },

  boot(ctx) {
    if (!ctx.services.has(DM_STORE_TOKEN)) {
      ctx.logger.warn('DmStore not provided; skipping DmService registration');
      return;
    }

    const store = ctx.services.get<DmStore>(DM_STORE_TOKEN);
    const userProfileStore = ctx.services.has(DM_USER_PROFILE_STORE_TOKEN)
      ? ctx.services.get<UserProfileStore>(DM_USER_PROFILE_STORE_TOKEN)
      : undefined;
    const service = new DmService({ store, events: ctx.events });
    ctx.services.provide(DM_SERVICE_TOKEN, service);

    ctx.routes.get('/dm/conversations', { auth: 'authenticated' }, async (req) => {
      const parsed = paginationQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid query',
          },
        };
      }
      const listed = await service.listConversations(
        req.auth.userId,
        parsed.data.page,
        parsed.data.pageSize,
      );
      if (!userProfileStore || listed.items.length === 0) {
        return { status: 200, body: listed };
      }

      // Enrich unnamed direct conversations with the peer member's username/displayName
      const peerByConvId = new Map<number, number>();
      const peerIds = new Set<number>();
      for (const conv of listed.items) {
        if (conv.type === 'direct' && !conv.subject.trim()) {
          const participants = await store.listParticipants(conv.id);
          const peer = participants.find((p) => p.userId !== req.auth.userId);
          if (peer) {
            peerByConvId.set(conv.id, peer.userId);
            peerIds.add(peer.userId);
          }
        }
      }
      if (peerIds.size === 0) {
        return { status: 200, body: listed };
      }
      const profiles = await userProfileStore.findPublicProfilesByIds([...peerIds]);
      const enrichedItems = listed.items.map((conv) => {
        const peerId = peerByConvId.get(conv.id);
        if (peerId === undefined) return conv;
        const peerProfile = profiles.get(peerId);
        if (!peerProfile) return conv;
        const label =
          peerProfile.displayName && peerProfile.displayName !== peerProfile.username
            ? `${peerProfile.displayName} (@${peerProfile.username})`
            : `@${peerProfile.username}`;
        return { ...conv, subject: label };
      });
      return {
        status: 200,
        body: { ...listed, items: enrichedItems },
      };
    });

    ctx.routes.post('/dm/conversations/direct', { auth: 'authenticated' }, async (req) => {
      const parsed = startDirectDmBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid request body',
          },
        };
      }
      let resolvedTargetId = parsed.data.targetUserId;
      if (resolvedTargetId === undefined && parsed.data.targetUsername) {
        const raw = parsed.data.targetUsername.replace(/^@/, '').trim();
        if (userProfileStore && raw) {
          const found = await userProfileStore.findPublicProfileByUsername(raw);
          if (found) {
            resolvedTargetId = found.id;
          }
        }
        if (resolvedTargetId === undefined && /^\d+$/.test(raw)) {
          const asNum = Number.parseInt(raw, 10);
          if (Number.isSafeInteger(asNum) && asNum > 0) {
            resolvedTargetId = asNum;
          }
        }
        if (resolvedTargetId === undefined) {
          return {
            status: 404,
            body: {
              error: 'USER_NOT_FOUND',
              message: `Member "${parsed.data.targetUsername}" not found.`,
            },
          };
        }
      }
      if (resolvedTargetId === undefined) {
        return {
          status: 400,
          body: { error: 'VALIDATION_ERROR', message: 'Invalid recipient.' },
        };
      }
      try {
        const conversation = await service.startDirectConversation(
          req.auth.userId,
          resolvedTargetId,
        );
        return { status: 201, body: { conversation } };
      } catch (err) {
        return mapDmError(err);
      }
    });

    ctx.routes.get(
      '/dm/conversations/:conversationId/messages',
      { auth: 'authenticated' },
      async (req) => {
        const parsedParams = conversationIdParamsSchema.safeParse(req.params);
        if (!parsedParams.success) {
          return {
            status: 400,
            body: {
              error: 'VALIDATION_ERROR',
              message: parsedParams.error.issues[0]?.message ?? 'Invalid conversation id',
            },
          };
        }
        const parsedQuery = paginationQuerySchema.safeParse(req.query);
        if (!parsedQuery.success) {
          return {
            status: 400,
            body: {
              error: 'VALIDATION_ERROR',
              message: parsedQuery.error.issues[0]?.message ?? 'Invalid query',
            },
          };
        }
        try {
          const result = await service.listMessages(
            parsedParams.data.conversationId,
            req.auth.userId,
            parsedQuery.data.page,
            parsedQuery.data.pageSize,
          );
          return { status: 200, body: result };
        } catch (err) {
          return mapDmError(err);
        }
      },
    );

    ctx.routes.post(
      '/dm/conversations/:conversationId/messages',
      { auth: 'authenticated' },
      async (req) => {
        const parsedParams = conversationIdParamsSchema.safeParse(req.params);
        if (!parsedParams.success) {
          return {
            status: 400,
            body: {
              error: 'VALIDATION_ERROR',
              message: parsedParams.error.issues[0]?.message ?? 'Invalid conversation id',
            },
          };
        }
        const parsedBody = sendDmBodySchema.safeParse(req.body);
        if (!parsedBody.success) {
          return {
            status: 400,
            body: {
              error: 'VALIDATION_ERROR',
              message: parsedBody.error.issues[0]?.message ?? 'Invalid request body',
            },
          };
        }
        try {
          const message = await service.sendMessage(
            parsedParams.data.conversationId,
            req.auth.userId,
            parsedBody.data.body,
          );
          return { status: 201, body: { message } };
        } catch (err) {
          return mapDmError(err);
        }
      },
    );

    ctx.routes.post(
      '/dm/conversations/:conversationId/read',
      { auth: 'authenticated' },
      async (req) => {
        const parsedParams = conversationIdParamsSchema.safeParse(req.params);
        if (!parsedParams.success) {
          return {
            status: 400,
            body: {
              error: 'VALIDATION_ERROR',
              message: parsedParams.error.issues[0]?.message ?? 'Invalid conversation id',
            },
          };
        }
        const parsedBody = markDmReadBodySchema.safeParse(req.body);
        if (!parsedBody.success) {
          return {
            status: 400,
            body: {
              error: 'VALIDATION_ERROR',
              message: parsedBody.error.issues[0]?.message ?? 'Invalid request body',
            },
          };
        }
        try {
          await service.markRead(
            parsedParams.data.conversationId,
            req.auth.userId,
            parsedBody.data.lastReadMessageId,
          );
          return { status: 200, body: { ok: true } };
        } catch (err) {
          return mapDmError(err);
        }
      },
    );

    ctx.logger.info('Core DM plugin booted');
  },
});

export * from './service.js';
