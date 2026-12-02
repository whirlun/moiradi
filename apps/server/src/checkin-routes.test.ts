import {
  type AuthSessionRecord,
  type AuthStore,
  type StoredCredential,
  hashPassword,
} from '@moiradi/kernel';
import { CHECKIN_PLUGIN_ID, checkinPlugin } from '@moiradi/plugin-checkin';
import { describe, expect, it } from 'vitest';
import { createServer } from './index.js';

function createTestAuthStore(pwHash: string): AuthStore {
  const user = {
    id: 1,
    username: 'alice',
    email: 'alice@example.com',
    displayName: 'Alice',
    status: 'active' as const,
    roleSlugs: ['admin', 'member'],
    primaryRoleId: 1,
  };
  let cred: StoredCredential = { passwordHash: pwHash, legacyUcHash: null, legacyUcSalt: null };
  const sessions = new Map<string, AuthSessionRecord>();
  return {
    async findUserForLogin(id) {
      return id === 'alice' || id === user.email ? { user, credential: cred } : null;
    },
    async findUserById(uid) {
      return uid === 1 ? user : null;
    },
    async upgradeCredential(_uid, passwordHash) {
      cred = { passwordHash, legacyUcHash: null, legacyUcSalt: null, legacyUcSecques: null };
    },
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

describe('/api/v1/plugins/checkin/* endpoints & live slot transition', () => {
  it('claims daily check-in, transitions header slot from action to badge, and gates routes when disabled', async () => {
    const hash = await hashPassword('secret123');
    const { app, kernel } = await createServer({
      renderMode: 'all-native',
      authStore: createTestAuthStore(hash),
      extraPlugins: [checkinPlugin],
    });

    try {
      // Login as alice
      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { identifier: 'alice', password: 'secret123' },
      });
      expect(loginRes.statusCode).toBe(200);
      const setCookie = loginRes.headers['set-cookie'];
      const cookieHeader = Array.isArray(setCookie)
        ? setCookie.map((c) => c.split(';')[0]).join('; ')
        : String(setCookie ?? '').split(';')[0];
      const meRes = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { cookie: cookieHeader },
      });
      const {
        auth: { csrfToken },
      } = meRes.json() as { auth: { csrfToken: string } };

      // Before claim: header.actions has an action button
      const slotBefore = await app.inject({
        method: 'GET',
        url: '/api/v1/slots?names=header.actions,forum.top',
        headers: { cookie: cookieHeader, 'accept-language': 'zh-CN' },
      });
      expect(slotBefore.statusCode).toBe(200);
      const beforeBody = slotBefore.json() as {
        slots: Record<string, Array<{ kind: string; label?: string; actionEndpoint?: string }>>;
      };
      expect(beforeBody.slots['header.actions']?.[0]).toMatchObject({
        kind: 'action',
        actionEndpoint: '/api/v1/plugins/checkin/claim',
      });
      expect(beforeBody.slots['forum.top']).toHaveLength(1);

      // Claim daily check-in
      const claimRes = await app.inject({
        method: 'POST',
        url: '/api/v1/plugins/checkin/claim',
        headers: {
          cookie: cookieHeader,
          'x-csrf-token': csrfToken,
          'accept-language': 'zh-CN',
        },
        payload: {},
      });
      expect(claimRes.statusCode).toBe(200);
      const claimBody = claimRes.json() as { ok: boolean; message: string };
      expect(claimBody.ok).toBe(true);
      expect(claimBody.message).toContain('签到成功');

      // Duplicate claim rejected with 409
      const dupRes = await app.inject({
        method: 'POST',
        url: '/api/v1/plugins/checkin/claim',
        headers: { cookie: cookieHeader, 'x-csrf-token': csrfToken },
        payload: {},
      });
      expect(dupRes.statusCode).toBe(409);

      // After claim: header.actions flips to success badge and forum.top banner disappears
      const slotAfter = await app.inject({
        method: 'GET',
        url: '/api/v1/slots?names=header.actions,forum.top',
        headers: { cookie: cookieHeader, 'accept-language': 'zh-CN' },
      });
      const afterBody = slotAfter.json() as {
        slots: Record<string, Array<{ kind: string; label?: string }>>;
      };
      expect(afterBody.slots['header.actions']?.[0]).toMatchObject({
        kind: 'badge',
        label: '已签到 · 连续 1 天',
      });
      expect(afterBody.slots['forum.top']).toEqual([]);

      // Standalone plugin page /p/checkin resolves status card + leaderboard list
      const pageRes = await app.inject({
        method: 'GET',
        url: '/api/v1/plugin-pages/checkin',
        headers: { cookie: cookieHeader, 'x-moiradi-locale': 'zh-CN' },
      });
      expect(pageRes.statusCode).toBe(200);
      const pageBody = pageRes.json() as {
        slug: string;
        title: string;
        nodes: Array<{ kind: string }>;
      };
      expect(pageBody.slug).toBe('checkin');
      expect(pageBody.title).toContain('每日签到');
      expect(pageBody.nodes.some((n) => n.kind === 'list')).toBe(true);

      // Disabling plugin gates endpoints with 503 PLUGIN_DISABLED and tears down /p/checkin
      await kernel.disablePlugin(CHECKIN_PLUGIN_ID);
      const disabledRes = await app.inject({
        method: 'GET',
        url: '/api/v1/plugins/checkin/status',
        headers: { cookie: cookieHeader },
      });
      expect(disabledRes.statusCode).toBe(503);
      expect(disabledRes.json()).toMatchObject({ error: 'PLUGIN_DISABLED' });

      const disabledPageRes = await app.inject({
        method: 'GET',
        url: '/api/v1/plugin-pages/checkin',
        headers: { cookie: cookieHeader },
      });
      expect(disabledPageRes.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});
