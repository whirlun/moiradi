import type { DbHandle } from './client.js';
import { createMysqlDmStore } from './dialects/mysql/dm-store.js';
import { createPostgresDmStore } from './dialects/postgres/dm-store.js';
import type { PaginatedResult } from './forum-store.js';

export type DmConversationType = 'direct' | 'group';

export interface DmConversationRecord {
  readonly id: number;
  readonly type: DmConversationType;
  readonly subject: string;
  readonly creatorId: number;
  readonly lastMessageAt: Date;
  readonly createdAt: Date;
}

export interface DmConversationSummary extends DmConversationRecord {
  readonly unreadCount: number;
  readonly lastReadMessageId: number;
  readonly isMuted: boolean;
}

export interface DmParticipantRecord {
  readonly id: number;
  readonly conversationId: number;
  readonly userId: number;
  readonly lastReadMessageId: number;
  readonly unreadCount: number;
  readonly isMuted: boolean;
  readonly joinedAt: Date;
}

export interface DmMessageRecord {
  readonly id: number;
  readonly conversationId: number;
  readonly senderId: number;
  readonly body: string;
  readonly createdAt: Date;
  readonly deletedAt: Date | null;
}

export interface DmStore {
  findOrCreateDirectConversation(
    userA: number,
    userB: number,
    now: Date,
  ): Promise<DmConversationRecord>;
  createGroupConversation(
    creatorId: number,
    participantIds: readonly number[],
    subject: string,
    now: Date,
  ): Promise<DmConversationRecord>;
  listConversationsForUser(
    userId: number,
    page?: number,
    pageSize?: number,
  ): Promise<PaginatedResult<DmConversationSummary>>;
  listParticipants(conversationId: number): Promise<readonly DmParticipantRecord[]>;
  isParticipant(conversationId: number, userId: number): Promise<boolean>;
  isBlockedBetween(userA: number, userB: number): Promise<boolean>;
  sendMessage(
    conversationId: number,
    senderId: number,
    body: string,
    now: Date,
  ): Promise<DmMessageRecord>;
  listMessages(
    conversationId: number,
    page?: number,
    pageSize?: number,
  ): Promise<PaginatedResult<DmMessageRecord>>;
  markConversationRead(
    conversationId: number,
    userId: number,
    lastReadMessageId: number,
  ): Promise<void>;
  setMuted(conversationId: number, userId: number, isMuted: boolean): Promise<void>;
  softDeleteMessage(messageId: number, senderId: number, now: Date): Promise<boolean>;
}

export function createDmStore(handle: DbHandle): DmStore {
  switch (handle.dialect) {
    case 'mysql':
      return createMysqlDmStore(handle.db);
    case 'postgres':
      return createPostgresDmStore(handle.db);
  }
}
