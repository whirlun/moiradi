import type {
  AdminDashboardStats,
  AdminStore,
  AdminUserSummary,
  AnalyticsStore,
  AuditLogRecord,
  CreateForumInput,
  ForumRecord,
  SiteSettingRecord,
  UpdateForumInput,
  UserProfileStore,
} from '@moiradi/db';
import { type PluginContext, definePlugin } from '@moiradi/plugin-sdk';
import { MoiradiError, type UserStatus } from '@moiradi/shared';
import {
  ADMIN_ANALYTICS_STORE_TOKEN,
  ADMIN_KERNEL_CONTROL_TOKEN,
  ADMIN_PAGEVIEW_TRACKER_TOKEN,
  ADMIN_THEME_REGISTRY_TOKEN,
  ADMIN_USER_PROFILE_STORE_TOKEN,
  type AdminKernelControlPort,
  type AdminPageviewTrackerPort,
  type AdminThemeRegistryPort,
  registerAdminRoutes,
} from './admin-routes.js';

export const ADMIN_STORE_TOKEN = 'db.adminStore';
export const ADMIN_SERVICE_TOKEN = 'admin.service';

export class AdminError extends MoiradiError {
  constructor(code: string, message: string, statusCode = 400) {
    super(code, message, statusCode);
    this.name = 'AdminError';
  }
}

export interface AdminActor {
  readonly userId: number;
  readonly isAdmin: boolean;
  readonly ip?: string;
}

export interface AdminService {
  listSettings(actor: AdminActor): Promise<readonly SiteSettingRecord[]>;
  updateSetting(actor: AdminActor, key: string, valueJson: unknown): Promise<SiteSettingRecord>;
  listUsers(
    actor: AdminActor,
    query?: {
      readonly status?: UserStatus;
      readonly query?: string;
      readonly page?: number;
      readonly pageSize?: number;
    },
  ): Promise<{
    readonly items: readonly AdminUserSummary[];
    readonly total: number;
    readonly page: number;
    readonly pageSize: number;
  }>;
  updateUserStatus(
    actor: AdminActor,
    targetUserId: number,
    status: UserStatus,
    reason?: string,
  ): Promise<{ readonly ok: boolean }>;
  setUserRole(
    actor: AdminActor,
    targetUserId: number,
    roleSlug: 'admin' | 'moderator' | 'member',
  ): Promise<{ readonly ok: boolean }>;
  createForum(actor: AdminActor, input: Omit<CreateForumInput, 'now'>): Promise<ForumRecord>;
  updateForum(
    actor: AdminActor,
    forumId: number,
    input: Omit<UpdateForumInput, 'now'>,
  ): Promise<ForumRecord>;
  listAuditLogs(
    actor: AdminActor,
    query?: {
      readonly action?: string;
      readonly actorUserId?: number;
      readonly targetType?: string;
      readonly page?: number;
      readonly pageSize?: number;
    },
  ): Promise<{
    readonly items: readonly AuditLogRecord[];
    readonly total: number;
    readonly page: number;
    readonly pageSize: number;
  }>;
  getDashboardStats(actor: AdminActor, days?: number): Promise<AdminDashboardStats | null>;
  recordAudit(input: {
    readonly actorUserId: number | null;
    readonly action: string;
    readonly targetType: string;
    readonly targetId: string;
    readonly ip?: string;
    readonly metadataJson?: Record<string, unknown>;
  }): Promise<AuditLogRecord>;
}

function assertAdmin(actor: AdminActor): void {
  if (!actor.isAdmin) {
    throw new AdminError('FORBIDDEN', 'Administrator privileges are required.', 403);
  }
}

export function createAdminService(store: AdminStore, ctx: PluginContext): AdminService {
  return {
    async listSettings(actor) {
      assertAdmin(actor);
      return store.listSettings();
    },

    async updateSetting(actor, key, valueJson) {
      assertAdmin(actor);
      const cleanKey = key.trim();
      if (!/^[a-z0-9._-]{1,128}$/i.test(cleanKey)) {
        throw new AdminError('INVALID_SETTING_KEY', 'Invalid setting key.', 400);
      }
      const now = new Date();
      const previous = await store.getSetting(cleanKey);
      const record = await store.upsertSetting(cleanKey, valueJson, now);
      await store.appendAuditLog({
        actorUserId: actor.userId,
        action: 'setting.update',
        targetType: 'setting',
        targetId: cleanKey,
        ...(actor.ip !== undefined ? { ip: actor.ip } : {}),
        metadataJson: {
          key: cleanKey,
          ...(previous !== null ? { previousValue: previous.valueJson } : {}),
          value: valueJson,
        },
        createdAt: now,
      });
      await ctx.events.emit('admin.setting.updated', {
        actorUserId: actor.userId,
        key: cleanKey,
        valueJson,
      });
      return record;
    },

    async listUsers(actor, query = {}) {
      assertAdmin(actor);
      const page = Math.max(1, Math.trunc(query.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Math.trunc(query.pageSize ?? 20)));
      return store.listUsers({
        ...(query.status !== undefined ? { status: query.status } : {}),
        ...(query.query?.trim() ? { query: query.query.trim() } : {}),
        page,
        pageSize,
      });
    },

    async updateUserStatus(actor, targetUserId, status, reason) {
      assertAdmin(actor);
      if (
        actor.userId === targetUserId &&
        (status === 'banned' || status === 'suspended' || status === 'deleted')
      ) {
        throw new AdminError(
          'CANNOT_RESTRICT_SELF',
          'You cannot ban or suspend your own account.',
          400,
        );
      }
      const now = new Date();
      const updated = await store.updateUserStatus(targetUserId, status, now);
      if (!updated) {
        throw new AdminError('USER_NOT_FOUND', `User #${targetUserId} not found.`, 404);
      }
      await store.appendAuditLog({
        actorUserId: actor.userId,
        action: 'user.status_change',
        targetType: 'user',
        targetId: String(targetUserId),
        ...(actor.ip !== undefined ? { ip: actor.ip } : {}),
        metadataJson: { status, ...(reason ? { reason } : {}) },
        createdAt: now,
      });
      await ctx.events.emit('admin.user.status_changed', {
        actorUserId: actor.userId,
        targetUserId,
        status,
      });
      return { ok: true };
    },

    async setUserRole(actor, targetUserId, roleSlug) {
      assertAdmin(actor);
      if (actor.userId === targetUserId && roleSlug !== 'admin') {
        throw new AdminError(
          'CANNOT_DEMOTE_SELF',
          'You cannot remove your own administrator role.',
          400,
        );
      }
      if (!store.setUserRole) {
        throw new AdminError('UNSUPPORTED', 'Role management is unavailable.', 501);
      }
      const now = new Date();
      const updated = await store.setUserRole(targetUserId, roleSlug, now);
      if (!updated) {
        throw new AdminError('ROLE_UPDATE_FAILED', 'Unable to update member role.', 404);
      }
      await store.appendAuditLog({
        actorUserId: actor.userId,
        action: 'user.role_change',
        targetType: 'user',
        targetId: String(targetUserId),
        ...(actor.ip !== undefined ? { ip: actor.ip } : {}),
        metadataJson: { roleSlug },
        createdAt: now,
      });
      return { ok: true };
    },

    async createForum(actor, input) {
      assertAdmin(actor);
      if (!store.createForum) {
        throw new AdminError('UNSUPPORTED', 'Board management is unavailable.', 501);
      }
      const now = new Date();
      const created = await store.createForum({ ...input, now });
      await store.appendAuditLog({
        actorUserId: actor.userId,
        action: 'board.create',
        targetType: 'board',
        targetId: String(created.id),
        ...(actor.ip !== undefined ? { ip: actor.ip } : {}),
        metadataJson: { name: created.name, isCategory: created.isCategory },
        createdAt: now,
      });
      return created;
    },

    async updateForum(actor, forumId, input) {
      assertAdmin(actor);
      if (!store.updateForum) {
        throw new AdminError('UNSUPPORTED', 'Board management is unavailable.', 501);
      }
      if (input.parentId !== undefined && input.parentId === forumId) {
        throw new AdminError('INVALID_PARENT', 'A board cannot be its own parent.', 400);
      }
      const now = new Date();
      const updated = await store.updateForum(forumId, { ...input, now });
      if (!updated) {
        throw new AdminError('BOARD_NOT_FOUND', `Board #${forumId} not found.`, 404);
      }
      await store.appendAuditLog({
        actorUserId: actor.userId,
        action: 'board.update',
        targetType: 'board',
        targetId: String(forumId),
        ...(actor.ip !== undefined ? { ip: actor.ip } : {}),
        metadataJson: {
          name: updated.name,
          slug: updated.slug,
          visibility: updated.visibility,
          parentId: updated.parentId,
        },
        createdAt: now,
      });
      return updated;
    },

    async listAuditLogs(actor, query = {}) {
      assertAdmin(actor);
      const page = Math.max(1, Math.trunc(query.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Math.trunc(query.pageSize ?? 20)));
      return store.listAuditLogs({
        ...(query.action ? { action: query.action } : {}),
        ...(query.actorUserId !== undefined ? { actorUserId: query.actorUserId } : {}),
        ...(query.targetType ? { targetType: query.targetType } : {}),
        page,
        pageSize,
      });
    },

    async getDashboardStats(actor, days = 30) {
      assertAdmin(actor);
      if (!store.getDashboardStats) return null;
      return store.getDashboardStats(days, new Date());
    },

    async recordAudit(input) {
      return store.appendAuditLog({
        ...input,
        createdAt: new Date(),
      });
    },
  };
}

export const coreAdminPlugin = definePlugin({
  manifest: {
    id: '@moiradi/plugin-admin',
    name: 'Moiradi Core Admin',
    version: '0.1.0',
    routeScope: 'core',
  },
  boot(ctx: PluginContext) {
    let service: AdminService | undefined;
    if (ctx.services.has(ADMIN_STORE_TOKEN)) {
      const store = ctx.services.get<AdminStore>(ADMIN_STORE_TOKEN);
      service = createAdminService(store, ctx);
      ctx.services.provide(ADMIN_SERVICE_TOKEN, service);
    } else {
      ctx.logger.warn('AdminStore not provided; skipping AdminService registration');
    }

    registerAdminRoutes(ctx, {
      adminService: service,
      kernelControl: ctx.services.has(ADMIN_KERNEL_CONTROL_TOKEN)
        ? ctx.services.get<AdminKernelControlPort>(ADMIN_KERNEL_CONTROL_TOKEN)
        : undefined,
      themeRegistry: ctx.services.has(ADMIN_THEME_REGISTRY_TOKEN)
        ? ctx.services.get<AdminThemeRegistryPort>(ADMIN_THEME_REGISTRY_TOKEN)
        : undefined,
      pageviewTracker: ctx.services.has(ADMIN_PAGEVIEW_TRACKER_TOKEN)
        ? ctx.services.get<AdminPageviewTrackerPort>(ADMIN_PAGEVIEW_TRACKER_TOKEN)
        : undefined,
      analyticsStore: ctx.services.has(ADMIN_ANALYTICS_STORE_TOKEN)
        ? ctx.services.get<AnalyticsStore>(ADMIN_ANALYTICS_STORE_TOKEN)
        : undefined,
      userProfileStore: ctx.services.has(ADMIN_USER_PROFILE_STORE_TOKEN)
        ? ctx.services.get<UserProfileStore>(ADMIN_USER_PROFILE_STORE_TOKEN)
        : undefined,
    });

    ctx.logger.info('Core Admin plugin booted');
  },
});

export * from './admin-routes.js';
export default coreAdminPlugin;
