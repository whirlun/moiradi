import type { AdminStore, AdminUserSummary, AuditLogRecord, SiteSettingRecord } from '@moiradi/db';
import { MoiradiKernel } from '@moiradi/kernel';
import { definePlugin } from '@moiradi/plugin-sdk';
import type { UserStatus } from '@moiradi/shared';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_SERVICE_TOKEN,
  ADMIN_STORE_TOKEN,
  AdminError,
  type AdminService,
  coreAdminPlugin,
} from './index.js';

describe('@moiradi/plugin-admin', () => {
  it('enforces admin RBAC, prevents self-ban, persists settings, and records immutable audit logs', async () => {
    const settings = new Map<string, SiteSettingRecord>();
    const logs: AuditLogRecord[] = [];
    const users: {
      id: number;
      username: string;
      email: string | null;
      status: UserStatus;
      createdAt: Date;
    }[] = [
      {
        id: 1,
        username: 'alice',
        email: 'alice@example.com',
        status: 'active',
        createdAt: new Date(),
      },
      { id: 2, username: 'bob', email: 'bob@example.com', status: 'active', createdAt: new Date() },
    ];

    const store: AdminStore = {
      async getSetting(key) {
        return settings.get(key) ?? null;
      },
      async listSettings() {
        return [...settings.values()];
      },
      async upsertSetting(key, valueJson, updatedAt) {
        const rec: SiteSettingRecord = { key, valueJson, updatedAt };
        settings.set(key, rec);
        return rec;
      },
      async appendAuditLog(input) {
        const rec: AuditLogRecord = {
          id: logs.length + 1,
          actorUserId: input.actorUserId,
          action: input.action,
          targetType: input.targetType,
          targetId: input.targetId,
          ip: input.ip ?? '',
          metadataJson: input.metadataJson ?? {},
          createdAt: input.createdAt,
        };
        logs.push(rec);
        return rec;
      },
      async listAuditLogs(input) {
        const filtered = logs.filter(
          (l) =>
            (!input.action || l.action === input.action) &&
            (input.actorUserId === undefined || l.actorUserId === input.actorUserId) &&
            (!input.targetType || l.targetType === input.targetType),
        );
        return {
          items: filtered,
          total: filtered.length,
          page: input.page,
          pageSize: input.pageSize,
        };
      },
      async listUsers(input) {
        const filtered: AdminUserSummary[] = users.filter(
          (u) =>
            (!input.status || u.status === input.status) &&
            (!input.query || u.username.includes(input.query)),
        );
        return {
          items: filtered,
          total: filtered.length,
          page: input.page,
          pageSize: input.pageSize,
        };
      },
      async updateUserStatus(userId, status) {
        const u = users.find((x) => x.id === userId);
        if (!u) return false;
        u.status = status;
        return true;
      },
    };

    const kernel = new MoiradiKernel();
    kernel.registerPlugin(
      definePlugin({
        manifest: { id: '@test/admin-store', name: 'Test Admin Store', version: '0.1.0', ring: 1 },
        register(ctx) {
          ctx.services.provide(ADMIN_STORE_TOKEN, store);
        },
      }),
    );
    kernel.registerPlugin(coreAdminPlugin);
    await kernel.start();

    const admin = kernel.getService<AdminService>(ADMIN_SERVICE_TOKEN);
    const nonAdmin = { userId: 2, isAdmin: false };
    const superAdmin = { userId: 1, isAdmin: true, ip: '127.0.0.1' };

    await expect(admin.listSettings(nonAdmin)).rejects.toBeInstanceOf(AdminError);
    await expect(admin.updateUserStatus(superAdmin, 1, 'banned')).rejects.toBeInstanceOf(
      AdminError,
    );

    await admin.updateSetting(superAdmin, 'site.name', 'Moiradi Community');
    const allSettings = await admin.listSettings(superAdmin);
    expect(allSettings[0]?.valueJson).toBe('Moiradi Community');

    await admin.updateUserStatus(superAdmin, 2, 'suspended', 'Spam');
    const bannedUsers = await admin.listUsers(superAdmin, { status: 'suspended' });
    expect(bannedUsers.items).toHaveLength(1);
    expect(bannedUsers.items[0]?.username).toBe('bob');

    const audit = await admin.listAuditLogs(superAdmin);
    expect(audit.total).toBe(2);
    expect(audit.items.map((l) => l.action)).toEqual(['setting.update', 'user.status_change']);
  });
});
