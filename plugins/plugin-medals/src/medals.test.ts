import { MoiradiKernel } from '@moiradi/kernel';
import { describe, expect, it } from 'vitest';
import medalsPlugin, { MEDALS_SERVICE_TOKEN, type MedalsService } from './index.js';

describe('@moiradi/plugin-medals (Official Ring-2 Medals & Badges)', () => {
  it('seeds starter medals on boot and auto-awards milestones via forum events', async () => {
    const kernel = new MoiradiKernel();
    const grantedEvents: unknown[] = [];

    kernel.registerPlugin(medalsPlugin);
    kernel.registerPlugin({
      manifest: { id: '@test/observer', name: 'Observer', version: '0.1.0' },
      register(ctx) {
        ctx.events.on('medals.granted', (payload) => {
          grantedEvents.push(payload);
        });
      },
    });
    await kernel.start();

    const service = kernel.getService<MedalsService>(MEDALS_SERVICE_TOKEN);
    const catalog = await service.listMedals();
    expect(catalog.map((m) => m.id)).toEqual([
      'first-thread',
      'active-poster',
      'community-supporter',
    ]);

    // Trigger forum.thread.created twice — medal should be granted once (idempotent)
    await kernel.emitEvent('forum.thread.created', { threadId: 1, authorId: 42 });
    await kernel.emitEvent('forum.thread.created', { threadId: 2, authorId: 42 });
    await kernel.emitEvent('forum.post.created', { postId: 10, authorId: 42 });

    const owned = await service.getUserMedals(42);
    expect(owned.map((m) => m.medalId)).toEqual(['first-thread', 'active-poster']);
    expect(grantedEvents).toHaveLength(2);
  });

  it('supports application -> admin review approval/rejection and expiration filtering', async () => {
    const kernel = new MoiradiKernel();
    kernel.registerPlugin(medalsPlugin);
    await kernel.start();

    const service = kernel.getService<MedalsService>(MEDALS_SERVICE_TOKEN);

    // Create a time-limited apply medal
    await service.createMedal({
      id: 'monthly-vip',
      name: 'Monthly VIP',
      description: '30-day supporter badge',
      icon: '💎',
      acquisitionType: 'apply',
      autoApprove: false,
      expirationDays: 30,
    });

    const t0 = new Date('2026-01-01T00:00:00.000Z');
    const applyRes = await service.applyForMedal({
      userId: 7,
      medalId: 'monthly-vip',
      note: 'Happy to support!',
      now: t0,
    });
    expect(applyRes.status).toBe('pending');
    expect(applyRes.application).not.toBeNull();

    // Duplicate pending application is rejected
    await expect(
      service.applyForMedal({ userId: 7, medalId: 'monthly-vip', now: t0 }),
    ).rejects.toMatchObject({ code: 'APPLICATION_ALREADY_PENDING', statusCode: 409 });

    // Admin approves application
    const appId = applyRes.application?.id ?? '';
    const reviewed = await service.reviewApplication({
      applicationId: appId,
      decision: 'approved',
      reviewerId: 1,
      now: t0,
    });
    expect(reviewed.status).toBe('approved');

    // Active on day 15
    const activeDay15 = await service.getUserMedals(7, new Date('2026-01-16T00:00:00.000Z'));
    expect(activeDay15.map((m) => m.medalId)).toEqual(['monthly-vip']);

    // Expired on day 31
    const activeDay31 = await service.getUserMedals(7, new Date('2026-02-01T00:00:00.000Z'));
    expect(activeDay31).toHaveLength(0);
  });

  it('enforces declarative auth on Ring-2 routes and renders Medal Center page, nav, and profile badges', async () => {
    const kernel = new MoiradiKernel();
    kernel.registerPlugin(medalsPlugin);
    await kernel.start();

    // Unauthenticated access to /me -> 401
    const unauthMe = await kernel.dispatchPluginRoute('medals', 'GET', '/me', {
      query: {},
      headers: {},
      body: undefined,
      locale: 'en-US',
      auth: { userId: null, username: null, roleSlugs: [] },
    });
    expect(unauthMe?.status).toBe(401);

    // Non-admin access to /admin/medals -> 403
    const nonAdminCreate = await kernel.dispatchPluginRoute('medals', 'POST', '/admin/medals', {
      query: {},
      headers: {},
      body: { id: 'founder', name: 'Founder', description: 'Founding member' },
      locale: 'en-US',
      auth: { userId: 5, username: 'alice', roleSlugs: ['member'] },
    });
    expect(nonAdminCreate?.status).toBe(403);

    // Admin creates & grants a medal
    const adminCreate = await kernel.dispatchPluginRoute('medals', 'POST', '/admin/medals', {
      query: {},
      headers: {},
      body: { id: 'founder', name: 'Founder', description: 'Founding member', icon: '👑' },
      locale: 'en-US',
      auth: { userId: 1, username: 'admin', roleSlugs: ['admin'] },
    });
    expect(adminCreate?.status).toBe(201);

    const adminGrant = await kernel.dispatchPluginRoute('medals', 'POST', '/admin/grant', {
      query: {},
      headers: {},
      body: { userId: 5, medalId: 'founder', reason: 'Early adopter' },
      locale: 'en-US',
      auth: { userId: 1, username: 'admin', roleSlugs: ['admin'] },
    });
    expect(adminGrant?.status).toBe(201);

    // Public user medals endpoint returns the granted medal
    const publicUser = await kernel.dispatchPluginRoute('medals', 'GET', '/users/5', {
      query: {},
      headers: {},
      body: undefined,
      locale: 'en-US',
      auth: { userId: null, username: null, roleSlugs: [] },
    });
    expect(publicUser?.status ?? 200).toBe(200);
    expect((publicUser?.body as { items: { medalId: string }[] }).items[0]?.medalId).toBe(
      'founder',
    );

    // Nav item, profile badges slot, and Medal Center page all render
    const navItems = await kernel.resolveNavItems({
      userId: 5,
      username: 'alice',
      roleSlugs: ['member'],
      locale: 'zh-CN',
    });
    expect(navItems.some((item) => item.id === 'medals' && item.label === '勋章中心')).toBe(true);

    const profileBadges = await kernel.resolveSlotNodes('user.profile.badges', {
      userId: 5,
      username: 'alice',
      roleSlugs: ['member'],
      locale: 'en-US',
    });
    expect(profileBadges).toHaveLength(1);
    expect(profileBadges[0]?.kind).toBe('badge');

    const page = await kernel.resolvePluginPage('medals', {
      userId: 5,
      username: 'alice',
      roleSlugs: ['member'],
      locale: 'en-US',
    });
    expect(page?.title).toBe('Medal Center');
    expect(
      page?.nodes.some((n) => n.kind === 'action' && n.id === 'medal-apply-community-supporter'),
    ).toBe(true);
  });

  it('supports admin-configured event_count thresholds, credit_balance auto-awards, and credit-gated applications', async () => {
    const kernel = new MoiradiKernel();
    let userPoints = 40;

    kernel.registerPlugin({
      manifest: { id: '@test/mock-credits', name: 'Mock Credits', version: '0.1.0' },
      register(ctx) {
        ctx.services.provide('credit.service', {
          isEnabled: () => true,
          async getUserBalances() {
            return [{ currencyCode: 'points', balance: userPoints }];
          },
        });
      },
    });
    kernel.registerPlugin(medalsPlugin);
    await kernel.start();

    // 1. Admin configures a custom event_count rule (3 check-ins)
    const createEventMedal = await kernel.dispatchPluginRoute('medals', 'POST', '/admin/medals', {
      query: {},
      headers: {},
      body: {
        id: 'streak-3',
        name: 'Check-in Regular',
        description: 'Check in 3 times',
        acquisitionType: 'auto',
        autoRule: { kind: 'event_count', event: 'checkin.claimed', minCount: 3 },
      },
      locale: 'en-US',
      auth: { userId: 1, username: 'admin', roleSlugs: ['admin'] },
    });
    expect(createEventMedal?.status).toBe(201);

    // 2. Admin configures a credit_balance auto-award rule (points >= 100)
    const createCreditMedal = await kernel.dispatchPluginRoute('medals', 'POST', '/admin/medals', {
      query: {},
      headers: {},
      body: {
        id: 'century-points',
        name: 'Century Club',
        description: 'Reach 100 points',
        acquisitionType: 'auto',
        autoRule: { kind: 'credit_balance', currencyCode: 'points', minBalance: 100 },
      },
      locale: 'en-US',
      auth: { userId: 1, username: 'admin', roleSlugs: ['admin'] },
    });
    expect(createCreditMedal?.status).toBe(201);

    // 3. Admin configures a credit-gated apply medal (requires 50 points)
    const createGatedMedal = await kernel.dispatchPluginRoute('medals', 'POST', '/admin/medals', {
      query: {},
      headers: {},
      body: {
        id: 'vip-apply',
        name: 'VIP Badge',
        description: 'Requires 50 points to apply',
        acquisitionType: 'apply',
        autoApprove: true,
        creditRequirement: { currencyCode: 'points', minBalance: 50 },
      },
      locale: 'en-US',
      auth: { userId: 1, username: 'admin', roleSlugs: ['admin'] },
    });
    expect(createGatedMedal?.status).toBe(201);

    const service = kernel.getService<MedalsService>(MEDALS_SERVICE_TOKEN);

    // Emit checkin.claimed twice -> not yet awarded; 3rd time -> awarded!
    await kernel.emitEvent('checkin.claimed', { userId: 9 });
    await kernel.emitEvent('checkin.claimed', { userId: 9 });
    expect((await service.getUserMedals(9)).some((m) => m.medalId === 'streak-3')).toBe(false);
    await kernel.emitEvent('checkin.claimed', { userId: 9 });
    expect((await service.getUserMedals(9)).some((m) => m.medalId === 'streak-3')).toBe(true);

    // Emit credits.ledger.recorded below threshold (80) -> not awarded; at 100 -> awarded!
    await kernel.emitEvent('credits.ledger.recorded', {
      currencyCode: 'points',
      entry: { userId: 9, balanceAfter: 80 },
    });
    expect((await service.getUserMedals(9)).some((m) => m.medalId === 'century-points')).toBe(
      false,
    );
    await kernel.emitEvent('credits.ledger.recorded', {
      currencyCode: 'points',
      entry: { userId: 9, balanceAfter: 100 },
    });
    expect((await service.getUserMedals(9)).some((m) => m.medalId === 'century-points')).toBe(true);

    // Credit-gated apply fails when userPoints=40, succeeds when userPoints=60
    const denied = await kernel.dispatchPluginRoute('medals', 'POST', '/apply', {
      query: {},
      headers: {},
      body: { medalId: 'vip-apply' },
      locale: 'en-US',
      auth: { userId: 9, username: 'bob', roleSlugs: ['member'] },
    });
    expect(denied?.status).toBe(400);
    expect((denied?.body as { error: string }).error).toBe('INSUFFICIENT_CREDITS');

    userPoints = 60;
    const allowed = await kernel.dispatchPluginRoute('medals', 'POST', '/apply', {
      query: {},
      headers: {},
      body: { medalId: 'vip-apply' },
      locale: 'en-US',
      auth: { userId: 9, username: 'bob', roleSlugs: ['member'] },
    });
    expect(allowed?.status).toBe(200);
    expect((await service.getUserMedals(9)).some((m) => m.medalId === 'vip-apply')).toBe(true);
  });

  it('exposes Create Medal, Grant Medal, and Pending Application review UI to admins only and accepts flat SlotFormWidget payloads', async () => {
    const kernel = new MoiradiKernel();
    kernel.registerPlugin(medalsPlugin);
    await kernel.start();

    // Member submits a pending application for community-supporter
    const applyRes = await kernel.dispatchPluginRoute('medals', 'POST', '/apply', {
      query: {},
      headers: {},
      body: { medalId: 'community-supporter', note: 'Love this forum!' },
      locale: 'en-US',
      auth: { userId: 12, username: 'member12', roleSlugs: ['member'] },
    });
    expect(applyRes?.status).toBe(201);
    const appId = (applyRes?.body as { application: { id: string } }).application.id;

    // Non-admin page MUST NOT contain admin forms or pending review actions
    const memberPage = await kernel.resolvePluginPage('medals', {
      userId: 12,
      username: 'member12',
      roleSlugs: ['member'],
      locale: 'en-US',
    });
    expect(memberPage?.nodes.some((n) => n.id === 'medals-admin-create')).toBe(false);
    expect(memberPage?.nodes.some((n) => n.id === 'medals-admin-grant')).toBe(false);
    expect(memberPage?.nodes.some((n) => n.id === `medal-approve-${appId}`)).toBe(false);

    // Admin page MUST contain Create Medal form, Grant Medal form, and Approve/Reject actions
    const adminPage = await kernel.resolvePluginPage('medals', {
      userId: 1,
      username: 'admin',
      roleSlugs: ['admin'],
      locale: 'en-US',
    });
    expect(adminPage?.nodes.some((n) => n.kind === 'form' && n.id === 'medals-admin-create')).toBe(
      true,
    );
    expect(adminPage?.nodes.some((n) => n.kind === 'form' && n.id === 'medals-admin-grant')).toBe(
      true,
    );
    expect(
      adminPage?.nodes.some((n) => n.kind === 'action' && n.id === `medal-approve-${appId}`),
    ).toBe(true);
    expect(
      adminPage?.nodes.some((n) => n.kind === 'action' && n.id === `medal-reject-${appId}`),
    ).toBe(true);

    // Flat SlotFormWidget submission creates a credit_balance auto-award medal cleanly
    const formSubmit = await kernel.dispatchPluginRoute('medals', 'POST', '/admin/medals', {
      query: {},
      headers: {},
      body: {
        id: 'gold-tier',
        name: 'Gold Tier',
        description: 'Earned at 250 points',
        icon: '🏆',
        acquisitionType: 'auto',
        ruleKind: 'credit_balance',
        ruleTarget: 'points',
        ruleThreshold: 250,
        expirationDays: 0,
        autoApprove: false,
      },
      locale: 'en-US',
      auth: { userId: 1, username: 'admin', roleSlugs: ['admin'] },
    });
    expect(formSubmit?.status).toBe(201);
    const created = (
      formSubmit?.body as {
        medal: {
          autoRule: { kind: string; currencyCode: string; minBalance: number } | null;
          expirationDays: number | null;
        };
      }
    ).medal;
    expect(created.autoRule).toEqual({
      kind: 'credit_balance',
      currencyCode: 'points',
      minBalance: 250,
    });
    expect(created.expirationDays).toBeNull();
  });
});
