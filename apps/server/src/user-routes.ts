import type { PublicUserProfile, UserProfileStore } from '@moiradi/db';
import type { MoiradiKernel } from '@moiradi/kernel';
import {
  ATTACHMENT_SERVICE_TOKEN,
  AttachmentError,
  type AttachmentService,
  decodeBase64Strict,
} from '@moiradi/plugin-attachments';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

const positiveInt = z.coerce.number().int().positive();

const paginationQuerySchema = z.object({
  page: positiveInt.optional(),
  pageSize: positiveInt.max(100).optional(),
});

const usernameParamsSchema = z.object({
  username: z.string().min(1).max(64),
});

const userIdParamsSchema = z.object({
  userId: positiveInt,
});

const sessionIdParamsSchema = z.object({
  sessionId: z.string().min(1).max(128),
});

function isSafeProfileUrl(raw: string): boolean {
  if (raw.startsWith('/')) {
    return !raw.startsWith('//');
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const safeOptionalUrlSchema = z
  .string()
  .trim()
  .max(512)
  .refine((v) => v === '' || isSafeProfileUrl(v), {
    message: 'URL must start with https://, http://, or /',
  })
  .nullable()
  .optional();

const updateProfileBodySchema = z.object({
  displayName: z.string().trim().min(1).max(64).optional(),
  avatarUrl: z.null().optional(),
  bio: z.string().max(1000).nullable().optional(),
  location: z.string().max(128).nullable().optional(),
  website: safeOptionalUrlSchema,
  signatureRaw: z.string().max(500).nullable().optional(),
});

const uploadAvatarBodySchema = z.object({
  filename: z.string().min(1).max(255),
  contentBase64: z.string().min(1),
});

const updateNotificationPrefsBodySchema = z.object({
  onReply: z.boolean().optional(),
  onMention: z.boolean().optional(),
  onDm: z.boolean().optional(),
  onFollow: z.boolean().optional(),
  onSystem: z.boolean().optional(),
});

function toAuthorSummary(profile: PublicUserProfile | undefined) {
  if (!profile) return null;
  return {
    id: profile.id,
    username: profile.username,
    displayName: profile.displayName,
    avatarUrl: profile.avatarUrl,
    roleSlugs: profile.roleSlugs,
    signatureRaw: profile.signatureRaw,
  };
}

function requireUserId(request: FastifyRequest, reply: FastifyReply): number | null {
  if (!request.auth || request.auth.userId === null) {
    reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Authentication required.' });
    return null;
  }
  return request.auth.userId;
}

/**
 * Pure Ring-0 Host routes for member profiles, social relations (follow/block),
 * and personal account settings (profile, avatar, notification prefs, sessions).
 */
export function registerUserRoutes(
  app: FastifyInstance,
  kernel: MoiradiKernel,
  profileStore?: UserProfileStore,
): void {
  if (!profileStore) return;

  const api = app.withTypeProvider<ZodTypeProvider>();
  let attachmentService: AttachmentService | null = null;
  try {
    attachmentService = kernel.getService<AttachmentService>(ATTACHMENT_SERVICE_TOKEN);
  } catch {
    attachmentService = null;
  }

  api.get(
    '/api/v1/users/:userId/avatar',
    { schema: { params: userIdParamsSchema } },
    async (request, reply) => {
      const { userId } = request.params;
      const profiles = await profileStore.findPublicProfilesByIds([userId]);
      const profile = profiles.get(userId);
      if (profile?.avatarUrl && isSafeProfileUrl(profile.avatarUrl)) {
        return reply.redirect(profile.avatarUrl, 302);
      }
      const initial = (profile?.username || profile?.displayName || 'U').slice(0, 1).toUpperCase();
      const safeInitial = initial.replace(/[^A-Z0-9]/g, 'U');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" rx="16" fill="#2563eb"/><text x="48" y="60" font-family="sans-serif" font-size="42" font-weight="600" fill="#ffffff" text-anchor="middle">${safeInitial}</text></svg>`;
      reply.header('cache-control', 'public, max-age=300');
      return reply.code(200).type('image/svg+xml; charset=utf-8').send(svg);
    },
  );

  api.get(
    '/api/v1/users/:username',
    { schema: { params: usernameParamsSchema, querystring: paginationQuerySchema } },
    async (request, reply) => {
      let rawProfile = await profileStore.findPublicProfileByUsername(request.params.username);
      if (!rawProfile && /^\d+$/.test(request.params.username)) {
        const numericId = Number.parseInt(request.params.username, 10);
        if (Number.isSafeInteger(numericId) && numericId > 0) {
          const map = await profileStore.findPublicProfilesByIds([numericId]);
          rawProfile = map.get(numericId) ?? null;
        }
      }
      if (!rawProfile) {
        return reply.code(404).send({ error: 'USER_NOT_FOUND', message: 'Member not found.' });
      }
      const hookedAvatar = await kernel.applyHook<
        string | null,
        { readonly userId: number; readonly username: string }
      >('user.avatar.resolve', rawProfile.avatarUrl, {
        userId: rawProfile.id,
        username: rawProfile.username,
      });
      const resolvedAvatarUrl =
        hookedAvatar === null ||
        (typeof hookedAvatar === 'string' && isSafeProfileUrl(hookedAvatar))
          ? hookedAvatar
          : rawProfile.avatarUrl;
      const profile: PublicUserProfile =
        resolvedAvatarUrl === rawProfile.avatarUrl
          ? rawProfile
          : { ...rawProfile, avatarUrl: resolvedAvatarUrl };
      const page = request.query.page ?? 1;
      const pageSize = request.query.pageSize ?? 20;
      const threadsRes = await profileStore.listThreadsByAuthor(profile.id, page, pageSize);
      const viewerId = request.auth?.userId ?? null;
      const rel =
        viewerId !== null && viewerId !== profile.id
          ? await profileStore.getRelationState(viewerId, profile.id)
          : { isFollowing: false, isBlocked: false };
      return {
        profile,
        threads: {
          ...threadsRes,
          items: threadsRes.items.map((t) => ({ ...t, author: toAuthorSummary(profile) })),
        },
        isFollowing: rel.isFollowing,
        isBlocked: rel.isBlocked,
      };
    },
  );

  api.post(
    '/api/v1/users/:userId/follow',
    { schema: { params: userIdParamsSchema } },
    async (request, reply) => {
      const userId = requireUserId(request, reply);
      if (userId === null) return;
      if (userId === request.params.userId) {
        return reply
          .code(400)
          .send({ error: 'INVALID_TARGET', message: 'You cannot follow yourself.' });
      }
      const { active } = await profileStore.toggleRelation(
        userId,
        request.params.userId,
        'follow',
        new Date(),
      );
      return { following: active };
    },
  );

  api.post(
    '/api/v1/users/:userId/block',
    { schema: { params: userIdParamsSchema } },
    async (request, reply) => {
      const userId = requireUserId(request, reply);
      if (userId === null) return;
      if (userId === request.params.userId) {
        return reply
          .code(400)
          .send({ error: 'INVALID_TARGET', message: 'You cannot block yourself.' });
      }
      const { active } = await profileStore.toggleRelation(
        userId,
        request.params.userId,
        'block',
        new Date(),
      );
      return { blocked: active };
    },
  );

  api.get('/api/v1/settings/profile', async (request, reply) => {
    const userId = requireUserId(request, reply);
    if (userId === null) return;
    const profiles = await profileStore.findPublicProfilesByIds([userId]);
    const profile = profiles.get(userId);
    if (!profile) {
      return reply.code(404).send({ error: 'USER_NOT_FOUND', message: 'Profile not found.' });
    }
    return { profile };
  });

  api.patch(
    '/api/v1/settings/profile',
    { schema: { body: updateProfileBodySchema } },
    async (request, reply) => {
      const userId = requireUserId(request, reply);
      if (userId === null) return;
      const body = request.body;
      const updated = await profileStore.updateUserProfile(userId, {
        ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
        ...(body.avatarUrl === null ? { avatarUrl: null } : {}),
        ...(body.bio !== undefined ? { bio: body.bio?.trim() || null } : {}),
        ...(body.location !== undefined ? { location: body.location?.trim() || null } : {}),
        ...(body.website !== undefined ? { website: body.website || null } : {}),
        ...(body.signatureRaw !== undefined
          ? { signatureRaw: body.signatureRaw?.trim() || null }
          : {}),
        now: new Date(),
      });
      if (!updated) {
        return reply.code(404).send({ error: 'USER_NOT_FOUND', message: 'Profile not found.' });
      }
      return { profile: updated };
    },
  );

  if (attachmentService) {
    api.post(
      '/api/v1/settings/avatar',
      { schema: { body: uploadAvatarBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;

        try {
          const data = decodeBase64Strict(
            request.body.contentBase64,
            attachmentService.maxFileSizeBytes,
          );
          const attachment = await attachmentService.upload({
            ownerUserId: userId,
            filename: request.body.filename,
            data,
            entityType: 'avatar',
            entityId: userId,
          });
          if (!attachment.isImage) {
            await attachmentService.deleteAttachment(attachment.id, { userId });
            return reply.code(400).send({
              error: 'INVALID_AVATAR_TYPE',
              message: 'Avatar must be a PNG, JPEG, GIF, or WebP image.',
            });
          }
          const avatarUrl = `/api/v1/avatars/${attachment.id}`;
          const updated = await profileStore.updateUserProfile(userId, {
            avatarUrl,
            now: new Date(),
          });
          if (!updated) {
            return reply.code(404).send({ error: 'USER_NOT_FOUND', message: 'Profile not found.' });
          }
          return reply.code(201).send({ profile: updated, avatarUrl });
        } catch (err) {
          if (err instanceof AttachmentError) {
            const status =
              err.code === 'ATTACHMENT_NOT_FOUND'
                ? 404
                : err.code === 'FORBIDDEN' || err.code === 'INVALID_TOKEN'
                  ? 403
                  : err.code === 'FILE_TOO_LARGE'
                    ? 413
                    : 400;
            return reply.code(status).send({ error: err.code, message: err.message });
          }
          throw err;
        }
      },
    );
  }

  api.get('/api/v1/settings/notifications', async (request, reply) => {
    const userId = requireUserId(request, reply);
    if (userId === null) return;
    const prefs = await profileStore.getNotificationPrefs(userId);
    return { prefs };
  });

  api.patch(
    '/api/v1/settings/notifications',
    { schema: { body: updateNotificationPrefsBodySchema } },
    async (request, reply) => {
      const userId = requireUserId(request, reply);
      if (userId === null) return;
      const body = request.body;
      const prefs = await profileStore.updateNotificationPrefs(userId, {
        ...(body.onReply !== undefined ? { onReply: body.onReply } : {}),
        ...(body.onMention !== undefined ? { onMention: body.onMention } : {}),
        ...(body.onDm !== undefined ? { onDm: body.onDm } : {}),
        ...(body.onFollow !== undefined ? { onFollow: body.onFollow } : {}),
        ...(body.onSystem !== undefined ? { onSystem: body.onSystem } : {}),
      });
      return { prefs };
    },
  );

  api.get('/api/v1/settings/sessions', async (request, reply) => {
    const userId = requireUserId(request, reply);
    if (userId === null) return;
    const currentSessionId = request.auth?.sessionId ?? '';
    const sessions = await profileStore.listActiveSessions(userId, new Date());
    return {
      sessions: sessions.map((s) => ({
        ...s,
        isCurrent: s.id === currentSessionId,
      })),
    };
  });

  api.delete(
    '/api/v1/settings/sessions/:sessionId',
    { schema: { params: sessionIdParamsSchema } },
    async (request, reply) => {
      const userId = requireUserId(request, reply);
      if (userId === null) return;
      const revoked = await profileStore.revokeUserSession(
        userId,
        request.params.sessionId,
        new Date(),
      );
      if (!revoked) {
        return reply.code(404).send({ error: 'SESSION_NOT_FOUND', message: 'Session not found.' });
      }
      return { ok: true };
    },
  );
}
