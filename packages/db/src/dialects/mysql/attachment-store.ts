import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { AttachmentRecord, AttachmentStore } from '../../attachment-store.js';
import type { MysqlMoiradiDb } from './client.js';
import { mrAttachments } from './schema/forum.js';

export function createMysqlAttachmentStore(db: MysqlMoiradiDb): AttachmentStore {
  return {
    async create(input) {
      const metadataJson = input.metadataJson ?? {};
      const inserted = await db.insert(mrAttachments).values({
        ownerUserId: input.ownerUserId,
        entityType: input.entityType,
        entityId: input.entityId,
        filename: input.filename,
        storageDriver: input.storageDriver,
        storageKey: input.storageKey,
        mimeType: input.mimeType,
        fileSize: input.fileSize,
        isImage: input.isImage,
        downloadsCount: 0,
        metadataJson,
        createdAt: input.createdAt,
      });
      const record: AttachmentRecord = {
        id: Number(inserted[0].insertId),
        ownerUserId: input.ownerUserId,
        entityType: input.entityType,
        entityId: input.entityId,
        filename: input.filename,
        storageDriver: input.storageDriver,
        storageKey: input.storageKey,
        mimeType: input.mimeType,
        fileSize: input.fileSize,
        isImage: input.isImage,
        downloadsCount: 0,
        metadataJson,
        createdAt: input.createdAt,
      };
      return record;
    },

    async findById(id) {
      const rows = await db.select().from(mrAttachments).where(eq(mrAttachments.id, id)).limit(1);
      return rows[0] ?? null;
    },

    async listByEntity(entityType, entityId) {
      return db
        .select()
        .from(mrAttachments)
        .where(and(eq(mrAttachments.entityType, entityType), eq(mrAttachments.entityId, entityId)))
        .orderBy(asc(mrAttachments.id));
    },

    async attachToEntity(attachmentIds, ownerUserId, entityType, entityId) {
      if (attachmentIds.length === 0) return 0;
      const res = await db
        .update(mrAttachments)
        .set({ entityType, entityId })
        .where(
          and(
            inArray(mrAttachments.id, [...attachmentIds]),
            eq(mrAttachments.ownerUserId, ownerUserId),
            eq(mrAttachments.entityId, 0),
          ),
        );
      return Number(res[0].affectedRows ?? 0);
    },

    async incrementDownloads(id) {
      await db
        .update(mrAttachments)
        .set({ downloadsCount: sql`${mrAttachments.downloadsCount} + 1` })
        .where(eq(mrAttachments.id, id));
    },

    async deleteById(id) {
      const res = await db.delete(mrAttachments).where(eq(mrAttachments.id, id));
      return Number(res[0].affectedRows ?? 0) > 0;
    },
  };
}
