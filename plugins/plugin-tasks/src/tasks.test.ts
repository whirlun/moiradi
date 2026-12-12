import { MoiradiKernel } from '@moiradi/kernel';
import { describe, expect, it } from 'vitest';
import tasksPlugin, { TASKS_SERVICE_TOKEN, type TasksService, computePeriodKey } from './index.js';

describe('@moiradi/plugin-tasks (Official Ring-2 Community Tasks & Quests)', () => {
  it('seeds starter quests, tracks event progress, dispatches credit rewards, and prevents double-claim', async () => {
    const kernel = new MoiradiKernel();
    const creditGrants: unknown[] = [];
    const claimedEvents: unknown[] = [];

    kernel.registerPlugin({
      manifest: { id: '@test/mock-credits', name: 'Mock Credits', version: '0.1.0' },
      register(ctx) {
        ctx.services.provide('credit.service', {
          isEnabled: () => true,
          async adjustBalance(req: unknown) {
            creditGrants.push(req);
            return req;
          },
        });
        ctx.events.on('tasks.claimed', (payload) => {
          claimedEvents.push(payload);
        });
      },
    });
    kernel.registerPlugin(tasksPlugin);
    await kernel.start();

    const service = kernel.getService<TasksService>(TASKS_SERVICE_TOKEN);
    const catalog = await service.listTasks();
    expect(catalog.map((t) => t.id)).toEqual(['first-post-quest', 'daily-replier']);

    // Emit 2 replies -> daily-replier is 2/3 in_progress (cannot claim yet)
    await kernel.emitEvent('forum.post.created', { authorId: 10 });
    await kernel.emitEvent('forum.post.created', { authorId: 10 });

    await expect(
      service.claimReward({ userId: 10, taskId: 'daily-replier' }),
    ).rejects.toMatchObject({ code: 'TASK_NOT_COMPLETED', statusCode: 400 });

    // 3rd reply completes daily-replier
    await kernel.emitEvent('forum.post.created', { authorId: 10 });
    const claimRes = await service.claimReward({ userId: 10, taskId: 'daily-replier' });
    expect(claimRes.record.status).toBe('claimed');
    expect(claimRes.rewardApplied).toBe(true);
    expect(creditGrants).toHaveLength(1);
    expect(claimedEvents).toHaveLength(1);

    // Second claim in same period is blocked
    await expect(
      service.claimReward({ userId: 10, taskId: 'daily-replier' }),
    ).rejects.toMatchObject({ code: 'TASK_ALREADY_CLAIMED', statusCode: 409 });
  });

  it('resets daily/weekly quests across period boundaries and supports medal rewards + manual accept', async () => {
    const kernel = new MoiradiKernel();
    const grantedMedals: unknown[] = [];

    kernel.registerPlugin({
      manifest: { id: '@test/mock-medals', name: 'Mock Medals', version: '0.1.0' },
      register(ctx) {
        ctx.services.provide('plugin.medals.service', {
          async grantMedal(input: unknown) {
            grantedMedals.push(input);
            return input;
          },
        });
      },
    });
    kernel.registerPlugin(tasksPlugin);
    await kernel.start();

    const service = kernel.getService<TasksService>(TASKS_SERVICE_TOKEN);
    await service.createTask({
      id: 'read-rules',
      title: 'Read Community Guidelines',
      description: 'Acknowledge community guidelines to earn a starter badge.',
      period: 'once',
      autoAccept: false,
      trigger: { kind: 'manual' },
      reward: { kind: 'medal', medalId: 'guidelines-reader' },
    });

    // Manual task completes immediately upon accept, then grants medal on claim
    const accepted = await service.acceptTask({ userId: 7, taskId: 'read-rules' });
    expect(accepted.record.status).toBe('completed');
    const claimed = await service.claimReward({ userId: 7, taskId: 'read-rules' });
    expect(claimed.rewardApplied).toBe(true);
    expect(grantedMedals).toEqual([
      expect.objectContaining({ userId: 7, medalId: 'guidelines-reader' }),
    ]);

    // Daily quest period boundary reset check
    const day1 = new Date('2026-06-01T12:00:00.000Z');
    const day2 = new Date('2026-06-02T12:00:00.000Z');
    expect(computePeriodKey('daily', day1)).toBe('2026-06-01');
    expect(computePeriodKey('daily', day2)).toBe('2026-06-02');
    expect(computePeriodKey('weekly', day1)).toBe('2026-W23');

    await service.handleEvent('forum.post.created', 7, day1);
    await service.handleEvent('forum.post.created', 7, day1);
    await service.handleEvent('forum.post.created', 7, day1);
    await service.claimReward({ userId: 7, taskId: 'daily-replier', now: day1 });

    // Next day starts fresh
    const day2Catalog = await service.listCatalogForUser(7, day2);
    const dailyOnDay2 = day2Catalog.find((t) => t.id === 'daily-replier');
    expect(dailyOnDay2?.userProgress).toBeNull();
  });

  it('enforces declarative auth, renders /p/tasks admin UI to admins only, and accepts flat SlotFormWidget payloads', async () => {
    const kernel = new MoiradiKernel();
    kernel.registerPlugin(tasksPlugin);
    await kernel.start();

    // Unauthenticated /me -> 401
    const unauth = await kernel.dispatchPluginRoute('tasks', 'GET', '/me', {
      query: {},
      headers: {},
      body: undefined,
      locale: 'en-US',
      auth: { userId: null, username: null, roleSlugs: [] },
    });
    expect(unauth?.status).toBe(401);

    // Non-admin /admin/tasks -> 403
    const forbidden = await kernel.dispatchPluginRoute('tasks', 'POST', '/admin/tasks', {
      query: {},
      headers: {},
      body: { id: 'x', title: 'X', description: 'X' },
      locale: 'en-US',
      auth: { userId: 5, username: 'alice', roleSlugs: ['member'] },
    });
    expect(forbidden?.status).toBe(403);

    // Admin creates a task via flat SlotFormWidget payload
    const created = await kernel.dispatchPluginRoute('tasks', 'POST', '/admin/tasks', {
      query: {},
      headers: {},
      body: {
        id: 'weekly-checkin',
        title: 'Weekly Check-in Streak',
        description: 'Check in 5 times this week',
        period: 'weekly',
        triggerKind: 'event_count',
        triggerEvent: 'checkin.claimed',
        triggerTargetCount: 5,
        rewardKind: 'credits',
        rewardTarget: 'points',
        rewardAmount: 50,
        autoAccept: true,
      },
      locale: 'en-US',
      auth: { userId: 1, username: 'admin', roleSlugs: ['admin'] },
    });
    expect(created?.status).toBe(201);
    const task = (created?.body as { task: { trigger: unknown; reward: unknown } }).task;
    expect(task.trigger).toEqual({
      kind: 'event_count',
      event: 'checkin.claimed',
      targetCount: 5,
    });
    expect(task.reward).toEqual({ kind: 'credits', currencyCode: 'points', amount: 50 });

    // Nav & /p/tasks page visibility
    const navItems = await kernel.resolveNavItems({
      userId: 5,
      username: 'alice',
      roleSlugs: ['member'],
      locale: 'zh-CN',
    });
    expect(navItems.some((item) => item.id === 'tasks' && item.label === '社区任务')).toBe(true);

    const memberPage = await kernel.resolvePluginPage('tasks', {
      userId: 5,
      username: 'alice',
      roleSlugs: ['member'],
      locale: 'en-US',
    });
    expect(memberPage?.nodes.some((n) => n.id === 'tasks-admin-create')).toBe(false);
    expect(memberPage?.nodes.some((n) => n.kind === 'progress')).toBe(true);

    const adminPage = await kernel.resolvePluginPage('tasks', {
      userId: 1,
      username: 'admin',
      roleSlugs: ['admin'],
      locale: 'en-US',
    });
    expect(adminPage?.nodes.some((n) => n.kind === 'form' && n.id === 'tasks-admin-create')).toBe(
      true,
    );
  });
});
