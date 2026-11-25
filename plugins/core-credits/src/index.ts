import type { CreditStore } from '@moiradi/db';
import { definePlugin, z } from '@moiradi/plugin-sdk';
import { CreditService } from './service.js';

export const CREDIT_SERVICE_TOKEN = 'credit.service';
export const CREDIT_STORE_TOKEN = 'db.creditStore';

const rewardRuleSchema = z.object({
  event: z.string().min(1),
  currencyCode: z.string().min(1),
  delta: z
    .number()
    .int()
    .refine((n) => n !== 0),
  reason: z.string().optional(),
});

export const creditsSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  rewardRules: z.array(rewardRuleSchema).default([]),
});

export type CreditsPluginSettings = z.infer<typeof creditsSettingsSchema>;

interface ForumEventPayload {
  readonly actorUserId?: number;
  readonly thread?: { readonly id: number };
  readonly post?: { readonly id: number };
}

export const coreCreditsPlugin = definePlugin({
  manifest: {
    id: '@moiradi/plugin-credits',
    name: 'Moiradi Virtual Credits',
    version: '0.1.0',
    ring: 1,
  },
  settingsSchema: creditsSettingsSchema,

  async boot(ctx) {
    const settings = await ctx.getSettings();
    if (!ctx.services.has(CREDIT_STORE_TOKEN)) {
      ctx.logger.warn('CreditStore not provided; skipping CreditService registration');
      return;
    }

    const store = ctx.services.get<CreditStore>(CREDIT_STORE_TOKEN);
    const service = new CreditService({
      store,
      enabled: settings.enabled,
      events: ctx.events,
    });
    ctx.services.provide(CREDIT_SERVICE_TOKEN, service);

    if (settings.enabled) {
      for (const rule of settings.rewardRules) {
        ctx.events.on<ForumEventPayload>(rule.event, async (payload) => {
          if (!payload || typeof payload.actorUserId !== 'number') {
            return;
          }
          const referenceType = payload.post ? 'post' : payload.thread ? 'thread' : null;
          const referenceId = payload.post
            ? String(payload.post.id)
            : payload.thread
              ? String(payload.thread.id)
              : null;
          await service.adjustBalance({
            userId: payload.actorUserId,
            currencyCode: rule.currencyCode,
            delta: rule.delta,
            operation: `reward:${rule.event}`,
            referenceType,
            referenceId,
            ...(rule.reason !== undefined ? { reason: rule.reason } : {}),
            allowNegative: rule.delta < 0,
          });
        });
      }
    }

    ctx.logger.info('Core Credits plugin booted', { enabled: settings.enabled });
  },
});

export * from './service.js';
