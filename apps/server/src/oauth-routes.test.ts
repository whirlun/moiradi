import {
  type AuthSessionRecord,
  type AuthStore,
  type AuthUserSummary,
  type StoredCredential,
  hashPassword,
} from '@moiradi/kernel';
import {
  OAUTH_PLUGIN_ID,
  OAUTH_PROFILE_FETCHER_TOKEN,
  type OAuthProfileFetcher,
  oauthPlugin,
} from '@moiradi/plugin-oauth';
import { definePlugin } from '@moiradi/plugin-sdk';
import { describe, expect, it } from 'vitest';
import { createServer } from './index.js';

function createTestAuthStore(pwHash: string): AuthStore {
  let nextId = 2;
  const users = new Map<number, AuthUserSummary>([
    [
      1,
      {
        id: 1,
        username: 'alice',
        email: 'alice@example.com',
        displayName: 'Alice',
        status: 'active',
        roleSlugs: ['admin', 'member'],
        primaryRoleId: 1,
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
    async createUser(input) {
      const user: AuthUserSummary = {
        id: nextId++,
        username: input.username,
        email: input.email,
        displayName: input.displayName,
        status: input.status,
        roleSlugs: ['member'],
        primaryRoleId: 2,
      };
      users.set(user.id, user);
      return user;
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

function extractCookies(setCookieHeader: string | string[] | undefined): string {
  if (!setCookieHeader) return '';
  const arr = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  return arr.map((c) => c.split(';')[0] ?? '').join('; ');
}

describe('Ring-0 @fastify/oauth2 routes + Ring-2 @moiradi/plugin-oauth provider pack', () => {
  it('enforces signed browser-bound state cookies, blocks unverified email takeover, mints mr_session, and handles cancellation', async () => {
    const hash = await hashPassword('secret123');
    let nextEmailVerified = false;
    let nextAccountId = 'gh_attacker';

    const mockFetcher: OAuthProfileFetcher = {
      async fetchProfile() {
        return {
          providerAccountId: nextAccountId,
          email: 'alice@example.com',
          emailVerified: nextEmailVerified,
          username: 'extuser',
          displayName: 'External User',
          avatarUrl: null,
        };
      },
    };

    const fetcherProvider = definePlugin({
      manifest: { id: '@moiradi/test-oauth-fetcher', name: 'Fetcher', version: '0.1.0', ring: 1 },
      register(ctx) {
        ctx.services.provide(OAUTH_PROFILE_FETCHER_TOKEN, mockFetcher);
      },
    });

    const { app, kernel } = await createServer({
      renderMode: 'all-native',
      authStore: createTestAuthStore(hash),
      extraPlugins: [fetcherProvider, oauthPlugin],
      oauthExchangeTokenOverride: async () => ({ accessToken: 'tok_test_123' }),
    });

    kernel.updatePluginSettings(OAUTH_PLUGIN_ID, {
      publicBaseUrl: 'http://localhost:3000',
      allowAutoRegister: true,
      githubEnabled: true,
      githubClientId: 'gh_id',
      githubClientSecret: 'gh_secret',
    });

    try {
      // 1. login.providers slot surfaces GitHub pointing to Ring-0 /api/v1/auth/oauth/github/start
      const loginSlotRes = await app.inject({
        method: 'GET',
        url: '/api/v1/slots?names=login.providers',
      });
      expect(loginSlotRes.statusCode).toBe(200);
      const loginItems =
        (loginSlotRes.json() as { slots: Record<string, Array<{ href?: string }>> }).slots[
          'login.providers'
        ] ?? [];
      expect(loginItems[0]?.href).toBe('/api/v1/auth/oauth/github/start');

      // 2. Start OAuth -> 302 redirect to GitHub AND sets signed HttpOnly state cookie
      const startRes = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/oauth/github/start',
      });
      expect(startRes.statusCode).toBe(302);
      const location = String(startRes.headers.location ?? '');
      expect(location).toContain('https://github.com/login/oauth/authorize');
      const state = new URL(location).searchParams.get('state') ?? '';
      const startCookies = extractCookies(startRes.headers['set-cookie']);
      expect(startCookies).toContain('mr_oauth_state_github=');

      // 3. Login CSRF check: callback WITHOUT browser state cookie is rejected with 400!
      const csrfRes = await app.inject({
        method: 'GET',
        url: `/api/v1/auth/oauth/github/callback?code=abc&state=${encodeURIComponent(state)}`,
      });
      expect(csrfRes.statusCode).toBe(400);

      // 4. Unverified email matching alice@example.com MUST NOT hijack Alice (id=1); provisions new user (id=2)
      nextEmailVerified = false;
      nextAccountId = 'gh_unverified';
      const cbUnverified = await app.inject({
        method: 'GET',
        url: `/api/v1/auth/oauth/github/callback?code=abc&state=${encodeURIComponent(state)}`,
        headers: { cookie: startCookies },
      });
      expect(cbUnverified.statusCode).toBe(302);
      expect(cbUnverified.headers.location).toBe('/');
      const sessionCookie1 = extractCookies(cbUnverified.headers['set-cookie']);
      expect(sessionCookie1).toContain('mr_session=');

      const me1 = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { cookie: sessionCookie1 },
      });
      const me1Body = me1.json() as {
        authenticated: boolean;
        auth: { userId: number; csrfToken: string };
      };
      expect(me1Body.authenticated).toBe(true);
      expect(me1Body.auth.userId).not.toBe(1); // Did NOT hijack Alice!

      // 5. Verified email matching alice@example.com links and signs in as Alice (id=1)
      const start2 = await app.inject({ method: 'GET', url: '/api/v1/auth/oauth/github/start' });
      const state2 = new URL(String(start2.headers.location ?? '')).searchParams.get('state') ?? '';
      const cookies2 = extractCookies(start2.headers['set-cookie']);
      nextEmailVerified = true;
      nextAccountId = 'gh_alice_verified';
      const cbVerified = await app.inject({
        method: 'GET',
        url: `/api/v1/auth/oauth/github/callback?code=xyz&state=${encodeURIComponent(state2)}`,
        headers: { cookie: cookies2 },
      });
      expect(cbVerified.statusCode).toBe(302);
      const aliceCookie = extractCookies(cbVerified.headers['set-cookie']);
      const meAlice = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { cookie: aliceCookie },
      });
      const meAliceBody = meAlice.json() as {
        authenticated: boolean;
        auth: { userId: number; csrfToken: string };
      };
      expect(meAliceBody.auth.userId).toBe(1);

      // 6. User cancellation (?error=access_denied) redirects cleanly to /login?oauth_error=access_denied
      const cancelRes = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/oauth/github/callback?error=access_denied',
      });
      expect(cancelRes.statusCode).toBe(302);
      expect(cancelRes.headers.location).toBe('/login?oauth_error=access_denied');

      // 7. List & unlink linked accounts via Ring-0 endpoints
      const accRes = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/oauth/accounts',
        headers: { cookie: aliceCookie },
      });
      expect(accRes.statusCode).toBe(200);
      expect((accRes.json() as { accounts: unknown[] }).accounts).toHaveLength(1);

      const unlinkRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/oauth/unlink',
        headers: { cookie: aliceCookie, 'x-csrf-token': meAliceBody.auth.csrfToken },
        payload: { provider: 'github' },
      });
      expect(unlinkRes.statusCode).toBe(200);

      // 8. Disabling Ring-2 plugin removes provider from Ring-0 routes immediately
      await kernel.disablePlugin(OAUTH_PLUGIN_ID);
      const disabledStart = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/oauth/github/start',
      });
      expect(disabledStart.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});
