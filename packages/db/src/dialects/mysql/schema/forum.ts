import {
  bigint,
  boolean,
  datetime,
  index,
  int,
  json,
  mediumtext,
  mysqlEnum,
  mysqlTable,
  text,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';
import { mrUsers } from './ring0.js';

/**
 * Pure activity counters (no hardcoded extcredits1..8 currencies).
 */
export const mrUserStats = mysqlTable('mr_user_stats', {
  userId: int('user_id', { unsigned: true })
    .primaryKey()
    .references(() => mrUsers.id, { onDelete: 'cascade' }),
  postsCount: int('posts_count', { unsigned: true }).notNull().default(0),
  threadsCount: int('threads_count', { unsigned: true }).notNull().default(0),
  featuredPostsCount: int('featured_posts_count', { unsigned: true }).notNull().default(0),
  followersCount: int('followers_count', { unsigned: true }).notNull().default(0),
  followingCount: int('following_count', { unsigned: true }).notNull().default(0),
  onlineMinutes: int('online_minutes', { unsigned: true }).notNull().default(0),
  profileViews: int('profile_views', { unsigned: true }).notNull().default(0),
});

export const mrForums = mysqlTable(
  'mr_forums',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    parentId: int('parent_id', { unsigned: true }),
    isCategory: boolean('is_category').notNull().default(false),
    name: varchar('name', { length: 128 }).notNull(),
    slug: varchar('slug', { length: 128 }).notNull().default(''),
    description: text('description'),
    rules: text('rules'),
    iconUrl: varchar('icon_url', { length: 512 }),
    displayOrder: int('display_order').notNull().default(0),
    visibility: mysqlEnum('visibility', ['public', 'private', 'unlisted', 'archived'])
      .notNull()
      .default('public'),
    themeOverrideId: varchar('theme_override_id', { length: 128 }),
    threadsCount: int('threads_count', { unsigned: true }).notNull().default(0),
    postsCount: int('posts_count', { unsigned: true }).notNull().default(0),
    todayPostsCount: int('today_posts_count', { unsigned: true }).notNull().default(0),
    lastPostId: int('last_post_id', { unsigned: true }),
    metadataJson: json('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: datetime('created_at').notNull(),
    updatedAt: datetime('updated_at').notNull(),
  },
  (t) => [
    index('idx_mr_forums_parent').on(t.parentId, t.displayOrder),
    index('idx_mr_forums_visibility').on(t.visibility),
  ],
);

export const mrThreads = mysqlTable(
  'mr_threads',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    forumId: int('forum_id', { unsigned: true })
      .notNull()
      .references(() => mrForums.id, { onDelete: 'cascade' }),
    authorId: int('author_id', { unsigned: true }).references(() => mrUsers.id, {
      onDelete: 'set null',
    }),
    subject: varchar('subject', { length: 255 }).notNull(),
    threadKind: varchar('thread_kind', { length: 64 }).notNull().default('discussion'),
    status: mysqlEnum('status', ['published', 'pending_review', 'draft', 'hidden', 'deleted'])
      .notNull()
      .default('published'),
    pinScope: mysqlEnum('pin_scope', ['none', 'forum', 'category', 'global'])
      .notNull()
      .default('none'),
    isFeatured: boolean('is_featured').notNull().default(false),
    isLocked: boolean('is_locked').notNull().default(false),
    viewsCount: int('views_count', { unsigned: true }).notNull().default(0),
    repliesCount: int('replies_count', { unsigned: true }).notNull().default(0),
    lastPosterId: int('last_poster_id', { unsigned: true }).references(() => mrUsers.id, {
      onDelete: 'set null',
    }),
    lastPostAt: datetime('last_post_at').notNull(),
    metadataJson: json('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: datetime('created_at').notNull(),
    updatedAt: datetime('updated_at').notNull(),
    deletedAt: datetime('deleted_at'),
  },
  (t) => [
    index('idx_mr_threads_forum_listing').on(t.forumId, t.status, t.pinScope, t.lastPostAt),
    index('idx_mr_threads_author').on(t.authorId, t.createdAt),
  ],
);

export const mrPosts = mysqlTable(
  'mr_posts',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    threadId: int('thread_id', { unsigned: true })
      .notNull()
      .references(() => mrThreads.id, { onDelete: 'cascade' }),
    forumId: int('forum_id', { unsigned: true }).notNull(),
    authorId: int('author_id', { unsigned: true }).references(() => mrUsers.id, {
      onDelete: 'set null',
    }),
    isFirst: boolean('is_first').notNull().default(false),
    position: int('position', { unsigned: true }).notNull().default(1),
    subject: varchar('subject', { length: 255 }).notNull().default(''),
    contentRaw: mediumtext('content_raw').notNull(),
    contentFormat: mysqlEnum('content_format', ['markdown', 'bbcode', 'html'])
      .notNull()
      .default('markdown'),
    status: mysqlEnum('status', ['published', 'pending_review', 'hidden', 'deleted'])
      .notNull()
      .default('published'),
    authorIp: varchar('author_ip', { length: 45 }).notNull().default(''),
    isAnonymous: boolean('is_anonymous').notNull().default(false),
    showSignature: boolean('show_signature').notNull().default(true),
    createdAt: datetime('created_at').notNull(),
    updatedAt: datetime('updated_at').notNull(),
    deletedAt: datetime('deleted_at'),
  },
  (t) => [
    index('idx_mr_posts_thread_pos').on(t.threadId, t.position),
    index('idx_mr_posts_author').on(t.authorId, t.createdAt),
  ],
);

export const mrAttachments = mysqlTable(
  'mr_attachments',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    ownerUserId: int('owner_user_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'restrict' }),
    entityType: varchar('entity_type', { length: 32 }).notNull().default('post'),
    entityId: int('entity_id', { unsigned: true }).notNull().default(0),
    filename: varchar('filename', { length: 255 }).notNull(),
    storageDriver: mysqlEnum('storage_driver', ['local', 's3', 'memory'])
      .notNull()
      .default('local'),
    storageKey: varchar('storage_key', { length: 512 }).notNull(),
    mimeType: varchar('mime_type', { length: 128 }).notNull().default('application/octet-stream'),
    fileSize: bigint('file_size', { mode: 'number', unsigned: true }).notNull().default(0),
    isImage: boolean('is_image').notNull().default(false),
    downloadsCount: int('downloads_count', { unsigned: true }).notNull().default(0),
    metadataJson: json('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [
    index('idx_mr_attach_entity').on(t.entityType, t.entityId),
    index('idx_mr_attach_owner').on(t.ownerUserId),
  ],
);

export const mrNotifications = mysqlTable(
  'mr_notifications',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    userId: int('user_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'cascade' }),
    type: varchar('type', { length: 64 }).notNull(),
    category: varchar('category', { length: 32 }).notNull().default('system'),
    actorUserId: int('actor_user_id', { unsigned: true }),
    title: varchar('title', { length: 255 }).notNull().default(''),
    body: text('body').notNull(),
    payloadJson: json('payload_json').$type<Record<string, unknown>>().notNull().default({}),
    readAt: datetime('read_at'),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [index('idx_mr_notif_user_unread').on(t.userId, t.readAt, t.createdAt)],
);

export const mrTags = mysqlTable(
  'mr_tags',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    slug: varchar('slug', { length: 64 }).notNull(),
    name: varchar('name', { length: 64 }).notNull(),
    forumId: int('forum_id', { unsigned: true }).references(() => mrForums.id, {
      onDelete: 'cascade',
    }),
    color: varchar('color', { length: 32 }).notNull().default(''),
    displayOrder: int('display_order').notNull().default(0),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_mr_tags_scope_slug').on(t.forumId, t.slug),
    index('idx_mr_tags_forum').on(t.forumId),
  ],
);

export const mrEntityTags = mysqlTable(
  'mr_entity_tags',
  {
    tagId: int('tag_id', { unsigned: true })
      .notNull()
      .references(() => mrTags.id, { onDelete: 'cascade' }),
    entityType: varchar('entity_type', { length: 32 }).notNull(),
    entityId: int('entity_id', { unsigned: true }).notNull(),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_mr_entity_tag').on(t.tagId, t.entityType, t.entityId),
    index('idx_mr_entity_tags_lookup').on(t.entityType, t.entityId),
  ],
);

export const mrBookmarks = mysqlTable(
  'mr_bookmarks',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    userId: int('user_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'cascade' }),
    targetType: varchar('target_type', { length: 32 }).notNull(),
    targetId: int('target_id', { unsigned: true }).notNull(),
    note: varchar('note', { length: 255 }).notNull().default(''),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_mr_bookmark_user_target').on(t.userId, t.targetType, t.targetId),
    index('idx_mr_bookmark_user_time').on(t.userId, t.createdAt),
  ],
);

export const mrUserRelations = mysqlTable(
  'mr_user_relations',
  {
    userId: int('user_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'cascade' }),
    targetUserId: int('target_user_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'cascade' }),
    relationType: mysqlEnum('relation_type', ['follow', 'block']).notNull(),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_mr_user_relation').on(t.userId, t.targetUserId, t.relationType),
    index('idx_mr_user_relation_target').on(t.targetUserId, t.relationType),
  ],
);

export const mrReactions = mysqlTable(
  'mr_reactions',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    userId: int('user_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'cascade' }),
    entityType: varchar('entity_type', { length: 32 }).notNull(),
    entityId: int('entity_id', { unsigned: true }).notNull(),
    reaction: varchar('reaction', { length: 32 }).notNull(),
    weight: int('weight').notNull().default(1),
    reason: varchar('reason', { length: 255 }).notNull().default(''),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_mr_reaction_unique').on(t.userId, t.entityType, t.entityId, t.reaction),
    index('idx_mr_reaction_entity').on(t.entityType, t.entityId),
  ],
);

export const mrAnnouncements = mysqlTable(
  'mr_announcements',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    authorId: int('author_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'restrict' }),
    title: varchar('title', { length: 255 }).notNull(),
    content: text('content').notNull(),
    scopeForumIds: json('scope_forum_ids').$type<number[]>().notNull().default([]),
    displayOrder: int('display_order').notNull().default(0),
    startsAt: datetime('starts_at').notNull(),
    endsAt: datetime('ends_at'),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [index('idx_mr_announcements_window').on(t.startsAt, t.endsAt)],
);

export const mrReports = mysqlTable(
  'mr_reports',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    reporterId: int('reporter_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'cascade' }),
    targetType: varchar('target_type', { length: 32 }).notNull(),
    targetId: int('target_id', { unsigned: true }).notNull(),
    reason: text('reason').notNull(),
    status: mysqlEnum('status', ['open', 'resolved', 'dismissed']).notNull().default('open'),
    resolvedBy: int('resolved_by', { unsigned: true }).references(() => mrUsers.id, {
      onDelete: 'set null',
    }),
    resolutionNote: varchar('resolution_note', { length: 255 }).notNull().default(''),
    createdAt: datetime('created_at').notNull(),
    resolvedAt: datetime('resolved_at'),
  },
  (t) => [
    index('idx_mr_reports_status').on(t.status, t.createdAt),
    index('idx_mr_reports_target').on(t.targetType, t.targetId),
  ],
);

export const mrContentFilters = mysqlTable(
  'mr_content_filters',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    pattern: varchar('pattern', { length: 255 }).notNull(),
    matchType: mysqlEnum('match_type', ['literal', 'regex']).notNull().default('literal'),
    action: mysqlEnum('action', ['replace', 'moderate', 'block']).notNull().default('replace'),
    replacement: varchar('replacement', { length: 255 }).notNull().default('***'),
    isEnabled: boolean('is_enabled').notNull().default(true),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [index('idx_mr_filters_enabled').on(t.isEnabled)],
);

export const mrSearchLogs = mysqlTable(
  'mr_search_logs',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    queryNormalized: varchar('query_normalized', { length: 128 }).notNull(),
    userId: int('user_id', { unsigned: true }),
    visitorKey: varchar('visitor_key', { length: 64 }).notNull(),
    resultsCount: int('results_count', { unsigned: true }).notNull().default(0),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [index('idx_mr_search_logs_created_query').on(t.createdAt, t.queryNormalized)],
);
