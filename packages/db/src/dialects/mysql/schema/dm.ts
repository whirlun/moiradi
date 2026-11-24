import {
  boolean,
  datetime,
  index,
  int,
  mysqlEnum,
  mysqlTable,
  text,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';
import { mrUsers } from './ring0.js';

export const mrDmConversations = mysqlTable('mr_dm_conversations', {
  id: int('id', { unsigned: true }).autoincrement().primaryKey(),
  type: mysqlEnum('type', ['direct', 'group']).notNull().default('direct'),
  subject: varchar('subject', { length: 255 }).notNull().default(''),
  creatorId: int('creator_id', { unsigned: true }).notNull(),
  lastMessageAt: datetime('last_message_at').notNull(),
  createdAt: datetime('created_at').notNull(),
});

export const mrDmParticipants = mysqlTable(
  'mr_dm_participants',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    conversationId: int('conversation_id', { unsigned: true })
      .notNull()
      .references(() => mrDmConversations.id, { onDelete: 'cascade' }),
    userId: int('user_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'cascade' }),
    lastReadMessageId: int('last_read_message_id', { unsigned: true }).notNull().default(0),
    unreadCount: int('unread_count', { unsigned: true }).notNull().default(0),
    isMuted: boolean('is_muted').notNull().default(false),
    joinedAt: datetime('joined_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_mr_dm_participant').on(t.conversationId, t.userId),
    index('idx_mr_dm_user').on(t.userId),
  ],
);

export const mrDmMessages = mysqlTable(
  'mr_dm_messages',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    conversationId: int('conversation_id', { unsigned: true })
      .notNull()
      .references(() => mrDmConversations.id, { onDelete: 'cascade' }),
    senderId: int('sender_id', { unsigned: true }).notNull(),
    body: text('body').notNull(),
    createdAt: datetime('created_at').notNull(),
    deletedAt: datetime('deleted_at'),
  },
  (t) => [index('idx_mr_dm_msg_conv_time').on(t.conversationId, t.createdAt)],
);
