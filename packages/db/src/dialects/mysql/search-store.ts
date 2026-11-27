import { and, desc, eq, isNull, like, or, sql } from 'drizzle-orm';
import { type SearchStore, escapeLikePattern } from '../../search-store.js';
import type { MysqlMoiradiDb } from './client.js';
import { mrPosts, mrThreads } from './schema/forum.js';

export function createMysqlSearchStore(db: MysqlMoiradiDb): SearchStore {
  return {
    async searchThreads(input) {
      const pattern = `%${escapeLikePattern(input.query)}%`;
      const conditions = [
        eq(mrThreads.status, 'published'),
        isNull(mrThreads.deletedAt),
        eq(mrPosts.isFirst, true),
        isNull(mrPosts.deletedAt),
        or(like(mrThreads.subject, pattern), like(mrPosts.contentRaw, pattern)),
      ];
      if (input.forumId !== undefined) {
        conditions.push(eq(mrThreads.forumId, input.forumId));
      }
      if (input.authorId !== undefined) {
        conditions.push(eq(mrThreads.authorId, input.authorId));
      }

      const whereClause = and(...conditions);
      const offset = (input.page - 1) * input.pageSize;

      const [rows, countRows] = await Promise.all([
        db
          .select({
            threadId: mrThreads.id,
            forumId: mrThreads.forumId,
            authorId: mrThreads.authorId,
            subject: mrThreads.subject,
            contentRaw: mrPosts.contentRaw,
            repliesCount: mrThreads.repliesCount,
            viewsCount: mrThreads.viewsCount,
            lastPostAt: mrThreads.lastPostAt,
          })
          .from(mrThreads)
          .innerJoin(mrPosts, eq(mrPosts.threadId, mrThreads.id))
          .where(whereClause)
          .orderBy(desc(mrThreads.lastPostAt))
          .limit(input.pageSize)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)` })
          .from(mrThreads)
          .innerJoin(mrPosts, eq(mrPosts.threadId, mrThreads.id))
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
