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
  decodeBase64Strict,
} from '@moiradi/plugin-attachments';
import { CREDIT_SERVICE_TOKEN, CreditError, type CreditService } from '@moiradi/plugin-credits';
import { DM_SERVICE_TOKEN, type DmService } from '@moiradi/plugin-dm';
import { FORUM_SERVICE_TOKEN, type ForumService } from '@moiradi/plugin-forum';
import {
  NOTIFICATION_SERVICE_TOKEN,
  type NotificationService,
} from '@moiradi/plugin-notifications';
import { SEARCH_SERVICE_TOKEN, SearchError, type SearchService } from '@moiradi/plugin-search';
import { UserStatusSchema } from '@moiradi/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

const positiveInt = z.coerce.number().int().positive();

const paginationQuerySchema = z.object({
  page: positiveInt.optional(),
  pageSize: positiveInt.max(100).optional(),
});

const forumIdParamsSchema = z.object({ forumId: positiveInt });

const updateAppearanceBodySchema = z.object({
  desktopThemeId: z.string().min(1).max(128).nullable().optional(),
  mobileThemeId: z.string().min(1).max(128).nullable().optional(),
  colorScheme: z.string().min(1).max(64).nullable().optional(),
  renderMode: z.enum(['site-default', 'all-native', 'all-classic', 'hybrid']).optional(),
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

function requireUserId(request: FastifyRequest, reply: FastifyReply): number | null {
  if (!request.auth || request.auth.userId === null) {
    reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Authentication required.' });
    return null;
  }
  return request.auth.userId;
}

function sendDomainError(reply: FastifyReply, err: unknown) {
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

  // ---------- Forum, Content, Search, Credits, Attachments, Notifications & DM APIs (migrated to Ring-1 ctx.routes in Units 6.2–6.5) ----------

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

  // ---------- Member Profile & Settings API ----------
  if (extra?.userProfileStore) {
    const profileStore = extra.userProfileStore;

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
            const data = decodeBase64Strict(
              request.body.contentBase64,
              attachmentService.maxFileSizeBytes,
            );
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
