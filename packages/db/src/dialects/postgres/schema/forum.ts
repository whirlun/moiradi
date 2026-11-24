import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';
import { pgMrUsers } from './ring0.js';

export const pgMrUserStats = pgTable('mr_user_stats', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => pgMrUsers.id, { onDelete: 'cascade' }),
  postsCount: integer('posts_count').notNull().default(0),
  threadsCount: integer('threads_count').notNull().default(0),
  featuredPostsCount: integer('featured_posts_count').notNull().default(0),
  followersCount: integer('followers_count').notNull().default(0),
  followingCount: integer('following_count').notNull().default(0),
  onlineMinutes: integer('online_minutes').notNull().default(0),
  profileViews: integer('profile_views').notNull().default(0),
});

export const pgMrForums = pgTable(
  'mr_forums',
  {
    id: serial('id').primaryKey(),
    parentId: integer('parent_id'),
    isCategory: boolean('is_category').notNull().default(false),
    name: varchar('name', { length: 128 }).notNull(),
    slug: varchar('slug', { length: 128 }).notNull().default(''),
    description: text('description'),
    rules: text('rules'),
    iconUrl: varchar('icon_url', { length: 512 }),
    displayOrder: integer('display_order').notNull().default(0),
    visibility: varchar('visibility', { length: 16 }).notNull().default('public'),
    themeOverrideId: varchar('theme_override_id', { length: 128 }),
    threadsCount: integer('threads_count').notNull().default(0),
    postsCount: integer('posts_count').notNull().default(0),
    todayPostsCount: integer('today_posts_count').notNull().default(0),
    lastPostId: integer('last_post_id'),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('idx_mr_forums_parent').on(t.parentId, t.displayOrder),
    index('idx_mr_forums_visibility').on(t.visibility),
  ],
);

export const pgMrThreads = pgTable(
  'mr_threads',
  {
    id: serial('id').primaryKey(),
    forumId: integer('forum_id')
      .notNull()
      .references(() => pgMrForums.id, { onDelete: 'cascade' }),
    authorId: integer('author_id')
      .notNull()
      .references(() => pgMrUsers.id, { onDelete: 'restrict' }),
    subject: varchar('subject', { length: 255 }).notNull(),
    threadKind: varchar('thread_kind', { length: 64 }).notNull().default('discussion'),
    status: varchar('status', { length: 16 }).notNull().default('published'),
    pinScope: varchar('pin_scope', { length: 16 }).notNull().default('none'),
    isFeatured: boolean('is_featured').notNull().default(false),
    isLocked: boolean('is_locked').notNull().default(false),
    viewsCount: integer('views_count').notNull().default(0),
    repliesCount: integer('replies_count').notNull().default(0),
    lastPosterId: integer('last_poster_id').references(() => pgMrUsers.id, {
      onDelete: 'set null',
    }),
    lastPostAt: timestamp('last_post_at', { withTimezone: true }).notNull(),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('idx_mr_threads_forum_listing').on(t.forumId, t.status, t.pinScope, t.lastPostAt),
    index('idx_mr_threads_author').on(t.authorId, t.createdAt),
  ],
);

export const pgMrPosts = pgTable(
  'mr_posts',
  {
    id: serial('id').primaryKey(),
    threadId: integer('thread_id')
      .notNull()
      .references(() => pgMrThreads.id, { onDelete: 'cascade' }),
    forumId: integer('forum_id').notNull(),
    authorId: integer('author_id')
      .notNull()
      .references(() => pgMrUsers.id, { onDelete: 'restrict' }),
    isFirst: boolean('is_first').notNull().default(false),
    position: integer('position').notNull().default(1),
    subject: varchar('subject', { length: 255 }).notNull().default(''),
    contentRaw: text('content_raw').notNull(),
    contentFormat: varchar('content_format', { length: 16 }).notNull().default('markdown'),
    status: varchar('status', { length: 16 }).notNull().default('published'),
    authorIp: varchar('author_ip', { length: 45 }).notNull().default(''),
    isAnonymous: boolean('is_anonymous').notNull().default(false),
    showSignature: boolean('show_signature').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('idx_mr_posts_thread_pos').on(t.threadId, t.position),
    index('idx_mr_posts_author').on(t.authorId, t.createdAt),
  ],
);

export const pgMrAttachments = pgTable(
  'mr_attachments',
  {
    id: serial('id').primaryKey(),
    ownerUserId: integer('owner_user_id')
      .notNull()
      .references(() => pgMrUsers.id, { onDelete: 'restrict' }),
    entityType: varchar('entity_type', { length: 32 }).notNull().default('post'),
    entityId: integer('entity_id').notNull().default(0),
    filename: varchar('filename', { length: 255 }).notNull(),
    storageDriver: varchar('storage_driver', { length: 16 }).notNull().default('local'),
    storageKey: varchar('storage_key', { length: 512 }).notNull(),
    mimeType: varchar('mime_type', { length: 128 }).notNull().default('application/octet-stream'),
    fileSize: bigint('file_size', { mode: 'number' }).notNull().default(0),
    isImage: boolean('is_image').notNull().default(false),
    downloadsCount: integer('downloads_count').notNull().default(0),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('idx_mr_attach_entity').on(t.entityType, t.entityId),
    index('idx_mr_attach_owner').on(t.ownerUserId),
  ],
);

export const pgMrNotifications = pgTable(
  'mr_notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => pgMrUsers.id, { onDelete: 'cascade' }),
    type: varchar('type', { length: 64 }).notNull(),
    category: varchar('category', { length: 32 }).notNull().default('system'),
    actorUserId: integer('actor_user_id'),
    title: varchar('title', { length: 255 }).notNull().default(''),
    body: text('body').notNull(),
    payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull().default({}),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('idx_mr_notif_user_unread').on(t.userId, t.readAt, t.createdAt)],
);
