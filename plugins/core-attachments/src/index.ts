import type { AttachmentStore } from '@moiradi/db';
import { definePlugin, z } from '@moiradi/plugin-sdk';
import { AttachmentService } from './service.js';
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

export const coreAttachmentsPlugin = definePlugin({
  manifest: {
    id: '@moiradi/plugin-attachments',
    name: 'Moiradi Attachments',
    version: '0.1.0',
    ring: 1,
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
    ctx.logger.info('Core Attachments plugin booted', { driver: storage.kind });
  },
});

export * from './service.js';
export * from './storage.js';
export * from './tokens.js';
