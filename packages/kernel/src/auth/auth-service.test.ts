import { describe, expect, it } from 'vitest';
import {
  AuthService,
  type AuthSessionRecord,
  type AuthStore,
  type AuthUserSummary,
  computeCsrfToken,
  verifyCsrfToken,
} from './auth-service.js';
import {
  type StoredCredential,
  computeLegacySecques,
  computeLegacyUcenterHash,
  hashPassword,
} from './password.js';

function createInMemoryAuthStore(
  initialUsers: ReadonlyArray<{ readonly user: AuthUserSummary; credential: StoredCredential }>,
): AuthStore & {
  readonly sessions: Map<string, AuthSessionRecord>;
  readonly creds: Map<number, StoredCredential>;
} {
  const usersById = new Map<number, AuthUserSummary>();
  const creds = new Map<number, StoredCredential>();
  const sessions = new Map<string, AuthSessionRecord>();

  for (const entry of initialUsers) {
    usersById.set(entry.user.id, entry.user);
    creds.set(entry.user.id, entry.credential);
  }

  return {
    sessions,
    creds,
    async findUserForLogin(identifier) {
      for (const user of usersById.values()) {
        if (user.username === identifier || user.email === identifier) {
          const cred = creds.get(user.id) ?? {
            passwordHash: null,
            legacyUcHash: null,
            legacyUcSalt: null,
          };
          return { user, credential: cred };
        }
      }
      return null;
    },
    async findUserById(userId) {
      return usersById.get(userId) ?? null;
    },
    async upgradeCredential(userId, passwordHash) {
      creds.set(userId, {
        passwordHash,
        legacyUcHash: null,
        legacyUcSalt: null,
        legacyUcSecques: null,
      });
    },
    async createSession(session) {
      sessions.set(session.tokenHash, session);
    },
    async findSessionByTokenHash(tokenHash) {
      return sessions.get(tokenHash) ?? null;
    },
    async revokeSessionByTokenHash(tokenHash, revokedAt) {
      const existing = sessions.get(tokenHash);
      if (existing) {
        sessions.set(tokenHash, { ...existing, revokedAt });
      }
    },
    async revokeAllSessionsForUser(userId, revokedAt) {
      for (const [k, s] of sessions.entries()) {
        if (s.userId === userId && s.revokedAt === null) {
          sessions.set(k, { ...s, revokedAt });
        }
      }
    },
  };
}

describe('AuthService & 128-bit CSRF', () => {
  const secret = 'super-secret-session-key';

  it('computes and verifies 128-bit session-bound CSRF token across rolling windows', () => {
    const token = computeCsrfToken('sess-1', 42, 'alice', secret, 1_700_000_000);
    expect(token).toHaveLength(32);

    expect(verifyCsrfToken(token, 'sess-1', 42, 'alice', secret, 1_700_000_000)).toBe(true);
    // Still valid in the next 30m bucket (grace window)
    expect(verifyCsrfToken(token, 'sess-1', 42, 'alice', secret, 1_700_001_800)).toBe(true);
    // Expired after 2 buckets
    expect(verifyCsrfToken(token, 'sess-1', 42, 'alice', secret, 1_700_005_400)).toBe(false);
    // Different sessionId rotates token -> rejected
    expect(verifyCsrfToken(token, 'sess-2', 42, 'alice', secret, 1_700_000_000)).toBe(false);
    // Wrong user rejected
    expect(verifyCsrfToken(token, 'sess-1', 99, 'alice', secret, 1_700_000_000)).toBe(false);
    // Short/legacy 8-char token rejected by native 128-bit verifier
    expect(verifyCsrfToken(token.slice(0, 8), 'sess-1', 42, 'alice', secret, 1_700_000_000)).toBe(
      false,
    );
  });

  it('authenticates legacy UCenter + secques user, upgrades credential, creates session, and logs out', async () => {
    const salt = 's12345';
    const secques = computeLegacySecques(2, 'blue');
    const store = createInMemoryAuthStore([
      {
        user: {
          id: 42,
          username: 'alice',
          displayName: 'Alice',
          email: 'alice@example.com',
          status: 'active',
          primaryRoleId: 1,
          roleSlugs: ['admin'],
        },
        credential: {
          passwordHash: null,
          legacyUcHash: computeLegacyUcenterHash('old-pass', salt),
          legacyUcSalt: salt,
          legacyUcSecques: secques,
        },
      },
    ]);

    const service = new AuthService({ store, sessionSecret: secret });

    // Missing secques -> REQUIRES_SECQUES
    const missingSecques = await service.loginWithPassword({
      identifier: 'alice',
      password: 'old-pass',
      ip: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(missingSecques).toEqual({
      ok: false,
      code: 'REQUIRES_SECQUES',
      requiresSecques: true,
    });

    // Valid secques -> upgrades to scrypt and creates session
    const login = await service.loginWithPassword({
      identifier: 'alice@example.com',
      password: 'old-pass',
      secques: { questionId: 2, answer: 'blue' },
      ip: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(login.ok).toBe(true);
    if (!login.ok) return;
    expect(login.upgraded).toBe(true);
    expect(store.creds.get(42)?.legacyUcHash).toBeNull();
    expect(store.creds.get(42)?.legacyUcSecques).toBeNull();

    // Resolve session returns authenticated context with 128-bit csrfToken
    const ctx = await service.resolveSession(login.rawToken, '10.0.0.1');
    expect(ctx.userId).toBe(42);
    expect(ctx.roleSlugs).toEqual(['admin']);
    expect(ctx.csrfToken).toHaveLength(32);
    expect(verifyCsrfToken(ctx.csrfToken, ctx.sessionId, 42, 'alice', secret)).toBe(true);

    // Logout revokes session -> falls back to guest context
    await service.logout(login.rawToken);
    const guestCtx = await service.resolveSession(login.rawToken, '10.0.0.1');
    expect(guestCtx.userId).toBeNull();
    expect(guestCtx.primaryRoleId).toBeNull();
    expect(guestCtx.roleSlugs).toEqual(['guest']);
  });

  it('rejects inactive accounts, unknown users, and revokes all user sessions', async () => {
    const hash = await hashPassword('pw123');
    const store = createInMemoryAuthStore([
      {
        user: {
          id: 7,
          username: 'banned_bob',
          displayName: 'Bob',
          email: null,
          status: 'banned',
          primaryRoleId: 4,
          roleSlugs: ['banned'],
        },
        credential: { passwordHash: hash, legacyUcHash: null, legacyUcSalt: null },
      },
      {
        user: {
          id: 8,
          username: 'carol',
          displayName: 'Carol',
          email: null,
          status: 'active',
          primaryRoleId: 10,
          roleSlugs: ['member'],
        },
        credential: { passwordHash: hash, legacyUcHash: null, legacyUcSalt: null },
      },
    ]);

    const service = new AuthService({ store, sessionSecret: secret });

    expect(
      await service.loginWithPassword({
        identifier: 'banned_bob',
        password: 'pw123',
        ip: '127.0.0.1',
        userAgent: 'test',
      }),
    ).toEqual({ ok: false, code: 'ACCOUNT_INACTIVE', requiresSecques: false });

    expect(
      await service.loginWithPassword({
        identifier: 'nobody',
        password: 'pw123',
        ip: '127.0.0.1',
        userAgent: 'test',
      }),
    ).toEqual({ ok: false, code: 'INVALID_CREDENTIALS', requiresSecques: false });

    const s1 = await service.loginWithPassword({
      identifier: 'carol',
      password: 'pw123',
      ip: '127.0.0.1',
      userAgent: 'device-1',
    });
    const s2 = await service.loginWithPassword({
      identifier: 'carol',
      password: 'pw123',
      ip: '127.0.0.1',
      userAgent: 'device-2',
    });
    expect(s1.ok && s2.ok).toBe(true);
    if (!s1.ok || !s2.ok) return;

    await service.revokeAllSessions(8);
    expect((await service.resolveSession(s1.rawToken, '127.0.0.1')).userId).toBeNull();
    expect((await service.resolveSession(s2.rawToken, '127.0.0.1')).userId).toBeNull();
  });
});
