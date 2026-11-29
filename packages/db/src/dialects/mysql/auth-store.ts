import type { UserStatus } from '@moiradi/shared';
import { and, eq, gt, isNull, or } from 'drizzle-orm';
import type { MysqlMoiradiDb } from './client.js';
import {
  mrRoleAssignments,
  mrRoles,
  mrUserCredentials,
  mrUserSessions,
  mrUsers,
  mrVerificationTokens,
} from './schema/ring0.js';

export interface DbAuthUserSummary {
  readonly id: number;
  readonly username: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly status: UserStatus;
  readonly primaryRoleId: number | null;
  readonly roleSlugs: readonly string[];
}

export interface DbAuthSessionRecord {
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

export interface DbStoredCredential {
  readonly passwordHash: string | null;
  readonly legacyUcHash: string | null;
  readonly legacyUcSalt: string | null;
  readonly legacyUcSecques?: string | null;
}

export type DbVerificationTokenType =
  | 'email_verify'
  | 'password_reset'
  | 'magic_login'
  | 'email_change'
  | 'invite';

export interface DbVerificationTokenRecord {
  readonly id: number;
  readonly userId: number | null;
  readonly type: DbVerificationTokenType;
  readonly identifier: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
  readonly consumedAt: Date | null;
  readonly createdAt: Date;
}

export interface DbCreateUserInput {
  readonly username: string;
  readonly displayName: string;
  readonly email: string;
  readonly passwordHash: string;
  readonly status: UserStatus;
  readonly now: Date;
}

export interface DbCreateVerificationTokenInput {
  readonly userId: number | null;
  readonly type: DbVerificationTokenType;
  readonly identifier: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
  readonly createdAt: Date;
}

export interface DbAuthStore {
  findUserForLogin(
    identifier: string,
  ): Promise<{ readonly user: DbAuthUserSummary; readonly credential: DbStoredCredential } | null>;
  findUserById(userId: number): Promise<DbAuthUserSummary | null>;
  upgradeCredential(userId: number, passwordHash: string): Promise<void>;
  createSession(session: DbAuthSessionRecord): Promise<void>;
  findSessionByTokenHash(tokenHash: string): Promise<DbAuthSessionRecord | null>;
  revokeSessionByTokenHash(tokenHash: string, revokedAt: Date): Promise<void>;
  revokeAllSessionsForUser(userId: number, revokedAt: Date): Promise<void>;
  createUser(input: DbCreateUserInput): Promise<DbAuthUserSummary>;
  createVerificationToken(
    input: DbCreateVerificationTokenInput,
  ): Promise<DbVerificationTokenRecord>;
  consumeVerificationToken(
    type: DbVerificationTokenType,
    tokenHash: string,
    now: Date,
  ): Promise<DbVerificationTokenRecord | null>;
  markEmailVerified(userId: number, verifiedAt: Date): Promise<void>;
}

export function createMysqlAuthStore(db: MysqlMoiradiDb): DbAuthStore {
  async function loadUserRoles(userId: number): Promise<{
    readonly primaryRoleId: number | null;
    readonly roleSlugs: readonly string[];
  }> {
    const rows = await db
      .select({
        roleId: mrRoleAssignments.roleId,
        isPrimary: mrRoleAssignments.isPrimary,
        slug: mrRoles.slug,
      })
      .from(mrRoleAssignments)
      .innerJoin(mrRoles, eq(mrRoles.id, mrRoleAssignments.roleId))
      .where(eq(mrRoleAssignments.userId, userId));

    const roleSlugs = rows.map((r) => r.slug);
    const primary = rows.find((r) => r.isPrimary);
    return {
      primaryRoleId: primary?.roleId ?? rows[0]?.roleId ?? null,
      roleSlugs,
    };
  }

  return {
    async findUserForLogin(identifier) {
      const users = await db
        .select()
        .from(mrUsers)
        .where(or(eq(mrUsers.username, identifier), eq(mrUsers.email, identifier)))
        .limit(1);

      const userRow = users[0];
      if (!userRow) return null;

      const [creds, roles] = await Promise.all([
        db
          .select()
          .from(mrUserCredentials)
          .where(eq(mrUserCredentials.userId, userRow.id))
          .limit(1),
        loadUserRoles(userRow.id),
      ]);

      const credRow = creds[0];
      return {
        user: {
          id: userRow.id,
          username: userRow.username,
          displayName: userRow.displayName,
          email: userRow.email,
          status: userRow.status,
          ...roles,
        },
        credential: credRow
          ? {
              passwordHash: credRow.passwordHash,
              legacyUcHash: credRow.legacyUcHash,
              legacyUcSalt: credRow.legacyUcSalt,
              legacyUcSecques: credRow.legacyUcSecques,
            }
          : { passwordHash: null, legacyUcHash: null, legacyUcSalt: null, legacyUcSecques: null },
      };
    },

    async findUserById(userId) {
      const users = await db.select().from(mrUsers).where(eq(mrUsers.id, userId)).limit(1);
      const userRow = users[0];
      if (!userRow) return null;

      const roles = await loadUserRoles(userRow.id);
      return {
        id: userRow.id,
        username: userRow.username,
        displayName: userRow.displayName,
        email: userRow.email,
        status: userRow.status,
        ...roles,
      };
    },

    async upgradeCredential(userId, passwordHash) {
      await db
        .update(mrUserCredentials)
        .set({
          passwordHash,
          legacyUcHash: null,
          legacyUcSalt: null,
          legacyUcSecques: null,
          passwordUpdatedAt: new Date(),
        })
        .where(eq(mrUserCredentials.userId, userId));
    },

    async createSession(session) {
      await db.insert(mrUserSessions).values({
        id: session.id,
        userId: session.userId,
        tokenHash: session.tokenHash,
        ip: session.ip,
        userAgent: session.userAgent,
        deviceLabel: session.deviceLabel,
        expiresAt: session.expiresAt,
        lastActiveAt: session.lastActiveAt,
        revokedAt: session.revokedAt,
      });
    },

    async findSessionByTokenHash(tokenHash) {
      const rows = await db
        .select()
        .from(mrUserSessions)
        .where(eq(mrUserSessions.tokenHash, tokenHash))
        .limit(1);
      return rows[0] ?? null;
    },

    async revokeSessionByTokenHash(tokenHash, revokedAt) {
      await db
        .update(mrUserSessions)
        .set({ revokedAt })
        .where(eq(mrUserSessions.tokenHash, tokenHash));
    },

    async revokeAllSessionsForUser(userId, revokedAt) {
      await db
        .update(mrUserSessions)
        .set({ revokedAt })
        .where(and(eq(mrUserSessions.userId, userId), isNull(mrUserSessions.revokedAt)));
    },

    async createUser(input) {
      return db.transaction(async (tx) => {
        const inserted = await tx.insert(mrUsers).values({
          username: input.username,
          displayName: input.displayName,
          email: input.email,
          emailVerifiedAt: null,
          phone: null,
          avatarUrl: null,
          status: input.status,
          timezone: 'UTC',
          locale: 'en-US',
          createdAt: input.now,
          updatedAt: input.now,
          deletedAt: null,
        });
        const userId = Number(inserted[0].insertId);

        await tx.insert(mrUserCredentials).values({
          userId,
          passwordHash: input.passwordHash,
          legacyUcHash: null,
          legacyUcSalt: null,
          legacyUcSecques: null,
          passwordUpdatedAt: input.now,
        });

        const memberRoles = await tx
          .select({ id: mrRoles.id })
          .from(mrRoles)
          .where(eq(mrRoles.slug, 'member'))
          .limit(1);
        const primaryRoleId = memberRoles[0]?.id ?? null;
        if (primaryRoleId !== null) {
          await tx.insert(mrRoleAssignments).values({
            userId,
            roleId: primaryRoleId,
            scopeType: 'global',
            scopeId: null,
            isPrimary: true,
            expiresAt: null,
            createdAt: input.now,
          });
        }

        return {
          id: userId,
          username: input.username,
          displayName: input.displayName,
          email: input.email,
          status: input.status,
          primaryRoleId,
          roleSlugs: ['member'],
        };
      });
    },

    async createVerificationToken(input) {
      const inserted = await db.insert(mrVerificationTokens).values({
        userId: input.userId,
        type: input.type,
        identifier: input.identifier,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        consumedAt: null,
        createdAt: input.createdAt,
      });
      return {
        id: Number(inserted[0].insertId),
        userId: input.userId,
        type: input.type,
        identifier: input.identifier,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        consumedAt: null,
        createdAt: input.createdAt,
      };
    },

    async consumeVerificationToken(type, tokenHash, now) {
      return db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(mrVerificationTokens)
          .where(
            and(
              eq(mrVerificationTokens.type, type),
              eq(mrVerificationTokens.tokenHash, tokenHash),
              isNull(mrVerificationTokens.consumedAt),
              gt(mrVerificationTokens.expiresAt, now),
            ),
          )
          .limit(1);
        const row = rows[0];
        if (!row) return null;
        await tx
          .update(mrVerificationTokens)
          .set({ consumedAt: now })
          .where(eq(mrVerificationTokens.id, row.id));
        return { ...row, consumedAt: now };
      });
    },

    async markEmailVerified(userId, verifiedAt) {
      await db
        .update(mrUsers)
        .set({ emailVerifiedAt: verifiedAt, status: 'active', updatedAt: verifiedAt })
        .where(eq(mrUsers.id, userId));
    },
  };
}
