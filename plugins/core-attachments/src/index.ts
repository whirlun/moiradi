import type { AttachmentStore } from '@moiradi/db';
import { type PluginRouteResponse, definePlugin, z } from '@moiradi/plugin-sdk';
import { AttachmentError, AttachmentService, decodeBase64Strict } from './service.js';
import { LocalFsStorageDriver, type StorageDriver } from './storage.js';

export const ATTACHMENT_SERVICE_TOKEN = 'attachments.service';
export const ATTACHMENT_STORE_TOKEN = 'db.attachmentStore';
export const ATTACHMENT_STORAGE_TOKEN = 'attachments.storage';

export const attachmentsSettingsSchema = z.object({
  signingSecret: z.string().min(16),
  storageRootDir: z.string().default('./data/attachments'),
  maxFileSizeBytes: z
    .number()
    .int()
    .positive()
    .default(10 * 1024 * 1024),
  defaultTokenTtlSeconds: z.number().int().positive().default(900),
});

export type AttachmentsPluginSettings = z.infer<typeof attachmentsSettingsSchema>;

const positiveInt = z.coerce.number().int().positive();

const attachmentIdParamsSchema = z.object({
  attachmentId: positiveInt,
});

const uploadAttachmentBodySchema = z.object({
  filename: z.string().min(1).max(255),
  contentBase64: z.string().min(1),
  entityType: z.string().max(32).optional(),
  entityId: z.number().int().nonnegative().optional(),
});

const downloadQuerySchema = z.object({
  token: z.string().min(1),
});

function mapAttachmentError(err: unknown): PluginRouteResponse {
  if (err instanceof AttachmentError) {
    const status =
      err.code === 'ATTACHMENT_NOT_FOUND'
        ? 404
        : err.code === 'FORBIDDEN' || err.code === 'INVALID_TOKEN'
          ? 403
          : err.code === 'FILE_TOO_LARGE'
            ? 413
            : 400;
    return { status, body: { error: err.code, message: err.message } };
  }
  throw err;
}

export const coreAttachmentsPlugin = definePlugin({
  manifest: {
    id: '@moiradi/plugin-attachments',
    name: 'Moiradi Attachments',
    version: '0.1.0',
    routeScope: 'core',
  },
  settingsSchema: attachmentsSettingsSchema,

  async boot(ctx) {
    if (!ctx.services.has(ATTACHMENT_STORE_TOKEN)) {
      ctx.logger.warn('AttachmentStore not provided; skipping AttachmentService registration');
      return;
    }

    const settings = await ctx.getSettings();
    const store = ctx.services.get<AttachmentStore>(ATTACHMENT_STORE_TOKEN);
    const storage = ctx.services.has(ATTACHMENT_STORAGE_TOKEN)
      ? ctx.services.get<StorageDriver>(ATTACHMENT_STORAGE_TOKEN)
      : new LocalFsStorageDriver(settings.storageRootDir);

    const service = new AttachmentService({
      store,
      storage,
      signingSecret: settings.signingSecret,
      maxFileSizeBytes: settings.maxFileSizeBytes,
      defaultTokenTtlSeconds: settings.defaultTokenTtlSeconds,
      events: ctx.events,
    });
    ctx.services.provide(ATTACHMENT_SERVICE_TOKEN, service);

    ctx.routes.post('/attachments', async (req) => {
      if (req.auth.userId === null) {
        return { status: 401, body: { error: 'UNAUTHORIZED', message: 'Authentication required' } };
      }
      const parsed = uploadAttachmentBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid attachment payload',
          },
        };
      }
      try {
        const data = decodeBase64Strict(parsed.data.contentBase64, service.maxFileSizeBytes);
        const attachment = await service.upload({
          ownerUserId: req.auth.userId,
          filename: parsed.data.filename,
          data,
          ...(parsed.data.entityType !== undefined ? { entityType: parsed.data.entityType } : {}),
          ...(parsed.data.entityId !== undefined ? { entityId: parsed.data.entityId } : {}),
        });
        const downloadUrl = service.toResolvedAttachment(attachment, req.auth.userId).url;
        return { status: 201, body: { attachment, downloadUrl } };
      } catch (err) {
        return mapAttachmentError(err);
      }
    });

    ctx.routes.get('/attachments/:attachmentId/download', async (req) => {
      const parsedParams = attachmentIdParamsSchema.safeParse(req.params);
      if (!parsedParams.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsedParams.error.issues[0]?.message ?? 'Invalid attachment id',
          },
        };
      }
      const parsedQuery = downloadQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsedQuery.error.issues[0]?.message ?? 'Missing download token',
          },
        };
      }
      try {
        const { record, data } = await service.downloadWithToken(
          parsedParams.data.attachmentId,
          parsedQuery.data.token,
          req.auth.userId,
        );
        const disposition = record.isImage ? 'inline' : 'attachment';
        return {
          status: 200,
          rawBody: data,
          contentType: record.mimeType,
          headers: {
            'X-Content-Type-Options': 'nosniff',
            'Content-Disposition': `${disposition}; filename="${record.filename}"`,
          },
        };
      } catch (err) {
        return mapAttachmentError(err);
      }
    });

    ctx.routes.get('/avatars/:attachmentId', async (req) => {
      const parsedParams = attachmentIdParamsSchema.safeParse(req.params);
      if (!parsedParams.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsedParams.error.issues[0]?.message ?? 'Invalid attachment id',
          },
        };
      }
      try {
        const { record, data } = await service.downloadPublicAvatar(parsedParams.data.attachmentId);
        return {
          status: 200,
          rawBody: data,
          contentType: record.mimeType,
          headers: {
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'public, max-age=31536000, immutable',
          },
        };
      } catch (err) {
        return mapAttachmentError(err);
      }
    });

    ctx.routes.delete('/attachments/:attachmentId', async (req) => {
      if (req.auth.userId === null) {
        return { status: 401, body: { error: 'UNAUTHORIZED', message: 'Authentication required' } };
      }
      const parsedParams = attachmentIdParamsSchema.safeParse(req.params);
      if (!parsedParams.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsedParams.error.issues[0]?.message ?? 'Invalid attachment id',
          },
        };
      }
      try {
        const isMod =
          req.auth.roleSlugs.includes('admin') || req.auth.roleSlugs.includes('moderator');
        await service.deleteAttachment(parsedParams.data.attachmentId, {
          userId: req.auth.userId,
          isModerator: isMod,
        });
        return { status: 200, body: { ok: true } };
      } catch (err) {
        return mapAttachmentError(err);
      }
    });

    ctx.logger.info('Core Attachments plugin booted', { driver: storage.kind });
  },
});

export * from './s3-storage.js';
export * from './service.js';
export * from './storage.js';
export * from './tokens.js';
