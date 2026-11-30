import type { UserStatus } from '@moiradi/shared';
import type { DbHandle } from './client.js';
import { createMysqlAdminStore } from './dialects/mysql/admin-store.js';
import { createPostgresAdminStore } from './dialects/postgres/admin-store.js';
import type { ForumRecord, ForumVisibility } from './forum-store.js';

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
  readonly roleSlugs?: readonly string[];
  readonly createdAt: Date;
}

export interface CreateForumInput {
  readonly parentId: number | null;
  readonly isCategory: boolean;
  readonly name: string;
  readonly slug: string;
  readonly description: string | null;
  readonly visibility: ForumVisibility;
  readonly displayOrder: number;
  readonly now: Date;
}

export interface UpdateForumInput {
  readonly parentId?: number | null;
  readonly isCategory?: boolean;
  readonly name?: string;
  readonly slug?: string;
  readonly description?: string | null;
  readonly visibility?: ForumVisibility;
  readonly displayOrder?: number;
  readonly now: Date;
}

export interface ListUsersInput {
  readonly status?: UserStatus;
  readonly query?: string;
  readonly page: number;
  readonly pageSize: number;
}

export interface DailyActivityPoint {
  readonly date: string; // YYYY-MM-DD
  readonly newUsers: number;
  readonly newTopics: number;
  readonly newPosts: number;
}

export interface ActivityMetricRow {
  readonly today: number;
  readonly last7d: number;
  readonly last30d: number;
  readonly total: number;
}

export interface AdminDashboardStats {
  readonly days: number;
  readonly daily: readonly DailyActivityPoint[];
  readonly metrics: {
    readonly newUsers: ActivityMetricRow;
    readonly newTopics: ActivityMetricRow;
    readonly newPosts: ActivityMetricRow;
  };
  readonly memberBreakdown: {
    readonly admins: number;
    readonly moderators: number;
    readonly active: number;
    readonly suspended: number;
    readonly banned: number;
  };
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
  setUserRole?(
    userId: number,
    roleSlug: 'admin' | 'moderator' | 'member',
    now: Date,
  ): Promise<boolean>;
  createForum?(input: CreateForumInput): Promise<ForumRecord>;
  updateForum?(forumId: number, input: UpdateForumInput): Promise<ForumRecord | null>;
  getDashboardStats?(days: number, now: Date): Promise<AdminDashboardStats>;
}

export function toUtcDayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function buildAdminDashboardStats(input: {
  readonly days: number;
  readonly now: Date;
  readonly userCreatedDates: readonly Date[];
  readonly topicCreatedDates: readonly Date[];
  readonly postCreatedDates: readonly Date[];
  readonly totalUsers: number;
  readonly totalTopics: number;
  readonly totalPosts: number;
  readonly memberBreakdown: AdminDashboardStats['memberBreakdown'];
}): AdminDashboardStats {
  const days = Math.min(90, Math.max(7, Math.trunc(input.days)));
  const todayKey = toUtcDayKey(input.now);
  const dayKeys: string[] = [];
  const buckets = new Map<string, { newUsers: number; newTopics: number; newPosts: number }>();

  for (let i = days - 1; i >= 0; i--) {
    const dt = new Date(input.now.getTime() - i * 86_400_000);
    const key = toUtcDayKey(dt);
    dayKeys.push(key);
    buckets.set(key, { newUsers: 0, newTopics: 0, newPosts: 0 });
  }

  const cutoff7 = input.now.getTime() - 7 * 86_400_000;
  const cutoff30 = input.now.getTime() - 30 * 86_400_000;

  const tally = (
    dates: readonly Date[],
    field: 'newUsers' | 'newTopics' | 'newPosts',
    total: number,
  ): ActivityMetricRow => {
    let today = 0;
    let last7d = 0;
    let last30d = 0;
    for (const d of dates) {
      const key = toUtcDayKey(d);
      const b = buckets.get(key);
      if (b) b[field] += 1;
      if (key === todayKey) today += 1;
      const ms = d.getTime();
      if (ms >= cutoff7) last7d += 1;
      if (ms >= cutoff30) last30d += 1;
    }
    return { today, last7d, last30d, total };
  };

  const newUsers = tally(input.userCreatedDates, 'newUsers', input.totalUsers);
  const newTopics = tally(input.topicCreatedDates, 'newTopics', input.totalTopics);
  const newPosts = tally(input.postCreatedDates, 'newPosts', input.totalPosts);

  return {
    days,
    daily: dayKeys.map((date) => {
      const b = buckets.get(date) ?? { newUsers: 0, newTopics: 0, newPosts: 0 };
      return { date, ...b };
    }),
    metrics: { newUsers, newTopics, newPosts },
    memberBreakdown: input.memberBreakdown,
  };
}

export function createAdminStore(handle: DbHandle): AdminStore {
  switch (handle.dialect) {
    case 'mysql':
      return createMysqlAdminStore(handle.db);
    case 'postgres':
      return createPostgresAdminStore(handle.db);
  }
}
