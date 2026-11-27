import { and, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { type SearchStore, escapeLikePattern } from '../../search-store.js';
import type { PostgresMoiradiDb } from './client.js';
import { pgMrPosts, pgMrThreads } from './schema/forum.js';

export function createPostgresSearchStore(db: PostgresMoiradiDb): SearchStore {
  return {
    async searchThreads(input) {
      const pattern = `%${escapeLikePattern(input.query)}%`;
      const conditions = [
        eq(pgMrThreads.status, 'published'),
        isNull(pgMrThreads.deletedAt),
        eq(pgMrPosts.isFirst, true),
        isNull(pgMrPosts.deletedAt),
        or(ilike(pgMrThreads.subject, pattern), ilike(pgMrPosts.contentRaw, pattern)),
      ];
      if (input.forumId !== undefined) {
        conditions.push(eq(pgMrThreads.forumId, input.forumId));
      }
      if (input.authorId !== undefined) {
        conditions.push(eq(pgMrThreads.authorId, input.authorId));
      }

      const whereClause = and(...conditions);
      const offset = (input.page - 1) * input.pageSize;

      const [rows, countRows] = await Promise.all([
        db
          .select({
            threadId: pgMrThreads.id,
            forumId: pgMrThreads.forumId,
            authorId: pgMrThreads.authorId,
            subject: pgMrThreads.subject,
            contentRaw: pgMrPosts.contentRaw,
            repliesCount: pgMrThreads.repliesCount,
            viewsCount: pgMrThreads.viewsCount,
            lastPostAt: pgMrThreads.lastPostAt,
          })
          .from(pgMrThreads)
          .innerJoin(pgMrPosts, eq(pgMrPosts.threadId, pgMrThreads.id))
          .where(whereClause)
          .orderBy(desc(pgMrThreads.lastPostAt))
          .limit(input.pageSize)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)` })
          .from(pgMrThreads)
          .innerJoin(pgMrPosts, eq(pgMrPosts.threadId, pgMrThreads.id))
          .where(whereClause),
      ]);

      return {
        items: rows,
        total: Number(countRows[0]?.count ?? 0),
        page: input.page,
        pageSize: input.pageSize,
      };
    },
  };
}
