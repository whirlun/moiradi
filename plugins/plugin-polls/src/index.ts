import { type ScopedLocaleCatalogs, type SlotNode, definePlugin, z } from '@moiradi/plugin-sdk';
import { MoiradiError } from '@moiradi/shared';
import { type CreditRewardPort, PollService } from './service.js';
import { PluginStoragePollStore, type PollStore } from './store.js';

export const POLLS_PLUGIN_ID = '@moiradi/plugin-polls';
export const POLLS_SERVICE_TOKEN = 'plugin.polls.service';
export const POLLS_STORE_TOKEN = 'plugin.polls.store';
const CREDIT_SERVICE_TOKEN = 'credit.service';

export const POLLS_CATALOGS: ScopedLocaleCatalogs = {
  'en-US': {
    badgeOpen: 'Poll · {{voters}} voters',
    badgeClosed: 'Poll Closed · {{voters}} voters',
    votedSummary: 'You voted.',
    hiddenResultsHint: 'Vote to reveal poll results.',
    signInHint: 'Sign in to vote in this poll.',
    btnVote: 'Vote: {{label}}',
    btnSubmitVote: 'Submit Vote',
    btnClosePoll: 'Close Poll',
    addPollToggle: '+ Add Poll',
    addPollTitle: 'Create Thread Poll',
    addPollDesc: 'Attach a poll to this thread.',
    fieldQuestion: 'Poll Question',
    fieldQuestionPlaceholder: 'What would you like to ask?',
    fieldOptions: 'Options (one per line)',
    fieldOptionsPlaceholder: 'Option A\nOption B\nOption C',
    fieldMaxChoices: 'Max choices per voter',
    fieldShowBeforeVote: 'Show results before voting',
    btnCreatePoll: 'Create Poll',
    chooseUpTo: 'Select up to {{max}} options',
    toastCreated: 'Poll created!',
    toastVoted: 'Vote recorded!',
    toastVotedWithPoints: 'Vote recorded! (+{{pts}} pts)',
    toastClosed: 'Poll closed.',
  },
  'zh-CN': {
    badgeOpen: '投票 · {{voters}} 人参与',
    badgeClosed: '投票已结束 · {{voters}} 人参与',
    votedSummary: '你已完成投票。',
    hiddenResultsHint: '投票后即可查看结果。',
    signInHint: '登录后即可参与投票。',
    btnVote: '投给：{{label}}',
    btnSubmitVote: '提交投票',
    btnClosePoll: '关闭投票',
    addPollToggle: '+ 发起投票',
    addPollTitle: '为本帖创建投票',
    addPollDesc: '添加选项后即可在帖子顶部展示互动投票。',
    fieldQuestion: '投票问题',
    fieldQuestionPlaceholder: '输入你想发起的投票主题',
    fieldOptions: '投票选项（每行一个）',
    fieldOptionsPlaceholder: '选项一\n选项二\n选项三',
    fieldMaxChoices: '每人最多可选几项',
    fieldShowBeforeVote: '允许投票前查看当前结果',
    btnCreatePoll: '发布投票',
    chooseUpTo: '最多可选择 {{max}} 项',
    toastCreated: '投票已创建！',
    toastVoted: '投票成功！',
    toastVotedWithPoints: '投票成功！（+{{pts}} 积分）',
    toastClosed: '投票已关闭。',
  },
};

export const pollsSettingsSchema = z.object({
  maxOptions: z.number().int().min(2).max(50).default(20),
  allowMultipleChoice: z.boolean().default(true),
  voteRewardPoints: z.number().int().min(0).max(100).default(0),
  currencyCode: z.string().min(1).default('points'),
});

export type PollsPluginSettings = z.infer<typeof pollsSettingsSchema>;

const CreatePollBodySchema = z.object({
  question: z.string().min(1).max(200),
  options: z.array(z.string().min(1).max(120)).min(2).max(50),
  maxChoices: z.number().int().min(1).max(50).optional(),
  isPublicVotes: z.boolean().optional(),
  resultsVisibleBeforeVote: z.boolean().optional(),
  closesAt: z.string().nullable().optional(),
});

const VoteBodySchema = z.object({
  optionIds: z.array(z.string().min(1)).min(1).max(50),
});

function parseThreadIdParam(raw: string | undefined): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new MoiradiError('INVALID_THREAD_ID', 'Invalid threadId parameter.', 400);
  }
  return parsed;
}

export const pollsPlugin = definePlugin({
  manifest: {
    id: POLLS_PLUGIN_ID,
    name: 'Thread Polls',
    version: '0.1.0',
    ring: 2,
    routePrefix: 'polls',
  },
  settingsSchema: pollsSettingsSchema,

  async register(ctx) {
    const store = ctx.services.has(POLLS_STORE_TOKEN)
      ? ctx.services.get<PollStore>(POLLS_STORE_TOKEN)
      : new PluginStoragePollStore(ctx.storage);

    const service = new PollService({
      store,
      getSettings: () => ctx.getSettings(),
      getCreditService: () =>
        ctx.services.has(CREDIT_SERVICE_TOKEN)
          ? ctx.services.get<CreditRewardPort>(CREDIT_SERVICE_TOKEN)
          : null,
      events: ctx.events,
      logger: ctx.logger,
    });

    ctx.services.provide(POLLS_SERVICE_TOKEN, service);

    ctx.routes.get('/threads/:threadId', async (req) => {
      const { threadId: rawThreadId } = req.params;
      const threadId = parseThreadIdParam(rawThreadId);
      const poll = await service.getPollByThread(threadId, req.auth.userId);
      if (!poll) {
        return {
          status: 404,
          body: { error: 'POLL_NOT_FOUND', message: `No poll exists for thread #${threadId}.` },
        };
      }
      return { status: 200, body: { poll } };
    });

    ctx.routes.post('/threads/:threadId', async (req) => {
      if (req.auth.userId === null) {
        return {
          status: 401,
          body: { error: 'UNAUTHORIZED', message: 'Sign in to create a poll.' },
        };
      }
      const { threadId: rawThreadId } = req.params;
      const threadId = parseThreadIdParam(rawThreadId);
      const parsed = CreatePollBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsed.error.issues.map((i) => i.message).join('; '),
          },
        };
      }
      const d = parsed.data;
      const poll = await service.createPoll({
        threadId,
        creatorUserId: req.auth.userId,
        question: d.question,
        options: d.options,
        ...(d.maxChoices !== undefined ? { maxChoices: d.maxChoices } : {}),
        ...(d.isPublicVotes !== undefined ? { isPublicVotes: d.isPublicVotes } : {}),
        ...(d.resultsVisibleBeforeVote !== undefined
          ? { resultsVisibleBeforeVote: d.resultsVisibleBeforeVote }
          : {}),
        ...(d.closesAt !== undefined ? { closesAt: d.closesAt } : {}),
      });
      const t = ctx.i18n.createTranslator(req.locale, POLLS_CATALOGS);
      return { status: 201, body: { ok: true, message: t('toastCreated'), poll } };
    });

    ctx.routes.post('/threads/:threadId/vote', async (req) => {
      if (req.auth.userId === null) {
        return {
          status: 401,
          body: { error: 'UNAUTHORIZED', message: 'Sign in to vote in this poll.' },
        };
      }
      const { threadId: rawThreadId } = req.params;
      const threadId = parseThreadIdParam(rawThreadId);
      const parsed = VoteBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsed.error.issues.map((i) => i.message).join('; '),
          },
        };
      }

      const result = await service.vote({
        threadId,
        userId: req.auth.userId,
        optionIds: parsed.data.optionIds,
      });
      const t = ctx.i18n.createTranslator(req.locale, POLLS_CATALOGS);
      const message =
        result.pointsAwarded > 0
          ? t('toastVotedWithPoints', { pts: result.pointsAwarded })
          : t('toastVoted');
      return {
        status: 200,
        body: {
          ok: true,
          message,
          poll: result.poll,
          vote: result.vote,
          pointsAwarded: result.pointsAwarded,
        },
      };
    });

    ctx.routes.post('/threads/:threadId/close', async (req) => {
      if (req.auth.userId === null) {
        return {
          status: 401,
          body: { error: 'UNAUTHORIZED', message: 'Sign in to close this poll.' },
        };
      }
      const { threadId: rawThreadId } = req.params;
      const threadId = parseThreadIdParam(rawThreadId);
      const poll = await service.closePoll(threadId, req.auth.userId, req.auth.roleSlugs);
      const t = ctx.i18n.createTranslator(req.locale, POLLS_CATALOGS);
      return {
        status: 200,
        body: { ok: true, message: t('toastClosed'), poll },
      };
    });

    ctx.slots.register('thread.above_posts', {
      priority: 100,
      resolveNative: async (viewer) => {
        if (!viewer.threadId) {
          return null;
        }
        const t = ctx.i18n.createTranslator(viewer.locale, POLLS_CATALOGS);
        const poll = await service.getPollByThread(viewer.threadId, viewer.userId);
        if (!poll) {
          if (viewer.userId === null) {
            return null;
          }
          const settings = await ctx.getSettings();
          return {
            kind: 'form',
            id: `poll-create-${viewer.threadId}`,
            collapsible: true,
            toggleLabel: t('addPollToggle'),
            title: t('addPollTitle'),
            description: t('addPollDesc'),
            submitLabel: t('btnCreatePoll'),
            actionEndpoint: `/api/v1/plugins/polls/threads/${viewer.threadId}`,
            method: 'POST',
            tone: 'primary',
            fields: [
              {
                name: 'question',
                kind: 'text',
                label: t('fieldQuestion'),
                placeholder: t('fieldQuestionPlaceholder'),
                required: true,
                maxLength: 200,
              },
              {
                name: 'options',
                kind: 'textarea',
                label: t('fieldOptions'),
                placeholder: t('fieldOptionsPlaceholder'),
                required: true,
                rows: 4,
                splitLines: true,
              },
              ...(settings.allowMultipleChoice
                ? [
                    {
                      name: 'maxChoices',
                      kind: 'number' as const,
                      label: t('fieldMaxChoices'),
                      min: 1,
                      max: settings.maxOptions,
                      defaultValue: 1,
                    },
                  ]
                : []),
              {
                name: 'resultsVisibleBeforeVote',
                kind: 'checkbox',
                label: t('fieldShowBeforeVote'),
                defaultValue: true,
              },
            ],
          };
        }

        const badge = poll.isClosed
          ? t('badgeClosed', { voters: poll.totalVoters })
          : t('badgeOpen', { voters: poll.totalVoters });

        const nodes: SlotNode[] = [];
        const votedIds = new Set(poll.viewerVote?.optionIds ?? []);

        if (poll.showResults) {
          const totalVotes = poll.options.reduce((sum, o) => sum + (o.votes ?? 0), 0);
          nodes.push({
            kind: 'progress',
            id: `poll-results-${poll.id}`,
            badge,
            title: poll.question,
            ...(poll.viewerVote ? { description: t('votedSummary') } : {}),
            tone: poll.isClosed ? 'neutral' : 'primary',
            items: poll.options.map((opt) => ({
              id: opt.id,
              label: opt.label,
              value: opt.votes ?? 0,
              max: Math.max(1, totalVotes),
              caption: `${opt.percent ?? 0}% (${opt.votes ?? 0})`,
              highlight: votedIds.has(opt.id),
            })),
          });
        } else {
          nodes.push({
            kind: 'card',
            id: `poll-card-${poll.id}`,
            badge,
            title: poll.question,
            body: viewer.userId === null ? t('signInHint') : t('hiddenResultsHint'),
            tone: poll.isClosed ? 'neutral' : 'primary',
          });
        }

        if (poll.canVote) {
          if (poll.maxChoices > 1) {
            nodes.push({
              kind: 'form',
              id: `poll-multi-vote-${poll.id}`,
              title: t('chooseUpTo', { max: poll.maxChoices }),
              submitLabel: t('btnSubmitVote'),
              actionEndpoint: `/api/v1/plugins/polls/threads/${poll.threadId}/vote`,
              method: 'POST',
              tone: 'primary',
              fields: [
                {
                  name: 'optionIds',
                  kind: 'checkbox_group',
                  label: poll.question,
                  maxSelect: poll.maxChoices,
                  required: true,
                  options: poll.options.map((o) => ({ value: o.id, label: o.label })),
                },
              ],
            });
          } else {
            for (const opt of poll.options) {
              nodes.push({
                kind: 'action',
                id: `poll-vote-${poll.id}-${opt.id}`,
                label: t('btnVote', { label: opt.label }),
                actionEndpoint: `/api/v1/plugins/polls/threads/${poll.threadId}/vote`,
                method: 'POST',
                payload: { optionIds: [opt.id] },
                tone: 'neutral',
              });
            }
          }
        }

        const canClose =
          !poll.isClosed &&
          viewer.userId !== null &&
          (viewer.userId === poll.creatorUserId ||
            viewer.roleSlugs.includes('admin') ||
            viewer.roleSlugs.includes('moderator'));
        if (canClose) {
          nodes.push({
            kind: 'action',
            id: `poll-close-${poll.id}`,
            label: t('btnClosePoll'),
            actionEndpoint: `/api/v1/plugins/polls/threads/${poll.threadId}/close`,
            method: 'POST',
            tone: 'warning',
          });
        }

        return nodes;
      },
    });
  },

  boot(ctx) {
    ctx.logger.info('Thread Polls Ring-2 plugin booted');
  },
});

export * from './service.js';
export * from './store.js';
export default pollsPlugin;
