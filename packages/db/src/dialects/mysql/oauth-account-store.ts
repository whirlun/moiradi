import { and, eq } from 'drizzle-orm';
import type {
  OAuthAccountRecord,
  OAuthAccountStore,
  UpsertOAuthAccountInput,
} from '../../oauth-account-store.js';
import type { MysqlMoiradiDb } from './client.js';
import { mrUserOauthAccounts } from './schema/ring0.js';

export function createMysqlOAuthAccountStore(db: MysqlMoiradiDb): OAuthAccountStore {
  return {
    async findByProviderAccount(provider, providerAccountId) {
      const rows = await db
        .select()
        .from(mrUserOauthAccounts)
        .where(
          and(
            eq(mrUserOauthAccounts.provider, provider),
            eq(mrUserOauthAccounts.providerAccountId, providerAccountId),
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
        .from(mrUserOauthAccounts)
        .where(eq(mrUserOauthAccounts.userId, userId));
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
      await db
        .insert(mrUserOauthAccounts)
        .values({
          userId: input.userId,
          provider: input.provider,
          providerAccountId: input.providerAccountId,
          email: input.email,
          profileJson: input.profileJson ?? null,
          linkedAt: input.linkedAt,
        })
        .onDuplicateKeyUpdate({
          set: {
            email: input.email,
            profileJson: input.profileJson ?? null,
            linkedAt: input.linkedAt,
          },
        });
      const found = await this.findByProviderAccount(input.provider, input.providerAccountId);
      if (!found) {
        throw new Error('Failed to read back upserted OAuth account link.');
      }
      return found;
    },

    async unlink(userId, provider) {
      const [res] = await db
        .delete(mrUserOauthAccounts)
        .where(
          and(eq(mrUserOauthAccounts.userId, userId), eq(mrUserOauthAccounts.provider, provider)),
        );
      return Number(res.affectedRows ?? 0) > 0;
    },
  };
}
