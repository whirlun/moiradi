import { and, asc, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { toUtcDayKey } from '../../admin-store.js';
import type { AnalyticsStore } from '../../analytics-store.js';
import type { MysqlMoiradiDb } from './client.js';
import { mrAttachments, mrPosts, mrSearchLogs, mrThreads } from './schema/forum.js';
import { mrDailyPageviews } from './schema/ring0.js';

export function createMysqlAnalyticsStore(db: MysqlMoiradiDb): AnalyticsStore {
  return {
    async flushDailyPageviews(deltas, now) {
      for (const d of deltas) {
        if (d.loggedIn === 0 && d.anonymous === 0 && d.crawlers === 0) continue;
        await db
          .insert(mrDailyPageviews)
          .values({
            statDate: d.statDate,
            loggedInViews: d.loggedIn,
            anonymousViews: d.anonymous,
            crawlerViews: d.crawlers,
            updatedAt: now,
          })
          .onDuplicateKeyUpdate({
            set: {
              loggedInViews: sql`${mrDailyPageviews.loggedInViews} + ${d.loggedIn}`,
              anonymousViews: sql`${mrDailyPageviews.anonymousViews} + ${d.anonymous}`,
              crawlerViews: sql`${mrDailyPageviews.crawlerViews} + ${d.crawlers}`,
              updatedAt: now,
            },
          });
      }
    },

    async listDailyPageviews(days, now) {
      const lookback = Math.min(365, Math.max(1, Math.trunc(days)));
      const sinceDate = toUtcDayKey(new Date(now.getTime() - (lookback - 1) * 86_400_000));
      const rows = await db
        .select()
        .from(mrDailyPageviews)
        .where(gte(mrDailyPageviews.statDate, sinceDate))
        .orderBy(asc(mrDailyPageviews.statDate));
      return rows.map((r) => ({
        date: r.statDate,
        loggedIn: r.loggedInViews,
        anonymous: r.anonymousViews,
        crawlers: r.crawlerViews,
      }));
    },

    async getTotalPageviews() {
      const rows = await db
        .select({
          total: sql<number>`coalesce(sum(${mrDailyPageviews.loggedInViews} + ${mrDailyPageviews.anonymousViews} + ${mrDailyPageviews.crawlerViews}), 0)`,
        })
        .from(mrDailyPageviews);
      return Number(rows[0]?.total ?? 0);
    },

    async recordSearchQuery(input) {
      const normalized = input.query.trim().toLowerCase().slice(0, 128);
      if (!normalized) return;
      await db.insert(mrSearchLogs).values({
        queryNormalized: normalized,
        userId: input.userId,
        visitorKey: input.visitorKey.slice(0, 64),
        resultsCount: Math.max(0, Math.trunc(input.resultsCount)),
        createdAt: input.now,
      });
    },

    async listTopSearchQueries(days, limit, now) {
      const since = new Date(now.getTime() - Math.max(1, days) * 86_400_000);
      const rows = await db
        .select({
          term: mrSearchLogs.queryNormalized,
          searches: sql<number>`count(*)`,
          uniqueUsers: sql<number>`count(distinct ${mrSearchLogs.visitorKey})`,
        })
        .from(mrSearchLogs)
        .where(gte(mrSearchLogs.createdAt, since))
        .groupBy(mrSearchLogs.queryNormalized)
        .orderBy(desc(sql<number>`count(*)`))
        .limit(Math.min(50, Math.max(1, limit)));
      return rows.map((r) => ({
        term: r.term,
        searches: Number(r.searches),
        uniqueUsers: Number(r.uniqueUsers),
      }));
    },

    async getCommunityHealthExtras(now) {
      const since1d = new Date(now.getTime() - 86_400_000);
      const since30d = new Date(now.getTime() - 30 * 86_400_000);
      const [dauRows, mauRows, unansweredRows, uploadRows] = await Promise.all([
        db
          .select({ cnt: sql<number>`count(distinct ${mrPosts.authorId})` })
          .from(mrPosts)
          .where(gte(mrPosts.createdAt, since1d)),
        db
          .select({ cnt: sql<number>`count(distinct ${mrPosts.authorId})` })
          .from(mrPosts)
          .where(gte(mrPosts.createdAt, since30d)),
        db
          .select({ cnt: sql<number>`count(*)` })
          .from(mrThreads)
          .where(and(eq(mrThreads.status, 'published'), eq(mrThreads.repliesCount, 0))),
        db
          .select({
            cnt: sql<number>`count(*)`,
            bytes: sql<number>`coalesce(sum(${mrAttachments.fileSize}), 0)`,
          })
          .from(mrAttachments),
      ]);
      return {
        dau: Number(dauRows[0]?.cnt ?? 0),
        mau: Number(mauRows[0]?.cnt ?? 0),
        unansweredTopics: Number(unansweredRows[0]?.cnt ?? 0),
        uploadsCount: Number(uploadRows[0]?.cnt ?? 0),
        uploadsBytes: Number(uploadRows[0]?.bytes ?? 0),
      };
    },

    async pruneOldAnalytics(retentionDays, now) {
      const keepDays = Math.max(7, Math.trunc(retentionDays));
      const cutoffDate = new Date(now.getTime() - keepDays * 86_400_000);
      const cutoffKey = toUtcDayKey(cutoffDate);
      await Promise.all([
        db.delete(mrDailyPageviews).where(lt(mrDailyPageviews.statDate, cutoffKey)),
        db.delete(mrSearchLogs).where(lt(mrSearchLogs.createdAt, cutoffDate)),
      ]);
      return { deletedRows: 0 };
    },
  };
}
