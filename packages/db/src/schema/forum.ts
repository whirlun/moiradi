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
  tinyint,
  varchar,
} from 'drizzle-orm/mysql-core';
import { mrUsers } from './ring0.js';

export const mrUserStats = mysqlTable('mr_user_stats', {
  userId: int('user_id', { unsigned: true })
    .primaryKey()
    .references(() => mrUsers.id, { onDelete: 'cascade' }),
  extcredits1: int('extcredits1').notNull().default(0),
  extcredits2: int('extcredits2').notNull().default(0),
  extcredits3: int('extcredits3').notNull().default(0),
  extcredits4: int('extcredits4').notNull().default(0),
  extcredits5: int('extcredits5').notNull().default(0),
  extcredits6: int('extcredits6').notNull().default(0),
  extcredits7: int('extcredits7').notNull().default(0),
  extcredits8: int('extcredits8').notNull().default(0),
  posts: int('posts', { unsigned: true }).notNull().default(0),
  threads: int('threads', { unsigned: true }).notNull().default(0),
  digestPosts: int('digest_posts', { unsigned: true }).notNull().default(0),
  friends: int('friends', { unsigned: true }).notNull().default(0),
  followers: int('followers', { unsigned: true }).notNull().default(0),
  following: int('following', { unsigned: true }).notNull().default(0),
  onlineMinutes: int('online_minutes', { unsigned: true }).notNull().default(0),
  views: int('views', { unsigned: true }).notNull().default(0),
});

export const mrForums = mysqlTable(
  'mr_forums',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    parentId: int('parent_id', { unsigned: true }).notNull().default(0),
    type: mysqlEnum('type', ['group', 'forum', 'sub']).notNull().default('forum'),
    name: varchar('name', { length: 128 }).notNull(),
    slug: varchar('slug', { length: 128 }).notNull().default(''),
    description: text('description'),
    rules: text('rules'),
    iconUrl: varchar('icon_url', { length: 512 }),
    displayOrder: int('display_order').notNull().default(0),
    status: tinyint('status').notNull().default(1),
    themeOverrideId: varchar('theme_override_id', { length: 128 }),
    threadsCount: int('threads_count', { unsigned: true }).notNull().default(0),
    postsCount: int('posts_count', { unsigned: true }).notNull().default(0),
    todayPostsCount: int('today_posts_count', { unsigned: true }).notNull().default(0),
    lastPostJson: json('last_post_json').$type<Record<string, unknown>>(),
    createdAt: datetime('created_at').notNull(),
    updatedAt: datetime('updated_at').notNull(),
  },
  (t) => [
    index('idx_mr_forums_parent').on(t.parentId, t.displayOrder),
    index('idx_mr_forums_status').on(t.status),
  ],
);

export const mrForumPermissions = mysqlTable(
  'mr_forum_permissions',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    forumId: int('forum_id', { unsigned: true })
      .notNull()
      .references(() => mrForums.id, { onDelete: 'cascade' }),
    groupId: int('group_id', { unsigned: true }),
    userId: int('user_id', { unsigned: true }),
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

export const mrThreads = mysqlTable(
  'mr_threads',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    forumId: int('forum_id', { unsigned: true })
      .notNull()
      .references(() => mrForums.id, { onDelete: 'cascade' }),
    authorId: int('author_id', { unsigned: true }).notNull(),
    authorName: varchar('author_name', { length: 64 }).notNull(),
    subject: varchar('subject', { length: 255 }).notNull(),
    typeId: int('type_id', { unsigned: true }).notNull().default(0),
    specialType: varchar('special_type', { length: 64 }).notNull().default('normal'),
    readPerm: int('read_perm', { unsigned: true }).notNull().default(0),
    price: int('price').notNull().default(0),
    views: int('views', { unsigned: true }).notNull().default(0),
    replies: int('replies', { unsigned: true }).notNull().default(0),
    displayOrder: tinyint('display_order').notNull().default(0),
    digest: tinyint('digest').notNull().default(0),
    isClosed: boolean('is_closed').notNull().default(false),
    hasAttachment: tinyint('has_attachment', { unsigned: true }).notNull().default(0),
    lastPosterName: varchar('last_poster_name', { length: 64 }).notNull().default(''),
    lastPostAt: datetime('last_post_at').notNull(),
    createdAt: datetime('created_at').notNull(),
    updatedAt: datetime('updated_at').notNull(),
  },
  (t) => [
    index('idx_mr_threads_forum_order').on(t.forumId, t.displayOrder, t.lastPostAt),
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
    authorId: int('author_id', { unsigned: true }).notNull(),
    authorName: varchar('author_name', { length: 64 }).notNull(),
    isFirst: boolean('is_first').notNull().default(false),
    position: int('position', { unsigned: true }).notNull().default(1),
    subject: varchar('subject', { length: 255 }).notNull().default(''),
    contentRaw: mediumtext('content_raw').notNull(),
    contentFormat: mysqlEnum('content_format', ['bbcode', 'markdown', 'html'])
      .notNull()
      .default('bbcode'),
    authorIp: varchar('author_ip', { length: 45 }).notNull().default(''),
    invisible: tinyint('invisible').notNull().default(0),
    anonymous: boolean('anonymous').notNull().default(false),
    usesig: boolean('usesig').notNull().default(true),
    createdAt: datetime('created_at').notNull(),
    updatedAt: datetime('updated_at').notNull(),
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
    threadId: int('thread_id', { unsigned: true }).notNull().default(0),
    postId: int('post_id', { unsigned: true }).notNull().default(0),
    userId: int('user_id', { unsigned: true }).notNull(),
    filename: varchar('filename', { length: 255 }).notNull(),
    storagePath: varchar('storage_path', { length: 512 }).notNull(),
    mimeType: varchar('mime_type', { length: 128 }).notNull().default('application/octet-stream'),
    fileSize: bigint('file_size', { mode: 'number', unsigned: true }).notNull().default(0),
    isImage: boolean('is_image').notNull().default(false),
    width: int('width', { unsigned: true }).notNull().default(0),
    readPerm: int('read_perm', { unsigned: true }).notNull().default(0),
    price: int('price').notNull().default(0),
    downloads: int('downloads', { unsigned: true }).notNull().default(0),
    isRemote: boolean('is_remote').notNull().default(false),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [
    index('idx_mr_attach_thread').on(t.threadId),
    index('idx_mr_attach_post').on(t.postId),
    index('idx_mr_attach_user').on(t.userId),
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
    message: text('message').notNull(),
    payloadJson: json('payload_json').$type<Record<string, unknown>>().notNull().default({}),
    readAt: datetime('read_at'),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [index('idx_mr_notif_user_unread').on(t.userId, t.readAt, t.createdAt)],
);

export const mrCreditLogs = mysqlTable(
  'mr_credit_logs',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    userId: int('user_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'cascade' }),
    operation: varchar('operation', { length: 32 }).notNull(),
    relatedId: int('related_id', { unsigned: true }).notNull().default(0),
    extcredits1: int('extcredits1').notNull().default(0),
    extcredits2: int('extcredits2').notNull().default(0),
    extcredits3: int('extcredits3').notNull().default(0),
    extcredits4: int('extcredits4').notNull().default(0),
    extcredits5: int('extcredits5').notNull().default(0),
    extcredits6: int('extcredits6').notNull().default(0),
    extcredits7: int('extcredits7').notNull().default(0),
    extcredits8: int('extcredits8').notNull().default(0),
    reason: varchar('reason', { length: 255 }).notNull().default(''),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [index('idx_mr_credit_log_user').on(t.userId, t.createdAt)],
);
