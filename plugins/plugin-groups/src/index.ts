import { type ScopedLocaleCatalogs, definePlugin, z } from '@moiradi/plugin-sdk';
import { MoiradiError, type SlotNode } from '@moiradi/shared';
import { GroupsService } from './service.js';
import { type GroupsStore, PluginStorageGroupsStore } from './store.js';

export const GROUPS_PLUGIN_ID = '@moiradi/plugin-groups';
export const GROUPS_SERVICE_TOKEN = 'plugin.groups.service';
export const GROUPS_STORE_TOKEN = 'plugin.groups.store';

export const GROUPS_CATALOGS: ScopedLocaleCatalogs = {
  'en-US': {
    navLabel: 'Groups',
    pageTitle: 'Member Groups & Circles',
    pageDesc: 'Discover interest circles, join member communities, and collaborate together.',
    createToggle: '+ Create Group',
    createTitle: 'Create a New Group',
    createDesc: 'Start an open, approval-gated, or invite-only community circle.',
    createSubmit: 'Create Group',
    joinBtn: 'Join Group',
    requestJoinBtn: 'Request to Join',
    leaveBtn: 'Leave Group',
    joinedBadge: 'Member ({{role}})',
    pendingBadge: 'Request Pending',
    inviteOnlyBadge: 'Invite Only',
    membersCount: '{{count}} members',
    pendingReviewBadge: 'Pending Join Request',
    pendingReviewTitle: 'Member #{{userId}} → {{group}}',
    approveBtn: 'Approve',
    rejectBtn: 'Reject',
    createdMsg: 'Group "{{name}}" created.',
    joinedMsg: 'Joined "{{name}}".',
    requestedMsg: 'Join request submitted for "{{name}}".',
    leftMsg: 'Left group.',
    reviewedMsg: 'Join request {{decision}}.',
  },
  'zh-CN': {
    navLabel: '兴趣圈子',
    pageTitle: '兴趣圈子与群组',
    pageDesc: '加入志同道合的成员圈子，参与专属话题讨论。',
    createToggle: '+ 创建圈子',
    createTitle: '创建新圈子',
    createDesc: '创建开放加入、需审核或仅限邀请的社区圈子。',
    createSubmit: '创建圈子',
    joinBtn: '加入圈子',
    requestJoinBtn: '申请加入',
    leaveBtn: '退出圈子',
    joinedBadge: '已加入（{{role}}）',
    pendingBadge: '审核中',
    inviteOnlyBadge: '仅限邀请',
    membersCount: '{{count}} 位成员',
    pendingReviewBadge: '待审核入群申请',
    pendingReviewTitle: '成员 #{{userId}} 申请加入「{{group}}」',
    approveBtn: '通过',
    rejectBtn: '拒绝',
    createdMsg: '已创建圈子「{{name}}」。',
    joinedMsg: '已加入圈子「{{name}}」。',
    requestedMsg: '已提交加入「{{name}}」的申请。',
    leftMsg: '已退出圈子。',
    reviewedMsg: '入群申请已处理（{{decision}}）。',
  },
};

export const groupsSettingsSchema = z.object({
  allowMemberGroupCreation: z.boolean().default(true),
  defaultMaxMembers: z.number().int().min(2).max(100_000).default(200),
});

export type GroupsPluginSettings = z.infer<typeof groupsSettingsSchema>;

const CreateGroupBodySchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, 'Group ID must be lowercase alphanumeric/hyphen/underscore'),
  name: z.string().min(1).max(80),
  description: z.string().min(1).max(500),
  icon: z.string().min(1).max(16).optional(),
  joinPolicy: z.enum(['open', 'approval', 'invite_only']).optional(),
  visibility: z.enum(['public', 'members_only']).optional(),
  maxMembers: z.number().int().min(2).max(100_000).optional(),
});

const JoinGroupBodySchema = z.object({
  note: z.string().max(500).optional(),
});

const ReviewRequestBodySchema = z.object({
  decision: z.enum(['approved', 'rejected']),
});

const UpdateRoleBodySchema = z.object({
  role: z.enum(['moderator', 'member']),
});

const CreatePostBodySchema = z.object({
  title: z.string().min(1).max(150),
  body: z.string().min(1).max(20_000),
});

function toErrorResponse(err: unknown) {
  if (err instanceof MoiradiError) {
    return { status: err.statusCode, body: { error: err.code, message: err.message } };
  }
  throw err;
}

export const groupsPlugin = definePlugin({
  manifest: {
    id: GROUPS_PLUGIN_ID,
    name: 'Member Groups & Circles',
    version: '0.1.0',
  },
  settingsSchema: groupsSettingsSchema,

  async register(ctx) {
    const store = ctx.services.has(GROUPS_STORE_TOKEN)
      ? ctx.services.get<GroupsStore>(GROUPS_STORE_TOKEN)
      : new PluginStorageGroupsStore(ctx.storage);

    const service = new GroupsService({
      store,
      events: ctx.events,
    });

    ctx.services.provide(GROUPS_SERVICE_TOKEN, service);

    // List all active groups
    ctx.routes.get('/', async (req) => {
      const items = await service.listGroups({
        viewerUserId: req.auth.userId,
        isSiteAdmin: req.auth.roleSlugs.includes('admin'),
      });
      return { body: { items } };
    });

    // Get group detail + members + posts (enforces members_only visibility)
    ctx.routes.get('/:id', async (req) => {
      const { id: groupId = '' } = req.params;
      try {
        const detail = await service.getGroupDetail(groupId, {
          viewerUserId: req.auth.userId,
          isSiteAdmin: req.auth.roleSlugs.includes('admin'),
        });
        return { body: detail };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    // Create a group (respects allowMemberGroupCreation setting)
    ctx.routes.post('/', { auth: 'authenticated' }, async (req) => {
      const settings = await ctx.getSettings();
      const isSiteAdmin = req.auth.roleSlugs.includes('admin');
      if (!settings.allowMemberGroupCreation && !isSiteAdmin) {
        return {
          status: 403,
          body: {
            error: 'FORBIDDEN',
            message: 'Only site administrators can create groups on this community.',
          },
        };
      }
      const parsed = CreateGroupBodySchema.safeParse(req.body);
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
        const group = await service.createGroup({
          id: data.id,
          name: data.name,
          description: data.description,
          ownerId: req.auth.userId,
          ...(data.icon !== undefined ? { icon: data.icon } : {}),
          ...(data.joinPolicy !== undefined ? { joinPolicy: data.joinPolicy } : {}),
          ...(data.visibility !== undefined ? { visibility: data.visibility } : {}),
          maxMembers: data.maxMembers ?? settings.defaultMaxMembers,
        });
        const t = ctx.i18n.createTranslator(req.locale, GROUPS_CATALOGS);
        return {
          status: 201,
          body: { ok: true, message: t('createdMsg', { name: group.name }), group },
        };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    // Join or request to join a group
    ctx.routes.post('/:id/join', { auth: 'authenticated' }, async (req) => {
      const { id: groupId = '' } = req.params;
      const parsed = JoinGroupBodySchema.safeParse(req.body ?? {});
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
        const res = await service.joinGroup({
          groupId,
          userId: req.auth.userId,
          ...(parsed.data.note !== undefined ? { note: parsed.data.note } : {}),
        });
        const t = ctx.i18n.createTranslator(req.locale, GROUPS_CATALOGS);
        const message =
          res.status === 'joined'
            ? t('joinedMsg', { name: res.group.name })
            : t('requestedMsg', { name: res.group.name });
        return {
          status: res.status === 'joined' ? 200 : 201,
          body: { ok: true, message, ...res },
        };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    // Leave a group
    ctx.routes.post('/:id/leave', { auth: 'authenticated' }, async (req) => {
      const { id: groupId = '' } = req.params;
      try {
        await service.leaveGroup({ groupId, userId: req.auth.userId });
        const t = ctx.i18n.createTranslator(req.locale, GROUPS_CATALOGS);
        return { body: { ok: true, message: t('leftMsg') } };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    // List pending join requests (group owner/mod or site admin)
    ctx.routes.get('/:id/requests', { auth: 'authenticated' }, async (req) => {
      const { id: groupId = '' } = req.params;
      try {
        const items = await service.listPendingRequestsForGroup(groupId, {
          actorUserId: req.auth.userId,
          isSiteAdmin: req.auth.roleSlugs.includes('admin'),
        });
        return { body: { items } };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    // Approve/reject join request
    ctx.routes.post('/requests/:requestId/review', { auth: 'authenticated' }, async (req) => {
      const { requestId = '' } = req.params;
      const parsed = ReviewRequestBodySchema.safeParse(req.body);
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
        const request = await service.reviewJoinRequest({
          requestId,
          decision: parsed.data.decision,
          reviewerId: req.auth.userId,
          isSiteAdmin: req.auth.roleSlugs.includes('admin'),
        });
        const t = ctx.i18n.createTranslator(req.locale, GROUPS_CATALOGS);
        return {
          body: {
            ok: true,
            message: t('reviewedMsg', { decision: parsed.data.decision }),
            request,
          },
        };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    // Update member role (group owner or site admin)
    ctx.routes.post('/:id/members/:userId/role', { auth: 'authenticated' }, async (req) => {
      const { id: groupId = '', userId: rawUserId = '' } = req.params;
      const targetUserId = Number.parseInt(rawUserId, 10);
      if (!Number.isSafeInteger(targetUserId) || targetUserId <= 0) {
        return { status: 400, body: { error: 'INVALID_USER_ID', message: 'Invalid user ID.' } };
      }
      const parsed = UpdateRoleBodySchema.safeParse(req.body);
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
        const member = await service.updateMemberRole({
          groupId,
          targetUserId,
          role: parsed.data.role,
          actorUserId: req.auth.userId,
          isSiteAdmin: req.auth.roleSlugs.includes('admin'),
        });
        return { body: { ok: true, member } };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    // Kick member (group owner/mod or site admin)
    ctx.routes.post('/:id/members/:userId/kick', { auth: 'authenticated' }, async (req) => {
      const { id: groupId = '', userId: rawUserId = '' } = req.params;
      const targetUserId = Number.parseInt(rawUserId, 10);
      if (!Number.isSafeInteger(targetUserId) || targetUserId <= 0) {
        return { status: 400, body: { error: 'INVALID_USER_ID', message: 'Invalid user ID.' } };
      }
      try {
        await service.kickMember({
          groupId,
          targetUserId,
          actorUserId: req.auth.userId,
          isSiteAdmin: req.auth.roleSlugs.includes('admin'),
        });
        return { body: { ok: true } };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    // Create a post inside a group
    ctx.routes.post('/:id/posts', { auth: 'authenticated' }, async (req) => {
      const { id: groupId = '' } = req.params;
      const parsed = CreatePostBodySchema.safeParse(req.body);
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
        const post = await service.createPost({
          groupId,
          authorId: req.auth.userId,
          title: parsed.data.title,
          body: parsed.data.body,
          isSiteAdmin: req.auth.roleSlugs.includes('admin'),
        });
        return { status: 201, body: { ok: true, post } };
      } catch (err) {
        return toErrorResponse(err);
      }
    });

    // Navigation & Groups Directory page
    ctx.nav.register({
      id: 'groups',
      href: '/p/groups',
      priority: 55,
      resolveLabel: (viewer) =>
        ctx.i18n.createTranslator(viewer.locale, GROUPS_CATALOGS)('navLabel'),
    });

    ctx.pages.register({
      slug: 'groups',
      resolve: async (viewer) => {
        const t = ctx.i18n.createTranslator(viewer.locale, GROUPS_CATALOGS);
        const settings = await ctx.getSettings();
        const isSiteAdmin = viewer.roleSlugs.includes('admin');
        const groups = await service.listGroups({
          viewerUserId: viewer.userId,
          isSiteAdmin,
        });
        const nodes: SlotNode[] = [];

        if (viewer.userId !== null && (settings.allowMemberGroupCreation || isSiteAdmin)) {
          nodes.push({
            kind: 'form',
            id: 'groups-create-form',
            title: t('createTitle'),
            description: t('createDesc'),
            collapsible: true,
            toggleLabel: t('createToggle'),
            submitLabel: t('createSubmit'),
            actionEndpoint: '/api/v1/plugins/groups',
            method: 'POST',
            tone: 'primary',
            fields: [
              {
                name: 'id',
                kind: 'text',
                label: 'Group Slug ID',
                placeholder: 'e.g. photography',
                required: true,
                maxLength: 64,
              },
              { name: 'name', kind: 'text', label: 'Group Name', required: true, maxLength: 80 },
              {
                name: 'description',
                kind: 'textarea',
                label: 'Description',
                required: true,
                rows: 2,
                maxLength: 500,
              },
              { name: 'icon', kind: 'text', label: 'Icon', defaultValue: '👥', maxLength: 16 },
              {
                name: 'joinPolicy',
                kind: 'select',
                label: 'Join Policy',
                defaultValue: 'open',
                options: [
                  { value: 'open', label: 'Open (Anyone can join)' },
                  { value: 'approval', label: 'Approval Required' },
                  { value: 'invite_only', label: 'Invite Only' },
                ],
              },
              {
                name: 'visibility',
                kind: 'select',
                label: 'Visibility',
                defaultValue: 'public',
                options: [
                  { value: 'public', label: 'Public' },
                  { value: 'members_only', label: 'Members Only' },
                ],
              },
              {
                name: 'maxMembers',
                kind: 'number',
                label: 'Max Members',
                defaultValue: settings.defaultMaxMembers,
                min: 2,
                max: 100_000,
              },
            ],
          });
        }

        if (viewer.userId !== null) {
          const manageable = await service.listManageablePendingRequests({
            actorUserId: viewer.userId,
            isSiteAdmin,
          });
          const groupNameById = new Map(groups.map((g) => [g.id, g.name]));
          for (const reqItem of manageable) {
            nodes.push(
              {
                kind: 'card',
                id: `group-req-${reqItem.id}`,
                badge: t('pendingReviewBadge'),
                title: t('pendingReviewTitle', {
                  userId: reqItem.userId,
                  group: groupNameById.get(reqItem.groupId) ?? reqItem.groupId,
                }),
                ...(reqItem.note ? { body: reqItem.note } : {}),
                tone: 'warning',
              },
              {
                kind: 'action',
                id: `group-req-approve-${reqItem.id}`,
                label: t('approveBtn'),
                actionEndpoint: `/api/v1/plugins/groups/requests/${reqItem.id}/review`,
                method: 'POST',
                payload: { decision: 'approved' },
                tone: 'success',
              },
              {
                kind: 'action',
                id: `group-req-reject-${reqItem.id}`,
                label: t('rejectBtn'),
                actionEndpoint: `/api/v1/plugins/groups/requests/${reqItem.id}/review`,
                method: 'POST',
                payload: { decision: 'rejected' },
                tone: 'error',
              },
            );
          }
        }

        for (const group of groups) {
          const badge = group.viewerRole
            ? t('joinedBadge', { role: group.viewerRole })
            : group.pendingRequest
              ? t('pendingBadge')
              : group.joinPolicy === 'invite_only'
                ? t('inviteOnlyBadge')
                : t('membersCount', { count: group.memberCount });

          nodes.push({
            kind: 'card',
            id: `group-card-${group.id}`,
            title: `${group.icon} ${group.name}`,
            body: `${group.description} · ${t('membersCount', { count: group.memberCount })}`,
            badge,
            tone: group.viewerRole ? 'success' : 'neutral',
          });

          if (viewer.userId !== null) {
            if (group.viewerRole && group.viewerRole !== 'owner') {
              nodes.push({
                kind: 'action',
                id: `group-leave-${group.id}`,
                label: t('leaveBtn'),
                actionEndpoint: `/api/v1/plugins/groups/${group.id}/leave`,
                method: 'POST',
                tone: 'neutral',
              });
            } else if (
              !group.viewerRole &&
              !group.pendingRequest &&
              group.joinPolicy !== 'invite_only'
            ) {
              nodes.push({
                kind: 'action',
                id: `group-join-${group.id}`,
                label: group.joinPolicy === 'approval' ? t('requestJoinBtn') : t('joinBtn'),
                actionEndpoint: `/api/v1/plugins/groups/${group.id}/join`,
                method: 'POST',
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

  boot(ctx) {
    ctx.logger.info('Member Groups & Circles Ring-2 plugin booted');
  },
});

export * from './service.js';
export * from './store.js';
export default groupsPlugin;
