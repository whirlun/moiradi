import {
  type AnalyticsStore,
  type DailyPageviewDelta,
  type ModerationStore,
  type PublicUserProfile,
  type ThemeStore,
  type UserProfileStore,
  toUtcDayKey,
} from '@moiradi/db';
import type { MoiradiKernel, ThemeRegistry } from '@moiradi/kernel';
import { ADMIN_SERVICE_TOKEN, AdminError, type AdminService } from '@moiradi/plugin-admin';
import {
  ATTACHMENT_SERVICE_TOKEN,
  AttachmentError,
  type AttachmentService,
} from '@moiradi/plugin-attachments';
import { CREDIT_SERVICE_TOKEN, CreditError, type CreditService } from '@moiradi/plugin-credits';
import { DM_SERVICE_TOKEN, DmError, type DmService } from '@moiradi/plugin-dm';
import { FORUM_SERVICE_TOKEN, ForumError, type ForumService } from '@moiradi/plugin-forum';
import {
  NOTIFICATION_SERVICE_TOKEN,
  type NotificationService,
} from '@moiradi/plugin-notifications';
import { SEARCH_SERVICE_TOKEN, SearchError, type SearchService } from '@moiradi/plugin-search';
import { UserStatusSchema, bbcodeToMarkdown, renderContent } from '@moiradi/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

const positiveInt = z.coerce.number().int().positive();

const paginationQuerySchema = z.object({
  page: positiveInt.optional(),
  pageSize: positiveInt.max(100).optional(),
});

const forumIdParamsSchema = z.object({ forumId: positiveInt });
const threadIdParamsSchema = z.object({ threadId: positiveInt });
const postIdParamsSchema = z.object({ postId: positiveInt });
const attachmentIdParamsSchema = z.object({ attachmentId: positiveInt });
const notificationIdParamsSchema = z.object({ id: positiveInt });
const conversationIdParamsSchema = z.object({ conversationId: positiveInt });

const createThreadBodySchema = z.object({
  subject: z.string().min(1).max(255),
  contentRaw: z.string().min(1),
  contentFormat: z.enum(['markdown', 'bbcode']).default('markdown'),
  threadKind: z.string().max(64).optional(),
  isAnonymous: z.boolean().optional(),
  showSignature: z.boolean().optional(),
  tagIds: z.array(z.number().int().positive()).optional(),
});

const createReplyBodySchema = z.object({
  subject: z.string().max(255).optional(),
  contentRaw: z.string().min(1),
  contentFormat: z.enum(['markdown', 'bbcode']).default('markdown'),
  isAnonymous: z.boolean().optional(),
  showSignature: z.boolean().optional(),
});

const editPostBodySchema = z.object({
  subject: z.string().max(255).optional(),
  contentRaw: z.string().min(1),
  contentFormat: z.enum(['markdown', 'bbcode']).optional(),
});

const moderateThreadBodySchema = z.object({
  pinScope: z.enum(['none', 'forum', 'category', 'global']).optional(),
  isFeatured: z.boolean().optional(),
  isLocked: z.boolean().optional(),
  status: z.enum(['published', 'pending_review', 'draft', 'hidden', 'deleted']).optional(),
  targetForumId: z.number().int().positive().optional(),
});

const reactionBodySchema = z.object({
  reaction: z.string().min(1).max(32),
});

const bookmarkBodySchema = z
  .object({
    note: z.string().max(255).optional(),
  })
  .optional();

const transferBodySchema = z.object({
  toUserId: z.number().int().positive(),
  currencyCode: z.string().min(1).max(32),
  amount: z.number().int().positive(),
  reason: z.string().max(255).optional(),
});

const uploadAttachmentBodySchema = z.object({
  filename: z.string().min(1).max(255),
  contentBase64: z.string().min(1),
  entityType: z.string().max(32).optional(),
  entityId: z.number().int().nonnegative().optional(),
});

const downloadQuerySchema = z.object({
  token: z.string().min(1),
});

const notificationsQuerySchema = paginationQuerySchema.extend({
  unreadOnly: z.enum(['true', 'false']).optional(),
  category: z.string().min(1).max(32).optional(),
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

const updateAppearanceBodySchema = z.object({
  desktopThemeId: z.string().min(1).max(128).nullable().optional(),
  mobileThemeId: z.string().min(1).max(128).nullable().optional(),
  colorScheme: z.string().min(1).max(64).nullable().optional(),
  renderMode: z.enum(['site-default', 'all-native', 'all-classic', 'hybrid']).optional(),
});

const contentPreviewBodySchema = z.object({
  contentRaw: z.string().max(100_000),
  contentFormat: z.enum(['markdown', 'bbcode']).default('markdown'),
});

const contentConvertBodySchema = z.object({
  contentRaw: z.string().max(100_000),
});

const searchQuerySchema = paginationQuerySchema.extend({
  q: z.string().min(1).max(200),
  forumId: positiveInt.optional(),
  authorId: positiveInt.optional(),
});

const adminSettingKeyParamsSchema = z.object({
  key: z.string().min(1).max(128),
});

const adminSettingBodySchema = z.object({
  value: z.unknown(),
});

const adminUsersQuerySchema = paginationQuerySchema.extend({
  status: UserStatusSchema.optional(),
  q: z.string().max(128).optional(),
});

const adminUserIdParamsSchema = z.object({
  userId: positiveInt,
});

const adminUserStatusBodySchema = z.object({
  status: UserStatusSchema,
  reason: z.string().max(255).optional(),
});

const adminUserRoleBodySchema = z.object({
  roleSlug: z.enum(['admin', 'moderator', 'member']),
});

const adminCreateForumBodySchema = z.object({
  parentId: z.number().int().positive().nullable().default(null),
  isCategory: z.boolean().default(false),
  name: z.string().trim().min(1).max(128),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9-]+$/i),
  description: z.string().max(1000).nullable().default(null),
  visibility: z.enum(['public', 'unlisted', 'private', 'archived']).default('public'),
  displayOrder: z.number().int().default(0),
});

const adminUpdateForumBodySchema = z.object({
  parentId: z.number().int().positive().nullable().optional(),
  isCategory: z.boolean().optional(),
  name: z.string().trim().min(1).max(128).optional(),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9-]+$/i)
    .optional(),
  description: z.string().max(1000).nullable().optional(),
  visibility: z.enum(['public', 'unlisted', 'private', 'archived']).optional(),
  displayOrder: z.number().int().optional(),
});

const adminAuditQuerySchema = paginationQuerySchema.extend({
  action: z.string().max(128).optional(),
  actorUserId: positiveInt.optional(),
  targetType: z.string().max(64).optional(),
});

const adminStatsQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(90).default(30),
});

const adminStatsExportQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(90).default(30),
  format: z.enum(['csv', 'json']).default('csv'),
});

const adminThemeIdParamsSchema = z.object({
  themeId: z.string().min(1).max(128),
});

const adminCheckpointIdParamsSchema = z.object({
  checkpointId: z.string().min(1).max(128),
});

const guideQuerySchema = paginationQuerySchema.extend({
  tab: z.enum(['latest', 'hot', 'featured']).default('latest'),
});

const threadDetailQuerySchema = paginationQuerySchema.extend({
  countView: z.enum(['true', 'false', '1', '0']).optional(),
});

const usernameParamsSchema = z.object({
  username: z.string().min(1).max(64),
});

const sessionIdParamsSchema = z.object({
  sessionId: z.string().min(1).max(128),
});

function isSafeProfileUrl(raw: string): boolean {
  if (raw.startsWith('/')) {
    return !raw.startsWith('//');
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const safeOptionalUrlSchema = z
  .string()
  .trim()
  .max(512)
  .refine((v) => v === '' || isSafeProfileUrl(v), {
    message: 'URL must start with https://, http://, or /',
  })
  .nullable()
  .optional();

const updateProfileBodySchema = z.object({
  displayName: z.string().trim().min(1).max(64).optional(),
  avatarUrl: z.null().optional(),
  bio: z.string().max(1000).nullable().optional(),
  location: z.string().max(128).nullable().optional(),
  website: safeOptionalUrlSchema,
  signatureRaw: z.string().max(500).nullable().optional(),
});

const uploadAvatarBodySchema = z.object({
  filename: z.string().min(1).max(255),
  contentBase64: z.string().min(1),
});

const updateNotificationPrefsBodySchema = z.object({
  onReply: z.boolean().optional(),
  onMention: z.boolean().optional(),
  onDm: z.boolean().optional(),
  onFollow: z.boolean().optional(),
  onSystem: z.boolean().optional(),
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

const numericIdParamsSchema = z.object({
  id: positiveInt,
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

function toAuthorSummary(profile: PublicUserProfile | undefined) {
  if (!profile) return null;
  return {
    id: profile.id,
    username: profile.username,
    displayName: profile.displayName,
    avatarUrl: profile.avatarUrl,
    roleSlugs: profile.roleSlugs,
    signatureRaw: profile.signatureRaw,
  };
}

function isAdmin(request: FastifyRequest): boolean {
  const roles = request.auth?.roleSlugs ?? [];
  return roles.includes('admin');
}

function isModerator(request: FastifyRequest): boolean {
  const roles = request.auth?.roleSlugs ?? [];
  return (
    roles.includes('admin') || roles.includes('super_moderator') || roles.includes('moderator')
  );
}

function requireUserId(request: FastifyRequest, reply: FastifyReply): number | null {
  if (!request.auth || request.auth.userId === null) {
    reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Authentication required.' });
    return null;
  }
  return request.auth.userId;
}

function sendDomainError(reply: FastifyReply, err: unknown) {
  if (err instanceof ForumError) {
    const status =
      err.code === 'FORUM_NOT_FOUND' ||
      err.code === 'THREAD_NOT_FOUND' ||
      err.code === 'POST_NOT_FOUND'
        ? 404
        : err.code === 'FORBIDDEN' || err.code === 'THREAD_LOCKED'
          ? 403
          : err.code === 'CONTENT_BLOCKED'
            ? 422
            : 400;
    return reply.code(status).send({
      error: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
  }
  if (err instanceof CreditError) {
    const status =
      err.code === 'CURRENCY_NOT_FOUND'
        ? 404
        : err.code === 'CREDITS_DISABLED'
          ? 403
          : err.code === 'INSUFFICIENT_BALANCE'
            ? 409
            : 400;
    return reply.code(status).send({ error: err.code, message: err.message });
  }
  if (err instanceof AttachmentError) {
    const status =
      err.code === 'ATTACHMENT_NOT_FOUND'
        ? 404
        : err.code === 'FORBIDDEN' || err.code === 'INVALID_TOKEN'
          ? 403
          : err.code === 'FILE_TOO_LARGE'
            ? 413
            : 400;
    return reply.code(status).send({ error: err.code, message: err.message });
  }
  if (err instanceof DmError) {
    const status =
      err.code === 'NOT_FOUND'
        ? 404
        : err.code === 'FORBIDDEN' || err.code === 'USER_BLOCKED'
          ? 403
          : 400;
    return reply.code(status).send({ error: err.code, message: err.message });
  }
  if (err instanceof SearchError) {
    return reply.code(err.statusCode).send({ error: err.code, message: err.message });
  }
  if (err instanceof AdminError) {
    return reply.code(err.statusCode).send({ error: err.code, message: err.message });
  }
  throw err;
}

function tryGetService<T>(kernel: MoiradiKernel, token: string): T | null {
  try {
    return kernel.getService<T>(token);
  } catch {
    return null;
  }
}

export function registerCoreApiRoutes(
  app: FastifyInstance,
  kernel: MoiradiKernel,
  extra?: {
    readonly themeRegistry?: ThemeRegistry;
    readonly themeStore?: ThemeStore;
    readonly userProfileStore?: UserProfileStore;
    readonly moderationStore?: ModerationStore;
    readonly analyticsStore?: AnalyticsStore;
  },
): void {
  const api = app.withTypeProvider<ZodTypeProvider>();
  const analyticsStore = extra?.analyticsStore;

  // Buffered daily pageview tracker (flushed atomically to AnalyticsStore every 30s & on shutdown)
  const CRAWLER_UA_RE = /bot|crawl|spider|slurp|bingpreview|lighthouse|headless/i;
  const pageviewBuckets = new Map<
    string,
    { loggedIn: number; anonymous: number; crawlers: number }
  >();
  let totalPageviewsFallback = 0;

  const flushPageviewsNow = async (): Promise<void> => {
    if (!analyticsStore || pageviewBuckets.size === 0) return;
    const deltas: DailyPageviewDelta[] = [];
    for (const [statDate, b] of pageviewBuckets.entries()) {
      deltas.push({
        statDate,
        loggedIn: b.loggedIn,
        anonymous: b.anonymous,
        crawlers: b.crawlers,
      });
    }
    pageviewBuckets.clear();
    try {
      await analyticsStore.flushDailyPageviews(deltas, new Date());
    } catch {
      // Restore deltas on transient DB failure so counts aren't lost
      for (const d of deltas) {
        const cur = pageviewBuckets.get(d.statDate) ?? { loggedIn: 0, anonymous: 0, crawlers: 0 };
        cur.loggedIn += d.loggedIn;
        cur.anonymous += d.anonymous;
        cur.crawlers += d.crawlers;
        pageviewBuckets.set(d.statDate, cur);
      }
    }
  };

  if (analyticsStore) {
    const flushTimer = setInterval(() => {
      void flushPageviewsNow();
    }, 30_000);
    flushTimer.unref();
    app.addHook('onClose', async () => {
      clearInterval(flushTimer);
      await flushPageviewsNow();
    });
  }

  app.addHook('onResponse', async (request, reply) => {
    if (request.method !== 'GET' || reply.statusCode >= 400) return;
    const rawUrl = request.url.split('?')[0] ?? '/';
    const isPageView =
      (!rawUrl.startsWith('/api/') &&
        !rawUrl.startsWith('/assets/') &&
        !rawUrl.startsWith('/themes/') &&
        !rawUrl.startsWith('/admin') &&
        rawUrl !== '/favicon.ico') ||
      rawUrl === '/api/v1/forums' ||
      rawUrl === '/api/v1/guide' ||
      /^\/api\/v1\/threads\/\d+$/.test(rawUrl) ||
      /^\/api\/v1\/forums\/\d+\/threads$/.test(rawUrl) ||
      /^\/api\/v1\/tags\/[^/]+\/threads$/.test(rawUrl);
    if (!isPageView) return;

    const key = toUtcDayKey(new Date());
    let bucket = pageviewBuckets.get(key);
    if (!bucket) {
      bucket = { loggedIn: 0, anonymous: 0, crawlers: 0 };
      pageviewBuckets.set(key, bucket);
      if (pageviewBuckets.size > 95) {
        const oldest = pageviewBuckets.keys().next().value;
        if (oldest) pageviewBuckets.delete(oldest);
      }
    }
    const ua = String(request.headers['user-agent'] ?? '');
    if (CRAWLER_UA_RE.test(ua)) {
      bucket.crawlers += 1;
    } else if (request.auth?.userId != null) {
      bucket.loggedIn += 1;
    } else {
      bucket.anonymous += 1;
    }
    totalPageviewsFallback += 1;
  });
  const forumService = tryGetService<ForumService>(kernel, FORUM_SERVICE_TOKEN);
  const creditService = tryGetService<CreditService>(kernel, CREDIT_SERVICE_TOKEN);
  const attachmentService = tryGetService<AttachmentService>(kernel, ATTACHMENT_SERVICE_TOKEN);
  const notificationService = tryGetService<NotificationService>(
    kernel,
    NOTIFICATION_SERVICE_TOKEN,
  );
  const dmService = tryGetService<DmService>(kernel, DM_SERVICE_TOKEN);
  const searchService = tryGetService<SearchService>(kernel, SEARCH_SERVICE_TOKEN);
  const adminService = tryGetService<AdminService>(kernel, ADMIN_SERVICE_TOKEN);

  // ---------- Themes & Appearance API ----------
  if (extra?.themeRegistry) {
    const registry = extra.themeRegistry;
    api.get('/api/v1/themes', async () => ({
      themes: registry.list().filter((t) => t.status === 'active'),
    }));
  }

  if (extra?.themeStore) {
    const themeStore = extra.themeStore;
    api.get('/api/v1/appearance', async (request, reply) => {
      const userId = requireUserId(request, reply);
      if (userId === null) return;
      const existing = await themeStore.getUserAppearance(userId);
      return (
        existing ?? {
          userId,
          desktopThemeId: null,
          mobileThemeId: null,
          colorScheme: null,
          renderMode: 'site-default' as const,
        }
      );
    });

    api.patch(
      '/api/v1/appearance',
      { schema: { body: updateAppearanceBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        const current = (await themeStore.getUserAppearance(userId)) ?? {
          userId,
          desktopThemeId: null,
          mobileThemeId: null,
          colorScheme: null,
          renderMode: 'site-default' as const,
        };
        return themeStore.upsertUserAppearance({
          userId,
          desktopThemeId:
            request.body.desktopThemeId !== undefined
              ? request.body.desktopThemeId
              : current.desktopThemeId,
          mobileThemeId:
            request.body.mobileThemeId !== undefined
              ? request.body.mobileThemeId
              : current.mobileThemeId,
          colorScheme:
            request.body.colorScheme !== undefined ? request.body.colorScheme : current.colorScheme,
          renderMode:
            request.body.renderMode !== undefined ? request.body.renderMode : current.renderMode,
        });
      },
    );
  }

  // ---------- Forum API ----------
  if (forumService) {
    api.get('/api/v1/forums', async () => ({
      forums: await forumService.getForumTree(),
    }));

    api.get(
      '/api/v1/forums/:forumId/threads',
      { schema: { params: forumIdParamsSchema, querystring: paginationQuerySchema } },
      async (request) => {
        const res = await forumService.listThreads({
          forumId: request.params.forumId,
          ...(request.query.page !== undefined ? { page: request.query.page } : {}),
          ...(request.query.pageSize !== undefined ? { pageSize: request.query.pageSize } : {}),
        });
        if (!extra?.userProfileStore || res.items.length === 0) {
          return res;
        }
        const authorIds = res.items
          .map((t) => t.authorId)
          .filter((id): id is number => id !== null);
        const profiles = await extra.userProfileStore.findPublicProfilesByIds(authorIds);
        return {
          ...res,
          items: res.items.map((t) => ({
            ...t,
            author: t.authorId !== null ? toAuthorSummary(profiles.get(t.authorId)) : null,
          })),
        };
      },
    );

    api.post(
      '/api/v1/forums/:forumId/threads',
      { schema: { params: forumIdParamsSchema, body: createThreadBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;

        try {
          const result = await forumService.createThread({
            forumId: request.params.forumId,
            actor: { userId, isModerator: isModerator(request), ip: request.ip },
            subject: request.body.subject,
            contentRaw: request.body.contentRaw,
            contentFormat: request.body.contentFormat,
            ...(request.body.threadKind !== undefined
              ? { threadKind: request.body.threadKind }
              : {}),
            ...(request.body.isAnonymous !== undefined
              ? { isAnonymous: request.body.isAnonymous }
              : {}),
            ...(request.body.showSignature !== undefined
              ? { showSignature: request.body.showSignature }
              : {}),
            ...(request.body.tagIds !== undefined ? { tagIds: request.body.tagIds } : {}),
          });
          return reply.code(201).send(result);
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.get(
      '/api/v1/threads/:threadId',
      { schema: { params: threadIdParamsSchema, querystring: threadDetailQuerySchema } },
      async (request, reply) => {
        try {
          const shouldIncrementViews =
            request.query.countView !== 'false' && request.query.countView !== '0';
          const { thread, tags } = await forumService.getThread(request.params.threadId, {
            incrementViews: shouldIncrementViews,
          });
          const viewerId = request.auth?.userId ?? null;
          const viewerMod = isModerator(request);
          const canViewPending = viewerMod || (viewerId !== null && thread.authorId === viewerId);
          const postsPage = await forumService.listPosts({
            threadId: request.params.threadId,
            ...(canViewPending ? { includeHidden: true } : {}),
            ...(request.query.page !== undefined ? { page: request.query.page } : {}),
            ...(request.query.pageSize !== undefined ? { pageSize: request.query.pageSize } : {}),
          });

          const renderedPosts = await Promise.all(
            postsPage.items.map(async (post) => {
              const attached = attachmentService
                ? await attachmentService.listByEntity('post', post.id)
                : [];
              const byId = new Map(attached.map((a) => [a.id, a]));
              return forumService.renderPostForViewer(post, {
                userId: viewerId,
                isModerator: viewerMod,
                ...(attachmentService
                  ? {
                      resolveAttachment: (aid) => {
                        const rec = byId.get(aid);
                        return rec ? attachmentService.toResolvedAttachment(rec, viewerId) : null;
                      },
                    }
                  : {}),
              });
            }),
          );

          if (!extra?.userProfileStore) {
            return {
              thread,
              tags,
              posts: {
                items: renderedPosts,
                total: postsPage.total,
                page: postsPage.page,
                pageSize: postsPage.pageSize,
              },
            };
          }

          const authorIds = [
            ...(thread.authorId !== null ? [thread.authorId] : []),
            ...renderedPosts
              .map((entry) => entry.post.authorId)
              .filter((id): id is number => id !== null),
          ];
          const profiles = await extra.userProfileStore.findPublicProfilesByIds(authorIds);

          return {
            thread: {
              ...thread,
              author:
                thread.authorId !== null ? toAuthorSummary(profiles.get(thread.authorId)) : null,
            },
            tags,
            posts: {
              items: renderedPosts.map((entry) => ({
                ...entry,
                post: {
                  ...entry.post,
                  author:
                    entry.post.authorId !== null
                      ? toAuthorSummary(profiles.get(entry.post.authorId))
                      : null,
                },
              })),
              total: postsPage.total,
              page: postsPage.page,
              pageSize: postsPage.pageSize,
            },
          };
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.post(
      '/api/v1/threads/:threadId/replies',
      { schema: { params: threadIdParamsSchema, body: createReplyBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;

        try {
          const post = await forumService.createReply({
            threadId: request.params.threadId,
            actor: { userId, isModerator: isModerator(request), ip: request.ip },
            contentRaw: request.body.contentRaw,
            contentFormat: request.body.contentFormat,
            ...(request.body.subject !== undefined ? { subject: request.body.subject } : {}),
            ...(request.body.isAnonymous !== undefined
              ? { isAnonymous: request.body.isAnonymous }
              : {}),
            ...(request.body.showSignature !== undefined
              ? { showSignature: request.body.showSignature }
              : {}),
          });
          return reply.code(201).send({ post });
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.patch(
      '/api/v1/threads/:threadId/moderate',
      { schema: { params: threadIdParamsSchema, body: moderateThreadBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;

        try {
          const thread = await forumService.moderateThread({
            threadId: request.params.threadId,
            actor: { userId, isModerator: isModerator(request) },
            ...(request.body.pinScope !== undefined ? { pinScope: request.body.pinScope } : {}),
            ...(request.body.isFeatured !== undefined
              ? { isFeatured: request.body.isFeatured }
              : {}),
            ...(request.body.isLocked !== undefined ? { isLocked: request.body.isLocked } : {}),
            ...(request.body.status !== undefined ? { status: request.body.status } : {}),
            ...(request.body.targetForumId !== undefined
              ? { targetForumId: request.body.targetForumId }
              : {}),
          });
          return { thread };
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.delete(
      '/api/v1/threads/:threadId',
      { schema: { params: threadIdParamsSchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;

        try {
          const deleted = await forumService.deleteThread(request.params.threadId, {
            userId,
            isModerator: isModerator(request),
          });
          return { ok: true, forumId: deleted.forumId };
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.patch(
      '/api/v1/posts/:postId',
      { schema: { params: postIdParamsSchema, body: editPostBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;

        try {
          const post = await forumService.editPost({
            postId: request.params.postId,
            actor: { userId, isModerator: isModerator(request) },
            contentRaw: request.body.contentRaw,
            ...(request.body.subject !== undefined ? { subject: request.body.subject } : {}),
            ...(request.body.contentFormat !== undefined
              ? { contentFormat: request.body.contentFormat }
              : {}),
          });
          return { post };
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.delete(
      '/api/v1/posts/:postId',
      { schema: { params: postIdParamsSchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;

        try {
          await forumService.deletePost(request.params.postId, {
            userId,
            isModerator: isModerator(request),
          });
          return { ok: true };
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.post(
      '/api/v1/posts/:postId/reactions',
      { schema: { params: postIdParamsSchema, body: reactionBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;

        try {
          return await forumService.toggleReaction(
            { userId },
            'post',
            request.params.postId,
            request.body.reaction,
          );
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.post(
      '/api/v1/threads/:threadId/bookmark',
      { schema: { params: threadIdParamsSchema, body: bookmarkBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        return forumService.toggleBookmark(
          { userId },
          'thread',
          request.params.threadId,
          request.body?.note,
        );
      },
    );
  }

  // ---------- Credits API ----------
  if (creditService) {
    api.get('/api/v1/credits/currencies', async () => ({
      enabled: creditService.isEnabled(),
      currencies: await creditService.listCurrencies(),
    }));

    api.get('/api/v1/credits/balances', async (request, reply) => {
      const userId = requireUserId(request, reply);
      if (userId === null) return;
      return {
        enabled: creditService.isEnabled(),
        balances: await creditService.getUserBalances(userId),
      };
    });

    api.get(
      '/api/v1/credits/ledger',
      { schema: { querystring: paginationQuerySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        return creditService.listLedger({
          userId,
          ...(request.query.page !== undefined ? { page: request.query.page } : {}),
          ...(request.query.pageSize !== undefined ? { pageSize: request.query.pageSize } : {}),
        });
      },
    );

    api.post(
      '/api/v1/credits/transfer',
      { schema: { body: transferBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        try {
          return await creditService.transfer({
            fromUserId: userId,
            toUserId: request.body.toUserId,
            currencyCode: request.body.currencyCode,
            amount: request.body.amount,
            ...(request.body.reason !== undefined ? { reason: request.body.reason } : {}),
          });
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );
  }

  // ---------- Attachments API ----------
  if (attachmentService) {
    api.post(
      '/api/v1/attachments',
      { schema: { body: uploadAttachmentBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;

        try {
          const data = Buffer.from(request.body.contentBase64, 'base64');
          const attachment = await attachmentService.upload({
            ownerUserId: userId,
            filename: request.body.filename,
            data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
            ...(request.body.entityType !== undefined
              ? { entityType: request.body.entityType }
              : {}),
            ...(request.body.entityId !== undefined ? { entityId: request.body.entityId } : {}),
          });
          const downloadUrl = attachmentService.toResolvedAttachment(attachment, userId).url;
          return reply.code(201).send({ attachment, downloadUrl });
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.get(
      '/api/v1/attachments/:attachmentId/download',
      { schema: { params: attachmentIdParamsSchema, querystring: downloadQuerySchema } },
      async (request, reply) => {
        try {
          const viewerId = request.auth?.userId ?? null;
          const { record, data } = await attachmentService.downloadWithToken(
            request.params.attachmentId,
            request.query.token,
            viewerId,
          );
          const disposition = record.isImage ? 'inline' : 'attachment';
          return reply
            .header('Content-Type', record.mimeType)
            .header('X-Content-Type-Options', 'nosniff')
            .header('Content-Disposition', `${disposition}; filename="${record.filename}"`)
            .send(Buffer.from(data));
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.get(
      '/api/v1/avatars/:attachmentId',
      { schema: { params: attachmentIdParamsSchema } },
      async (request, reply) => {
        try {
          const { record, data } = await attachmentService.downloadPublicAvatar(
            request.params.attachmentId,
          );
          return reply
            .header('Content-Type', record.mimeType)
            .header('X-Content-Type-Options', 'nosniff')
            .header('Cache-Control', 'public, max-age=31536000, immutable')
            .send(Buffer.from(data));
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.delete(
      '/api/v1/attachments/:attachmentId',
      { schema: { params: attachmentIdParamsSchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;

        try {
          await attachmentService.deleteAttachment(request.params.attachmentId, {
            userId,
            isModerator: isModerator(request),
          });
          return { ok: true };
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );
  }

  // ---------- Notifications API ----------
  if (notificationService) {
    api.get(
      '/api/v1/notifications',
      { schema: { querystring: notificationsQuerySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        const unreadCount = await notificationService.countUnread(userId);
        const list = await notificationService.listForUser({
          userId,
          unreadOnly: request.query.unreadOnly === 'true',
          ...(request.query.category !== undefined ? { category: request.query.category } : {}),
          ...(request.query.page !== undefined ? { page: request.query.page } : {}),
          ...(request.query.pageSize !== undefined ? { pageSize: request.query.pageSize } : {}),
        });
        return { ...list, unreadCount };
      },
    );

    api.post(
      '/api/v1/notifications/:id/read',
      { schema: { params: notificationIdParamsSchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        const marked = await notificationService.markRead(userId, request.params.id);
        return { ok: true, marked };
      },
    );

    api.post('/api/v1/notifications/read-all', async (request, reply) => {
      const userId = requireUserId(request, reply);
      if (userId === null) return;
      const count = await notificationService.markAllRead(userId);
      return { ok: true, count };
    });
  }

  // ---------- Direct Messages API ----------
  if (dmService) {
    api.get(
      '/api/v1/dm/conversations',
      { schema: { querystring: paginationQuerySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        return dmService.listConversations(userId, request.query.page, request.query.pageSize);
      },
    );

    api.post(
      '/api/v1/dm/conversations/direct',
      { schema: { body: startDirectDmBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        try {
          const conversation = await dmService.startDirectConversation(
            userId,
            request.body.targetUserId,
          );
          return reply.code(201).send({ conversation });
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.get(
      '/api/v1/dm/conversations/:conversationId/messages',
      { schema: { params: conversationIdParamsSchema, querystring: paginationQuerySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        try {
          return await dmService.listMessages(
            request.params.conversationId,
            userId,
            request.query.page,
            request.query.pageSize,
          );
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.post(
      '/api/v1/dm/conversations/:conversationId/messages',
      { schema: { params: conversationIdParamsSchema, body: sendDmBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        try {
          const message = await dmService.sendMessage(
            request.params.conversationId,
            userId,
            request.body.body,
          );
          return reply.code(201).send({ message });
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.post(
      '/api/v1/dm/conversations/:conversationId/read',
      { schema: { params: conversationIdParamsSchema, body: markDmReadBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        try {
          await dmService.markRead(
            request.params.conversationId,
            userId,
            request.body.lastReadMessageId,
          );
          return { ok: true };
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );
  }

  // ---------- Content Preview & BBCode Conversion API ----------
  api.post(
    '/api/v1/content/preview',
    { schema: { body: contentPreviewBodySchema } },
    async (request, reply) => {
      const userId = requireUserId(request, reply);
      if (userId === null) return;
      const { html } = renderContent({
        raw: request.body.contentRaw,
        format: request.body.contentFormat,
        canViewHidden: () => true,
      });
      return { html };
    },
  );

  api.post(
    '/api/v1/content/convert',
    { schema: { body: contentConvertBodySchema } },
    async (request, reply) => {
      const userId = requireUserId(request, reply);
      if (userId === null) return;
      const markdown = bbcodeToMarkdown(request.body.contentRaw);
      return { markdown };
    },
  );

  // ---------- Search API ----------
  if (searchService) {
    api.get(
      '/api/v1/search',
      { schema: { querystring: searchQuerySchema } },
      async (request, reply) => {
        try {
          const result = await searchService.search({
            query: request.query.q,
            ...(request.query.forumId !== undefined ? { forumId: request.query.forumId } : {}),
            ...(request.query.authorId !== undefined ? { authorId: request.query.authorId } : {}),
            ...(request.query.page !== undefined ? { page: request.query.page } : {}),
            ...(request.query.pageSize !== undefined ? { pageSize: request.query.pageSize } : {}),
          });
          if (analyticsStore && request.query.q.trim()) {
            const uid = request.auth?.userId ?? null;
            const visitorKey = uid !== null ? `u:${uid}` : `ip:${request.ip}`;
            void analyticsStore
              .recordSearchQuery({
                query: request.query.q,
                userId: uid,
                visitorKey,
                resultsCount: result.total,
                now: new Date(),
              })
              .catch(() => {});
          }
          return result;
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );
  }

  // ---------- Admin API ----------
  if (adminService) {
    const getAdminActor = (request: FastifyRequest, reply: FastifyReply) => {
      const userId = requireUserId(request, reply);
      if (userId === null) return null;
      return { userId, isAdmin: isAdmin(request), ip: request.ip };
    };

    api.get('/api/v1/admin/settings', async (request, reply) => {
      const actor = getAdminActor(request, reply);
      if (!actor) return;
      try {
        return { settings: await adminService.listSettings(actor) };
      } catch (err) {
        return sendDomainError(reply, err);
      }
    });

    api.put(
      '/api/v1/admin/settings/:key',
      { schema: { params: adminSettingKeyParamsSchema, body: adminSettingBodySchema } },
      async (request, reply) => {
        const actor = getAdminActor(request, reply);
        if (!actor) return;
        try {
          const setting = await adminService.updateSetting(
            actor,
            request.params.key,
            request.body.value,
          );
          return { setting };
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.get(
      '/api/v1/admin/users',
      { schema: { querystring: adminUsersQuerySchema } },
      async (request, reply) => {
        const actor = getAdminActor(request, reply);
        if (!actor) return;
        try {
          return await adminService.listUsers(actor, {
            ...(request.query.status !== undefined ? { status: request.query.status } : {}),
            ...(request.query.q !== undefined ? { query: request.query.q } : {}),
            ...(request.query.page !== undefined ? { page: request.query.page } : {}),
            ...(request.query.pageSize !== undefined ? { pageSize: request.query.pageSize } : {}),
          });
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.patch(
      '/api/v1/admin/users/:userId/status',
      { schema: { params: adminUserIdParamsSchema, body: adminUserStatusBodySchema } },
      async (request, reply) => {
        const actor = getAdminActor(request, reply);
        if (!actor) return;
        try {
          return await adminService.updateUserStatus(
            actor,
            request.params.userId,
            request.body.status,
            request.body.reason,
          );
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.patch(
      '/api/v1/admin/users/:userId/role',
      { schema: { params: adminUserIdParamsSchema, body: adminUserRoleBodySchema } },
      async (request, reply) => {
        const actor = getAdminActor(request, reply);
        if (!actor) return;
        try {
          return await adminService.setUserRole(
            actor,
            request.params.userId,
            request.body.roleSlug,
          );
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.post(
      '/api/v1/admin/forums',
      { schema: { body: adminCreateForumBodySchema } },
      async (request, reply) => {
        const actor = getAdminActor(request, reply);
        if (!actor) return;
        try {
          const forum = await adminService.createForum(actor, {
            parentId: request.body.parentId,
            isCategory: request.body.isCategory,
            name: request.body.name,
            slug: request.body.slug.toLowerCase(),
            description: request.body.description,
            visibility: request.body.visibility,
            displayOrder: request.body.displayOrder,
          });
          return reply.code(201).send({ forum });
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.patch(
      '/api/v1/admin/forums/:forumId',
      { schema: { params: forumIdParamsSchema, body: adminUpdateForumBodySchema } },
      async (request, reply) => {
        const actor = getAdminActor(request, reply);
        if (!actor) return;
        try {
          const b = request.body;
          const forum = await adminService.updateForum(actor, request.params.forumId, {
            ...(b.parentId !== undefined ? { parentId: b.parentId } : {}),
            ...(b.isCategory !== undefined ? { isCategory: b.isCategory } : {}),
            ...(b.name !== undefined ? { name: b.name } : {}),
            ...(b.slug !== undefined ? { slug: b.slug.toLowerCase() } : {}),
            ...(b.description !== undefined ? { description: b.description } : {}),
            ...(b.visibility !== undefined ? { visibility: b.visibility } : {}),
            ...(b.displayOrder !== undefined ? { displayOrder: b.displayOrder } : {}),
          });
          return { forum };
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    const buildAdminStatsPayload = async (
      actor: NonNullable<ReturnType<typeof getAdminActor>>,
      days: number,
    ) => {
      await flushPageviewsNow();
      const now = new Date();
      const [base, persistedPv, persistedTotalPv, topSearches, communityHealth] = await Promise.all(
        [
          adminService.getDashboardStats(actor, days),
          analyticsStore
            ? analyticsStore.listDailyPageviews(Math.max(days, 30), now)
            : Promise.resolve([]),
          analyticsStore ? analyticsStore.getTotalPageviews() : Promise.resolve(0),
          analyticsStore ? analyticsStore.listTopSearchQueries(days, 10, now) : Promise.resolve([]),
          analyticsStore
            ? analyticsStore.getCommunityHealthExtras(now)
            : Promise.resolve({
                dau: 0,
                mau: 0,
                unansweredTopics: 0,
                uploadsCount: 0,
                uploadsBytes: 0,
              }),
        ],
      );

      const mergedPv = new Map<string, { loggedIn: number; anonymous: number; crawlers: number }>();
      for (const row of persistedPv) {
        mergedPv.set(row.date, {
          loggedIn: row.loggedIn,
          anonymous: row.anonymous,
          crawlers: row.crawlers,
        });
      }
      let unflushedTotal = 0;
      for (const [date, b] of pageviewBuckets.entries()) {
        const cur = mergedPv.get(date) ?? { loggedIn: 0, anonymous: 0, crawlers: 0 };
        cur.loggedIn += b.loggedIn;
        cur.anonymous += b.anonymous;
        cur.crawlers += b.crawlers;
        mergedPv.set(date, cur);
        unflushedTotal += b.loggedIn + b.anonymous + b.crawlers;
      }

      const todayKey = toUtcDayKey(now);
      const dayKeys: string[] = [];
      for (let i = days - 1; i >= 0; i--) {
        dayKeys.push(toUtcDayKey(new Date(now.getTime() - i * 86_400_000)));
      }
      let pvToday = 0;
      let pv7d = 0;
      let pv30d = 0;
      for (let i = 0; i < 30; i++) {
        const k = toUtcDayKey(new Date(now.getTime() - i * 86_400_000));
        const b = mergedPv.get(k);
        if (!b) continue;
        const sum = b.loggedIn + b.anonymous + b.crawlers;
        if (k === todayKey) pvToday = sum;
        if (i < 7) pv7d += sum;
        pv30d += sum;
      }
      const pageviewsSeries = dayKeys.map((date) => {
        const b = mergedPv.get(date);
        return {
          date,
          loggedIn: b?.loggedIn ?? 0,
          anonymous: b?.anonymous ?? 0,
          crawlers: b?.crawlers ?? 0,
        };
      });
      const emptyRow = { today: 0, last7d: 0, last30d: 0, total: 0 };
      const totalPv = analyticsStore ? persistedTotalPv + unflushedTotal : totalPageviewsFallback;

      return {
        days,
        pageviews: pageviewsSeries,
        daily:
          base?.daily ?? dayKeys.map((date) => ({ date, newUsers: 0, newTopics: 0, newPosts: 0 })),
        metrics: {
          pageviews: {
            today: pvToday,
            last7d: pv7d,
            last30d: pv30d,
            total: totalPv,
          },
          newUsers: base?.metrics.newUsers ?? emptyRow,
          newTopics: base?.metrics.newTopics ?? emptyRow,
          newPosts: base?.metrics.newPosts ?? emptyRow,
        },
        memberBreakdown: base?.memberBreakdown ?? {
          admins: 0,
          moderators: 0,
          active: 0,
          suspended: 0,
          banned: 0,
        },
        topSearches,
        communityHealth,
      };
    };

    api.get(
      '/api/v1/admin/stats',
      { schema: { querystring: adminStatsQuerySchema } },
      async (request, reply) => {
        const actor = getAdminActor(request, reply);
        if (!actor) return;
        try {
          return await buildAdminStatsPayload(actor, request.query.days);
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.get(
      '/api/v1/admin/stats/export',
      { schema: { querystring: adminStatsExportQuerySchema } },
      async (request, reply) => {
        const actor = getAdminActor(request, reply);
        if (!actor) return;
        try {
          const payload = await buildAdminStatsPayload(actor, request.query.days);
          if (request.query.format === 'json') {
            return reply
              .header('Content-Type', 'application/json; charset=utf-8')
              .header(
                'Content-Disposition',
                `attachment; filename="moiradi-stats-${payload.days}d.json"`,
              )
              .send(JSON.stringify(payload, null, 2));
          }
          const dailyByDate = new Map(payload.daily.map((d) => [d.date, d]));
          const lines = [
            'date,logged_in_views,anonymous_views,crawler_views,total_views,new_members,new_topics,new_posts',
            ...payload.pageviews.map((p) => {
              const act = dailyByDate.get(p.date);
              const total = p.loggedIn + p.anonymous + p.crawlers;
              return `${p.date},${p.loggedIn},${p.anonymous},${p.crawlers},${total},${act?.newUsers ?? 0},${act?.newTopics ?? 0},${act?.newPosts ?? 0}`;
            }),
          ];
          return reply
            .header('Content-Type', 'text/csv; charset=utf-8')
            .header(
              'Content-Disposition',
              `attachment; filename="moiradi-stats-${payload.days}d.csv"`,
            )
            .send(lines.join('\n'));
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.get(
      '/api/v1/admin/audit-logs',
      { schema: { querystring: adminAuditQuerySchema } },
      async (request, reply) => {
        const actor = getAdminActor(request, reply);
        if (!actor) return;
        try {
          const result = await adminService.listAuditLogs(actor, {
            ...(request.query.action !== undefined ? { action: request.query.action } : {}),
            ...(request.query.actorUserId !== undefined
              ? { actorUserId: request.query.actorUserId }
              : {}),
            ...(request.query.targetType !== undefined
              ? { targetType: request.query.targetType }
              : {}),
            ...(request.query.page !== undefined ? { page: request.query.page } : {}),
            ...(request.query.pageSize !== undefined ? { pageSize: request.query.pageSize } : {}),
          });
          if (!extra?.userProfileStore || result.items.length === 0) {
            return result;
          }
          const userIds = new Set<number>();
          for (const item of result.items) {
            if (item.actorUserId !== null) userIds.add(item.actorUserId);
            if (item.targetType === 'user') {
              const tid = Number.parseInt(item.targetId, 10);
              if (Number.isFinite(tid) && tid > 0) userIds.add(tid);
            }
          }
          const profiles = await extra.userProfileStore.findPublicProfilesByIds([...userIds]);
          return {
            ...result,
            items: result.items.map((item) => {
              const actorProfile =
                item.actorUserId !== null ? profiles.get(item.actorUserId) : undefined;
              const targetUid =
                item.targetType === 'user' ? Number.parseInt(item.targetId, 10) : Number.NaN;
              const targetProfile =
                Number.isFinite(targetUid) && targetUid > 0 ? profiles.get(targetUid) : undefined;
              return {
                ...item,
                actorUsername: actorProfile?.username ?? null,
                ...(targetProfile ? { targetUsername: targetProfile.username } : {}),
              };
            }),
          };
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.get('/api/v1/admin/plugins', async (request, reply) => {
      const actor = getAdminActor(request, reply);
      if (!actor) return;
      if (!actor.isAdmin) {
        return reply
          .code(403)
          .send({ error: 'FORBIDDEN', message: 'Administrator privileges are required.' });
      }
      return { kernel: kernel.getStatus() };
    });

    api.post(
      '/api/v1/admin/plugins/enable',
      {
        schema: {
          body: z.object({ pluginId: z.string().min(1).max(128) }),
        },
      },
      async (request, reply) => {
        const actor = getAdminActor(request, reply);
        if (!actor) return;
        if (!actor.isAdmin) {
          return reply
            .code(403)
            .send({ error: 'FORBIDDEN', message: 'Administrator privileges are required.' });
        }
        try {
          await kernel.enablePlugin(request.body.pluginId);
          await adminService.recordAudit({
            actorUserId: actor.userId,
            action: 'plugin.enable',
            targetType: 'plugin',
            targetId: request.body.pluginId,
            ip: actor.ip,
          });
          return { ok: true, kernel: kernel.getStatus() };
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.post(
      '/api/v1/admin/plugins/disable',
      {
        schema: {
          body: z.object({ pluginId: z.string().min(1).max(128) }),
        },
      },
      async (request, reply) => {
        const actor = getAdminActor(request, reply);
        if (!actor) return;
        if (!actor.isAdmin) {
          return reply
            .code(403)
            .send({ error: 'FORBIDDEN', message: 'Administrator privileges are required.' });
        }
        try {
          await kernel.disablePlugin(request.body.pluginId);
          await adminService.recordAudit({
            actorUserId: actor.userId,
            action: 'plugin.disable',
            targetType: 'plugin',
            targetId: request.body.pluginId,
            ip: actor.ip,
          });
          return { ok: true, kernel: kernel.getStatus() };
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    api.patch(
      '/api/v1/admin/plugins/settings',
      {
        schema: {
          body: z.object({
            pluginId: z.string().min(1).max(128),
            settings: z.record(z.string(), z.unknown()),
          }),
        },
      },
      async (request, reply) => {
        const actor = getAdminActor(request, reply);
        if (!actor) return;
        if (!actor.isAdmin) {
          return reply
            .code(403)
            .send({ error: 'FORBIDDEN', message: 'Administrator privileges are required.' });
        }
        try {
          kernel.updatePluginSettings(request.body.pluginId, request.body.settings);
          await adminService.recordAudit({
            actorUserId: actor.userId,
            action: 'plugin.settings_update',
            targetType: 'plugin',
            targetId: request.body.pluginId,
            ip: actor.ip,
          });
          return { ok: true, kernel: kernel.getStatus() };
        } catch (err) {
          return sendDomainError(reply, err);
        }
      },
    );

    if (extra?.themeRegistry) {
      const registry = extra.themeRegistry;
      api.get('/api/v1/admin/themes', async (request, reply) => {
        const actor = getAdminActor(request, reply);
        if (!actor) return;
        if (!actor.isAdmin) {
          return reply
            .code(403)
            .send({ error: 'FORBIDDEN', message: 'Administrator privileges are required.' });
        }
        return { themes: registry.list(), checkpoints: registry.listCheckpoints() };
      });

      api.post('/api/v1/admin/themes/checkpoints', async (request, reply) => {
        const actor = getAdminActor(request, reply);
        if (!actor) return;
        if (!actor.isAdmin) {
          return reply
            .code(403)
            .send({ error: 'FORBIDDEN', message: 'Administrator privileges are required.' });
        }
        const checkpoint = registry.createCheckpoint('Manual admin checkpoint');
        await adminService.recordAudit({
          actorUserId: actor.userId,
          action: 'theme.checkpoint',
          targetType: 'theme',
          targetId: checkpoint.id,
          ip: actor.ip,
        });
        return reply.code(201).send({ checkpoint });
      });

      api.post(
        '/api/v1/admin/themes/checkpoints/:checkpointId/rollback',
        { schema: { params: adminCheckpointIdParamsSchema } },
        async (request, reply) => {
          const actor = getAdminActor(request, reply);
          if (!actor) return;
          if (!actor.isAdmin) {
            return reply
              .code(403)
              .send({ error: 'FORBIDDEN', message: 'Administrator privileges are required.' });
          }
          try {
            registry.rollback(request.params.checkpointId);
          } catch (err) {
            return reply.code(404).send({
              error: 'CHECKPOINT_NOT_FOUND',
              message: err instanceof Error ? err.message : 'Checkpoint not found.',
            });
          }
          await adminService.recordAudit({
            actorUserId: actor.userId,
            action: 'theme.rollback',
            targetType: 'theme',
            targetId: request.params.checkpointId,
            ip: actor.ip,
          });
          return { ok: true, themes: registry.list() };
        },
      );

      api.post(
        '/api/v1/admin/themes/:themeId/activate',
        { schema: { params: adminThemeIdParamsSchema } },
        async (request, reply) => {
          const actor = getAdminActor(request, reply);
          if (!actor) return;
          if (!actor.isAdmin) {
            return reply
              .code(403)
              .send({ error: 'FORBIDDEN', message: 'Administrator privileges are required.' });
          }
          if (!registry.get(request.params.themeId)) {
            return reply.code(404).send({ error: 'THEME_NOT_FOUND', message: 'Theme not found.' });
          }
          const activated = registry.activate(request.params.themeId);
          await adminService.recordAudit({
            actorUserId: actor.userId,
            action: 'theme.activate',
            targetType: 'theme',
            targetId: activated.id,
            ip: actor.ip,
          });
          return { ok: true, theme: activated };
        },
      );
    }
  }

  // ---------- Guide, Bookmarks & Member Profile API ----------
  if (extra?.userProfileStore) {
    const profileStore = extra.userProfileStore;

    api.get('/api/v1/guide', { schema: { querystring: guideQuerySchema } }, async (request) => {
      const page = request.query.page ?? 1;
      const pageSize = request.query.pageSize ?? 20;
      const res = await profileStore.listGuideThreads(request.query.tab, page, pageSize);
      const authorIds = res.items.map((t) => t.authorId).filter((id): id is number => id !== null);
      const profiles = await profileStore.findPublicProfilesByIds(authorIds);
      return {
        tab: request.query.tab,
        ...res,
        items: res.items.map((t) => ({
          ...t,
          author: t.authorId !== null ? toAuthorSummary(profiles.get(t.authorId)) : null,
        })),
      };
    });

    api.get(
      '/api/v1/bookmarks',
      { schema: { querystring: paginationQuerySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        const page = request.query.page ?? 1;
        const pageSize = request.query.pageSize ?? 20;
        const res = await profileStore.listBookmarkedThreads(userId, page, pageSize);
        const authorIds = res.items
          .map((t) => t.authorId)
          .filter((id): id is number => id !== null);
        const profiles = await profileStore.findPublicProfilesByIds(authorIds);
        return {
          ...res,
          items: res.items.map((t) => ({
            ...t,
            author: t.authorId !== null ? toAuthorSummary(profiles.get(t.authorId)) : null,
          })),
        };
      },
    );

    api.get(
      '/api/v1/users/:username',
      { schema: { params: usernameParamsSchema, querystring: paginationQuerySchema } },
      async (request, reply) => {
        const profile = await profileStore.findPublicProfileByUsername(request.params.username);
        if (!profile) {
          return reply.code(404).send({ error: 'USER_NOT_FOUND', message: 'Member not found.' });
        }
        const page = request.query.page ?? 1;
        const pageSize = request.query.pageSize ?? 20;
        const threadsRes = await profileStore.listThreadsByAuthor(profile.id, page, pageSize);
        const viewerId = request.auth?.userId ?? null;
        const rel =
          viewerId !== null && viewerId !== profile.id
            ? await profileStore.getRelationState(viewerId, profile.id)
            : { isFollowing: false, isBlocked: false };
        return {
          profile,
          threads: {
            ...threadsRes,
            items: threadsRes.items.map((t) => ({ ...t, author: toAuthorSummary(profile) })),
          },
          isFollowing: rel.isFollowing,
          isBlocked: rel.isBlocked,
        };
      },
    );

    api.post(
      '/api/v1/users/:userId/follow',
      { schema: { params: adminUserIdParamsSchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        if (userId === request.params.userId) {
          return reply
            .code(400)
            .send({ error: 'INVALID_TARGET', message: 'You cannot follow yourself.' });
        }
        const { active } = await profileStore.toggleRelation(
          userId,
          request.params.userId,
          'follow',
          new Date(),
        );
        return { following: active };
      },
    );

    api.post(
      '/api/v1/users/:userId/block',
      { schema: { params: adminUserIdParamsSchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        if (userId === request.params.userId) {
          return reply
            .code(400)
            .send({ error: 'INVALID_TARGET', message: 'You cannot block yourself.' });
        }
        const { active } = await profileStore.toggleRelation(
          userId,
          request.params.userId,
          'block',
          new Date(),
        );
        return { blocked: active };
      },
    );

    // ---------- User Settings API (Profile, Notifications, Sessions) ----------
    api.get('/api/v1/settings/profile', async (request, reply) => {
      const userId = requireUserId(request, reply);
      if (userId === null) return;
      const profiles = await profileStore.findPublicProfilesByIds([userId]);
      const profile = profiles.get(userId);
      if (!profile) {
        return reply.code(404).send({ error: 'USER_NOT_FOUND', message: 'Profile not found.' });
      }
      return { profile };
    });

    api.patch(
      '/api/v1/settings/profile',
      { schema: { body: updateProfileBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        const body = request.body;
        const updated = await profileStore.updateUserProfile(userId, {
          ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
          ...(body.avatarUrl === null ? { avatarUrl: null } : {}),
          ...(body.bio !== undefined ? { bio: body.bio?.trim() || null } : {}),
          ...(body.location !== undefined ? { location: body.location?.trim() || null } : {}),
          ...(body.website !== undefined ? { website: body.website || null } : {}),
          ...(body.signatureRaw !== undefined
            ? { signatureRaw: body.signatureRaw?.trim() || null }
            : {}),
          now: new Date(),
        });
        if (!updated) {
          return reply.code(404).send({ error: 'USER_NOT_FOUND', message: 'Profile not found.' });
        }
        return { profile: updated };
      },
    );

    if (attachmentService) {
      api.post(
        '/api/v1/settings/avatar',
        { schema: { body: uploadAvatarBodySchema } },
        async (request, reply) => {
          const userId = requireUserId(request, reply);
          if (userId === null) return;

          try {
            const data = Buffer.from(request.body.contentBase64, 'base64');
            const attachment = await attachmentService.upload({
              ownerUserId: userId,
              filename: request.body.filename,
              data,
              entityType: 'avatar',
              entityId: userId,
            });
            if (!attachment.isImage) {
              await attachmentService.deleteAttachment(attachment.id, { userId });
              return reply.code(400).send({
                error: 'INVALID_AVATAR_TYPE',
                message: 'Avatar must be a PNG, JPEG, GIF, or WebP image.',
              });
            }
            const avatarUrl = `/api/v1/avatars/${attachment.id}`;
            const updated = await profileStore.updateUserProfile(userId, {
              avatarUrl,
              now: new Date(),
            });
            if (!updated) {
              return reply
                .code(404)
                .send({ error: 'USER_NOT_FOUND', message: 'Profile not found.' });
            }
            return reply.code(201).send({ profile: updated, avatarUrl });
          } catch (err) {
            return sendDomainError(reply, err);
          }
        },
      );
    }

    api.get('/api/v1/settings/notifications', async (request, reply) => {
      const userId = requireUserId(request, reply);
      if (userId === null) return;
      const prefs = await profileStore.getNotificationPrefs(userId);
      return { prefs };
    });

    api.patch(
      '/api/v1/settings/notifications',
      { schema: { body: updateNotificationPrefsBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        const body = request.body;
        const prefs = await profileStore.updateNotificationPrefs(userId, {
          ...(body.onReply !== undefined ? { onReply: body.onReply } : {}),
          ...(body.onMention !== undefined ? { onMention: body.onMention } : {}),
          ...(body.onDm !== undefined ? { onDm: body.onDm } : {}),
          ...(body.onFollow !== undefined ? { onFollow: body.onFollow } : {}),
          ...(body.onSystem !== undefined ? { onSystem: body.onSystem } : {}),
        });
        return { prefs };
      },
    );

    api.get('/api/v1/settings/sessions', async (request, reply) => {
      const userId = requireUserId(request, reply);
      if (userId === null) return;
      const currentSessionId = request.auth?.sessionId ?? '';
      const sessions = await profileStore.listActiveSessions(userId, new Date());
      return {
        sessions: sessions.map((s) => ({
          ...s,
          isCurrent: s.id === currentSessionId,
        })),
      };
    });

    api.delete(
      '/api/v1/settings/sessions/:sessionId',
      { schema: { params: sessionIdParamsSchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        const revoked = await profileStore.revokeUserSession(
          userId,
          request.params.sessionId,
          new Date(),
        );
        if (!revoked) {
          return reply
            .code(404)
            .send({ error: 'SESSION_NOT_FOUND', message: 'Session not found.' });
        }
        return { ok: true };
      },
    );
  }

  // ---------- Moderation Queue, Reports, Tags, Announcements & Content Filters ----------
  if (extra?.moderationStore) {
    const modStore = extra.moderationStore;

    api.get(
      '/api/v1/announcements',
      { schema: { querystring: optionalForumQuerySchema } },
      async (request) => {
        const items = await modStore.listActiveAnnouncements(new Date(), request.query.forumId);
        return { items };
      },
    );

    api.get(
      '/api/v1/tags',
      { schema: { querystring: optionalForumQuerySchema } },
      async (request) => {
        const items = await modStore.listTags(request.query.forumId);
        return { items };
      },
    );

    api.get(
      '/api/v1/tags/:slug/threads',
      { schema: { params: tagSlugParamsSchema, querystring: paginationQuerySchema } },
      async (request, reply) => {
        const page = request.query.page ?? 1;
        const pageSize = request.query.pageSize ?? 20;
        const res = await modStore.listThreadsByTagSlug(request.params.slug, page, pageSize);
        if (!res.tag) {
          return reply.code(404).send({ error: 'TAG_NOT_FOUND', message: 'Tag not found.' });
        }
        if (!extra.userProfileStore || res.threads.items.length === 0) {
          return res;
        }
        const authorIds = res.threads.items
          .map((t) => t.authorId)
          .filter((id): id is number => id !== null);
        const profiles = await extra.userProfileStore.findPublicProfilesByIds(authorIds);
        return {
          tag: res.tag,
          threads: {
            ...res.threads,
            items: res.threads.items.map((t) => ({
              ...t,
              author: t.authorId !== null ? toAuthorSummary(profiles.get(t.authorId)) : null,
            })),
          },
        };
      },
    );

    api.post(
      '/api/v1/reports',
      { schema: { body: createReportBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        const report = await modStore.createReport({
          reporterId: userId,
          targetType: request.body.targetType,
          targetId: request.body.targetId,
          reason: request.body.reason,
          now: new Date(),
        });
        return reply.code(201).send({ report });
      },
    );

    const requireMod = (request: FastifyRequest, reply: FastifyReply): number | null => {
      const userId = requireUserId(request, reply);
      if (userId === null) return null;
      if (!isModerator(request)) {
        reply.code(403).send({ error: 'FORBIDDEN', message: 'Moderator privileges required.' });
        return null;
      }
      return userId;
    };

    api.get(
      '/api/v1/mod/reports',
      { schema: { querystring: listReportsQuerySchema } },
      async (request, reply) => {
        if (requireMod(request, reply) === null) return;
        const res = await modStore.listReports({
          ...(request.query.status !== undefined ? { status: request.query.status } : {}),
          page: request.query.page ?? 1,
          pageSize: request.query.pageSize ?? 20,
        });
        const reporterIds = res.items.map((r) => r.reporterId);
        const profiles = extra.userProfileStore
          ? await extra.userProfileStore.findPublicProfilesByIds(reporterIds)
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

            return {
              ...r,
              reporterName,
              threadId,
              targetTitle,
              targetExcerpt,
            };
          }),
        );
        return { ...res, items: enriched };
      },
    );

    api.patch(
      '/api/v1/mod/reports/:reportId',
      { schema: { params: reportIdParamsSchema, body: resolveReportBodySchema } },
      async (request, reply) => {
        const modUserId = requireMod(request, reply);
        if (modUserId === null) return;
        const report = await modStore.resolveReport({
          reportId: request.params.reportId,
          status: request.body.status,
          resolvedBy: modUserId,
          resolutionNote: request.body.resolutionNote,
          now: new Date(),
        });
        if (!report) {
          return reply.code(404).send({ error: 'REPORT_NOT_FOUND', message: 'Report not found.' });
        }
        return { report };
      },
    );

    api.get(
      '/api/v1/mod/queue',
      { schema: { querystring: modQueueQuerySchema } },
      async (request, reply) => {
        if (requireMod(request, reply) === null) return;
        const status = request.query.tab === 'recycle' ? 'deleted' : 'pending_review';
        const res = await modStore.listThreadsByStatus(
          status,
          request.query.page ?? 1,
          request.query.pageSize ?? 20,
        );
        if (!extra.userProfileStore || res.items.length === 0) {
          return res;
        }
        const authorIds = res.items
          .map((t) => t.authorId)
          .filter((id): id is number => id !== null);
        const profiles = await extra.userProfileStore.findPublicProfilesByIds(authorIds);
        return {
          ...res,
          items: res.items.map((t) => ({
            ...t,
            author: t.authorId !== null ? toAuthorSummary(profiles.get(t.authorId)) : null,
          })),
        };
      },
    );

    api.post(
      '/api/v1/mod/threads/:threadId/approve',
      { schema: { params: threadIdParamsSchema } },
      async (request, reply) => {
        if (requireMod(request, reply) === null) return;
        const thread = await modStore.approveThread(request.params.threadId, new Date());
        if (!thread) {
          return reply
            .code(404)
            .send({ error: 'THREAD_NOT_FOUND', message: 'Pending thread not found.' });
        }
        return { thread };
      },
    );

    api.post(
      '/api/v1/mod/threads/:threadId/restore',
      { schema: { params: threadIdParamsSchema } },
      async (request, reply) => {
        if (requireMod(request, reply) === null) return;
        const thread = await modStore.restoreDeletedThread(request.params.threadId, new Date());
        if (!thread) {
          return reply
            .code(404)
            .send({ error: 'THREAD_NOT_FOUND', message: 'Deleted thread not found.' });
        }
        return { thread };
      },
    );

    api.get('/api/v1/mod/announcements', async (request, reply) => {
      if (requireMod(request, reply) === null) return;
      return { items: await modStore.listAllAnnouncements() };
    });

    api.post(
      '/api/v1/mod/announcements',
      { schema: { body: createAnnouncementBodySchema } },
      async (request, reply) => {
        const modUserId = requireMod(request, reply);
        if (modUserId === null) return;
        const now = new Date();
        const announcement = await modStore.createAnnouncement({
          authorId: modUserId,
          title: request.body.title,
          content: request.body.content,
          scopeForumIds: request.body.scopeForumIds,
          displayOrder: request.body.displayOrder,
          startsAt: now,
          endsAt: null,
          now,
        });
        return reply.code(201).send({ announcement });
      },
    );

    api.patch(
      '/api/v1/mod/announcements/:id',
      { schema: { params: numericIdParamsSchema, body: updateAnnouncementBodySchema } },
      async (request, reply) => {
        if (requireMod(request, reply) === null) return;
        if (!modStore.updateAnnouncement) {
          return reply
            .code(501)
            .send({ error: 'UNSUPPORTED', message: 'Announcement editing is unavailable.' });
        }
        const b = request.body;
        const announcement = await modStore.updateAnnouncement(request.params.id, {
          ...(b.title !== undefined ? { title: b.title } : {}),
          ...(b.content !== undefined ? { content: b.content } : {}),
          ...(b.scopeForumIds !== undefined ? { scopeForumIds: b.scopeForumIds } : {}),
          ...(b.displayOrder !== undefined ? { displayOrder: b.displayOrder } : {}),
        });
        if (!announcement) {
          return reply
            .code(404)
            .send({ error: 'ANNOUNCEMENT_NOT_FOUND', message: 'Announcement not found.' });
        }
        return { announcement };
      },
    );

    api.delete(
      '/api/v1/mod/announcements/:id',
      { schema: { params: numericIdParamsSchema } },
      async (request, reply) => {
        if (requireMod(request, reply) === null) return;
        const ok = await modStore.deleteAnnouncement(request.params.id);
        if (!ok) {
          return reply
            .code(404)
            .send({ error: 'ANNOUNCEMENT_NOT_FOUND', message: 'Announcement not found.' });
        }
        return { ok: true };
      },
    );

    api.post(
      '/api/v1/mod/tags',
      { schema: { body: createTagBodySchema } },
      async (request, reply) => {
        if (requireMod(request, reply) === null) return;
        const tag = await modStore.createTag({
          slug: request.body.slug.toLowerCase(),
          name: request.body.name,
          forumId: request.body.forumId,
          color: request.body.color,
          now: new Date(),
        });
        return reply.code(201).send({ tag });
      },
    );

    api.patch(
      '/api/v1/mod/tags/:id',
      { schema: { params: numericIdParamsSchema, body: updateTagBodySchema } },
      async (request, reply) => {
        if (requireMod(request, reply) === null) return;
        if (!modStore.updateTag) {
          return reply
            .code(501)
            .send({ error: 'UNSUPPORTED', message: 'Tag editing is unavailable.' });
        }
        const b = request.body;
        const tag = await modStore.updateTag(request.params.id, {
          ...(b.slug !== undefined ? { slug: b.slug.toLowerCase() } : {}),
          ...(b.name !== undefined ? { name: b.name } : {}),
          ...(b.forumId !== undefined ? { forumId: b.forumId } : {}),
          ...(b.color !== undefined ? { color: b.color } : {}),
        });
        if (!tag) {
          return reply.code(404).send({ error: 'TAG_NOT_FOUND', message: 'Tag not found.' });
        }
        return { tag };
      },
    );

    api.delete(
      '/api/v1/mod/tags/:id',
      { schema: { params: numericIdParamsSchema } },
      async (request, reply) => {
        if (requireMod(request, reply) === null) return;
        const ok = await modStore.deleteTag(request.params.id);
        if (!ok) {
          return reply.code(404).send({ error: 'TAG_NOT_FOUND', message: 'Tag not found.' });
        }
        return { ok: true };
      },
    );

    api.get('/api/v1/mod/filters', async (request, reply) => {
      if (requireMod(request, reply) === null) return;
      return { items: await modStore.listContentFilters() };
    });

    api.post(
      '/api/v1/mod/filters',
      { schema: { body: createFilterBodySchema } },
      async (request, reply) => {
        if (requireMod(request, reply) === null) return;
        const filter = await modStore.createContentFilter({
          pattern: request.body.pattern,
          matchType: request.body.matchType,
          action: request.body.action,
          replacement: request.body.replacement,
          isEnabled: request.body.isEnabled,
          now: new Date(),
        });
        return reply.code(201).send({ filter });
      },
    );

    api.patch(
      '/api/v1/mod/filters/:id',
      { schema: { params: numericIdParamsSchema, body: updateFilterBodySchema } },
      async (request, reply) => {
        if (requireMod(request, reply) === null) return;
        const body = request.body;
        const filter = await modStore.updateContentFilter(request.params.id, {
          ...(body.pattern !== undefined ? { pattern: body.pattern } : {}),
          ...(body.matchType !== undefined ? { matchType: body.matchType } : {}),
          ...(body.action !== undefined ? { action: body.action } : {}),
          ...(body.replacement !== undefined ? { replacement: body.replacement } : {}),
          ...(body.isEnabled !== undefined ? { isEnabled: body.isEnabled } : {}),
        });
        if (!filter) {
          return reply
            .code(404)
            .send({ error: 'FILTER_NOT_FOUND', message: 'Content filter not found.' });
        }
        return { filter };
      },
    );

    api.delete(
      '/api/v1/mod/filters/:id',
      { schema: { params: numericIdParamsSchema } },
      async (request, reply) => {
        if (requireMod(request, reply) === null) return;
        const ok = await modStore.deleteContentFilter(request.params.id);
        if (!ok) {
          return reply
            .code(404)
            .send({ error: 'FILTER_NOT_FOUND', message: 'Content filter not found.' });
        }
        return { ok: true };
      },
    );
  }

  // ---------- Diagnostics & Plugin Readiness (Unit 4.6) ----------
  api.get('/api/v1/admin/diagnostics', async (request, reply) => {
    const userId = requireUserId(request, reply);
    if (userId === null) return;
    if (!request.auth?.roleSlugs.includes('admin')) {
      return reply
        .code(403)
        .send({ error: 'FORBIDDEN', message: 'Administrator privileges are required.' });
    }

    const diag = kernel.getDiagnostics();
    const features = [
      {
        id: 'forum',
        label: 'Forum',
        ready: Boolean(forumService),
        pluginId: '@moiradi/plugin-forum',
        reason: forumService ? null : 'Forum service is not started.',
      },
      {
        id: 'search',
        label: 'Search',
        ready: Boolean(searchService),
        pluginId: '@moiradi/plugin-search',
        reason: searchService ? null : 'Search service is not configured.',
      },
      {
        id: 'attachments',
        label: 'Attachments',
        ready: Boolean(attachmentService),
        pluginId: '@moiradi/plugin-attachments',
        reason: attachmentService ? null : 'Attachment storage is not configured.',
      },
      {
        id: 'credits',
        label: 'Points & Rewards',
        ready: Boolean(creditService),
        pluginId: '@moiradi/plugin-credits',
        reason: creditService ? null : 'Points & rewards plugin is disabled or unconfigured.',
      },
      {
        id: 'notifications',
        label: 'Notifications',
        ready: Boolean(notificationService),
        pluginId: '@moiradi/plugin-notifications',
        reason: notificationService ? null : 'Notifications service is not started.',
      },
      {
        id: 'dm',
        label: 'Direct Messages',
        ready: Boolean(dmService),
        pluginId: '@moiradi/plugin-dm',
        reason: dmService ? null : 'Direct Messages is disabled or unconfigured.',
      },
      {
        id: 'moderation',
        label: 'Moderation & Tags',
        ready: Boolean(extra?.moderationStore),
        pluginId: '@moiradi/plugin-forum',
        reason: extra?.moderationStore ? null : 'Moderation store is not configured.',
      },
      {
        id: 'admin',
        label: 'Admin Panel',
        ready: Boolean(adminService),
        pluginId: '@moiradi/plugin-admin',
        reason: adminService ? null : 'Admin service is not started.',
      },
    ];

    const hasWarningsOrErrors = diag.plugins.some(
      (p) => p.warnings.length > 0 || p.errors.length > 0 || p.state !== 'active',
    );
    const allReady = features.every((f) => f.ready);

    return {
      status: allReady && !hasWarningsOrErrors ? 'healthy' : 'degraded',
      kernel: diag,
      features,
      themesCount: extra?.themeRegistry?.list().length ?? 0,
    };
  });

  // Structured 503 FEATURE_UNAVAILABLE fallbacks for unbooted optional subsystems
  const registerUnavailableFallback = (
    prefix: string,
    feature: string,
    pluginId: string,
    label: string,
  ): void => {
    const handler = async (_request: FastifyRequest, reply: FastifyReply) =>
      reply.code(503).send({
        error: 'FEATURE_UNAVAILABLE',
        feature,
        pluginId,
        message: `${label} is currently unavailable or not enabled on this server.`,
      });
    app.all(prefix, handler);
    app.all(`${prefix}/*`, handler);
  };

  if (!searchService) {
    registerUnavailableFallback('/api/v1/search', 'search', '@moiradi/plugin-search', 'Search');
  }
  if (!creditService) {
    registerUnavailableFallback(
      '/api/v1/credits',
      'credits',
      '@moiradi/plugin-credits',
      'Points & Rewards',
    );
  }
  if (!attachmentService) {
    registerUnavailableFallback(
      '/api/v1/attachments',
      'attachments',
      '@moiradi/plugin-attachments',
      'Attachments',
    );
  }
  if (!notificationService) {
    registerUnavailableFallback(
      '/api/v1/notifications',
      'notifications',
      '@moiradi/plugin-notifications',
      'Notifications',
    );
  }
  if (!dmService) {
    registerUnavailableFallback('/api/v1/dm', 'dm', '@moiradi/plugin-dm', 'Direct Messages');
  }
  if (!extra?.moderationStore) {
    registerUnavailableFallback(
      '/api/v1/mod',
      'moderation',
      '@moiradi/plugin-forum',
      'Moderation & Tags',
    );
  }
}
