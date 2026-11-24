import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { pgMrUsers } from './ring0.js';

export const pgMrDmConversations = pgTable('mr_dm_conversations', {
  id: serial('id').primaryKey(),
  type: varchar('type', { length: 16 }).notNull().default('direct'),
  subject: varchar('subject', { length: 255 }).notNull().default(''),
  creatorId: integer('creator_id').notNull(),
  lastMessageAt: timestamp('last_message_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

export const pgMrDmParticipants = pgTable(
  'mr_dm_participants',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .notNull()
      .references(() => pgMrDmConversations.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => pgMrUsers.id, { onDelete: 'cascade' }),
    lastReadMessageId: integer('last_read_message_id').notNull().default(0),
    unreadCount: integer('unread_count').notNull().default(0),
    isMuted: boolean('is_muted').notNull().default(false),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_mr_dm_participant').on(t.conversationId, t.userId),
    index('idx_mr_dm_user').on(t.userId),
  ],
);

export const pgMrDmMessages = pgTable(
  'mr_dm_messages',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .notNull()
      .references(() => pgMrDmConversations.id, { onDelete: 'cascade' }),
    senderId: integer('sender_id').notNull(),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('idx_mr_dm_msg_conv_time').on(t.conversationId, t.createdAt)],
);
