import type { AdminStore, ForumRecord, PostRecord, ThreadRecord } from '@moiradi/db';
import type { MoiradiKernel, RequestAuthContext } from '@moiradi/kernel';
import type { ClassicRoute } from '@moiradi/plugin-php-compat';

interface ClassicForumTreeNode {
  readonly forum: ForumRecord;
  readonly children: readonly ClassicForumTreeNode[];
}

interface ClassicForumServicePort {
  getForumTree(includeHidden?: boolean): Promise<readonly ClassicForumTreeNode[]>;
  getForum(forumId: number): Promise<ForumRecord>;
  listThreads(options: {
    readonly forumId: number;
    readonly page?: number;
    readonly pageSize?: number;
  }): Promise<{ readonly items: readonly ThreadRecord[]; readonly total: number }>;
  getThread(
    threadId: number,
  ): Promise<{ readonly thread: ThreadRecord; readonly tags: readonly unknown[] }>;
  listPosts(options: {
    readonly threadId: number;
    readonly page?: number;
    readonly pageSize?: number;
  }): Promise<{ readonly items: readonly PostRecord[]; readonly total: number }>;
  renderPostForViewer(
    post: PostRecord,
    viewer: { readonly userId: number | null; readonly roleSlugs: readonly string[] },
  ): Promise<{ readonly html: string }>;
}

function getForumService(kernel: MoiradiKernel): ClassicForumServicePort | null {
  try {
    return kernel.getService<ClassicForumServicePort>('forum.service');
  } catch {
    return null;
  }
}

function formatClassicDate(date: Date | string): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

/**
 * Builds a Discuz! X3.5-compatible `viewModel` (with `template` name and template variables)
 * backed by Moiradi's Ring-1 services so `apps/php-host`'s `TemplateCompiler` renders real
 * Discuz! `.htm` templates directly without booting stock `class_core.php`.
 */
export async function buildClassicViewModel(input: {
  readonly classicRoute: ClassicRoute;
  readonly kernel: MoiradiKernel;
  readonly auth: RequestAuthContext;
  readonly adminStore?: AdminStore;
}): Promise<Record<string, unknown> | undefined> {
  const { classicRoute, kernel, auth, adminStore } = input;
  const forumService = getForumService(kernel);

  let siteName = 'Moiradi';
  if (adminStore) {
    try {
      const setting = await adminStore.getSetting('site.name');
      if (typeof setting?.valueJson === 'string' && setting.valueJson.trim() !== '') {
        siteName = setting.valueJson.trim();
      }
    } catch {
      // Non-fatal fallback
    }
  }

  const baseG: Record<string, unknown> = {
    setting: { bbname: siteName },
  };

  if (classicRoute.script === 'forum' && classicRoute.mod === 'index') {
    const catlist: Record<string, unknown> = {};
    const forumlist: Record<string, unknown> = {};
    let totalPosts = 0;
    let totalToday = 0;

    if (forumService) {
      const tree = await forumService.getForumTree(false);
      for (const node of tree) {
        const cat = node.forum;
        const childIds: number[] = [];
        const boards = cat.isCategory ? node.children.map((c) => c.forum) : [cat];
        for (const board of boards) {
          childIds.push(board.id);
          totalPosts += board.postsCount;
          totalToday += board.todayPostsCount;
          forumlist[String(board.id)] = {
            fid: board.id,
            name: board.name,
            description: board.description ?? '',
            threads: board.threadsCount,
            posts: board.postsCount,
            todayposts: board.todayPostsCount,
            icon: '',
            folder: '',
            redirect: '',
            extra: {},
            lastpost: {
              tid: 0,
              subject: '',
              dateline: formatClassicDate(board.updatedAt),
              author: '',
            },
          };
        }
        catlist[String(cat.id)] = {
          fid: cat.id,
          name: cat.name,
          forums: childIds,
          forumcolumns: 0,
          forumcolwidth: '',
          collapseimg: 'collapsed_no.gif',
          moderators: '',
          extra: {},
        };
      }
    }

    return {
      template: 'forum/discuz',
      navtitle: 'Forum',
      announcements: '',
      todayposts: totalToday,
      postdata: { '0': 0 },
      posts: totalPosts,
      catlist,
      forumlist,
      forum_favlist: [],
      whosonlinestatus: 0,
      G: baseG,
    };
  }

  if (classicRoute.script === 'forum' && classicRoute.mod === 'forumdisplay') {
    const { fid: rawFid, page: rawPage } = classicRoute.params;
    const fid = Number.parseInt(rawFid ?? '0', 10);
    const page = Math.max(1, Number.parseInt(rawPage ?? '1', 10) || 1);
    let forumName = `Forum #${fid}`;
    let forumDesc = '';
    let threadsCount = 0;
    let postsCount = 0;
    let todayPosts = 0;
    const threadlist: Array<Record<string, unknown>> = [];

    if (forumService && Number.isSafeInteger(fid) && fid > 0) {
      try {
        const forum = await forumService.getForum(fid);
        forumName = forum.name;
        forumDesc = forum.description ?? '';
        threadsCount = forum.threadsCount;
        postsCount = forum.postsCount;
        todayPosts = forum.todayPostsCount;
        const listed = await forumService.listThreads({ forumId: fid, page, pageSize: 20 });
        for (const t of listed.items) {
          const authorLabel = t.authorId ? `user_${t.authorId}` : 'Guest';
          threadlist.push({
            tid: t.id,
            fid: t.forumId,
            subject: t.subject,
            author: authorLabel,
            authorid: t.authorId ?? 0,
            dateline: formatClassicDate(t.createdAt),
            views: t.viewsCount,
            replies: t.repliesCount,
            lastposter: t.lastPosterId ? `user_${t.lastPosterId}` : authorLabel,
            lastposterenc: encodeURIComponent(
              t.lastPosterId ? `user_${t.lastPosterId}` : authorLabel,
            ),
            lastpost: formatClassicDate(t.lastPostAt),
            displayorder: t.pinScope !== 'none' ? 1 : 0,
            digest: t.isFeatured ? 1 : 0,
            special: 0,
            attachment: 0,
            folder: 'common',
            id: `normalthread_${t.id}`,
            typehtml: '',
            sorthtml: '',
            highlight: '',
            moved: 0,
            closed: t.isLocked ? 1 : 0,
            isgroup: 0,
          });
        }
      } catch {
        // Render empty board shell if forum ID does not exist
      }
    }

    return {
      template: 'forum/forumdisplay',
      navtitle: forumName,
      fid,
      page,
      multipage: '',
      navigation: '',
      subexists: false,
      sublist: [],
      forum_threadcount: threadlist.length,
      G: {
        ...baseG,
        fid,
        forum_threadcount: threadlist.length,
        forum: {
          fid,
          name: forumName,
          description: forumDesc,
          threads: threadsCount,
          posts: postsCount,
          todayposts: todayPosts,
          status: 1,
          picstyle: 0,
          allowspecialonly: 0,
          threadtypes: {},
          threadsorts: {},
        },
        forum_threadlist: threadlist,
      },
    };
  }

  if (classicRoute.script === 'forum' && classicRoute.mod === 'viewthread') {
    const { tid: rawTid, page: rawPage } = classicRoute.params;
    const tid = Number.parseInt(rawTid ?? '0', 10);
    const page = Math.max(1, Number.parseInt(rawPage ?? '1', 10) || 1);
    let fid = 0;
    let forumName = 'Forum';
    let threadSubject = `Thread #${tid}`;
    let views = 0;
    let replies = 0;
    let authorId = 0;
    let isLocked = false;
    const postlist: Record<string, Record<string, unknown>> = {};

    if (forumService && Number.isSafeInteger(tid) && tid > 0) {
      try {
        const { thread } = await forumService.getThread(tid);
        fid = thread.forumId;
        threadSubject = thread.subject;
        views = thread.viewsCount;
        replies = thread.repliesCount;
        authorId = thread.authorId ?? 0;
        isLocked = thread.isLocked;
        try {
          const forum = await forumService.getForum(fid);
          forumName = forum.name;
        } catch {
          // Keep fallback forumName
        }
        const listed = await forumService.listPosts({ threadId: tid, page, pageSize: 20 });
        for (const post of listed.items) {
          const rendered = await forumService.renderPostForViewer(post, {
            userId: auth.userId,
            roleSlugs: auth.roleSlugs,
          });
          const authorName = post.authorId ? `user_${post.authorId}` : 'Guest';
          postlist[String(post.id)] = {
            pid: post.id,
            tid: post.threadId,
            fid: post.forumId,
            first: post.isFirst ? 1 : 0,
            position: post.position,
            number: post.position,
            author: authorName,
            authorid: post.authorId ?? 0,
            username: authorName,
            subject: post.subject,
            message: rendered.html,
            dateline: formatClassicDate(post.createdAt),
            anonymous: post.isAnonymous ? 1 : 0,
            status: 0,
            groupid: 4,
            adminid: 0,
            posts: 1,
            threads: 1,
            credits: 0,
            authortitle: 'Member',
            stars: 1,
            signature: '',
            attachments: {},
          };
        }
      } catch {
        // Render empty thread shell if not found
      }
    }

    const threadObj = {
      tid,
      fid,
      subject: threadSubject,
      short_subject: threadSubject,
      author: authorId ? `user_${authorId}` : 'Guest',
      authorid: authorId,
      views,
      replies,
      displayorder: 0,
      digest: 0,
      closed: isLocked ? 1 : 0,
      special: 0,
      price: 0,
      readperm: 0,
    };

    return {
      template: 'forum/viewthread',
      navtitle: threadSubject,
      fid,
      tid,
      page,
      multipage: '',
      navigation: '',
      upnavlink: `/forum.php?mod=forumdisplay&fid=${fid}`,
      allowpostreply: isLocked ? 0 : 1,
      postlist,
      G: {
        ...baseG,
        fid,
        tid,
        forum: { fid, name: forumName, status: 1 },
        thread: threadObj,
        forum_thread: threadObj,
      },
    };
  }

  if (classicRoute.script === 'member') {
    return {
      template: 'member/login',
      navtitle: 'Sign In',
      loginhash: 'L0001',
      seccodecheck: 0,
      secqaacheck: 0,
      G: baseG,
    };
  }

  if (classicRoute.script === 'search') {
    return {
      template: 'search/forum',
      navtitle: 'Search',
      slist: ['<li><a href="/search.php?mod=forum" class="a">Forum</a></li>'],
      G: baseG,
    };
  }

  if (classicRoute.script === 'portal') {
    return {
      template: 'portal/index',
      navtitle: 'Portal',
      G: baseG,
    };
  }

  if (classicRoute.script === 'home') {
    return {
      template: 'portal/index',
      navtitle: 'Space',
      G: baseG,
    };
  }

  return undefined;
}
