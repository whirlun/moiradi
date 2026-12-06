import { type CreditStore, CreditStoreError } from '@moiradi/db';
import { definePlugin, z } from '@moiradi/plugin-sdk';
import { CreditError, CreditService } from './service.js';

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
  defaultHideCurrencyCode: z.string().min(1).optional(),
  disabledHidePolicy: z.enum(['unlock', 'keep_locked']).default('unlock'),
});

export type CreditsPluginSettings = z.infer<typeof creditsSettingsSchema>;

interface ForumEventPayload {
  readonly actorUserId?: number;
  readonly thread?: { readonly id: number };
  readonly post?: { readonly id: number };
}

interface HideCanViewState {
  readonly allowed: boolean;
  readonly handled: boolean;
}

interface HideCanViewContext {
  readonly viewer: { readonly userId: number | null };
  readonly requirement: string;
}

const CREDIT_HIDE_RE = /^(?:([a-zA-Z0-9_-]+):)?(\d+)$/;

const paginationQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const transferBodySchema = z.object({
  toUserId: z.number().int().positive(),
  currencyCode: z.string().min(1).max(32),
  amount: z.number().int().positive(),
  reason: z.string().max(255).optional(),
});

export const coreCreditsPlugin = definePlugin({
  manifest: {
    id: '@moiradi/plugin-credits',
    name: 'Moiradi Virtual Credits',
    version: '0.1.0',
    routeScope: 'core',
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

    ctx.routes.get('/credits/currencies', async () => ({
      status: 200,
      body: {
        enabled: service.isEnabled(),
        currencies: await service.listCurrencies(),
      },
    }));

    ctx.routes.get('/credits/balances', async (req) => {
      if (req.auth.userId === null) {
        return {
          status: 401,
          body: { error: 'UNAUTHORIZED', message: 'Authentication is required.' },
        };
      }
      return {
        status: 200,
        body: {
          enabled: service.isEnabled(),
          balances: await service.getUserBalances(req.auth.userId),
        },
      };
    });

    ctx.routes.get('/credits/ledger', async (req) => {
      if (req.auth.userId === null) {
        return {
          status: 401,
          body: { error: 'UNAUTHORIZED', message: 'Authentication is required.' },
        };
      }
      const parsed = paginationQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsed.error.issues.map((i) => i.message).join('; '),
          },
        };
      }
      const body = await service.listLedger({
        userId: req.auth.userId,
        ...(parsed.data.page !== undefined ? { page: parsed.data.page } : {}),
        ...(parsed.data.pageSize !== undefined ? { pageSize: parsed.data.pageSize } : {}),
      });
      return { status: 200, body };
    });

    ctx.routes.post('/credits/transfer', async (req) => {
      if (req.auth.userId === null) {
        return {
          status: 401,
          body: { error: 'UNAUTHORIZED', message: 'Authentication is required.' },
        };
      }
      const parsed = transferBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsed.error.issues.map((i) => i.message).join('; '),
          },
        };
      }
      try {
        const body = await service.transfer({
          fromUserId: req.auth.userId,
          toUserId: parsed.data.toUserId,
          currencyCode: parsed.data.currencyCode,
          amount: parsed.data.amount,
          ...(parsed.data.reason !== undefined ? { reason: parsed.data.reason } : {}),
        });
        return { status: 200, body };
      } catch (err) {
        if (err instanceof CreditError || err instanceof CreditStoreError) {
          const status =
            err.code === 'CURRENCY_NOT_FOUND' ? 404 : err.code === 'CREDITS_DISABLED' ? 403 : 400;
          return { status, body: { error: err.code, message: err.message } };
        }
        throw err;
      }
    });

    // Evaluate credit-gated [hide=50] or [hide=gold:50] blocks via kernel hook
    // without importing @moiradi/plugin-forum directly.
    ctx.hooks.register<HideCanViewState, HideCanViewContext>(
      'forum.hide.canView',
      async (state, hookCtx) => {
        if (state.handled) {
          return state;
        }
        const match = CREDIT_HIDE_RE.exec(hookCtx.requirement.trim());
        if (!match) {
          return state;
        }
        const requestedCode = match[1] ?? settings.defaultHideCurrencyCode;
        const requiredAmount = Number.parseInt(match[2] ?? '0', 10);

        if (!settings.enabled) {
          return {
            allowed: settings.disabledHidePolicy === 'unlock',
            handled: true,
          };
        }

        if (hookCtx.viewer.userId === null) {
          return { allowed: false, handled: true };
        }

        const balances = await service.getUserBalances(hookCtx.viewer.userId);
        let targetBalance = 0;
        if (requestedCode) {
          targetBalance = balances.find((b) => b.currencyCode === requestedCode)?.balance ?? 0;
        } else {
          const currencies = await service.listCurrencies();
          const defaultCode = currencies[0]?.code;
          targetBalance = defaultCode
            ? (balances.find((b) => b.currencyCode === defaultCode)?.balance ?? 0)
            : 0;
        }

        return {
          allowed: targetBalance >= requiredAmount,
          handled: true,
        };
      },
    );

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
