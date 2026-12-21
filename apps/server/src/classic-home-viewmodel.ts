import type {
  CreditLedgerRecord,
  CurrencyRecord,
  DmConversationSummary,
  DmMessageRecord,
  DmStore,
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
  listForUser(options: {
    readonly userId: number;
    readonly page?: number;
    readonly pageSize?: number;
  }): Promise<{ readonly items: readonly NotificationRecord[]; readonly total: number }>;
}

interface ClassicHomeDmServicePort {
  listConversations(
    userId: number,
    page?: number,
    pageSize?: number,
  ): Promise<{ readonly items: readonly DmConversationSummary[]; readonly total: number }>;
  listMessages(
    conversationId: number,
    userId: number,
    page?: number,
    pageSize?: number,
  ): Promise<{ readonly items: readonly DmMessageRecord[]; readonly total: number }>;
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
 * Settings (Profile/Avatar/Privacy/Password/Credits/Usergroup), and Send PM (Unit 8.7).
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
    pwerror: rawPwError,
    avatarerror: rawAvatarError,
    do: rawDo,
    uid: rawUid,
    username: rawUsername,
    type: rawType,
    filter: rawFilter,
    subop: rawSubop,
    touid: rawTouid,
    id: rawPluginId,
    plid: rawPlid,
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
  const dmStore = getOptionalService<DmStore>(kernel, 'db.dmStore');

  // --- 1. `home.php?mod=spacecp` (Settings: Profile, Avatar, Privacy, Credits, Usergroup, Send PM) ---
  if (mod === 'spacecp') {
    const ac = (rawAc ?? 'profile').toLowerCase();
    const op = (rawOp ?? '').toLowerCase();

    // 1a. Settings-embedded legacy Discuz! plugin (`home.php?mod=spacecp&ac=plugin&id=<plugin>:<mod>`)
    if (ac === 'plugin' && rawPluginId && /^[a-zA-Z0-9_]+:[a-zA-Z0-9_]+$/.test(rawPluginId)) {
      return {
        template: 'home/spacecp_plugin',
        spacecpPluginId: rawPluginId,
        navtitle: '插件设置',
        op: op || '',
        actives: { plugin: ' class="a"' },
        GET: { ac: 'plugin', id: rawPluginId, op },
        G: baseG,
      };
    }

    // 1b. Full-page Send PM (`home.php?mod=spacecp&ac=pm`)
    if (ac === 'pm') {
      const touid = Math.max(0, Number.parseInt(rawTouid ?? '0', 10) || 0);
      const pmType = rawType === '1' ? 1 : 0;
      return {
        template: 'home/spacecp_pm',
        navtitle: '发送消息',
        opactives: { pm: ' class="a"' },
        type: pmType,
        pmid: 0,
        touid,
        friendgrouplist: [],
        GET: { ac: 'pm', op: '' },
        G: baseG,
      };
    }

    // 1b. Avatar Settings (`home.php?mod=spacecp&ac=avatar`)
    if (ac === 'avatar') {
      const existingSetting =
        typeof baseSetting === 'object' && baseSetting !== null
          ? (baseSetting as Record<string, unknown>)
          : {};
      const { pluginhooks: rawExistingHooks } = existingSetting;
      const existingHooks =
        typeof rawExistingHooks === 'object' && rawExistingHooks !== null
          ? (rawExistingHooks as Record<string, unknown>)
          : {};
      let avatarNotice = '';
      if (rawSaved === '1') {
        avatarNotice =
          '<p class="tbms mtm" style="color:#2b7acd;margin-bottom:10px;">头像已更新。</p>';
      } else if (rawAvatarError) {
        const errText =
          rawAvatarError === 'type'
            ? '头像文件必须为 PNG、JPEG、GIF 或 WebP 图片。'
            : rawAvatarError === 'upload'
              ? '头像上传失败，请检查文件大小后重试。'
              : '请选择图片文件或输入有效的头像链接（https:// 或 / 开头）。';
        avatarNotice = `<p class="tbms tbms_r mtm" style="color:#c00;margin-bottom:10px;">${errText}</p>`;
      }
      const avatarUploadWidget = `${avatarNotice}<div class="bm bw0" style="padding:10px 0 14px;border-bottom:1px dashed #CDCDCD;margin-bottom:12px;">
<form id="moiradi_classic_avatar_form" method="post" action="home.php?mod=spacecp&amp;ac=avatar" autocomplete="off">
<input type="hidden" name="avatarDataBase64" id="moiradi_avatar_b64" value="" />
<input type="hidden" name="avatarFilename" id="moiradi_avatar_fname" value="" />
<table cellspacing="0" cellpadding="0" class="tfm">
<tr><th><label for="moiradi_avatar_file">上传本地图片</label></th><td><input type="file" id="moiradi_avatar_file" accept="image/png,image/jpeg,image/gif,image/webp" /><p class="d">支持 PNG / JPEG / GIF / WebP，选择图片后点击保存即可更新头像。</p></td></tr>
<tr><th><label for="moiradi_avatar_url">或输入头像链接</label></th><td><input type="text" name="avatarUrl" id="moiradi_avatar_url" class="px" placeholder="https://example.com/avatar.png" /></td></tr>
<tr><th>&nbsp;</th><td><button type="submit" id="moiradi_avatar_submit" class="pn pnc"><strong>保存头像</strong></button> <button type="submit" name="avatarReset" value="1" class="pn" style="margin-left:8px;"><span>恢复默认头像</span></button></td></tr>
</table>
</form>
<script type="text/javascript">(function(){var f=document.getElementById('moiradi_avatar_file'),b=document.getElementById('moiradi_avatar_b64'),n=document.getElementById('moiradi_avatar_fname');if(!f||!b||!n)return;f.addEventListener('change',function(){var file=f.files&&f.files[0];if(!file){b.value='';n.value='';return;}n.value=file.name||'avatar.png';var r=new FileReader();r.onload=function(){var res=typeof r.result==='string'?r.result:'';var idx=res.indexOf(',');b.value=idx>=0?res.slice(idx+1):'';};r.readAsDataURL(file);});})();</script>
</div>`;
      return {
        template: 'home/spacecp_avatar',
        navtitle: '修改头像',
        actives: { avatar: ' class="a"' },
        reload: 0,
        uc_avatarflash: [],
        space: {
          uid: auth.userId ?? 0,
          username: auth.username || '游客',
        },
        GET: { ac: 'avatar' },
        G: {
          ...baseG,
          setting: {
            ...existingSetting,
            pluginhooks: {
              ...existingHooks,
              spacecp_avatar_top: avatarUploadWidget,
            },
          },
        },
      };
    }

    // 1c. Privacy Settings (`home.php?mod=spacecp&ac=privacy`)
    if (ac === 'privacy') {
      const privacyOp = op === 'feed' || op === 'filter' || op === 'other' ? op : 'base';
      const defaultSelected = { '0': ' selected="selected"' };
      return {
        template: 'home/spacecp_privacy',
        navtitle: '隐私筛选',
        actives: { privacy: ' class="a"' },
        opactives: { [privacyOp]: ' class="a"' },
        operation: privacyOp,
        sels: {
          view: {
            friend: defaultSelected,
            wall: defaultSelected,
            home: defaultSelected,
            doing: defaultSelected,
            blog: defaultSelected,
            album: defaultSelected,
            share: defaultSelected,
            index: defaultSelected,
            profile: defaultSelected,
          },
          profile: {
            base: defaultSelected,
            contact: defaultSelected,
            edu: defaultSelected,
            work: defaultSelected,
            info: defaultSelected,
          },
        },
        GET: { ac: 'privacy', op: privacyOp },
        G: baseG,
      };
    }

    // 1d. Credits (`home.php?mod=spacecp&ac=credit`)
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
      if (auth.userId !== null && creditService?.isEnabled() && effectiveOp !== 'rule') {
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

      // Credit rules table for `op=rule`
      const ruleList: Array<Record<string, unknown>> =
        effectiveOp === 'rule'
          ? [
              {
                rulename: '发表主题',
                cycletype: '1',
                rewardnum: 10,
                extcredits1: 2,
                extcredits2: 5,
              },
              {
                rulename: '发表回复',
                cycletype: '1',
                rewardnum: 30,
                extcredits1: 1,
                extcredits2: 2,
              },
              {
                rulename: '每日签到',
                cycletype: '1',
                rewardnum: 1,
                extcredits1: 5,
                extcredits2: 5,
              },
              {
                rulename: '主题加精',
                cycletype: '4',
                rewardnum: 0,
                extcredits1: 10,
                extcredits2: 20,
              },
            ]
          : [];

      const templateName =
        effectiveOp === 'log' ? 'home/spacecp_credit_log' : 'home/spacecp_credit_base';

      return {
        template: templateName,
        navtitle: effectiveOp === 'rule' ? '积分规则' : effectiveOp === 'log' ? '积分记录' : '积分',
        op: effectiveOp,
        actives: { credit: ' class="a"' },
        opactives: { [effectiveOp]: ' class="a"' },
        creditsformulaexp: '总积分 = 各启用积分之和',
        loglist,
        list: ruleList,
        select: '',
        otherinfo: {},
        multipage: '',
        multi: '',
        is_enable_pay: 0,
        GET: { ac: 'credit', op: effectiveOp },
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

    // 1e. Usergroup (`home.php?mod=spacecp&ac=usergroup` & `do=list` & `do=forum`)
    if (ac === 'usergroup') {
      const role = roleInfoFromSlugs(auth.roleSlugs);
      const isMod = role.adminid > 0;
      const isLoggedIn = auth.userId !== null;
      const ugDo = rawDo === 'list' || rawDo === 'forum' || rawDo === 'expiry' ? rawDo : '';
      const activeKey = ugDo || 'usergroup';

      const bperms = ['allowvisit', 'readaccess', 'allowsearch'];
      const pperms = ['allowpost', 'allowreply', 'allowpostpoll'];
      const sperms = ['allowsendpm', 'maxsigsize'];
      const aperms = ['allowgetattach', 'allowpostattach'];
      const forumPerms = ['viewperm', 'postperm', 'replyperm', 'getattachperm', 'postattachperm'];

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
        perms_viewperm: '浏览版块',
        perms_postperm: '发新话题',
        perms_replyperm: '发表回复',
        perms_getattachperm: '下载附件',
        perms_postattachperm: '上传附件',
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
      };

      // Build per-forum permissions matrix when `do=forum`
      const cachedForums: Record<string, Record<string, unknown>> = {};
      const forumperm: Record<string, Record<string, number>> = {};
      if (ugDo === 'forum' && forumService) {
        try {
          const tree = await forumService.getForumTree(false);
          for (const node of tree) {
            cachedForums[String(node.forum.id)] = {
              fid: node.forum.id,
              name: node.forum.name,
              type: node.forum.isCategory ? 'group' : 'forum',
              status: 1,
            };
            forumperm[String(node.forum.id)] = {
              viewperm: 1,
              postperm: isLoggedIn ? 1 : 0,
              replyperm: isLoggedIn ? 1 : 0,
              getattachperm: 1,
              postattachperm: isLoggedIn ? 1 : 0,
            };
            for (const child of node.children) {
              cachedForums[String(child.forum.id)] = {
                fid: child.forum.id,
                name: child.forum.name,
                type: 'forum',
                status: 1,
              };
              forumperm[String(child.forum.id)] = {
                viewperm: 1,
                postperm: isLoggedIn ? 1 : 0,
                replyperm: isLoggedIn ? 1 : 0,
                getattachperm: 1,
                postattachperm: isLoggedIn ? 1 : 0,
              };
            }
          }
        } catch {
          // Non-fatal fallback
        }
      }

      const expirylist =
        ugDo === 'list' || ugDo === 'expiry'
          ? {
              [String(role.groupid)]: {
                grouptitle: role.title,
                dailyprice: 0,
                usermaxdays: 0,
                time: '永久有效',
                noswitch: 1,
                maingroup: 1,
              },
            }
          : {};

      return {
        template: 'home/spacecp_usergroup',
        navtitle: ugDo === 'forum' ? '我的论坛权限' : ugDo === 'list' ? '购买用户组' : '用户组',
        do: ugDo,
        actives: { usergroup: ' class="a"' },
        activeus: { [activeKey]: ' class="a"' },
        space: {
          uid: auth.userId ?? 0,
          username: auth.username || '游客',
          credits: viewerCredits,
        },
        bperms,
        pperms,
        sperms,
        aperms,
        perms: forumPerms,
        forumperm,
        verifyperm: {},
        myverifyperm: {},
        verifyicon: [],
        expirylist,
        extgroupids: [],
        permlang,
        maingroup,
        group: null,
        usermoney: viewerCredits,
        GET: { ac: 'usergroup', do: ugDo },
        G: {
          ...baseG,
          cache: {
            ...((baseCache as Record<string, unknown> | undefined) ?? {}),
            forums: cachedForums,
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

    // 1f. Default `spacecp` Profile Settings (`home.php?mod=spacecp` / `ac=profile`)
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

    const operation = op === 'password' || op === 'contact' || op === 'info' ? op : 'base';

    const profilegroup: Record<string, { readonly title: string; readonly available: number }> = {
      base: { title: '基本资料', available: 1 },
      contact: { title: '联系方式', available: 1 },
      info: { title: '个人信息', available: 1 },
    };

    let settings: Record<string, Record<string, unknown>> = {};
    let htmls: Record<string, string> = {};
    let allowitems: string[] = [];

    if (operation === 'contact') {
      settings = {
        location: { title: '所在地', available: 1, required: 0 },
        website: { title: '个人主页', available: 1, required: 0 },
      };
      htmls = {
        location: `${savedNotice}<input type="text" name="location" id="location" class="px" value="${escapeHtml(location)}" />`,
        website: `<input type="text" name="website" id="website" class="px" value="${escapeHtml(website)}" placeholder="https://" />`,
      };
      allowitems = ['location', 'website'];
    } else if (operation === 'info') {
      settings = {
        bio: { title: '个人简介', available: 1, required: 0 },
      };
      htmls = {
        bio: `${savedNotice}<textarea name="bio" id="bio" rows="4" cols="48" class="pt">${escapeHtml(bio)}</textarea>`,
      };
      allowitems = ['bio', 'sightml'];
    } else {
      settings = {
        displayName: { title: '昵称 / 显示名', available: 1, required: 0 },
        bio: { title: '个人简介', available: 1, required: 0 },
        location: { title: '所在地', available: 1, required: 0 },
        website: { title: '个人主页', available: 1, required: 0 },
      };
      htmls = {
        displayName: `${savedNotice}<input type="text" name="displayName" id="displayName" class="px" value="${escapeHtml(displayName)}" />`,
        bio: `<textarea name="bio" id="bio" rows="3" cols="40" class="pt">${escapeHtml(bio)}</textarea>`,
        location: `<input type="text" name="location" id="location" class="px" value="${escapeHtml(location)}" />`,
        website: `<input type="text" name="website" id="website" class="px" value="${escapeHtml(website)}" placeholder="https://" />`,
      };
      allowitems = ['displayName', 'bio', 'location', 'website', 'sightml'];
    }

    let passwordBanner = '';
    if (operation === 'password') {
      if (rawSaved === '1') {
        passwordBanner =
          '<div class="bm bw0" style="margin:8px 0;padding:10px 14px;background:#eef7ff;border:1px solid #b8d8f8;color:#1b5e9e;"><strong>密码已成功修改。</strong></div>';
      } else if (rawPwError) {
        const pwErrMap: Record<string, string> = {
          empty: '请输入原密码和新密码。',
          mismatch: '两次输入的新密码不一致，请重新输入。',
          weak: '新密码长度至少为 8 位，请重新输入。',
          invalid: '原密码不正确，请检查后重试。',
          unavailable: '当前环境暂不支持在线修改密码。',
        };
        const pwErrText = pwErrMap[rawPwError] ?? '密码修改失败，请稍后重试。';
        passwordBanner = `<div class="bm bw0" style="margin:8px 0;padding:10px 14px;background:#fff1f0;border:1px solid #ffa39e;color:#cf1322;"><strong>${pwErrText}</strong></div>`;
      }
    }
    const existingSettingForProfile =
      typeof baseSetting === 'object' && baseSetting !== null
        ? (baseSetting as Record<string, unknown>)
        : {};
    const { pluginhooks: rawHooksForProfile } = existingSettingForProfile;
    const existingHooksForProfile =
      typeof rawHooksForProfile === 'object' && rawHooksForProfile !== null
        ? (rawHooksForProfile as Record<string, unknown>)
        : {};
    const { global_header: prevGlobalHeader } = existingHooksForProfile;

    return {
      template: 'home/spacecp_profile',
      navtitle: operation === 'password' ? '密码安全' : '设置',
      validate: 0,
      operation,
      profilegroup,
      actives: { [operation === 'password' ? 'password' : 'profile']: ' class="a"' },
      opactives: { [operation]: ' class="a"' },
      vid: 0,
      showbtn: 1,
      allowcstatus: 0,
      allowitems,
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
        setting: {
          ...existingSettingForProfile,
          ...(passwordBanner
            ? {
                pluginhooks: {
                  ...existingHooksForProfile,
                  global_header: `${String(prevGlobalHeader ?? '')}${passwordBanner}`,
                },
              }
            : {}),
        },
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
    const subop = (rawSubop ?? '').toLowerCase();
    const filter = rawFilter === 'announcepm' || rawFilter === 'newpm' ? rawFilter : 'privatepm';
    const pmList: Array<Record<string, unknown>> = [];
    let viewTouid = Math.max(0, Number.parseInt(rawTouid ?? '0', 10) || 0);
    let viewTousername = '';
    let viewPlid = Math.max(0, Number.parseInt(rawPlid ?? '0', 10) || 0);

    if (auth.userId !== null && dmService) {
      try {
        const convs = await dmService.listConversations(auth.userId, page, 20);
        const peerByConvId = new Map<number, number>();
        const peerIds = new Set<number>();

        if (dmStore) {
          for (const c of convs.items) {
            const participants = await dmStore.listParticipants(c.id);
            const peer = participants.find((p) => p.userId !== auth.userId);
            if (peer) {
              peerByConvId.set(c.id, peer.userId);
              peerIds.add(peer.userId);
            }
          }
        }
        if (viewTouid > 0) peerIds.add(viewTouid);

        const profiles =
          userProfileStore && peerIds.size > 0
            ? await userProfileStore.findPublicProfilesByIds([...peerIds])
            : new Map<number, PublicUserProfile>();

        if (subop === 'view') {
          // Find matching conversation by plid or touid
          const matchedConv = convs.items.find(
            (c) =>
              (viewPlid > 0 && c.id === viewPlid) ||
              (viewTouid > 0 && peerByConvId.get(c.id) === viewTouid),
          );
          if (matchedConv) {
            viewPlid = matchedConv.id;
            viewTouid = peerByConvId.get(matchedConv.id) ?? viewTouid;
            viewTousername =
              profiles.get(viewTouid)?.username ?? matchedConv.subject ?? `UID ${viewTouid}`;
            const msgs = await dmService.listMessages(matchedConv.id, auth.userId, 1, 50);
            const senderIds = new Set<number>();
            for (const m of msgs.items) senderIds.add(m.senderId);
            const senderProfiles =
              userProfileStore && senderIds.size > 0
                ? await userProfileStore.findPublicProfilesByIds([...senderIds])
                : profiles;
            for (const m of msgs.items) {
              pmList.push({
                pmid: m.id,
                pmtype: 1,
                authorid: m.senderId,
                author: senderProfiles.get(m.senderId)?.username ?? `user_${m.senderId}`,
                message: escapeHtml(m.body),
                dateline: toUnixSec(m.createdAt),
              });
            }
          }
        } else if (filter !== 'announcepm') {
          for (const c of convs.items) {
            if (c.isMuted) continue;
            const peerId = peerByConvId.get(c.id) ?? c.creatorId;
            const peerProf = profiles.get(peerId);
            const peerLabel = peerProf?.username ?? (c.subject || `对话 #${c.id}`);
            let lastSummary = c.subject || `与 ${peerLabel} 的私信对话`;
            let lastAuthorId = c.creatorId;
            let totalMsgs = Math.max(1, c.unreadCount);
            try {
              const latest = await dmService.listMessages(c.id, auth.userId, 1, 50);
              if (latest.items.length > 0) {
                const lastMsg = latest.items[latest.items.length - 1];
                if (lastMsg) {
                  lastSummary = escapeHtml(lastMsg.body.slice(0, 120));
                  lastAuthorId = lastMsg.senderId;
                }
                totalMsgs = latest.total;
              }
            } catch {
              // Keep fallback summary
            }
            pmList.push({
              plid: c.id,
              pmtype: c.type === 'group' ? 2 : 1,
              touid: peerId,
              tousername: peerLabel,
              subject: c.subject || peerLabel,
              lastauthorid: lastAuthorId,
              lastauthor: peerLabel,
              lastsummary: lastSummary,
              lastdateline: toUnixSec(c.lastMessageAt),
              isnew: c.unreadCount > 0 ? 1 : 0,
              pmnum: totalMsgs,
              members: 2,
              daterange: 0,
            });
          }
        }
      } catch {
        // Keep empty list fallback
      }
    }

    const tabActives: Record<string, string> =
      subop === 'setting'
        ? { privatepm: '', newpm: '', announcepm: '' }
        : {
            privatepm: filter === 'privatepm' ? ' class="a"' : '',
            newpm: filter === 'newpm' ? ' class="a"' : '',
            announcepm: filter === 'announcepm' ? ' class="a"' : '',
          };

    return {
      template: 'home/space_pm',
      navtitle: '消息',
      filter,
      space: {
        uid: auth.userId ?? 0,
        username: auth.username || '游客',
      },
      opactives: { pm: ' class="a"' },
      actives: tabActives,
      newpm: 0,
      list: pmList,
      grouppms: [],
      plid: viewPlid,
      touid: viewTouid,
      tousername: viewTousername,
      type: 0,
      daterange: subop === 'view' && viewTouid > 0 ? 0 : 3,
      count: pmList.length,
      multi: '',
      GET: { do: 'pm', filter, subop },
      G: baseG,
    };
  }

  // --- 3. `home.php?mod=space&do=notice` (Notifications) ---
  if (doParam === 'notice') {
    const noticeList: Array<Record<string, unknown>> = [];
    if (auth.userId !== null && notifService) {
      try {
        const res = await notifService.listForUser({ userId: auth.userId, page, pageSize: 20 });
        for (const n of res.items) {
          const hasDistinctBody = Boolean(n.body && n.body !== n.title);
          noticeList.push({
            id: n.id,
            authorid: n.actorUserId ?? 0,
            note: `<strong>${escapeHtml(n.title)}</strong>${hasDistinctBody ? ` — ${escapeHtml(n.body)}` : ''}`,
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
      opactives: { all: ' class="a"' },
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
    const rawFavType = (rawType ?? 'all').toLowerCase();
    const effectiveType = ['all', 'thread', 'forum', 'group', 'blog', 'album', 'article'].includes(
      rawFavType,
    )
      ? rawFavType
      : 'all';
    const favMap: Record<string, Record<string, unknown>> = {};
    if (
      auth.userId !== null &&
      userProfileStore &&
      (effectiveType === 'all' || effectiveType === 'thread')
    ) {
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
      actives: { [effectiveType]: ' class="a"' },
      GET: { do: 'favorite', type: effectiveType },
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

  // --- 5. `home.php?mod=space&do=thread` (User's Threads & Replies) ---
  if (doParam === 'thread') {
    const viewType = rawType === 'reply' ? 'reply' : 'thread';
    const forumNames = await buildForumNameMap(forumService);
    const threadList: Array<Record<string, unknown>> = [];
    const forumsMap: Record<string, string> = {};
    for (const [fid, fname] of forumNames.entries()) {
      forumsMap[String(fid)] = fname;
    }

    if (targetUid > 0 && userProfileStore) {
      try {
        const res = await userProfileStore.listThreadsByAuthor(targetUid, page, 20);
        const filtered =
          viewType === 'reply'
            ? (res.items as readonly ThreadRecord[]).filter((t) => t.repliesCount > 0)
            : (res.items as readonly ThreadRecord[]);
        for (const t of filtered) {
          threadList.push({
            tid: t.id,
            pid: 0,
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
      navtitle: `${targetUsername}的${viewType === 'reply' ? '回复' : '帖子'}`,
      do: 'thread',
      diymode: 1,
      uid: targetUid,
      space: spaceObj,
      viewtype: viewType,
      actives: { me: ' class="a"' },
      statusfield: 'displayorder',
      list: threadList,
      forums: forumsMap,
      index: { keywords: '' },
      multi: '',
      GET: { do: 'thread', view: 'me', type: viewType },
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
    do: 'profile',
    uid: targetUid,
    space: spaceObj,
    profiles: profilesList,
    isfriend: 0,
    flag: {},
    GET: { do: 'profile' },
    G: baseG,
  };
}
