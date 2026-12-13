import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { MoiradiError, type UserStatus } from '@moiradi/shared';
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
const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000; // 1 hour
const USERNAME_RE = /^[a-zA-Z0-9_-]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const AUTH_HOOKS = {
  VERIFY_CAPTCHA: 'auth.verifyCaptcha',
} as const;

export interface CaptchaVerifyState {
  readonly passed: boolean;
  readonly reason?: string;
}

export interface CaptchaVerifyContext {
  readonly action: 'register' | 'password_reset' | 'login';
  readonly token?: string;
  readonly ip: string;
}

export type VerificationTokenType =
  | 'email_verify'
  | 'password_reset'
  | 'magic_login'
  | 'email_change'
  | 'invite';

export interface VerificationTokenRecord {
  readonly id: number;
  readonly userId: number | null;
  readonly type: VerificationTokenType;
  readonly identifier: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
  readonly consumedAt: Date | null;
  readonly createdAt: Date;
}

export interface CreateUserInput {
  readonly username: string;
  readonly displayName: string;
  readonly email: string;
  readonly passwordHash: string;
  readonly status: UserStatus;
  readonly now: Date;
}

export interface CreateVerificationTokenInput {
  readonly userId: number | null;
  readonly type: VerificationTokenType;
  readonly identifier: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
  readonly createdAt: Date;
}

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
  createUser?(input: CreateUserInput): Promise<AuthUserSummary>;
  createVerificationToken?(input: CreateVerificationTokenInput): Promise<VerificationTokenRecord>;
  consumeVerificationToken?(
    type: VerificationTokenType,
    tokenHash: string,
    now: Date,
  ): Promise<VerificationTokenRecord | null>;
  markEmailVerified?(userId: number, verifiedAt: Date): Promise<void>;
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
      readonly code:
        | 'INVALID_CREDENTIALS'
        | 'ACCOUNT_INACTIVE'
        | 'REQUIRES_SECQUES'
        | 'LOGIN_BLOCKED';
      readonly requiresSecques: boolean;
      readonly message?: string;
    };

export type AuthHookApplier = <TValue>(
  hookName: string,
  initialValue: TValue,
  context: Record<string, unknown>,
) => Promise<TValue>;

export type AuthEventEmitter = (event: string, payload: Record<string, unknown>) => Promise<void>;

export interface AuthGuardHookState {
  readonly allowed: boolean;
  readonly reason?: string;
}

export interface AuthServiceOptions {
  readonly store: AuthStore;
  readonly sessionSecret: string;
  readonly sessionTtlSec?: number;
  readonly applyHook?: AuthHookApplier;
  readonly emitEvent?: AuthEventEmitter;
  readonly requireEmailVerification?: boolean;
  readonly now?: () => Date;
}

export interface RegisterInput {
  readonly username: string;
  readonly email: string;
  readonly password: string;
  readonly displayName?: string;
  readonly captchaToken?: string;
  readonly ip: string;
  readonly userAgent: string;
}

export type RegisterResult =
  | {
      readonly ok: true;
      readonly user: AuthUserSummary;
      readonly rawToken: string | null;
      readonly session: AuthSessionRecord | null;
      readonly verificationToken: string | null;
      readonly requiresEmailVerification: boolean;
    }
  | {
      readonly ok: false;
      readonly code:
        | 'REGISTRATION_UNAVAILABLE'
        | 'REGISTRATION_BLOCKED'
        | 'CAPTCHA_FAILED'
        | 'INVALID_USERNAME'
        | 'INVALID_EMAIL'
        | 'WEAK_PASSWORD'
        | 'USERNAME_TAKEN'
        | 'EMAIL_TAKEN';
      readonly message: string;
    };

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
  private readonly applyHook: AuthHookApplier | undefined;
  private readonly emitEvent: AuthEventEmitter | undefined;
  private readonly requireEmailVerification: boolean;
  private readonly now: () => Date;

  constructor(options: AuthServiceOptions) {
    if (!options.sessionSecret) {
      throw new Error('AuthService requires a non-empty sessionSecret.');
    }
    this.store = options.store;
    this.sessionSecret = options.sessionSecret;
    this.sessionTtlSec = options.sessionTtlSec ?? DEFAULT_SESSION_TTL_SEC;
    this.applyHook = options.applyHook;
    this.emitEvent = options.emitEvent;
    this.requireEmailVerification = options.requireEmailVerification ?? false;
    this.now = options.now ?? (() => new Date());
  }

  private async verifyCaptcha(ctx: CaptchaVerifyContext): Promise<CaptchaVerifyState> {
    if (!this.applyHook) {
      return { passed: true };
    }
    return this.applyHook<CaptchaVerifyState>(
      AUTH_HOOKS.VERIFY_CAPTCHA,
      { passed: true },
      ctx as unknown as Record<string, unknown>,
    );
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

    if (this.applyHook) {
      const guard = await this.applyHook<AuthGuardHookState>(
        'auth.login.before',
        { allowed: true },
        { user: found.user, ip: input.ip, userAgent: input.userAgent },
      );
      if (!guard.allowed) {
        return {
          ok: false,
          code: 'LOGIN_BLOCKED',
          requiresSecques: false,
          ...(guard.reason !== undefined ? { message: guard.reason } : {}),
        };
      }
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
    if (this.emitEvent) {
      await this.emitEvent('auth.login.after', {
        userId: found.user.id,
        username: found.user.username,
        upgraded: authResult.upgraded,
        ip: input.ip,
      });
    }
    return {
      ok: true,
      rawToken,
      session,
      user: found.user,
      upgraded: authResult.upgraded,
    };
  }

  /**
   * Mints a verified session for an already-authenticated user (e.g., via OAuth/SSO Ring-2 plugin).
   */
  public async createSessionForUser(
    userId: number,
    input: { readonly ip: string; readonly userAgent: string; readonly deviceLabel?: string },
  ): Promise<{
    readonly rawToken: string;
    readonly maxAgeSec: number;
    readonly session: AuthSessionRecord;
    readonly user: AuthUserSummary;
  }> {
    const user = await this.store.findUserById(userId);
    if (!user) {
      throw new MoiradiError('USER_NOT_FOUND', 'Account does not exist.', 404);
    }
    if (user.status !== 'active') {
      throw new MoiradiError('ACCOUNT_INACTIVE', `Account is ${user.status}.`, 403);
    }
    const now = this.now();
    const { rawToken, tokenHash } = generateSessionToken();
    const session: AuthSessionRecord = {
      id: randomUUID(),
      userId: user.id,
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
      rawToken,
      maxAgeSec: this.sessionTtlSec,
      session,
      user,
    };
  }

  public async findUserByIdentifier(identifier: string): Promise<AuthUserSummary | null> {
    const found = await this.store.findUserForLogin(identifier.trim());
    return found?.user ?? null;
  }

  public async provisionExternalUser(input: {
    readonly username: string;
    readonly email: string | null;
    readonly displayName: string;
  }): Promise<AuthUserSummary> {
    if (!this.store.createUser) {
      throw new MoiradiError(
        'REGISTRATION_UNAVAILABLE',
        'Automatic account creation is not supported by the current auth store.',
        503,
      );
    }
    const base = input.username
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 24)
      .toLowerCase();
    const candidate = base.length >= 3 ? base : `user_${randomUUID().slice(0, 8)}`;
    let username = candidate;
    for (let attempt = 0; attempt < 5; attempt++) {
      const taken = await this.store.findUserForLogin(username);
      if (!taken) break;
      username = `${candidate.slice(0, 20)}_${randomUUID().slice(0, 4)}`;
    }
    const randomPass = randomUUID() + randomUUID();
    const passwordHash = await hashPassword(randomPass);
    const now = this.now();
    return this.store.createUser({
      username,
      email: input.email ?? `${username}@oauth.local`,
      displayName: input.displayName.slice(0, 64) || username,
      passwordHash,
      status: 'active',
      now,
    });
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
    const tokenHash = hashSessionToken(rawToken);
    const existing = this.emitEvent ? await this.store.findSessionByTokenHash(tokenHash) : null;
    await this.store.revokeSessionByTokenHash(tokenHash, this.now());
    if (this.emitEvent && existing) {
      await this.emitEvent('auth.logout.after', {
        userId: existing.userId,
        sessionId: existing.id,
      });
    }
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

  public async registerWithPassword(input: RegisterInput): Promise<RegisterResult> {
    if (!this.store.createUser) {
      return {
        ok: false,
        code: 'REGISTRATION_UNAVAILABLE',
        message: 'Registration is not enabled on this server.',
      };
    }

    const captcha = await this.verifyCaptcha({
      action: 'register',
      ...(input.captchaToken !== undefined ? { token: input.captchaToken } : {}),
      ip: input.ip,
    });
    if (!captcha.passed) {
      return {
        ok: false,
        code: 'CAPTCHA_FAILED',
        message: captcha.reason ?? 'Anti-bot verification failed.',
      };
    }

    const username = input.username.trim();
    const email = input.email.trim().toLowerCase();
    const displayName = input.displayName?.trim() || username;

    if (!USERNAME_RE.test(username)) {
      return {
        ok: false,
        code: 'INVALID_USERNAME',
        message:
          'Username must be 3–32 characters using letters, numbers, underscores, or hyphens.',
      };
    }
    if (!EMAIL_RE.test(email)) {
      return {
        ok: false,
        code: 'INVALID_EMAIL',
        message: 'Please provide a valid email address.',
      };
    }
    if (input.password.length < 8) {
      return {
        ok: false,
        code: 'WEAK_PASSWORD',
        message: 'Password must be at least 8 characters.',
      };
    }

    const existingByUsername = await this.store.findUserForLogin(username);
    if (existingByUsername) {
      return {
        ok: false,
        code: 'USERNAME_TAKEN',
        message: 'That username is already registered.',
      };
    }
    const existingByEmail = await this.store.findUserForLogin(email);
    if (existingByEmail) {
      return {
        ok: false,
        code: 'EMAIL_TAKEN',
        message: 'That email address is already registered.',
      };
    }

    if (this.applyHook) {
      const guard = await this.applyHook<AuthGuardHookState>(
        'auth.register.before',
        { allowed: true },
        { username, email, displayName, ip: input.ip, userAgent: input.userAgent },
      );
      if (!guard.allowed) {
        return {
          ok: false,
          code: 'REGISTRATION_BLOCKED',
          message: guard.reason ?? 'Registration was blocked by site policy.',
        };
      }
    }

    const now = this.now();
    const passwordHash = await hashPassword(input.password);
    const status: UserStatus = this.requireEmailVerification ? 'pending' : 'active';
    const user = await this.store.createUser({
      username,
      displayName,
      email,
      passwordHash,
      status,
      now,
    });

    let verificationToken: string | null = null;
    if (this.store.createVerificationToken) {
      verificationToken = randomBytes(32).toString('hex');
      await this.store.createVerificationToken({
        userId: user.id,
        type: 'email_verify',
        identifier: email,
        tokenHash: hashSessionToken(verificationToken),
        expiresAt: new Date(now.getTime() + EMAIL_VERIFY_TTL_MS),
        createdAt: now,
      });
    }

    if (this.requireEmailVerification) {
      if (this.emitEvent) {
        await this.emitEvent('auth.register.after', {
          userId: user.id,
          username: user.username,
          requiresEmailVerification: true,
        });
      }
      return {
        ok: true,
        user,
        rawToken: null,
        session: null,
        verificationToken,
        requiresEmailVerification: true,
      };
    }

    const { rawToken, tokenHash } = generateSessionToken();
    const session: AuthSessionRecord = {
      id: randomUUID(),
      userId: user.id,
      tokenHash,
      ip: input.ip,
      userAgent: input.userAgent.slice(0, 512),
      deviceLabel: '',
      expiresAt: new Date(now.getTime() + this.sessionTtlSec * 1000),
      lastActiveAt: now,
      revokedAt: null,
    };
    await this.store.createSession(session);
    if (this.emitEvent) {
      await this.emitEvent('auth.register.after', {
        userId: user.id,
        username: user.username,
        requiresEmailVerification: false,
      });
    }

    return {
      ok: true,
      user,
      rawToken,
      session,
      verificationToken,
      requiresEmailVerification: false,
    };
  }

  public async verifyEmailToken(
    rawToken: string,
  ): Promise<
    { readonly ok: true } | { readonly ok: false; readonly code: 'INVALID_OR_EXPIRED_TOKEN' }
  > {
    if (!rawToken.trim() || !this.store.consumeVerificationToken || !this.store.markEmailVerified) {
      return { ok: false, code: 'INVALID_OR_EXPIRED_TOKEN' };
    }
    const now = this.now();
    const consumed = await this.store.consumeVerificationToken(
      'email_verify',
      hashSessionToken(rawToken.trim()),
      now,
    );
    if (!consumed || consumed.userId === null) {
      return { ok: false, code: 'INVALID_OR_EXPIRED_TOKEN' };
    }
    await this.store.markEmailVerified(consumed.userId, now);
    return { ok: true };
  }

  public async requestPasswordReset(input: {
    readonly identifier: string;
    readonly ip: string;
    readonly captchaToken?: string;
  }): Promise<
    | { readonly ok: true; readonly resetToken: string | null }
    | { readonly ok: false; readonly code: 'CAPTCHA_FAILED'; readonly message: string }
  > {
    const captcha = await this.verifyCaptcha({
      action: 'password_reset',
      ...(input.captchaToken !== undefined ? { token: input.captchaToken } : {}),
      ip: input.ip,
    });
    if (!captcha.passed) {
      return {
        ok: false,
        code: 'CAPTCHA_FAILED',
        message: captcha.reason ?? 'Anti-bot verification failed.',
      };
    }

    if (!this.store.createVerificationToken) {
      return { ok: true, resetToken: null };
    }

    const found = await this.store.findUserForLogin(input.identifier.trim());
    if (!found || found.user.status === 'deleted' || found.user.status === 'banned') {
      // Anti-enumeration: always succeed even when account is not found
      return { ok: true, resetToken: null };
    }

    const now = this.now();
    const resetToken = randomBytes(32).toString('hex');
    await this.store.createVerificationToken({
      userId: found.user.id,
      type: 'password_reset',
      identifier: found.user.email ?? found.user.username,
      tokenHash: hashSessionToken(resetToken),
      expiresAt: new Date(now.getTime() + PASSWORD_RESET_TTL_MS),
      createdAt: now,
    });
    return { ok: true, resetToken };
  }

  public async confirmPasswordReset(input: {
    readonly token: string;
    readonly newPassword: string;
  }): Promise<
    | { readonly ok: true }
    | {
        readonly ok: false;
        readonly code: 'WEAK_PASSWORD' | 'INVALID_OR_EXPIRED_TOKEN';
        readonly message: string;
      }
  > {
    if (input.newPassword.length < 8) {
      return {
        ok: false,
        code: 'WEAK_PASSWORD',
        message: 'New password must be at least 8 characters.',
      };
    }
    if (!input.token.trim() || !this.store.consumeVerificationToken) {
      return {
        ok: false,
        code: 'INVALID_OR_EXPIRED_TOKEN',
        message: 'Reset link is invalid or has expired.',
      };
    }
    const now = this.now();
    const consumed = await this.store.consumeVerificationToken(
      'password_reset',
      hashSessionToken(input.token.trim()),
      now,
    );
    if (!consumed || consumed.userId === null) {
      return {
        ok: false,
        code: 'INVALID_OR_EXPIRED_TOKEN',
        message: 'Reset link is invalid or has expired.',
      };
    }
    const nextHash = await hashPassword(input.newPassword);
    await this.store.upgradeCredential(consumed.userId, nextHash);
    await this.store.revokeAllSessionsForUser(consumed.userId, now);
    return { ok: true };
  }
}
