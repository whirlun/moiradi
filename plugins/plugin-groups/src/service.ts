import { randomUUID } from 'node:crypto';
import type { EventRegistryView } from '@moiradi/plugin-sdk';
import { MoiradiError } from '@moiradi/shared';
import type {
  GroupJoinPolicy,
  GroupJoinRequestRecord,
  GroupMemberRecord,
  GroupMemberRole,
  GroupPostRecord,
  GroupRecord,
  GroupVisibility,
  GroupsStore,
} from './store.js';

export interface GroupSummaryView extends GroupRecord {
  readonly memberCount: number;
  readonly viewerRole: GroupMemberRole | null;
  readonly pendingRequest: boolean;
}

export interface GroupDetailView {
  readonly group: GroupSummaryView;
  readonly members: readonly GroupMemberRecord[];
  readonly posts: readonly GroupPostRecord[];
}

export interface CreateGroupInput {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly icon?: string;
  readonly ownerId: number;
  readonly joinPolicy?: GroupJoinPolicy;
  readonly visibility?: GroupVisibility;
  readonly maxMembers?: number;
  readonly now?: Date;
}

export class GroupsService {
  constructor(
    private readonly deps: {
      readonly store: GroupsStore;
      readonly events: EventRegistryView;
    },
  ) {}

  private async getMemberRole(
    groupId: string,
    userId: number | null,
  ): Promise<GroupMemberRole | null> {
    if (userId === null) {
      return null;
    }
    const members = await this.deps.store.listMembers(groupId);
    return members.find((m) => m.userId === userId)?.role ?? null;
  }

  private async requireGroupManager(
    groupId: string,
    actorUserId: number,
    isSiteAdmin: boolean,
    ownerOnly = false,
  ): Promise<GroupMemberRole | 'site_admin'> {
    if (isSiteAdmin) {
      return 'site_admin';
    }
    const role = await this.getMemberRole(groupId, actorUserId);
    if (role === 'owner') {
      return 'owner';
    }
    if (!ownerOnly && role === 'moderator') {
      return 'moderator';
    }
    throw new MoiradiError(
      'GROUP_FORBIDDEN',
      ownerOnly
        ? 'Only the group owner or a site administrator can perform this action.'
        : 'Only group moderators, the owner, or a site administrator can perform this action.',
      403,
    );
  }

  async createGroup(input: CreateGroupInput): Promise<GroupRecord> {
    const now = input.now ?? new Date();
    const existing = await this.deps.store.getGroup(input.id);
    if (existing) {
      throw new MoiradiError('GROUP_ALREADY_EXISTS', `Group "${input.id}" already exists.`, 409);
    }

    const nowIso = now.toISOString();
    const group: GroupRecord = {
      id: input.id,
      name: input.name,
      description: input.description,
      icon: input.icon ?? '👥',
      ownerId: input.ownerId,
      joinPolicy: input.joinPolicy ?? 'open',
      visibility: input.visibility ?? 'public',
      maxMembers: input.maxMembers ?? 200,
      isActive: true,
      createdAt: nowIso,
    };

    await this.deps.store.saveGroup(group);
    await this.deps.store.saveMembers(group.id, [
      {
        groupId: group.id,
        userId: input.ownerId,
        role: 'owner',
        joinedAt: nowIso,
      },
    ]);
    await this.deps.events.emit('groups.created', {
      groupId: group.id,
      ownerId: group.ownerId,
    });
    return group;
  }

  async listGroups(viewer: {
    readonly viewerUserId: number | null;
    readonly isSiteAdmin?: boolean;
  }): Promise<readonly GroupSummaryView[]> {
    const [groups, allRequests] = await Promise.all([
      this.deps.store.listGroups(),
      this.deps.store.listJoinRequests(),
    ]);
    const active = groups.filter((g) => g.isActive);
    const pendingByGroup = new Set(
      viewer.viewerUserId !== null
        ? allRequests
            .filter((r) => r.userId === viewer.viewerUserId && r.status === 'pending')
            .map((r) => r.groupId)
        : [],
    );

    const summaries: GroupSummaryView[] = [];
    for (const group of active) {
      const members = await this.deps.store.listMembers(group.id);
      const viewerRole =
        viewer.viewerUserId !== null
          ? (members.find((m) => m.userId === viewer.viewerUserId)?.role ?? null)
          : null;
      summaries.push({
        ...group,
        memberCount: members.length,
        viewerRole,
        pendingRequest: pendingByGroup.has(group.id),
      });
    }
    return summaries;
  }

  async getGroupDetail(
    groupId: string,
    viewer: { readonly viewerUserId: number | null; readonly isSiteAdmin: boolean },
  ): Promise<GroupDetailView> {
    const group = await this.deps.store.getGroup(groupId);
    if (!group || !group.isActive) {
      throw new MoiradiError('GROUP_NOT_FOUND', `Group "${groupId}" not found.`, 404);
    }

    const [members, allRequests] = await Promise.all([
      this.deps.store.listMembers(groupId),
      this.deps.store.listJoinRequests(),
    ]);
    const viewerRole =
      viewer.viewerUserId !== null
        ? (members.find((m) => m.userId === viewer.viewerUserId)?.role ?? null)
        : null;

    if (group.visibility === 'members_only' && viewerRole === null && !viewer.isSiteAdmin) {
      throw new MoiradiError(
        'GROUP_MEMBERS_ONLY',
        `Group "${group.name}" is visible to members only.`,
        403,
      );
    }

    const posts = await this.deps.store.listPosts(groupId);
    const pendingRequest =
      viewer.viewerUserId !== null &&
      allRequests.some(
        (r) => r.groupId === groupId && r.userId === viewer.viewerUserId && r.status === 'pending',
      );

    return {
      group: {
        ...group,
        memberCount: members.length,
        viewerRole,
        pendingRequest,
      },
      members,
      posts,
    };
  }

  async joinGroup(input: {
    readonly groupId: string;
    readonly userId: number;
    readonly note?: string;
    readonly now?: Date;
  }): Promise<{
    readonly status: 'joined' | 'pending';
    readonly group: GroupRecord;
    readonly request: GroupJoinRequestRecord | null;
  }> {
    const now = input.now ?? new Date();
    const group = await this.deps.store.getGroup(input.groupId);
    if (!group || !group.isActive) {
      throw new MoiradiError('GROUP_NOT_FOUND', `Group "${input.groupId}" not found.`, 404);
    }

    const members = [...(await this.deps.store.listMembers(group.id))];
    if (members.some((m) => m.userId === input.userId)) {
      throw new MoiradiError(
        'ALREADY_GROUP_MEMBER',
        `You are already a member of "${group.name}".`,
        409,
      );
    }

    if (group.joinPolicy === 'invite_only') {
      throw new MoiradiError('GROUP_INVITE_ONLY', `Group "${group.name}" is invite-only.`, 403);
    }

    if (members.length >= group.maxMembers) {
      throw new MoiradiError(
        'GROUP_FULL',
        `Group "${group.name}" has reached its member limit.`,
        409,
      );
    }

    if (group.joinPolicy === 'open') {
      members.push({
        groupId: group.id,
        userId: input.userId,
        role: 'member',
        joinedAt: now.toISOString(),
      });
      await this.deps.store.saveMembers(group.id, members);
      await this.deps.events.emit('groups.member.joined', {
        groupId: group.id,
        userId: input.userId,
      });
      return { status: 'joined', group, request: null };
    }

    const requests = [...(await this.deps.store.listJoinRequests())];
    if (
      requests.some(
        (r) => r.groupId === group.id && r.userId === input.userId && r.status === 'pending',
      )
    ) {
      throw new MoiradiError(
        'JOIN_REQUEST_PENDING',
        `You already have a pending join request for "${group.name}".`,
        409,
      );
    }

    const request: GroupJoinRequestRecord = {
      id: randomUUID(),
      groupId: group.id,
      userId: input.userId,
      status: 'pending',
      note: (input.note ?? '').trim().slice(0, 500),
      createdAt: now.toISOString(),
      reviewedBy: null,
      reviewedAt: null,
    };
    requests.push(request);
    await this.deps.store.saveJoinRequests(requests);
    await this.deps.events.emit('groups.join_requested', {
      requestId: request.id,
      groupId: group.id,
      userId: input.userId,
    });
    return { status: 'pending', group, request };
  }

  async leaveGroup(input: { readonly groupId: string; readonly userId: number }): Promise<void> {
    const group = await this.deps.store.getGroup(input.groupId);
    if (!group) {
      throw new MoiradiError('GROUP_NOT_FOUND', `Group "${input.groupId}" not found.`, 404);
    }
    const members = [...(await this.deps.store.listMembers(group.id))];
    const target = members.find((m) => m.userId === input.userId);
    if (!target) {
      throw new MoiradiError('NOT_A_MEMBER', 'You are not a member of this group.', 404);
    }
    if (target.role === 'owner' && members.length > 1) {
      throw new MoiradiError(
        'OWNER_CANNOT_LEAVE',
        'Group owner cannot leave while other members remain.',
        400,
      );
    }
    const next = members.filter((m) => m.userId !== input.userId);
    await this.deps.store.saveMembers(group.id, next);
    await this.deps.events.emit('groups.member.left', {
      groupId: group.id,
      userId: input.userId,
    });
  }

  async listPendingRequestsForGroup(
    groupId: string,
    actor: { readonly actorUserId: number; readonly isSiteAdmin: boolean },
  ): Promise<readonly GroupJoinRequestRecord[]> {
    await this.requireGroupManager(groupId, actor.actorUserId, actor.isSiteAdmin, false);
    const all = await this.deps.store.listJoinRequests();
    return all.filter((r) => r.groupId === groupId && r.status === 'pending');
  }

  async listManageablePendingRequests(actor: {
    readonly actorUserId: number;
    readonly isSiteAdmin: boolean;
  }): Promise<readonly GroupJoinRequestRecord[]> {
    const all = await this.deps.store.listJoinRequests();
    const pending = all.filter((r) => r.status === 'pending');
    if (actor.isSiteAdmin) {
      return pending;
    }
    const manageable: GroupJoinRequestRecord[] = [];
    for (const req of pending) {
      const role = await this.getMemberRole(req.groupId, actor.actorUserId);
      if (role === 'owner' || role === 'moderator') {
        manageable.push(req);
      }
    }
    return manageable;
  }

  async reviewJoinRequest(input: {
    readonly requestId: string;
    readonly decision: 'approved' | 'rejected';
    readonly reviewerId: number;
    readonly isSiteAdmin: boolean;
    readonly now?: Date;
  }): Promise<GroupJoinRequestRecord> {
    const now = input.now ?? new Date();
    const requests = [...(await this.deps.store.listJoinRequests())];
    const idx = requests.findIndex((r) => r.id === input.requestId);
    const existing = idx >= 0 ? requests[idx] : undefined;
    if (!existing) {
      throw new MoiradiError('JOIN_REQUEST_NOT_FOUND', 'Join request not found.', 404);
    }
    if (existing.status !== 'pending') {
      throw new MoiradiError(
        'JOIN_REQUEST_ALREADY_REVIEWED',
        `Join request has already been ${existing.status}.`,
        409,
      );
    }

    await this.requireGroupManager(existing.groupId, input.reviewerId, input.isSiteAdmin, false);

    if (input.decision === 'approved') {
      const group = await this.deps.store.getGroup(existing.groupId);
      if (!group) {
        throw new MoiradiError('GROUP_NOT_FOUND', 'Group not found.', 404);
      }
      const members = [...(await this.deps.store.listMembers(group.id))];
      if (!members.some((m) => m.userId === existing.userId)) {
        if (members.length >= group.maxMembers) {
          throw new MoiradiError('GROUP_FULL', 'Group has reached its member limit.', 409);
        }
        members.push({
          groupId: group.id,
          userId: existing.userId,
          role: 'member',
          joinedAt: now.toISOString(),
        });
        await this.deps.store.saveMembers(group.id, members);
        await this.deps.events.emit('groups.member.joined', {
          groupId: group.id,
          userId: existing.userId,
        });
      }
    }

    const updated: GroupJoinRequestRecord = {
      ...existing,
      status: input.decision,
      reviewedBy: input.reviewerId,
      reviewedAt: now.toISOString(),
    };
    requests[idx] = updated;
    await this.deps.store.saveJoinRequests(requests);
    return updated;
  }

  async updateMemberRole(input: {
    readonly groupId: string;
    readonly targetUserId: number;
    readonly role: 'moderator' | 'member';
    readonly actorUserId: number;
    readonly isSiteAdmin: boolean;
  }): Promise<GroupMemberRecord> {
    await this.requireGroupManager(input.groupId, input.actorUserId, input.isSiteAdmin, true);
    const members = [...(await this.deps.store.listMembers(input.groupId))];
    const idx = members.findIndex((m) => m.userId === input.targetUserId);
    const target = idx >= 0 ? members[idx] : undefined;
    if (!target) {
      throw new MoiradiError('MEMBER_NOT_FOUND', 'Target user is not a member of this group.', 404);
    }
    if (target.role === 'owner') {
      throw new MoiradiError('CANNOT_DEMOTE_OWNER', 'Cannot change the group owner role.', 400);
    }
    const updated: GroupMemberRecord = { ...target, role: input.role };
    members[idx] = updated;
    await this.deps.store.saveMembers(input.groupId, members);
    return updated;
  }

  async kickMember(input: {
    readonly groupId: string;
    readonly targetUserId: number;
    readonly actorUserId: number;
    readonly isSiteAdmin: boolean;
  }): Promise<void> {
    const actorRole = await this.requireGroupManager(
      input.groupId,
      input.actorUserId,
      input.isSiteAdmin,
      false,
    );
    const members = [...(await this.deps.store.listMembers(input.groupId))];
    const target = members.find((m) => m.userId === input.targetUserId);
    if (!target) {
      throw new MoiradiError('MEMBER_NOT_FOUND', 'Target user is not a member of this group.', 404);
    }
    if (target.role === 'owner') {
      throw new MoiradiError('CANNOT_KICK_OWNER', 'Cannot remove the group owner.', 400);
    }
    if (actorRole === 'moderator' && target.role === 'moderator') {
      throw new MoiradiError('GROUP_FORBIDDEN', 'Moderators cannot remove other moderators.', 403);
    }
    await this.deps.store.saveMembers(
      input.groupId,
      members.filter((m) => m.userId !== input.targetUserId),
    );
    await this.deps.events.emit('groups.member.kicked', {
      groupId: input.groupId,
      userId: input.targetUserId,
      actorUserId: input.actorUserId,
    });
  }

  async createPost(input: {
    readonly groupId: string;
    readonly authorId: number;
    readonly title: string;
    readonly body: string;
    readonly isSiteAdmin: boolean;
    readonly now?: Date;
  }): Promise<GroupPostRecord> {
    const now = input.now ?? new Date();
    const group = await this.deps.store.getGroup(input.groupId);
    if (!group || !group.isActive) {
      throw new MoiradiError('GROUP_NOT_FOUND', `Group "${input.groupId}" not found.`, 404);
    }
    const role = await this.getMemberRole(group.id, input.authorId);
    if (role === null && !input.isSiteAdmin) {
      throw new MoiradiError(
        'GROUP_MEMBERS_ONLY',
        'Join this group before posting to its discussion board.',
        403,
      );
    }
    const posts = [...(await this.deps.store.listPosts(group.id))];
    const post: GroupPostRecord = {
      id: randomUUID(),
      groupId: group.id,
      authorId: input.authorId,
      title: input.title.trim(),
      body: input.body.trim(),
      isPinned: false,
      createdAt: now.toISOString(),
    };
    posts.unshift(post);
    await this.deps.store.savePosts(group.id, posts);
    await this.deps.events.emit('groups.post.created', {
      groupId: group.id,
      postId: post.id,
      authorId: input.authorId,
    });
    return post;
  }
}
