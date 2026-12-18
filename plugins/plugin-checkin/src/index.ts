import { type ScopedLocaleCatalogs, definePlugin, z } from '@moiradi/plugin-sdk';
import { CheckinService, type CreditRewardPort } from './service.js';
import { type CheckinStore, PluginStorageCheckinStore } from './store.js';

export const CHECKIN_PLUGIN_ID = '@moiradi/plugin-checkin';
export const CHECKIN_SERVICE_TOKEN = 'plugin.checkin.service';
export const CHECKIN_STORE_TOKEN = 'plugin.checkin.store';
const CREDIT_SERVICE_TOKEN = 'credit.service';

export const CHECKIN_CATALOGS: ScopedLocaleCatalogs = {
  'en-US': {
    btnClaim: 'Check in (+{{pts}})',
    badgeCheckedIn: 'Checked in · {{streak}}d',
    cardBadge: 'Daily Check-in',
    cardTitle: 'Keep your community streak going!',
    cardBody: 'Claim +{{pts}} points today using the Check in button in the header.',
    toastClaimed: 'Checked in! Day {{streak}} streak (+{{pts}} pts).',
    pageTitle: 'Daily Check-in & Leaderboard',
    pageDesc: 'Build your daily streak and earn community points.',
    statusCheckedInTitle: 'You are checked in today!',
    statusCheckedInBody:
      'Current streak: {{streak}} days · Total check-ins: {{total}} · Total points: {{pts}}',
    statusNotCheckedInTitle: 'Ready to claim today’s check-in?',
    statusNotCheckedInBody: 'Claim +{{pts}} points now to extend your streak.',
    leaderboardTitle: 'Top Streaks',
    leaderboardBadge: 'Leaderboard',
    leaderboardEmpty: 'No check-ins recorded yet. Be the first!',
    memberLabel: 'Member #{{id}}',
    memberMeta: 'Longest {{longest}}d · Total {{total}}',
    streakMetric: '{{streak}}d streak',
  },
  'zh-CN': {
    btnClaim: '每日签到 (+{{pts}})',
    badgeCheckedIn: '已签到 · 连续 {{streak}} 天',
    cardBadge: '每日签到',
    cardTitle: '今日还未签到',
    cardBody: '点击顶部“每日签到”按钮即可领取 +{{pts}} 积分奖励。',
    toastClaimed: '签到成功！已连续签到 {{streak}} 天（+{{pts}} 积分）。',
    pageTitle: '每日签到与排行榜',
    pageDesc: '坚持每日签到，累计连续天数赢取社区积分。',
    statusCheckedInTitle: '今日已完成签到！',
    statusCheckedInBody: '当前连续 {{streak}} 天 · 累计签到 {{total}} 次 · 共获 {{pts}} 积分',
    statusNotCheckedInTitle: '今日尚未签到',
    statusNotCheckedInBody: '立即签到即可领取 +{{pts}} 积分奖励。',
    leaderboardTitle: '连续签到榜',
    leaderboardBadge: '排行榜',
    leaderboardEmpty: '暂无签到记录，快来成为第一位吧！',
    memberLabel: '成员 #{{id}}',
    memberMeta: '最高连续 {{longest}} 天 · 累计 {{total}} 次',
    streakMetric: '连续 {{streak}} 天',
  },
};

export const checkinSettingsSchema = z.object({
  basePoints: z.number().int().min(0).max(1000).default(5),
  streakBonusPerDay: z.number().int().min(0).max(100).default(1),
  maxStreakBonus: z.number().int().min(0).max(1000).default(10),
  currencyCode: z.string().min(1).default('points'),
  showForumTopCard: z.boolean().default(true),
});

export type CheckinPluginSettings = z.infer<typeof checkinSettingsSchema>;

export const checkinPlugin = definePlugin({
  manifest: {
    id: CHECKIN_PLUGIN_ID,
    name: 'Daily Check-in',
    version: '0.1.0',
  },
  settingsSchema: checkinSettingsSchema,

  async register(ctx) {
    const store = ctx.services.has(CHECKIN_STORE_TOKEN)
      ? ctx.services.get<CheckinStore>(CHECKIN_STORE_TOKEN)
      : new PluginStorageCheckinStore(ctx.storage);

    const service = new CheckinService({
      store,
      getSettings: () => ctx.getSettings(),
      getCreditService: () =>
        ctx.services.has(CREDIT_SERVICE_TOKEN)
          ? ctx.services.get<CreditRewardPort>(CREDIT_SERVICE_TOKEN)
          : null,
      events: ctx.events,
      logger: ctx.logger,
    });

    ctx.services.provide(CHECKIN_SERVICE_TOKEN, service);

    ctx.routes.get('/status', async (req) => {
      const userId = req.auth.userId;
      const [status, leaderboard] = await Promise.all([
        userId !== null ? service.getStatus(userId) : Promise.resolve(null),
        service.getLeaderboard(10),
      ]);
      return { body: { status, leaderboard } };
    });

    ctx.routes.get('/leaderboard', async (req) => {
      const { limit: rawLimit } = req.query;
      const parsed = typeof rawLimit === 'string' ? Number.parseInt(rawLimit, 10) : 10;
      const limit = Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(50, parsed) : 10;
      const items = await service.getLeaderboard(limit);
      return { body: { items } };
    });

    ctx.routes.post('/claim', async (req) => {
      const userId = req.auth.userId;
      if (userId === null) {
        return {
          status: 401,
          body: {
            error: 'UNAUTHORIZED',
            message: 'Sign in to claim your daily check-in.',
          },
        };
      }

      const result = await service.claim(userId);
      const status = await service.getStatus(userId);
      const t = ctx.i18n.createTranslator(req.locale, CHECKIN_CATALOGS);
      const message = t('toastClaimed', {
        streak: result.summary.currentStreak,
        pts: result.pointsAwarded,
      });
      return {
        status: 200,
        body: {
          ok: true,
          message,
          result,
          status,
        },
      };
    });

    ctx.slots.register('header.actions', {
      priority: 100,
      resolveNative: async (viewer) => {
        if (viewer.userId === null) {
          return null;
        }
        const t = ctx.i18n.createTranslator(viewer.locale, CHECKIN_CATALOGS);
        const status = await service.getStatus(viewer.userId);
        if (status.checkedInToday) {
          return {
            kind: 'badge',
            id: 'checkin-done',
            label: t('badgeCheckedIn', { streak: status.currentStreak }),
            tone: 'success',
            href: '/p/checkin',
          };
        }
        return {
          kind: 'action',
          id: 'checkin-claim',
          label: t('btnClaim', { pts: status.nextPoints }),
          actionEndpoint: '/api/v1/plugins/checkin/claim',
          method: 'POST',
          tone: 'primary',
        };
      },
      legacyHtml: async (viewer) => {
        if (viewer.userId === null) {
          return '';
        }
        const t = ctx.i18n.createTranslator(viewer.locale, CHECKIN_CATALOGS);
        const status = await service.getStatus(viewer.userId);
        const label = status.checkedInToday
          ? t('badgeCheckedIn', { streak: status.currentStreak })
          : t('btnClaim', { pts: status.nextPoints });
        return `<a href="/p/checkin" class="xi2" style="font-weight:700">${label}</a>`;
      },
    });

    ctx.slots.register('forum.top', {
      priority: 100,
      resolveNative: async (viewer) => {
        if (viewer.userId === null) {
          return null;
        }
        const settings = await ctx.getSettings();
        if (!settings.showForumTopCard) {
          return null;
        }
        const status = await service.getStatus(viewer.userId);
        if (status.checkedInToday) {
          return null;
        }
        const t = ctx.i18n.createTranslator(viewer.locale, CHECKIN_CATALOGS);
        return {
          kind: 'card',
          id: 'checkin-banner',
          badge: t('cardBadge'),
          title: t('cardTitle'),
          body: t('cardBody', { pts: status.nextPoints }),
          tone: 'primary',
          ctaLabel: t('leaderboardBadge'),
          ctaHref: '/p/checkin',
        };
      },
    });

    ctx.pages.register({
      slug: 'checkin',
      resolve: async (viewer) => {
        const t = ctx.i18n.createTranslator(viewer.locale, CHECKIN_CATALOGS);
        const [status, leaders] = await Promise.all([
          viewer.userId !== null ? service.getStatus(viewer.userId) : Promise.resolve(null),
          service.getLeaderboard(20),
        ]);

        const nodes = [];
        if (status) {
          if (status.checkedInToday) {
            nodes.push({
              kind: 'card' as const,
              id: 'checkin-page-status',
              badge: t('cardBadge'),
              title: t('statusCheckedInTitle'),
              body: t('statusCheckedInBody', {
                streak: status.currentStreak,
                total: status.totalCheckins,
                pts: status.totalPointsAwarded,
              }),
              tone: 'success' as const,
            });
          } else {
            nodes.push(
              {
                kind: 'card' as const,
                id: 'checkin-page-status',
                badge: t('cardBadge'),
                title: t('statusNotCheckedInTitle'),
                body: t('statusNotCheckedInBody', { pts: status.nextPoints }),
                tone: 'primary' as const,
              },
              {
                kind: 'action' as const,
                id: 'checkin-page-claim',
                label: t('btnClaim', { pts: status.nextPoints }),
                actionEndpoint: '/api/v1/plugins/checkin/claim',
                method: 'POST' as const,
                tone: 'primary' as const,
              },
            );
          }
        }

        nodes.push({
          kind: 'list' as const,
          id: 'checkin-page-leaderboard',
          title: t('leaderboardTitle'),
          badge: t('leaderboardBadge'),
          emptyLabel: t('leaderboardEmpty'),
          items: leaders.map((entry, idx) => ({
            id: `u-${entry.userId}`,
            rank: idx + 1,
            primary: t('memberLabel', { id: entry.userId }),
            secondary: t('memberMeta', {
              longest: entry.longestStreak,
              total: entry.totalCheckins,
            }),
            metric: t('streakMetric', { streak: entry.currentStreak }),
          })),
        });

        return {
          title: t('pageTitle'),
          description: t('pageDesc'),
          nodes,
        };
      },
    });
  },

  boot(ctx) {
    ctx.logger.info('Daily Check-in Ring-2 plugin booted');
  },
});

export * from './service.js';
export * from './store.js';
export default checkinPlugin;
