import type {
  ForumRecord,
  ForumStore,
  ListPostsOptions,
  ListThreadsOptions,
  PaginatedResult,
  PostRecord,
  TagRecord,
  ThreadPinScope,
  ThreadRecord,
  ThreadStatus,
} from '@moiradi/db';
import type { EventRegistryView, HookRegistryView } from '@moiradi/plugin-sdk';
import {
  type ContentFormat,
  type ResolvedAttachment,
  applyContentFilters,
  renderContent,
} from '@moiradi/shared';

export type ForumErrorCode =
  | 'FORUM_NOT_FOUND'
  | 'FORUM_NOT_POSTABLE'
  | 'THREAD_NOT_FOUND'
  | 'THREAD_LOCKED'
  | 'POST_NOT_FOUND'
  | 'FORBIDDEN'
  | 'VALIDATION_ERROR'
  | 'CONTENT_BLOCKED';

export class ForumError extends Error {
  readonly code: ForumErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: ForumErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ForumError';
    this.code = code;
    if (details) {
      this.details = details;
    }
  }
}

export interface ForumTreeNode {
  readonly forum: ForumRecord;
  readonly children: readonly ForumTreeNode[];
}

export interface ForumActor {
  readonly userId: number;
  readonly isModerator?: boolean;
  readonly ip?: string;
}

export interface ForumViewer {
  readonly userId: number | null;
  readonly isModerator?: boolean;
  readonly resolveAttachment?: (attachmentId: number) => ResolvedAttachment | null;
}

export interface CreateThreadRequest {
  readonly forumId: number;
  readonly actor: ForumActor;
  readonly subject: string;
  readonly contentRaw: string;
  readonly contentFormat?: ContentFormat;
  readonly threadKind?: string;
  readonly isAnonymous?: boolean;
  readonly showSignature?: boolean;
  readonly tagIds?: readonly number[];
}

export interface CreateReplyRequest {
  readonly threadId: number;
  readonly actor: ForumActor;
  readonly subject?: string;
  readonly contentRaw: string;
  readonly contentFormat?: ContentFormat;
  readonly isAnonymous?: boolean;
  readonly showSignature?: boolean;
}

export interface EditPostRequest {
  readonly postId: number;
  readonly actor: ForumActor;
  readonly subject?: string;
  readonly contentRaw: string;
  readonly contentFormat?: ContentFormat;
}

export interface ModerateThreadRequest {
  readonly threadId: number;
  readonly actor: ForumActor;
  readonly pinScope?: ThreadPinScope;
  readonly isFeatured?: boolean;
  readonly isLocked?: boolean;
  readonly status?: ThreadStatus;
  readonly targetForumId?: number;
}

export interface RenderedPost {
  readonly post: PostRecord;
  readonly html: string;
}

export interface ForumServiceDeps {
  readonly store: ForumStore;
  readonly events?: EventRegistryView;
  readonly hooks?: HookRegistryView;
  readonly clock?: () => Date;
}

export interface PostBeforeSavePayload {
  readonly subject: string;
  readonly contentRaw: string;
  readonly contentFormat: ContentFormat;
  /** Optional veto flag set by a `forum.post.beforeSave` hook handler to reject the post. */
  readonly blocked?: boolean;
  readonly blockReason?: string;
}

export const FORUM_EVENTS = {
  THREAD_CREATED: 'forum.thread.created',
  POST_CREATED: 'forum.post.created',
  POST_EDITED: 'forum.post.edited',
  POST_DELETED: 'forum.post.deleted',
  THREAD_MODERATED: 'forum.thread.moderated',
  THREAD_DELETED: 'forum.thread.deleted',
  THREAD_RESTORED: 'forum.thread.restored',
} as const;

export const FORUM_HOOKS = {
  POST_BEFORE_SAVE: 'forum.post.beforeSave',
  POST_AFTER_RENDER: 'forum.post.afterRender',
  HIDE_CAN_VIEW: 'forum.hide.canView',
  THREAD_BEFORE_DELETE: 'forum.thread.beforeDelete',
  POST_BEFORE_DELETE: 'forum.post.beforeDelete',
} as const;

export interface ForumDeleteGuardState {
  readonly allowed: boolean;
  readonly reason?: string;
}

export interface HideCanViewState {
  readonly allowed: boolean;
  readonly handled: boolean;
}

export interface HideCanViewContext {
  readonly post: PostRecord;
  readonly viewer: ForumViewer;
  readonly requirement: string;
}

const HIDE_TAG_REQUIREMENT_RE = /\[hide(?:=([^\]]+))?\]/gi;
const HIDE_EXPIRE_RE = /^d(\d+)(?:,(.*))?$/i;

export function buildForumTree(forums: readonly ForumRecord[]): readonly ForumTreeNode[] {
  const byParent = new Map<number | null, ForumRecord[]>();
  for (const forum of forums) {
    const key = forum.parentId;
    const bucket = byParent.get(key);
    if (bucket) {
      bucket.push(forum);
    } else {
      byParent.set(key, [forum]);
    }
  }

  const buildBranch = (parentId: number | null, visited: Set<number>): ForumTreeNode[] => {
    const list = byParent.get(parentId) ?? [];
    return list
      .filter((f) => !visited.has(f.id))
      .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id)
      .map((forum) => {
        visited.add(forum.id);
        return {
          forum,
          children: buildBranch(forum.id, visited),
        };
      });
  };

  return buildBranch(null, new Set());
}

export class ForumService {
  private readonly store: ForumStore;
  private readonly events: EventRegistryView | undefined;
  private readonly hooks: HookRegistryView | undefined;
  private readonly clock: () => Date;

  constructor(deps: ForumServiceDeps) {
    this.store = deps.store;
    this.events = deps.events;
    this.hooks = deps.hooks;
    this.clock = deps.clock ?? (() => new Date());
  }

  async getForumTree(includeHidden = false): Promise<readonly ForumTreeNode[]> {
    const forums = await this.store.listForums(includeHidden);
    return buildForumTree(forums);
  }

  async getForum(forumId: number): Promise<ForumRecord> {
    const forum = await this.store.findForumById(forumId);
    if (!forum) {
      throw new ForumError('FORUM_NOT_FOUND', `Forum ${forumId} not found`);
    }
    return forum;
  }

  async listThreads(options: ListThreadsOptions): Promise<PaginatedResult<ThreadRecord>> {
    return this.store.listThreads(options);
  }

  async getThread(
    threadId: number,
    options?: { readonly incrementViews?: boolean },
  ): Promise<{ readonly thread: ThreadRecord; readonly tags: readonly TagRecord[] }> {
    const thread = await this.store.findThreadById(threadId);
    if (!thread || thread.status === 'deleted') {
      throw new ForumError('THREAD_NOT_FOUND', `Thread ${threadId} not found`);
    }
    let resolvedThread = thread;
    if (options?.incrementViews) {
      await this.store.incrementThreadViews(threadId);
      resolvedThread = { ...thread, viewsCount: thread.viewsCount + 1 };
    }
    const tags = await this.store.listTagsForEntity('thread', threadId);
    return { thread: resolvedThread, tags };
  }

  async listPosts(options: ListPostsOptions): Promise<PaginatedResult<PostRecord>> {
    return this.store.listPosts(options);
  }

  async getPostById(postId: number): Promise<PostRecord | null> {
    return this.store.findPostById(postId);
  }

  async renderPostForViewer(post: PostRecord, viewer: ForumViewer): Promise<RenderedPost> {
    const isAuthor = viewer.userId !== null && post.authorId === viewer.userId;
    const isMod = Boolean(viewer.isModerator);
    const resolvedGates = new Map<string, boolean>();

    if (!isAuthor && !isMod && /\[hide[\]=]/i.test(post.contentRaw)) {
      const uniqueReqs = new Set<string>();
      const tagRe = new RegExp(HIDE_TAG_REQUIREMENT_RE.source, 'gi');
      for (;;) {
        const m = tagRe.exec(post.contentRaw);
        if (!m) break;
        uniqueReqs.add((m[1] ?? '').trim());
      }

      let repliedCache: boolean | null = null;
      const checkReplied = async (): Promise<boolean> => {
        if (viewer.userId === null) return false;
        if (repliedCache === null) {
          repliedCache = await this.store.hasUserRepliedToThread(post.threadId, viewer.userId);
        }
        return repliedCache;
      };

      const nowMs = this.clock().getTime();
      for (const rawReq of uniqueReqs) {
        let effectiveReq = rawReq;
        const expMatch = HIDE_EXPIRE_RE.exec(rawReq);
        if (expMatch) {
          const expireDays = Number.parseInt(expMatch[1] ?? '0', 10);
          const elapsedDays = (nowMs - post.createdAt.getTime()) / 86_400_000;
          if (expireDays > 0 && elapsedDays >= expireDays) {
            resolvedGates.set(rawReq, true);
            continue;
          }
          effectiveReq = (expMatch[2] ?? '').trim();
        }

        if (!effectiveReq || effectiveReq.toLowerCase() === 'reply') {
          resolvedGates.set(rawReq, await checkReplied());
          continue;
        }

        if (this.hooks) {
          const hookResult = await this.hooks.apply<HideCanViewState, HideCanViewContext>(
            FORUM_HOOKS.HIDE_CAN_VIEW,
            { allowed: false, handled: false },
            { post, viewer, requirement: effectiveReq },
          );
          resolvedGates.set(rawReq, hookResult.allowed);
        } else {
          resolvedGates.set(rawReq, false);
        }
      }
    }

    const rendered = renderContent({
      raw: post.contentRaw,
      format: post.contentFormat,
      canViewHidden: (requirement) => {
        if (isAuthor || isMod) {
          return true;
        }
        return resolvedGates.get((requirement ?? '').trim()) === true;
      },
      ...(viewer.resolveAttachment ? { resolveAttachment: viewer.resolveAttachment } : {}),
    });

    const finalHtml = this.hooks
      ? await this.hooks.apply(FORUM_HOOKS.POST_AFTER_RENDER, rendered.html, { post, viewer })
      : rendered.html;

    return { post, html: finalHtml };
  }

  async createThread(
    req: CreateThreadRequest,
  ): Promise<{ readonly thread: ThreadRecord; readonly post: PostRecord }> {
    const subjectTrimmed = req.subject.trim();
    if (!subjectTrimmed || subjectTrimmed.length > 255) {
      throw new ForumError('VALIDATION_ERROR', 'Thread subject must be 1-255 characters');
    }
    if (!req.contentRaw.trim()) {
      throw new ForumError('VALIDATION_ERROR', 'Post content cannot be empty');
    }

    const forum = await this.store.findForumById(req.forumId);
    if (!forum) {
      throw new ForumError('FORUM_NOT_FOUND', `Forum ${req.forumId} not found`);
    }
    if (forum.isCategory || forum.visibility === 'archived') {
      throw new ForumError(
        'FORUM_NOT_POSTABLE',
        `Forum ${req.forumId} does not accept new threads`,
      );
    }

    const prepared = await this.prepareAndFilterContent(
      {
        subject: subjectTrimmed,
        contentRaw: req.contentRaw,
        contentFormat: req.contentFormat ?? 'markdown',
      },
      { kind: 'create_thread', forumId: req.forumId, actor: req.actor },
    );

    const result = await this.store.createThreadWithFirstPost({
      forumId: req.forumId,
      authorId: req.actor.userId,
      subject: prepared.subject,
      contentRaw: prepared.contentRaw,
      contentFormat: prepared.contentFormat,
      status: prepared.status,
      authorIp: req.actor.ip ?? '',
      ...(req.threadKind !== undefined ? { threadKind: req.threadKind } : {}),
      ...(req.isAnonymous !== undefined ? { isAnonymous: req.isAnonymous } : {}),
      ...(req.showSignature !== undefined ? { showSignature: req.showSignature } : {}),
      ...(req.tagIds !== undefined ? { tagIds: req.tagIds } : {}),
      now: this.clock(),
    });

    if (this.events) {
      await this.events.emit(FORUM_EVENTS.THREAD_CREATED, {
        thread: result.thread,
        post: result.post,
        actorUserId: req.actor.userId,
      });
    }

    return result;
  }

  async createReply(req: CreateReplyRequest): Promise<PostRecord> {
    if (!req.contentRaw.trim()) {
      throw new ForumError('VALIDATION_ERROR', 'Reply content cannot be empty');
    }

    const thread = await this.store.findThreadById(req.threadId);
    if (!thread || thread.status === 'deleted') {
      throw new ForumError('THREAD_NOT_FOUND', `Thread ${req.threadId} not found`);
    }
    if (thread.isLocked && !req.actor.isModerator) {
      throw new ForumError('THREAD_LOCKED', `Thread ${req.threadId} is locked`);
    }

    const prepared = await this.prepareAndFilterContent(
      {
        subject: (req.subject ?? '').trim(),
        contentRaw: req.contentRaw,
        contentFormat: req.contentFormat ?? 'markdown',
      },
      { kind: 'create_reply', threadId: req.threadId, actor: req.actor },
    );

    const post = await this.store.createReplyPost({
      threadId: thread.id,
      forumId: thread.forumId,
      authorId: req.actor.userId,
      subject: prepared.subject,
      contentRaw: prepared.contentRaw,
      contentFormat: prepared.contentFormat,
      status: prepared.status,
      authorIp: req.actor.ip ?? '',
      ...(req.isAnonymous !== undefined ? { isAnonymous: req.isAnonymous } : {}),
      ...(req.showSignature !== undefined ? { showSignature: req.showSignature } : {}),
      now: this.clock(),
    });

    if (this.events) {
      await this.events.emit(FORUM_EVENTS.POST_CREATED, {
        thread,
        post,
        actorUserId: req.actor.userId,
      });
    }

    return post;
  }

  async editPost(req: EditPostRequest): Promise<PostRecord> {
    const existing = await this.store.findPostById(req.postId);
    if (!existing || existing.status === 'deleted') {
      throw new ForumError('POST_NOT_FOUND', `Post ${req.postId} not found`);
    }
    if (existing.authorId !== req.actor.userId && !req.actor.isModerator) {
      throw new ForumError('FORBIDDEN', 'You do not have permission to edit this post');
    }
    if (!req.contentRaw.trim()) {
      throw new ForumError('VALIDATION_ERROR', 'Post content cannot be empty');
    }

    const prepared = await this.prepareAndFilterContent(
      {
        subject: req.subject !== undefined ? req.subject.trim() : existing.subject,
        contentRaw: req.contentRaw,
        contentFormat: req.contentFormat ?? existing.contentFormat,
      },
      { kind: 'edit_post', postId: req.postId, actor: req.actor },
    );

    const updated = await this.store.editPost({
      postId: req.postId,
      subject: prepared.subject,
      contentRaw: prepared.contentRaw,
      contentFormat: prepared.contentFormat,
      status: prepared.status,
      now: this.clock(),
    });
    if (!updated) {
      throw new ForumError('POST_NOT_FOUND', `Post ${req.postId} not found`);
    }

    if (this.events) {
      await this.events.emit(FORUM_EVENTS.POST_EDITED, {
        post: updated,
        actorUserId: req.actor.userId,
      });
    }

    return updated;
  }

  async deletePost(postId: number, actor: ForumActor): Promise<void> {
    const existing = await this.store.findPostById(postId);
    if (!existing || existing.status === 'deleted') {
      throw new ForumError('POST_NOT_FOUND', `Post ${postId} not found`);
    }
    if (existing.authorId !== actor.userId && !actor.isModerator) {
      throw new ForumError('FORBIDDEN', 'You do not have permission to delete this post');
    }

    if (this.hooks) {
      const guard = await this.hooks.apply<ForumDeleteGuardState, Record<string, unknown>>(
        FORUM_HOOKS.POST_BEFORE_DELETE,
        { allowed: true },
        { post: existing, actor },
      );
      if (!guard.allowed) {
        throw new ForumError('FORBIDDEN', guard.reason ?? 'Post deletion blocked by plugin policy');
      }
    }

    await this.store.softDeletePost(postId, this.clock());
    if (this.events) {
      await this.events.emit(FORUM_EVENTS.POST_DELETED, {
        post: existing,
        actorUserId: actor.userId,
      });
    }
  }

  async moderateThread(req: ModerateThreadRequest): Promise<ThreadRecord> {
    if (!req.actor.isModerator) {
      throw new ForumError('FORBIDDEN', 'Moderator privileges required');
    }
    if (req.targetForumId !== undefined) {
      const target = await this.store.findForumById(req.targetForumId);
      if (!target || target.isCategory) {
        throw new ForumError('FORUM_NOT_FOUND', `Target forum ${req.targetForumId} is invalid`);
      }
    }

    const updated = await this.store.moderateThread({
      threadId: req.threadId,
      ...(req.pinScope !== undefined ? { pinScope: req.pinScope } : {}),
      ...(req.isFeatured !== undefined ? { isFeatured: req.isFeatured } : {}),
      ...(req.isLocked !== undefined ? { isLocked: req.isLocked } : {}),
      ...(req.status !== undefined ? { status: req.status } : {}),
      ...(req.targetForumId !== undefined ? { targetForumId: req.targetForumId } : {}),
      now: this.clock(),
    });
    if (!updated) {
      throw new ForumError('THREAD_NOT_FOUND', `Thread ${req.threadId} not found`);
    }

    if (this.events) {
      await this.events.emit(FORUM_EVENTS.THREAD_MODERATED, {
        thread: updated,
        actorUserId: req.actor.userId,
      });
    }

    return updated;
  }

  async deleteThread(threadId: number, actor: ForumActor): Promise<ThreadRecord> {
    const existing = await this.store.findThreadById(threadId);
    if (!existing || existing.status === 'deleted') {
      throw new ForumError('THREAD_NOT_FOUND', `Thread ${threadId} not found`);
    }
    if (existing.authorId !== actor.userId && !actor.isModerator) {
      throw new ForumError('FORBIDDEN', 'You do not have permission to delete this thread');
    }

    if (this.hooks) {
      const guard = await this.hooks.apply<ForumDeleteGuardState, Record<string, unknown>>(
        FORUM_HOOKS.THREAD_BEFORE_DELETE,
        { allowed: true },
        { thread: existing, actor },
      );
      if (!guard.allowed) {
        throw new ForumError(
          'FORBIDDEN',
          guard.reason ?? 'Thread deletion blocked by plugin policy',
        );
      }
    }

    const updated = await this.store.moderateThread({
      threadId,
      status: 'deleted',
      now: this.clock(),
    });
    if (!updated) {
      throw new ForumError('THREAD_NOT_FOUND', `Thread ${threadId} not found`);
    }

    if (this.events) {
      await this.events.emit(FORUM_EVENTS.THREAD_DELETED, {
        thread: updated,
        actorUserId: actor.userId,
      });
    }

    return updated;
  }

  async toggleReaction(
    actor: ForumActor,
    entityType: 'thread' | 'post',
    entityId: number,
    reaction: string,
  ): Promise<{ readonly active: boolean }> {
    const normalized = reaction.trim().toLowerCase();
    if (!normalized || normalized.length > 32) {
      throw new ForumError('VALIDATION_ERROR', 'Invalid reaction identifier');
    }
    return this.store.toggleReaction(actor.userId, entityType, entityId, normalized, this.clock());
  }

  async toggleBookmark(
    actor: ForumActor,
    targetType: 'thread' | 'forum',
    targetId: number,
    note?: string,
  ): Promise<{ readonly bookmarked: boolean }> {
    return this.store.toggleBookmark(actor.userId, targetType, targetId, this.clock(), note);
  }

  private async prepareAndFilterContent(
    payload: PostBeforeSavePayload,
    hookContext: Record<string, unknown>,
  ): Promise<{
    readonly subject: string;
    readonly contentRaw: string;
    readonly contentFormat: ContentFormat;
    readonly status: 'published' | 'pending_review';
  }> {
    const transformed = this.hooks
      ? await this.hooks.apply(FORUM_HOOKS.POST_BEFORE_SAVE, payload, hookContext)
      : payload;

    if (transformed.blocked) {
      throw new ForumError(
        'CONTENT_BLOCKED',
        transformed.blockReason ?? 'Content blocked by plugin policy',
      );
    }

    const rules = await this.store.listEnabledContentFilters();
    const subjectFilter = applyContentFilters(transformed.subject, rules);
    const bodyFilter = applyContentFilters(transformed.contentRaw, rules);

    if (subjectFilter.action === 'block' || bodyFilter.action === 'block') {
      throw new ForumError('CONTENT_BLOCKED', 'Content blocked by site content filter', {
        matchedRuleIds: [...subjectFilter.matchedRuleIds, ...bodyFilter.matchedRuleIds],
      });
    }

    const status =
      subjectFilter.action === 'moderate' || bodyFilter.action === 'moderate'
        ? 'pending_review'
        : 'published';

    return {
      subject: subjectFilter.output,
      contentRaw: bodyFilter.output,
      contentFormat: transformed.contentFormat,
      status,
    };
  }
}
