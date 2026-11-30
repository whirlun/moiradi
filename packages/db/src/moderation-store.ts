import type { DbHandle } from './client.js';
import { createMysqlModerationStore } from './dialects/mysql/moderation-store.js';
import { createPostgresModerationStore } from './dialects/postgres/moderation-store.js';
import type { PaginatedResult, TagRecord, ThreadRecord } from './forum-store.js';

export type ReportStatus = 'open' | 'resolved' | 'dismissed';
export type ReportTargetType = 'thread' | 'post' | 'user';

export interface ReportRecord {
  readonly id: number;
  readonly reporterId: number;
  readonly targetType: ReportTargetType;
  readonly targetId: number;
  readonly reason: string;
  readonly status: ReportStatus;
  readonly resolvedBy: number | null;
  readonly resolutionNote: string;
  readonly createdAt: Date;
  readonly resolvedAt: Date | null;
}

export interface AnnouncementRecord {
  readonly id: number;
  readonly authorId: number;
  readonly title: string;
  readonly content: string;
  readonly scopeForumIds: readonly number[];
  readonly displayOrder: number;
  readonly startsAt: Date;
  readonly endsAt: Date | null;
  readonly createdAt: Date;
}

export interface ContentFilterRecord {
  readonly id: number;
  readonly pattern: string;
  readonly matchType: 'literal' | 'regex';
  readonly action: 'replace' | 'moderate' | 'block';
  readonly replacement: string;
  readonly isEnabled: boolean;
  readonly createdAt: Date;
}

export interface ModerationStore {
  // Reports
  createReport(input: {
    readonly reporterId: number;
    readonly targetType: ReportTargetType;
    readonly targetId: number;
    readonly reason: string;
    readonly now: Date;
  }): Promise<ReportRecord>;
  listReports(options: {
    readonly status?: ReportStatus;
    readonly page: number;
    readonly pageSize: number;
  }): Promise<PaginatedResult<ReportRecord>>;
  resolveReport(input: {
    readonly reportId: number;
    readonly status: 'resolved' | 'dismissed';
    readonly resolvedBy: number;
    readonly resolutionNote: string;
    readonly now: Date;
  }): Promise<ReportRecord | null>;

  // Pending review & recycle bin
  listThreadsByStatus(
    status: 'pending_review' | 'deleted',
    page: number,
    pageSize: number,
  ): Promise<PaginatedResult<ThreadRecord>>;
  approveThread(threadId: number, now: Date): Promise<ThreadRecord | null>;
  restoreDeletedThread(threadId: number, now: Date): Promise<ThreadRecord | null>;

  // Announcements
  listActiveAnnouncements(now: Date, forumId?: number): Promise<readonly AnnouncementRecord[]>;
  listAllAnnouncements(): Promise<readonly AnnouncementRecord[]>;
  createAnnouncement(input: {
    readonly authorId: number;
    readonly title: string;
    readonly content: string;
    readonly scopeForumIds: readonly number[];
    readonly displayOrder: number;
    readonly startsAt: Date;
    readonly endsAt: Date | null;
    readonly now: Date;
  }): Promise<AnnouncementRecord>;
  updateAnnouncement?(
    id: number,
    patch: {
      readonly title?: string;
      readonly content?: string;
      readonly scopeForumIds?: readonly number[];
      readonly displayOrder?: number;
    },
  ): Promise<AnnouncementRecord | null>;
  deleteAnnouncement(id: number): Promise<boolean>;

  // Tags
  listTags(forumId?: number): Promise<readonly TagRecord[]>;
  createTag(input: {
    readonly slug: string;
    readonly name: string;
    readonly forumId: number | null;
    readonly color: string;
    readonly now: Date;
  }): Promise<TagRecord>;
  updateTag?(
    id: number,
    patch: {
      readonly slug?: string;
      readonly name?: string;
      readonly forumId?: number | null;
      readonly color?: string;
    },
  ): Promise<TagRecord | null>;
  deleteTag(id: number): Promise<boolean>;
  listThreadsByTagSlug(
    slug: string,
    page: number,
    pageSize: number,
  ): Promise<{
    readonly tag: TagRecord | null;
    readonly threads: PaginatedResult<ThreadRecord>;
  }>;

  // Content filters CRUD
  listContentFilters(): Promise<readonly ContentFilterRecord[]>;
  createContentFilter(input: {
    readonly pattern: string;
    readonly matchType: 'literal' | 'regex';
    readonly action: 'replace' | 'moderate' | 'block';
    readonly replacement: string;
    readonly isEnabled: boolean;
    readonly now: Date;
  }): Promise<ContentFilterRecord>;
  updateContentFilter(
    id: number,
    patch: {
      readonly pattern?: string;
      readonly matchType?: 'literal' | 'regex';
      readonly action?: 'replace' | 'moderate' | 'block';
      readonly replacement?: string;
      readonly isEnabled?: boolean;
    },
  ): Promise<ContentFilterRecord | null>;
  deleteContentFilter(id: number): Promise<boolean>;
}

export function createModerationStore(handle: DbHandle): ModerationStore {
  switch (handle.dialect) {
    case 'mysql':
      return createMysqlModerationStore(handle.db);
    case 'postgres':
      return createPostgresModerationStore(handle.db);
  }
}
