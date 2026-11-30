import { and, asc, desc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import type { ThreadRecord } from '../../forum-store.js';
import type {
  ContentFilterRecord,
  ModerationStore,
  ReportRecord,
  ReportStatus,
  ReportTargetType,
} from '../../moderation-store.js';
import type { PostgresMoiradiDb } from './client.js';
import {
  pgMrAnnouncements,
  pgMrContentFilters,
  pgMrEntityTags,
  pgMrForums,
  pgMrPosts,
  pgMrReports,
  pgMrTags,
  pgMrThreads,
} from './schema/forum.js';

function toThreadRecord(row: typeof pgMrThreads.$inferSelect): ThreadRecord {
  return {
    ...row,
    status: row.status as ThreadRecord['status'],
    pinScope: row.pinScope as ThreadRecord['pinScope'],
  };
}

function toReportRecord(row: typeof pgMrReports.$inferSelect): ReportRecord {
  return {
    ...row,
    targetType: row.targetType as ReportTargetType,
    status: row.status as ReportStatus,
  };
}

function toFilterRecord(row: typeof pgMrContentFilters.$inferSelect): ContentFilterRecord {
  return {
    ...row,
    matchType: row.matchType as ContentFilterRecord['matchType'],
    action: row.action as ContentFilterRecord['action'],
  };
}

export function createPostgresModerationStore(db: PostgresMoiradiDb): ModerationStore {
  return {
    async createReport(input) {
      const rows = await db
        .insert(pgMrReports)
        .values({
          reporterId: input.reporterId,
          targetType: input.targetType,
          targetId: input.targetId,
          reason: input.reason,
          status: 'open',
          resolvedBy: null,
          resolutionNote: '',
          createdAt: input.now,
          resolvedAt: null,
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error('Failed to create report');
      return toReportRecord(row);
    },

    async listReports(options) {
      const offset = (options.page - 1) * options.pageSize;
      const whereClause = options.status ? eq(pgMrReports.status, options.status) : undefined;
      const [rows, countRows] = await Promise.all([
        whereClause
          ? db
              .select()
              .from(pgMrReports)
              .where(whereClause)
              .orderBy(desc(pgMrReports.createdAt))
              .limit(options.pageSize)
              .offset(offset)
          : db
              .select()
              .from(pgMrReports)
              .orderBy(desc(pgMrReports.createdAt))
              .limit(options.pageSize)
              .offset(offset),
        whereClause
          ? db.select({ count: sql<number>`count(*)` }).from(pgMrReports).where(whereClause)
          : db.select({ count: sql<number>`count(*)` }).from(pgMrReports),
      ]);
      return {
        items: rows.map(toReportRecord),
        total: Number(countRows[0]?.count ?? 0),
        page: options.page,
        pageSize: options.pageSize,
      };
    },

    async resolveReport(input) {
      const rows = await db
        .update(pgMrReports)
        .set({
          status: input.status,
          resolvedBy: input.resolvedBy,
          resolutionNote: input.resolutionNote,
          resolvedAt: input.now,
        })
        .where(eq(pgMrReports.id, input.reportId))
        .returning();
      return rows[0] ? toReportRecord(rows[0]) : null;
    },

    async listThreadsByStatus(status, page, pageSize) {
      const offset = (page - 1) * pageSize;
      const whereClause = eq(pgMrThreads.status, status);
      const [rows, countRows] = await Promise.all([
        db
          .select()
          .from(pgMrThreads)
          .where(whereClause)
          .orderBy(desc(pgMrThreads.updatedAt))
          .limit(pageSize)
          .offset(offset),
        db.select({ count: sql<number>`count(*)` }).from(pgMrThreads).where(whereClause),
      ]);
      return {
        items: rows.map(toThreadRecord),
        total: Number(countRows[0]?.count ?? 0),
        page,
        pageSize,
      };
    },

    async approveThread(threadId, now) {
      return db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(pgMrThreads)
          .where(eq(pgMrThreads.id, threadId))
          .limit(1);
        const existing = rows[0];
        if (!existing || existing.status !== 'pending_review') return null;

        const updatedRows = await tx
          .update(pgMrThreads)
          .set({ status: 'published', updatedAt: now })
          .where(eq(pgMrThreads.id, threadId))
          .returning();
        await tx
          .update(pgMrPosts)
          .set({ status: 'published', updatedAt: now })
          .where(and(eq(pgMrPosts.threadId, threadId), eq(pgMrPosts.status, 'pending_review')));
        await tx
          .update(pgMrForums)
          .set({
            threadsCount: sql`${pgMrForums.threadsCount} + 1`,
            postsCount: sql`${pgMrForums.postsCount} + 1`,
            updatedAt: now,
          })
          .where(eq(pgMrForums.id, existing.forumId));
        return updatedRows[0] ? toThreadRecord(updatedRows[0]) : null;
      });
    },

    async restoreDeletedThread(threadId, now) {
      return db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(pgMrThreads)
          .where(eq(pgMrThreads.id, threadId))
          .limit(1);
        const existing = rows[0];
        if (!existing || existing.status !== 'deleted') return null;

        const updatedRows = await tx
          .update(pgMrThreads)
          .set({ status: 'published', deletedAt: null, updatedAt: now })
          .where(eq(pgMrThreads.id, threadId))
          .returning();
        await tx
          .update(pgMrPosts)
          .set({ status: 'published', deletedAt: null, updatedAt: now })
          .where(and(eq(pgMrPosts.threadId, threadId), eq(pgMrPosts.isFirst, true)));
        await tx
          .update(pgMrForums)
          .set({
            threadsCount: sql`${pgMrForums.threadsCount} + 1`,
            updatedAt: now,
          })
          .where(eq(pgMrForums.id, existing.forumId));
        return updatedRows[0] ? toThreadRecord(updatedRows[0]) : null;
      });
    },

    async listActiveAnnouncements(now, forumId) {
      const rows = await db
        .select()
        .from(pgMrAnnouncements)
        .where(
          and(
            lte(pgMrAnnouncements.startsAt, now),
            or(isNull(pgMrAnnouncements.endsAt), gt(pgMrAnnouncements.endsAt, now)),
          ),
        )
        .orderBy(asc(pgMrAnnouncements.displayOrder), desc(pgMrAnnouncements.createdAt));

      return rows.filter((a) => {
        const scopes = a.scopeForumIds ?? [];
        if (scopes.length === 0) return true;
        return forumId !== undefined ? scopes.includes(forumId) : true;
      });
    },

    async listAllAnnouncements() {
      return db
        .select()
        .from(pgMrAnnouncements)
        .orderBy(asc(pgMrAnnouncements.displayOrder), desc(pgMrAnnouncements.createdAt));
    },

    async createAnnouncement(input) {
      const rows = await db
        .insert(pgMrAnnouncements)
        .values({
          authorId: input.authorId,
          title: input.title,
          content: input.content,
          scopeForumIds: [...input.scopeForumIds],
          displayOrder: input.displayOrder,
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          createdAt: input.now,
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error('Failed to create announcement');
      return row;
    },

    async updateAnnouncement(id, patch) {
      const existingRows = await db
        .select()
        .from(pgMrAnnouncements)
        .where(eq(pgMrAnnouncements.id, id))
        .limit(1);
      const cur = existingRows[0];
      if (!cur) return null;
      const rows = await db
        .update(pgMrAnnouncements)
        .set({
          title: patch.title !== undefined ? patch.title : cur.title,
          content: patch.content !== undefined ? patch.content : cur.content,
          scopeForumIds:
            patch.scopeForumIds !== undefined ? [...patch.scopeForumIds] : cur.scopeForumIds,
          displayOrder: patch.displayOrder !== undefined ? patch.displayOrder : cur.displayOrder,
        })
        .where(eq(pgMrAnnouncements.id, id))
        .returning();
      return rows[0] ?? null;
    },

    async deleteAnnouncement(id) {
      const rows = await db
        .delete(pgMrAnnouncements)
        .where(eq(pgMrAnnouncements.id, id))
        .returning({ id: pgMrAnnouncements.id });
      return rows.length > 0;
    },

    async listTags(forumId) {
      const rows =
        forumId !== undefined
          ? await db
              .select()
              .from(pgMrTags)
              .where(or(isNull(pgMrTags.forumId), eq(pgMrTags.forumId, forumId)))
              .orderBy(asc(pgMrTags.displayOrder), asc(pgMrTags.name))
          : await db
              .select()
              .from(pgMrTags)
              .orderBy(asc(pgMrTags.displayOrder), asc(pgMrTags.name));
      return rows.map((t) => ({
        id: t.id,
        slug: t.slug,
        name: t.name,
        forumId: t.forumId,
        color: t.color,
      }));
    },

    async createTag(input) {
      const rows = await db
        .insert(pgMrTags)
        .values({
          slug: input.slug,
          name: input.name,
          forumId: input.forumId,
          color: input.color,
          displayOrder: 0,
          createdAt: input.now,
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error('Failed to create tag');
      return {
        id: row.id,
        slug: row.slug,
        name: row.name,
        forumId: row.forumId,
        color: row.color,
      };
    },

    async updateTag(id, patch) {
      const existingRows = await db.select().from(pgMrTags).where(eq(pgMrTags.id, id)).limit(1);
      const cur = existingRows[0];
      if (!cur) return null;
      const rows = await db
        .update(pgMrTags)
        .set({
          slug: patch.slug !== undefined ? patch.slug : cur.slug,
          name: patch.name !== undefined ? patch.name : cur.name,
          forumId: patch.forumId !== undefined ? patch.forumId : cur.forumId,
          color: patch.color !== undefined ? patch.color : cur.color,
        })
        .where(eq(pgMrTags.id, id))
        .returning();
      const row = rows[0];
      return row
        ? {
            id: row.id,
            slug: row.slug,
            name: row.name,
            forumId: row.forumId,
            color: row.color,
          }
        : null;
    },

    async deleteTag(id) {
      const rows = await db
        .delete(pgMrTags)
        .where(eq(pgMrTags.id, id))
        .returning({ id: pgMrTags.id });
      return rows.length > 0;
    },

    async listThreadsByTagSlug(slug, page, pageSize) {
      const tagRows = await db.select().from(pgMrTags).where(eq(pgMrTags.slug, slug)).limit(1);
      const tagRow = tagRows[0];
      if (!tagRow) {
        return { tag: null, threads: { items: [], total: 0, page, pageSize } };
      }
      const offset = (page - 1) * pageSize;
      const whereClause = and(
        eq(pgMrEntityTags.tagId, tagRow.id),
        eq(pgMrEntityTags.entityType, 'thread'),
        eq(pgMrThreads.status, 'published'),
        isNull(pgMrThreads.deletedAt),
      );
      const [rows, countRows] = await Promise.all([
        db
          .select({ thread: pgMrThreads })
          .from(pgMrEntityTags)
          .innerJoin(pgMrThreads, eq(pgMrThreads.id, pgMrEntityTags.entityId))
          .where(whereClause)
          .orderBy(desc(pgMrThreads.lastPostAt))
          .limit(pageSize)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)` })
          .from(pgMrEntityTags)
          .innerJoin(pgMrThreads, eq(pgMrThreads.id, pgMrEntityTags.entityId))
          .where(whereClause),
      ]);
      return {
        tag: {
          id: tagRow.id,
          slug: tagRow.slug,
          name: tagRow.name,
          forumId: tagRow.forumId,
          color: tagRow.color,
        },
        threads: {
          items: rows.map((r) => toThreadRecord(r.thread)),
          total: Number(countRows[0]?.count ?? 0),
          page,
          pageSize,
        },
      };
    },

    async listContentFilters() {
      const rows = await db.select().from(pgMrContentFilters).orderBy(desc(pgMrContentFilters.id));
      return rows.map(toFilterRecord);
    },

    async createContentFilter(input) {
      const rows = await db
        .insert(pgMrContentFilters)
        .values({
          pattern: input.pattern,
          matchType: input.matchType,
          action: input.action,
          replacement: input.replacement,
          isEnabled: input.isEnabled,
          createdAt: input.now,
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error('Failed to create content filter');
      return toFilterRecord(row);
    },

    async updateContentFilter(id, patch) {
      const existingRows = await db
        .select()
        .from(pgMrContentFilters)
        .where(eq(pgMrContentFilters.id, id))
        .limit(1);
      const existing = existingRows[0];
      if (!existing) return null;
      const rows = await db
        .update(pgMrContentFilters)
        .set({
          pattern: patch.pattern ?? existing.pattern,
          matchType: patch.matchType ?? existing.matchType,
          action: patch.action ?? existing.action,
          replacement: patch.replacement ?? existing.replacement,
          isEnabled: patch.isEnabled ?? existing.isEnabled,
        })
        .where(eq(pgMrContentFilters.id, id))
        .returning();
      return rows[0] ? toFilterRecord(rows[0]) : null;
    },

    async deleteContentFilter(id) {
      const rows = await db
        .delete(pgMrContentFilters)
        .where(eq(pgMrContentFilters.id, id))
        .returning({ id: pgMrContentFilters.id });
      return rows.length > 0;
    },
  };
}
