import {
  type AuthSessionRecord,
  type AuthStore,
  type StoredCredential,
  hashPassword,
} from '@moiradi/kernel';
import { describe, expect, it } from 'vitest';
import { SESSION_COOKIE_NAME } from './auth-routes.js';
import { createServer } from './index.js';

describe('Fastify Auth Middleware & /api/v1/auth/* routes', () => {
  it('supports login, HttpOnly session cookie, /me resolution, and logout', async () => {
    const pwHash = await hashPassword('moiradi-secret-pw');
    const sessions = new Map<string, AuthSessionRecord>();
    let cred: StoredCredential = { passwordHash: pwHash, legacyUcHash: null, legacyUcSalt: null };
    const user = {
      id: 101,
      username: 'dev_user',
      displayName: 'Dev User',
      email: 'dev@moiradi.local',
      status: 'active' as const,
      primaryRoleId: 10,
      roleSlugs: ['member'],
    };

    const store: AuthStore = {
      async findUserForLogin(id) {
        return id === user.username ? { user, credential: cred } : null;
      },
      async findUserById(uid) {
        return uid === user.id ? user : null;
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

    const { app } = await createServer({ authStore: store, sessionSecret: 'test-secret' });

    try {
      // Guest /me
      const guestRes = await app.inject({ method: 'GET', url: '/api/v1/auth/me' });
      expect(guestRes.statusCode).toBe(200);
      expect(guestRes.json().authenticated).toBe(false);
      expect(guestRes.json().auth.primaryRoleId).toBeNull();

      // Login
      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { identifier: 'dev_user', password: 'moiradi-secret-pw' },
      });
      expect(loginRes.statusCode).toBe(200);
      const setCookie = String(loginRes.headers['set-cookie'] ?? '');
      expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
      expect(setCookie).toContain('HttpOnly');

      const cookiePair = setCookie.split(';')[0] ?? '';

      // Authenticated /me
      const meRes = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { cookie: cookiePair },
      });
      expect(meRes.statusCode).toBe(200);
      expect(meRes.json().authenticated).toBe(true);
      expect(meRes.json().auth.userId).toBe(101);
      const csrfToken = String(meRes.json().auth.csrfToken);
      expect(csrfToken).toHaveLength(32);

      // Logout requires 128-bit X-CSRF-Token
      const logoutRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
        headers: { cookie: cookiePair, 'x-csrf-token': csrfToken },
      });
      expect(logoutRes.statusCode).toBe(200);

      // Post-logout /me reverts to guest
      const afterLogout = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { cookie: cookiePair },
      });
      expect(afterLogout.json().authenticated).toBe(false);
    } finally {
      await app.close();
    }
  });
});
