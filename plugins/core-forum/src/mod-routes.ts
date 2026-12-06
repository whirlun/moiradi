import type { ModerationStore, PublicUserProfile, UserProfileStore } from '@moiradi/db';
import {
  type PluginContext,
  type PluginRouteRequest,
  type PluginRouteResponse,
  z,
} from '@moiradi/plugin-sdk';
import { isModeratorRole, toAuthorSummary } from './forum-routes.js';
import type { ForumService } from './service.js';

const positiveInt = z.coerce.number().int().positive();

const paginationQuerySchema = z.object({
  page: positiveInt.optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const optionalForumQuerySchema = z.object({
  forumId: positiveInt.optional(),
});

const tagSlugParamsSchema = z.object({
  slug: z.string().min(1).max(64),
});

const createReportBodySchema = z.object({
  targetType: z.enum(['thread', 'post', 'user']),
  targetId: z.number().int().positive(),
  reason: z.string().trim().min(3).max(1000),
});

const listReportsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(['open', 'resolved', 'dismissed']).optional(),
});

const reportIdParamsSchema = z.object({
  reportId: positiveInt,
});

const resolveReportBodySchema = z.object({
  status: z.enum(['resolved', 'dismissed']),
  resolutionNote: z.string().max(255).default(''),
});

const modQueueQuerySchema = paginationQuerySchema.extend({
  tab: z.enum(['pending', 'recycle']).default('pending'),
});

const threadIdParamsSchema = z.object({ threadId: positiveInt });
const numericIdParamsSchema = z.object({ id: positiveInt });

const createAnnouncementBodySchema = z.object({
  title: z.string().trim().min(1).max(255),
  content: z.string().trim().min(1).max(5000),
  scopeForumIds: z.array(z.number().int().positive()).default([]),
  displayOrder: z.number().int().default(0),
});

const updateAnnouncementBodySchema = z.object({
  title: z.string().trim().min(1).max(255).optional(),
  content: z.string().trim().min(1).max(5000).optional(),
  scopeForumIds: z.array(z.number().int().positive()).optional(),
  displayOrder: z.number().int().optional(),
});

const createTagBodySchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9-]+$/i),
  name: z.string().trim().min(1).max(64),
  forumId: z.number().int().positive().nullable().default(null),
  color: z.string().max(32).default(''),
});

const updateTagBodySchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9-]+$/i)
    .optional(),
  name: z.string().trim().min(1).max(64).optional(),
  forumId: z.number().int().positive().nullable().optional(),
  color: z.string().max(32).optional(),
});

const createFilterBodySchema = z.object({
  pattern: z.string().trim().min(1).max(255),
  matchType: z.enum(['literal', 'regex']).default('literal'),
  action: z.enum(['replace', 'moderate', 'block']).default('replace'),
  replacement: z.string().max(255).default('***'),
  isEnabled: z.boolean().default(true),
});

const updateFilterBodySchema = z.object({
  pattern: z.string().trim().min(1).max(255).optional(),
  matchType: z.enum(['literal', 'regex']).optional(),
  action: z.enum(['replace', 'moderate', 'block']).optional(),
  replacement: z.string().max(255).optional(),
  isEnabled: z.boolean().optional(),
});

function validationError(message: string): PluginRouteResponse {
  return { status: 400, body: { error: 'VALIDATION_ERROR', message } };
}

function requireMod(req: PluginRouteRequest): { userId: number } | { error: PluginRouteResponse } {
  if (req.auth.userId === null) {
    return {
      error: {
        status: 401,
        body: { error: 'UNAUTHENTICATED', message: 'Authentication required.' },
      },
    };
  }
  if (!isModeratorRole(req)) {
    return {
      error: {
        status: 403,
        body: { error: 'FORBIDDEN', message: 'Moderator privileges required.' },
      },
    };
  }
  return { userId: req.auth.userId };
}

export function registerModerationRoutes(
  ctx: PluginContext,
  deps: {
    readonly modStore: ModerationStore;
    readonly forumService: ForumService | undefined;
    readonly userProfileStore: UserProfileStore | undefined;
  },
): void {
  const { modStore, forumService, userProfileStore } = deps;

  ctx.routes.get('/announcements', async (req) => {
    const parsed = optionalForumQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return validationError(parsed.error.issues[0]?.message ?? 'Invalid query');
    }
    const items = await modStore.listActiveAnnouncements(new Date(), parsed.data.forumId);
    return { status: 200, body: { items } };
  });

  ctx.routes.get('/tags', async (req) => {
    const parsed = optionalForumQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return validationError(parsed.error.issues[0]?.message ?? 'Invalid query');
    }
    const items = await modStore.listTags(parsed.data.forumId);
    return { status: 200, body: { items } };
  });

  ctx.routes.get('/tags/:slug/threads', async (req) => {
    const parsedParams = tagSlugParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid tag slug');
    }
    const parsedQuery = paginationQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return validationError(parsedQuery.error.issues[0]?.message ?? 'Invalid query');
    }
    const page = parsedQuery.data.page ?? 1;
    const pageSize = parsedQuery.data.pageSize ?? 20;
    const res = await modStore.listThreadsByTagSlug(parsedParams.data.slug, page, pageSize);
    if (!res.tag) {
      return { status: 404, body: { error: 'TAG_NOT_FOUND', message: 'Tag not found.' } };
    }
    if (!userProfileStore || res.threads.items.length === 0) {
      return { status: 200, body: res };
    }
    const authorIds = res.threads.items
      .map((t) => t.authorId)
      .filter((id): id is number => id !== null);
    const profiles = await userProfileStore.findPublicProfilesByIds(authorIds);
    return {
      status: 200,
      body: {
        tag: res.tag,
        threads: {
          ...res.threads,
          items: res.threads.items.map((t) => ({
            ...t,
            author: t.authorId !== null ? toAuthorSummary(profiles.get(t.authorId)) : null,
          })),
        },
      },
    };
  });

  ctx.routes.post('/reports', async (req) => {
    if (req.auth.userId === null) {
      return {
        status: 401,
        body: { error: 'UNAUTHENTICATED', message: 'Authentication required.' },
      };
    }
    const parsed = createReportBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return validationError(parsed.error.issues[0]?.message ?? 'Invalid report payload');
    }
    const report = await modStore.createReport({
      reporterId: req.auth.userId,
      targetType: parsed.data.targetType,
      targetId: parsed.data.targetId,
      reason: parsed.data.reason,
      now: new Date(),
    });
    return { status: 201, body: { report } };
  });

  ctx.routes.get('/mod/reports', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    const parsed = listReportsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return validationError(parsed.error.issues[0]?.message ?? 'Invalid query');
    }
    const res = await modStore.listReports({
      ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
      page: parsed.data.page ?? 1,
      pageSize: parsed.data.pageSize ?? 20,
    });
    const reporterIds = res.items.map((r) => r.reporterId);
    const profiles = userProfileStore
      ? await userProfileStore.findPublicProfilesByIds(reporterIds)
      : new Map<number, PublicUserProfile>();

    const enriched = await Promise.all(
      res.items.map(async (r) => {
        const reporter = profiles.get(r.reporterId);
        const reporterName = reporter?.displayName ?? reporter?.username ?? null;
        let threadId: number | null = null;
        let targetTitle: string | null = null;
        let targetExcerpt: string | null = null;

        if (forumService && r.targetType === 'post') {
          const post = await forumService.getPostById(r.targetId);
          if (post) {
            threadId = post.threadId;
            targetExcerpt = post.contentRaw.trim().slice(0, 180) || null;
            try {
              const { thread } = await forumService.getThread(post.threadId);
              targetTitle = thread.subject;
            } catch {
              targetTitle = post.subject || null;
            }
          }
        } else if (forumService && r.targetType === 'thread') {
          threadId = r.targetId;
          try {
            const { thread } = await forumService.getThread(r.targetId);
            targetTitle = thread.subject;
          } catch {
            targetTitle = null;
          }
        }

        return { ...r, reporterName, threadId, targetTitle, targetExcerpt };
      }),
    );
    return { status: 200, body: { ...res, items: enriched } };
  });

  ctx.routes.patch('/mod/reports/:reportId', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    const parsedParams = reportIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid report id');
    }
    const parsedBody = resolveReportBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return validationError(parsedBody.error.issues[0]?.message ?? 'Invalid report resolution');
    }
    const report = await modStore.resolveReport({
      reportId: parsedParams.data.reportId,
      status: parsedBody.data.status,
      resolvedBy: auth.userId,
      resolutionNote: parsedBody.data.resolutionNote,
      now: new Date(),
    });
    if (!report) {
      return { status: 404, body: { error: 'REPORT_NOT_FOUND', message: 'Report not found.' } };
    }
    return { status: 200, body: { report } };
  });

  ctx.routes.get('/mod/queue', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    const parsed = modQueueQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return validationError(parsed.error.issues[0]?.message ?? 'Invalid query');
    }
    const status = parsed.data.tab === 'recycle' ? 'deleted' : 'pending_review';
    const res = await modStore.listThreadsByStatus(
      status,
      parsed.data.page ?? 1,
      parsed.data.pageSize ?? 20,
    );
    if (!userProfileStore || res.items.length === 0) {
      return { status: 200, body: res };
    }
    const authorIds = res.items.map((t) => t.authorId).filter((id): id is number => id !== null);
    const profiles = await userProfileStore.findPublicProfilesByIds(authorIds);
    return {
      status: 200,
      body: {
        ...res,
        items: res.items.map((t) => ({
          ...t,
          author: t.authorId !== null ? toAuthorSummary(profiles.get(t.authorId)) : null,
        })),
      },
    };
  });

  ctx.routes.post('/mod/threads/:threadId/approve', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    const parsedParams = threadIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid thread id');
    }
    const thread = await modStore.approveThread(parsedParams.data.threadId, new Date());
    if (!thread) {
      return {
        status: 404,
        body: { error: 'THREAD_NOT_FOUND', message: 'Pending thread not found.' },
      };
    }
    return { status: 200, body: { thread } };
  });

  ctx.routes.post('/mod/threads/:threadId/restore', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    const parsedParams = threadIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid thread id');
    }
    const thread = await modStore.restoreDeletedThread(parsedParams.data.threadId, new Date());
    if (!thread) {
      return {
        status: 404,
        body: { error: 'THREAD_NOT_FOUND', message: 'Deleted thread not found.' },
      };
    }
    return { status: 200, body: { thread } };
  });

  ctx.routes.get('/mod/announcements', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    return { status: 200, body: { items: await modStore.listAllAnnouncements() } };
  });

  ctx.routes.post('/mod/announcements', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    const parsed = createAnnouncementBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return validationError(parsed.error.issues[0]?.message ?? 'Invalid announcement payload');
    }
    const now = new Date();
    const announcement = await modStore.createAnnouncement({
      authorId: auth.userId,
      title: parsed.data.title,
      content: parsed.data.content,
      scopeForumIds: parsed.data.scopeForumIds,
      displayOrder: parsed.data.displayOrder,
      startsAt: now,
      endsAt: null,
      now,
    });
    return { status: 201, body: { announcement } };
  });

  ctx.routes.patch('/mod/announcements/:id', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    if (!modStore.updateAnnouncement) {
      return {
        status: 501,
        body: { error: 'UNSUPPORTED', message: 'Announcement editing is unavailable.' },
      };
    }
    const parsedParams = numericIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid announcement id');
    }
    const parsedBody = updateAnnouncementBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return validationError(parsedBody.error.issues[0]?.message ?? 'Invalid announcement patch');
    }
    const b = parsedBody.data;
    const announcement = await modStore.updateAnnouncement(parsedParams.data.id, {
      ...(b.title !== undefined ? { title: b.title } : {}),
      ...(b.content !== undefined ? { content: b.content } : {}),
      ...(b.scopeForumIds !== undefined ? { scopeForumIds: b.scopeForumIds } : {}),
      ...(b.displayOrder !== undefined ? { displayOrder: b.displayOrder } : {}),
    });
    if (!announcement) {
      return {
        status: 404,
        body: { error: 'ANNOUNCEMENT_NOT_FOUND', message: 'Announcement not found.' },
      };
    }
    return { status: 200, body: { announcement } };
  });

  ctx.routes.delete('/mod/announcements/:id', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    const parsedParams = numericIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid announcement id');
    }
    const ok = await modStore.deleteAnnouncement(parsedParams.data.id);
    if (!ok) {
      return {
        status: 404,
        body: { error: 'ANNOUNCEMENT_NOT_FOUND', message: 'Announcement not found.' },
      };
    }
    return { status: 200, body: { ok: true } };
  });

  ctx.routes.post('/mod/tags', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    const parsed = createTagBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return validationError(parsed.error.issues[0]?.message ?? 'Invalid tag payload');
    }
    const tag = await modStore.createTag({
      slug: parsed.data.slug.toLowerCase(),
      name: parsed.data.name,
      forumId: parsed.data.forumId,
      color: parsed.data.color,
      now: new Date(),
    });
    return { status: 201, body: { tag } };
  });

  ctx.routes.patch('/mod/tags/:id', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    if (!modStore.updateTag) {
      return {
        status: 501,
        body: { error: 'UNSUPPORTED', message: 'Tag editing is unavailable.' },
      };
    }
    const parsedParams = numericIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid tag id');
    }
    const parsedBody = updateTagBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return validationError(parsedBody.error.issues[0]?.message ?? 'Invalid tag patch');
    }
    const b = parsedBody.data;
    const tag = await modStore.updateTag(parsedParams.data.id, {
      ...(b.slug !== undefined ? { slug: b.slug.toLowerCase() } : {}),
      ...(b.name !== undefined ? { name: b.name } : {}),
      ...(b.forumId !== undefined ? { forumId: b.forumId } : {}),
      ...(b.color !== undefined ? { color: b.color } : {}),
    });
    if (!tag) {
      return { status: 404, body: { error: 'TAG_NOT_FOUND', message: 'Tag not found.' } };
    }
    return { status: 200, body: { tag } };
  });

  ctx.routes.delete('/mod/tags/:id', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    const parsedParams = numericIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid tag id');
    }
    const ok = await modStore.deleteTag(parsedParams.data.id);
    if (!ok) {
      return { status: 404, body: { error: 'TAG_NOT_FOUND', message: 'Tag not found.' } };
    }
    return { status: 200, body: { ok: true } };
  });

  ctx.routes.get('/mod/filters', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    return { status: 200, body: { items: await modStore.listContentFilters() } };
  });

  ctx.routes.post('/mod/filters', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    const parsed = createFilterBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return validationError(parsed.error.issues[0]?.message ?? 'Invalid filter payload');
    }
    const filter = await modStore.createContentFilter({
      pattern: parsed.data.pattern,
      matchType: parsed.data.matchType,
      action: parsed.data.action,
      replacement: parsed.data.replacement,
      isEnabled: parsed.data.isEnabled,
      now: new Date(),
    });
    return { status: 201, body: { filter } };
  });

  ctx.routes.patch('/mod/filters/:id', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    const parsedParams = numericIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid filter id');
    }
    const parsedBody = updateFilterBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return validationError(parsedBody.error.issues[0]?.message ?? 'Invalid filter patch');
    }
    const body = parsedBody.data;
    const filter = await modStore.updateContentFilter(parsedParams.data.id, {
      ...(body.pattern !== undefined ? { pattern: body.pattern } : {}),
      ...(body.matchType !== undefined ? { matchType: body.matchType } : {}),
      ...(body.action !== undefined ? { action: body.action } : {}),
      ...(body.replacement !== undefined ? { replacement: body.replacement } : {}),
      ...(body.isEnabled !== undefined ? { isEnabled: body.isEnabled } : {}),
    });
    if (!filter) {
      return {
        status: 404,
        body: { error: 'FILTER_NOT_FOUND', message: 'Content filter not found.' },
      };
    }
    return { status: 200, body: { filter } };
  });

  ctx.routes.delete('/mod/filters/:id', async (req) => {
    const auth = requireMod(req);
    if ('error' in auth) return auth.error;
    const parsedParams = numericIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid filter id');
    }
    const ok = await modStore.deleteContentFilter(parsedParams.data.id);
    if (!ok) {
      return {
        status: 404,
        body: { error: 'FILTER_NOT_FOUND', message: 'Content filter not found.' },
      };
    }
    return { status: 200, body: { ok: true } };
  });
}
