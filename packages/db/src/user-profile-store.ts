import type { DbHandle } from './client.js';
import { createMysqlUserProfileStore } from './dialects/mysql/user-profile-store.js';
import { createPostgresUserProfileStore } from './dialects/postgres/user-profile-store.js';
import type { ThreadRecord } from './forum-store.js';

export type GuideTab = 'latest' | 'hot' | 'featured';

export interface PublicUserProfile {
  readonly id: number;
  readonly username: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly bio: string | null;
  readonly location: string | null;
  readonly website: string | null;
  readonly signatureRaw: string | null;
  readonly roleSlugs: readonly string[];
  readonly threadsCount: number;
  readonly postsCount: number;
  readonly followersCount: number;
  readonly followingCount: number;
  readonly createdAt: Date;
}

export interface UserNotificationPrefs {
  readonly onReply: boolean;
  readonly onMention: boolean;
  readonly onDm: boolean;
  readonly onFollow: boolean;
  readonly onSystem: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: UserNotificationPrefs = {
  onReply: true,
  onMention: true,
  onDm: true,
  onFollow: true,
  onSystem: true,
};

export interface UpdateUserProfileInput {
  readonly displayName?: string;
  readonly avatarUrl?: string | null;
  readonly bio?: string | null;
  readonly location?: string | null;
  readonly website?: string | null;
  readonly signatureRaw?: string | null;
  readonly now: Date;
}

export interface UserSessionSummary {
  readonly id: string;
  readonly ip: string;
  readonly userAgent: string;
  readonly deviceLabel: string;
  readonly expiresAt: Date;
  readonly lastActiveAt: Date;
}

export interface UserProfileStore {
  findPublicProfilesByIds(
    userIds: readonly number[],
  ): Promise<ReadonlyMap<number, PublicUserProfile>>;
  findPublicProfileByUsername(username: string): Promise<PublicUserProfile | null>;
  updateUserProfile(
    userId: number,
    input: UpdateUserProfileInput,
  ): Promise<PublicUserProfile | null>;
  getNotificationPrefs(userId: number): Promise<UserNotificationPrefs>;
  updateNotificationPrefs(
    userId: number,
    patch: Partial<UserNotificationPrefs>,
  ): Promise<UserNotificationPrefs>;
  listActiveSessions(userId: number, now: Date): Promise<readonly UserSessionSummary[]>;
  revokeUserSession(userId: number, sessionId: string, now: Date): Promise<boolean>;
  listThreadsByAuthor(
    userId: number,
    page: number,
    pageSize: number,
  ): Promise<{
    readonly items: readonly ThreadRecord[];
    readonly total: number;
    readonly page: number;
    readonly pageSize: number;
  }>;
  listBookmarkedThreads(
    userId: number,
    page: number,
    pageSize: number,
  ): Promise<{
    readonly items: readonly ThreadRecord[];
    readonly total: number;
    readonly page: number;
    readonly pageSize: number;
  }>;
  listGuideThreads(
    tab: GuideTab,
    page: number,
    pageSize: number,
  ): Promise<{
    readonly items: readonly ThreadRecord[];
    readonly total: number;
    readonly page: number;
    readonly pageSize: number;
  }>;
  getRelationState(
    viewerId: number,
    targetUserId: number,
  ): Promise<{ readonly isFollowing: boolean; readonly isBlocked: boolean }>;
  toggleRelation(
    userId: number,
    targetUserId: number,
    relationType: 'follow' | 'block',
    now: Date,
  ): Promise<{ readonly active: boolean }>;
}

export function createUserProfileStore(handle: DbHandle): UserProfileStore {
  switch (handle.dialect) {
    case 'mysql':
      return createMysqlUserProfileStore(handle.db);
    case 'postgres':
      return createPostgresUserProfileStore(handle.db);
  }
}
