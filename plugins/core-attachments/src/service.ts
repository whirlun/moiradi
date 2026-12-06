import { randomUUID } from 'node:crypto';
import type { AttachmentRecord, AttachmentStore } from '@moiradi/db';
import type { EventRegistryView } from '@moiradi/plugin-sdk';
import type { ResolvedAttachment } from '@moiradi/shared';
import type { StorageDriver } from './storage.js';
import { createSignedDownloadToken, verifySignedDownloadToken } from './tokens.js';

export type AttachmentErrorCode =
  | 'FILE_TOO_LARGE'
  | 'EMPTY_FILE'
  | 'INVALID_BASE64'
  | 'DISALLOWED_FILE_TYPE'
  | 'ATTACHMENT_NOT_FOUND'
  | 'INVALID_TOKEN'
  | 'FORBIDDEN';

export class AttachmentError extends Error {
  readonly code: AttachmentErrorCode;

  constructor(code: AttachmentErrorCode, message: string) {
    super(message);
    this.name = 'AttachmentError';
    this.code = code;
  }
}

export interface DetectedFileType {
  readonly mimeType: string;
  readonly extension: string;
  readonly isImage: boolean;
}

const DEFAULT_ALLOWED_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
  'application/zip',
  'text/plain',
]);

/**
 * Inspects file magic bytes instead of trusting client-declared Content-Type.
 * Explicitly never treats SVG or HTML as safe image uploads.
 */
export function sniffFileType(data: Uint8Array, filename: string): DetectedFileType | null {
  if (data.length >= 8) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      data[0] === 0x89 &&
      data[1] === 0x50 &&
      data[2] === 0x4e &&
      data[3] === 0x47 &&
      data[4] === 0x0d &&
      data[5] === 0x0a &&
      data[6] === 0x1a &&
      data[7] === 0x0a
    ) {
      return { mimeType: 'image/png', extension: 'png', isImage: true };
    }
  }
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: 'jpg', isImage: true };
  }
  if (
    data.length >= 6 &&
    data[0] === 0x47 &&
    data[1] === 0x49 &&
    data[2] === 0x46 &&
    data[3] === 0x38 &&
    (data[4] === 0x37 || data[4] === 0x39) &&
    data[5] === 0x61
  ) {
    return { mimeType: 'image/gif', extension: 'gif', isImage: true };
  }
  if (
    data.length >= 12 &&
    data[0] === 0x52 &&
    data[1] === 0x49 &&
    data[2] === 0x46 &&
    data[3] === 0x46 &&
    data[8] === 0x57 &&
    data[9] === 0x45 &&
    data[10] === 0x42 &&
    data[11] === 0x50
  ) {
    return { mimeType: 'image/webp', extension: 'webp', isImage: true };
  }
  if (
    data.length >= 5 &&
    data[0] === 0x25 &&
    data[1] === 0x50 &&
    data[2] === 0x44 &&
    data[3] === 0x46 &&
    data[4] === 0x2d
  ) {
    return { mimeType: 'application/pdf', extension: 'pdf', isImage: false };
  }
  if (
    data.length >= 4 &&
    data[0] === 0x50 &&
    data[1] === 0x4b &&
    (data[2] === 0x03 || data[2] === 0x05) &&
    (data[3] === 0x04 || data[3] === 0x06)
  ) {
    return { mimeType: 'application/zip', extension: 'zip', isImage: false };
  }

  // Plain text only when filename ends with .txt and payload contains no NUL bytes
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith('.txt')) {
    for (let i = 0; i < Math.min(data.length, 512); i += 1) {
      if (data[i] === 0) {
        return null;
      }
    }
    return { mimeType: 'text/plain', extension: 'txt', isImage: false };
  }

  return null;
}

const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Strictly validates and decodes a canonical base64 string into a Uint8Array,
 * checking the exact decoded byte length against `maxBytes` BEFORE allocating.
 */
export function decodeBase64Strict(raw: string, maxBytes: number): Uint8Array {
  if (raw.length === 0) {
    throw new AttachmentError('EMPTY_FILE', 'Uploaded file cannot be empty');
  }
  if (raw.length % 4 !== 0 || !STRICT_BASE64_RE.test(raw)) {
    throw new AttachmentError(
      'INVALID_BASE64',
      'Attachment content must be valid canonical base64',
    );
  }
  const padding = raw.endsWith('==') ? 2 : raw.endsWith('=') ? 1 : 0;
  const decodedBytes = (raw.length * 3) / 4 - padding;
  if (decodedBytes <= 0) {
    throw new AttachmentError('EMPTY_FILE', 'Uploaded file cannot be empty');
  }
  if (decodedBytes > maxBytes) {
    throw new AttachmentError(
      'FILE_TOO_LARGE',
      `File exceeds maximum allowed size of ${maxBytes} bytes`,
    );
  }
  const buf = Buffer.from(raw, 'base64');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

export function sanitizeFilename(raw: string): string {
  const leaf = raw.replace(/\\/g, '/').split('/').pop() ?? '';
  let cleaned = '';
  for (let i = 0; i < leaf.length; i += 1) {
    const ch = leaf[i] ?? '';
    const code = leaf.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || '"<>|:*?'.includes(ch)) {
      continue;
    }
    cleaned += ch;
  }
  const base = cleaned.trim();
  if (!base) {
    return 'attachment';
  }
  return base.slice(0, 255);
}

export interface UploadAttachmentRequest {
  readonly ownerUserId: number;
  readonly filename: string;
  readonly data: Uint8Array;
  readonly entityType?: string;
  readonly entityId?: number;
}

export interface AttachmentServiceDeps {
  readonly store: AttachmentStore;
  readonly storage: StorageDriver;
  readonly signingSecret: string;
  readonly maxFileSizeBytes?: number;
  readonly allowedMimeTypes?: ReadonlySet<string>;
  readonly defaultTokenTtlSeconds?: number;
  readonly events?: EventRegistryView;
  readonly clock?: () => Date;
}

export const ATTACHMENT_EVENTS = {
  UPLOADED: 'attachments.uploaded',
  DELETED: 'attachments.deleted',
} as const;

export class AttachmentService {
  private readonly store: AttachmentStore;
  private readonly storage: StorageDriver;
  private readonly signingSecret: string;
  readonly maxFileSizeBytes: number;
  private readonly allowedMimeTypes: ReadonlySet<string>;
  private readonly defaultTokenTtlSeconds: number;
  private readonly events: EventRegistryView | undefined;
  private readonly clock: () => Date;

  constructor(deps: AttachmentServiceDeps) {
    this.store = deps.store;
    this.storage = deps.storage;
    this.signingSecret = deps.signingSecret;
    this.maxFileSizeBytes = deps.maxFileSizeBytes ?? 10 * 1024 * 1024; // 10 MiB
    this.allowedMimeTypes = deps.allowedMimeTypes ?? DEFAULT_ALLOWED_MIMES;
    this.defaultTokenTtlSeconds = deps.defaultTokenTtlSeconds ?? 900; // 15 minutes
    this.events = deps.events;
    this.clock = deps.clock ?? (() => new Date());
  }

  async upload(req: UploadAttachmentRequest): Promise<AttachmentRecord> {
    if (req.data.byteLength === 0) {
      throw new AttachmentError('EMPTY_FILE', 'Uploaded file cannot be empty');
    }
    if (req.data.byteLength > this.maxFileSizeBytes) {
      throw new AttachmentError(
        'FILE_TOO_LARGE',
        `File exceeds maximum allowed size of ${this.maxFileSizeBytes} bytes`,
      );
    }

    const safeName = sanitizeFilename(req.filename);
    const detected = sniffFileType(req.data, safeName);
    if (!detected || !this.allowedMimeTypes.has(detected.mimeType)) {
      throw new AttachmentError(
        'DISALLOWED_FILE_TYPE',
        'File signature does not match an allowed attachment type',
      );
    }

    const now = this.clock();
    const yyyy = String(now.getUTCFullYear());
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(now.getUTCDate()).padStart(2, '0');
    const storageKey = `${yyyy}/${mm}/${dd}/${randomUUID()}.${detected.extension}`;

    await this.storage.put(storageKey, req.data, detected.mimeType);

    const record = await this.store.create({
      ownerUserId: req.ownerUserId,
      entityType: req.entityType ?? 'post',
      entityId: req.entityId ?? 0,
      filename: safeName,
      storageDriver: this.storage.kind,
      storageKey,
      mimeType: detected.mimeType,
      fileSize: req.data.byteLength,
      isImage: detected.isImage,
      createdAt: now,
    });

    if (this.events) {
      await this.events.emit(ATTACHMENT_EVENTS.UPLOADED, { attachment: record });
    }

    return record;
  }

  async bindToEntity(
    attachmentIds: readonly number[],
    ownerUserId: number,
    entityType: string,
    entityId: number,
  ): Promise<number> {
    return this.store.attachToEntity(attachmentIds, ownerUserId, entityType, entityId);
  }

  async listByEntity(entityType: string, entityId: number): Promise<readonly AttachmentRecord[]> {
    return this.store.listByEntity(entityType, entityId);
  }

  createDownloadToken(
    attachmentId: number,
    viewerUserId: number | null = null,
    ttlSeconds?: number,
  ): string {
    const nowSec = Math.floor(this.clock().getTime() / 1000);
    const ttl = ttlSeconds ?? this.defaultTokenTtlSeconds;
    return createSignedDownloadToken(
      {
        aid: attachmentId,
        uid: viewerUserId,
        exp: nowSec + ttl,
      },
      this.signingSecret,
    );
  }

  toResolvedAttachment(
    record: AttachmentRecord,
    viewerUserId: number | null = null,
  ): ResolvedAttachment {
    const token = this.createDownloadToken(record.id, viewerUserId);
    return {
      url: `/api/v1/attachments/${record.id}/download?token=${encodeURIComponent(token)}`,
      filename: record.filename,
      isImage: record.isImage,
    };
  }

  async downloadWithToken(
    attachmentId: number,
    token: string,
    viewerUserId: number | null = null,
  ): Promise<{ readonly record: AttachmentRecord; readonly data: Uint8Array }> {
    const nowSec = Math.floor(this.clock().getTime() / 1000);
    const verified = verifySignedDownloadToken(token, this.signingSecret, nowSec);
    if (!verified || verified.aid !== attachmentId) {
      throw new AttachmentError('INVALID_TOKEN', 'Download token is invalid or expired');
    }
    if (verified.uid !== null && verified.uid !== viewerUserId) {
      throw new AttachmentError('FORBIDDEN', 'Download token is bound to a different user');
    }

    const record = await this.store.findById(attachmentId);
    if (!record) {
      throw new AttachmentError('ATTACHMENT_NOT_FOUND', `Attachment ${attachmentId} not found`);
    }

    const data = await this.storage.get(record.storageKey);
    if (!data) {
      throw new AttachmentError('ATTACHMENT_NOT_FOUND', 'Attachment blob is missing from storage');
    }

    await this.store.incrementDownloads(record.id);
    return { record, data };
  }

  async downloadPublicAvatar(
    attachmentId: number,
  ): Promise<{ readonly record: AttachmentRecord; readonly data: Uint8Array }> {
    const record = await this.store.findById(attachmentId);
    if (!record || record.entityType !== 'avatar' || !record.isImage) {
      throw new AttachmentError('ATTACHMENT_NOT_FOUND', `Avatar ${attachmentId} not found`);
    }
    const data = await this.storage.get(record.storageKey);
    if (!data) {
      throw new AttachmentError('ATTACHMENT_NOT_FOUND', 'Avatar blob is missing from storage');
    }
    return { record, data };
  }

  async deleteAttachment(
    attachmentId: number,
    actor: { readonly userId: number; readonly isModerator?: boolean },
  ): Promise<void> {
    const record = await this.store.findById(attachmentId);
    if (!record) {
      throw new AttachmentError('ATTACHMENT_NOT_FOUND', `Attachment ${attachmentId} not found`);
    }
    if (record.ownerUserId !== actor.userId && !actor.isModerator) {
      throw new AttachmentError(
        'FORBIDDEN',
        'You do not have permission to delete this attachment',
      );
    }

    await this.store.deleteById(record.id);
    await this.storage.delete(record.storageKey);

    if (this.events) {
      await this.events.emit(ATTACHMENT_EVENTS.DELETED, {
        attachmentId: record.id,
        actorUserId: actor.userId,
      });
    }
  }
}
