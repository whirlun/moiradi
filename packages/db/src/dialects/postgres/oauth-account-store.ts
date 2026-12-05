import { and, eq } from 'drizzle-orm';
import type {
  OAuthAccountRecord,
  OAuthAccountStore,
  UpsertOAuthAccountInput,
} from '../../oauth-account-store.js';
import type { PostgresMoiradiDb } from './client.js';
import { pgMrUserOauthAccounts } from './schema/ring0.js';

export function createPostgresOAuthAccountStore(db: PostgresMoiradiDb): OAuthAccountStore {
  return {
    async findByProviderAccount(provider, providerAccountId) {
      const rows = await db
        .select()
        .from(pgMrUserOauthAccounts)
        .where(
          and(
            eq(pgMrUserOauthAccounts.provider, provider),
            eq(pgMrUserOauthAccounts.providerAccountId, providerAccountId),
          ),
        )
        .limit(1);
      const r = rows[0];
      if (!r) return null;
      return {
        id: r.id,
        userId: r.userId,
        provider: r.provider,
        providerAccountId: r.providerAccountId,
        email: r.email,
        profileJson: r.profileJson,
        linkedAt: r.linkedAt,
      };
    },

    async listByUser(userId) {
      const rows = await db
        .select()
        .from(pgMrUserOauthAccounts)
        .where(eq(pgMrUserOauthAccounts.userId, userId));
      return rows.map((r) => ({
        id: r.id,
        userId: r.userId,
        provider: r.provider,
        providerAccountId: r.providerAccountId,
        email: r.email,
        profileJson: r.profileJson,
        linkedAt: r.linkedAt,
      }));
    },

    async upsertLink(input: UpsertOAuthAccountInput): Promise<OAuthAccountRecord> {
      const rows = await db
        .insert(pgMrUserOauthAccounts)
        .values({
          userId: input.userId,
          provider: input.provider,
          providerAccountId: input.providerAccountId,
          email: input.email,
          profileJson: input.profileJson ?? null,
          linkedAt: input.linkedAt,
        })
        .onConflictDoUpdate({
          target: [pgMrUserOauthAccounts.provider, pgMrUserOauthAccounts.providerAccountId],
          set: {
            email: input.email,
            profileJson: input.profileJson ?? null,
            linkedAt: input.linkedAt,
          },
        })
        .returning();
      const r = rows[0];
      if (!r) {
        throw new Error('Failed to read back upserted OAuth account link.');
      }
      return {
        id: r.id,
        userId: r.userId,
        provider: r.provider,
        providerAccountId: r.providerAccountId,
        email: r.email,
        profileJson: r.profileJson,
        linkedAt: r.linkedAt,
      };
    },

    async unlink(userId, provider) {
      const rows = await db
        .delete(pgMrUserOauthAccounts)
        .where(
          and(
            eq(pgMrUserOauthAccounts.userId, userId),
            eq(pgMrUserOauthAccounts.provider, provider),
          ),
        )
        .returning({ id: pgMrUserOauthAccounts.id });
      return rows.length > 0;
    },
  };
}
