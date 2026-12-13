import { definePlugin } from '@moiradi/plugin-sdk';
import { describe, expect, it } from 'vitest';
import { MoiradiKernel } from '../kernel.js';
import {
  AUTH_HOOKS,
  AuthService,
  type AuthSessionRecord,
  type AuthStore,
  type AuthUserSummary,
  type CaptchaVerifyState,
  type VerificationTokenRecord,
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
  readonly users: Map<number, AuthUserSummary>;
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
    users: usersById,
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

  it('supports registration, email verification, password reset, and pluggable auth.verifyCaptcha hook', async () => {
    const store = createInMemoryAuthStore([]);
    const tokens: VerificationTokenRecord[] = [];
    let nextId = 100;
    let nextTokId = 1;

    const fullStore: AuthStore = {
      ...store,
      async createUser(input) {
        const user: AuthUserSummary = {
          id: nextId++,
          username: input.username,
          displayName: input.displayName,
          email: input.email,
          status: input.status,
          primaryRoleId: 2,
          roleSlugs: ['member'],
        };
        store.users.set(user.id, user);
        store.creds.set(user.id, {
          passwordHash: input.passwordHash,
          legacyUcHash: null,
          legacyUcSalt: null,
        });
        return user;
      },
      async createVerificationToken(input) {
        const rec: VerificationTokenRecord = {
          id: nextTokId++,
          ...input,
          consumedAt: null,
        };
        tokens.push(rec);
        return rec;
      },
      async consumeVerificationToken(type, tokenHash, now) {
        const idx = tokens.findIndex(
          (t) =>
            t.type === type &&
            t.tokenHash === tokenHash &&
            t.consumedAt === null &&
            t.expiresAt.getTime() > now.getTime(),
        );
        const found = tokens[idx];
        if (!found) return null;
        const consumed: VerificationTokenRecord = { ...found, consumedAt: now };
        tokens[idx] = consumed;
        return consumed;
      },
      async markEmailVerified(userId) {
        const u = store.users.get(userId);
        if (u) store.users.set(userId, { ...u, status: 'active' });
      },
    };

    const kernel = new MoiradiKernel();
    kernel.registerPlugin(
      definePlugin({
        manifest: { id: 'test-captcha', name: 'Test Captcha', version: '0.1.0' },
        register(ctx) {
          ctx.hooks.register<CaptchaVerifyState, Record<string, unknown>>(
            AUTH_HOOKS.VERIFY_CAPTCHA,
            (state, hookCtx) => {
              const { token } = hookCtx ?? {};
              if (token !== 'good-captcha') {
                return { passed: false, reason: 'Captcha token rejected' };
              }
              return state;
            },
          );
        },
      }),
    );
    await kernel.start();

    const service = new AuthService({
      store: fullStore,
      sessionSecret: secret,
      applyHook: (name, init, ctx) => kernel.applyHook(name, init, ctx),
    });

    // Captcha hook blocks registration when token is invalid
    const blocked = await service.registerWithPassword({
      username: 'dave',
      email: 'dave@example.com',
      password: 'password123',
      captchaToken: 'bad',
      ip: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(blocked).toMatchObject({ ok: false, code: 'CAPTCHA_FAILED' });

    // Valid captcha succeeds and issues verification token
    const reg = await service.registerWithPassword({
      username: 'dave',
      email: 'dave@example.com',
      password: 'password123',
      captchaToken: 'good-captcha',
      ip: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(reg.ok).toBe(true);
    if (!reg.ok || !reg.verificationToken || !reg.rawToken) return;

    // Email verification token is single-use
    expect(await service.verifyEmailToken(reg.verificationToken)).toEqual({ ok: true });
    expect(await service.verifyEmailToken(reg.verificationToken)).toEqual({
      ok: false,
      code: 'INVALID_OR_EXPIRED_TOKEN',
    });

    // Password reset revokes existing sessions and updates password
    const resetReq = await service.requestPasswordReset({
      identifier: 'dave@example.com',
      captchaToken: 'good-captcha',
      ip: '127.0.0.1',
    });
    expect(resetReq.ok).toBe(true);
    if (!resetReq.ok || !resetReq.resetToken) return;

    const confirm = await service.confirmPasswordReset({
      token: resetReq.resetToken,
      newPassword: 'newpassword456',
    });
    expect(confirm).toEqual({ ok: true });
    expect((await service.resolveSession(reg.rawToken, '127.0.0.1')).userId).toBeNull();

    // New password logs in cleanly
    const relogin = await service.loginWithPassword({
      identifier: 'dave',
      password: 'newpassword456',
      ip: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(relogin.ok).toBe(true);
  });

  it('invokes auth.login.before / auth.register.before veto hooks and emits auth lifecycle events (Unit 8.0)', async () => {
    const baseStore = createInMemoryAuthStore([]);
    let nextUid = 200;
    const store: AuthStore = {
      ...baseStore,
      async createUser(input) {
        const user: AuthUserSummary = {
          id: nextUid++,
          username: input.username,
          email: input.email,
          displayName: input.displayName,
          status: input.status,
          primaryRoleId: 2,
          roleSlugs: ['member'],
        };
        baseStore.users.set(user.id, user);
        baseStore.creds.set(user.id, {
          passwordHash: input.passwordHash,
          legacyUcHash: null,
          legacyUcSalt: null,
        });
        return user;
      },
    };
    const emitted: Array<{ event: string; payload: Record<string, unknown> }> = [];
    let blockNextLogin = false;

    const service = new AuthService({
      store,
      sessionSecret: secret,
      applyHook: async (hookName, initialValue, ctx) => {
        const { username } = ctx;
        if (hookName === 'auth.register.before' && username === 'blockeduser') {
          return { allowed: false, reason: 'Username blocked by plugin' } as typeof initialValue;
        }
        if (hookName === 'auth.login.before' && blockNextLogin) {
          return { allowed: false, reason: 'Login temporarily blocked' } as typeof initialValue;
        }
        return initialValue;
      },
      emitEvent: async (event, payload) => {
        emitted.push({ event, payload });
      },
    });

    // Blocked registration
    const blockedReg = await service.registerWithPassword({
      username: 'blockeduser',
      email: 'blocked@example.com',
      password: 'password123',
      ip: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(blockedReg).toMatchObject({ ok: false, code: 'REGISTRATION_BLOCKED' });

    // Allowed registration emits auth.register.after
    const okReg = await service.registerWithPassword({
      username: 'erin',
      email: 'erin@example.com',
      password: 'password123',
      ip: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(okReg.ok).toBe(true);
    expect(emitted.some((e) => e.event === 'auth.register.after')).toBe(true);

    // Blocked login
    blockNextLogin = true;
    const blockedLogin = await service.loginWithPassword({
      identifier: 'erin',
      password: 'password123',
      ip: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(blockedLogin).toMatchObject({ ok: false, code: 'LOGIN_BLOCKED' });

    // Allowed login + logout emit auth.login.after and auth.logout.after
    blockNextLogin = false;
    const okLogin = await service.loginWithPassword({
      identifier: 'erin',
      password: 'password123',
      ip: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(okLogin.ok).toBe(true);
    if (!okLogin.ok) return;
    expect(emitted.some((e) => e.event === 'auth.login.after')).toBe(true);

    await service.logout(okLogin.rawToken);
    expect(emitted.some((e) => e.event === 'auth.logout.after')).toBe(true);
  });
});
