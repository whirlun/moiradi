import type { DbHandle } from './client.js';
import { createMysqlSearchStore } from './dialects/mysql/search-store.js';
import { createPostgresSearchStore } from './dialects/postgres/search-store.js';

export interface SearchHitRecord {
  readonly threadId: number;
  readonly forumId: number;
  readonly authorId: number | null;
  readonly subject: string;
  readonly contentRaw: string;
  readonly repliesCount: number;
  readonly viewsCount: number;
  readonly lastPostAt: Date;
}

export interface SearchThreadsInput {
  readonly query: string;
  readonly forumId?: number;
  readonly authorId?: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface SearchThreadsResult {
  readonly items: readonly SearchHitRecord[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface SearchStore {
  searchThreads(input: SearchThreadsInput): Promise<SearchThreadsResult>;
}

export function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function createSearchStore(handle: DbHandle): SearchStore {
  switch (handle.dialect) {
    case 'mysql':
      return createMysqlSearchStore(handle.db);
    case 'postgres':
      return createPostgresSearchStore(handle.db);
  }
}
