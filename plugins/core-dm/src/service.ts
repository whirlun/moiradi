import type {
  DmConversationRecord,
  DmConversationSummary,
  DmMessageRecord,
  DmStore,
  PaginatedResult,
} from '@moiradi/db';
import type { EventRegistryView } from '@moiradi/plugin-sdk';

export type DmErrorCode = 'FORBIDDEN' | 'USER_BLOCKED' | 'VALIDATION_ERROR' | 'NOT_FOUND';

export class DmError extends Error {
  readonly code: DmErrorCode;

  constructor(code: DmErrorCode, message: string) {
    super(message);
    this.name = 'DmError';
    this.code = code;
  }
}

export interface DmServiceDeps {
  readonly store: DmStore;
  readonly events?: EventRegistryView;
  readonly clock?: () => Date;
}

export const DM_EVENTS = {
  MESSAGE_SENT: 'dm.message.sent',
} as const;

export class DmService {
  private readonly store: DmStore;
  private readonly events: EventRegistryView | undefined;
  private readonly clock: () => Date;

  constructor(deps: DmServiceDeps) {
    this.store = deps.store;
    this.events = deps.events;
    this.clock = deps.clock ?? (() => new Date());
  }

  async startDirectConversation(
    actorUserId: number,
    targetUserId: number,
  ): Promise<DmConversationRecord> {
    if (actorUserId === targetUserId) {
      throw new DmError('VALIDATION_ERROR', 'Cannot start a direct conversation with yourself');
    }
    if (await this.store.isBlockedBetween(actorUserId, targetUserId)) {
      throw new DmError('USER_BLOCKED', 'Direct messaging is blocked between these users');
    }
    return this.store.findOrCreateDirectConversation(actorUserId, targetUserId, this.clock());
  }

  async createGroupConversation(
    creatorId: number,
    participantIds: readonly number[],
    subject: string,
  ): Promise<DmConversationRecord> {
    const cleanSubject = subject.trim();
    if (!cleanSubject || cleanSubject.length > 255) {
      throw new DmError('VALIDATION_ERROR', 'Group conversation subject must be 1-255 characters');
    }
    const others = Array.from(new Set(participantIds.filter((id) => id !== creatorId)));
    if (others.length < 2) {
      throw new DmError('VALIDATION_ERROR', 'Group conversation requires at least 2 other members');
    }
    return this.store.createGroupConversation(creatorId, others, cleanSubject, this.clock());
  }

  async listConversations(
    userId: number,
    page?: number,
    pageSize?: number,
  ): Promise<PaginatedResult<DmConversationSummary>> {
    return this.store.listConversationsForUser(userId, page, pageSize);
  }

  async listMessages(
    conversationId: number,
    actorUserId: number,
    page?: number,
    pageSize?: number,
  ): Promise<PaginatedResult<DmMessageRecord>> {
    if (!(await this.store.isParticipant(conversationId, actorUserId))) {
      throw new DmError('FORBIDDEN', 'You are not a participant in this conversation');
    }
    return this.store.listMessages(conversationId, page, pageSize);
  }

  async sendMessage(
    conversationId: number,
    senderId: number,
    body: string,
  ): Promise<DmMessageRecord> {
    const cleanBody = body.trim();
    if (!cleanBody) {
      throw new DmError('VALIDATION_ERROR', 'Message body cannot be empty');
    }

    const participants = await this.store.listParticipants(conversationId);
    if (!participants.some((p) => p.userId === senderId)) {
      throw new DmError('FORBIDDEN', 'You are not a participant in this conversation');
    }

    // For 1:1 conversations, re-verify neither user has blocked the other
    if (participants.length === 2) {
      const other = participants.find((p) => p.userId !== senderId);
      if (other && (await this.store.isBlockedBetween(senderId, other.userId))) {
        throw new DmError('USER_BLOCKED', 'Direct messaging is blocked between these users');
      }
    }

    const message = await this.store.sendMessage(conversationId, senderId, cleanBody, this.clock());
    if (this.events) {
      await this.events.emit(DM_EVENTS.MESSAGE_SENT, {
        conversationId,
        senderId,
        message,
        recipientUserIds: participants
          .filter((p) => p.userId !== senderId && !p.isMuted)
          .map((p) => p.userId),
      });
    }
    return message;
  }

  async markRead(conversationId: number, userId: number, lastReadMessageId: number): Promise<void> {
    if (!(await this.store.isParticipant(conversationId, userId))) {
      throw new DmError('FORBIDDEN', 'You are not a participant in this conversation');
    }
    await this.store.markConversationRead(conversationId, userId, lastReadMessageId);
  }

  async setMuted(conversationId: number, userId: number, isMuted: boolean): Promise<void> {
    if (!(await this.store.isParticipant(conversationId, userId))) {
      throw new DmError('FORBIDDEN', 'You are not a participant in this conversation');
    }
    await this.store.setMuted(conversationId, userId, isMuted);
  }

  async deleteMessage(messageId: number, senderId: number): Promise<void> {
    const deleted = await this.store.softDeleteMessage(messageId, senderId, this.clock());
    if (!deleted) {
      throw new DmError('NOT_FOUND', `Message ${messageId} not found or not owned by sender`);
    }
  }
}
