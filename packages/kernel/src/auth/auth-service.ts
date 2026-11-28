import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { UserStatus } from '@moiradi/shared';
import {
  type LegacySecquesInput,
  type StoredCredential,
  authenticateAndUpgradeCredential,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
} from './password.js';

const FORMHASH_WINDOW_SEC = 1800; // 30-minute rolling CSRF window
const DEFAULT_SESSION_TTL_SEC = 60 * 60 * 24 * 30; // 30 days

export interface AuthUserSummary {
  readonly id: number;
  readonly username: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly status: UserStatus;
  readonly primaryRoleId: number | null;
  readonly roleSlugs: readonly string[];
}

export interface AuthSessionRecord {
  readonly id: string;
  readonly userId: number;
  readonly tokenHash: string;
  readonly ip: string;
  readonly userAgent: string;
  readonly deviceLabel: string;
  readonly expiresAt: Date;
  readonly lastActiveAt: Date;
  readonly revokedAt: Date | null;
}

export interface AuthStore {
  findUserForLogin(
    identifier: string,
  ): Promise<{ readonly user: AuthUserSummary; readonly credential: StoredCredential } | null>;
  findUserById(userId: number): Promise<AuthUserSummary | null>;
  upgradeCredential(userId: number, passwordHash: string): Promise<void>;
  createSession(session: AuthSessionRecord): Promise<void>;
  findSessionByTokenHash(tokenHash: string): Promise<AuthSessionRecord | null>;
  revokeSessionByTokenHash(tokenHash: string, revokedAt: Date): Promise<void>;
  revokeAllSessionsForUser(userId: number, revokedAt: Date): Promise<void>;
}

export interface RequestAuthContext {
  readonly userId: number | null;
  readonly username: string;
  readonly primaryRoleId: number | null;
  readonly roleSlugs: readonly string[];
  readonly sessionId: string;
  /** 128-bit (32 hex chars) session-bound CSRF token. */
  readonly csrfToken: string;
  readonly clientIp: string;
}

export interface LoginInput {
  readonly identifier: string;
  readonly password: string;
  readonly secques?: LegacySecquesInput;
  readonly ip: string;
  readonly userAgent: string;
  readonly deviceLabel?: string;
}

export type LoginResult =
  | {
      readonly ok: true;
      readonly rawToken: string;
      readonly session: AuthSessionRecord;
      readonly user: AuthUserSummary;
      readonly upgraded: boolean;
    }
  | {
      readonly ok: false;
      readonly code: 'INVALID_CREDENTIALS' | 'ACCOUNT_INACTIVE' | 'REQUIRES_SECQUES';
      readonly requiresSecques: boolean;
    };

export interface AuthServiceOptions {
  readonly store: AuthStore;
  readonly sessionSecret: string;
  readonly sessionTtlSec?: number;
  readonly now?: () => Date;
}

const CSRF_HEX_LEN = 32; // 128-bit CSRF token

function csrfBucket(nowSec: number): number {
  return Math.floor(nowSec / FORMHASH_WINDOW_SEC);
}

/**
 * Generates a 128-bit (32 hex chars) session-bound CSRF token.
 */
export function computeCsrfToken(
  sessionId: string,
  userId: number | null,
  username: string,
  sessionSecret: string,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const bucket = csrfBucket(nowSec);
  return createHmac('sha256', sessionSecret)
    .update(`csrf|${bucket}|${sessionId}|${userId ?? 0}|${username}`, 'utf8')
    .digest('hex')
    .slice(0, CSRF_HEX_LEN);
}

/**
 * Verifies a 128-bit CSRF token against the current and previous 30-minute bucket
 * so open forms do not fail at bucket boundaries.
 */
export function verifyCsrfToken(
  candidate: string,
  sessionId: string,
  userId: number | null,
  username: string,
  sessionSecret: string,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  if (candidate.length !== CSRF_HEX_LEN) {
    return false;
  }
  const candBuf = Buffer.from(candidate, 'utf8');
  for (const offset of [0, -FORMHASH_WINDOW_SEC]) {
    const expected = computeCsrfToken(sessionId, userId, username, sessionSecret, nowSec + offset);
    const expBuf = Buffer.from(expected, 'utf8');
    if (candBuf.length === expBuf.length && timingSafeEqual(candBuf, expBuf)) {
      return true;
    }
  }
  return false;
}

export class AuthService {
  private readonly store: AuthStore;
  private readonly sessionSecret: string;
  private readonly sessionTtlSec: number;
  private readonly now: () => Date;

  constructor(options: AuthServiceOptions) {
    if (!options.sessionSecret) {
      throw new Error('AuthService requires a non-empty sessionSecret.');
    }
    this.store = options.store;
    this.sessionSecret = options.sessionSecret;
    this.sessionTtlSec = options.sessionTtlSec ?? DEFAULT_SESSION_TTL_SEC;
    this.now = options.now ?? (() => new Date());
  }

  public async loginWithPassword(input: LoginInput): Promise<LoginResult> {
    const found = await this.store.findUserForLogin(input.identifier.trim());
    if (!found) {
      return { ok: false, code: 'INVALID_CREDENTIALS', requiresSecques: false };
    }

    if (found.user.status !== 'active') {
      return { ok: false, code: 'ACCOUNT_INACTIVE', requiresSecques: false };
    }

    const authResult = await authenticateAndUpgradeCredential(
      input.password,
      found.credential,
      (next) => this.store.upgradeCredential(found.user.id, next),
      input.secques,
    );

    if (!authResult.authenticated) {
      return {
        ok: false,
        code: authResult.requiresSecques ? 'REQUIRES_SECQUES' : 'INVALID_CREDENTIALS',
        requiresSecques: authResult.requiresSecques,
      };
    }

    const now = this.now();
    const { rawToken, tokenHash } = generateSessionToken();
    const session: AuthSessionRecord = {
      id: randomUUID(),
      userId: found.user.id,
      tokenHash,
      ip: input.ip,
      userAgent: input.userAgent.slice(0, 512),
      deviceLabel: input.deviceLabel ?? '',
      expiresAt: new Date(now.getTime() + this.sessionTtlSec * 1000),
      lastActiveAt: now,
      revokedAt: null,
    };

    await this.store.createSession(session);
    return {
      ok: true,
      rawToken,
      session,
      user: found.user,
      upgraded: authResult.upgraded,
    };
  }

  public async resolveSession(
    rawToken: string | undefined,
    clientIp: string,
  ): Promise<RequestAuthContext> {
    const now = this.now();
    const nowSec = Math.floor(now.getTime() / 1000);

    if (rawToken) {
      const tokenHash = hashSessionToken(rawToken);
      const session = await this.store.findSessionByTokenHash(tokenHash);
      if (session && session.revokedAt === null && session.expiresAt.getTime() > now.getTime()) {
        const user = await this.store.findUserById(session.userId);
        if (user && user.status === 'active') {
          const csrfToken = computeCsrfToken(
            session.id,
            user.id,
            user.username,
            this.sessionSecret,
            nowSec,
          );
          return {
            userId: user.id,
            username: user.username,
            primaryRoleId: user.primaryRoleId,
            roleSlugs: user.roleSlugs,
            sessionId: session.id,
            csrfToken,
            clientIp,
          };
        }
      }
    }

    // Unauthenticated guest context
    const guestCsrf = computeCsrfToken('', null, '', this.sessionSecret, nowSec);
    return {
      userId: null,
      username: '',
      primaryRoleId: null,
      roleSlugs: ['guest'],
      sessionId: '',
      csrfToken: guestCsrf,
      clientIp,
    };
  }

  public async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) {
      return;
    }
    await this.store.revokeSessionByTokenHash(hashSessionToken(rawToken), this.now());
  }

  public async revokeAllSessions(userId: number): Promise<void> {
    await this.store.revokeAllSessionsForUser(userId, this.now());
  }

  public async changePassword(
    userId: number,
    currentPassword: string,
    newPassword: string,
  ): Promise<
    | { readonly ok: true }
    | {
        readonly ok: false;
        readonly code: 'USER_NOT_FOUND' | 'INVALID_CURRENT_PASSWORD' | 'WEAK_PASSWORD';
      }
  > {
    if (newPassword.length < 8) {
      return { ok: false, code: 'WEAK_PASSWORD' };
    }
    const user = await this.store.findUserById(userId);
    if (!user) {
      return { ok: false, code: 'USER_NOT_FOUND' };
    }
    const found = await this.store.findUserForLogin(user.username);
    if (!found) {
      return { ok: false, code: 'USER_NOT_FOUND' };
    }
    const check = await authenticateAndUpgradeCredential(
      currentPassword,
      found.credential,
      async () => {},
    );
    if (!check.authenticated) {
      return { ok: false, code: 'INVALID_CURRENT_PASSWORD' };
    }
    const nextHash = await hashPassword(newPassword);
    await this.store.upgradeCredential(userId, nextHash);
    return { ok: true };
  }
}
