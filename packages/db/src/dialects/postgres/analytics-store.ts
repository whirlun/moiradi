import { and, asc, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { toUtcDayKey } from '../../admin-store.js';
import type { AnalyticsStore } from '../../analytics-store.js';
import type { PostgresMoiradiDb } from './client.js';
import { pgMrAttachments, pgMrPosts, pgMrSearchLogs, pgMrThreads } from './schema/forum.js';
import { pgMrDailyPageviews } from './schema/ring0.js';

export function createPostgresAnalyticsStore(db: PostgresMoiradiDb): AnalyticsStore {
  return {
    async flushDailyPageviews(deltas, now) {
      for (const d of deltas) {
        if (d.loggedIn === 0 && d.anonymous === 0 && d.crawlers === 0) continue;
        await db
          .insert(pgMrDailyPageviews)
          .values({
            statDate: d.statDate,
            loggedInViews: d.loggedIn,
            anonymousViews: d.anonymous,
            crawlerViews: d.crawlers,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: pgMrDailyPageviews.statDate,
            set: {
              loggedInViews: sql`${pgMrDailyPageviews.loggedInViews} + ${d.loggedIn}`,
              anonymousViews: sql`${pgMrDailyPageviews.anonymousViews} + ${d.anonymous}`,
              crawlerViews: sql`${pgMrDailyPageviews.crawlerViews} + ${d.crawlers}`,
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
        .from(pgMrDailyPageviews)
        .where(gte(pgMrDailyPageviews.statDate, sinceDate))
        .orderBy(asc(pgMrDailyPageviews.statDate));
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
          total: sql<number>`coalesce(sum(${pgMrDailyPageviews.loggedInViews} + ${pgMrDailyPageviews.anonymousViews} + ${pgMrDailyPageviews.crawlerViews}), 0)`,
        })
        .from(pgMrDailyPageviews);
      return Number(rows[0]?.total ?? 0);
    },

    async recordSearchQuery(input) {
      const normalized = input.query.trim().toLowerCase().slice(0, 128);
      if (!normalized) return;
      await db.insert(pgMrSearchLogs).values({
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
          term: pgMrSearchLogs.queryNormalized,
          searches: sql<number>`count(*)`,
          uniqueUsers: sql<number>`count(distinct ${pgMrSearchLogs.visitorKey})`,
        })
        .from(pgMrSearchLogs)
        .where(gte(pgMrSearchLogs.createdAt, since))
        .groupBy(pgMrSearchLogs.queryNormalized)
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
          .select({ cnt: sql<number>`count(distinct ${pgMrPosts.authorId})` })
          .from(pgMrPosts)
          .where(gte(pgMrPosts.createdAt, since1d)),
        db
          .select({ cnt: sql<number>`count(distinct ${pgMrPosts.authorId})` })
          .from(pgMrPosts)
          .where(gte(pgMrPosts.createdAt, since30d)),
        db
          .select({ cnt: sql<number>`count(*)` })
          .from(pgMrThreads)
          .where(and(eq(pgMrThreads.status, 'published'), eq(pgMrThreads.repliesCount, 0))),
        db
          .select({
            cnt: sql<number>`count(*)`,
            bytes: sql<number>`coalesce(sum(${pgMrAttachments.fileSize}), 0)`,
          })
          .from(pgMrAttachments),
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
        db.delete(pgMrDailyPageviews).where(lt(pgMrDailyPageviews.statDate, cutoffKey)),
        db.delete(pgMrSearchLogs).where(lt(pgMrSearchLogs.createdAt, cutoffDate)),
      ]);
      return { deletedRows: 0 };
    },
  };
}
