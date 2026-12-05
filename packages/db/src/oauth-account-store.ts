import type { DbHandle } from './client.js';
import { createMysqlOAuthAccountStore } from './dialects/mysql/oauth-account-store.js';
import { createPostgresOAuthAccountStore } from './dialects/postgres/oauth-account-store.js';

export interface OAuthAccountRecord {
  readonly id: number;
  readonly userId: number;
  readonly provider: string;
  readonly providerAccountId: string;
  readonly email: string | null;
  readonly profileJson: Record<string, unknown> | null;
  readonly linkedAt: Date;
}

export interface UpsertOAuthAccountInput {
  readonly userId: number;
  readonly provider: string;
  readonly providerAccountId: string;
  readonly email: string | null;
  readonly profileJson?: Record<string, unknown> | null;
  readonly linkedAt: Date;
}

export interface OAuthAccountStore {
  findByProviderAccount(
    provider: string,
    providerAccountId: string,
  ): Promise<OAuthAccountRecord | null>;
  listByUser(userId: number): Promise<readonly OAuthAccountRecord[]>;
  upsertLink(input: UpsertOAuthAccountInput): Promise<OAuthAccountRecord>;
  unlink(userId: number, provider: string): Promise<boolean>;
}

export function createOAuthAccountStore(handle: DbHandle): OAuthAccountStore {
  if (handle.dialect === 'mysql') {
    return createMysqlOAuthAccountStore(handle.db);
  }
  return createPostgresOAuthAccountStore(handle.db);
}
