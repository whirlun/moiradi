import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  smallint,
  text,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';
import { pgMrUsers } from './ring0.js';

export const pgMrUserStats = pgTable('mr_user_stats', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => pgMrUsers.id, { onDelete: 'cascade' }),
  extcredits1: integer('extcredits1').notNull().default(0),
  extcredits2: integer('extcredits2').notNull().default(0),
  extcredits3: integer('extcredits3').notNull().default(0),
  extcredits4: integer('extcredits4').notNull().default(0),
  extcredits5: integer('extcredits5').notNull().default(0),
  extcredits6: integer('extcredits6').notNull().default(0),
  extcredits7: integer('extcredits7').notNull().default(0),
  extcredits8: integer('extcredits8').notNull().default(0),
  posts: integer('posts').notNull().default(0),
  threads: integer('threads').notNull().default(0),
  digestPosts: integer('digest_posts').notNull().default(0),
  friends: integer('friends').notNull().default(0),
  followers: integer('followers').notNull().default(0),
  following: integer('following').notNull().default(0),
  onlineMinutes: integer('online_minutes').notNull().default(0),
  views: integer('views').notNull().default(0),
});

export const pgMrForums = pgTable(
  'mr_forums',
  {
    id: serial('id').primaryKey(),
    parentId: integer('parent_id').notNull().default(0),
    type: varchar('type', { length: 16 }).notNull().default('forum'),
    name: varchar('name', { length: 128 }).notNull(),
    slug: varchar('slug', { length: 128 }).notNull().default(''),
    description: text('description'),
    rules: text('rules'),
    iconUrl: varchar('icon_url', { length: 512 }),
    displayOrder: integer('display_order').notNull().default(0),
    status: smallint('status').notNull().default(1),
    themeOverrideId: varchar('theme_override_id', { length: 128 }),
    threadsCount: integer('threads_count').notNull().default(0),
    postsCount: integer('posts_count').notNull().default(0),
    todayPostsCount: integer('today_posts_count').notNull().default(0),
    lastPostJson: jsonb('last_post_json').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('idx_mr_forums_parent').on(t.parentId, t.displayOrder),
    index('idx_mr_forums_status').on(t.status),
  ],
);

export const pgMrForumPermissions = pgTable(
  'mr_forum_permissions',
  {
    id: serial('id').primaryKey(),
    forumId: integer('forum_id')
      .notNull()
      .references(() => pgMrForums.id, { onDelete: 'cascade' }),
    groupId: integer('group_id'),
    userId: integer('user_id'),
    canView: boolean('can_view'),
    canPostThread: boolean('can_post_thread'),
    canReply: boolean('can_reply'),
    canGetAttach: boolean('can_get_attach'),
    canPostAttach: boolean('can_post_attach'),
    isModerator: boolean('is_moderator').notNull().default(false),
  },
  (t) => [
    index('idx_mr_fperm_forum_group').on(t.forumId, t.groupId),
    index('idx_mr_fperm_forum_user').on(t.forumId, t.userId),
  ],
);

export const pgMrThreads = pgTable(
  'mr_threads',
  {
    id: serial('id').primaryKey(),
    forumId: integer('forum_id')
      .notNull()
      .references(() => pgMrForums.id, { onDelete: 'cascade' }),
    authorId: integer('author_id').notNull(),
    authorName: varchar('author_name', { length: 64 }).notNull(),
    subject: varchar('subject', { length: 255 }).notNull(),
    typeId: integer('type_id').notNull().default(0),
    specialType: varchar('special_type', { length: 64 }).notNull().default('normal'),
    readPerm: integer('read_perm').notNull().default(0),
    price: integer('price').notNull().default(0),
    views: integer('views').notNull().default(0),
    replies: integer('replies').notNull().default(0),
    displayOrder: smallint('display_order').notNull().default(0),
    digest: smallint('digest').notNull().default(0),
    isClosed: boolean('is_closed').notNull().default(false),
    hasAttachment: smallint('has_attachment').notNull().default(0),
    lastPosterName: varchar('last_poster_name', { length: 64 }).notNull().default(''),
    lastPostAt: timestamp('last_post_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('idx_mr_threads_forum_order').on(t.forumId, t.displayOrder, t.lastPostAt),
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
    authorId: integer('author_id').notNull(),
    authorName: varchar('author_name', { length: 64 }).notNull(),
    isFirst: boolean('is_first').notNull().default(false),
    position: integer('position').notNull().default(1),
    subject: varchar('subject', { length: 255 }).notNull().default(''),
    contentRaw: text('content_raw').notNull(),
    contentFormat: varchar('content_format', { length: 16 }).notNull().default('bbcode'),
    authorIp: varchar('author_ip', { length: 45 }).notNull().default(''),
    invisible: smallint('invisible').notNull().default(0),
    anonymous: boolean('anonymous').notNull().default(false),
    usesig: boolean('usesig').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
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
    threadId: integer('thread_id').notNull().default(0),
    postId: integer('post_id').notNull().default(0),
    userId: integer('user_id').notNull(),
    filename: varchar('filename', { length: 255 }).notNull(),
    storagePath: varchar('storage_path', { length: 512 }).notNull(),
    mimeType: varchar('mime_type', { length: 128 }).notNull().default('application/octet-stream'),
    fileSize: bigint('file_size', { mode: 'number' }).notNull().default(0),
    isImage: boolean('is_image').notNull().default(false),
    width: integer('width').notNull().default(0),
    readPerm: integer('read_perm').notNull().default(0),
    price: integer('price').notNull().default(0),
    downloads: integer('downloads').notNull().default(0),
    isRemote: boolean('is_remote').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('idx_mr_attach_thread').on(t.threadId),
    index('idx_mr_attach_post').on(t.postId),
    index('idx_mr_attach_user').on(t.userId),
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
    message: text('message').notNull(),
    payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull().default({}),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('idx_mr_notif_user_unread').on(t.userId, t.readAt, t.createdAt)],
);

export const pgMrCreditLogs = pgTable(
  'mr_credit_logs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => pgMrUsers.id, { onDelete: 'cascade' }),
    operation: varchar('operation', { length: 32 }).notNull(),
    relatedId: integer('related_id').notNull().default(0),
    extcredits1: integer('extcredits1').notNull().default(0),
    extcredits2: integer('extcredits2').notNull().default(0),
    extcredits3: integer('extcredits3').notNull().default(0),
    extcredits4: integer('extcredits4').notNull().default(0),
    extcredits5: integer('extcredits5').notNull().default(0),
    extcredits6: integer('extcredits6').notNull().default(0),
    extcredits7: integer('extcredits7').notNull().default(0),
    extcredits8: integer('extcredits8').notNull().default(0),
    reason: varchar('reason', { length: 255 }).notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('idx_mr_credit_log_user').on(t.userId, t.createdAt)],
);
