import type { DmStore } from '@moiradi/db';
import { type PluginRouteResponse, definePlugin, z } from '@moiradi/plugin-sdk';
import { DmError, DmService } from './service.js';

export const DM_SERVICE_TOKEN = 'dm.service';
export const DM_STORE_TOKEN = 'db.dmStore';

const positiveInt = z.coerce.number().int().positive();

const paginationQuerySchema = z.object({
  page: positiveInt.optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const conversationIdParamsSchema = z.object({
  conversationId: positiveInt,
});

const startDirectDmBodySchema = z.object({
  targetUserId: z.number().int().positive(),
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
    const service = new DmService({ store, events: ctx.events });
    ctx.services.provide(DM_SERVICE_TOKEN, service);

    ctx.routes.get('/dm/conversations', async (req) => {
      if (req.auth.userId === null) {
        return { status: 401, body: { error: 'UNAUTHORIZED', message: 'Authentication required' } };
      }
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
      return {
        status: 200,
        body: await service.listConversations(
          req.auth.userId,
          parsed.data.page,
          parsed.data.pageSize,
        ),
      };
    });

    ctx.routes.post('/dm/conversations/direct', async (req) => {
      if (req.auth.userId === null) {
        return { status: 401, body: { error: 'UNAUTHORIZED', message: 'Authentication required' } };
      }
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
      try {
        const conversation = await service.startDirectConversation(
          req.auth.userId,
          parsed.data.targetUserId,
        );
        return { status: 201, body: { conversation } };
      } catch (err) {
        return mapDmError(err);
      }
    });

    ctx.routes.get('/dm/conversations/:conversationId/messages', async (req) => {
      if (req.auth.userId === null) {
        return { status: 401, body: { error: 'UNAUTHORIZED', message: 'Authentication required' } };
      }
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
    });

    ctx.routes.post('/dm/conversations/:conversationId/messages', async (req) => {
      if (req.auth.userId === null) {
        return { status: 401, body: { error: 'UNAUTHORIZED', message: 'Authentication required' } };
      }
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
    });

    ctx.routes.post('/dm/conversations/:conversationId/read', async (req) => {
      if (req.auth.userId === null) {
        return { status: 401, body: { error: 'UNAUTHORIZED', message: 'Authentication required' } };
      }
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
    });

    ctx.logger.info('Core DM plugin booted');
  },
});

export * from './service.js';
