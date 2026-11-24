import type { UserStatus } from '@moiradi/shared';
import { and, eq, isNull, or } from 'drizzle-orm';
import type { DbAuthStore } from '../mysql/auth-store.js';
import type { PostgresMoiradiDb } from './client.js';
import {
  pgMrRoleAssignments,
  pgMrRoles,
  pgMrUserCredentials,
  pgMrUserSessions,
  pgMrUsers,
} from './schema/ring0.js';

export function createPostgresAuthStore(db: PostgresMoiradiDb): DbAuthStore {
  async function loadUserRoles(userId: number): Promise<{
    readonly primaryRoleId: number | null;
    readonly roleSlugs: readonly string[];
  }> {
    const rows = await db
      .select({
        roleId: pgMrRoleAssignments.roleId,
        isPrimary: pgMrRoleAssignments.isPrimary,
        slug: pgMrRoles.slug,
      })
      .from(pgMrRoleAssignments)
      .innerJoin(pgMrRoles, eq(pgMrRoles.id, pgMrRoleAssignments.roleId))
      .where(eq(pgMrRoleAssignments.userId, userId));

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
        .from(pgMrUsers)
        .where(or(eq(pgMrUsers.username, identifier), eq(pgMrUsers.email, identifier)))
        .limit(1);

      const userRow = users[0];
      if (!userRow) return null;

      const [creds, roles] = await Promise.all([
        db
          .select()
          .from(pgMrUserCredentials)
          .where(eq(pgMrUserCredentials.userId, userRow.id))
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
          status: userRow.status as UserStatus,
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
      const users = await db.select().from(pgMrUsers).where(eq(pgMrUsers.id, userId)).limit(1);
      const userRow = users[0];
      if (!userRow) return null;

      const roles = await loadUserRoles(userRow.id);
      return {
        id: userRow.id,
        username: userRow.username,
        displayName: userRow.displayName,
        email: userRow.email,
        status: userRow.status as UserStatus,
        ...roles,
      };
    },

    async upgradeCredential(userId, passwordHash) {
      await db
        .update(pgMrUserCredentials)
        .set({
          passwordHash,
          legacyUcHash: null,
          legacyUcSalt: null,
          legacyUcSecques: null,
          passwordUpdatedAt: new Date(),
        })
        .where(eq(pgMrUserCredentials.userId, userId));
    },

    async createSession(session) {
      await db.insert(pgMrUserSessions).values({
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
        .from(pgMrUserSessions)
        .where(eq(pgMrUserSessions.tokenHash, tokenHash))
        .limit(1);
      return rows[0] ?? null;
    },

    async revokeSessionByTokenHash(tokenHash, revokedAt) {
      await db
        .update(pgMrUserSessions)
        .set({ revokedAt })
        .where(eq(pgMrUserSessions.tokenHash, tokenHash));
    },

    async revokeAllSessionsForUser(userId, revokedAt) {
      await db
        .update(pgMrUserSessions)
        .set({ revokedAt })
        .where(and(eq(pgMrUserSessions.userId, userId), isNull(pgMrUserSessions.revokedAt)));
    },
  };
}
