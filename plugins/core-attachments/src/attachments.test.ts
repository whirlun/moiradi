import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AttachmentRecord, AttachmentStore } from '@moiradi/db';
import { MoiradiKernel } from '@moiradi/kernel';
import { definePlugin } from '@moiradi/plugin-sdk';
import { describe, expect, it } from 'vitest';
import {
  ATTACHMENT_SERVICE_TOKEN,
  ATTACHMENT_STORAGE_TOKEN,
  ATTACHMENT_STORE_TOKEN,
  type AttachmentService,
  LocalFsStorageDriver,
  MemoryStorageDriver,
  coreAttachmentsPlugin,
  decodeBase64Strict,
} from './index.js';

function createMemoryAttachmentStore(): AttachmentStore {
  const rows = new Map<number, AttachmentRecord>();
  let nextId = 1;
  return {
    async create(input) {
      const record: AttachmentRecord = {
        id: nextId++,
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
      };
      rows.set(record.id, record);
      return record;
    },
    async findById(id) {
      return rows.get(id) ?? null;
    },
    async listByEntity(entityType, entityId) {
      return [...rows.values()].filter(
        (r) => r.entityType === entityType && r.entityId === entityId,
      );
    },
    async attachToEntity(attachmentIds, ownerUserId, entityType, entityId) {
      let count = 0;
      for (const id of attachmentIds) {
        const r = rows.get(id);
        if (r && r.ownerUserId === ownerUserId && r.entityId === 0) {
          rows.set(id, { ...r, entityType, entityId });
          count += 1;
        }
      }
      return count;
    },
    async incrementDownloads(id) {
      const r = rows.get(id);
      if (r) rows.set(id, { ...r, downloadsCount: r.downloadsCount + 1 });
    },
    async deleteById(id) {
      return rows.delete(id);
    },
  };
}

// Valid minimal PNG header bytes
const VALID_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
const FAKE_PNG_SCRIPT = new TextEncoder().encode('<script>alert(1)</script>');
const SVG_PAYLOAD = new TextEncoder().encode('<svg onload="alert(1)"></svg>');

describe('@moiradi/plugin-attachments', () => {
  it('enforces magic-byte validation, signed download tokens, binding ownership, and deletion', async () => {
    const store = createMemoryAttachmentStore();
    const storage = new MemoryStorageDriver();
    expect(storage.kind).toBe('memory');
    const harness = definePlugin({
      manifest: { id: 'attachments-harness', name: 'Harness', version: '0.1.0' },
      register(ctx) {
        ctx.services.provide(ATTACHMENT_STORE_TOKEN, store);
        ctx.services.provide(ATTACHMENT_STORAGE_TOKEN, storage);
      },
    });

    const kernel = new MoiradiKernel();
    kernel.registerPlugin(harness);
    kernel.registerCorePlugin(coreAttachmentsPlugin, {
      signingSecret: 'super-secret-signing-key-2026',
      maxFileSizeBytes: 1024,
      defaultTokenTtlSeconds: 60,
    });
    await kernel.start();

    const attachments = kernel.getService<AttachmentService>(ATTACHMENT_SERVICE_TOKEN);

    // Reject spoofed PNG and SVG uploads
    await expect(
      attachments.upload({ ownerUserId: 10, filename: 'spoof.png', data: FAKE_PNG_SCRIPT }),
    ).rejects.toMatchObject({ code: 'DISALLOWED_FILE_TYPE' });

    await expect(
      attachments.upload({ ownerUserId: 10, filename: 'xss.svg', data: SVG_PAYLOAD }),
    ).rejects.toMatchObject({ code: 'DISALLOWED_FILE_TYPE' });

    // Upload valid PNG with unsafe filename path
    const uploaded = await attachments.upload({
      ownerUserId: 10,
      filename: '../../evil/photo.png',
      data: VALID_PNG,
    });
    expect(uploaded.filename).toBe('photo.png');
    expect(uploaded.mimeType).toBe('image/png');
    expect(uploaded.isImage).toBe(true);

    // Bind only works for owner
    expect(await attachments.bindToEntity([uploaded.id], 99, 'post', 55)).toBe(0);
    expect(await attachments.bindToEntity([uploaded.id], 10, 'post', 55)).toBe(1);
    expect(await attachments.listByEntity('post', 55)).toHaveLength(1);

    // Signed download token bound to user 20
    const token = attachments.createDownloadToken(uploaded.id, 20, 60);
    await expect(attachments.downloadWithToken(uploaded.id, token, 99)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      attachments.downloadWithToken(uploaded.id, `${token}tampered`, 20),
    ).rejects.toMatchObject({ code: 'INVALID_TOKEN' });

    const downloaded = await attachments.downloadWithToken(uploaded.id, token, 20);
    expect(downloaded.data).toEqual(VALID_PNG);
    expect((await store.findById(uploaded.id))?.downloadsCount).toBe(1);

    // Non-owner cannot delete; owner deletes both DB row and blob
    await expect(attachments.deleteAttachment(uploaded.id, { userId: 20 })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    await attachments.deleteAttachment(uploaded.id, { userId: 10 });
    expect(await store.findById(uploaded.id)).toBeNull();
    expect(await storage.exists(uploaded.storageKey)).toBe(false);
  });

  it('LocalFsStorageDriver blocks path traversal and round-trips safely inside rootDir', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'moiradi-attach-'));
    try {
      const driver = new LocalFsStorageDriver(dir);
      await expect(driver.put('../../etc/passwd', VALID_PNG, 'image/png')).rejects.toThrow();
      await expect(driver.get('foo/\0bar.png')).rejects.toThrow();

      await driver.put('2026/11/24/test.png', VALID_PNG, 'image/png');
      expect(await driver.exists('2026/11/24/test.png')).toBe(true);
      expect(await driver.get('2026/11/24/test.png')).toEqual(VALID_PNG);
      expect(await driver.delete('2026/11/24/test.png')).toBe(true);
      expect(await driver.get('2026/11/24/test.png')).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('decodeBase64Strict rejects malformed base64 and enforces maxBytes before allocating', () => {
    const valid = Buffer.from(VALID_PNG).toString('base64');
    expect(decodeBase64Strict(valid, 64)).toEqual(VALID_PNG);

    expect(() => decodeBase64Strict('', 64)).toThrow(/cannot be empty/i);
    expect(() => decodeBase64Strict('not-base64!!!', 64)).toThrow(/canonical base64/i);
    expect(() => decodeBase64Strict(`data:image/png;base64,${valid}`, 64)).toThrow(
      /canonical base64/i,
    );
    expect(() => decodeBase64Strict(valid, VALID_PNG.byteLength - 1)).toThrow(
      /exceeds maximum allowed size/i,
    );
  });
});
