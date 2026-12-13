import type { ForumRecord, ForumStore, PostRecord, TagRecord, ThreadRecord } from '@moiradi/db';
import { MoiradiKernel } from '@moiradi/kernel';
import { definePlugin } from '@moiradi/plugin-sdk';
import type { ContentFilterRule } from '@moiradi/shared';
import { describe, expect, it } from 'vitest';
import {
  FORUM_EVENTS,
  FORUM_HOOKS,
  FORUM_SERVICE_TOKEN,
  FORUM_STORE_TOKEN,
  ForumError,
  type ForumService,
  coreForumPlugin,
} from './index.js';

function createMemoryForumStore(seed: {
  forums?: ForumRecord[];
  filters?: ContentFilterRule[];
}): ForumStore {
  const forums = new Map<number, ForumRecord>((seed.forums ?? []).map((f) => [f.id, { ...f }]));
  const threads = new Map<number, ThreadRecord>();
  const posts = new Map<number, PostRecord>();
  const filters: ContentFilterRule[] = [...(seed.filters ?? [])];
  const reactions = new Set<string>();
  const bookmarks = new Set<string>();
  let nextThreadId = 1;
  let nextPostId = 1;

  return {
    async listForums(includeHidden = false) {
      return [...forums.values()].filter(
        (f) => includeHidden || f.visibility === 'public' || f.visibility === 'unlisted',
      );
    },
    async findForumById(id) {
      return forums.get(id) ?? null;
    },
    async listThreads(options) {
      const page = options.page ?? 1;
      const pageSize = options.pageSize ?? 20;
      const all = [...threads.values()].filter(
        (t) => t.forumId === options.forumId && (options.includeHidden || t.status === 'published'),
      );
      const pinRank = (s: ThreadRecord['pinScope']) =>
        s === 'global' ? 3 : s === 'category' ? 2 : s === 'forum' ? 1 : 0;
      all.sort(
        (a, b) =>
          pinRank(b.pinScope) - pinRank(a.pinScope) ||
          b.lastPostAt.getTime() - a.lastPostAt.getTime(),
      );
      const start = (page - 1) * pageSize;
      return { items: all.slice(start, start + pageSize), total: all.length, page, pageSize };
    },
    async findThreadById(id) {
      return threads.get(id) ?? null;
    },
    async incrementThreadViews(id) {
      const t = threads.get(id);
      if (t) threads.set(id, { ...t, viewsCount: t.viewsCount + 1 });
    },
    async listPosts(options) {
      const page = options.page ?? 1;
      const pageSize = options.pageSize ?? 20;
      const all = [...posts.values()]
        .filter(
          (p) =>
            p.threadId === options.threadId && (options.includeHidden || p.status === 'published'),
        )
        .sort((a, b) => a.position - b.position);
      const start = (page - 1) * pageSize;
      return { items: all.slice(start, start + pageSize), total: all.length, page, pageSize };
    },
    async findPostById(id) {
      return posts.get(id) ?? null;
    },
    async hasUserRepliedToThread(threadId, userId) {
      return [...posts.values()].some(
        (p) => p.threadId === threadId && p.authorId === userId && p.status === 'published',
      );
    },
    async createThreadWithFirstPost(input) {
      const threadId = nextThreadId++;
      const postId = nextPostId++;
      const thread: ThreadRecord = {
        id: threadId,
        forumId: input.forumId,
        authorId: input.authorId,
        subject: input.subject,
        threadKind: input.threadKind ?? 'discussion',
        status: input.status,
        pinScope: 'none',
        isFeatured: false,
        isLocked: false,
        viewsCount: 0,
        repliesCount: 0,
        lastPosterId: input.authorId,
        lastPostAt: input.now,
        createdAt: input.now,
        updatedAt: input.now,
        deletedAt: null,
      };
      const post: PostRecord = {
        id: postId,
        threadId,
        forumId: input.forumId,
        authorId: input.authorId,
        isFirst: true,
        position: 1,
        subject: input.subject,
        contentRaw: input.contentRaw,
        contentFormat: input.contentFormat,
        status: input.status,
        authorIp: input.authorIp,
        isAnonymous: input.isAnonymous ?? false,
        showSignature: input.showSignature ?? true,
        createdAt: input.now,
        updatedAt: input.now,
        deletedAt: null,
      };
      threads.set(threadId, thread);
      posts.set(postId, post);
      const forum = forums.get(input.forumId);
      if (forum && input.status === 'published') {
        forums.set(input.forumId, {
          ...forum,
          threadsCount: forum.threadsCount + 1,
          postsCount: forum.postsCount + 1,
          todayPostsCount: forum.todayPostsCount + 1,
          lastPostId: postId,
        });
      }
      return { thread, post };
    },
    async createReplyPost(input) {
      const postId = nextPostId++;
      const existingPositions = [...posts.values()]
        .filter((p) => p.threadId === input.threadId)
        .map((p) => p.position);
      const position = (existingPositions.length > 0 ? Math.max(...existingPositions) : 0) + 1;
      const post: PostRecord = {
        id: postId,
        threadId: input.threadId,
        forumId: input.forumId,
        authorId: input.authorId,
        isFirst: false,
        position,
        subject: input.subject ?? '',
        contentRaw: input.contentRaw,
        contentFormat: input.contentFormat,
        status: input.status,
        authorIp: input.authorIp,
        isAnonymous: input.isAnonymous ?? false,
        showSignature: input.showSignature ?? true,
        createdAt: input.now,
        updatedAt: input.now,
        deletedAt: null,
      };
      posts.set(postId, post);
      const thread = threads.get(input.threadId);
      if (thread && input.status === 'published') {
        threads.set(thread.id, {
          ...thread,
          repliesCount: thread.repliesCount + 1,
          lastPosterId: input.authorId,
          lastPostAt: input.now,
        });
      }
      return post;
    },
    async editPost(input) {
      const existing = posts.get(input.postId);
      if (!existing) return null;
      const updated: PostRecord = {
        ...existing,
        subject: input.subject ?? existing.subject,
        contentRaw: input.contentRaw,
        contentFormat: input.contentFormat,
        status: input.status ?? existing.status,
        updatedAt: input.now,
      };
      posts.set(input.postId, updated);
      if (existing.isFirst && input.subject !== undefined) {
        const t = threads.get(existing.threadId);
        if (t) threads.set(t.id, { ...t, subject: input.subject, updatedAt: input.now });
      }
      return updated;
    },
    async softDeletePost(postId, now) {
      const existing = posts.get(postId);
      if (!existing) return false;
      posts.set(postId, { ...existing, status: 'deleted', deletedAt: now, updatedAt: now });
      if (existing.isFirst) {
        const t = threads.get(existing.threadId);
        if (t) threads.set(t.id, { ...t, status: 'deleted', deletedAt: now, updatedAt: now });
      }
      return true;
    },
    async moderateThread(input) {
      const existing = threads.get(input.threadId);
      if (!existing) return null;
      const updated: ThreadRecord = {
        ...existing,
        pinScope: input.pinScope ?? existing.pinScope,
        isFeatured: input.isFeatured ?? existing.isFeatured,
        isLocked: input.isLocked ?? existing.isLocked,
        status: input.status ?? existing.status,
        forumId: input.targetForumId ?? existing.forumId,
        updatedAt: input.now,
      };
      threads.set(input.threadId, updated);
      return updated;
    },
    async listEnabledContentFilters() {
      return filters.filter((f) => f.isEnabled);
    },
    async listTagsForEntity(): Promise<readonly TagRecord[]> {
      return [];
    },
    async toggleReaction(userId, entityType, entityId, reaction) {
      const key = `${userId}:${entityType}:${entityId}:${reaction}`;
      if (reactions.has(key)) {
        reactions.delete(key);
        return { active: false };
      }
      reactions.add(key);
      return { active: true };
    },
    async toggleBookmark(userId, targetType, targetId) {
      const key = `${userId}:${targetType}:${targetId}`;
      if (bookmarks.has(key)) {
        bookmarks.delete(key);
        return { bookmarked: false };
      }
      bookmarks.add(key);
      return { bookmarked: true };
    },
  };
}

const now = new Date('2026-11-24T12:00:00Z');
const seedForums: ForumRecord[] = [
  {
    id: 1,
    parentId: null,
    isCategory: true,
    name: 'General',
    slug: 'general',
    description: null,
    rules: null,
    iconUrl: null,
    displayOrder: 1,
    visibility: 'public',
    themeOverrideId: null,
    threadsCount: 0,
    postsCount: 0,
    todayPostsCount: 0,
    lastPostId: null,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 2,
    parentId: 1,
    isCategory: false,
    name: 'Announcements',
    slug: 'announcements',
    description: 'News',
    rules: null,
    iconUrl: null,
    displayOrder: 1,
    visibility: 'public',
    themeOverrideId: null,
    threadsCount: 0,
    postsCount: 0,
    todayPostsCount: 0,
    lastPostId: null,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 3,
    parentId: 2,
    isCategory: false,
    name: 'Changelog',
    slug: 'changelog',
    description: 'Releases',
    rules: null,
    iconUrl: null,
    displayOrder: 1,
    visibility: 'public',
    themeOverrideId: null,
    threadsCount: 0,
    postsCount: 0,
    todayPostsCount: 0,
    lastPostId: null,
    createdAt: now,
    updatedAt: now,
  },
];

describe('@moiradi/plugin-forum', () => {
  it('boots via MoiradiKernel, builds Category -> Forum -> Subforum tree, and handles threads, replies, filters, moderation, and [hide] unlock', async () => {
    const store = createMemoryForumStore({
      forums: seedForums,
      filters: [
        {
          id: 1,
          pattern: 'badword',
          matchType: 'literal',
          action: 'replace',
          replacement: '***',
          isEnabled: true,
        },
        {
          id: 2,
          pattern: 'review_me',
          matchType: 'literal',
          action: 'moderate',
          replacement: '',
          isEnabled: true,
        },
        {
          id: 3,
          pattern: 'banned_domain',
          matchType: 'literal',
          action: 'block',
          replacement: '',
          isEnabled: true,
        },
      ],
    });

    const emittedEvents: string[] = [];
    const testHarnessPlugin = definePlugin({
      manifest: { id: 'test-harness', name: 'Test Harness', version: '0.1.0' },
      register(ctx) {
        ctx.services.provide(FORUM_STORE_TOKEN, store);
        ctx.events.on(FORUM_EVENTS.THREAD_CREATED, () => {
          emittedEvents.push(FORUM_EVENTS.THREAD_CREATED);
        });
        ctx.events.on(FORUM_EVENTS.POST_CREATED, () => {
          emittedEvents.push(FORUM_EVENTS.POST_CREATED);
        });
        ctx.events.on(FORUM_EVENTS.THREAD_MODERATED, () => {
          emittedEvents.push(FORUM_EVENTS.THREAD_MODERATED);
        });
        ctx.events.on(FORUM_EVENTS.THREAD_DELETED, () => {
          emittedEvents.push(FORUM_EVENTS.THREAD_DELETED);
        });
        ctx.hooks.register(
          FORUM_HOOKS.POST_BEFORE_SAVE,
          (payload: { subject: string; contentRaw: string; contentFormat: 'markdown' }) => ({
            ...payload,
            contentRaw: payload.contentRaw.trimEnd(),
          }),
        );
      },
    });

    const kernel = new MoiradiKernel();
    kernel.registerPlugin(testHarnessPlugin);
    kernel.registerCorePlugin(coreForumPlugin);

    await kernel.start();
    const forumService = kernel.getService<ForumService>(FORUM_SERVICE_TOKEN);

    // 1. Forum hierarchy tree
    const tree = await forumService.getForumTree();
    expect(tree).toHaveLength(1);
    expect(tree[0]?.forum.name).toBe('General');
    expect(tree[0]?.children[0]?.forum.name).toBe('Announcements');
    expect(tree[0]?.children[0]?.children[0]?.forum.name).toBe('Changelog');

    // 2. Rejects posting into category
    await expect(
      forumService.createThread({
        forumId: 1,
        actor: { userId: 10 },
        subject: 'Nope',
        contentRaw: 'Cannot post in category',
      }),
    ).rejects.toMatchObject({ code: 'FORUM_NOT_POSTABLE' });

    // 3. Content filter: block rejects, replace sanitizes, moderate sets pending_review
    await expect(
      forumService.createThread({
        forumId: 2,
        actor: { userId: 10 },
        subject: 'Check banned_domain',
        contentRaw: 'Hello',
      }),
    ).rejects.toThrow(ForumError);

    const moderated = await forumService.createThread({
      forumId: 2,
      actor: { userId: 10 },
      subject: 'Needs review_me',
      contentRaw: 'Contains badword here',
    });
    expect(moderated.thread.status).toBe('pending_review');
    expect(moderated.post.contentRaw).toBe('Contains *** here');

    // 4. Create published thread with [hide] and verify viewer unlock rules
    const created = await forumService.createThread({
      forumId: 2,
      actor: { userId: 10 },
      subject: 'Moiradi Guide',
      contentRaw: 'Intro\n\n[hide=reply]\nSecret **link**\n[/hide]   ',
    });
    expect(created.post.contentRaw).not.toMatch(/\s+$/); // beforeSave hook ran
    expect(emittedEvents).toContain(FORUM_EVENTS.THREAD_CREATED);

    // Guest or user 20 before replying sees locked placeholder
    const lockedView = await forumService.renderPostForViewer(created.post, { userId: 20 });
    expect(lockedView.html).toContain('mr-hidden-locked');
    expect(lockedView.html).not.toContain('Secret');

    // Author sees unlocked content
    const authorView = await forumService.renderPostForViewer(created.post, { userId: 10 });
    expect(authorView.html).toContain('mr-hidden-unlocked');
    expect(authorView.html).toContain('<strong>link</strong>');

    // User 20 replies -> floor #2 -> now sees unlocked content
    const reply = await forumService.createReply({
      threadId: created.thread.id,
      actor: { userId: 20 },
      contentRaw: 'Thanks!',
    });
    expect(reply.position).toBe(2);
    expect(emittedEvents).toContain(FORUM_EVENTS.POST_CREATED);

    const unlockedAfterReply = await forumService.renderPostForViewer(created.post, { userId: 20 });
    expect(unlockedAfterReply.html).toContain('mr-hidden-unlocked');

    // 5. Edit post permission check + subject sync on first post
    await expect(
      forumService.editPost({
        postId: created.post.id,
        actor: { userId: 20 },
        contentRaw: 'Hijack',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const edited = await forumService.editPost({
      postId: created.post.id,
      actor: { userId: 10 },
      subject: 'Moiradi Guide v2',
      contentRaw: 'Updated guide',
    });
    expect(edited.subject).toBe('Moiradi Guide v2');
    const fetchedThread = await forumService.getThread(created.thread.id);
    expect(fetchedThread.thread.subject).toBe('Moiradi Guide v2');
    expect(fetchedThread.thread.viewsCount).toBe(0);

    // Viewing with incrementViews returns the post-increment count matching the store
    const viewedOnce = await forumService.getThread(created.thread.id, { incrementViews: true });
    expect(viewedOnce.thread.viewsCount).toBe(1);
    const viewedAgain = await forumService.getThread(created.thread.id);
    expect(viewedAgain.thread.viewsCount).toBe(1);

    // 6. Moderation: non-mod rejected, mod locks + pins + moves thread
    await expect(
      forumService.moderateThread({
        threadId: created.thread.id,
        actor: { userId: 20 },
        isLocked: true,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const modThread = await forumService.moderateThread({
      threadId: created.thread.id,
      actor: { userId: 1, isModerator: true },
      pinScope: 'forum',
      isFeatured: true,
      isLocked: true,
      targetForumId: 3,
    });
    expect(modThread.pinScope).toBe('forum');
    expect(modThread.isFeatured).toBe(true);
    expect(modThread.isLocked).toBe(true);
    expect(modThread.forumId).toBe(3);
    expect(emittedEvents).toContain(FORUM_EVENTS.THREAD_MODERATED);

    // Locked thread rejects normal replies
    await expect(
      forumService.createReply({
        threadId: created.thread.id,
        actor: { userId: 20 },
        contentRaw: 'Blocked reply',
      }),
    ).rejects.toMatchObject({ code: 'THREAD_LOCKED' });

    // 7. Reactions & bookmarks toggle cleanly
    expect(await forumService.toggleReaction({ userId: 20 }, 'post', reply.id, 'like')).toEqual({
      active: true,
    });
    expect(await forumService.toggleReaction({ userId: 20 }, 'post', reply.id, 'like')).toEqual({
      active: false,
    });
    expect(await forumService.toggleBookmark({ userId: 20 }, 'thread', created.thread.id)).toEqual({
      bookmarked: true,
    });

    // 8. Delete thread: unrelated member rejected; original poster or moderator allowed
    await expect(
      forumService.deleteThread(created.thread.id, { userId: 20 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const deletedByAuthor = await forumService.deleteThread(created.thread.id, { userId: 10 });
    expect(deletedByAuthor.status).toBe('deleted');
    expect(emittedEvents).toContain(FORUM_EVENTS.THREAD_DELETED);
    await expect(forumService.getThread(created.thread.id)).rejects.toMatchObject({
      code: 'THREAD_NOT_FOUND',
    });

    // Moderator can delete another user's thread
    const secondThread = await forumService.createThread({
      forumId: 2,
      actor: { userId: 20 },
      subject: 'Moderator removable thread',
      contentRaw: 'Hello',
    });
    const deletedByMod = await forumService.deleteThread(secondThread.thread.id, {
      userId: 1,
      isModerator: true,
    });
    expect(deletedByMod.status).toBe('deleted');
  });

  it('supports plugin veto hooks on forum.post.beforeSave, forum.post.beforeDelete, and forum.thread.beforeDelete (Unit 8.0)', async () => {
    const store = createMemoryForumStore({
      forums: [
        {
          id: 2,
          parentId: null,
          slug: 'general',
          name: 'General',
          description: '',
          rules: '',
          iconUrl: null,
          themeOverrideId: null,
          isCategory: false,
          visibility: 'public',
          displayOrder: 1,
          threadsCount: 0,
          postsCount: 0,
          todayPostsCount: 0,
          lastPostId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    });
    const kernel = new MoiradiKernel();
    let blockDelete = false;

    kernel.registerCorePlugin(
      definePlugin({
        manifest: { id: '@test/forum-store', name: 'Store', version: '0.1.0' },
        register(ctx) {
          ctx.services.provide(FORUM_STORE_TOKEN, store);
          ctx.hooks.register('forum.post.beforeSave', (payload: { contentRaw: string }) => {
            if (payload.contentRaw.includes('FORBIDDEN_TOKEN')) {
              return { ...payload, blocked: true, blockReason: 'Blocked by anti-spam hook' };
            }
            return payload;
          });
          ctx.hooks.register('forum.post.beforeDelete', (state: { allowed: boolean }) =>
            blockDelete ? { allowed: false, reason: 'Post delete locked' } : state,
          );
          ctx.hooks.register('forum.thread.beforeDelete', (state: { allowed: boolean }) =>
            blockDelete ? { allowed: false, reason: 'Thread delete locked' } : state,
          );
        },
      }),
    );
    kernel.registerCorePlugin(coreForumPlugin);
    await kernel.start();

    const forumService = kernel.getService<ForumService>(FORUM_SERVICE_TOKEN);

    await expect(
      forumService.createThread({
        forumId: 2,
        actor: { userId: 10 },
        subject: 'Spam test',
        contentRaw: 'Contains FORBIDDEN_TOKEN',
      }),
    ).rejects.toMatchObject({ code: 'CONTENT_BLOCKED' });

    const created = await forumService.createThread({
      forumId: 2,
      actor: { userId: 10 },
      subject: 'Clean thread',
      contentRaw: 'Hello world',
    });

    blockDelete = true;
    await expect(forumService.deletePost(created.post.id, { userId: 10 })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      forumService.deleteThread(created.thread.id, { userId: 10 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
