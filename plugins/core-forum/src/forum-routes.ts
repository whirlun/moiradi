import type { AttachmentRecord, PublicUserProfile, UserProfileStore } from '@moiradi/db';
import {
  type PluginContext,
  type PluginRouteRequest,
  type PluginRouteResponse,
  z,
} from '@moiradi/plugin-sdk';
import { type ResolvedAttachment, bbcodeToMarkdown, renderContent } from '@moiradi/shared';
import { ForumError, type ForumService } from './service.js';

export interface PostAttachmentServiceView {
  listByEntity(entityType: string, entityId: number): Promise<readonly AttachmentRecord[]>;
  toResolvedAttachment(record: AttachmentRecord, viewerId: number | null): ResolvedAttachment;
}

const positiveInt = z.coerce.number().int().positive();

const paginationQuerySchema = z.object({
  page: positiveInt.optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const forumIdParamsSchema = z.object({ forumId: positiveInt });
const threadIdParamsSchema = z.object({ threadId: positiveInt });
const postIdParamsSchema = z.object({ postId: positiveInt });

const threadDetailQuerySchema = paginationQuerySchema.extend({
  countView: z.enum(['true', 'false', '1', '0']).optional(),
});

const guideQuerySchema = paginationQuerySchema.extend({
  tab: z.enum(['latest', 'hot', 'featured']).default('latest'),
});

const createThreadBodySchema = z.object({
  subject: z.string().min(1).max(255),
  contentRaw: z.string().min(1).max(100_000),
  contentFormat: z.enum(['markdown', 'bbcode']).default('markdown'),
  threadKind: z.string().max(64).optional(),
  isAnonymous: z.boolean().optional(),
  showSignature: z.boolean().optional(),
  tagIds: z.array(z.number().int().positive()).max(20).optional(),
});

const createReplyBodySchema = z.object({
  subject: z.string().max(255).optional(),
  contentRaw: z.string().min(1).max(100_000),
  contentFormat: z.enum(['markdown', 'bbcode']).default('markdown'),
  isAnonymous: z.boolean().optional(),
  showSignature: z.boolean().optional(),
});

const editPostBodySchema = z.object({
  subject: z.string().max(255).optional(),
  contentRaw: z.string().min(1).max(100_000),
  contentFormat: z.enum(['markdown', 'bbcode']).optional(),
});

const moderateThreadBodySchema = z.object({
  pinScope: z.enum(['none', 'forum', 'category', 'global']).optional(),
  isFeatured: z.boolean().optional(),
  isLocked: z.boolean().optional(),
  status: z.enum(['published', 'pending_review', 'draft', 'hidden', 'deleted']).optional(),
  targetForumId: z.number().int().positive().optional(),
});

const reactionBodySchema = z.object({
  reaction: z.string().min(1).max(32),
});

const bookmarkBodySchema = z
  .object({
    note: z.string().max(255).optional(),
  })
  .optional();

const contentPreviewBodySchema = z.object({
  contentRaw: z.string().max(100_000),
  contentFormat: z.enum(['markdown', 'bbcode']).default('markdown'),
});

const contentConvertBodySchema = z.object({
  contentRaw: z.string().max(100_000),
});

export function toAuthorSummary(profile: PublicUserProfile | undefined) {
  if (!profile) return null;
  return {
    id: profile.id,
    username: profile.username,
    displayName: profile.displayName,
    avatarUrl: profile.avatarUrl,
    roleSlugs: profile.roleSlugs,
    signatureRaw: profile.signatureRaw,
  };
}

export function isModeratorRole(req: PluginRouteRequest): boolean {
  const roles = req.auth.roleSlugs;
  return (
    roles.includes('admin') || roles.includes('super_moderator') || roles.includes('moderator')
  );
}

function mapForumError(err: unknown): PluginRouteResponse {
  if (err instanceof ForumError) {
    const status =
      err.code === 'FORUM_NOT_FOUND' ||
      err.code === 'THREAD_NOT_FOUND' ||
      err.code === 'POST_NOT_FOUND'
        ? 404
        : err.code === 'FORBIDDEN' || err.code === 'THREAD_LOCKED'
          ? 403
          : err.code === 'CONTENT_BLOCKED'
            ? 422
            : 400;
    return {
      status,
      body: {
        error: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    };
  }
  throw err;
}

function validationError(message: string): PluginRouteResponse {
  return { status: 400, body: { error: 'VALIDATION_ERROR', message } };
}

function unauthenticated(): PluginRouteResponse {
  return { status: 401, body: { error: 'UNAUTHENTICATED', message: 'Authentication required.' } };
}

export function registerForumRoutes(
  ctx: PluginContext,
  deps: {
    readonly forumService: ForumService | undefined;
    readonly userProfileStore: UserProfileStore | undefined;
    readonly getAttachmentService: () => PostAttachmentServiceView | undefined;
  },
): void {
  const { forumService, userProfileStore, getAttachmentService } = deps;

  // ---------- Content Preview & BBCode Conversion API ----------
  ctx.routes.post('/content/preview', async (req) => {
    if (req.auth.userId === null) return unauthenticated();
    const parsed = contentPreviewBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return validationError(parsed.error.issues[0]?.message ?? 'Invalid preview body');
    }
    const { html } = renderContent({
      raw: parsed.data.contentRaw,
      format: parsed.data.contentFormat,
      canViewHidden: () => true,
    });
    return { status: 200, body: { html } };
  });

  ctx.routes.post('/content/convert', async (req) => {
    if (req.auth.userId === null) return unauthenticated();
    const parsed = contentConvertBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return validationError(parsed.error.issues[0]?.message ?? 'Invalid convert body');
    }
    const markdown = bbcodeToMarkdown(parsed.data.contentRaw);
    return { status: 200, body: { markdown } };
  });

  // ---------- Guide & Bookmarks API ----------
  if (userProfileStore) {
    ctx.routes.get('/guide', async (req) => {
      const parsed = guideQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return validationError(parsed.error.issues[0]?.message ?? 'Invalid guide query');
      }
      const page = parsed.data.page ?? 1;
      const pageSize = parsed.data.pageSize ?? 20;
      const res = await userProfileStore.listGuideThreads(parsed.data.tab, page, pageSize);
      const authorIds = res.items.map((t) => t.authorId).filter((id): id is number => id !== null);
      const profiles = await userProfileStore.findPublicProfilesByIds(authorIds);
      return {
        status: 200,
        body: {
          tab: parsed.data.tab,
          ...res,
          items: res.items.map((t) => ({
            ...t,
            author: t.authorId !== null ? toAuthorSummary(profiles.get(t.authorId)) : null,
          })),
        },
      };
    });

    ctx.routes.get('/bookmarks', async (req) => {
      if (req.auth.userId === null) return unauthenticated();
      const parsed = paginationQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return validationError(parsed.error.issues[0]?.message ?? 'Invalid query');
      }
      const page = parsed.data.page ?? 1;
      const pageSize = parsed.data.pageSize ?? 20;
      const res = await userProfileStore.listBookmarkedThreads(req.auth.userId, page, pageSize);
      const authorIds = res.items.map((t) => t.authorId).filter((id): id is number => id !== null);
      const profiles = await userProfileStore.findPublicProfilesByIds(authorIds);
      return {
        status: 200,
        body: {
          ...res,
          items: res.items.map((t) => ({
            ...t,
            author: t.authorId !== null ? toAuthorSummary(profiles.get(t.authorId)) : null,
          })),
        },
      };
    });
  }

  // ---------- Core Forum / Thread / Post API ----------
  if (!forumService) return;

  ctx.routes.get('/forums', async () => ({
    status: 200,
    body: { forums: await forumService.getForumTree() },
  }));

  ctx.routes.get('/forums/:forumId/threads', async (req) => {
    const parsedParams = forumIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid forum id');
    }
    const parsedQuery = paginationQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return validationError(parsedQuery.error.issues[0]?.message ?? 'Invalid query');
    }
    const res = await forumService.listThreads({
      forumId: parsedParams.data.forumId,
      ...(parsedQuery.data.page !== undefined ? { page: parsedQuery.data.page } : {}),
      ...(parsedQuery.data.pageSize !== undefined ? { pageSize: parsedQuery.data.pageSize } : {}),
    });
    if (!userProfileStore || res.items.length === 0) {
      return { status: 200, body: res };
    }
    const authorIds = res.items.map((t) => t.authorId).filter((id): id is number => id !== null);
    const profiles = await userProfileStore.findPublicProfilesByIds(authorIds);
    return {
      status: 200,
      body: {
        ...res,
        items: res.items.map((t) => ({
          ...t,
          author: t.authorId !== null ? toAuthorSummary(profiles.get(t.authorId)) : null,
        })),
      },
    };
  });

  ctx.routes.post('/forums/:forumId/threads', async (req) => {
    if (req.auth.userId === null) return unauthenticated();
    const parsedParams = forumIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid forum id');
    }
    const parsedBody = createThreadBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return validationError(parsedBody.error.issues[0]?.message ?? 'Invalid thread payload');
    }
    try {
      const result = await forumService.createThread({
        forumId: parsedParams.data.forumId,
        actor: {
          userId: req.auth.userId,
          isModerator: isModeratorRole(req),
          ...(req.ip !== undefined ? { ip: req.ip } : {}),
        },
        subject: parsedBody.data.subject,
        contentRaw: parsedBody.data.contentRaw,
        contentFormat: parsedBody.data.contentFormat,
        ...(parsedBody.data.threadKind !== undefined
          ? { threadKind: parsedBody.data.threadKind }
          : {}),
        ...(parsedBody.data.isAnonymous !== undefined
          ? { isAnonymous: parsedBody.data.isAnonymous }
          : {}),
        ...(parsedBody.data.showSignature !== undefined
          ? { showSignature: parsedBody.data.showSignature }
          : {}),
        ...(parsedBody.data.tagIds !== undefined ? { tagIds: parsedBody.data.tagIds } : {}),
      });
      return { status: 201, body: result };
    } catch (err) {
      return mapForumError(err);
    }
  });

  ctx.routes.get('/threads/:threadId', async (req) => {
    const parsedParams = threadIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid thread id');
    }
    const parsedQuery = threadDetailQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return validationError(parsedQuery.error.issues[0]?.message ?? 'Invalid query');
    }
    try {
      const shouldIncrementViews =
        parsedQuery.data.countView !== 'false' && parsedQuery.data.countView !== '0';
      const { thread, tags } = await forumService.getThread(parsedParams.data.threadId, {
        incrementViews: shouldIncrementViews,
      });
      const viewerId = req.auth.userId;
      const viewerMod = isModeratorRole(req);
      const canViewPending = viewerMod || (viewerId !== null && thread.authorId === viewerId);
      const postsPage = await forumService.listPosts({
        threadId: parsedParams.data.threadId,
        ...(canViewPending ? { includeHidden: true } : {}),
        ...(parsedQuery.data.page !== undefined ? { page: parsedQuery.data.page } : {}),
        ...(parsedQuery.data.pageSize !== undefined ? { pageSize: parsedQuery.data.pageSize } : {}),
      });

      const attachmentService = getAttachmentService();
      const renderedPosts = await Promise.all(
        postsPage.items.map(async (post) => {
          const attached = attachmentService
            ? await attachmentService.listByEntity('post', post.id)
            : [];
          const byId = new Map(attached.map((a) => [a.id, a]));
          return forumService.renderPostForViewer(post, {
            userId: viewerId,
            isModerator: viewerMod,
            ...(attachmentService
              ? {
                  resolveAttachment: (aid) => {
                    const rec = byId.get(aid);
                    return rec ? attachmentService.toResolvedAttachment(rec, viewerId) : null;
                  },
                }
              : {}),
          });
        }),
      );

      if (!userProfileStore) {
        return {
          status: 200,
          body: {
            thread,
            tags,
            posts: {
              items: renderedPosts,
              total: postsPage.total,
              page: postsPage.page,
              pageSize: postsPage.pageSize,
            },
          },
        };
      }

      const authorIds = [
        ...(thread.authorId !== null ? [thread.authorId] : []),
        ...renderedPosts
          .map((entry) => entry.post.authorId)
          .filter((id): id is number => id !== null),
      ];
      const profiles = await userProfileStore.findPublicProfilesByIds(authorIds);

      return {
        status: 200,
        body: {
          thread: {
            ...thread,
            author:
              thread.authorId !== null ? toAuthorSummary(profiles.get(thread.authorId)) : null,
          },
          tags,
          posts: {
            items: renderedPosts.map((entry) => ({
              ...entry,
              post: {
                ...entry.post,
                author:
                  entry.post.authorId !== null
                    ? toAuthorSummary(profiles.get(entry.post.authorId))
                    : null,
              },
            })),
            total: postsPage.total,
            page: postsPage.page,
            pageSize: postsPage.pageSize,
          },
        },
      };
    } catch (err) {
      return mapForumError(err);
    }
  });

  ctx.routes.post('/threads/:threadId/replies', async (req) => {
    if (req.auth.userId === null) return unauthenticated();
    const parsedParams = threadIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid thread id');
    }
    const parsedBody = createReplyBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return validationError(parsedBody.error.issues[0]?.message ?? 'Invalid reply payload');
    }
    try {
      const post = await forumService.createReply({
        threadId: parsedParams.data.threadId,
        actor: {
          userId: req.auth.userId,
          isModerator: isModeratorRole(req),
          ...(req.ip !== undefined ? { ip: req.ip } : {}),
        },
        contentRaw: parsedBody.data.contentRaw,
        contentFormat: parsedBody.data.contentFormat,
        ...(parsedBody.data.subject !== undefined ? { subject: parsedBody.data.subject } : {}),
        ...(parsedBody.data.isAnonymous !== undefined
          ? { isAnonymous: parsedBody.data.isAnonymous }
          : {}),
        ...(parsedBody.data.showSignature !== undefined
          ? { showSignature: parsedBody.data.showSignature }
          : {}),
      });
      return { status: 201, body: { post } };
    } catch (err) {
      return mapForumError(err);
    }
  });

  ctx.routes.patch('/threads/:threadId/moderate', async (req) => {
    if (req.auth.userId === null) return unauthenticated();
    const parsedParams = threadIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid thread id');
    }
    const parsedBody = moderateThreadBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return validationError(parsedBody.error.issues[0]?.message ?? 'Invalid moderation payload');
    }
    try {
      const thread = await forumService.moderateThread({
        threadId: parsedParams.data.threadId,
        actor: { userId: req.auth.userId, isModerator: isModeratorRole(req) },
        ...(parsedBody.data.pinScope !== undefined ? { pinScope: parsedBody.data.pinScope } : {}),
        ...(parsedBody.data.isFeatured !== undefined
          ? { isFeatured: parsedBody.data.isFeatured }
          : {}),
        ...(parsedBody.data.isLocked !== undefined ? { isLocked: parsedBody.data.isLocked } : {}),
        ...(parsedBody.data.status !== undefined ? { status: parsedBody.data.status } : {}),
        ...(parsedBody.data.targetForumId !== undefined
          ? { targetForumId: parsedBody.data.targetForumId }
          : {}),
      });
      return { status: 200, body: { thread } };
    } catch (err) {
      return mapForumError(err);
    }
  });

  ctx.routes.delete('/threads/:threadId', async (req) => {
    if (req.auth.userId === null) return unauthenticated();
    const parsedParams = threadIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid thread id');
    }
    try {
      const deleted = await forumService.deleteThread(parsedParams.data.threadId, {
        userId: req.auth.userId,
        isModerator: isModeratorRole(req),
      });
      return { status: 200, body: { ok: true, forumId: deleted.forumId } };
    } catch (err) {
      return mapForumError(err);
    }
  });

  ctx.routes.patch('/posts/:postId', async (req) => {
    if (req.auth.userId === null) return unauthenticated();
    const parsedParams = postIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid post id');
    }
    const parsedBody = editPostBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return validationError(parsedBody.error.issues[0]?.message ?? 'Invalid post payload');
    }
    try {
      const post = await forumService.editPost({
        postId: parsedParams.data.postId,
        actor: { userId: req.auth.userId, isModerator: isModeratorRole(req) },
        contentRaw: parsedBody.data.contentRaw,
        ...(parsedBody.data.subject !== undefined ? { subject: parsedBody.data.subject } : {}),
        ...(parsedBody.data.contentFormat !== undefined
          ? { contentFormat: parsedBody.data.contentFormat }
          : {}),
      });
      return { status: 200, body: { post } };
    } catch (err) {
      return mapForumError(err);
    }
  });

  ctx.routes.delete('/posts/:postId', async (req) => {
    if (req.auth.userId === null) return unauthenticated();
    const parsedParams = postIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid post id');
    }
    try {
      await forumService.deletePost(parsedParams.data.postId, {
        userId: req.auth.userId,
        isModerator: isModeratorRole(req),
      });
      return { status: 200, body: { ok: true } };
    } catch (err) {
      return mapForumError(err);
    }
  });

  ctx.routes.post('/posts/:postId/reactions', async (req) => {
    if (req.auth.userId === null) return unauthenticated();
    const parsedParams = postIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid post id');
    }
    const parsedBody = reactionBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return validationError(parsedBody.error.issues[0]?.message ?? 'Invalid reaction payload');
    }
    try {
      const res = await forumService.toggleReaction(
        { userId: req.auth.userId },
        'post',
        parsedParams.data.postId,
        parsedBody.data.reaction,
      );
      return { status: 200, body: res };
    } catch (err) {
      return mapForumError(err);
    }
  });

  ctx.routes.post('/threads/:threadId/bookmark', async (req) => {
    if (req.auth.userId === null) return unauthenticated();
    const parsedParams = threadIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return validationError(parsedParams.error.issues[0]?.message ?? 'Invalid thread id');
    }
    const parsedBody = bookmarkBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return validationError(parsedBody.error.issues[0]?.message ?? 'Invalid bookmark payload');
    }
    const res = await forumService.toggleBookmark(
      { userId: req.auth.userId },
      'thread',
      parsedParams.data.threadId,
      parsedBody.data?.note,
    );
    return { status: 200, body: res };
  });
}
