import type { ContentFilterRule, ContentFormat } from '@moiradi/shared';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type {
  ForumRecord,
  ForumStore,
  ForumVisibility,
  PostRecord,
  PostStatus,
  ThreadPinScope,
  ThreadRecord,
  ThreadStatus,
} from '../../forum-store.js';
import type { PostgresMoiradiDb } from './client.js';
import {
  pgMrBookmarks,
  pgMrContentFilters,
  pgMrEntityTags,
  pgMrForums,
  pgMrPosts,
  pgMrReactions,
  pgMrTags,
  pgMrThreads,
  pgMrUserStats,
} from './schema/forum.js';

const PIN_ORDER_SQL = sql`CASE ${pgMrThreads.pinScope} WHEN 'global' THEN 3 WHEN 'category' THEN 2 WHEN 'forum' THEN 1 ELSE 0 END DESC`;

function clampPage(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(value)));
}

function toForumRecord(row: typeof pgMrForums.$inferSelect): ForumRecord {
  return {
    ...row,
    visibility: row.visibility as ForumVisibility,
  };
}

function toThreadRecord(row: typeof pgMrThreads.$inferSelect): ThreadRecord {
  return {
    ...row,
    status: row.status as ThreadStatus,
    pinScope: row.pinScope as ThreadPinScope,
  };
}

function toPostRecord(row: typeof pgMrPosts.$inferSelect): PostRecord {
  return {
    ...row,
    contentFormat: row.contentFormat as ContentFormat,
    status: row.status as PostStatus,
  };
}

export function createPostgresForumStore(db: PostgresMoiradiDb): ForumStore {
  return {
    async listForums(includeHidden = false) {
      const rows = includeHidden
        ? await db
            .select()
            .from(pgMrForums)
            .orderBy(asc(pgMrForums.displayOrder), asc(pgMrForums.id))
        : await db
            .select()
            .from(pgMrForums)
            .where(inArray(pgMrForums.visibility, ['public', 'unlisted']))
            .orderBy(asc(pgMrForums.displayOrder), asc(pgMrForums.id));
      return rows.map(toForumRecord);
    },

    async findForumById(forumId) {
      const rows = await db.select().from(pgMrForums).where(eq(pgMrForums.id, forumId)).limit(1);
      return rows[0] ? toForumRecord(rows[0]) : null;
    },

    async listThreads(options) {
      const page = clampPage(options.page, 1, 10_000);
      const pageSize = clampPage(options.pageSize, 20, 100);
      const offset = (page - 1) * pageSize;

      const condition = options.includeHidden
        ? eq(pgMrThreads.forumId, options.forumId)
        : and(eq(pgMrThreads.forumId, options.forumId), eq(pgMrThreads.status, 'published'));

      const [rows, countRows] = await Promise.all([
        db
          .select()
          .from(pgMrThreads)
          .where(condition)
          .orderBy(PIN_ORDER_SQL, desc(pgMrThreads.lastPostAt), desc(pgMrThreads.id))
          .limit(pageSize)
          .offset(offset),
        db.select({ count: sql<number>`COUNT(*)` }).from(pgMrThreads).where(condition),
      ]);

      return {
        items: rows.map(toThreadRecord),
        total: Number(countRows[0]?.count ?? 0),
        page,
        pageSize,
      };
    },

    async findThreadById(threadId) {
      const rows = await db.select().from(pgMrThreads).where(eq(pgMrThreads.id, threadId)).limit(1);
      return rows[0] ? toThreadRecord(rows[0]) : null;
    },

    async incrementThreadViews(threadId) {
      await db
        .update(pgMrThreads)
        .set({ viewsCount: sql`${pgMrThreads.viewsCount} + 1` })
        .where(eq(pgMrThreads.id, threadId));
    },

    async listPosts(options) {
      const page = clampPage(options.page, 1, 10_000);
      const pageSize = clampPage(options.pageSize, 20, 100);
      const offset = (page - 1) * pageSize;

      const condition = options.includeHidden
        ? eq(pgMrPosts.threadId, options.threadId)
        : and(eq(pgMrPosts.threadId, options.threadId), eq(pgMrPosts.status, 'published'));

      const [rows, countRows] = await Promise.all([
        db
          .select()
          .from(pgMrPosts)
          .where(condition)
          .orderBy(asc(pgMrPosts.position), asc(pgMrPosts.id))
          .limit(pageSize)
          .offset(offset),
        db.select({ count: sql<number>`COUNT(*)` }).from(pgMrPosts).where(condition),
      ]);

      return {
        items: rows.map(toPostRecord),
        total: Number(countRows[0]?.count ?? 0),
        page,
        pageSize,
      };
    },

    async findPostById(postId) {
      const rows = await db.select().from(pgMrPosts).where(eq(pgMrPosts.id, postId)).limit(1);
      return rows[0] ? toPostRecord(rows[0]) : null;
    },

    async hasUserRepliedToThread(threadId, userId) {
      const rows = await db
        .select({ id: pgMrPosts.id })
        .from(pgMrPosts)
        .where(
          and(
            eq(pgMrPosts.threadId, threadId),
            eq(pgMrPosts.authorId, userId),
            eq(pgMrPosts.status, 'published'),
          ),
        )
        .limit(1);
      return rows.length > 0;
    },

    async createThreadWithFirstPost(input) {
      return db.transaction(async (tx) => {
        const threadKind = input.threadKind ?? 'discussion';
        const insertedThreads = await tx
          .insert(pgMrThreads)
          .values({
            forumId: input.forumId,
            authorId: input.authorId,
            subject: input.subject,
            threadKind,
            status: input.status,
            pinScope: 'none',
            isFeatured: false,
            isLocked: false,
            viewsCount: 0,
            repliesCount: 0,
            lastPosterId: input.authorId,
            lastPostAt: input.now,
            createdAt: input.now,
            updatedAt: input.now,
            deletedAt: null,
          })
          .returning();
        const threadRow = insertedThreads[0];
        if (!threadRow) {
          throw new Error('Failed to insert thread');
        }

        const insertedPosts = await tx
          .insert(pgMrPosts)
          .values({
            threadId: threadRow.id,
            forumId: input.forumId,
            authorId: input.authorId,
            isFirst: true,
            position: 1,
            subject: input.subject,
            contentRaw: input.contentRaw,
            contentFormat: input.contentFormat,
            status: input.status,
            authorIp: input.authorIp,
            isAnonymous: input.isAnonymous ?? false,
            showSignature: input.showSignature ?? true,
            createdAt: input.now,
            updatedAt: input.now,
            deletedAt: null,
          })
          .returning();
        const postRow = insertedPosts[0];
        if (!postRow) {
          throw new Error('Failed to insert first post');
        }

        if (input.status === 'published') {
          await tx
            .update(pgMrForums)
            .set({
              threadsCount: sql`${pgMrForums.threadsCount} + 1`,
              postsCount: sql`${pgMrForums.postsCount} + 1`,
              todayPostsCount: sql`${pgMrForums.todayPostsCount} + 1`,
              lastPostId: postRow.id,
              updatedAt: input.now,
            })
            .where(eq(pgMrForums.id, input.forumId));

          await tx
            .insert(pgMrUserStats)
            .values({
              userId: input.authorId,
              threadsCount: 1,
              postsCount: 1,
            })
            .onConflictDoUpdate({
              target: pgMrUserStats.userId,
              set: {
                threadsCount: sql`${pgMrUserStats.threadsCount} + 1`,
                postsCount: sql`${pgMrUserStats.postsCount} + 1`,
              },
            });
        }

        if (input.tagIds && input.tagIds.length > 0) {
          await tx.insert(pgMrEntityTags).values(
            input.tagIds.map((tagId) => ({
              tagId,
              entityType: 'thread',
              entityId: threadRow.id,
              createdAt: input.now,
            })),
          );
        }

        return {
          thread: toThreadRecord(threadRow),
          post: toPostRecord(postRow),
        };
      });
    },

    async createReplyPost(input) {
      return db.transaction(async (tx) => {
        const maxPosRows = await tx
          .select({ maxPos: sql<number>`COALESCE(MAX(${pgMrPosts.position}), 0)` })
          .from(pgMrPosts)
          .where(eq(pgMrPosts.threadId, input.threadId));
        const nextPosition = Number(maxPosRows[0]?.maxPos ?? 0) + 1;

        const insertedPosts = await tx
          .insert(pgMrPosts)
          .values({
            threadId: input.threadId,
            forumId: input.forumId,
            authorId: input.authorId,
            isFirst: false,
            position: nextPosition,
            subject: input.subject ?? '',
            contentRaw: input.contentRaw,
            contentFormat: input.contentFormat,
            status: input.status,
            authorIp: input.authorIp,
            isAnonymous: input.isAnonymous ?? false,
            showSignature: input.showSignature ?? true,
            createdAt: input.now,
            updatedAt: input.now,
            deletedAt: null,
          })
          .returning();
        const postRow = insertedPosts[0];
        if (!postRow) {
          throw new Error('Failed to insert reply post');
        }

        if (input.status === 'published') {
          await tx
            .update(pgMrThreads)
            .set({
              repliesCount: sql`${pgMrThreads.repliesCount} + 1`,
              lastPosterId: input.authorId,
              lastPostAt: input.now,
              updatedAt: input.now,
            })
            .where(eq(pgMrThreads.id, input.threadId));

          await tx
            .update(pgMrForums)
            .set({
              postsCount: sql`${pgMrForums.postsCount} + 1`,
              todayPostsCount: sql`${pgMrForums.todayPostsCount} + 1`,
              lastPostId: postRow.id,
              updatedAt: input.now,
            })
            .where(eq(pgMrForums.id, input.forumId));

          await tx
            .insert(pgMrUserStats)
            .values({
              userId: input.authorId,
              postsCount: 1,
            })
            .onConflictDoUpdate({
              target: pgMrUserStats.userId,
              set: {
                postsCount: sql`${pgMrUserStats.postsCount} + 1`,
              },
            });
        }

        return toPostRecord(postRow);
      });
    },

    async editPost(input) {
      return db.transaction(async (tx) => {
        const existingRows = await tx
          .select()
          .from(pgMrPosts)
          .where(eq(pgMrPosts.id, input.postId))
          .limit(1);
        const existing = existingRows[0];
        if (!existing) return null;

        const nextSubject = input.subject !== undefined ? input.subject : existing.subject;
        const nextStatus = input.status ?? (existing.status as PostStatus);

        const updatedRows = await tx
          .update(pgMrPosts)
          .set({
            subject: nextSubject,
            contentRaw: input.contentRaw,
            contentFormat: input.contentFormat,
            status: nextStatus,
            updatedAt: input.now,
          })
          .where(eq(pgMrPosts.id, input.postId))
          .returning();

        if (existing.isFirst && input.subject !== undefined) {
          await tx
            .update(pgMrThreads)
            .set({ subject: nextSubject, updatedAt: input.now })
            .where(eq(pgMrThreads.id, existing.threadId));
        }

        const updated = updatedRows[0];
        return updated ? toPostRecord(updated) : null;
      });
    },

    async softDeletePost(postId, now) {
      return db.transaction(async (tx) => {
        const rows = await tx.select().from(pgMrPosts).where(eq(pgMrPosts.id, postId)).limit(1);
        const post = rows[0];
        if (!post) return false;

        await tx
          .update(pgMrPosts)
          .set({ status: 'deleted', deletedAt: now, updatedAt: now })
          .where(eq(pgMrPosts.id, postId));

        if (post.isFirst) {
          await tx
            .update(pgMrThreads)
            .set({ status: 'deleted', deletedAt: now, updatedAt: now })
            .where(eq(pgMrThreads.id, post.threadId));
        }
        return true;
      });
    },

    async moderateThread(input) {
      return db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(pgMrThreads)
          .where(eq(pgMrThreads.id, input.threadId))
          .limit(1);
        const existing = rows[0];
        if (!existing) return null;

        const nextPinScope: ThreadPinScope =
          input.pinScope ?? (existing.pinScope as ThreadPinScope);
        const nextFeatured = input.isFeatured ?? existing.isFeatured;
        const nextLocked = input.isLocked ?? existing.isLocked;
        const nextStatus: ThreadStatus = input.status ?? (existing.status as ThreadStatus);
        const nextForumId = input.targetForumId ?? existing.forumId;
        const nextDeletedAt =
          nextStatus === 'deleted'
            ? (existing.deletedAt ?? input.now)
            : input.status !== undefined
              ? null
              : existing.deletedAt;

        const updatedRows = await tx
          .update(pgMrThreads)
          .set({
            pinScope: nextPinScope,
            isFeatured: nextFeatured,
            isLocked: nextLocked,
            status: nextStatus,
            forumId: nextForumId,
            deletedAt: nextDeletedAt,
            updatedAt: input.now,
          })
          .where(eq(pgMrThreads.id, input.threadId))
          .returning();

        if (existing.status === 'published' && nextStatus === 'deleted') {
          await tx
            .update(pgMrForums)
            .set({
              threadsCount: sql`GREATEST(${pgMrForums.threadsCount} - 1, 0)`,
              updatedAt: input.now,
            })
            .where(eq(pgMrForums.id, existing.forumId));
        }

        if (nextForumId !== existing.forumId) {
          await tx
            .update(pgMrPosts)
            .set({ forumId: nextForumId })
            .where(eq(pgMrPosts.threadId, input.threadId));
          await tx
            .update(pgMrForums)
            .set({
              threadsCount: sql`GREATEST(${pgMrForums.threadsCount} - 1, 0)`,
              updatedAt: input.now,
            })
            .where(eq(pgMrForums.id, existing.forumId));
          await tx
            .update(pgMrForums)
            .set({
              threadsCount: sql`${pgMrForums.threadsCount} + 1`,
              updatedAt: input.now,
            })
            .where(eq(pgMrForums.id, nextForumId));
        }

        const updated = updatedRows[0];
        return updated ? toThreadRecord(updated) : null;
      });
    },

    async listEnabledContentFilters() {
      const rows = await db
        .select()
        .from(pgMrContentFilters)
        .where(eq(pgMrContentFilters.isEnabled, true));
      return rows.map(
        (r): ContentFilterRule => ({
          id: r.id,
          pattern: r.pattern,
          matchType: r.matchType as ContentFilterRule['matchType'],
          action: r.action as ContentFilterRule['action'],
          replacement: r.replacement,
          isEnabled: r.isEnabled,
        }),
      );
    },

    async listTagsForEntity(entityType, entityId) {
      const rows = await db
        .select({
          id: pgMrTags.id,
          slug: pgMrTags.slug,
          name: pgMrTags.name,
          forumId: pgMrTags.forumId,
          color: pgMrTags.color,
        })
        .from(pgMrEntityTags)
        .innerJoin(pgMrTags, eq(pgMrTags.id, pgMrEntityTags.tagId))
        .where(
          and(eq(pgMrEntityTags.entityType, entityType), eq(pgMrEntityTags.entityId, entityId)),
        );
      return rows;
    },

    async toggleReaction(userId, entityType, entityId, reaction, now) {
      const existing = await db
        .select({ id: pgMrReactions.id })
        .from(pgMrReactions)
        .where(
          and(
            eq(pgMrReactions.userId, userId),
            eq(pgMrReactions.entityType, entityType),
            eq(pgMrReactions.entityId, entityId),
            eq(pgMrReactions.reaction, reaction),
          ),
        )
        .limit(1);

      if (existing[0]) {
        await db.delete(pgMrReactions).where(eq(pgMrReactions.id, existing[0].id));
        return { active: false };
      }

      await db.insert(pgMrReactions).values({
        userId,
        entityType,
        entityId,
        reaction,
        weight: 1,
        reason: '',
        createdAt: now,
      });
      return { active: true };
    },

    async toggleBookmark(userId, targetType, targetId, now, note = '') {
      const existing = await db
        .select({ id: pgMrBookmarks.id })
        .from(pgMrBookmarks)
        .where(
          and(
            eq(pgMrBookmarks.userId, userId),
            eq(pgMrBookmarks.targetType, targetType),
            eq(pgMrBookmarks.targetId, targetId),
          ),
        )
        .limit(1);

      if (existing[0]) {
        await db.delete(pgMrBookmarks).where(eq(pgMrBookmarks.id, existing[0].id));
        return { bookmarked: false };
      }

      await db.insert(pgMrBookmarks).values({
        userId,
        targetType,
        targetId,
        note,
        createdAt: now,
      });
      return { bookmarked: true };
    },
  };
}
