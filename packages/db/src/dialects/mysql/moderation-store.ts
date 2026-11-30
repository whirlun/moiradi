import { and, asc, desc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import type {
  AnnouncementRecord,
  ContentFilterRecord,
  ModerationStore,
  ReportRecord,
  ReportTargetType,
} from '../../moderation-store.js';
import type { MysqlMoiradiDb } from './client.js';
import {
  mrAnnouncements,
  mrContentFilters,
  mrEntityTags,
  mrForums,
  mrPosts,
  mrReports,
  mrTags,
  mrThreads,
} from './schema/forum.js';

export function createMysqlModerationStore(db: MysqlMoiradiDb): ModerationStore {
  return {
    async createReport(input) {
      const inserted = await db.insert(mrReports).values({
        reporterId: input.reporterId,
        targetType: input.targetType,
        targetId: input.targetId,
        reason: input.reason,
        status: 'open',
        resolvedBy: null,
        resolutionNote: '',
        createdAt: input.now,
        resolvedAt: null,
      });
      return {
        id: Number(inserted[0].insertId),
        reporterId: input.reporterId,
        targetType: input.targetType,
        targetId: input.targetId,
        reason: input.reason,
        status: 'open',
        resolvedBy: null,
        resolutionNote: '',
        createdAt: input.now,
        resolvedAt: null,
      };
    },

    async listReports(options) {
      const offset = (options.page - 1) * options.pageSize;
      const whereClause = options.status ? eq(mrReports.status, options.status) : undefined;
      const [rows, countRows] = await Promise.all([
        whereClause
          ? db
              .select()
              .from(mrReports)
              .where(whereClause)
              .orderBy(desc(mrReports.createdAt))
              .limit(options.pageSize)
              .offset(offset)
          : db
              .select()
              .from(mrReports)
              .orderBy(desc(mrReports.createdAt))
              .limit(options.pageSize)
              .offset(offset),
        whereClause
          ? db.select({ count: sql<number>`count(*)` }).from(mrReports).where(whereClause)
          : db.select({ count: sql<number>`count(*)` }).from(mrReports),
      ]);
      const items: ReportRecord[] = rows.map((r) => ({
        ...r,
        targetType: r.targetType as ReportTargetType,
      }));
      return {
        items,
        total: Number(countRows[0]?.count ?? 0),
        page: options.page,
        pageSize: options.pageSize,
      };
    },

    async resolveReport(input) {
      const rows = await db
        .select()
        .from(mrReports)
        .where(eq(mrReports.id, input.reportId))
        .limit(1);
      const existing = rows[0];
      if (!existing) return null;
      await db
        .update(mrReports)
        .set({
          status: input.status,
          resolvedBy: input.resolvedBy,
          resolutionNote: input.resolutionNote,
          resolvedAt: input.now,
        })
        .where(eq(mrReports.id, input.reportId));
      return {
        ...existing,
        targetType: existing.targetType as ReportTargetType,
        status: input.status,
        resolvedBy: input.resolvedBy,
        resolutionNote: input.resolutionNote,
        resolvedAt: input.now,
      };
    },

    async listThreadsByStatus(status, page, pageSize) {
      const offset = (page - 1) * pageSize;
      const whereClause = eq(mrThreads.status, status);
      const [items, countRows] = await Promise.all([
        db
          .select()
          .from(mrThreads)
          .where(whereClause)
          .orderBy(desc(mrThreads.updatedAt))
          .limit(pageSize)
          .offset(offset),
        db.select({ count: sql<number>`count(*)` }).from(mrThreads).where(whereClause),
      ]);
      return { items, total: Number(countRows[0]?.count ?? 0), page, pageSize };
    },

    async approveThread(threadId, now) {
      return db.transaction(async (tx) => {
        const rows = await tx.select().from(mrThreads).where(eq(mrThreads.id, threadId)).limit(1);
        const existing = rows[0];
        if (!existing || existing.status !== 'pending_review') return null;

        await tx
          .update(mrThreads)
          .set({ status: 'published', updatedAt: now })
          .where(eq(mrThreads.id, threadId));
        await tx
          .update(mrPosts)
          .set({ status: 'published', updatedAt: now })
          .where(and(eq(mrPosts.threadId, threadId), eq(mrPosts.status, 'pending_review')));
        await tx
          .update(mrForums)
          .set({
            threadsCount: sql`${mrForums.threadsCount} + 1`,
            postsCount: sql`${mrForums.postsCount} + 1`,
            updatedAt: now,
          })
          .where(eq(mrForums.id, existing.forumId));
        return { ...existing, status: 'published', updatedAt: now };
      });
    },

    async restoreDeletedThread(threadId, now) {
      return db.transaction(async (tx) => {
        const rows = await tx.select().from(mrThreads).where(eq(mrThreads.id, threadId)).limit(1);
        const existing = rows[0];
        if (!existing || existing.status !== 'deleted') return null;

        await tx
          .update(mrThreads)
          .set({ status: 'published', deletedAt: null, updatedAt: now })
          .where(eq(mrThreads.id, threadId));
        await tx
          .update(mrPosts)
          .set({ status: 'published', deletedAt: null, updatedAt: now })
          .where(and(eq(mrPosts.threadId, threadId), eq(mrPosts.isFirst, true)));
        await tx
          .update(mrForums)
          .set({
            threadsCount: sql`${mrForums.threadsCount} + 1`,
            updatedAt: now,
          })
          .where(eq(mrForums.id, existing.forumId));
        return { ...existing, status: 'published', deletedAt: null, updatedAt: now };
      });
    },

    async listActiveAnnouncements(now, forumId) {
      const rows = await db
        .select()
        .from(mrAnnouncements)
        .where(
          and(
            lte(mrAnnouncements.startsAt, now),
            or(isNull(mrAnnouncements.endsAt), gt(mrAnnouncements.endsAt, now)),
          ),
        )
        .orderBy(asc(mrAnnouncements.displayOrder), desc(mrAnnouncements.createdAt));

      return rows.filter((a) => {
        const scopes = a.scopeForumIds ?? [];
        if (scopes.length === 0) return true;
        return forumId !== undefined ? scopes.includes(forumId) : true;
      });
    },

    async listAllAnnouncements() {
      return db
        .select()
        .from(mrAnnouncements)
        .orderBy(asc(mrAnnouncements.displayOrder), desc(mrAnnouncements.createdAt));
    },

    async createAnnouncement(input) {
      const inserted = await db.insert(mrAnnouncements).values({
        authorId: input.authorId,
        title: input.title,
        content: input.content,
        scopeForumIds: [...input.scopeForumIds],
        displayOrder: input.displayOrder,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        createdAt: input.now,
      });
      const rec: AnnouncementRecord = {
        id: Number(inserted[0].insertId),
        authorId: input.authorId,
        title: input.title,
        content: input.content,
        scopeForumIds: [...input.scopeForumIds],
        displayOrder: input.displayOrder,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        createdAt: input.now,
      };
      return rec;
    },

    async updateAnnouncement(id, patch) {
      const rows = await db
        .select()
        .from(mrAnnouncements)
        .where(eq(mrAnnouncements.id, id))
        .limit(1);
      const cur = rows[0];
      if (!cur) return null;
      const next: AnnouncementRecord = {
        ...cur,
        title: patch.title !== undefined ? patch.title : cur.title,
        content: patch.content !== undefined ? patch.content : cur.content,
        scopeForumIds:
          patch.scopeForumIds !== undefined ? [...patch.scopeForumIds] : cur.scopeForumIds,
        displayOrder: patch.displayOrder !== undefined ? patch.displayOrder : cur.displayOrder,
      };
      await db
        .update(mrAnnouncements)
        .set({
          title: next.title,
          content: next.content,
          scopeForumIds: [...next.scopeForumIds],
          displayOrder: next.displayOrder,
        })
        .where(eq(mrAnnouncements.id, id));
      return next;
    },

    async deleteAnnouncement(id) {
      const rows = await db
        .select({ id: mrAnnouncements.id })
        .from(mrAnnouncements)
        .where(eq(mrAnnouncements.id, id))
        .limit(1);
      if (rows.length === 0) return false;
      await db.delete(mrAnnouncements).where(eq(mrAnnouncements.id, id));
      return true;
    },

    async listTags(forumId) {
      const rows =
        forumId !== undefined
          ? await db
              .select()
              .from(mrTags)
              .where(or(isNull(mrTags.forumId), eq(mrTags.forumId, forumId)))
              .orderBy(asc(mrTags.displayOrder), asc(mrTags.name))
          : await db.select().from(mrTags).orderBy(asc(mrTags.displayOrder), asc(mrTags.name));
      return rows.map((t) => ({
        id: t.id,
        slug: t.slug,
        name: t.name,
        forumId: t.forumId,
        color: t.color,
      }));
    },

    async createTag(input) {
      const inserted = await db.insert(mrTags).values({
        slug: input.slug,
        name: input.name,
        forumId: input.forumId,
        color: input.color,
        displayOrder: 0,
        createdAt: input.now,
      });
      return {
        id: Number(inserted[0].insertId),
        slug: input.slug,
        name: input.name,
        forumId: input.forumId,
        color: input.color,
      };
    },

    async updateTag(id, patch) {
      const rows = await db.select().from(mrTags).where(eq(mrTags.id, id)).limit(1);
      const cur = rows[0];
      if (!cur) return null;
      const next = {
        id: cur.id,
        slug: patch.slug !== undefined ? patch.slug : cur.slug,
        name: patch.name !== undefined ? patch.name : cur.name,
        forumId: patch.forumId !== undefined ? patch.forumId : cur.forumId,
        color: patch.color !== undefined ? patch.color : cur.color,
      };
      await db
        .update(mrTags)
        .set({
          slug: next.slug,
          name: next.name,
          forumId: next.forumId,
          color: next.color,
        })
        .where(eq(mrTags.id, id));
      return next;
    },

    async deleteTag(id) {
      const rows = await db
        .select({ id: mrTags.id })
        .from(mrTags)
        .where(eq(mrTags.id, id))
        .limit(1);
      if (rows.length === 0) return false;
      await db.delete(mrTags).where(eq(mrTags.id, id));
      return true;
    },

    async listThreadsByTagSlug(slug, page, pageSize) {
      const tagRows = await db.select().from(mrTags).where(eq(mrTags.slug, slug)).limit(1);
      const tagRow = tagRows[0];
      if (!tagRow) {
        return { tag: null, threads: { items: [], total: 0, page, pageSize } };
      }
      const offset = (page - 1) * pageSize;
      const whereClause = and(
        eq(mrEntityTags.tagId, tagRow.id),
        eq(mrEntityTags.entityType, 'thread'),
        eq(mrThreads.status, 'published'),
        isNull(mrThreads.deletedAt),
      );
      const [rows, countRows] = await Promise.all([
        db
          .select({ thread: mrThreads })
          .from(mrEntityTags)
          .innerJoin(mrThreads, eq(mrThreads.id, mrEntityTags.entityId))
          .where(whereClause)
          .orderBy(desc(mrThreads.lastPostAt))
          .limit(pageSize)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)` })
          .from(mrEntityTags)
          .innerJoin(mrThreads, eq(mrThreads.id, mrEntityTags.entityId))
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
          items: rows.map((r) => r.thread),
          total: Number(countRows[0]?.count ?? 0),
          page,
          pageSize,
        },
      };
    },

    async listContentFilters() {
      return db.select().from(mrContentFilters).orderBy(desc(mrContentFilters.id));
    },

    async createContentFilter(input) {
      const inserted = await db.insert(mrContentFilters).values({
        pattern: input.pattern,
        matchType: input.matchType,
        action: input.action,
        replacement: input.replacement,
        isEnabled: input.isEnabled,
        createdAt: input.now,
      });
      const rec: ContentFilterRecord = {
        id: Number(inserted[0].insertId),
        pattern: input.pattern,
        matchType: input.matchType,
        action: input.action,
        replacement: input.replacement,
        isEnabled: input.isEnabled,
        createdAt: input.now,
      };
      return rec;
    },

    async updateContentFilter(id, patch) {
      const rows = await db
        .select()
        .from(mrContentFilters)
        .where(eq(mrContentFilters.id, id))
        .limit(1);
      const existing = rows[0];
      if (!existing) return null;
      const next: ContentFilterRecord = {
        ...existing,
        pattern: patch.pattern ?? existing.pattern,
        matchType: patch.matchType ?? existing.matchType,
        action: patch.action ?? existing.action,
        replacement: patch.replacement ?? existing.replacement,
        isEnabled: patch.isEnabled ?? existing.isEnabled,
      };
      await db
        .update(mrContentFilters)
        .set({
          pattern: next.pattern,
          matchType: next.matchType,
          action: next.action,
          replacement: next.replacement,
          isEnabled: next.isEnabled,
        })
        .where(eq(mrContentFilters.id, id));
      return next;
    },

    async deleteContentFilter(id) {
      const rows = await db
        .select({ id: mrContentFilters.id })
        .from(mrContentFilters)
        .where(eq(mrContentFilters.id, id))
        .limit(1);
      if (rows.length === 0) return false;
      await db.delete(mrContentFilters).where(eq(mrContentFilters.id, id));
      return true;
    },
  };
}
