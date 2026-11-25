import type { ContentFilterRule, ContentFormat } from '@moiradi/shared';
import type { DbHandle } from './client.js';
import { createMysqlForumStore } from './dialects/mysql/forum-store.js';
import { createPostgresForumStore } from './dialects/postgres/forum-store.js';

export type ForumVisibility = 'public' | 'private' | 'unlisted' | 'archived';
export type ThreadStatus = 'published' | 'pending_review' | 'draft' | 'hidden' | 'deleted';
export type ThreadPinScope = 'none' | 'forum' | 'category' | 'global';
export type PostStatus = 'published' | 'pending_review' | 'hidden' | 'deleted';

export interface ForumRecord {
  readonly id: number;
  readonly parentId: number | null;
  readonly isCategory: boolean;
  readonly name: string;
  readonly slug: string;
  readonly description: string | null;
  readonly rules: string | null;
  readonly iconUrl: string | null;
  readonly displayOrder: number;
  readonly visibility: ForumVisibility;
  readonly themeOverrideId: string | null;
  readonly threadsCount: number;
  readonly postsCount: number;
  readonly todayPostsCount: number;
  readonly lastPostId: number | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface ThreadRecord {
  readonly id: number;
  readonly forumId: number;
  readonly authorId: number | null;
  readonly subject: string;
  readonly threadKind: string;
  readonly status: ThreadStatus;
  readonly pinScope: ThreadPinScope;
  readonly isFeatured: boolean;
  readonly isLocked: boolean;
  readonly viewsCount: number;
  readonly repliesCount: number;
  readonly lastPosterId: number | null;
  readonly lastPostAt: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt: Date | null;
}

export interface PostRecord {
  readonly id: number;
  readonly threadId: number;
  readonly forumId: number;
  readonly authorId: number | null;
  readonly isFirst: boolean;
  readonly position: number;
  readonly subject: string;
  readonly contentRaw: string;
  readonly contentFormat: ContentFormat;
  readonly status: PostStatus;
  readonly authorIp: string;
  readonly isAnonymous: boolean;
  readonly showSignature: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt: Date | null;
}

export interface TagRecord {
  readonly id: number;
  readonly slug: string;
  readonly name: string;
  readonly forumId: number | null;
  readonly color: string;
}

export interface PaginatedResult<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface ListThreadsOptions {
  readonly forumId: number;
  readonly page?: number;
  readonly pageSize?: number;
  readonly includeHidden?: boolean;
}

export interface ListPostsOptions {
  readonly threadId: number;
  readonly page?: number;
  readonly pageSize?: number;
  readonly includeHidden?: boolean;
}

export interface StoreCreateThreadInput {
  readonly forumId: number;
  readonly authorId: number;
  readonly subject: string;
  readonly threadKind?: string;
  readonly contentRaw: string;
  readonly contentFormat: ContentFormat;
  readonly status: 'published' | 'pending_review';
  readonly authorIp: string;
  readonly isAnonymous?: boolean;
  readonly showSignature?: boolean;
  readonly tagIds?: readonly number[];
  readonly now: Date;
}

export interface StoreCreateReplyInput {
  readonly threadId: number;
  readonly forumId: number;
  readonly authorId: number;
  readonly subject?: string;
  readonly contentRaw: string;
  readonly contentFormat: ContentFormat;
  readonly status: 'published' | 'pending_review';
  readonly authorIp: string;
  readonly isAnonymous?: boolean;
  readonly showSignature?: boolean;
  readonly now: Date;
}

export interface StoreEditPostInput {
  readonly postId: number;
  readonly subject?: string;
  readonly contentRaw: string;
  readonly contentFormat: ContentFormat;
  readonly status?: PostStatus;
  readonly now: Date;
}

export interface StoreModerateThreadInput {
  readonly threadId: number;
  readonly pinScope?: ThreadPinScope;
  readonly isFeatured?: boolean;
  readonly isLocked?: boolean;
  readonly status?: ThreadStatus;
  readonly targetForumId?: number;
  readonly now: Date;
}

export interface ForumStore {
  listForums(includeHidden?: boolean): Promise<readonly ForumRecord[]>;
  findForumById(forumId: number): Promise<ForumRecord | null>;
  listThreads(options: ListThreadsOptions): Promise<PaginatedResult<ThreadRecord>>;
  findThreadById(threadId: number): Promise<ThreadRecord | null>;
  incrementThreadViews(threadId: number): Promise<void>;
  listPosts(options: ListPostsOptions): Promise<PaginatedResult<PostRecord>>;
  findPostById(postId: number): Promise<PostRecord | null>;
  hasUserRepliedToThread(threadId: number, userId: number): Promise<boolean>;
  createThreadWithFirstPost(
    input: StoreCreateThreadInput,
  ): Promise<{ readonly thread: ThreadRecord; readonly post: PostRecord }>;
  createReplyPost(input: StoreCreateReplyInput): Promise<PostRecord>;
  editPost(input: StoreEditPostInput): Promise<PostRecord | null>;
  softDeletePost(postId: number, now: Date): Promise<boolean>;
  moderateThread(input: StoreModerateThreadInput): Promise<ThreadRecord | null>;
  listEnabledContentFilters(): Promise<readonly ContentFilterRule[]>;
  listTagsForEntity(entityType: string, entityId: number): Promise<readonly TagRecord[]>;
  toggleReaction(
    userId: number,
    entityType: string,
    entityId: number,
    reaction: string,
    now: Date,
  ): Promise<{ readonly active: boolean }>;
  toggleBookmark(
    userId: number,
    targetType: string,
    targetId: number,
    now: Date,
    note?: string,
  ): Promise<{ readonly bookmarked: boolean }>;
}

export function createForumStore(handle: DbHandle): ForumStore {
  switch (handle.dialect) {
    case 'mysql':
      return createMysqlForumStore(handle.db);
    case 'postgres':
      return createPostgresForumStore(handle.db);
  }
}
