import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { DmConversationRecord, DmConversationType, DmStore } from '../../dm-store.js';
import type { PostgresMoiradiDb } from './client.js';
import { pgMrDmConversations, pgMrDmMessages, pgMrDmParticipants } from './schema/dm.js';
import { pgMrUserRelations } from './schema/forum.js';

function clampPage(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(value)));
}

function toConv(row: typeof pgMrDmConversations.$inferSelect): DmConversationRecord {
  return {
    ...row,
    type: row.type as DmConversationType,
  };
}

export function createPostgresDmStore(db: PostgresMoiradiDb): DmStore {
  return {
    async findOrCreateDirectConversation(userA, userB, now) {
      return db.transaction(async (tx) => {
        const aConvs = await tx
          .select({ conversationId: pgMrDmParticipants.conversationId })
          .from(pgMrDmParticipants)
          .innerJoin(
            pgMrDmConversations,
            eq(pgMrDmConversations.id, pgMrDmParticipants.conversationId),
          )
          .where(and(eq(pgMrDmParticipants.userId, userA), eq(pgMrDmConversations.type, 'direct')));

        if (aConvs.length > 0) {
          const convIds = aConvs.map((c) => c.conversationId);
          const shared = await tx
            .select({ conversationId: pgMrDmParticipants.conversationId })
            .from(pgMrDmParticipants)
            .where(
              and(
                inArray(pgMrDmParticipants.conversationId, convIds),
                eq(pgMrDmParticipants.userId, userB),
              ),
            )
            .limit(1);
          if (shared[0]) {
            const existing = await tx
              .select()
              .from(pgMrDmConversations)
              .where(eq(pgMrDmConversations.id, shared[0].conversationId))
              .limit(1);
            if (existing[0]) {
              return toConv(existing[0]);
            }
          }
        }

        const [convRow] = await tx
          .insert(pgMrDmConversations)
          .values({
            type: 'direct',
            subject: '',
            creatorId: userA,
            lastMessageAt: now,
            createdAt: now,
          })
          .returning();
        if (!convRow) {
          throw new Error('Failed to create direct conversation');
        }

        const uniqueUsers = userA === userB ? [userA] : [userA, userB];
        await tx.insert(pgMrDmParticipants).values(
          uniqueUsers.map((uid) => ({
            conversationId: convRow.id,
            userId: uid,
            lastReadMessageId: 0,
            unreadCount: 0,
            isMuted: false,
            joinedAt: now,
          })),
        );

        return toConv(convRow);
      });
    },

    async createGroupConversation(creatorId, participantIds, subject, now) {
      return db.transaction(async (tx) => {
        const [convRow] = await tx
          .insert(pgMrDmConversations)
          .values({
            type: 'group',
            subject,
            creatorId,
            lastMessageAt: now,
            createdAt: now,
          })
          .returning();
        if (!convRow) {
          throw new Error('Failed to create group conversation');
        }

        const members = Array.from(new Set([creatorId, ...participantIds]));
        await tx.insert(pgMrDmParticipants).values(
          members.map((uid) => ({
            conversationId: convRow.id,
            userId: uid,
            lastReadMessageId: 0,
            unreadCount: 0,
            isMuted: false,
            joinedAt: now,
          })),
        );

        return toConv(convRow);
      });
    },

    async listConversationsForUser(userId, page, pageSize) {
      const p = clampPage(page, 1, 10_000);
      const ps = clampPage(pageSize, 20, 100);
      const offset = (p - 1) * ps;

      const [rows, countRows] = await Promise.all([
        db
          .select({
            id: pgMrDmConversations.id,
            type: pgMrDmConversations.type,
            subject: pgMrDmConversations.subject,
            creatorId: pgMrDmConversations.creatorId,
            lastMessageAt: pgMrDmConversations.lastMessageAt,
            createdAt: pgMrDmConversations.createdAt,
            unreadCount: pgMrDmParticipants.unreadCount,
            lastReadMessageId: pgMrDmParticipants.lastReadMessageId,
            isMuted: pgMrDmParticipants.isMuted,
          })
          .from(pgMrDmParticipants)
          .innerJoin(
            pgMrDmConversations,
            eq(pgMrDmConversations.id, pgMrDmParticipants.conversationId),
          )
          .where(eq(pgMrDmParticipants.userId, userId))
          .orderBy(desc(pgMrDmConversations.lastMessageAt), desc(pgMrDmConversations.id))
          .limit(ps)
          .offset(offset),
        db
          .select({ count: sql<number>`COUNT(*)` })
          .from(pgMrDmParticipants)
          .where(eq(pgMrDmParticipants.userId, userId)),
      ]);

      return {
        items: rows.map((r) => ({ ...r, type: r.type as DmConversationType })),
        total: Number(countRows[0]?.count ?? 0),
        page: p,
        pageSize: ps,
      };
    },

    async listParticipants(conversationId) {
      return db
        .select()
        .from(pgMrDmParticipants)
        .where(eq(pgMrDmParticipants.conversationId, conversationId))
        .orderBy(asc(pgMrDmParticipants.id));
    },

    async isParticipant(conversationId, userId) {
      const rows = await db
        .select({ id: pgMrDmParticipants.id })
        .from(pgMrDmParticipants)
        .where(
          and(
            eq(pgMrDmParticipants.conversationId, conversationId),
            eq(pgMrDmParticipants.userId, userId),
          ),
        )
        .limit(1);
      return rows.length > 0;
    },

    async isBlockedBetween(userA, userB) {
      const rows = await db
        .select({ userId: pgMrUserRelations.userId })
        .from(pgMrUserRelations)
        .where(
          and(
            eq(pgMrUserRelations.relationType, 'block'),
            or(
              and(eq(pgMrUserRelations.userId, userA), eq(pgMrUserRelations.targetUserId, userB)),
              and(eq(pgMrUserRelations.userId, userB), eq(pgMrUserRelations.targetUserId, userA)),
            ),
          ),
        )
        .limit(1);
      return rows.length > 0;
    },

    async sendMessage(conversationId, senderId, body, now) {
      return db.transaction(async (tx) => {
        const [msg] = await tx
          .insert(pgMrDmMessages)
          .values({
            conversationId,
            senderId,
            body,
            createdAt: now,
            deletedAt: null,
          })
          .returning();
        if (!msg) {
          throw new Error('Failed to send DM message');
        }

        await tx
          .update(pgMrDmConversations)
          .set({ lastMessageAt: now })
          .where(eq(pgMrDmConversations.id, conversationId));

        await tx
          .update(pgMrDmParticipants)
          .set({ unreadCount: sql`${pgMrDmParticipants.unreadCount} + 1` })
          .where(
            and(
              eq(pgMrDmParticipants.conversationId, conversationId),
              ne(pgMrDmParticipants.userId, senderId),
            ),
          );

        await tx
          .update(pgMrDmParticipants)
          .set({ lastReadMessageId: msg.id, unreadCount: 0 })
          .where(
            and(
              eq(pgMrDmParticipants.conversationId, conversationId),
              eq(pgMrDmParticipants.userId, senderId),
            ),
          );

        return msg;
      });
    },

    async listMessages(conversationId, page, pageSize) {
      const p = clampPage(page, 1, 10_000);
      const ps = clampPage(pageSize, 50, 100);
      const offset = (p - 1) * ps;

      const condition = and(
        eq(pgMrDmMessages.conversationId, conversationId),
        isNull(pgMrDmMessages.deletedAt),
      );

      const [items, countRows] = await Promise.all([
        db
          .select()
          .from(pgMrDmMessages)
          .where(condition)
          .orderBy(asc(pgMrDmMessages.createdAt), asc(pgMrDmMessages.id))
          .limit(ps)
          .offset(offset),
        db.select({ count: sql<number>`COUNT(*)` }).from(pgMrDmMessages).where(condition),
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
        .update(pgMrDmParticipants)
        .set({ lastReadMessageId, unreadCount: 0 })
        .where(
          and(
            eq(pgMrDmParticipants.conversationId, conversationId),
            eq(pgMrDmParticipants.userId, userId),
          ),
        );
    },

    async setMuted(conversationId, userId, isMuted) {
      await db
        .update(pgMrDmParticipants)
        .set({ isMuted })
        .where(
          and(
            eq(pgMrDmParticipants.conversationId, conversationId),
            eq(pgMrDmParticipants.userId, userId),
          ),
        );
    },

    async softDeleteMessage(messageId, senderId, now) {
      const updated = await db
        .update(pgMrDmMessages)
        .set({ deletedAt: now })
        .where(
          and(
            eq(pgMrDmMessages.id, messageId),
            eq(pgMrDmMessages.senderId, senderId),
            isNull(pgMrDmMessages.deletedAt),
          ),
        )
        .returning({ id: pgMrDmMessages.id });
      return updated.length > 0;
    },
  };
}
