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
    votedSummary: 'You voted. Results: {{summary}}',
    resultsSummary: 'Current results: {{summary}}',
    hiddenResultsHint: 'Vote to reveal poll results.',
    signInHint: 'Sign in to vote in this poll.',
    btnVote: 'Vote: {{label}}',
    toastVoted: 'Vote recorded!',
    toastVotedWithPoints: 'Vote recorded! (+{{pts}} pts)',
    toastClosed: 'Poll closed.',
  },
  'zh-CN': {
    badgeOpen: '投票 · {{voters}} 人参与',
    badgeClosed: '投票已结束 · {{voters}} 人参与',
    votedSummary: '你已投票。结果：{{summary}}',
    resultsSummary: '当前结果：{{summary}}',
    hiddenResultsHint: '投票后即可查看结果。',
    signInHint: '登录后即可参与投票。',
    btnVote: '投给：{{label}}',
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
      return { status: 201, body: { ok: true, poll } };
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
        const poll = await service.getPollByThread(viewer.threadId, viewer.userId);
        if (!poll) {
          return null;
        }

        const t = ctx.i18n.createTranslator(viewer.locale, POLLS_CATALOGS);
        const badge = poll.isClosed
          ? t('badgeClosed', { voters: poll.totalVoters })
          : t('badgeOpen', { voters: poll.totalVoters });

        const summaryText = poll.showResults
          ? poll.options.map((o) => `${o.label} (${o.percent ?? 0}% · ${o.votes ?? 0})`).join(' · ')
          : '';

        let body: string;
        if (poll.viewerVote) {
          body = t('votedSummary', { summary: summaryText });
        } else if (poll.showResults && summaryText) {
          body = t('resultsSummary', { summary: summaryText });
        } else if (viewer.userId === null) {
          body = t('signInHint');
        } else {
          body = t('hiddenResultsHint');
        }

        const nodes: SlotNode[] = [
          {
            kind: 'card',
            id: `poll-card-${poll.id}`,
            badge,
            title: poll.question,
            body,
            tone: poll.isClosed ? 'neutral' : 'primary',
          },
        ];

        if (poll.canVote) {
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
