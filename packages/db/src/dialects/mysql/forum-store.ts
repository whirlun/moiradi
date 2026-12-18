import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { ForumStore, PostRecord, ThreadPinScope, ThreadRecord } from '../../forum-store.js';
import type { MysqlMoiradiDb } from './client.js';
import {
  mrBookmarks,
  mrContentFilters,
  mrEntityTags,
  mrForums,
  mrPosts,
  mrReactions,
  mrTags,
  mrThreads,
  mrUserStats,
} from './schema/forum.js';

const PIN_ORDER_SQL = sql`CASE ${mrThreads.pinScope} WHEN 'global' THEN 3 WHEN 'category' THEN 2 WHEN 'forum' THEN 1 ELSE 0 END DESC`;

function clampPage(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(value)));
}

export function createMysqlForumStore(db: MysqlMoiradiDb): ForumStore {
  return {
    async listForums(includeHidden = false) {
      const rows = includeHidden
        ? await db.select().from(mrForums).orderBy(asc(mrForums.displayOrder), asc(mrForums.id))
        : await db
            .select()
            .from(mrForums)
            .where(inArray(mrForums.visibility, ['public', 'unlisted']))
            .orderBy(asc(mrForums.displayOrder), asc(mrForums.id));
      return rows;
    },

    async findForumById(forumId) {
      const rows = await db.select().from(mrForums).where(eq(mrForums.id, forumId)).limit(1);
      return rows[0] ?? null;
    },

    async listThreads(options) {
      const page = clampPage(options.page, 1, 10_000);
      const pageSize = clampPage(options.pageSize, 20, 100);
      const offset = (page - 1) * pageSize;

      const condition = options.includeHidden
        ? eq(mrThreads.forumId, options.forumId)
        : and(eq(mrThreads.forumId, options.forumId), eq(mrThreads.status, 'published'));

      const [items, countRows] = await Promise.all([
        db
          .select()
          .from(mrThreads)
          .where(condition)
          .orderBy(PIN_ORDER_SQL, desc(mrThreads.lastPostAt), desc(mrThreads.id))
          .limit(pageSize)
          .offset(offset),
        db.select({ count: sql<number>`COUNT(*)` }).from(mrThreads).where(condition),
      ]);

      return {
        items,
        total: Number(countRows[0]?.count ?? 0),
        page,
        pageSize,
      };
    },

    async findThreadById(threadId) {
      const rows = await db.select().from(mrThreads).where(eq(mrThreads.id, threadId)).limit(1);
      return rows[0] ?? null;
    },

    async incrementThreadViews(threadId) {
      await db
        .update(mrThreads)
        .set({ viewsCount: sql`${mrThreads.viewsCount} + 1` })
        .where(eq(mrThreads.id, threadId));
    },

    async listPosts(options) {
      const page = clampPage(options.page, 1, 10_000);
      const pageSize = clampPage(options.pageSize, 20, 100);
      const offset = (page - 1) * pageSize;

      const condition = options.includeHidden
        ? eq(mrPosts.threadId, options.threadId)
        : and(eq(mrPosts.threadId, options.threadId), eq(mrPosts.status, 'published'));

      const [items, countRows] = await Promise.all([
        db
          .select()
          .from(mrPosts)
          .where(condition)
          .orderBy(asc(mrPosts.position), asc(mrPosts.id))
          .limit(pageSize)
          .offset(offset),
        db.select({ count: sql<number>`COUNT(*)` }).from(mrPosts).where(condition),
      ]);

      return {
        items,
        total: Number(countRows[0]?.count ?? 0),
        page,
        pageSize,
      };
    },

    async findPostById(postId) {
      const rows = await db.select().from(mrPosts).where(eq(mrPosts.id, postId)).limit(1);
      return rows[0] ?? null;
    },

    async hasUserRepliedToThread(threadId, userId) {
      const rows = await db
        .select({ id: mrPosts.id })
        .from(mrPosts)
        .where(
          and(
            eq(mrPosts.threadId, threadId),
            eq(mrPosts.authorId, userId),
            eq(mrPosts.status, 'published'),
          ),
        )
        .limit(1);
      return rows.length > 0;
    },

    async createThreadWithFirstPost(input) {
      return db.transaction(async (tx) => {
        const threadKind = input.threadKind ?? 'discussion';
        const threadInsert = await tx.insert(mrThreads).values({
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
          metadataJson: {},
          createdAt: input.now,
          updatedAt: input.now,
          deletedAt: null,
        });
        const threadId = Number(threadInsert[0].insertId);

        const postInsert = await tx.insert(mrPosts).values({
          threadId,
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
        });
        const postId = Number(postInsert[0].insertId);

        if (input.status === 'published') {
          await tx
            .update(mrForums)
            .set({
              threadsCount: sql`${mrForums.threadsCount} + 1`,
              postsCount: sql`${mrForums.postsCount} + 1`,
              todayPostsCount: sql`${mrForums.todayPostsCount} + 1`,
              lastPostId: postId,
              updatedAt: input.now,
            })
            .where(eq(mrForums.id, input.forumId));

          await tx
            .insert(mrUserStats)
            .values({
              userId: input.authorId,
              threadsCount: 1,
              postsCount: 1,
            })
            .onDuplicateKeyUpdate({
              set: {
                threadsCount: sql`${mrUserStats.threadsCount} + 1`,
                postsCount: sql`${mrUserStats.postsCount} + 1`,
              },
            });
        }

        if (input.tagIds && input.tagIds.length > 0) {
          await tx.insert(mrEntityTags).values(
            input.tagIds.map((tagId) => ({
              tagId,
              entityType: 'thread',
              entityId: threadId,
              createdAt: input.now,
            })),
          );
        }

        const thread: ThreadRecord = {
          id: threadId,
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
        };
        const post: PostRecord = {
          id: postId,
          threadId,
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
        };
        return { thread, post };
      });
    },

    async createReplyPost(input) {
      return db.transaction(async (tx) => {
        const maxPosRows = await tx
          .select({ maxPos: sql<number>`COALESCE(MAX(${mrPosts.position}), 0)` })
          .from(mrPosts)
          .where(eq(mrPosts.threadId, input.threadId));
        const nextPosition = Number(maxPosRows[0]?.maxPos ?? 0) + 1;

        const postInsert = await tx.insert(mrPosts).values({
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
        });
        const postId = Number(postInsert[0].insertId);

        if (input.status === 'published') {
          await tx
            .update(mrThreads)
            .set({
              repliesCount: sql`${mrThreads.repliesCount} + 1`,
              lastPosterId: input.authorId,
              lastPostAt: input.now,
              updatedAt: input.now,
            })
            .where(eq(mrThreads.id, input.threadId));

          await tx
            .update(mrForums)
            .set({
              postsCount: sql`${mrForums.postsCount} + 1`,
              todayPostsCount: sql`${mrForums.todayPostsCount} + 1`,
              lastPostId: postId,
              updatedAt: input.now,
            })
            .where(eq(mrForums.id, input.forumId));

          await tx
            .insert(mrUserStats)
            .values({
              userId: input.authorId,
              postsCount: 1,
            })
            .onDuplicateKeyUpdate({
              set: {
                postsCount: sql`${mrUserStats.postsCount} + 1`,
              },
            });
        }

        return {
          id: postId,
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
        };
      });
    },

    async editPost(input) {
      return db.transaction(async (tx) => {
        const existingRows = await tx
          .select()
          .from(mrPosts)
          .where(eq(mrPosts.id, input.postId))
          .limit(1);
        const existing = existingRows[0];
        if (!existing) return null;

        const nextSubject = input.subject !== undefined ? input.subject : existing.subject;
        const nextStatus = input.status ?? existing.status;

        await tx
          .update(mrPosts)
          .set({
            subject: nextSubject,
            contentRaw: input.contentRaw,
            contentFormat: input.contentFormat,
            status: nextStatus,
            updatedAt: input.now,
          })
          .where(eq(mrPosts.id, input.postId));

        if (existing.isFirst && input.subject !== undefined) {
          await tx
            .update(mrThreads)
            .set({
              subject: nextSubject,
              updatedAt: input.now,
            })
            .where(eq(mrThreads.id, existing.threadId));
        }

        return {
          ...existing,
          subject: nextSubject,
          contentRaw: input.contentRaw,
          contentFormat: input.contentFormat,
          status: nextStatus,
          updatedAt: input.now,
        };
      });
    },

    async softDeletePost(postId, now) {
      return db.transaction(async (tx) => {
        const rows = await tx.select().from(mrPosts).where(eq(mrPosts.id, postId)).limit(1);
        const post = rows[0];
        if (!post) return false;

        await tx
          .update(mrPosts)
          .set({ status: 'deleted', deletedAt: now, updatedAt: now })
          .where(eq(mrPosts.id, postId));

        if (post.isFirst) {
          await tx
            .update(mrThreads)
            .set({ status: 'deleted', deletedAt: now, updatedAt: now })
            .where(eq(mrThreads.id, post.threadId));
        }
        return true;
      });
    },

    async moderateThread(input) {
      return db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(mrThreads)
          .where(eq(mrThreads.id, input.threadId))
          .limit(1);
        const existing = rows[0];
        if (!existing) return null;

        const nextPinScope: ThreadPinScope = input.pinScope ?? existing.pinScope;
        const nextFeatured = input.isFeatured ?? existing.isFeatured;
        const nextLocked = input.isLocked ?? existing.isLocked;
        const nextStatus = input.status ?? existing.status;
        const nextForumId = input.targetForumId ?? existing.forumId;
        const nextDeletedAt =
          nextStatus === 'deleted'
            ? (existing.deletedAt ?? input.now)
            : input.status !== undefined
              ? null
              : existing.deletedAt;

        await tx
          .update(mrThreads)
          .set({
            pinScope: nextPinScope,
            isFeatured: nextFeatured,
            isLocked: nextLocked,
            status: nextStatus,
            forumId: nextForumId,
            deletedAt: nextDeletedAt,
            updatedAt: input.now,
          })
          .where(eq(mrThreads.id, input.threadId));

        if (existing.status === 'published' && nextStatus === 'deleted') {
          await tx
            .update(mrForums)
            .set({
              threadsCount: sql`GREATEST(${mrForums.threadsCount} - 1, 0)`,
              updatedAt: input.now,
            })
            .where(eq(mrForums.id, existing.forumId));
        }

        if (nextForumId !== existing.forumId) {
          await tx
            .update(mrPosts)
            .set({ forumId: nextForumId })
            .where(eq(mrPosts.threadId, input.threadId));
          await tx
            .update(mrForums)
            .set({
              threadsCount: sql`GREATEST(${mrForums.threadsCount} - 1, 0)`,
              updatedAt: input.now,
            })
            .where(eq(mrForums.id, existing.forumId));
          await tx
            .update(mrForums)
            .set({
              threadsCount: sql`${mrForums.threadsCount} + 1`,
              updatedAt: input.now,
            })
            .where(eq(mrForums.id, nextForumId));
        }

        return {
          ...existing,
          pinScope: nextPinScope,
          isFeatured: nextFeatured,
          isLocked: nextLocked,
          status: nextStatus,
          forumId: nextForumId,
          updatedAt: input.now,
        };
      });
    },

    async listEnabledContentFilters() {
      const rows = await db
        .select()
        .from(mrContentFilters)
        .where(eq(mrContentFilters.isEnabled, true));
      return rows.map((r) => ({
        id: r.id,
        pattern: r.pattern,
        matchType: r.matchType,
        action: r.action,
        replacement: r.replacement,
        isEnabled: r.isEnabled,
      }));
    },

    async listTagsForEntity(entityType, entityId) {
      const rows = await db
        .select({
          id: mrTags.id,
          slug: mrTags.slug,
          name: mrTags.name,
          forumId: mrTags.forumId,
          color: mrTags.color,
        })
        .from(mrEntityTags)
        .innerJoin(mrTags, eq(mrTags.id, mrEntityTags.tagId))
        .where(and(eq(mrEntityTags.entityType, entityType), eq(mrEntityTags.entityId, entityId)));
      return rows;
    },

    async toggleReaction(userId, entityType, entityId, reaction, now) {
      const existing = await db
        .select({ id: mrReactions.id })
        .from(mrReactions)
        .where(
          and(
            eq(mrReactions.userId, userId),
            eq(mrReactions.entityType, entityType),
            eq(mrReactions.entityId, entityId),
            eq(mrReactions.reaction, reaction),
          ),
        )
        .limit(1);

      if (existing[0]) {
        await db.delete(mrReactions).where(eq(mrReactions.id, existing[0].id));
        return { active: false };
      }

      await db.insert(mrReactions).values({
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
        .select({ id: mrBookmarks.id })
        .from(mrBookmarks)
        .where(
          and(
            eq(mrBookmarks.userId, userId),
            eq(mrBookmarks.targetType, targetType),
            eq(mrBookmarks.targetId, targetId),
          ),
        )
        .limit(1);

      if (existing[0]) {
        await db.delete(mrBookmarks).where(eq(mrBookmarks.id, existing[0].id));
        return { bookmarked: false };
      }

      await db.insert(mrBookmarks).values({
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
