import { type ScopedLocaleCatalogs, definePlugin, z } from '@moiradi/plugin-sdk';
import { MoiradiError, type SlotNode } from '@moiradi/shared';
import { type CreditRewardPort, type MedalRewardPort, TasksService } from './service.js';
import { PluginStorageTasksStore, type TasksStore } from './store.js';

export const TASKS_PLUGIN_ID = '@moiradi/plugin-tasks';
export const TASKS_SERVICE_TOKEN = 'plugin.tasks.service';
export const TASKS_STORE_TOKEN = 'plugin.tasks.store';
const CREDIT_SERVICE_TOKEN = 'credit.service';
const MEDALS_SERVICE_TOKEN = 'plugin.medals.service';

export const TASKS_CATALOGS: ScopedLocaleCatalogs = {
  'en-US': {
    navLabel: 'Tasks',
    pageTitle: 'Community Tasks & Quests',
    pageDesc: 'Complete one-time, daily, or weekly quests to earn points and medals.',
    progressTitle: 'Your Quest Progress',
    acceptBtn: 'Accept Quest',
    claimBtn: 'Claim Reward',
    claimedBadge: 'Claimed',
    completedBadge: 'Ready to Claim',
    inProgressBadge: 'In Progress ({{progress}}/{{target}})',
    periodOnce: 'One-time',
    periodDaily: 'Daily',
    periodWeekly: 'Weekly',
    acceptedMsg: 'Accepted quest "{{title}}".',
    claimedMsg: 'Claimed reward for "{{title}}"!',
    adminCreateToggle: '+ Create Task',
    adminCreateTitle: 'Create Community Task',
    adminCreateDesc: 'Configure a one-time, daily, or weekly quest with credit or medal rewards.',
    adminCreateSubmit: 'Create Task',
    adminCreatedMsg: 'Task "{{title}}" created.',
  },
  'zh-CN': {
    navLabel: '社区任务',
    pageTitle: '社区任务中心',
    pageDesc: '完成新手任务、每日任务或每周挑战，赢取社区积分与荣誉勋章。',
    progressTitle: '我的任务进度',
    acceptBtn: '领取任务',
    claimBtn: '领取奖励',
    claimedBadge: '已领取',
    completedBadge: '待领奖',
    inProgressBadge: '进行中（{{progress}}/{{target}}）',
    periodOnce: '一次性',
    periodDaily: '每日',
    periodWeekly: '每周',
    acceptedMsg: '已领取任务「{{title}}」。',
    claimedMsg: '已领取「{{title}}」任务奖励！',
    adminCreateToggle: '+ 新建任务',
    adminCreateTitle: '新建社区任务',
    adminCreateDesc: '配置一次性、每日或每周任务及其事件触发条件与奖励。',
    adminCreateSubmit: '创建任务',
    adminCreatedMsg: '已创建任务「{{title}}」。',
  },
};

export const tasksSettingsSchema = z.object({
  seedDefaultTasks: z.boolean().default(true),
});

export type TasksPluginSettings = z.infer<typeof tasksSettingsSchema>;

const TaskTriggerSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('event_count'),
    event: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-z0-9._-]+$/i, 'Invalid event name'),
    targetCount: z.number().int().positive().max(1_000_000),
  }),
  z.object({
    kind: z.literal('manual'),
  }),
]);

const TaskRewardSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('credits'),
    currencyCode: z.string().min(1).max(32),
    amount: z.number().int().positive().max(1_000_000),
  }),
  z.object({
    kind: z.literal('medal'),
    medalId: z.string().min(1).max(64),
  }),
  z.object({
    kind: z.literal('none'),
  }),
]);

const CreateTaskBodySchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, 'Task ID must be lowercase alphanumeric/hyphen/underscore'),
  title: z.string().min(1).max(100),
  description: z.string().min(1).max(500),
  period: z.enum(['once', 'daily', 'weekly']).optional(),
  autoAccept: z.boolean().optional(),
  trigger: TaskTriggerSchema.optional(),
  reward: TaskRewardSchema.optional(),
  // Optional flat fields submitted by declarative SlotFormWidget
  triggerKind: z.enum(['event_count', 'manual']).optional(),
  triggerEvent: z.string().max(64).optional(),
  triggerTargetCount: z.number().int().min(1).max(1_000_000).optional(),
  rewardKind: z.enum(['none', 'credits', 'medal']).optional(),
  rewardTarget: z.string().max(64).optional(),
  rewardAmount: z.number().int().min(0).max(1_000_000).optional(),
  isActive: z.boolean().optional(),
});

const UpdateTaskBodySchema = z.object({
  title: z.string().min(1).max(100).optional(),
  description: z.string().min(1).max(500).optional(),
  period: z.enum(['once', 'daily', 'weekly']).optional(),
  autoAccept: z.boolean().optional(),
  trigger: TaskTriggerSchema.optional(),
  reward: TaskRewardSchema.optional(),
  isActive: z.boolean().optional(),
});

const TaskIdBodySchema = z.object({
  taskId: z.string().min(1).max(64),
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

export const tasksPlugin = definePlugin({
  manifest: {
    id: TASKS_PLUGIN_ID,
    name: 'Community Tasks & Quests',
    version: '0.1.0',
  },
  settingsSchema: tasksSettingsSchema,

  async register(ctx) {
    const store = ctx.services.has(TASKS_STORE_TOKEN)
      ? ctx.services.get<TasksStore>(TASKS_STORE_TOKEN)
      : new PluginStorageTasksStore(ctx.storage);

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

    const service = new TasksService({
      store,
      events: ctx.events,
      logger: ctx.logger,
      getCreditService: () =>
        ctx.services.has(CREDIT_SERVICE_TOKEN)
          ? ctx.services.get<CreditRewardPort>(CREDIT_SERVICE_TOKEN)
          : null,
      getMedalsService: () =>
        ctx.services.has(MEDALS_SERVICE_TOKEN)
          ? ctx.services.get<MedalRewardPort>(MEDALS_SERVICE_TOKEN)
          : null,
      onEnsureEventSubscribed: ensureEventSubscribed,
    });

    ctx.services.provide(TASKS_SERVICE_TOKEN, service);

    // Public catalog (annotated with viewer progress when signed in)
    ctx.routes.get('/catalog', async (req) => {
      const items = await service.listCatalogForUser(req.auth.userId);
      return { body: { items } };
    });

    // Viewer's task list for current period
    ctx.routes.get('/me', { auth: 'authenticated' }, async (req) => {
      const items = await service.listCatalogForUser(req.auth.userId);
      return { body: { items } };
    });

    // Accept a task
    ctx.routes.post('/accept', { auth: 'authenticated' }, async (req) => {
      const parsed = TaskIdBodySchema.safeParse(req.body);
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
        const res = await service.acceptTask({
          userId: req.auth.userId,
          taskId: parsed.data.taskId,
        });
        const t = ctx.i18n.createTranslator(req.locale, TASKS_CATALOGS);
        return {
          status: 201,
          body: {
            ok: true,
            message: t('acceptedMsg', { title: res.task.title }),
            ...res,
          },
        };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    // Claim a completed task's reward
    ctx.routes.post('/claim', { auth: 'authenticated' }, async (req) => {
      const parsed = TaskIdBodySchema.safeParse(req.body);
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
        const res = await service.claimReward({
          userId: req.auth.userId,
          taskId: parsed.data.taskId,
        });
        const t = ctx.i18n.createTranslator(req.locale, TASKS_CATALOGS);
        return {
          status: 200,
          body: {
            ok: true,
            message: t('claimedMsg', { title: res.task.title }),
            ...res,
          },
        };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    // Admin CRUD
    ctx.routes.post('/admin/tasks', { auth: 'admin' }, async (req) => {
      const parsed = CreateTaskBodySchema.safeParse(req.body);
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
        let resolvedTrigger = data.trigger;
        if (resolvedTrigger === undefined && data.triggerKind) {
          if (data.triggerKind === 'manual') {
            resolvedTrigger = { kind: 'manual' };
          } else {
            const ev = data.triggerEvent?.trim() ?? '';
            const count = data.triggerTargetCount ?? 1;
            if (!ev || !/^[a-z0-9._-]+$/i.test(ev)) {
              return {
                status: 400,
                body: { error: 'VALIDATION_ERROR', message: 'Valid trigger event name required.' },
              };
            }
            resolvedTrigger = { kind: 'event_count', event: ev, targetCount: count };
          }
        }

        let resolvedReward = data.reward;
        if (resolvedReward === undefined && data.rewardKind) {
          if (data.rewardKind === 'none') {
            resolvedReward = { kind: 'none' };
          } else if (data.rewardKind === 'credits') {
            const currencyCode = data.rewardTarget?.trim() || 'points';
            const amount = data.rewardAmount ?? 0;
            if (amount <= 0) {
              return {
                status: 400,
                body: { error: 'VALIDATION_ERROR', message: 'Positive credit amount required.' },
              };
            }
            resolvedReward = { kind: 'credits', currencyCode, amount };
          } else {
            const medalId = data.rewardTarget?.trim() ?? '';
            if (!medalId) {
              return {
                status: 400,
                body: { error: 'VALIDATION_ERROR', message: 'Medal ID required for medal reward.' },
              };
            }
            resolvedReward = { kind: 'medal', medalId };
          }
        }

        const task = await service.createTask({
          id: data.id,
          title: data.title,
          description: data.description,
          ...(data.period !== undefined ? { period: data.period } : {}),
          ...(data.autoAccept !== undefined ? { autoAccept: data.autoAccept } : {}),
          ...(resolvedTrigger !== undefined ? { trigger: resolvedTrigger } : {}),
          ...(resolvedReward !== undefined ? { reward: resolvedReward } : {}),
          ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        });
        const t = ctx.i18n.createTranslator(req.locale, TASKS_CATALOGS);
        return {
          status: 201,
          body: { ok: true, message: t('adminCreatedMsg', { title: task.title }), task },
        };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    ctx.routes.patch('/admin/tasks/:id', { auth: 'admin' }, async (req) => {
      const { id: taskId = '' } = req.params;
      const parsed = UpdateTaskBodySchema.safeParse(req.body);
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
        const task = await service.updateTask(taskId, {
          ...(data.title !== undefined ? { title: data.title } : {}),
          ...(data.description !== undefined ? { description: data.description } : {}),
          ...(data.period !== undefined ? { period: data.period } : {}),
          ...(data.autoAccept !== undefined ? { autoAccept: data.autoAccept } : {}),
          ...(data.trigger !== undefined ? { trigger: data.trigger } : {}),
          ...(data.reward !== undefined ? { reward: data.reward } : {}),
          ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        });
        return { body: { task } };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    ctx.routes.delete('/admin/tasks/:id', { auth: 'admin' }, async (req) => {
      const { id: taskId = '' } = req.params;
      const deleted = await service.deleteTask(taskId);
      if (!deleted) {
        return { status: 404, body: { error: 'TASK_NOT_FOUND', message: 'Task not found.' } };
      }
      return { body: { ok: true } };
    });

    // Navigation & Tasks Center page
    ctx.nav.register({
      id: 'tasks',
      href: '/p/tasks',
      priority: 60,
      resolveLabel: (viewer) =>
        ctx.i18n.createTranslator(viewer.locale, TASKS_CATALOGS)('navLabel'),
    });

    ctx.pages.register({
      slug: 'tasks',
      resolve: async (viewer) => {
        const t = ctx.i18n.createTranslator(viewer.locale, TASKS_CATALOGS);
        const catalog = await service.listCatalogForUser(viewer.userId);
        const nodes: SlotNode[] = [];
        const isAdmin = viewer.roleSlugs.includes('admin');

        if (isAdmin) {
          nodes.push({
            kind: 'form',
            id: 'tasks-admin-create',
            title: t('adminCreateTitle'),
            description: t('adminCreateDesc'),
            collapsible: true,
            toggleLabel: t('adminCreateToggle'),
            submitLabel: t('adminCreateSubmit'),
            actionEndpoint: '/api/v1/plugins/tasks/admin/tasks',
            method: 'POST',
            tone: 'primary',
            fields: [
              {
                name: 'id',
                kind: 'text',
                label: 'Slug ID',
                placeholder: 'e.g. weekly-helper',
                required: true,
                maxLength: 64,
              },
              { name: 'title', kind: 'text', label: 'Title', required: true, maxLength: 100 },
              {
                name: 'description',
                kind: 'textarea',
                label: 'Description',
                required: true,
                rows: 2,
                maxLength: 500,
              },
              {
                name: 'period',
                kind: 'select',
                label: 'Reset Period',
                defaultValue: 'once',
                options: [
                  { value: 'once', label: 'One-time' },
                  { value: 'daily', label: 'Daily' },
                  { value: 'weekly', label: 'Weekly' },
                ],
              },
              {
                name: 'triggerKind',
                kind: 'select',
                label: 'Completion Trigger',
                defaultValue: 'event_count',
                options: [
                  { value: 'event_count', label: 'Event Count (e.g. forum.post.created)' },
                  { value: 'manual', label: 'Manual One-Click Completion' },
                ],
              },
              {
                name: 'triggerEvent',
                kind: 'text',
                label: 'Event Name',
                placeholder: 'forum.post.created',
                maxLength: 64,
              },
              {
                name: 'triggerTargetCount',
                kind: 'number',
                label: 'Target Count',
                defaultValue: 1,
                min: 1,
              },
              {
                name: 'rewardKind',
                kind: 'select',
                label: 'Reward Type',
                defaultValue: 'credits',
                options: [
                  { value: 'credits', label: 'Virtual Credits' },
                  { value: 'medal', label: 'Medal Award' },
                  { value: 'none', label: 'No Reward' },
                ],
              },
              {
                name: 'rewardTarget',
                kind: 'text',
                label: 'Currency Code or Medal ID',
                placeholder: 'points or medal-slug',
                defaultValue: 'points',
                maxLength: 64,
              },
              {
                name: 'rewardAmount',
                kind: 'number',
                label: 'Credit Amount (for credit rewards)',
                defaultValue: 10,
                min: 0,
              },
              {
                name: 'autoAccept',
                kind: 'checkbox',
                label: 'Auto-track progress without manual Accept',
                defaultValue: true,
              },
            ],
          });
        }

        if (viewer.userId !== null && catalog.length > 0) {
          nodes.push({
            kind: 'progress',
            id: 'tasks-progress-summary',
            title: t('progressTitle'),
            tone: 'primary',
            items: catalog.map((item) => {
              const target =
                item.userProgress?.target ??
                (item.trigger.kind === 'event_count' ? item.trigger.targetCount : 1);
              const value = item.userProgress?.progress ?? 0;
              return {
                id: item.id,
                label: item.title,
                value,
                max: target,
                caption: `${value}/${target}`,
                highlight: item.userProgress?.status === 'completed',
              };
            }),
          });
        }

        for (const item of catalog) {
          const periodLabel =
            item.period === 'daily'
              ? t('periodDaily')
              : item.period === 'weekly'
                ? t('periodWeekly')
                : t('periodOnce');
          const status = item.userProgress?.status;
          const badge =
            status === 'claimed'
              ? t('claimedBadge')
              : status === 'completed'
                ? t('completedBadge')
                : status === 'in_progress'
                  ? t('inProgressBadge', {
                      progress: item.userProgress?.progress ?? 0,
                      target: item.userProgress?.target ?? 1,
                    })
                  : periodLabel;

          nodes.push({
            kind: 'card',
            id: `task-card-${item.id}`,
            title: item.title,
            body: item.description,
            badge,
            tone: status === 'claimed' ? 'success' : status === 'completed' ? 'primary' : 'neutral',
          });

          if (viewer.userId !== null) {
            if (!status) {
              nodes.push({
                kind: 'action',
                id: `task-accept-${item.id}`,
                label: t('acceptBtn'),
                actionEndpoint: '/api/v1/plugins/tasks/accept',
                method: 'POST',
                payload: { taskId: item.id },
                tone: 'info',
              });
            } else if (status === 'completed') {
              nodes.push({
                kind: 'action',
                id: `task-claim-${item.id}`,
                label: t('claimBtn'),
                actionEndpoint: '/api/v1/plugins/tasks/claim',
                method: 'POST',
                payload: { taskId: item.id },
                tone: 'primary',
              });
            }
          }
        }

        return {
          title: t('pageTitle'),
          description: t('pageDesc'),
          nodes,
        };
      },
    });
  },

  async boot(ctx) {
    const service = ctx.services.get<TasksService>(TASKS_SERVICE_TOKEN);
    if ((await ctx.getSettings()).seedDefaultTasks) {
      await service.seedDefaultsIfEmpty();
    }
    await service.syncEventSubscriptions();
    ctx.logger.info('Community Tasks & Quests Ring-2 plugin booted');
  },
});

export * from './service.js';
export * from './store.js';
export default tasksPlugin;
