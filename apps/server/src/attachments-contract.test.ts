import type { AttachmentRecord, AttachmentStore } from '@moiradi/db';
import {
  type AuthSessionRecord,
  type AuthStore,
  type AuthUserSummary,
  type StoredCredential,
  hashPassword,
} from '@moiradi/kernel';
import { MemoryStorageDriver } from '@moiradi/plugin-attachments';
import { describe, expect, it } from 'vitest';
import { createServer } from './index.js';

function createContractAuthStore(pwHash: string): AuthStore {
  const users = new Map<number, AuthUserSummary>([
    [
      1,
      {
        id: 1,
        username: 'alice',
        email: 'alice@example.com',
        displayName: 'Alice',
        status: 'active',
        roleSlugs: ['member'],
        primaryRoleId: 2,
      },
    ],
    [
      2,
      {
        id: 2,
        username: 'bob',
        email: 'bob@example.com',
        displayName: 'Bob',
        status: 'active',
        roleSlugs: ['member'],
        primaryRoleId: 2,
      },
    ],
    [
      3,
      {
        id: 3,
        username: 'mod',
        email: 'mod@example.com',
        displayName: 'Moderator',
        status: 'active',
        roleSlugs: ['moderator'],
        primaryRoleId: 3,
      },
    ],
  ]);
  const cred: StoredCredential = { passwordHash: pwHash, legacyUcHash: null, legacyUcSalt: null };
  const sessions = new Map<string, AuthSessionRecord>();

  return {
    async findUserForLogin(id) {
      for (const u of users.values()) {
        if (id === u.username || id === u.email) return { user: u, credential: cred };
      }
      return null;
    },
    async findUserById(uid) {
      return users.get(uid) ?? null;
    },
    async upgradeCredential() {},
    async createSession(s) {
      sessions.set(s.tokenHash, s);
    },
    async findSessionByTokenHash(hash) {
      return sessions.get(hash) ?? null;
    },
    async revokeSessionByTokenHash(hash, revokedAt) {
      const s = sessions.get(hash);
      if (s) sessions.set(hash, { ...s, revokedAt });
    },
    async revokeAllSessionsForUser() {},
  };
}

function createInMemoryAttachmentStore(): AttachmentStore {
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

async function loginAs(
  app: Awaited<ReturnType<typeof createServer>>['app'],
  identifier: string,
): Promise<{ cookie: string; csrfToken: string }> {
  const loginRes = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { identifier, password: 'secret123' },
  });
  const setCookie = loginRes.headers['set-cookie'];
  const cookie = Array.isArray(setCookie)
    ? setCookie.map((c) => c.split(';')[0] ?? '').join('; ')
    : (String(setCookie ?? '').split(';')[0] ?? '');
  const meRes = await app.inject({
    method: 'GET',
    url: '/api/v1/auth/me',
    headers: { cookie },
  });
  const {
    auth: { csrfToken },
  } = meRes.json() as { auth: { csrfToken: string } };
  return { cookie, csrfToken };
}

// Valid minimal PNG header bytes
const VALID_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02]);
const FAKE_PNG = Buffer.from('<script>alert(1)</script>', 'utf8');

describe('Unit 6.4 HTTP Contract: /api/v1/attachments/* & /api/v1/avatars/:attachmentId', () => {
  it('enforces upload magic-byte check, CSRF, signed binary download, public avatar caching, and delete ownership/moderator RBAC', async () => {
    const hash = await hashPassword('secret123');
    const { app } = await createServer({
      renderMode: 'all-native',
      authStore: createContractAuthStore(hash),
      attachmentStore: createInMemoryAttachmentStore(),
      attachmentStorage: new MemoryStorageDriver(),
    });

    try {
      // Guest upload -> 401
      const guestUpload = await app.inject({
        method: 'POST',
        url: '/api/v1/attachments',
        payload: { filename: 'photo.png', contentBase64: VALID_PNG.toString('base64') },
      });
      expect(guestUpload.statusCode).toBe(401);

      const alice = await loginAs(app, 'alice');
      const bob = await loginAs(app, 'bob');
      const mod = await loginAs(app, 'mod');

      // Upload without CSRF -> 403
      const noCsrf = await app.inject({
        method: 'POST',
        url: '/api/v1/attachments',
        headers: { cookie: alice.cookie },
        payload: { filename: 'photo.png', contentBase64: VALID_PNG.toString('base64') },
      });
      expect(noCsrf.statusCode).toBe(403);

      // Malformed / non-canonical base64 (e.g. data URI prefix or illegal chars) -> 400 INVALID_BASE64
      const badBase64 = await app.inject({
        method: 'POST',
        url: '/api/v1/attachments',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: {
          filename: 'photo.png',
          contentBase64: `data:image/png;base64,${VALID_PNG.toString('base64')}`,
        },
      });
      expect(badBase64.statusCode).toBe(400);
      expect((badBase64.json() as { error: string }).error).toBe('INVALID_BASE64');

      // Spoofed magic bytes -> 400 DISALLOWED_FILE_TYPE
      const spoofed = await app.inject({
        method: 'POST',
        url: '/api/v1/attachments',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: { filename: 'spoof.png', contentBase64: FAKE_PNG.toString('base64') },
      });
      expect(spoofed.statusCode).toBe(400);
      expect((spoofed.json() as { error: string }).error).toBe('DISALLOWED_FILE_TYPE');

      // Valid PNG upload -> 201 { attachment, downloadUrl }
      const uploaded = await app.inject({
        method: 'POST',
        url: '/api/v1/attachments',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: { filename: 'photo.png', contentBase64: VALID_PNG.toString('base64') },
      });
      expect(uploaded.statusCode).toBe(201);
      const { attachment, downloadUrl } = uploaded.json() as {
        attachment: { id: number; filename: string; mimeType: string };
        downloadUrl: string;
      };
      expect(attachment.mimeType).toBe('image/png');
      expect(downloadUrl).toContain(`/api/v1/attachments/${attachment.id}/download?token=`);

      // Download without token -> 400
      const noToken = await app.inject({
        method: 'GET',
        url: `/api/v1/attachments/${attachment.id}/download`,
      });
      expect(noToken.statusCode).toBe(400);

      // Download with bogus token -> 403 INVALID_TOKEN
      const badToken = await app.inject({
        method: 'GET',
        url: `/api/v1/attachments/${attachment.id}/download?token=invalid-token`,
        headers: { cookie: alice.cookie },
      });
      expect(badToken.statusCode).toBe(403);
      expect((badToken.json() as { error: string }).error).toBe('INVALID_TOKEN');

      // Download with valid signed URL -> exact binary bytes & security headers
      const dlRes = await app.inject({
        method: 'GET',
        url: downloadUrl,
        headers: { cookie: alice.cookie },
      });
      expect(dlRes.statusCode).toBe(200);
      expect(dlRes.headers['content-type']).toBe('image/png');
      expect(dlRes.headers['x-content-type-options']).toBe('nosniff');
      expect(dlRes.headers['content-disposition']).toBe(
        `inline; filename="${attachment.filename}"`,
      );
      expect(Buffer.compare(dlRes.rawPayload, VALID_PNG)).toBe(0);

      // Non-avatar attachment requested via /api/v1/avatars/:id -> 404
      const nonAvatarRes = await app.inject({
        method: 'GET',
        url: `/api/v1/avatars/${attachment.id}`,
      });
      expect(nonAvatarRes.statusCode).toBe(404);

      // Upload avatar attachment & fetch publicly via /api/v1/avatars/:id
      const avatarUpload = await app.inject({
        method: 'POST',
        url: '/api/v1/attachments',
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
        payload: {
          filename: 'avatar.png',
          contentBase64: VALID_PNG.toString('base64'),
          entityType: 'avatar',
          entityId: 1,
        },
      });
      expect(avatarUpload.statusCode).toBe(201);
      const { attachment: avatar } = avatarUpload.json() as { attachment: { id: number } };

      const avatarRes = await app.inject({
        method: 'GET',
        url: `/api/v1/avatars/${avatar.id}`,
      });
      expect(avatarRes.statusCode).toBe(200);
      expect(avatarRes.headers['content-type']).toBe('image/png');
      expect(avatarRes.headers['x-content-type-options']).toBe('nosniff');
      expect(avatarRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expect(Buffer.compare(avatarRes.rawPayload, VALID_PNG)).toBe(0);

      // DELETE without CSRF -> 403
      const delNoCsrf = await app.inject({
        method: 'DELETE',
        url: `/api/v1/attachments/${attachment.id}`,
        headers: { cookie: alice.cookie },
      });
      expect(delNoCsrf.statusCode).toBe(403);

      // DELETE by another non-mod user (bob) -> 403 FORBIDDEN
      const delByBob = await app.inject({
        method: 'DELETE',
        url: `/api/v1/attachments/${attachment.id}`,
        headers: { cookie: bob.cookie, 'x-csrf-token': bob.csrfToken },
      });
      expect(delByBob.statusCode).toBe(403);
      expect((delByBob.json() as { error: string }).error).toBe('FORBIDDEN');

      // DELETE by owner (alice) -> 200 { ok: true }
      const delByAlice = await app.inject({
        method: 'DELETE',
        url: `/api/v1/attachments/${attachment.id}`,
        headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrfToken },
      });
      expect(delByAlice.statusCode).toBe(200);
      expect(delByAlice.json()).toEqual({ ok: true });

      // DELETE of alice's avatar by moderator -> 200 { ok: true }
      const delByMod = await app.inject({
        method: 'DELETE',
        url: `/api/v1/attachments/${avatar.id}`,
        headers: { cookie: mod.cookie, 'x-csrf-token': mod.csrfToken },
      });
      expect(delByMod.statusCode).toBe(200);
      expect(delByMod.json()).toEqual({ ok: true });
    } finally {
      await app.close();
    }
  });
});
