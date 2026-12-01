import type { DbHandle } from './client.js';
import { createMysqlAnalyticsStore } from './dialects/mysql/analytics-store.js';
import { createPostgresAnalyticsStore } from './dialects/postgres/analytics-store.js';

export interface DailyPageviewDelta {
  readonly statDate: string; // YYYY-MM-DD (UTC)
  readonly loggedIn: number;
  readonly anonymous: number;
  readonly crawlers: number;
}

export interface DailyPageviewRecord {
  readonly date: string;
  readonly loggedIn: number;
  readonly anonymous: number;
  readonly crawlers: number;
}

export interface TopSearchQueryItem {
  readonly term: string;
  readonly searches: number;
  readonly uniqueUsers: number;
}

export interface CommunityHealthExtras {
  readonly dau: number;
  readonly mau: number;
  readonly unansweredTopics: number;
  readonly uploadsCount: number;
  readonly uploadsBytes: number;
}

export interface AnalyticsStore {
  flushDailyPageviews(deltas: readonly DailyPageviewDelta[], now: Date): Promise<void>;
  listDailyPageviews(days: number, now: Date): Promise<readonly DailyPageviewRecord[]>;
  getTotalPageviews(): Promise<number>;
  recordSearchQuery(input: {
    readonly query: string;
    readonly userId: number | null;
    readonly visitorKey: string;
    readonly resultsCount: number;
    readonly now: Date;
  }): Promise<void>;
  listTopSearchQueries(
    days: number,
    limit: number,
    now: Date,
  ): Promise<readonly TopSearchQueryItem[]>;
  getCommunityHealthExtras(now: Date): Promise<CommunityHealthExtras>;
  pruneOldAnalytics(retentionDays: number, now: Date): Promise<{ readonly deletedRows: number }>;
}

export function createAnalyticsStore(handle: DbHandle): AnalyticsStore {
  switch (handle.dialect) {
    case 'mysql':
      return createMysqlAnalyticsStore(handle.db);
    case 'postgres':
      return createPostgresAnalyticsStore(handle.db);
  }
}
