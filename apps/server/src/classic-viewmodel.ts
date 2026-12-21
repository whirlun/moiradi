import type {
  AdminStore,
  ForumRecord,
  PostRecord,
  PublicUserProfile,
  ThreadRecord,
  UserProfileStore,
} from '@moiradi/db';
import type { MoiradiKernel, RequestAuthContext } from '@moiradi/kernel';
import type { ClassicRoute } from '@moiradi/plugin-php-compat';
import { buildClassicHomeViewModel } from './classic-home-viewmodel.js';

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

interface ClassicCreditServicePort {
  isEnabled(): boolean;
  getUserBalances(userId: number): Promise<readonly { readonly balance: number }[]>;
}

interface ClassicSearchResultItem {
  readonly threadId: number;
  readonly forumId: number;
  readonly authorId: number | null;
  readonly subject: string;
  readonly snippet?: string;
  readonly contentRaw?: string;
  readonly repliesCount: number;
  readonly viewsCount: number;
  readonly lastPostAt: Date;
}

interface ClassicSearchServicePort {
  search(input: {
    readonly query: string;
    readonly forumId?: number;
    readonly page?: number;
    readonly pageSize?: number;
  }): Promise<{ readonly items: readonly ClassicSearchResultItem[]; readonly total: number }>;
}

function getForumService(kernel: MoiradiKernel): ClassicForumServicePort | null {
  try {
    return kernel.getService<ClassicForumServicePort>('forum.service');
  } catch {
    return null;
  }
}

function getCreditService(kernel: MoiradiKernel): ClassicCreditServicePort | null {
  try {
    return kernel.getService<ClassicCreditServicePort>('credit.service');
  } catch {
    return null;
  }
}

function getSearchService(kernel: MoiradiKernel): ClassicSearchServicePort | null {
  try {
    return kernel.getService<ClassicSearchServicePort>('search.service');
  } catch {
    return null;
  }
}

function formatClassicDate(date: Date | string): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function roleTitleForProfile(profile: PublicUserProfile | undefined): {
  readonly title: string;
  readonly stars: number;
  readonly adminid: number;
  readonly groupid: number;
} {
  const slugs = profile?.roleSlugs ?? [];
  if (slugs.includes('admin')) {
    return { title: '管理员', stars: 9, adminid: 1, groupid: 1 };
  }
  if (slugs.includes('super_moderator')) {
    return { title: '超级版主', stars: 8, adminid: 2, groupid: 2 };
  }
  if (slugs.includes('moderator')) {
    return { title: '版主', stars: 7, adminid: 3, groupid: 3 };
  }
  return { title: '注册会员', stars: 2, adminid: 0, groupid: 4 };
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
  readonly rawBody?: string;
  readonly adminStore?: AdminStore;
  readonly userProfileStore?: UserProfileStore;
}): Promise<Record<string, unknown> | undefined> {
  const { classicRoute, kernel, auth, rawBody, adminStore, userProfileStore } = input;
  const forumService = getForumService(kernel);
  const creditService = getCreditService(kernel);
  const searchService = getSearchService(kernel);

  let siteName = 'Moiradi';
  let totalMembers = 0;
  let newestUsername = '';
  if (adminStore) {
    try {
      const [setting, usersPage] = await Promise.all([
        adminStore.getSetting('site.name').catch(() => null),
        adminStore.listUsers({ page: 1, pageSize: 5 }).catch(() => null),
      ]);
      if (typeof setting?.valueJson === 'string' && setting.valueJson.trim() !== '') {
        siteName = setting.valueJson.trim();
      }
      if (usersPage) {
        totalMembers = usersPage.total;
        const newest = usersPage.items[usersPage.items.length - 1] ?? usersPage.items[0];
        if (newest) {
          newestUsername = newest.username;
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }

  let viewerCredits = 0;
  if (auth.userId !== null && creditService?.isEnabled()) {
    try {
      const balances = await creditService.getUserBalances(auth.userId);
      viewerCredits = balances.reduce((sum, b) => sum + b.balance, 0);
    } catch {
      // Non-fatal fallback
    }
  }

  const isModerator =
    auth.roleSlugs.includes('admin') ||
    auth.roleSlugs.includes('super_moderator') ||
    auth.roleSlugs.includes('moderator');

  const baseG: Record<string, unknown> = {
    setting: { bbname: siteName, sitename: siteName, siteurl: '/' },
    cache: {
      userstats: {
        totalmembers: totalMembers,
        newsetuser: newestUsername,
      },
    },
    member: {
      credits: viewerCredits,
    },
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
          let lastPostObj: Record<string, unknown> | string = '';
          try {
            const latest = await forumService.listThreads({
              forumId: board.id,
              page: 1,
              pageSize: 1,
            });
            const top = latest.items[0];
            if (top) {
              let authorName = top.authorId ? `user_${top.authorId}` : 'Guest';
              if (top.authorId && userProfileStore) {
                const profs = await userProfileStore.findPublicProfilesByIds([top.authorId]);
                const p = profs.get(top.authorId);
                if (p) authorName = p.username;
              }
              lastPostObj = {
                tid: top.id,
                subject: top.subject,
                dateline: formatClassicDate(top.lastPostAt),
                author: `<a href="/home.php?mod=space&username=${encodeURIComponent(authorName)}">${escapeHtml(authorName)}</a>`,
              };
            }
          } catch {
            // Keep empty lastPostObj so Discuz! renders "从未"
          }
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
            lastpost: lastPostObj,
          };
        }
        catlist[String(cat.id)] = {
          fid: cat.id,
          name: cat.name,
          forums: childIds,
          forumcolumns: 0,
          forumcolwidth: '',
          collapseimg: 'collapsed_no.gif',
          collapseicon: '_no',
          moderators: '',
          extra: {},
        };
      }
    }

    return {
      template: 'forum/discuz',
      navtitle: '论坛',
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
    let parentCatHtml = '';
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
        if (forum.parentId) {
          try {
            const parent = await forumService.getForum(forum.parentId);
            parentCatHtml = `<em>&rsaquo;</em> <a href="/forum.php?gid=${parent.id}">${escapeHtml(parent.name)}</a>`;
          } catch {
            // Omit parent crumb if unavailable
          }
        }
        const listed = await forumService.listThreads({ forumId: fid, page, pageSize: 50 });

        // Honor Classic forumdisplay query filters (`filter`, `digest`, `orderby`, `dateline`)
        const {
          filter: rawFilter,
          digest: rawDigest,
          orderby: rawOrderby,
          dateline: rawDateline,
        } = classicRoute.params;
        const filterParam = (rawFilter ?? '').toLowerCase();
        const digestParam = rawDigest === '1';
        const orderbyParam = (rawOrderby ?? '').toLowerCase();
        const datelineWindowSec = Number.parseInt(rawDateline ?? '0', 10);

        let filteredThreads = [...listed.items];
        if (filterParam === 'digest' || digestParam) {
          filteredThreads = filteredThreads.filter((t) => t.isFeatured);
        }
        if (Number.isSafeInteger(datelineWindowSec) && datelineWindowSec > 0) {
          const cutoffMs = Date.now() - datelineWindowSec * 1000;
          filteredThreads = filteredThreads.filter(
            (t) => new Date(t.createdAt).getTime() >= cutoffMs,
          );
        }
        if (orderbyParam === 'dateline' || filterParam === 'author') {
          filteredThreads.sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
          );
        } else if (orderbyParam === 'replies') {
          filteredThreads.sort((a, b) => b.repliesCount - a.repliesCount);
        } else if (orderbyParam === 'views') {
          filteredThreads.sort((a, b) => b.viewsCount - a.viewsCount);
        } else if (orderbyParam === 'heats' || filterParam === 'heat' || filterParam === 'hot') {
          filteredThreads.sort(
            (a, b) => b.viewsCount + b.repliesCount * 5 - (a.viewsCount + a.repliesCount * 5),
          );
        }

        const uids = new Set<number>();
        for (const t of filteredThreads) {
          if (t.authorId) uids.add(t.authorId);
          if (t.lastPosterId) uids.add(t.lastPosterId);
        }
        const profiles =
          userProfileStore && uids.size > 0
            ? await userProfileStore.findPublicProfilesByIds([...uids])
            : new Map<number, PublicUserProfile>();

        for (const t of filteredThreads) {
          const authorProfile = t.authorId ? profiles.get(t.authorId) : undefined;
          const lastProfile = t.lastPosterId ? profiles.get(t.lastPosterId) : authorProfile;
          const authorLabel =
            authorProfile?.username ?? (t.authorId ? `user_${t.authorId}` : 'Guest');
          const lastLabel =
            lastProfile?.username ?? (t.lastPosterId ? `user_${t.lastPosterId}` : authorLabel);
          threadlist.push({
            tid: t.id,
            icontid: t.id,
            fid: t.forumId,
            subject: t.subject,
            author: authorLabel,
            authorid: t.authorId ?? 0,
            dateline: formatClassicDate(t.createdAt),
            views: t.viewsCount,
            replies: t.repliesCount,
            allreplies: t.repliesCount,
            lastposter: lastLabel,
            lastposterenc: encodeURIComponent(lastLabel),
            lastpost: formatClassicDate(t.lastPostAt),
            displayorder: t.pinScope !== 'none' ? 1 : 0,
            digest: t.isFeatured ? 1 : 0,
            special: 0,
            attachment: 0,
            icon: -1,
            stamp: -1,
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
      navigation: `${parentCatHtml} <em>&rsaquo;</em> <a href="/forum.php?mod=forumdisplay&fid=${fid}">${escapeHtml(forumName)}</a>`,
      subexists: false,
      sublist: [],
      forum_threadcount: threadlist.length,
      fastpost: auth.userId !== null ? 1 : 0,
      allowfastpost: auth.userId !== null ? 1 : 0,
      allowpost: auth.userId !== null ? 1 : 0,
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
          rank: 1,
          oldrank: 1,
          status: 1,
          ismoderator: isModerator ? 1 : 0,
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
    let authorUsername = 'Guest';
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
        const listed = await forumService.listPosts({ threadId: tid, page, pageSize: 50 });
        const { authorid: rawAuthorId, ordertype: rawOrderType } = classicRoute.params;
        const filterAuthorId = Number.parseInt(rawAuthorId ?? '0', 10);
        const orderType = rawOrderType === '1';

        let visiblePosts = [...listed.items];
        if (Number.isSafeInteger(filterAuthorId) && filterAuthorId > 0) {
          visiblePosts = visiblePosts.filter((p) => p.authorId === filterAuthorId);
        }
        if (orderType) {
          visiblePosts.reverse();
        }

        const uids = new Set<number>();
        if (authorId > 0) uids.add(authorId);
        for (const p of visiblePosts) {
          if (p.authorId) uids.add(p.authorId);
        }
        const profiles =
          userProfileStore && uids.size > 0
            ? await userProfileStore.findPublicProfilesByIds([...uids])
            : new Map<number, PublicUserProfile>();

        if (authorId > 0) {
          authorUsername = profiles.get(authorId)?.username ?? `user_${authorId}`;
        }

        for (const post of visiblePosts) {
          const rendered = await forumService.renderPostForViewer(post, {
            userId: auth.userId,
            roleSlugs: auth.roleSlugs,
          });
          const profile = post.authorId ? profiles.get(post.authorId) : undefined;
          const authorName =
            profile?.username ?? (post.authorId ? `user_${post.authorId}` : 'Guest');
          const roleMeta = roleTitleForProfile(profile);
          const uid = post.authorId ?? 0;
          postlist[String(post.id)] = {
            pid: post.id,
            tid: post.threadId,
            fid: post.forumId,
            first: post.isFirst ? 1 : 0,
            position: post.position,
            number: post.position,
            author: authorName,
            authorid: uid,
            username: authorName,
            usernameenc: encodeURIComponent(authorName),
            avatar:
              uid > 0
                ? `<img src="/api/v1/users/${uid}/avatar?size=middle" alt="${escapeHtml(authorName)}" />`
                : '',
            subject: post.subject,
            message: rendered.html,
            dateline: formatClassicDate(post.createdAt),
            anonymous: post.isAnonymous ? 1 : 0,
            status: 0,
            memberstatus: 0,
            invisible: 0,
            groupid: roleMeta.groupid,
            adminid: roleMeta.adminid,
            posts: profile?.postsCount ?? 1,
            threads: profile?.threadsCount ?? 1,
            credits: 0,
            authortitle: roleMeta.title,
            stars: roleMeta.stars,
            signature: profile?.signatureRaw ?? '',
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
      author: authorUsername,
      authorid: authorId,
      views,
      replies,
      allreplies: replies,
      displayorder: 0,
      digest: 0,
      closed: isLocked ? 1 : 0,
      special: 0,
      price: 0,
      readperm: 0,
    };

    const { action: rawAction } = classicRoute.params;
    const isPrintable = (rawAction ?? '').toLowerCase() === 'printable';

    return {
      template: isPrintable ? 'forum/viewthread_printable' : 'forum/viewthread',
      navtitle: threadSubject,
      fid,
      tid,
      page,
      multipage: '',
      navigation: `<em>&rsaquo;</em> <a href="/forum.php?mod=forumdisplay&fid=${fid}">${escapeHtml(forumName)}</a>`,
      upnavlink: `/forum.php?mod=forumdisplay&fid=${fid}`,
      showavatars: 1,
      allowpostreply: isLocked ? 0 : 1,
      allowfastpost: auth.userId !== null && !isLocked ? 1 : 0,
      fastpost: auth.userId !== null && !isLocked ? 1 : 0,
      postno: {
        '0': '楼',
        '1': '楼主',
        '2': '沙发',
        '3': '板凳',
        '4': '地板',
      },
      postlist,
      G: {
        ...baseG,
        fid,
        tid,
        forum: { fid, name: forumName, status: 1, ismoderator: isModerator ? 1 : 0 },
        thread: threadObj,
        forum_thread: threadObj,
      },
    };
  }

  if (classicRoute.script === 'forum' && classicRoute.mod === 'guide') {
    const { view: rawViewParam, page: rawGuidePage } = classicRoute.params;
    const rawView = (rawViewParam ?? 'new').toLowerCase();
    const view = ['hot', 'digest', 'new', 'newthread', 'sofa', 'my', 'index'].includes(rawView)
      ? rawView
      : 'new';
    const page = Math.max(1, Number.parseInt(rawGuidePage ?? '1', 10) || 1);
    const guideTab = view === 'hot' ? 'hot' : view === 'digest' ? 'featured' : 'latest';
    const forumNames: Record<string, { readonly name: string }> = {};

    if (forumService) {
      try {
        const tree = await forumService.getForumTree(false);
        for (const node of tree) {
          forumNames[String(node.forum.id)] = { name: node.forum.name };
          for (const child of node.children) {
            forumNames[String(child.forum.id)] = { name: child.forum.name };
          }
        }
      } catch {
        // Fallback
      }
    }

    let items: readonly ThreadRecord[] = [];
    if (view === 'my' && auth.userId !== null && userProfileStore) {
      try {
        items = (await userProfileStore.listThreadsByAuthor(auth.userId, page, 25)).items;
      } catch {
        items = [];
      }
    } else if (userProfileStore) {
      try {
        items = (await userProfileStore.listGuideThreads(guideTab, page, 25)).items;
      } catch {
        items = [];
      }
    }
    if (view === 'sofa') {
      items = items.filter((t) => t.repliesCount === 0);
    } else if (view === 'my') {
      const { type: rawMyType } = classicRoute.params;
      const myType = (rawMyType ?? 'thread').toLowerCase();
      if (myType === 'reply') {
        items = items.filter((t) => t.repliesCount > 0);
      } else if (myType === 'postcomment') {
        items = [];
      }
    }

    const uids = new Set<number>();
    for (const t of items) {
      if (t.authorId) uids.add(t.authorId);
      if (t.lastPosterId) uids.add(t.lastPosterId);
    }
    const profiles =
      userProfileStore && uids.size > 0
        ? await userProfileStore.findPublicProfilesByIds([...uids])
        : new Map<number, PublicUserProfile>();

    const guideList = items.map((t) => {
      const authorName =
        (t.authorId ? profiles.get(t.authorId)?.username : undefined) ??
        (t.authorId ? `user_${t.authorId}` : 'Guest');
      const lastName =
        (t.lastPosterId ? profiles.get(t.lastPosterId)?.username : undefined) ?? authorName;
      return {
        tid: t.id,
        icontid: t.id,
        fid: t.forumId,
        subject: t.subject,
        author: authorName,
        authorid: t.authorId ?? 0,
        dateline: formatClassicDate(t.createdAt),
        views: t.viewsCount,
        replies: t.repliesCount,
        allreplies: t.repliesCount,
        heats: t.viewsCount + t.repliesCount * 5,
        lastposter: lastName,
        lastposterenc: encodeURIComponent(lastName),
        lastpost: formatClassicDate(t.lastPostAt),
        displayorder: t.pinScope !== 'none' ? 1 : 0,
        digest: t.isFeatured ? 1 : 0,
        special: 0,
        attachment: 0,
        icon: -1,
        stamp: -1,
        folder: t.isLocked ? 'lock' : 'common',
        id: `normalthread_${t.id}`,
        highlight: '',
        typehtml: '',
        sorthtml: '',
      };
    });

    const guideLang: Record<string, string> = {
      guide_index: '导读首页',
      guide_index_description: '精选社区最新与热门话题',
      guide_hot: '最新热门',
      guide_hot_description: '按浏览与回复热度排序的主题',
      guide_digest: '最新精华',
      guide_digest_description: '版主加精推荐的优质主题',
      guide_new: '最新回复',
      guide_new_description: '按最新回复时间排序的活跃主题',
      guide_newthread: '最新发表',
      guide_newthread_description: '最新发布的新话题',
      guide_sofa: '抢沙发',
      guide_sofa_description: '尚无回复等待您来抢沙发的主题',
      guide_my: '我的帖子',
      guide_my_description: '您发表过的主题列表',
    };

    const listBucket = {
      threadcount: guideList.length,
      threadlist: guideList,
      forumnames: forumNames,
    };

    return {
      template: 'forum/guide',
      navtitle: guideLang[`guide_${view}`] ?? '导读',
      view,
      currentview: {
        hot: view === 'hot' ? 'class="a"' : '',
        digest: view === 'digest' ? 'class="a"' : '',
        new: view === 'new' ? 'class="a"' : '',
        newthread: view === 'newthread' ? 'class="a"' : '',
        sofa: view === 'sofa' ? 'class="a"' : '',
        my: view === 'my' ? 'class="a"' : '',
      },
      lang: guideLang,
      data: view === 'index' ? { hot: listBucket, new: listBucket } : { [view]: listBucket },
      navigation: `<em>&rsaquo;</em> <a href="/forum.php?mod=guide&view=${view}">${guideLang[`guide_${view}`] ?? '导读'}</a>`,
      multipage: '',
      extra: '',
      G: baseG,
    };
  }

  if (classicRoute.script === 'member') {
    const {
      infloat: rawInfloat,
      handlekey: rawHandlekey,
      viewlostpw: rawViewLostPw,
      loginerror: rawLoginError,
    } = classicRoute.params;
    const loginGet: Record<string, string> = {
      ...(rawInfloat ? { infloat: rawInfloat } : {}),
      ...(rawHandlekey ? { handlekey: rawHandlekey } : {}),
      ...(rawViewLostPw !== undefined ? { viewlostpw: rawViewLostPw || '1' } : {}),
    };
    const loginErrorBanner =
      rawLoginError === '1'
        ? '<p class="alert_error" style="margin:8px 0;color:#c00;">用户名或密码错误，请重试。</p>'
        : '';
    const { setting: rawBaseSetting } = baseG;
    const existingSetting =
      typeof rawBaseSetting === 'object' && rawBaseSetting !== null
        ? (rawBaseSetting as Record<string, unknown>)
        : {};
    const { pluginhooks: rawExistingHooks } = existingSetting;
    const existingHooks =
      typeof rawExistingHooks === 'object' && rawExistingHooks !== null
        ? (rawExistingHooks as Record<string, unknown>)
        : {};
    return {
      template: 'member/login',
      navtitle: '登录',
      auth: '',
      username: '',
      invite: '',
      loginhash: 'L0001',
      seccodecheck: 0,
      secqaacheck: 0,
      secchecklogin2: 0,
      questionexist: 0,
      cookietimecheck: '',
      GET: loginGet,
      G: {
        ...baseG,
        setting: {
          ...existingSetting,
          ...(loginErrorBanner
            ? { pluginhooks: { ...existingHooks, logging_top: loginErrorBanner } }
            : {}),
        },
      },
    };
  }

  if (classicRoute.script === 'search') {
    const bodyParams = rawBody ? new URLSearchParams(rawBody) : new URLSearchParams();
    const {
      srchtxt: rawSrchtxt,
      kw: rawKw,
      q: rawQ,
      adv: rawAdv,
      page: rawSearchPage,
    } = classicRoute.params;
    const srchtxt = (
      bodyParams.get('srchtxt') ??
      bodyParams.get('q') ??
      rawSrchtxt ??
      rawKw ??
      rawQ ??
      ''
    ).trim();
    const isAdv = rawAdv === 'yes' && !srchtxt;
    const page = Math.max(1, Number.parseInt(rawSearchPage ?? '1', 10) || 1);

    const forumNameMap = new Map<number, string>();
    let forumSelectHtml = '<option value="all" selected="selected">全部版块</option>';
    if (forumService) {
      try {
        const tree = await forumService.getForumTree(false);
        for (const node of tree) {
          forumNameMap.set(node.forum.id, node.forum.name);
          for (const child of node.children) {
            forumNameMap.set(child.forum.id, child.forum.name);
            forumSelectHtml += `<option value="${child.forum.id}">${escapeHtml(child.forum.name)}</option>`;
          }
        }
      } catch {
        // Fallback
      }
    }

    const searchThreadList: Array<Record<string, unknown>> = [];
    if (srchtxt) {
      let hits: readonly ClassicSearchResultItem[] = [];
      if (searchService) {
        try {
          const res = await searchService.search({ query: srchtxt, page, pageSize: 20 });
          hits = res.items;
        } catch {
          hits = [];
        }
      }
      const uids = new Set<number>();
      for (const h of hits) {
        if (h.authorId) uids.add(h.authorId);
      }
      const profiles =
        userProfileStore && uids.size > 0
          ? await userProfileStore.findPublicProfilesByIds([...uids])
          : new Map<number, PublicUserProfile>();

      for (const h of hits) {
        const authorName =
          (h.authorId ? profiles.get(h.authorId)?.username : undefined) ??
          (h.authorId ? `user_${h.authorId}` : 'Guest');
        const snippetText = (h.snippet ?? h.contentRaw ?? '').slice(0, 180);
        searchThreadList.push({
          tid: h.threadId,
          realtid: h.threadId,
          fid: h.forumId,
          subject: escapeHtml(h.subject),
          message: escapeHtml(snippetText),
          replies: h.repliesCount,
          views: h.viewsCount,
          dateline: formatClassicDate(h.lastPostAt),
          author: authorName,
          authorid: h.authorId ?? 0,
          forumname: forumNameMap.get(h.forumId) ?? `版块 #${h.forumId}`,
          price: 0,
          readperm: 0,
          highlight: '',
          displayorder: 0,
        });
      }
    }

    return {
      template: isAdv ? 'search/forum_adv' : 'search/forum',
      navtitle: srchtxt ? `搜索: ${srchtxt}` : '搜索',
      slist: [],
      srchtxt,
      keyword: srchtxt,
      searchid: srchtxt ? 1 : 0,
      index: { keywords: encodeURIComponent(srchtxt), num: searchThreadList.length },
      threadlist: searchThreadList,
      modfid: 0,
      multipage: '',
      forumselect: forumSelectHtml,
      srchfilterchecked: { all: ' checked="checked"', digest: '', top: '' },
      specialchecked: {},
      fulltextchecked: '',
      srchuname: '',
      GET: srchtxt ? { searchsubmit: 'yes', srchtxt } : {},
      G: baseG,
    };
  }

  if (classicRoute.script === 'portal') {
    return {
      template: 'portal/index',
      navtitle: '门户',
      G: baseG,
    };
  }

  if (classicRoute.script === 'home') {
    return buildClassicHomeViewModel({
      classicRoute,
      kernel,
      auth,
      baseG,
      viewerCredits,
      ...(userProfileStore !== undefined ? { userProfileStore } : {}),
    });
  }

  return undefined;
}
