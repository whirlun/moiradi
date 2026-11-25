import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { DmConversationRecord, DmMessageRecord, DmStore } from '../../dm-store.js';
import type { MysqlMoiradiDb } from './client.js';
import { mrDmConversations, mrDmMessages, mrDmParticipants } from './schema/dm.js';
import { mrUserRelations } from './schema/forum.js';

function clampPage(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(value)));
}

export function createMysqlDmStore(db: MysqlMoiradiDb): DmStore {
  return {
    async findOrCreateDirectConversation(userA, userB, now) {
      return db.transaction(async (tx) => {
        const aConvs = await tx
          .select({ conversationId: mrDmParticipants.conversationId })
          .from(mrDmParticipants)
          .innerJoin(mrDmConversations, eq(mrDmConversations.id, mrDmParticipants.conversationId))
          .where(and(eq(mrDmParticipants.userId, userA), eq(mrDmConversations.type, 'direct')));

        if (aConvs.length > 0) {
          const convIds = aConvs.map((c) => c.conversationId);
          const shared = await tx
            .select({ conversationId: mrDmParticipants.conversationId })
            .from(mrDmParticipants)
            .where(
              and(
                inArray(mrDmParticipants.conversationId, convIds),
                eq(mrDmParticipants.userId, userB),
              ),
            )
            .limit(1);
          if (shared[0]) {
            const existing = await tx
              .select()
              .from(mrDmConversations)
              .where(eq(mrDmConversations.id, shared[0].conversationId))
              .limit(1);
            if (existing[0]) {
              return existing[0];
            }
          }
        }

        const inserted = await tx.insert(mrDmConversations).values({
          type: 'direct',
          subject: '',
          creatorId: userA,
          lastMessageAt: now,
          createdAt: now,
        });
        const convId = Number(inserted[0].insertId);

        const uniqueUsers = userA === userB ? [userA] : [userA, userB];
        await tx.insert(mrDmParticipants).values(
          uniqueUsers.map((uid) => ({
            conversationId: convId,
            userId: uid,
            lastReadMessageId: 0,
            unreadCount: 0,
            isMuted: false,
            joinedAt: now,
          })),
        );

        const conv: DmConversationRecord = {
          id: convId,
          type: 'direct',
          subject: '',
          creatorId: userA,
          lastMessageAt: now,
          createdAt: now,
        };
        return conv;
      });
    },

    async createGroupConversation(creatorId, participantIds, subject, now) {
      return db.transaction(async (tx) => {
        const inserted = await tx.insert(mrDmConversations).values({
          type: 'group',
          subject,
          creatorId,
          lastMessageAt: now,
          createdAt: now,
        });
        const convId = Number(inserted[0].insertId);
        const members = Array.from(new Set([creatorId, ...participantIds]));

        await tx.insert(mrDmParticipants).values(
          members.map((uid) => ({
            conversationId: convId,
            userId: uid,
            lastReadMessageId: 0,
            unreadCount: 0,
            isMuted: false,
            joinedAt: now,
          })),
        );

        return {
          id: convId,
          type: 'group',
          subject,
          creatorId,
          lastMessageAt: now,
          createdAt: now,
        };
      });
    },

    async listConversationsForUser(userId, page, pageSize) {
      const p = clampPage(page, 1, 10_000);
      const ps = clampPage(pageSize, 20, 100);
      const offset = (p - 1) * ps;

      const [items, countRows] = await Promise.all([
        db
          .select({
            id: mrDmConversations.id,
            type: mrDmConversations.type,
            subject: mrDmConversations.subject,
            creatorId: mrDmConversations.creatorId,
            lastMessageAt: mrDmConversations.lastMessageAt,
            createdAt: mrDmConversations.createdAt,
            unreadCount: mrDmParticipants.unreadCount,
            lastReadMessageId: mrDmParticipants.lastReadMessageId,
            isMuted: mrDmParticipants.isMuted,
          })
          .from(mrDmParticipants)
          .innerJoin(mrDmConversations, eq(mrDmConversations.id, mrDmParticipants.conversationId))
          .where(eq(mrDmParticipants.userId, userId))
          .orderBy(desc(mrDmConversations.lastMessageAt), desc(mrDmConversations.id))
          .limit(ps)
          .offset(offset),
        db
          .select({ count: sql<number>`COUNT(*)` })
          .from(mrDmParticipants)
          .where(eq(mrDmParticipants.userId, userId)),
      ]);

      return {
        items,
        total: Number(countRows[0]?.count ?? 0),
        page: p,
        pageSize: ps,
      };
    },

    async listParticipants(conversationId) {
      return db
        .select()
        .from(mrDmParticipants)
        .where(eq(mrDmParticipants.conversationId, conversationId))
        .orderBy(asc(mrDmParticipants.id));
    },

    async isParticipant(conversationId, userId) {
      const rows = await db
        .select({ id: mrDmParticipants.id })
        .from(mrDmParticipants)
        .where(
          and(
            eq(mrDmParticipants.conversationId, conversationId),
            eq(mrDmParticipants.userId, userId),
          ),
        )
        .limit(1);
      return rows.length > 0;
    },

    async isBlockedBetween(userA, userB) {
      const rows = await db
        .select({ userId: mrUserRelations.userId })
        .from(mrUserRelations)
        .where(
          and(
            eq(mrUserRelations.relationType, 'block'),
            or(
              and(eq(mrUserRelations.userId, userA), eq(mrUserRelations.targetUserId, userB)),
              and(eq(mrUserRelations.userId, userB), eq(mrUserRelations.targetUserId, userA)),
            ),
          ),
        )
        .limit(1);
      return rows.length > 0;
    },

    async sendMessage(conversationId, senderId, body, now) {
      return db.transaction(async (tx) => {
        const inserted = await tx.insert(mrDmMessages).values({
          conversationId,
          senderId,
          body,
          createdAt: now,
          deletedAt: null,
        });
        const msgId = Number(inserted[0].insertId);

        await tx
          .update(mrDmConversations)
          .set({ lastMessageAt: now })
          .where(eq(mrDmConversations.id, conversationId));

        await tx
          .update(mrDmParticipants)
          .set({ unreadCount: sql`${mrDmParticipants.unreadCount} + 1` })
          .where(
            and(
              eq(mrDmParticipants.conversationId, conversationId),
              ne(mrDmParticipants.userId, senderId),
            ),
          );

        await tx
          .update(mrDmParticipants)
          .set({ lastReadMessageId: msgId, unreadCount: 0 })
          .where(
            and(
              eq(mrDmParticipants.conversationId, conversationId),
              eq(mrDmParticipants.userId, senderId),
            ),
          );

        const msg: DmMessageRecord = {
          id: msgId,
          conversationId,
          senderId,
          body,
          createdAt: now,
          deletedAt: null,
        };
        return msg;
      });
    },

    async listMessages(conversationId, page, pageSize) {
      const p = clampPage(page, 1, 10_000);
      const ps = clampPage(pageSize, 50, 100);
      const offset = (p - 1) * ps;

      const condition = and(
        eq(mrDmMessages.conversationId, conversationId),
        isNull(mrDmMessages.deletedAt),
      );

      const [items, countRows] = await Promise.all([
        db
          .select()
          .from(mrDmMessages)
          .where(condition)
          .orderBy(asc(mrDmMessages.createdAt), asc(mrDmMessages.id))
          .limit(ps)
          .offset(offset),
        db.select({ count: sql<number>`COUNT(*)` }).from(mrDmMessages).where(condition),
      ]);

      return {
        items,
        total: Number(countRows[0]?.count ?? 0),
        page: p,
        pageSize: ps,
      };
    },

    async markConversationRead(conversationId, userId, lastReadMessageId) {
      await db
        .update(mrDmParticipants)
        .set({ lastReadMessageId, unreadCount: 0 })
        .where(
          and(
            eq(mrDmParticipants.conversationId, conversationId),
            eq(mrDmParticipants.userId, userId),
          ),
        );
    },

    async setMuted(conversationId, userId, isMuted) {
      await db
        .update(mrDmParticipants)
        .set({ isMuted })
        .where(
          and(
            eq(mrDmParticipants.conversationId, conversationId),
            eq(mrDmParticipants.userId, userId),
          ),
        );
    },

    async softDeleteMessage(messageId, senderId, now) {
      const res = await db
        .update(mrDmMessages)
        .set({ deletedAt: now })
        .where(
          and(
            eq(mrDmMessages.id, messageId),
            eq(mrDmMessages.senderId, senderId),
            isNull(mrDmMessages.deletedAt),
          ),
        );
      return Number(res[0].affectedRows ?? 0) > 0;
    },
  };
}
