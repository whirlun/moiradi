import { type ScopedLocaleCatalogs, definePlugin, z } from '@moiradi/plugin-sdk';
import { MoiradiError, type SlotNode } from '@moiradi/shared';
import { type CreditBalancePort, MedalsService } from './service.js';
import { type MedalsStore, PluginStorageMedalsStore } from './store.js';

export const MEDALS_PLUGIN_ID = '@moiradi/plugin-medals';
export const MEDALS_SERVICE_TOKEN = 'plugin.medals.service';
export const MEDALS_STORE_TOKEN = 'plugin.medals.store';
const CREDIT_SERVICE_TOKEN = 'credit.service';

export const MEDALS_CATALOGS: ScopedLocaleCatalogs = {
  'en-US': {
    navLabel: 'Medals',
    pageTitle: 'Medal Center',
    pageDesc: 'Earn badges through community participation or apply for recognition medals.',
    myMedalsTitle: 'Your Medals',
    myMedalsEmpty: 'You have not earned any medals yet.',
    catalogTitle: 'Available Medals',
    catalogEmpty: 'No medals are currently configured.',
    applyBtn: 'Apply for {{name}}',
    ownedBadge: 'Earned',
    pendingBadge: 'Pending Review',
    autoBadge: 'Automatic',
    adminOnlyBadge: 'Admin Granted',
    appliedMsg: 'Application submitted for {{name}}.',
    grantedMsg: 'Medal "{{name}}" awarded!',
    adminCreateToggle: '+ Create Medal',
    adminCreateTitle: 'Create Medal',
    adminCreateDesc: 'Define a new manual, applicable, or auto-awarded medal.',
    adminCreateSubmit: 'Create Medal',
    adminGrantToggle: 'Grant Medal',
    adminGrantTitle: 'Grant Medal to Member',
    adminGrantSubmit: 'Grant Medal',
    adminPendingBadge: 'Pending Application',
    adminPendingTitle: 'Member #{{userId}} → {{name}}',
    adminApproveBtn: 'Approve',
    adminRejectBtn: 'Reject',
    adminCreatedMsg: 'Medal "{{name}}" created.',
    adminGrantedMsg: 'Medal "{{name}}" granted to member #{{userId}}.',
    adminReviewedMsg: 'Application {{decision}}.',
  },
  'zh-CN': {
    navLabel: '勋章中心',
    pageTitle: '勋章中心',
    pageDesc: '通过社区活跃度自动解锁勋章，或申请专属荣誉勋章。',
    myMedalsTitle: '我的勋章',
    myMedalsEmpty: '暂未获得任何勋章。',
    catalogTitle: '全部勋章',
    catalogEmpty: '当前暂无可用勋章。',
    applyBtn: '申请「{{name}}」',
    ownedBadge: '已获得',
    pendingBadge: '审核中',
    autoBadge: '自动发放',
    adminOnlyBadge: '管理员授予',
    appliedMsg: '已提交「{{name}}」勋章申请。',
    grantedMsg: '已获得「{{name}}」勋章！',
    adminCreateToggle: '+ 新建勋章',
    adminCreateTitle: '新建勋章',
    adminCreateDesc: '配置手动授予、用户申请或按事件/积分阈值自动发放的勋章。',
    adminCreateSubmit: '创建勋章',
    adminGrantToggle: '授予勋章',
    adminGrantTitle: '向成员授予勋章',
    adminGrantSubmit: '确认授予',
    adminPendingBadge: '待审核申请',
    adminPendingTitle: '成员 #{{userId}} 申请「{{name}}」',
    adminApproveBtn: '通过',
    adminRejectBtn: '拒绝',
    adminCreatedMsg: '已创建勋章「{{name}}」。',
    adminGrantedMsg: '已向成员 #{{userId}} 授予「{{name}}」。',
    adminReviewedMsg: '申请已处理（{{decision}}）。',
  },
};

export const medalsSettingsSchema = z.object({
  seedDefaultMedals: z.boolean().default(true),
  maxDisplayedBadges: z.number().int().min(1).max(20).default(6),
});

export type MedalsPluginSettings = z.infer<typeof medalsSettingsSchema>;

const AutoRuleSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('event_count'),
    event: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-z0-9._-]+$/i, 'Invalid event name'),
    minCount: z.number().int().positive().max(1_000_000),
  }),
  z.object({
    kind: z.literal('credit_balance'),
    currencyCode: z.string().min(1).max(32),
    minBalance: z.number().int().positive().max(1_000_000_000),
  }),
]);

const CreditRequirementSchema = z.object({
  currencyCode: z.string().min(1).max(32),
  minBalance: z.number().int().positive().max(1_000_000_000),
});

const CreateMedalBodySchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, 'Medal ID must be lowercase alphanumeric/hyphen/underscore'),
  name: z.string().min(1).max(80),
  description: z.string().min(1).max(500),
  icon: z.string().min(1).max(16).optional(),
  tone: z.enum(['neutral', 'primary', 'success', 'warning', 'info', 'error']).optional(),
  acquisitionType: z.enum(['auto', 'apply', 'admin_only']).optional(),
  autoRule: AutoRuleSchema.nullable().optional(),
  creditRequirement: CreditRequirementSchema.nullable().optional(),
  // Optional flat form fields submitted by declarative SlotFormWidget
  ruleKind: z.enum(['none', 'event_count', 'credit_balance']).optional(),
  ruleTarget: z.string().max(64).optional(),
  ruleThreshold: z.number().int().min(0).max(1_000_000_000).optional(),
  autoApprove: z.boolean().optional(),
  expirationDays: z.number().int().min(0).max(3650).nullable().optional(),
  isActive: z.boolean().optional(),
});

const UpdateMedalBodySchema = z.object({
  name: z.string().min(1).max(80).optional(),
  description: z.string().min(1).max(500).optional(),
  icon: z.string().min(1).max(16).optional(),
  tone: z.enum(['neutral', 'primary', 'success', 'warning', 'info', 'error']).optional(),
  acquisitionType: z.enum(['auto', 'apply', 'admin_only']).optional(),
  autoRule: AutoRuleSchema.nullable().optional(),
  creditRequirement: CreditRequirementSchema.nullable().optional(),
  // Optional flat form fields submitted by declarative SlotFormWidget
  ruleKind: z.enum(['none', 'event_count', 'credit_balance']).optional(),
  ruleTarget: z.string().max(64).optional(),
  ruleThreshold: z.number().int().min(0).max(1_000_000_000).optional(),
  autoApprove: z.boolean().optional(),
  expirationDays: z.number().int().min(0).max(3650).nullable().optional(),
  isActive: z.boolean().optional(),
});

const ApplyMedalBodySchema = z.object({
  medalId: z.string().min(1).max(64),
  note: z.string().max(500).optional(),
});

const GrantMedalBodySchema = z.object({
  userId: z.number().int().positive(),
  medalId: z.string().min(1).max(64),
  reason: z.string().max(255).optional(),
});

const RevokeMedalBodySchema = z.object({
  userId: z.number().int().positive(),
  medalId: z.string().min(1).max(64),
});

const ReviewApplicationBodySchema = z.object({
  decision: z.enum(['approved', 'rejected']),
});

function extractActorUserId(payload: unknown): number | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const p = payload as Record<string, unknown>;
  for (const key of ['actorUserId', 'authorId', 'userId']) {
    const val = p[key];
    if (typeof val === 'number' && Number.isSafeInteger(val) && val > 0) {
      return val;
    }
  }
  for (const nestedKey of ['thread', 'post']) {
    const nested = p[nestedKey];
    if (nested && typeof nested === 'object') {
      const { authorId } = nested as { readonly authorId?: unknown };
      if (typeof authorId === 'number' && Number.isSafeInteger(authorId) && authorId > 0) {
        return authorId;
      }
    }
  }
  return null;
}

function toErrorResponse(err: unknown) {
  if (err instanceof MoiradiError) {
    return { status: err.statusCode, body: { error: err.code, message: err.message } };
  }
  throw err;
}

export const medalsPlugin = definePlugin({
  manifest: {
    id: MEDALS_PLUGIN_ID,
    name: 'Medals & Badges',
    version: '0.1.0',
  },
  settingsSchema: medalsSettingsSchema,

  async register(ctx) {
    const store = ctx.services.has(MEDALS_STORE_TOKEN)
      ? ctx.services.get<MedalsStore>(MEDALS_STORE_TOKEN)
      : new PluginStorageMedalsStore(ctx.storage);

    const subscribedEvents = new Set<string>();
    const ensureEventSubscribed = (eventName: string): void => {
      if (subscribedEvents.has(eventName)) {
        return;
      }
      subscribedEvents.add(eventName);
      ctx.events.on(eventName, async (payload) => {
        const userId = extractActorUserId(payload);
        if (userId !== null) {
          await service.handleEvent(eventName, userId);
        }
      });
    };

    const service = new MedalsService({
      store,
      events: ctx.events,
      logger: ctx.logger,
      getCreditService: () =>
        ctx.services.has(CREDIT_SERVICE_TOKEN)
          ? ctx.services.get<CreditBalancePort>(CREDIT_SERVICE_TOKEN)
          : null,
      onEnsureEventSubscribed: ensureEventSubscribed,
    });

    ctx.services.provide(MEDALS_SERVICE_TOKEN, service);

    // Subscribe to credit ledger updates for configurable `credit_balance` auto-award rules
    ctx.events.on('credits.ledger.recorded', async (payload) => {
      if (!payload || typeof payload !== 'object') {
        return;
      }
      const p = payload as {
        readonly currencyCode?: unknown;
        readonly entry?: { readonly userId?: unknown; readonly balanceAfter?: unknown };
      };
      if (
        typeof p.currencyCode === 'string' &&
        typeof p.entry?.userId === 'number' &&
        p.entry.userId > 0 &&
        typeof p.entry?.balanceAfter === 'number'
      ) {
        await service.handleCreditBalanceChange(
          p.entry.userId,
          p.currencyCode,
          p.entry.balanceAfter,
        );
      }
    });

    // Public catalog (annotated with viewer ownership/pending status when signed in)
    ctx.routes.get('/catalog', async (req) => {
      const medals = await service.listMedals({ includeInactive: false });
      const userId = req.auth.userId;
      if (userId === null) {
        return {
          body: {
            items: medals.map((m) => ({ ...m, owned: false, pendingApplication: false })),
          },
        };
      }
      const [owned, apps] = await Promise.all([
        service.getUserMedals(userId),
        service.listApplications({ userId, status: 'pending' }),
      ]);
      const ownedIds = new Set(owned.map((o) => o.medalId));
      const pendingIds = new Set(apps.map((a) => a.medalId));
      return {
        body: {
          items: medals.map((m) => ({
            ...m,
            owned: ownedIds.has(m.id),
            pendingApplication: pendingIds.has(m.id),
          })),
        },
      };
    });

    // Public user medals lookup
    ctx.routes.get('/users/:userId', async (req) => {
      const { userId: rawUserId } = req.params;
      const uid = Number.parseInt(rawUserId ?? '', 10);
      if (!Number.isSafeInteger(uid) || uid <= 0) {
        return { status: 400, body: { error: 'INVALID_USER_ID', message: 'Invalid user ID.' } };
      }
      const items = await service.getUserMedals(uid);
      return { body: { userId: uid, items } };
    });

    // Authenticated viewer medals & applications
    ctx.routes.get('/me', { auth: 'authenticated' }, async (req) => {
      const [medals, applications] = await Promise.all([
        service.getUserMedals(req.auth.userId),
        service.listApplications({ userId: req.auth.userId }),
      ]);
      return { body: { medals, applications } };
    });

    // Apply for an applicable medal
    ctx.routes.post('/apply', { auth: 'authenticated' }, async (req) => {
      const parsed = ApplyMedalBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid body',
          },
        };
      }
      try {
        const result = await service.applyForMedal({
          userId: req.auth.userId,
          medalId: parsed.data.medalId,
          ...(parsed.data.note !== undefined ? { note: parsed.data.note } : {}),
        });
        const t = ctx.i18n.createTranslator(req.locale, MEDALS_CATALOGS);
        const message =
          result.status === 'granted'
            ? t('grantedMsg', { name: result.medal.name })
            : t('appliedMsg', { name: result.medal.name });
        return {
          status: result.status === 'granted' ? 200 : 201,
          body: { ok: true, message, ...result },
        };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    // Admin CRUD & grant/revoke/review routes
    ctx.routes.post('/admin/medals', { auth: 'admin' }, async (req) => {
      const parsed = CreateMedalBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid body',
          },
        };
      }
      try {
        const data = parsed.data;
        let resolvedAutoRule = data.autoRule;
        let resolvedCreditReq = data.creditRequirement;
        const target = data.ruleTarget?.trim() ?? '';
        const threshold = data.ruleThreshold ?? 0;

        if (resolvedAutoRule === undefined && data.ruleKind && data.ruleKind !== 'none') {
          if (!target || threshold <= 0) {
            return {
              status: 400,
              body: {
                error: 'VALIDATION_ERROR',
                message: 'Rule target and a positive threshold are required for automatic rules.',
              },
            };
          }
          if (data.ruleKind === 'event_count') {
            if (!/^[a-z0-9._-]+$/i.test(target)) {
              return {
                status: 400,
                body: { error: 'VALIDATION_ERROR', message: 'Invalid event name.' },
              };
            }
            resolvedAutoRule = { kind: 'event_count', event: target, minCount: threshold };
          } else if (data.acquisitionType === 'apply') {
            resolvedCreditReq = { currencyCode: target, minBalance: threshold };
          } else {
            resolvedAutoRule = {
              kind: 'credit_balance',
              currencyCode: target,
              minBalance: threshold,
            };
          }
        }

        const resolvedExpiration =
          data.expirationDays === 0 ? null : (data.expirationDays ?? undefined);

        const medal = await service.createMedal({
          id: data.id,
          name: data.name,
          description: data.description,
          ...(data.icon !== undefined ? { icon: data.icon } : {}),
          ...(data.tone !== undefined ? { tone: data.tone } : {}),
          ...(data.acquisitionType !== undefined ? { acquisitionType: data.acquisitionType } : {}),
          ...(resolvedAutoRule !== undefined ? { autoRule: resolvedAutoRule } : {}),
          ...(resolvedCreditReq !== undefined ? { creditRequirement: resolvedCreditReq } : {}),
          ...(data.autoApprove !== undefined ? { autoApprove: data.autoApprove } : {}),
          ...(resolvedExpiration !== undefined ? { expirationDays: resolvedExpiration } : {}),
          ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        });
        const t = ctx.i18n.createTranslator(req.locale, MEDALS_CATALOGS);
        return {
          status: 201,
          body: { ok: true, message: t('adminCreatedMsg', { name: medal.name }), medal },
        };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    ctx.routes.patch('/admin/medals/:id', { auth: 'admin' }, async (req) => {
      const { id: medalId = '' } = req.params;
      const parsed = UpdateMedalBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid body',
          },
        };
      }
      try {
        const data = parsed.data;
        const medal = await service.updateMedal(medalId, {
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.description !== undefined ? { description: data.description } : {}),
          ...(data.icon !== undefined ? { icon: data.icon } : {}),
          ...(data.tone !== undefined ? { tone: data.tone } : {}),
          ...(data.acquisitionType !== undefined ? { acquisitionType: data.acquisitionType } : {}),
          ...(data.autoRule !== undefined ? { autoRule: data.autoRule } : {}),
          ...(data.creditRequirement !== undefined
            ? { creditRequirement: data.creditRequirement }
            : {}),
          ...(data.autoApprove !== undefined ? { autoApprove: data.autoApprove } : {}),
          ...(data.expirationDays !== undefined ? { expirationDays: data.expirationDays } : {}),
          ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        });
        return { body: { medal } };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    ctx.routes.delete('/admin/medals/:id', { auth: 'admin' }, async (req) => {
      const { id: medalId = '' } = req.params;
      const deleted = await service.deleteMedal(medalId);
      if (!deleted) {
        return { status: 404, body: { error: 'MEDAL_NOT_FOUND', message: 'Medal not found.' } };
      }
      return { body: { ok: true } };
    });

    ctx.routes.post('/admin/grant', { auth: 'admin' }, async (req) => {
      const parsed = GrantMedalBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid body',
          },
        };
      }
      try {
        const res = await service.grantMedal({
          userId: parsed.data.userId,
          medalId: parsed.data.medalId,
          grantedBy: req.auth.userId,
          ...(parsed.data.reason !== undefined ? { reason: parsed.data.reason } : {}),
        });
        const t = ctx.i18n.createTranslator(req.locale, MEDALS_CATALOGS);
        return {
          status: res.granted ? 201 : 200,
          body: {
            ok: true,
            message: t('adminGrantedMsg', {
              name: res.medal.name,
              userId: parsed.data.userId,
            }),
            ...res,
          },
        };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    ctx.routes.post('/admin/revoke', { auth: 'admin' }, async (req) => {
      const parsed = RevokeMedalBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid body',
          },
        };
      }
      const revoked = await service.revokeMedal(
        parsed.data.userId,
        parsed.data.medalId,
        req.auth.userId,
      );
      return { status: revoked ? 200 : 404, body: { ok: revoked } };
    });

    ctx.routes.get('/admin/applications', { auth: 'admin' }, async (req) => {
      const { status: statusParam } = req.query;
      const status =
        statusParam === 'pending' || statusParam === 'approved' || statusParam === 'rejected'
          ? statusParam
          : undefined;
      const items = await service.listApplications(status ? { status } : {});
      return { body: { items } };
    });

    ctx.routes.post('/admin/applications/:id/review', { auth: 'admin' }, async (req) => {
      const parsed = ReviewApplicationBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid body',
          },
        };
      }
      try {
        const { id: applicationId = '' } = req.params;
        const application = await service.reviewApplication({
          applicationId,
          decision: parsed.data.decision,
          reviewerId: req.auth.userId,
        });
        const t = ctx.i18n.createTranslator(req.locale, MEDALS_CATALOGS);
        return {
          body: {
            ok: true,
            message: t('adminReviewedMsg', { decision: parsed.data.decision }),
            application,
          },
        };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    // Navigation & Medal Center page
    ctx.nav.register({
      id: 'medals',
      href: '/p/medals',
      priority: 65,
      resolveLabel: (viewer) =>
        ctx.i18n.createTranslator(viewer.locale, MEDALS_CATALOGS)('navLabel'),
    });

    ctx.pages.register({
      slug: 'medals',
      resolve: async (viewer) => {
        const t = ctx.i18n.createTranslator(viewer.locale, MEDALS_CATALOGS);
        const catalog = await service.listMedals({ includeInactive: false });
        const owned = viewer.userId !== null ? await service.getUserMedals(viewer.userId) : [];
        const pendingApps =
          viewer.userId !== null
            ? await service.listApplications({ userId: viewer.userId, status: 'pending' })
            : [];
        const ownedIds = new Set(owned.map((o) => o.medalId));
        const pendingIds = new Set(pendingApps.map((a) => a.medalId));

        const nodes: SlotNode[] = [];
        const isAdmin = viewer.roleSlugs.includes('admin');

        if (isAdmin) {
          nodes.push({
            kind: 'form',
            id: 'medals-admin-create',
            title: t('adminCreateTitle'),
            description: t('adminCreateDesc'),
            collapsible: true,
            toggleLabel: t('adminCreateToggle'),
            submitLabel: t('adminCreateSubmit'),
            actionEndpoint: '/api/v1/plugins/medals/admin/medals',
            method: 'POST',
            tone: 'primary',
            fields: [
              {
                name: 'id',
                kind: 'text',
                label: 'Slug ID',
                placeholder: 'e.g. gold-contributor',
                required: true,
                maxLength: 64,
              },
              { name: 'name', kind: 'text', label: 'Name', required: true, maxLength: 80 },
              {
                name: 'description',
                kind: 'textarea',
                label: 'Description',
                required: true,
                rows: 2,
                maxLength: 500,
              },
              { name: 'icon', kind: 'text', label: 'Icon', defaultValue: '🏅', maxLength: 16 },
              {
                name: 'acquisitionType',
                kind: 'select',
                label: 'Acquisition Mode',
                defaultValue: 'auto',
                options: [
                  { value: 'auto', label: 'Automatic (Rule-based)' },
                  { value: 'apply', label: 'Member Application' },
                  { value: 'admin_only', label: 'Admin Granted Only' },
                ],
              },
              {
                name: 'ruleKind',
                kind: 'select',
                label: 'Threshold Rule',
                defaultValue: 'none',
                options: [
                  { value: 'none', label: 'None' },
                  { value: 'event_count', label: 'Event Count (e.g. forum.thread.created)' },
                  { value: 'credit_balance', label: 'Credit Balance (e.g. points)' },
                ],
              },
              {
                name: 'ruleTarget',
                kind: 'text',
                label: 'Event Name or Currency Code',
                placeholder: 'forum.thread.created or points',
                maxLength: 64,
              },
              {
                name: 'ruleThreshold',
                kind: 'number',
                label: 'Minimum Count / Balance',
                defaultValue: 1,
                min: 0,
              },
              {
                name: 'expirationDays',
                kind: 'number',
                label: 'Expiration Days (0 = permanent)',
                defaultValue: 0,
                min: 0,
                max: 3650,
              },
              {
                name: 'autoApprove',
                kind: 'checkbox',
                label: 'Auto-approve applications',
                defaultValue: false,
              },
            ],
          });

          if (catalog.length > 0) {
            nodes.push({
              kind: 'form',
              id: 'medals-admin-grant',
              title: t('adminGrantTitle'),
              collapsible: true,
              toggleLabel: t('adminGrantToggle'),
              submitLabel: t('adminGrantSubmit'),
              actionEndpoint: '/api/v1/plugins/medals/admin/grant',
              method: 'POST',
              tone: 'info',
              fields: [
                { name: 'userId', kind: 'number', label: 'Member User ID', required: true, min: 1 },
                {
                  name: 'medalId',
                  kind: 'select',
                  label: 'Medal',
                  defaultValue: catalog[0]?.id ?? '',
                  options: catalog.map((m) => ({ value: m.id, label: `${m.icon} ${m.name}` })),
                },
                { name: 'reason', kind: 'text', label: 'Reason', maxLength: 255 },
              ],
            });
          }

          const allPending = await service.listApplications({ status: 'pending' });
          const catalogById = new Map(catalog.map((m) => [m.id, m]));
          for (const app of allPending) {
            const medalName = catalogById.get(app.medalId)?.name ?? app.medalId;
            nodes.push(
              {
                kind: 'card',
                id: `medal-pending-${app.id}`,
                badge: t('adminPendingBadge'),
                title: t('adminPendingTitle', { userId: app.userId, name: medalName }),
                ...(app.note ? { body: app.note } : {}),
                tone: 'warning',
              },
              {
                kind: 'action',
                id: `medal-approve-${app.id}`,
                label: t('adminApproveBtn'),
                actionEndpoint: `/api/v1/plugins/medals/admin/applications/${app.id}/review`,
                method: 'POST',
                payload: { decision: 'approved' },
                tone: 'success',
              },
              {
                kind: 'action',
                id: `medal-reject-${app.id}`,
                label: t('adminRejectBtn'),
                actionEndpoint: `/api/v1/plugins/medals/admin/applications/${app.id}/review`,
                method: 'POST',
                payload: { decision: 'rejected' },
                tone: 'error',
              },
            );
          }
        }

        if (viewer.userId !== null) {
          nodes.push({
            kind: 'list',
            id: 'medals-owned',
            title: t('myMedalsTitle'),
            emptyLabel: t('myMedalsEmpty'),
            items: owned.map((entry) => ({
              id: entry.medalId,
              primary: `${entry.medal.icon} ${entry.medal.name}`,
              secondary: entry.medal.description,
              metric: t('ownedBadge'),
            })),
          });
        }

        for (const medal of catalog) {
          const isOwned = ownedIds.has(medal.id);
          const isPending = pendingIds.has(medal.id);
          const badge = isOwned
            ? t('ownedBadge')
            : isPending
              ? t('pendingBadge')
              : medal.acquisitionType === 'auto'
                ? t('autoBadge')
                : medal.acquisitionType === 'admin_only'
                  ? t('adminOnlyBadge')
                  : undefined;

          nodes.push({
            kind: 'card',
            id: `medal-card-${medal.id}`,
            title: `${medal.icon} ${medal.name}`,
            body: medal.description,
            ...(badge !== undefined ? { badge } : {}),
            tone: medal.tone,
          });

          if (
            viewer.userId !== null &&
            medal.acquisitionType === 'apply' &&
            !isOwned &&
            !isPending
          ) {
            nodes.push({
              kind: 'action',
              id: `medal-apply-${medal.id}`,
              label: t('applyBtn', { name: medal.name }),
              actionEndpoint: '/api/v1/plugins/medals/apply',
              method: 'POST',
              payload: { medalId: medal.id },
              tone: 'primary',
            });
          }
        }

        return {
          title: t('pageTitle'),
          description: t('pageDesc'),
          nodes,
        };
      },
    });

    // Profile badge slot
    ctx.slots.register('user.profile.badges', {
      priority: 50,
      resolveNative: async (viewer) => {
        if (viewer.userId === null) {
          return null;
        }
        const owned = await service.getUserMedals(viewer.userId);
        if (owned.length === 0) {
          return null;
        }
        const maxBadges = (await ctx.getSettings()).maxDisplayedBadges;
        return owned.slice(0, maxBadges).map((entry) => ({
          kind: 'badge' as const,
          id: `medal-${entry.medalId}`,
          label: `${entry.medal.icon} ${entry.medal.name}`,
          tone: entry.medal.tone,
          href: '/p/medals',
        }));
      },
    });
  },

  async boot(ctx) {
    const service = ctx.services.get<MedalsService>(MEDALS_SERVICE_TOKEN);
    if ((await ctx.getSettings()).seedDefaultMedals) {
      await service.seedDefaultsIfEmpty();
    }
    await service.syncEventSubscriptions();
    ctx.logger.info('Medals & Badges Ring-2 plugin booted');
  },
});

export * from './service.js';
export * from './store.js';
export default medalsPlugin;
