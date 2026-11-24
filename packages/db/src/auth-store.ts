import type { DbHandle } from './client.js';
import { type DbAuthStore, createMysqlAuthStore } from './dialects/mysql/auth-store.js';
import { createPostgresAuthStore } from './dialects/postgres/auth-store.js';

export function createAuthStore(handle: DbHandle): DbAuthStore {
  switch (handle.dialect) {
    case 'mysql':
      return createMysqlAuthStore(handle.db);
    case 'postgres':
      return createPostgresAuthStore(handle.db);
  }
}

export type { DbAuthStore };
