import {
  type AuthSessionRecord,
  type AuthStore,
  type StoredCredential,
  hashPassword,
} from '@moiradi/kernel';
import { POLLS_PLUGIN_ID, pollsPlugin } from '@moiradi/plugin-polls';
import { describe, expect, it } from 'vitest';
import { createServer } from './index.js';

function createTestAuthStore(pwHash: string): AuthStore {
  const users = new Map([
    [
      1,
      {
        id: 1,
        username: 'alice',
        email: 'alice@example.com',
        displayName: 'Alice',
        status: 'active' as const,
        roleSlugs: ['admin', 'member'],
        primaryRoleId: 1,
      },
    ],
    [
      2,
      {
        id: 2,
        username: 'bob',
        email: 'bob@example.com',
        displayName: 'Bob',
        status: 'active' as const,
        roleSlugs: ['member'],
        primaryRoleId: 2,
      },
    ],
  ]);
  const cred: StoredCredential = { passwordHash: pwHash, legacyUcHash: null, legacyUcSalt: null };
  const sessions = new Map<string, AuthSessionRecord>();
  return {
    async findUserForLogin(id) {
      for (const user of users.values()) {
        if (id === user.username || id === user.email) {
          return { user, credential: cred };
        }
      }
      return null;
    },
    async findUserById(uid) {
      return users.get(uid) ?? null;
    },
    async upgradeCredential() {},
    async createSession(s) {
      sessions.set(s.tokenHash, s);
    },
    async findSessionByTokenHash(hash) {
      return sessions.get(hash) ?? null;
    },
    async revokeSessionByTokenHash(hash, revokedAt) {
      const s = sessions.get(hash);
      if (s) sessions.set(hash, { ...s, revokedAt });
    },
    async revokeAllSessionsForUser() {},
  };
}

describe('/api/v1/plugins/polls/* endpoints & thread.above_posts slot lifecycle', () => {
  it('creates a poll, renders vote actions in thread.above_posts, records vote, closes poll, and gates on disable', async () => {
    const hash = await hashPassword('secret123');
    const { app, kernel } = await createServer({
      renderMode: 'all-native',
      authStore: createTestAuthStore(hash),
      extraPlugins: [pollsPlugin],
    });

    const loginAs = async (identifier: string) => {
      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { identifier, password: 'secret123' },
      });
      expect(loginRes.statusCode).toBe(200);
      const setCookie = loginRes.headers['set-cookie'];
      const cookie = Array.isArray(setCookie)
        ? setCookie.map((c) => c.split(';')[0]).join('; ')
        : String(setCookie ?? '').split(';')[0];
      const meRes = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { cookie },
      });
      const {
        auth: { csrfToken },
      } = meRes.json() as { auth: { csrfToken: string } };
      return { cookie, csrfToken };
    };

    try {
      const alice = await loginAs('alice');
      const bob = await loginAs('bob');

      // Before creating a poll: thread.above_posts exposes a collapsible "Add Poll" form
      const emptySlotRes = await app.inject({
        method: 'GET',
        url: '/api/v1/slots?names=thread.above_posts&threadId=55',
        headers: { cookie: alice.cookie, 'x-moiradi-locale': 'zh-CN' },
      });
      expect(emptySlotRes.statusCode).toBe(200);
      const emptyItems =
        (
          emptySlotRes.json() as {
            slots: Record<string, Array<{ kind: string; collapsible?: boolean }>>;
          }
        ).slots['thread.above_posts'] ?? [];
      expect(emptyItems[0]).toMatchObject({ kind: 'form', collapsible: true });

      // Kernel status exposes auto-introspected settingsFields for AdminCP
      const pluginStatus = kernel.getStatus().plugins.find((p) => p.id === POLLS_PLUGIN_ID);
      expect(pluginStatus?.settingsFields.some((f) => f.key === 'maxOptions')).toBe(true);

      // Alice creates a poll on thread #55 with hidden pre-vote results
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/v1/plugins/polls/threads/55',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: {
          question: 'Which theme do you prefer?',
          options: ['Light', 'Dark'],
          resultsVisibleBeforeVote: false,
        },
      });
      expect(createRes.statusCode).toBe(201);

      // Bob fetches poll -> counts are masked before voting
      const bobGetBefore = await app.inject({
        method: 'GET',
        url: '/api/v1/plugins/polls/threads/55',
        headers: { cookie: bob.cookie },
      });
      expect(bobGetBefore.statusCode).toBe(200);
      const beforePoll = bobGetBefore.json() as {
        poll: { showResults: boolean; canVote: boolean; options: Array<{ votes: number | null }> };
      };
      expect(beforePoll.poll.showResults).toBe(false);
      expect(beforePoll.poll.canVote).toBe(true);
      expect(beforePoll.poll.options[0]?.votes).toBeNull();

      // thread.above_posts renders 1 card + 2 vote action buttons for Bob
      const slotBefore = await app.inject({
        method: 'GET',
        url: '/api/v1/slots?names=thread.above_posts&threadId=55',
        headers: { cookie: bob.cookie, 'accept-language': 'zh-CN' },
      });
      expect(slotBefore.statusCode).toBe(200);
      const slotBeforeBody = slotBefore.json() as {
        slots: Record<string, Array<{ kind: string; actionEndpoint?: string }>>;
      };
      const itemsBefore = slotBeforeBody.slots['thread.above_posts'] ?? [];
      expect(itemsBefore).toHaveLength(3);
      expect(itemsBefore[0]?.kind).toBe('card');
      expect(itemsBefore[1]).toMatchObject({
        kind: 'action',
        actionEndpoint: '/api/v1/plugins/polls/threads/55/vote',
      });

      // Bob votes for opt_2
      const voteRes = await app.inject({
        method: 'POST',
        url: '/api/v1/plugins/polls/threads/55/vote',
        headers: {
          cookie: bob.cookie,
          'x-csrf-token': bob.csrfToken,
          'accept-language': 'zh-CN',
        },
        payload: { optionIds: ['opt_2'] },
      });
      expect(voteRes.statusCode).toBe(200);
      const voteBody = voteRes.json() as {
        ok: boolean;
        message: string;
        poll: {
          totalVoters: number;
          showResults: boolean;
          options: Array<{ votes: number | null }>;
        };
      };
      expect(voteBody.ok).toBe(true);
      expect(voteBody.message).toContain('投票成功');
      expect(voteBody.poll.totalVoters).toBe(1);
      expect(voteBody.poll.options[1]?.votes).toBe(1);

      // Duplicate vote returns 409 ALREADY_VOTED
      const dupRes = await app.inject({
        method: 'POST',
        url: '/api/v1/plugins/polls/threads/55/vote',
        headers: { cookie: bob.cookie, 'x-csrf-token': bob.csrfToken },
        payload: { optionIds: ['opt_1'] },
      });
      expect(dupRes.statusCode).toBe(409);

      // After voting: thread.above_posts shows the visual progress bar results (no vote buttons)
      const slotAfter = await app.inject({
        method: 'GET',
        url: '/api/v1/slots?names=thread.above_posts&threadId=55',
        headers: { cookie: bob.cookie },
      });
      const itemsAfter =
        (slotAfter.json() as { slots: Record<string, Array<{ kind: string }>> }).slots[
          'thread.above_posts'
        ] ?? [];
      expect(itemsAfter).toHaveLength(1);
      expect(itemsAfter[0]?.kind).toBe('progress');

      // Alice closes the poll
      const closeRes = await app.inject({
        method: 'POST',
        url: '/api/v1/plugins/polls/threads/55/close',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      });
      expect(closeRes.statusCode).toBe(200);
      expect((closeRes.json() as { poll: { isClosed: boolean } }).poll.isClosed).toBe(true);

      // Disabling the plugin gates routes with 503 PLUGIN_DISABLED and strips the slot
      await kernel.disablePlugin(POLLS_PLUGIN_ID);
      const disabledRes = await app.inject({
        method: 'GET',
        url: '/api/v1/plugins/polls/threads/55',
        headers: { cookie: bob.cookie },
      });
      expect(disabledRes.statusCode).toBe(503);
      expect((disabledRes.json() as { error: string }).error).toBe('PLUGIN_DISABLED');
    } finally {
      await app.close();
    }
  });
});
