import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type {
  AttachmentRecord,
  AttachmentStore,
  StorageDriverKind,
} from '../../attachment-store.js';
import type { PostgresMoiradiDb } from './client.js';
import { pgMrAttachments } from './schema/forum.js';

function toRecord(row: typeof pgMrAttachments.$inferSelect): AttachmentRecord {
  return {
    ...row,
    storageDriver: row.storageDriver as StorageDriverKind,
  };
}

export function createPostgresAttachmentStore(db: PostgresMoiradiDb): AttachmentStore {
  return {
    async create(input) {
      const [row] = await db
        .insert(pgMrAttachments)
        .values({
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
          metadataJson: input.metadataJson ?? {},
          createdAt: input.createdAt,
        })
        .returning();
      if (!row) {
        throw new Error('Failed to insert attachment record');
      }
      return toRecord(row);
    },

    async findById(id) {
      const rows = await db
        .select()
        .from(pgMrAttachments)
        .where(eq(pgMrAttachments.id, id))
        .limit(1);
      return rows[0] ? toRecord(rows[0]) : null;
    },

    async listByEntity(entityType, entityId) {
      const rows = await db
        .select()
        .from(pgMrAttachments)
        .where(
          and(eq(pgMrAttachments.entityType, entityType), eq(pgMrAttachments.entityId, entityId)),
        )
        .orderBy(asc(pgMrAttachments.id));
      return rows.map(toRecord);
    },

    async attachToEntity(attachmentIds, ownerUserId, entityType, entityId) {
      if (attachmentIds.length === 0) return 0;
      const updated = await db
        .update(pgMrAttachments)
        .set({ entityType, entityId })
        .where(
          and(
            inArray(pgMrAttachments.id, [...attachmentIds]),
            eq(pgMrAttachments.ownerUserId, ownerUserId),
            eq(pgMrAttachments.entityId, 0),
          ),
        )
        .returning({ id: pgMrAttachments.id });
      return updated.length;
    },

    async incrementDownloads(id) {
      await db
        .update(pgMrAttachments)
        .set({ downloadsCount: sql`${pgMrAttachments.downloadsCount} + 1` })
        .where(eq(pgMrAttachments.id, id));
    },

    async deleteById(id) {
      const deleted = await db
        .delete(pgMrAttachments)
        .where(eq(pgMrAttachments.id, id))
        .returning({ id: pgMrAttachments.id });
      return deleted.length > 0;
    },
  };
}
