import { type AnalyticsStore, type UserProfileStore, toUtcDayKey } from '@moiradi/db';
import {
  type PluginContext,
  type PluginRouteRequest,
  type PluginRouteResponse,
  z,
} from '@moiradi/plugin-sdk';
import { UserStatusSchema } from '@moiradi/shared';
import { type AdminActor, AdminError, type AdminService } from './index.js';

export const ADMIN_KERNEL_CONTROL_TOKEN = 'core.admin.kernelControl';
export const ADMIN_THEME_REGISTRY_TOKEN = 'core.admin.themeRegistry';
export const ADMIN_PAGEVIEW_TRACKER_TOKEN = 'core.admin.pageviewTracker';
export const ADMIN_USER_PROFILE_STORE_TOKEN = 'db.userProfileStore';
export const ADMIN_ANALYTICS_STORE_TOKEN = 'core.analytics.store';

export interface AdminKernelControlPort {
  getStatus(): unknown;
  getDiagnostics(): {
    readonly plugins: readonly {
      readonly state: string;
      readonly warnings: readonly unknown[];
      readonly errors: readonly unknown[];
    }[];
  };
  enablePlugin(pluginId: string): Promise<void>;
  disablePlugin(pluginId: string): Promise<void>;
  updatePluginSettings(pluginId: string, settings: Record<string, unknown>): void;
  hasService(token: string): boolean;
}

export interface AdminThemeRegistryPort {
  list(): readonly { readonly id: string; readonly status: string }[];
  get(id: string): unknown;
  activate(id: string): { readonly id: string };
  listCheckpoints(): readonly unknown[];
  createCheckpoint(reason: string): { readonly id: string };
  rollback(checkpointId: string): void;
}

export interface AdminPageviewBucket {
  readonly loggedIn: number;
  readonly anonymous: number;
  readonly crawlers: number;
}

export interface AdminPageviewTrackerPort {
  flushNow(): Promise<void>;
  getUnflushedBuckets(): ReadonlyMap<string, AdminPageviewBucket>;
  getTotalFallback(): number;
}

const positiveInt = z.coerce.number().int().positive();

const paginationQuerySchema = z.object({
  page: positiveInt.optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const forumIdParamsSchema = z.object({ forumId: positiveInt });
const adminSettingKeyParamsSchema = z.object({ key: z.string().min(1).max(128) });
const adminSettingBodySchema = z.object({ value: z.unknown() });
const adminUsersQuerySchema = paginationQuerySchema.extend({
  status: UserStatusSchema.optional(),
  q: z.string().max(128).optional(),
});
const adminUserIdParamsSchema = z.object({ userId: positiveInt });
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
const adminStatsQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(90).default(30),
});
const adminStatsExportQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(90).default(30),
  format: z.enum(['csv', 'json']).default('csv'),
});
const adminAuditQuerySchema = paginationQuerySchema.extend({
  action: z.string().max(64).optional(),
  actorUserId: positiveInt.optional(),
  targetType: z.string().max(32).optional(),
});
const adminPluginIdBodySchema = z.object({ pluginId: z.string().min(1).max(128) });
const adminPluginSettingsBodySchema = z.object({
  pluginId: z.string().min(1).max(128),
  settings: z.record(z.string(), z.unknown()),
});
const adminThemeIdParamsSchema = z.object({ themeId: z.string().min(1).max(128) });
const adminCheckpointIdParamsSchema = z.object({ checkpointId: z.string().min(1).max(128) });

function getActor(req: PluginRouteRequest): { actor: AdminActor } | { error: PluginRouteResponse } {
  if (req.auth.userId === null) {
    return {
      error: {
        status: 401,
        body: { error: 'UNAUTHENTICATED', message: 'Authentication required.' },
      },
    };
  }
  return {
    actor: {
      userId: req.auth.userId,
      isAdmin: req.auth.roleSlugs.includes('admin'),
      ...(req.ip !== undefined ? { ip: req.ip } : {}),
    },
  };
}

function requireAdminActor(
  req: PluginRouteRequest,
): { actor: AdminActor } | { error: PluginRouteResponse } {
  const res = getActor(req);
  if ('error' in res) return res;
  if (!res.actor.isAdmin) {
    return {
      error: {
        status: 403,
        body: { error: 'FORBIDDEN', message: 'Administrator privileges are required.' },
      },
    };
  }
  return res;
}

function mapAdminError(err: unknown): PluginRouteResponse {
  if (err instanceof AdminError) {
    return { status: err.statusCode, body: { error: err.code, message: err.message } };
  }
  throw err;
}

function validationError(message: string): PluginRouteResponse {
  return { status: 400, body: { error: 'VALIDATION_ERROR', message } };
}

export function registerAdminRoutes(
  ctx: PluginContext,
  deps: {
    readonly adminService: AdminService | undefined;
    readonly kernelControl: AdminKernelControlPort | undefined;
    readonly themeRegistry: AdminThemeRegistryPort | undefined;
    readonly pageviewTracker: AdminPageviewTrackerPort | undefined;
    readonly analyticsStore: AnalyticsStore | undefined;
    readonly userProfileStore: UserProfileStore | undefined;
  },
): void {
  const {
    adminService,
    kernelControl,
    themeRegistry,
    pageviewTracker,
    analyticsStore,
    userProfileStore,
  } = deps;

  // ---------- Diagnostics & Plugin Readiness (always mounted when kernelControl is present) ----------
  if (kernelControl) {
    ctx.routes.get('/admin/diagnostics', async (req) => {
      const auth = requireAdminActor(req);
      if ('error' in auth) return auth.error;

      const diag = kernelControl.getDiagnostics();
      const hasForum = kernelControl.hasService('forum.service');
      const hasSearch = kernelControl.hasService('search.service');
      const hasAttachments = kernelControl.hasService('attachments.service');
      const hasCredits = kernelControl.hasService('credit.service');
      const hasNotifs = kernelControl.hasService('notifications.service');
      const hasDm = kernelControl.hasService('dm.service');
      const hasMod = kernelControl.hasService('db.moderationStore');

      const features = [
        {
          id: 'forum',
          label: 'Forum',
          ready: hasForum,
          pluginId: '@moiradi/plugin-forum',
          reason: hasForum ? null : 'Forum service is not started.',
        },
        {
          id: 'search',
          label: 'Search',
          ready: hasSearch,
          pluginId: '@moiradi/plugin-search',
          reason: hasSearch ? null : 'Search service is not configured.',
        },
        {
          id: 'attachments',
          label: 'Attachments',
          ready: hasAttachments,
          pluginId: '@moiradi/plugin-attachments',
          reason: hasAttachments ? null : 'Attachment storage is not configured.',
        },
        {
          id: 'credits',
          label: 'Points & Rewards',
          ready: hasCredits,
          pluginId: '@moiradi/plugin-credits',
          reason: hasCredits ? null : 'Points & rewards plugin is disabled or unconfigured.',
        },
        {
          id: 'notifications',
          label: 'Notifications',
          ready: hasNotifs,
          pluginId: '@moiradi/plugin-notifications',
          reason: hasNotifs ? null : 'Notifications service is not started.',
        },
        {
          id: 'dm',
          label: 'Direct Messages',
          ready: hasDm,
          pluginId: '@moiradi/plugin-dm',
          reason: hasDm ? null : 'Direct Messages is disabled or unconfigured.',
        },
        {
          id: 'moderation',
          label: 'Moderation & Tags',
          ready: hasMod,
          pluginId: '@moiradi/plugin-forum',
          reason: hasMod ? null : 'Moderation store is not configured.',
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
        status: 200,
        body: {
          status: allReady && !hasWarningsOrErrors ? 'healthy' : 'degraded',
          kernel: diag,
          features,
          themesCount: themeRegistry?.list().length ?? 0,
        },
      };
    });
  }

  if (!adminService) return;

  ctx.routes.get('/admin/settings', async (req) => {
    const auth = getActor(req);
    if ('error' in auth) return auth.error;
    try {
      return { status: 200, body: { settings: await adminService.listSettings(auth.actor) } };
    } catch (err) {
      return mapAdminError(err);
    }
  });

  ctx.routes.put('/admin/settings/:key', async (req) => {
    const auth = getActor(req);
    if ('error' in auth) return auth.error;
    const parsedParams = adminSettingKeyParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid setting key');
    }
    const parsedBody = adminSettingBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return validationError(parsedBody.error.issues[0]?.message ?? 'Invalid setting body');
    }
    try {
      const setting = await adminService.updateSetting(
        auth.actor,
        parsedParams.data.key,
        parsedBody.data.value,
      );
      return { status: 200, body: { setting } };
    } catch (err) {
      return mapAdminError(err);
    }
  });

  ctx.routes.get('/admin/users', async (req) => {
    const auth = getActor(req);
    if ('error' in auth) return auth.error;
    const parsed = adminUsersQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return validationError(parsed.error.issues[0]?.message ?? 'Invalid query');
    }
    try {
      const result = await adminService.listUsers(auth.actor, {
        ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
        ...(parsed.data.q !== undefined ? { query: parsed.data.q } : {}),
        ...(parsed.data.page !== undefined ? { page: parsed.data.page } : {}),
        ...(parsed.data.pageSize !== undefined ? { pageSize: parsed.data.pageSize } : {}),
      });
      return { status: 200, body: result };
    } catch (err) {
      return mapAdminError(err);
    }
  });

  ctx.routes.patch('/admin/users/:userId/status', async (req) => {
    const auth = getActor(req);
    if ('error' in auth) return auth.error;
    const parsedParams = adminUserIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid user id');
    }
    const parsedBody = adminUserStatusBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return validationError(parsedBody.error.issues[0]?.message ?? 'Invalid status body');
    }
    try {
      const result = await adminService.updateUserStatus(
        auth.actor,
        parsedParams.data.userId,
        parsedBody.data.status,
        parsedBody.data.reason,
      );
      return { status: 200, body: result };
    } catch (err) {
      return mapAdminError(err);
    }
  });

  ctx.routes.patch('/admin/users/:userId/role', async (req) => {
    const auth = getActor(req);
    if ('error' in auth) return auth.error;
    const parsedParams = adminUserIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid user id');
    }
    const parsedBody = adminUserRoleBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return validationError(parsedBody.error.issues[0]?.message ?? 'Invalid role body');
    }
    try {
      const result = await adminService.setUserRole(
        auth.actor,
        parsedParams.data.userId,
        parsedBody.data.roleSlug,
      );
      return { status: 200, body: result };
    } catch (err) {
      return mapAdminError(err);
    }
  });

  ctx.routes.post('/admin/forums', async (req) => {
    const auth = getActor(req);
    if ('error' in auth) return auth.error;
    const parsed = adminCreateForumBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return validationError(parsed.error.issues[0]?.message ?? 'Invalid forum payload');
    }
    try {
      const forum = await adminService.createForum(auth.actor, {
        parentId: parsed.data.parentId,
        isCategory: parsed.data.isCategory,
        name: parsed.data.name,
        slug: parsed.data.slug.toLowerCase(),
        description: parsed.data.description,
        visibility: parsed.data.visibility,
        displayOrder: parsed.data.displayOrder,
      });
      return { status: 201, body: { forum } };
    } catch (err) {
      return mapAdminError(err);
    }
  });

  ctx.routes.patch('/admin/forums/:forumId', async (req) => {
    const auth = getActor(req);
    if ('error' in auth) return auth.error;
    const parsedParams = forumIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid forum id');
    }
    const parsedBody = adminUpdateForumBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return validationError(parsedBody.error.issues[0]?.message ?? 'Invalid forum patch');
    }
    try {
      const b = parsedBody.data;
      const forum = await adminService.updateForum(auth.actor, parsedParams.data.forumId, {
        ...(b.parentId !== undefined ? { parentId: b.parentId } : {}),
        ...(b.isCategory !== undefined ? { isCategory: b.isCategory } : {}),
        ...(b.name !== undefined ? { name: b.name } : {}),
        ...(b.slug !== undefined ? { slug: b.slug.toLowerCase() } : {}),
        ...(b.description !== undefined ? { description: b.description } : {}),
        ...(b.visibility !== undefined ? { visibility: b.visibility } : {}),
        ...(b.displayOrder !== undefined ? { displayOrder: b.displayOrder } : {}),
      });
      return { status: 200, body: { forum } };
    } catch (err) {
      return mapAdminError(err);
    }
  });

  const buildAdminStatsPayload = async (actor: AdminActor, days: number) => {
    if (pageviewTracker) {
      await pageviewTracker.flushNow();
    }
    const now = new Date();
    const [base, persistedPv, persistedTotalPv, topSearches, communityHealth] = await Promise.all([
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
    ]);

    const mergedPv = new Map<string, { loggedIn: number; anonymous: number; crawlers: number }>();
    for (const row of persistedPv) {
      mergedPv.set(row.date, {
        loggedIn: row.loggedIn,
        anonymous: row.anonymous,
        crawlers: row.crawlers,
      });
    }
    let unflushedTotal = 0;
    if (pageviewTracker) {
      for (const [date, b] of pageviewTracker.getUnflushedBuckets().entries()) {
        const cur = mergedPv.get(date) ?? { loggedIn: 0, anonymous: 0, crawlers: 0 };
        cur.loggedIn += b.loggedIn;
        cur.anonymous += b.anonymous;
        cur.crawlers += b.crawlers;
        mergedPv.set(date, cur);
        unflushedTotal += b.loggedIn + b.anonymous + b.crawlers;
      }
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
    const totalPv = analyticsStore
      ? persistedTotalPv + unflushedTotal
      : (pageviewTracker?.getTotalFallback() ?? 0);

    return {
      days,
      pageviews: pageviewsSeries,
      daily:
        base?.daily ?? dayKeys.map((date) => ({ date, newUsers: 0, newTopics: 0, newPosts: 0 })),
      metrics: {
        pageviews: { today: pvToday, last7d: pv7d, last30d: pv30d, total: totalPv },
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

  ctx.routes.get('/admin/stats', async (req) => {
    const auth = getActor(req);
    if ('error' in auth) return auth.error;
    const parsed = adminStatsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return validationError(parsed.error.issues[0]?.message ?? 'Invalid stats query');
    }
    try {
      return { status: 200, body: await buildAdminStatsPayload(auth.actor, parsed.data.days) };
    } catch (err) {
      return mapAdminError(err);
    }
  });

  ctx.routes.get('/admin/stats/export', async (req) => {
    const auth = getActor(req);
    if ('error' in auth) return auth.error;
    const parsed = adminStatsExportQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return validationError(parsed.error.issues[0]?.message ?? 'Invalid export query');
    }
    try {
      const payload = await buildAdminStatsPayload(auth.actor, parsed.data.days);
      if (parsed.data.format === 'json') {
        return {
          status: 200,
          rawBody: JSON.stringify(payload, null, 2),
          contentType: 'application/json; charset=utf-8',
          headers: {
            'Content-Disposition': `attachment; filename="moiradi-stats-${payload.days}d.json"`,
          },
        };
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
      return {
        status: 200,
        rawBody: lines.join('\n'),
        contentType: 'text/csv; charset=utf-8',
        headers: {
          'Content-Disposition': `attachment; filename="moiradi-stats-${payload.days}d.csv"`,
        },
      };
    } catch (err) {
      return mapAdminError(err);
    }
  });

  ctx.routes.get('/admin/audit-logs', async (req) => {
    const auth = getActor(req);
    if ('error' in auth) return auth.error;
    const parsed = adminAuditQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return validationError(parsed.error.issues[0]?.message ?? 'Invalid audit query');
    }
    try {
      const result = await adminService.listAuditLogs(auth.actor, {
        ...(parsed.data.action !== undefined ? { action: parsed.data.action } : {}),
        ...(parsed.data.actorUserId !== undefined ? { actorUserId: parsed.data.actorUserId } : {}),
        ...(parsed.data.targetType !== undefined ? { targetType: parsed.data.targetType } : {}),
        ...(parsed.data.page !== undefined ? { page: parsed.data.page } : {}),
        ...(parsed.data.pageSize !== undefined ? { pageSize: parsed.data.pageSize } : {}),
      });
      if (!userProfileStore || result.items.length === 0) {
        return { status: 200, body: result };
      }
      const userIds = new Set<number>();
      for (const item of result.items) {
        if (item.actorUserId !== null) userIds.add(item.actorUserId);
        if (item.targetType === 'user') {
          const tid = Number.parseInt(item.targetId, 10);
          if (Number.isFinite(tid) && tid > 0) userIds.add(tid);
        }
      }
      const profiles = await userProfileStore.findPublicProfilesByIds([...userIds]);
      return {
        status: 200,
        body: {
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
        },
      };
    } catch (err) {
      return mapAdminError(err);
    }
  });

  if (kernelControl) {
    ctx.routes.get('/admin/plugins', async (req) => {
      const auth = requireAdminActor(req);
      if ('error' in auth) return auth.error;
      return { status: 200, body: { kernel: kernelControl.getStatus() } };
    });

    ctx.routes.post('/admin/plugins/enable', async (req) => {
      const auth = requireAdminActor(req);
      if ('error' in auth) return auth.error;
      const parsed = adminPluginIdBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return validationError(parsed.error.issues[0]?.message ?? 'Invalid pluginId');
      }
      try {
        await kernelControl.enablePlugin(parsed.data.pluginId);
        await adminService.recordAudit({
          actorUserId: auth.actor.userId,
          action: 'plugin.enable',
          targetType: 'plugin',
          targetId: parsed.data.pluginId,
          ...(auth.actor.ip !== undefined ? { ip: auth.actor.ip } : {}),
        });
        return { status: 200, body: { ok: true, kernel: kernelControl.getStatus() } };
      } catch (err) {
        return mapAdminError(err);
      }
    });

    ctx.routes.post('/admin/plugins/disable', async (req) => {
      const auth = requireAdminActor(req);
      if ('error' in auth) return auth.error;
      const parsed = adminPluginIdBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return validationError(parsed.error.issues[0]?.message ?? 'Invalid pluginId');
      }
      try {
        await kernelControl.disablePlugin(parsed.data.pluginId);
        await adminService.recordAudit({
          actorUserId: auth.actor.userId,
          action: 'plugin.disable',
          targetType: 'plugin',
          targetId: parsed.data.pluginId,
          ...(auth.actor.ip !== undefined ? { ip: auth.actor.ip } : {}),
        });
        return { status: 200, body: { ok: true, kernel: kernelControl.getStatus() } };
      } catch (err) {
        return mapAdminError(err);
      }
    });

    ctx.routes.patch('/admin/plugins/settings', async (req) => {
      const auth = requireAdminActor(req);
      if ('error' in auth) return auth.error;
      const parsed = adminPluginSettingsBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return validationError(parsed.error.issues[0]?.message ?? 'Invalid plugin settings');
      }
      try {
        kernelControl.updatePluginSettings(parsed.data.pluginId, parsed.data.settings);
        await adminService.recordAudit({
          actorUserId: auth.actor.userId,
          action: 'plugin.settings_update',
          targetType: 'plugin',
          targetId: parsed.data.pluginId,
          ...(auth.actor.ip !== undefined ? { ip: auth.actor.ip } : {}),
        });
        return { status: 200, body: { ok: true, kernel: kernelControl.getStatus() } };
      } catch (err) {
        return mapAdminError(err);
      }
    });
  }

  if (themeRegistry) {
    ctx.routes.get('/admin/themes', async (req) => {
      const auth = requireAdminActor(req);
      if ('error' in auth) return auth.error;
      return {
        status: 200,
        body: { themes: themeRegistry.list(), checkpoints: themeRegistry.listCheckpoints() },
      };
    });

    ctx.routes.post('/admin/themes/checkpoints', async (req) => {
      const auth = requireAdminActor(req);
      if ('error' in auth) return auth.error;
      const checkpoint = themeRegistry.createCheckpoint('Manual admin checkpoint');
      await adminService.recordAudit({
        actorUserId: auth.actor.userId,
        action: 'theme.checkpoint',
        targetType: 'theme',
        targetId: checkpoint.id,
        ...(auth.actor.ip !== undefined ? { ip: auth.actor.ip } : {}),
      });
      return { status: 201, body: { checkpoint } };
    });

    ctx.routes.post('/admin/themes/checkpoints/:checkpointId/rollback', async (req) => {
      const auth = requireAdminActor(req);
      if ('error' in auth) return auth.error;
      const parsedParams = adminCheckpointIdParamsSchema.safeParse(req.params);
      if (!parsedParams.success) {
        return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid checkpoint id');
      }
      try {
        themeRegistry.rollback(parsedParams.data.checkpointId);
      } catch (err) {
        return {
          status: 404,
          body: {
            error: 'CHECKPOINT_NOT_FOUND',
            message: err instanceof Error ? err.message : 'Checkpoint not found.',
          },
        };
      }
      await adminService.recordAudit({
        actorUserId: auth.actor.userId,
        action: 'theme.rollback',
        targetType: 'theme',
        targetId: parsedParams.data.checkpointId,
        ...(auth.actor.ip !== undefined ? { ip: auth.actor.ip } : {}),
      });
      return { status: 200, body: { ok: true, themes: themeRegistry.list() } };
    });

    ctx.routes.post('/admin/themes/:themeId/activate', async (req) => {
      const auth = requireAdminActor(req);
      if ('error' in auth) return auth.error;
      const parsedParams = adminThemeIdParamsSchema.safeParse(req.params);
      if (!parsedParams.success) {
        return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid theme id');
      }
      if (!themeRegistry.get(parsedParams.data.themeId)) {
        return { status: 404, body: { error: 'THEME_NOT_FOUND', message: 'Theme not found.' } };
      }
      const activated = themeRegistry.activate(parsedParams.data.themeId);
      await adminService.recordAudit({
        actorUserId: auth.actor.userId,
        action: 'theme.activate',
        targetType: 'theme',
        targetId: activated.id,
        ...(auth.actor.ip !== undefined ? { ip: auth.actor.ip } : {}),
      });
      return { status: 200, body: { ok: true, theme: activated } };
    });
  }
}
