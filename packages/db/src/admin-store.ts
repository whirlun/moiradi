import type { UserStatus } from '@moiradi/shared';
import type { DbHandle } from './client.js';
import { createMysqlAdminStore } from './dialects/mysql/admin-store.js';
import { createPostgresAdminStore } from './dialects/postgres/admin-store.js';

export interface SiteSettingRecord {
  readonly key: string;
  readonly valueJson: unknown;
  readonly updatedAt: Date;
}

export interface AuditLogRecord {
  readonly id: number;
  readonly actorUserId: number | null;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string;
  readonly ip: string;
  readonly metadataJson: Record<string, unknown>;
  readonly createdAt: Date;
}

export interface AppendAuditLogInput {
  readonly actorUserId: number | null;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string;
  readonly ip?: string;
  readonly metadataJson?: Record<string, unknown>;
  readonly createdAt: Date;
}

export interface ListAuditLogsInput {
  readonly action?: string;
  readonly actorUserId?: number;
  readonly targetType?: string;
  readonly page: number;
  readonly pageSize: number;
}

export interface AdminUserSummary {
  readonly id: number;
  readonly username: string;
  readonly email: string | null;
  readonly status: UserStatus;
  readonly createdAt: Date;
}

export interface ListUsersInput {
  readonly status?: UserStatus;
  readonly query?: string;
  readonly page: number;
  readonly pageSize: number;
}

export interface AdminStore {
  getSetting(key: string): Promise<SiteSettingRecord | null>;
  listSettings(): Promise<readonly SiteSettingRecord[]>;
  upsertSetting(key: string, valueJson: unknown, updatedAt: Date): Promise<SiteSettingRecord>;
  appendAuditLog(input: AppendAuditLogInput): Promise<AuditLogRecord>;
  listAuditLogs(input: ListAuditLogsInput): Promise<{
    readonly items: readonly AuditLogRecord[];
    readonly total: number;
    readonly page: number;
    readonly pageSize: number;
  }>;
  listUsers(input: ListUsersInput): Promise<{
    readonly items: readonly AdminUserSummary[];
    readonly total: number;
    readonly page: number;
    readonly pageSize: number;
  }>;
  updateUserStatus(userId: number, status: UserStatus, updatedAt: Date): Promise<boolean>;
}

export function createAdminStore(handle: DbHandle): AdminStore {
  switch (handle.dialect) {
    case 'mysql':
      return createMysqlAdminStore(handle.db);
    case 'postgres':
      return createPostgresAdminStore(handle.db);
  }
}
