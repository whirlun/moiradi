import type {
  CreditLedgerRecord,
  CurrencyRecord,
  DmConversationSummary,
  ForumRecord,
  NotificationRecord,
  PublicUserProfile,
  ThreadRecord,
  UserProfileStore,
} from '@moiradi/db';
import type { MoiradiKernel, RequestAuthContext } from '@moiradi/kernel';
import type { ClassicRoute } from '@moiradi/plugin-php-compat';

interface ClassicHomeForumServicePort {
  getForumTree(includeHidden?: boolean): Promise<
    readonly {
      readonly forum: ForumRecord;
      readonly children: readonly { readonly forum: ForumRecord }[];
    }[]
  >;
}

interface ClassicHomeCreditServicePort {
  isEnabled(): boolean;
  listCurrencies(includeDisabled?: boolean): Promise<readonly CurrencyRecord[]>;
  getUserBalances(
    userId: number,
  ): Promise<readonly { readonly currencyId: number; readonly balance: number }[]>;
  listLedger(options: {
    readonly userId: number;
    readonly page?: number;
    readonly pageSize?: number;
  }): Promise<{ readonly items: readonly CreditLedgerRecord[]; readonly total: number }>;
}

interface ClassicHomeNotificationServicePort {
  listForUser(
    userId: number,
    options?: { readonly page?: number; readonly pageSize?: number },
  ): Promise<{ readonly items: readonly NotificationRecord[]; readonly total: number }>;
}

interface ClassicHomeDmServicePort {
  listConversations(
    userId: number,
    options?: { readonly page?: number; readonly pageSize?: number },
  ): Promise<{ readonly items: readonly DmConversationSummary[]; readonly total: number }>;
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatClassicDate(date: Date | string): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

function toUnixSec(date: Date | string): number {
  const d = date instanceof Date ? date : new Date(date);
  return Number.isNaN(d.getTime()) ? Math.floor(Date.now() / 1000) : Math.floor(d.getTime() / 1000);
}

function roleInfoFromSlugs(slugs: readonly string[]): {
  readonly title: string;
  readonly stars: number;
  readonly adminid: number;
  readonly groupid: number;
} {
  if (slugs.includes('admin')) {
    return { title: '管理员', stars: 9, adminid: 1, groupid: 1 };
  }
  if (slugs.includes('super_moderator')) {
    return { title: '超级版主', stars: 8, adminid: 2, groupid: 2 };
  }
  if (slugs.includes('moderator')) {
    return { title: '版主', stars: 7, adminid: 3, groupid: 3 };
  }
  if (slugs.includes('guest') || slugs.length === 0) {
    return { title: '游客', stars: 0, adminid: 0, groupid: 7 };
  }
  return { title: '注册会员', stars: 2, adminid: 0, groupid: 4 };
}

function getOptionalService<T>(kernel: MoiradiKernel, token: string): T | null {
  try {
    return kernel.getService<T>(token) ?? null;
  } catch {
    return null;
  }
}

async function buildForumNameMap(
  forumService: ClassicHomeForumServicePort | null,
): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  if (!forumService) return map;
  try {
    const tree = await forumService.getForumTree(false);
    for (const node of tree) {
      map.set(node.forum.id, node.forum.name);
      for (const child of node.children) {
        map.set(child.forum.id, child.forum.name);
      }
    }
  } catch {
    // Fallback to empty map
  }
  return map;
}

/**
 * Hydrates real Discuz! X3.5 `home/*` Classic `.htm` templates from Moiradi Ring-1 services
 * so users browsing Classic stay inside Classic for Profile, PM, Notices, Favorites, My Threads,
 * Settings, Credits, and Usergroup pages (Unit 8.7).
 */
export async function buildClassicHomeViewModel(input: {
  readonly classicRoute: ClassicRoute;
  readonly kernel: MoiradiKernel;
  readonly auth: RequestAuthContext;
  readonly baseG: Record<string, unknown>;
  readonly viewerCredits: number;
  readonly userProfileStore?: UserProfileStore;
}): Promise<Record<string, unknown>> {
  const { classicRoute, kernel, auth, baseG, viewerCredits, userProfileStore } = input;
  const mod = classicRoute.mod.toLowerCase();
  const params = classicRoute.params;
  const {
    page: rawPage,
    ac: rawAc,
    op: rawOp,
    saved: rawSaved,
    do: rawDo,
    uid: rawUid,
    username: rawUsername,
  } = params;
  const page = Math.max(1, Number.parseInt(rawPage ?? '1', 10) || 1);
  const { setting: baseSetting, member: baseMember, cache: baseCache, group: baseGroup } = baseG;

  const forumService = getOptionalService<ClassicHomeForumServicePort>(kernel, 'forum.service');
  const creditService = getOptionalService<ClassicHomeCreditServicePort>(kernel, 'credit.service');
  const notifService = getOptionalService<ClassicHomeNotificationServicePort>(
    kernel,
    'notifications.service',
  );
  const dmService = getOptionalService<ClassicHomeDmServicePort>(kernel, 'dm.service');

  // --- 1. `home.php?mod=spacecp` (Settings: Profile, Credits, Usergroup, Privacy) ---
  if (mod === 'spacecp') {
    const ac = (rawAc ?? 'profile').toLowerCase();
    const op = (rawOp ?? '').toLowerCase();

    // 1a. Credits (`home.php?mod=spacecp&ac=credit`)
    if (ac === 'credit') {
      const effectiveOp = op === 'log' || op === 'rule' || op === 'transfer' ? op : 'base';
      const extcredits: Record<string, Record<string, unknown>> = {};
      const memberExt: Record<string, number> = {};
      const currencyById = new Map<
        number,
        { readonly slot: number; readonly name: string; readonly unit: string }
      >();
      let totalCredits = viewerCredits;

      if (creditService?.isEnabled()) {
        try {
          const currencies = await creditService.listCurrencies(false);
          currencies.forEach((c, idx) => {
            const slot = c.legacySlot ?? idx + 1;
            currencyById.set(c.id, { slot, name: c.name, unit: c.unit });
            extcredits[String(slot)] = {
              title: c.name,
              unit: c.unit,
              img: '',
              ratio: 0,
              allowexchangein: 0,
              allowexchangeout: 0,
            };
            memberExt[`extcredits${slot}`] = 0;
          });
          if (auth.userId !== null) {
            const balances = await creditService.getUserBalances(auth.userId);
            totalCredits = 0;
            for (const b of balances) {
              totalCredits += b.balance;
              const info = currencyById.get(b.currencyId);
              if (info) {
                memberExt[`extcredits${info.slot}`] = b.balance;
              }
            }
          }
        } catch {
          // Non-fatal fallback
        }
      }

      if (Object.keys(extcredits).length === 0) {
        extcredits['1'] = { title: '威望', unit: '', img: '' };
        extcredits['2'] = { title: '金钱', unit: '', img: '' };
        Object.assign(memberExt, { extcredits1: viewerCredits, extcredits2: 0 });
      }

      const loglist: Array<Record<string, unknown>> = [];
      if (auth.userId !== null && creditService?.isEnabled()) {
        try {
          const ledger = await creditService.listLedger({
            userId: auth.userId,
            page,
            pageSize: 20,
          });
          for (const row of ledger.items) {
            const cInfo = currencyById.get(row.currencyId);
            const sign = row.delta >= 0 ? '+' : '';
            loglist.push({
              operation: '',
              title: row.operation || '积分变动',
              optype: row.operation || '积分变动',
              credit: `${cInfo?.name ?? '积分'} ${sign}${row.delta} ${cInfo?.unit ?? ''}`.trim(),
              opinfo: row.reason || row.operation,
              text: row.reason || row.operation,
              dateline: formatClassicDate(row.createdAt),
            });
          }
        } catch {
          // Empty ledger fallback
        }
      }

      const templateName =
        effectiveOp === 'log' ? 'home/spacecp_credit_log' : 'home/spacecp_credit_base';

      return {
        template: templateName,
        navtitle: '积分',
        actives: { credit: ' class="a"' },
        opactives: { [effectiveOp === 'rule' ? 'base' : effectiveOp]: ' class="a"' },
        creditsformulaexp: '总积分 = 各启用积分之和',
        loglist,
        otherinfo: {},
        multipage: '',
        multi: '',
        is_enable_pay: 0,
        GET: { ac: 'credit', op: effectiveOp === 'rule' ? 'base' : effectiveOp },
        G: {
          ...baseG,
          setting: {
            ...((baseSetting as Record<string, unknown> | undefined) ?? {}),
            creditstrans: 1,
            extcredits,
          },
          member: {
            ...((baseMember as Record<string, unknown> | undefined) ?? {}),
            credits: totalCredits,
            ...memberExt,
          },
        },
      };
    }

    // 1b. Usergroup (`home.php?mod=spacecp&ac=usergroup`)
    if (ac === 'usergroup') {
      const role = roleInfoFromSlugs(auth.roleSlugs);
      const isMod = role.adminid > 0;
      const isLoggedIn = auth.userId !== null;
      const bperms = ['allowvisit', 'readaccess', 'allowsearch'];
      const pperms = ['allowpost', 'allowreply', 'allowpostpoll'];
      const sperms = ['allowsendpm', 'maxsigsize'];
      const aperms = ['allowgetattach', 'allowpostattach'];
      const permlang: Record<string, string> = {
        perms_allowvisit: '访问论坛',
        perms_readaccess: '阅读权限',
        perms_allowsearch: '使用搜索',
        perms_allowpost: '发新话题',
        perms_allowreply: '发表回复',
        perms_allowpostpoll: '发起投票',
        perms_allowsendpm: '发送短消息',
        perms_maxsigsize: '个人签名',
        perms_allowgetattach: '下载附件',
        perms_allowpostattach: '上传附件',
      };
      const maingroup: Record<string, unknown> = {
        groupid: role.groupid,
        grouptitle: role.title,
        stars: role.stars,
        allowvisit: 1,
        readaccess: isMod ? 200 : isLoggedIn ? 20 : 10,
        allowsearch: 1,
        allowpost: isLoggedIn ? 1 : 0,
        allowreply: isLoggedIn ? 1 : 0,
        allowpostpoll: isLoggedIn ? 1 : 0,
        allowsendpm: isLoggedIn ? 1 : 0,
        maxsigsize: isLoggedIn ? 200 : 0,
        allowgetattach: 1,
        allowpostattach: isLoggedIn ? 1 : 0,
        _bperms: bperms,
        _pperms: pperms,
        _sperms: sperms,
        _aperms: aperms,
      };
      return {
        template: 'home/spacecp_usergroup',
        navtitle: '用户组',
        do: '',
        actives: { usergroup: ' class="a"' },
        activeus: { usergroup: ' class="a"' },
        space: {
          uid: auth.userId ?? 0,
          username: auth.username || '游客',
          credits: viewerCredits,
        },
        bperms,
        pperms,
        sperms,
        aperms,
        permlang,
        maingroup,
        group: null,
        usermoney: viewerCredits,
        GET: { ac: 'usergroup' },
        G: {
          ...baseG,
          cache: {
            ...((baseCache as Record<string, unknown> | undefined) ?? {}),
            usergroups: {
              [String(role.groupid)]: {
                grouptitle: role.title,
                stars: role.stars,
                pubtype: '',
              },
            },
          },
        },
      };
    }

    // 1c. Default `spacecp` Profile Settings (`home.php?mod=spacecp` / `ac=profile` / `ac=privacy`)
    let profile: PublicUserProfile | null = null;
    if (auth.userId !== null && userProfileStore) {
      const map = await userProfileStore.findPublicProfilesByIds([auth.userId]);
      profile = map.get(auth.userId) ?? null;
    }

    const displayName = profile?.displayName ?? auth.username ?? '';
    const bio = profile?.bio ?? '';
    const location = profile?.location ?? '';
    const website = profile?.website ?? '';
    const signatureRaw = profile?.signatureRaw ?? '';
    const savedNotice =
      rawSaved === '1' ? '<p class="tbms mtm" style="color:#2b7acd">个人资料已保存。</p>' : '';

    const settings: Record<string, Record<string, unknown>> = {
      displayName: { title: '昵称 / 显示名', available: 1, required: 0 },
      bio: { title: '个人简介', available: 1, required: 0 },
      location: { title: '所在地', available: 1, required: 0 },
      website: { title: '个人主页', available: 1, required: 0 },
    };
    const htmls: Record<string, string> = {
      displayName: `${savedNotice}<input type="text" name="displayName" id="displayName" class="px" value="${escapeHtml(displayName)}" />`,
      bio: `<textarea name="bio" id="bio" rows="3" cols="40" class="pt">${escapeHtml(bio)}</textarea>`,
      location: `<input type="text" name="location" id="location" class="px" value="${escapeHtml(location)}" />`,
      website: `<input type="text" name="website" id="website" class="px" value="${escapeHtml(website)}" placeholder="https://" />`,
    };

    const operation = op === 'password' ? 'password' : 'base';
    return {
      template: 'home/spacecp_profile',
      navtitle: '设置',
      validate: 0,
      operation,
      actives: { [operation === 'password' ? 'password' : 'profile']: ' class="a"' },
      opactives: { [operation]: ' class="a"' },
      vid: 0,
      showbtn: 1,
      allowcstatus: 0,
      allowitems: ['displayName', 'bio', 'location', 'website', 'sightml'],
      settings,
      htmls,
      privacy: {},
      space: {
        uid: auth.userId ?? 0,
        username: auth.username || '游客',
        email: '',
        sightml: signatureRaw,
        customstatus: '',
        timeoffset: '8',
      },
      GET: { ac: 'profile', op: operation },
      G: {
        ...baseG,
        group: {
          ...((baseGroup as Record<string, unknown> | undefined) ?? {}),
          maxsigsize: 200,
          allowsigbbcode: 0,
          allowsigimgcode: 0,
        },
      },
    };
  }

  // --- 2. `home.php?mod=space&do=pm` (Messages / DMs) ---
  const doParam = (rawDo ?? '').toLowerCase();
  if (doParam === 'pm') {
    const pmList: Array<Record<string, unknown>> = [];
    if (auth.userId !== null && dmService) {
      try {
        const convs = await dmService.listConversations(auth.userId, { page, pageSize: 20 });
        for (const c of convs.items) {
          pmList.push({
            plid: c.id,
            pmtype: c.type === 'group' ? 2 : 1,
            touid: c.creatorId === auth.userId ? c.id : c.creatorId,
            tousername: c.subject || `对话 #${c.id}`,
            subject: c.subject || `对话 #${c.id}`,
            lastauthorid: c.creatorId,
            lastauthor: c.subject || `用户 #${c.creatorId}`,
            lastsummary: c.subject || '点击查看会话详情',
            lastdateline: toUnixSec(c.lastMessageAt),
            isnew: c.unreadCount > 0 ? 1 : 0,
            pmnum: Math.max(1, c.unreadCount),
            members: 2,
            daterange: 3,
          });
        }
      } catch {
        // Keep empty list fallback
      }
    }

    return {
      template: 'home/space_pm',
      navtitle: '消息',
      filter: 'privatepm',
      actives: { privatepm: ' class="a"', newpm: '', announcepm: '' },
      newpm: 0,
      list: pmList,
      grouppms: [],
      multi: '',
      GET: { do: 'pm', filter: 'privatepm', subop: '' },
      G: baseG,
    };
  }

  // --- 3. `home.php?mod=space&do=notice` (Notifications) ---
  if (doParam === 'notice') {
    const noticeList: Array<Record<string, unknown>> = [];
    if (auth.userId !== null && notifService) {
      try {
        const res = await notifService.listForUser(auth.userId, { page, pageSize: 20 });
        for (const n of res.items) {
          noticeList.push({
            id: n.id,
            authorid: n.actorUserId ?? 0,
            note: `<strong>${escapeHtml(n.title)}</strong>${n.body ? ` — ${escapeHtml(n.body)}` : ''}`,
            dateline: toUnixSec(n.createdAt),
            new: n.readAt === null ? 1 : 0,
            rowid: '',
            style: n.readAt === null ? 'font-weight:700' : '',
          });
        }
      } catch {
        // Keep empty list
      }
    }

    return {
      template: 'home/space_notice',
      navtitle: '提醒',
      view: 'all',
      list: noticeList,
      new: 0,
      multi: '',
      readtag: {},
      GET: { do: 'notice', view: 'all' },
      G: {
        ...baseG,
        notice_structure: {},
      },
    };
  }

  // --- 4. `home.php?mod=space&do=favorite` (Bookmarks / Favorites) ---
  if (doParam === 'favorite') {
    const favMap: Record<string, Record<string, unknown>> = {};
    if (auth.userId !== null && userProfileStore) {
      try {
        const res = await userProfileStore.listBookmarkedThreads(auth.userId, page, 20);
        for (const t of res.items) {
          favMap[String(t.id)] = {
            id: t.id,
            url: `/forum.php?mod=viewthread&tid=${t.id}`,
            title: t.subject,
            dateline: toUnixSec(t.createdAt),
            icon: '<i class="fico-thread fc-n"></i> ',
            description: '',
          };
        }
      } catch {
        // Keep empty favorites
      }
    }

    return {
      template: 'home/space_favorite',
      navtitle: '收藏',
      diymode: 0,
      list: favMap,
      multi: '',
      actives: { all: ' class="a"' },
      GET: { do: 'favorite', type: 'all' },
      G: baseG,
    };
  }

  // --- Resolve target user profile for `do=thread` & default Profile page ---
  let targetProfile: PublicUserProfile | null = null;
  const reqUid = Number.parseInt(rawUid ?? '0', 10);
  const reqUsername = (rawUsername ?? '').trim();

  if (userProfileStore) {
    if (reqUsername) {
      targetProfile = await userProfileStore.findPublicProfileByUsername(reqUsername);
    } else if (Number.isSafeInteger(reqUid) && reqUid > 0) {
      const m = await userProfileStore.findPublicProfilesByIds([reqUid]);
      targetProfile = m.get(reqUid) ?? null;
    } else if (auth.userId !== null) {
      const m = await userProfileStore.findPublicProfilesByIds([auth.userId]);
      targetProfile = m.get(auth.userId) ?? null;
    }
  }

  const targetUid = targetProfile?.id ?? (reqUid > 0 ? reqUid : (auth.userId ?? 0));
  const targetUsername =
    targetProfile?.username ?? (reqUsername || auth.username || `user_${targetUid}`);
  const targetRole = roleInfoFromSlugs(
    targetProfile?.roleSlugs ?? (targetUid === auth.userId ? auth.roleSlugs : []),
  );

  let targetCredits = targetUid === auth.userId ? viewerCredits : 0;
  if (targetUid > 0 && targetUid !== auth.userId && creditService?.isEnabled()) {
    try {
      const bals = await creditService.getUserBalances(targetUid);
      targetCredits = bals.reduce((s, b) => s + b.balance, 0);
    } catch {
      // Non-fatal
    }
  }

  const spaceObj: Record<string, unknown> = {
    uid: targetUid,
    username: targetUsername,
    email: '',
    emailstatus: 1,
    threads: targetProfile?.threadsCount ?? 0,
    posts: Math.max(targetProfile?.postsCount ?? 0, targetProfile?.threadsCount ?? 0),
    credits: targetCredits,
    friends: 0,
    doings: 0,
    blogs: 0,
    albums: 0,
    sharings: 0,
    views: 0,
    sightml: targetProfile?.signatureRaw ?? '',
    spacenote: targetProfile?.bio ?? '',
    customstatus:
      targetProfile?.displayName && targetProfile.displayName !== targetUsername
        ? targetProfile.displayName
        : '',
    self: auth.userId !== null && auth.userId === targetUid ? 1 : 0,
    medals: [],
    regdate: targetProfile ? formatClassicDate(targetProfile.createdAt) : '',
    lastvisit: formatClassicDate(new Date()),
    lastactivity: formatClassicDate(new Date()),
    oltime: 1,
    group: {
      grouptitle: targetRole.title,
      stars: targetRole.stars,
      maxsigsize: 200,
    },
  };

  // --- 5. `home.php?mod=space&do=thread` (User's Threads) ---
  if (doParam === 'thread') {
    const forumNames = await buildForumNameMap(forumService);
    const threadList: Array<Record<string, unknown>> = [];
    const forumsMap: Record<string, string> = {};
    for (const [fid, fname] of forumNames.entries()) {
      forumsMap[String(fid)] = fname;
    }

    if (targetUid > 0 && userProfileStore) {
      try {
        const res = await userProfileStore.listThreadsByAuthor(targetUid, page, 20);
        for (const t of res.items as readonly ThreadRecord[]) {
          threadList.push({
            tid: t.id,
            fid: t.forumId,
            subject: t.subject,
            author: targetUsername,
            authorid: targetUid,
            dateline: formatClassicDate(t.createdAt),
            replies: t.repliesCount,
            views: t.viewsCount,
            lastpost: formatClassicDate(t.lastPostAt),
            lastposter: targetUsername,
            lastposterenc: encodeURIComponent(targetUsername),
            displayorder: t.pinScope !== 'none' ? 1 : 0,
            digest: t.isFeatured ? 1 : 0,
            special: 0,
            attachment: 0,
            folder: t.isLocked ? 'lock' : 'common',
            multipage: '',
            forumname: forumNames.get(t.forumId) ?? `版块 #${t.forumId}`,
          });
        }
      } catch {
        // Keep empty thread list
      }
    }

    return {
      template: 'home/space_thread',
      navtitle: `${targetUsername}的帖子`,
      diymode: 1,
      uid: targetUid,
      space: spaceObj,
      viewtype: 'thread',
      actives: { me: ' class="a"' },
      statusfield: 'displayorder',
      list: threadList,
      forums: forumsMap,
      index: { keywords: '' },
      multi: '',
      GET: { do: 'thread', view: 'me', type: 'thread' },
      G: baseG,
    };
  }

  // --- 6. Default `home.php?mod=space` (User Profile Page) ---
  const profilesList: Array<Record<string, string>> = [];
  if (targetProfile?.displayName) {
    profilesList.push({ title: '昵称', value: escapeHtml(targetProfile.displayName) });
  }
  if (targetProfile?.location) {
    profilesList.push({ title: '所在地', value: escapeHtml(targetProfile.location) });
  }
  if (targetProfile?.website) {
    profilesList.push({ title: '个人主页', value: escapeHtml(targetProfile.website) });
  }
  profilesList.push({ title: '用户组', value: escapeHtml(targetRole.title) });
  profilesList.push({ title: '积分', value: String(targetCredits) });

  return {
    template: 'home/space_profile',
    navtitle: `${targetUsername}的个人资料`,
    uid: targetUid,
    space: spaceObj,
    profiles: profilesList,
    isfriend: 0,
    flag: {},
    GET: { do: 'profile' },
    G: baseG,
  };
}
