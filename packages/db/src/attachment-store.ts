import type { DbHandle } from './client.js';
import { createMysqlAttachmentStore } from './dialects/mysql/attachment-store.js';
import { createPostgresAttachmentStore } from './dialects/postgres/attachment-store.js';

export type StorageDriverKind = 'local' | 's3' | 'memory';

export interface AttachmentRecord {
  readonly id: number;
  readonly ownerUserId: number;
  readonly entityType: string;
  readonly entityId: number;
  readonly filename: string;
  readonly storageDriver: StorageDriverKind;
  readonly storageKey: string;
  readonly mimeType: string;
  readonly fileSize: number;
  readonly isImage: boolean;
  readonly downloadsCount: number;
  readonly metadataJson: Record<string, unknown>;
  readonly createdAt: Date;
}

export interface CreateAttachmentInput {
  readonly ownerUserId: number;
  readonly entityType: string;
  readonly entityId: number;
  readonly filename: string;
  readonly storageDriver: StorageDriverKind;
  readonly storageKey: string;
  readonly mimeType: string;
  readonly fileSize: number;
  readonly isImage: boolean;
  readonly metadataJson?: Record<string, unknown>;
  readonly createdAt: Date;
}

export interface AttachmentStore {
  create(input: CreateAttachmentInput): Promise<AttachmentRecord>;
  findById(id: number): Promise<AttachmentRecord | null>;
  listByEntity(entityType: string, entityId: number): Promise<readonly AttachmentRecord[]>;
  attachToEntity(
    attachmentIds: readonly number[],
    ownerUserId: number,
    entityType: string,
    entityId: number,
  ): Promise<number>;
  incrementDownloads(id: number): Promise<void>;
  deleteById(id: number): Promise<boolean>;
}

export function createAttachmentStore(handle: DbHandle): AttachmentStore {
  switch (handle.dialect) {
    case 'mysql':
      return createMysqlAttachmentStore(handle.db);
    case 'postgres':
      return createPostgresAttachmentStore(handle.db);
  }
}
