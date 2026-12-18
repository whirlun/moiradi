import type {
  DmConversationRecord,
  DmMessageRecord,
  DmParticipantRecord,
  DmStore,
} from '@moiradi/db';
import { MoiradiKernel } from '@moiradi/kernel';
import { definePlugin } from '@moiradi/plugin-sdk';
import { describe, expect, it } from 'vitest';
import {
  DM_EVENTS,
  DM_SERVICE_TOKEN,
  DM_STORE_TOKEN,
  type DmService,
  coreDmPlugin,
} from './index.js';

function createMemoryDmStore(blockedPairs: readonly [number, number][] = []): DmStore {
  const convs = new Map<number, DmConversationRecord>();
  const participants: DmParticipantRecord[] = [];
  const messages: DmMessageRecord[] = [];
  let nextConvId = 1;
  let nextPartId = 1;
  let nextMsgId = 1;

  return {
    async findOrCreateDirectConversation(userA, userB, now) {
      for (const conv of convs.values()) {
        if (conv.type !== 'direct') continue;
        const members = participants
          .filter((p) => p.conversationId === conv.id)
          .map((p) => p.userId);
        if (members.includes(userA) && members.includes(userB)) {
          return conv;
        }
      }
      const conv: DmConversationRecord = {
        id: nextConvId++,
        type: 'direct',
        subject: '',
        creatorId: userA,
        lastMessageAt: now,
        createdAt: now,
      };
      convs.set(conv.id, conv);
      for (const uid of [userA, userB]) {
        participants.push({
          id: nextPartId++,
          conversationId: conv.id,
          userId: uid,
          lastReadMessageId: 0,
          unreadCount: 0,
          isMuted: false,
          joinedAt: now,
        });
      }
      return conv;
    },
    async createGroupConversation(creatorId, participantIds, subject, now) {
      const conv: DmConversationRecord = {
        id: nextConvId++,
        type: 'group',
        subject,
        creatorId,
        lastMessageAt: now,
        createdAt: now,
      };
      convs.set(conv.id, conv);
      for (const uid of Array.from(new Set([creatorId, ...participantIds]))) {
        participants.push({
          id: nextPartId++,
          conversationId: conv.id,
          userId: uid,
          lastReadMessageId: 0,
          unreadCount: 0,
          isMuted: false,
          joinedAt: now,
        });
      }
      return conv;
    },
    async listConversationsForUser(userId, page = 1, pageSize = 20) {
      const mine = participants
        .filter((p) => p.userId === userId)
        .map((p) => {
          const conv = convs.get(p.conversationId);
          if (!conv) return null;
          return {
            ...conv,
            unreadCount: p.unreadCount,
            lastReadMessageId: p.lastReadMessageId,
            isMuted: p.isMuted,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime());
      const start = (page - 1) * pageSize;
      return { items: mine.slice(start, start + pageSize), total: mine.length, page, pageSize };
    },
    async listParticipants(conversationId) {
      return participants.filter((p) => p.conversationId === conversationId);
    },
    async isParticipant(conversationId, userId) {
      return participants.some((p) => p.conversationId === conversationId && p.userId === userId);
    },
    async isBlockedBetween(userA, userB) {
      return blockedPairs.some(
        ([a, b]) => (a === userA && b === userB) || (a === userB && b === userA),
      );
    },
    async sendMessage(conversationId, senderId, body, now) {
      const msg: DmMessageRecord = {
        id: nextMsgId++,
        conversationId,
        senderId,
        body,
        createdAt: now,
        deletedAt: null,
      };
      messages.push(msg);
      const conv = convs.get(conversationId);
      if (conv) convs.set(conversationId, { ...conv, lastMessageAt: now });
      for (let i = 0; i < participants.length; i += 1) {
        const p = participants[i];
        if (!p || p.conversationId !== conversationId) continue;
        if (p.userId === senderId) {
          participants[i] = { ...p, lastReadMessageId: msg.id, unreadCount: 0 };
        } else {
          participants[i] = { ...p, unreadCount: p.unreadCount + 1 };
        }
      }
      return msg;
    },
    async listMessages(conversationId, page = 1, pageSize = 50) {
      const list = messages.filter((m) => m.conversationId === conversationId && !m.deletedAt);
      const start = (page - 1) * pageSize;
      return { items: list.slice(start, start + pageSize), total: list.length, page, pageSize };
    },
    async markConversationRead(conversationId, userId, lastReadMessageId) {
      const idx = participants.findIndex(
        (p) => p.conversationId === conversationId && p.userId === userId,
      );
      const cur = participants[idx];
      if (cur) {
        participants[idx] = { ...cur, lastReadMessageId, unreadCount: 0 };
      }
    },
    async setMuted(conversationId, userId, isMuted) {
      const idx = participants.findIndex(
        (p) => p.conversationId === conversationId && p.userId === userId,
      );
      const cur = participants[idx];
      if (cur) {
        participants[idx] = { ...cur, isMuted };
      }
    },
    async softDeleteMessage(messageId, senderId, now) {
      const idx = messages.findIndex(
        (m) => m.id === messageId && m.senderId === senderId && !m.deletedAt,
      );
      const cur = messages[idx];
      if (!cur) return false;
      messages[idx] = { ...cur, deletedAt: now };
      return true;
    },
  };
}

describe('@moiradi/plugin-dm', () => {
  it('supports direct & group DMs, unread tracking, block enforcement, mute filtering, and soft delete', async () => {
    const store = createMemoryDmStore([[10, 99]]);
    const sentNotifications: number[][] = [];

    const harness = definePlugin({
      manifest: { id: 'dm-harness', name: 'Harness', version: '0.1.0' },
      register(ctx) {
        ctx.services.provide(DM_STORE_TOKEN, store);
        ctx.events.on<{ recipientUserIds: number[] }>(DM_EVENTS.MESSAGE_SENT, (p) => {
          sentNotifications.push(p.recipientUserIds);
        });
      },
    });

    const kernel = new MoiradiKernel();
    kernel.registerPlugin(harness);
    kernel.registerCorePlugin(coreDmPlugin);
    await kernel.start();

    const dm = kernel.getService<DmService>(DM_SERVICE_TOKEN);

    // Blocked user rejected
    await expect(dm.startDirectConversation(10, 99)).rejects.toMatchObject({
      code: 'USER_BLOCKED',
    });

    // Direct conversation is idempotent
    const conv1 = await dm.startDirectConversation(10, 20);
    const conv1Again = await dm.startDirectConversation(20, 10);
    expect(conv1Again.id).toBe(conv1.id);

    // Non-participant cannot send or read
    await expect(dm.sendMessage(conv1.id, 30, 'Intruder')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    // Send message -> recipient unread increments + event emitted
    const msg = await dm.sendMessage(conv1.id, 10, 'Hey Bob!');
    const bobConvs = await dm.listConversations(20);
    expect(bobConvs.items[0]?.unreadCount).toBe(1);
    expect(sentNotifications[0]).toEqual([20]);

    // Mark read resets unreadCount
    await dm.markRead(conv1.id, 20, msg.id);
    expect((await dm.listConversations(20)).items[0]?.unreadCount).toBe(0);

    // Muted recipient is omitted from event recipientUserIds
    await dm.setMuted(conv1.id, 20, true);
    await dm.sendMessage(conv1.id, 10, 'Quiet ping');
    expect(sentNotifications[1]).toEqual([]);

    // Soft delete message
    await dm.deleteMessage(msg.id, 10);
    const remaining = await dm.listMessages(conv1.id, 10);
    expect(remaining.total).toBe(1);
  });

  it('starts direct DM by targetUsername and enriches direct conversation subjects with peer username', async () => {
    const store = createMemoryDmStore();
    const fakeProfiles = new Map([
      [
        20,
        {
          id: 20,
          username: 'alice',
          displayName: 'Alice Wonderland',
          avatarUrl: null,
          bio: null,
          location: null,
          website: null,
          signatureRaw: null,
          roleSlugs: ['member'],
          threadsCount: 0,
          postsCount: 0,
          followersCount: 0,
          followingCount: 0,
          createdAt: new Date(),
        },
      ],
    ]);

    const harness = definePlugin({
      manifest: { id: 'dm-profile-harness', name: 'Harness', version: '0.1.0' },
      register(ctx) {
        ctx.services.provide(DM_STORE_TOKEN, store);
        ctx.services.provide('db.userProfileStore', {
          findPublicProfileByUsername: async (u: string) =>
            u === 'alice' ? (fakeProfiles.get(20) ?? null) : null,
          findPublicProfilesByIds: async () => fakeProfiles,
        });
      },
    });

    const kernel = new MoiradiKernel();
    kernel.registerPlugin(harness);
    kernel.registerCorePlugin(coreDmPlugin);
    await kernel.start();

    const createRes = await kernel.dispatchCoreRoute('POST', '/dm/conversations/direct', {
      query: {},
      body: { targetUsername: '@alice' },
      headers: {},
      auth: { userId: 10, username: 'admin', roleSlugs: ['admin'] },
      locale: 'en-US',
    });
    expect(createRes?.status).toBe(201);

    const listRes = await kernel.dispatchCoreRoute('GET', '/dm/conversations', {
      query: {},
      body: undefined,
      headers: {},
      auth: { userId: 10, username: 'admin', roleSlugs: ['admin'] },
      locale: 'en-US',
    });
    expect(listRes?.status).toBe(200);
    const body = listRes?.body as { items: Array<{ subject: string }> };
    expect(body.items[0]?.subject).toBe('Alice Wonderland (@alice)');
  });
});
