import { InMemoryPluginStorageBackend, MoiradiKernel } from '@moiradi/kernel';
import {
  type ContextEnvelope,
  type PhpHostClient,
  registerLegacyPhpSlotBridge,
} from '@moiradi/plugin-php-compat';
import { definePlugin } from '@moiradi/plugin-sdk';
import { describe, expect, it, vi } from 'vitest';
import { CHECKIN_PLUGIN_ID, CHECKIN_SERVICE_TOKEN, checkinPlugin } from './index.js';
import { CheckinService, type CreditRewardPort } from './service.js';
import { InMemoryCheckinStore } from './store.js';

describe('@moiradi/plugin-checkin (Ring-2 Daily Check-in)', () => {
  it('tracks multi-day streaks, enforces one claim per day, awards credits via DI, and resets on missed day', async () => {
    let now = new Date('2026-12-01T10:00:00.000Z');
    const store = new InMemoryCheckinStore();
    const adjustBalance = vi.fn(async () => ({ ok: true }));
    const creditPort: CreditRewardPort = { adjustBalance };

    const service = new CheckinService({
      store,
      getSettings: async () => ({
        basePoints: 5,
        streakBonusPerDay: 1,
        maxStreakBonus: 10,
        currencyCode: 'points',
        showForumTopCard: true,
      }),
      getCreditService: () => creditPort,
      clock: () => now,
    });

    // Day 1: +5 pts
    const day1 = await service.claim(1);
    expect(day1.summary.currentStreak).toBe(1);
    expect(day1.pointsAwarded).toBe(5);
    expect(day1.creditsCredited).toBe(true);
    expect(adjustBalance).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 1,
        currencyCode: 'points',
        delta: 5,
        operation: 'checkin.daily',
      }),
    );

    // Same-day duplicate rejected
    await expect(service.claim(1)).rejects.toThrow(/already checked in/i);

    // Day 2: +6 pts (streak 2)
    now = new Date('2026-12-02T09:00:00.000Z');
    const day2 = await service.claim(1);
    expect(day2.summary.currentStreak).toBe(2);
    expect(day2.pointsAwarded).toBe(6);

    // Skip Day 3 -> Day 4 resets streak to 1 (+5 pts), longestStreak stays 2
    now = new Date('2026-12-04T09:00:00.000Z');
    const day4 = await service.claim(1);
    expect(day4.summary.currentStreak).toBe(1);
    expect(day4.summary.longestStreak).toBe(2);
    expect(day4.summary.totalCheckins).toBe(3);
    expect(day4.pointsAwarded).toBe(5);

    // Leaderboard ranks user 1 at top
    const board = await service.getLeaderboard(10);
    expect(board).toHaveLength(1);
    expect(board[0]?.userId).toBe(1);
  });

  it('coexists cleanly alongside legacy PHP zqlj_sign in header.actions and tears down independently on disable', async () => {
    const mockPhpClient: Pick<PhpHostClient, 'invoke'> = {
      invoke: async (_envelope: ContextEnvelope) => ({
        ok: true,
        status: 200,
        contentType: 'application/json',
        headers: {},
        pluginHooks: {
          global_header:
            '<a href="plugin.php?id=zqlj_sign" target="_blank"><font color="#FF0000"><strong>打卡签到</strong></font></a>',
        },
        sideEffects: {
          invalidateCaches: [],
          events: [],
          setCookies: [],
          creditAdjustments: [],
          notifications: [],
          directMessages: [],
          auditLogs: [],
        },
      }),
    };

    const kernel = new MoiradiKernel();
    kernel.registerPlugin(checkinPlugin);
    kernel.registerPlugin(
      definePlugin({
        manifest: {
          id: '@moiradi/plugin-php-zqlj-bridge',
          name: 'Legacy zqlj_sign Bridge',
          version: '0.1.0',
        },
        register(ctx) {
          registerLegacyPhpSlotBridge(ctx, {
            phpHostClient: mockPhpClient,
            enabledSlots: ['header.actions'],
          });
        },
      }),
    );
    await kernel.start();

    // Both native TS Check-in (priority 100) and legacy PHP zqlj_sign (priority 200) render side by side
    const both = await kernel.resolveSlotNodes('header.actions', {
      userId: 1,
      username: 'alice',
      roleSlugs: ['member'],
      locale: 'zh-CN',
      path: '/',
    });
    expect(both).toHaveLength(2);
    expect(both[0]?.pluginId).toBe(CHECKIN_PLUGIN_ID);
    expect(both[0]?.kind).toBe('action');
    if (both[0]?.kind === 'action') {
      expect(both[0].label).toContain('每日签到');
    }
    expect(both[1]?.pluginId).toBe('@moiradi/plugin-php-zqlj-bridge');
    expect(both[1]?.kind).toBe('html');
    if (both[1]?.kind === 'html') {
      expect(both[1].html).toContain('href="/plugin.php?id=zqlj_sign"');
    }

    // Disabling native Check-in removes only the native slot while zqlj_sign keeps working
    await kernel.disablePlugin(CHECKIN_PLUGIN_ID);
    const afterDisable = await kernel.resolveSlotNodes('header.actions', {
      userId: 1,
      username: 'alice',
      roleSlugs: ['member'],
      locale: 'zh-CN',
      path: '/',
    });
    expect(afterDisable).toHaveLength(1);
    expect(afterDisable[0]?.pluginId).toBe('@moiradi/plugin-php-zqlj-bridge');
  });

  it('persists check-in streaks across kernel restarts via ctx.storage and isolates keys from other plugins', async () => {
    const sharedStorage = new InMemoryPluginStorageBackend();

    // First kernel instance: user 7 claims check-in
    const kernel1 = new MoiradiKernel({ pluginStorage: sharedStorage });
    kernel1.registerPlugin(checkinPlugin);
    await kernel1.start();

    const svc1 = kernel1.getService<CheckinService>(CHECKIN_SERVICE_TOKEN);
    const claimRes = await svc1.claim(7);
    expect(claimRes.summary.currentStreak).toBe(1);
    await expect(svc1.claim(7)).rejects.toThrow(/already checked in/i);

    // Second kernel instance using the same storage backend: state survives restart
    let otherPluginSawKeys = -1;
    const kernel2 = new MoiradiKernel({ pluginStorage: sharedStorage });
    kernel2.registerPlugin(checkinPlugin);
    kernel2.registerPlugin(
      definePlugin({
        manifest: { id: '@moiradi/plugin-other', name: 'Other', version: '1.0.0' },
        async register(ctx) {
          const entries = await ctx.storage.list();
          otherPluginSawKeys = entries.length;
        },
      }),
    );
    await kernel2.start();

    const svc2 = kernel2.getService<CheckinService>(CHECKIN_SERVICE_TOKEN);
    const statusAfterRestart = await svc2.getStatus(7);
    expect(statusAfterRestart.checkedInToday).toBe(true);
    expect(statusAfterRestart.currentStreak).toBe(1);
    expect(await svc2.getLeaderboard(5)).toHaveLength(1);

    // Other plugin cannot see @moiradi/plugin-checkin's keys
    expect(otherPluginSawKeys).toBe(0);
  });
});
