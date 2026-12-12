import { MoiradiKernel } from '@moiradi/kernel';
import { describe, expect, it } from 'vitest';
import groupsPlugin, { GROUPS_SERVICE_TOKEN, type GroupsService } from './index.js';

describe('@moiradi/plugin-groups (Official Ring-2 Member Groups & Circles)', () => {
  it('supports open group creation, joining, posting, maxMembers limit, and owner-cannot-leave guard', async () => {
    const kernel = new MoiradiKernel();
    const postEvents: unknown[] = [];

    kernel.registerPlugin(groupsPlugin);
    kernel.registerPlugin({
      manifest: { id: '@test/observer', name: 'Observer', version: '0.1.0' },
      register(ctx) {
        ctx.events.on('groups.post.created', (payload) => {
          postEvents.push(payload);
        });
      },
    });
    await kernel.start();

    const service = kernel.getService<GroupsService>(GROUPS_SERVICE_TOKEN);
    await service.createGroup({
      id: 'dev-guild',
      name: 'Dev Guild',
      description: 'TypeScript & systems builders',
      ownerId: 10,
      joinPolicy: 'open',
      visibility: 'public',
      maxMembers: 2,
    });

    // Member 20 joins openly
    const join20 = await service.joinGroup({ groupId: 'dev-guild', userId: 20 });
    expect(join20.status).toBe('joined');

    // Member 30 hits maxMembers=2
    await expect(service.joinGroup({ groupId: 'dev-guild', userId: 30 })).rejects.toMatchObject({
      code: 'GROUP_FULL',
      statusCode: 409,
    });

    // Owner cannot leave while member 20 remains
    await expect(service.leaveGroup({ groupId: 'dev-guild', userId: 10 })).rejects.toMatchObject({
      code: 'OWNER_CANNOT_LEAVE',
      statusCode: 400,
    });

    // Member 20 posts inside the group, emitting groups.post.created
    const post = await service.createPost({
      groupId: 'dev-guild',
      authorId: 20,
      title: 'Hello Guild',
      body: 'Excited to collaborate!',
      isSiteAdmin: false,
    });
    expect(post.title).toBe('Hello Guild');
    expect(postEvents).toHaveLength(1);

    // Non-member 30 cannot post
    await expect(
      service.createPost({
        groupId: 'dev-guild',
        authorId: 30,
        title: 'Blocked',
        body: 'Should fail',
        isSiteAdmin: false,
      }),
    ).rejects.toMatchObject({ code: 'GROUP_MEMBERS_ONLY', statusCode: 403 });
  });

  it('enforces approval-gated join requests, members_only visibility, invite_only policy, and moderator RBAC', async () => {
    const kernel = new MoiradiKernel();
    kernel.registerPlugin(groupsPlugin);
    await kernel.start();

    const service = kernel.getService<GroupsService>(GROUPS_SERVICE_TOKEN);
    await service.createGroup({
      id: 'secret-club',
      name: 'Secret Club',
      description: 'Approval-gated private circle',
      ownerId: 1,
      joinPolicy: 'approval',
      visibility: 'members_only',
    });

    // Non-member cannot read members_only group detail
    await expect(
      service.getGroupDetail('secret-club', { viewerUserId: 2, isSiteAdmin: false }),
    ).rejects.toMatchObject({ code: 'GROUP_MEMBERS_ONLY', statusCode: 403 });

    // Member 2 requests to join
    const reqRes = await service.joinGroup({
      groupId: 'secret-club',
      userId: 2,
      note: 'Please let me in',
    });
    expect(reqRes.status).toBe('pending');
    const requestId = reqRes.request?.id ?? '';

    // Random user 3 cannot review join request
    await expect(
      service.reviewJoinRequest({
        requestId,
        decision: 'approved',
        reviewerId: 3,
        isSiteAdmin: false,
      }),
    ).rejects.toMatchObject({ code: 'GROUP_FORBIDDEN', statusCode: 403 });

    // Owner 1 approves -> member 2 can now read private group detail
    await service.reviewJoinRequest({
      requestId,
      decision: 'approved',
      reviewerId: 1,
      isSiteAdmin: false,
    });
    const detail = await service.getGroupDetail('secret-club', {
      viewerUserId: 2,
      isSiteAdmin: false,
    });
    expect(detail.group.viewerRole).toBe('member');
    expect(detail.members).toHaveLength(2);

    // Owner promotes member 2 to moderator; moderator cannot kick owner
    const promoted = await service.updateMemberRole({
      groupId: 'secret-club',
      targetUserId: 2,
      role: 'moderator',
      actorUserId: 1,
      isSiteAdmin: false,
    });
    expect(promoted.role).toBe('moderator');

    await expect(
      service.kickMember({
        groupId: 'secret-club',
        targetUserId: 1,
        actorUserId: 2,
        isSiteAdmin: false,
      }),
    ).rejects.toMatchObject({ code: 'CANNOT_KICK_OWNER', statusCode: 400 });

    // Invite-only group blocks self-join
    await service.createGroup({
      id: 'invite-circle',
      name: 'Invite Circle',
      description: 'By invitation only',
      ownerId: 1,
      joinPolicy: 'invite_only',
    });
    await expect(service.joinGroup({ groupId: 'invite-circle', userId: 2 })).rejects.toMatchObject({
      code: 'GROUP_INVITE_ONLY',
      statusCode: 403,
    });
  });

  it('respects allowMemberGroupCreation setting and renders /p/groups UI with contextual actions and review queue', async () => {
    const kernel = new MoiradiKernel();
    kernel.registerPlugin(groupsPlugin, { allowMemberGroupCreation: false });
    await kernel.start();

    // Non-admin cannot create group when allowMemberGroupCreation is false
    const deniedCreate = await kernel.dispatchPluginRoute('groups', 'POST', '/', {
      query: {},
      headers: {},
      body: { id: 'photo', name: 'Photography', description: 'Shutterbugs' },
      locale: 'en-US',
      auth: { userId: 5, username: 'alice', roleSlugs: ['member'] },
    });
    expect(deniedCreate?.status).toBe(403);

    // Admin creates approval-gated group
    const adminCreate = await kernel.dispatchPluginRoute('groups', 'POST', '/', {
      query: {},
      headers: {},
      body: {
        id: 'photo',
        name: 'Photography',
        description: 'Shutterbugs',
        joinPolicy: 'approval',
      },
      locale: 'en-US',
      auth: { userId: 1, username: 'admin', roleSlugs: ['admin'] },
    });
    expect(adminCreate?.status).toBe(201);

    // Member 5 submits join request via HTTP route
    const joinReq = await kernel.dispatchPluginRoute('groups', 'POST', '/photo/join', {
      query: {},
      headers: {},
      body: { note: 'I shoot film' },
      locale: 'en-US',
      auth: { userId: 5, username: 'alice', roleSlugs: ['member'] },
    });
    expect(joinReq?.status).toBe(201);
    const reqId = (joinReq?.body as { request: { id: string } }).request.id;

    // Nav & /p/groups page: member sees no create form (disabled), admin sees create form + Approve/Reject
    const navItems = await kernel.resolveNavItems({
      userId: 5,
      username: 'alice',
      roleSlugs: ['member'],
      locale: 'zh-CN',
    });
    expect(navItems.some((item) => item.id === 'groups' && item.label === '兴趣圈子')).toBe(true);

    const memberPage = await kernel.resolvePluginPage('groups', {
      userId: 5,
      username: 'alice',
      roleSlugs: ['member'],
      locale: 'en-US',
    });
    expect(memberPage?.nodes.some((n) => n.id === 'groups-create-form')).toBe(false);

    const adminPage = await kernel.resolvePluginPage('groups', {
      userId: 1,
      username: 'admin',
      roleSlugs: ['admin'],
      locale: 'en-US',
    });
    expect(adminPage?.nodes.some((n) => n.kind === 'form' && n.id === 'groups-create-form')).toBe(
      true,
    );
    expect(
      adminPage?.nodes.some((n) => n.kind === 'action' && n.id === `group-req-approve-${reqId}`),
    ).toBe(true);
  });
});
