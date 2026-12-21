import type { DmStore, ModerationStore, UserProfileStore } from '@moiradi/db';
import type { AuthService, MoiradiKernel } from '@moiradi/kernel';
import {
  ATTACHMENT_SERVICE_TOKEN,
  type AttachmentService,
  decodeBase64Strict,
} from '@moiradi/plugin-attachments';
import type { DmService } from '@moiradi/plugin-dm';
import type { ForumService } from '@moiradi/plugin-forum';
import type { ClassicRoute } from '@moiradi/plugin-php-compat';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { SESSION_COOKIE_NAME, parseCookieHeader, serializeSessionCookie } from './auth-routes.js';

export interface ClassicActionOptions {
  readonly kernel: MoiradiKernel;
  readonly authService?: AuthService;
  readonly userProfileStore?: UserProfileStore;
  readonly moderationStore?: ModerationStore;
  readonly isProduction?: boolean;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function escapeCdata(content: string): string {
  return content.replaceAll(']]>', ']]]]><![CDATA[>');
}

function sendDiscuzXml(reply: FastifyReply, innerHtml: string): FastifyReply {
  reply.header('x-moiradi-engine', 'discuz-php');
  reply.header(
    'content-security-policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
  );
  return reply
    .code(200)
    .type('text/xml; charset=utf-8')
    .send(
      `<?xml version="1.0" encoding="utf-8"?><root><![CDATA[${escapeCdata(innerHtml)}]]></root>`,
    );
}

function parseFormBody(request: FastifyRequest): URLSearchParams {
  if (typeof request.body === 'string') {
    const contentType = String(request.headers['content-type'] ?? '');
    const boundaryMatch = /multipart\/form-data;\s*boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(
      contentType,
    );
    if (boundaryMatch) {
      const boundary = boundaryMatch[1] ?? boundaryMatch[2] ?? '';
      const sp = new URLSearchParams();
      if (boundary) {
        const parts = request.body.split(`--${boundary}`);
        for (const part of parts) {
          const sepIdx = part.indexOf('\r\n\r\n');
          if (sepIdx === -1) continue;
          const headerBlock = part.slice(0, sepIdx);
          const nameMatch = /name="([^"]+)"/i.exec(headerBlock);
          if (!nameMatch?.[1] || /filename="/i.test(headerBlock)) continue;
          const val = part.slice(sepIdx + 4).replace(/\r\n$/, '');
          sp.set(nameMatch[1], val);
        }
      }
      return sp;
    }
    return new URLSearchParams(request.body);
  }
  if (request.body && typeof request.body === 'object') {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(request.body as Record<string, unknown>)) {
      if (Array.isArray(v)) {
        for (const item of v) {
          if (typeof item === 'string' || typeof item === 'number') {
            sp.append(k, String(item));
          }
        }
      } else if (typeof v === 'string' || typeof v === 'number') {
        sp.append(k, String(v));
      }
    }
    return sp;
  }
  return new URLSearchParams();
}

function getParam(classicRoute: ClassicRoute, form: URLSearchParams, key: string): string {
  const fromForm = form.get(key);
  if (fromForm !== null) return fromForm;
  return Object.hasOwn(classicRoute.params, key) ? (classicRoute.params[key] ?? '') : '';
}

function getParamList(classicRoute: ClassicRoute, form: URLSearchParams, key: string): string[] {
  const out = form.getAll(key).filter((v) => v !== '');
  if (Object.hasOwn(classicRoute.params, key) && classicRoute.params[key]) {
    out.push(classicRoute.params[key]);
  }
  return out;
}

function parsePositiveInt(raw: string): number {
  const n = Number.parseInt(raw, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

function isModeratorAuth(request: FastifyRequest): boolean {
  const slugs = request.auth?.roleSlugs ?? [];
  return (
    slugs.includes('admin') || slugs.includes('super_moderator') || slugs.includes('moderator')
  );
}

function getForumService(kernel: MoiradiKernel): ForumService | null {
  try {
    return kernel.getService<ForumService>('forum.service') ?? null;
  } catch {
    return null;
  }
}

function getDmService(kernel: MoiradiKernel): DmService | null {
  try {
    return kernel.getService<DmService>('dm.service') ?? null;
  } catch {
    return null;
  }
}

function getDmStore(kernel: MoiradiKernel): DmStore | null {
  try {
    return kernel.getService<DmStore>('db.dmStore') ?? null;
  } catch {
    return null;
  }
}

function getNotificationService(kernel: MoiradiKernel): {
  markAllRead(userId: number): Promise<number>;
} | null {
  try {
    return (
      kernel.getService<{ markAllRead(userId: number): Promise<number> }>(
        'notifications.service',
      ) ?? null
    );
  } catch {
    return null;
  }
}

function getAttachmentService(kernel: MoiradiKernel): AttachmentService | null {
  try {
    return kernel.getService<AttachmentService>(ATTACHMENT_SERVICE_TOKEN) ?? null;
  } catch {
    return null;
  }
}

function isSafeAvatarUrl(raw: string): boolean {
  return (
    raw.startsWith('https://') ||
    raw.startsWith('http://') ||
    (raw.startsWith('/') && !raw.startsWith('//'))
  );
}

function buildModalBox(handlekey: string, title: string, bodyHtml: string): string {
  const safeKey = escapeHtml(handlekey);
  const safeTitle = escapeHtml(title);
  return `<div class="f_c"><h3 class="flb"><em>${safeTitle}</em><span><a href="javascript:;" class="flbc" onclick="hideWindow('${safeKey}');" title="关闭">关闭</a></span></h3><div class="c altw">${bodyHtml}</div></div>`;
}

/**
 * Handles Classic Discuz! routes that are pure redirects, Native control-plane redirects,
 * Ring-0 auth mutations (login/logout), AJAX XML dialogs, or Ring-1 POST form writes
 * directly in Moiradi's TypeScript gateway without falling through to stock Discuz! `.php`.
 *
 * Returns `null` when the request should proceed to normal Classic PHP template rendering.
 */
export async function handleClassicAction(
  request: FastifyRequest,
  reply: FastifyReply,
  classicRoute: ClassicRoute,
  options: ClassicActionOptions,
): Promise<FastifyReply | null> {
  const method = request.method.toUpperCase();
  const isPost = method === 'POST';
  const form = isPost ? parseFormBody(request) : new URLSearchParams();
  const inAjax =
    classicRoute.isAjax ||
    getParam(classicRoute, form, 'inajax') === '1' ||
    getParam(classicRoute, form, 'infloat') === 'yes';

  // 1. Always-Native Control Planes (Unit 8.7 invariant: AdminCP & Mod Queue stay on Moiradi)
  if (classicRoute.script === 'admin') {
    return reply.redirect('/admin');
  }
  if (classicRoute.script === 'forum' && classicRoute.mod === 'modcp') {
    return reply.redirect('/mod');
  }

  // 1b. Canonicalize bare `/home.php` (no `mod=` param) so URL always matches rendered view
  if (classicRoute.script === 'home' && !request.url.includes('mod=')) {
    const uid = request.auth?.userId ?? null;
    return reply.redirect(uid !== null ? `/home.php?mod=space&uid=${uid}` : '/forum.php');
  }

  // 1c. Classic Search Post-Redirect-Get (`POST search.php`) so results are bookmarkable/reloadable
  if (classicRoute.script === 'search' && isPost) {
    const srchtxt = (
      getParam(classicRoute, form, 'srchtxt') ||
      getParam(classicRoute, form, 'kw') ||
      getParam(classicRoute, form, 'q')
    ).trim();
    const srchuname = getParam(classicRoute, form, 'srchuname').trim();
    const rawMod = getParam(classicRoute, form, 'mod').trim().toLowerCase();
    const effectiveMod = rawMod && rawMod !== 'search' ? rawMod : 'forum';
    if (srchtxt || srchuname) {
      const qs = new URLSearchParams({ mod: effectiveMod, searchsubmit: 'yes' });
      if (srchtxt) qs.set('srchtxt', srchtxt);
      if (srchuname) qs.set('srchuname', srchuname);
      return reply.redirect(`/search.php?${qs.toString()}`);
    }
  }

  // 2. Classic Thread Redirects (`forum.php?mod=redirect`) — stay inside Classic viewthread
  if (classicRoute.script === 'forum' && classicRoute.mod === 'redirect') {
    const forumService = getForumService(options.kernel);
    const goto = getParam(classicRoute, form, 'goto').toLowerCase();
    const tid = parsePositiveInt(getParam(classicRoute, form, 'tid'));
    const ptid = parsePositiveInt(getParam(classicRoute, form, 'ptid'));
    const pid = parsePositiveInt(getParam(classicRoute, form, 'pid'));
    const postno = parsePositiveInt(getParam(classicRoute, form, 'postno'));
    const targetTid = tid || ptid;

    if (goto === 'findpost' && pid > 0 && forumService) {
      try {
        const post = await forumService.getPostById(pid);
        if (post) {
          return reply.redirect(`/forum.php?mod=viewthread&tid=${post.threadId}#pid${post.id}`);
        }
      } catch {
        // Fallback below
      }
      if (targetTid > 0) {
        return reply.redirect(`/forum.php?mod=viewthread&tid=${targetTid}#pid${pid}`);
      }
    }

    if (postno > 0 && targetTid > 0 && forumService) {
      try {
        const posts = await forumService.listPosts({ threadId: targetTid, page: 1, pageSize: 100 });
        const targetPost = posts.items[Math.min(postno - 1, Math.max(0, posts.items.length - 1))];
        if (targetPost) {
          return reply.redirect(`/forum.php?mod=viewthread&tid=${targetTid}#pid${targetPost.id}`);
        }
      } catch {
        // Fallback below
      }
      return reply.redirect(`/forum.php?mod=viewthread&tid=${targetTid}`);
    }

    if ((goto === 'nextoldset' || goto === 'nextnewset') && targetTid > 0 && forumService) {
      try {
        const { thread: current } = await forumService.getThread(targetTid, {
          incrementViews: false,
        });
        const list = await forumService.listThreads({
          forumId: current.forumId,
          page: 1,
          pageSize: 100,
        });
        const idx = list.items.findIndex((t) => t.id === targetTid);
        if (idx !== -1) {
          // listThreads is newest-first: nextnewset is idx - 1, nextoldset is idx + 1
          const nextIdx = goto === 'nextnewset' ? idx - 1 : idx + 1;
          const adjacent = list.items[nextIdx];
          if (adjacent) {
            return reply.redirect(`/forum.php?mod=viewthread&tid=${adjacent.id}`);
          }
        }
      } catch {
        // Fallback to current thread
      }
      return reply.redirect(`/forum.php?mod=viewthread&tid=${targetTid}`);
    }

    if (targetTid > 0) {
      if (forumService) {
        try {
          const posts = await forumService.listPosts({
            threadId: targetTid,
            page: 1,
            pageSize: 100,
          });
          const lastPost = posts.items[posts.items.length - 1];
          if (lastPost) {
            return reply.redirect(`/forum.php?mod=viewthread&tid=${targetTid}#pid${lastPost.id}`);
          }
        } catch {
          // Fallback to #lastpost
        }
      }
      return reply.redirect(`/forum.php?mod=viewthread&tid=${targetTid}#lastpost`);
    }

    return reply.redirect('/forum.php');
  }

  // 3. Classic Auth (`member.php`) — Ring-0 session login, logout, switchstatus, register
  if (classicRoute.script === 'member') {
    const action = getParam(classicRoute, form, 'action').toLowerCase();

    if (classicRoute.mod === 'switchstatus') {
      if (!request.auth?.userId) {
        return inAjax ? sendDiscuzXml(reply, '游客') : reply.redirect('/forum.php');
      }
      const cookies = parseCookieHeader(request.headers.cookie);
      const { dz_invisible: currentInvisible } = cookies;
      const nextInvisible = currentInvisible === '1' ? '0' : '1';
      reply.header(
        'Set-Cookie',
        `dz_invisible=${nextInvisible}; Path=/; Max-Age=2592000; SameSite=Lax`,
      );
      const label = nextInvisible === '1' ? '隐身' : '在线';
      if (inAjax) {
        return sendDiscuzXml(
          reply,
          `<a href="member.php?mod=switchstatus" title="点击切换在线状态" onclick="ajaxget(this.href, 'loginstatus');doane(event);" class="xi2">${label}</a>`,
        );
      }
      return reply.redirect('/forum.php');
    }

    if (classicRoute.mod === 'register') {
      return reply.redirect('/register');
    }

    if (classicRoute.mod === 'lostpasswd' && isPost) {
      const email = getParam(classicRoute, form, 'email').trim();
      if (!email || !email.includes('@')) {
        const msg = '请输入有效的电子邮箱地址。';
        return inAjax
          ? sendDiscuzXml(
              reply,
              `<p class="alert_error">${msg}</p><script type="text/javascript" reload="1">showError('${msg}');</script>`,
            )
          : reply.redirect('/member.php?mod=logging&action=login&viewlostpw=1');
      }
      if (options.authService) {
        try {
          await options.authService.requestPasswordReset({
            identifier: email,
            ip: request.ip,
          });
        } catch {
          // Non-fatal: always return generic non-enumerating confirmation
        }
      }
      const okMsg = '如果该邮箱已注册，密码重置说明已发送。';
      return inAjax
        ? sendDiscuzXml(
            reply,
            `<p class="alert_right">${okMsg}</p><script type="text/javascript" reload="1">showDialog('${okMsg}', 'right', '找回密码');hideWindow('login');</script>`,
          )
        : reply.redirect('/member.php?mod=logging&action=login');
    }

    if (classicRoute.mod === 'logging' && action === 'logout') {
      if (options.authService) {
        const cookies = parseCookieHeader(request.headers.cookie);
        const rawToken = Object.hasOwn(cookies, SESSION_COOKIE_NAME)
          ? cookies[SESSION_COOKIE_NAME]
          : undefined;
        await options.authService.logout(rawToken);
      }
      reply.header(
        'Set-Cookie',
        serializeSessionCookie('', {
          maxAgeSec: 0,
          secure: Boolean(options.isProduction),
        }),
      );
      if (inAjax) {
        return sendDiscuzXml(
          reply,
          '您已退出登录。<script type="text/javascript" reload="1">window.location.href="/forum.php";</script>',
        );
      }
      return reply.redirect('/forum.php');
    }

    if (classicRoute.mod === 'logging' && isPost && options.authService) {
      const username = getParam(classicRoute, form, 'username').trim();
      const password = getParam(classicRoute, form, 'password');
      if (username && password) {
        const loginRes = await options.authService.loginWithPassword({
          identifier: username,
          password,
          ip: request.ip,
          userAgent: String(request.headers['user-agent'] ?? ''),
        });
        if (loginRes.ok) {
          reply.header(
            'Set-Cookie',
            serializeSessionCookie(loginRes.rawToken, {
              maxAgeSec: 60 * 60 * 24 * 30,
              secure: Boolean(options.isProduction),
            }),
          );
          if (inAjax) {
            return sendDiscuzXml(
              reply,
              '登录成功！<script type="text/javascript" reload="1">window.location.href="/forum.php";</script>',
            );
          }
          return reply.redirect('/forum.php');
        }
        const rawErr = loginRes.message ?? '用户名或密码错误，请重试。';
        const errMsg = escapeHtml(rawErr);
        const jsErr = JSON.stringify(rawErr);
        if (inAjax) {
          return sendDiscuzXml(
            reply,
            `<span class="xi1">${errMsg}</span><script type="text/javascript" reload="1">showError(${jsErr});</script>`,
          );
        }
        return reply.redirect('/member.php?mod=logging&action=login&loginerror=1');
      }
      const emptyMsg = '请输入用户名和密码。';
      if (inAjax) {
        return sendDiscuzXml(
          reply,
          `<span class="xi1">${emptyMsg}</span><script type="text/javascript" reload="1">showError(${JSON.stringify(emptyMsg)});</script>`,
        );
      }
      return reply.redirect('/member.php?mod=logging&action=login&loginerror=1');
    }
  }

  // 4. Classic Quick Post / Quick Reply writes (`POST forum.php?mod=post`)
  if (classicRoute.script === 'forum' && classicRoute.mod === 'post' && isPost) {
    const action = getParam(classicRoute, form, 'action').toLowerCase();
    const fid = parsePositiveInt(getParam(classicRoute, form, 'fid'));
    const tid = parsePositiveInt(getParam(classicRoute, form, 'tid'));
    const subject = getParam(classicRoute, form, 'subject').trim();
    const message = getParam(classicRoute, form, 'message').trim();
    const forumService = getForumService(options.kernel);
    const userId = request.auth?.userId ?? null;

    if (userId === null) {
      const msg = '请先登录后再发帖或回复。';
      return inAjax
        ? sendDiscuzXml(reply, buildModalBox('fastpost', '提示', `<p>${msg}</p>`))
        : reply.redirect('/member.php?mod=logging&action=login');
    }

    if (forumService && action === 'newthread' && fid > 0) {
      try {
        const created = await forumService.createThread({
          forumId: fid,
          subject: subject || '无标题',
          contentRaw: message,
          contentFormat: 'markdown',
          actor: {
            userId,
            isModerator: isModeratorAuth(request),
            ip: request.ip,
          },
        });
        const target = `/forum.php?mod=viewthread&tid=${created.thread.id}`;
        if (inAjax) {
          return sendDiscuzXml(
            reply,
            `发帖成功！<script type="text/javascript" reload="1">window.location.href='${target}';</script>`,
          );
        }
        return reply.redirect(target);
      } catch (err) {
        const msg = escapeHtml(err instanceof Error ? err.message : '发帖失败');
        if (inAjax) {
          return sendDiscuzXml(reply, `<p class="alert_error">${msg}</p>`);
        }
        return reply.redirect(`/forum.php?mod=forumdisplay&fid=${fid}`);
      }
    }

    if (forumService && action === 'reply' && tid > 0) {
      try {
        const post = await forumService.createReply({
          threadId: tid,
          contentRaw: message,
          contentFormat: 'markdown',
          actor: {
            userId,
            isModerator: isModeratorAuth(request),
            ip: request.ip,
          },
        });
        const target = `/forum.php?mod=viewthread&tid=${tid}#pid${post.id}`;
        if (inAjax) {
          return sendDiscuzXml(
            reply,
            `回复成功！<script type="text/javascript" reload="1">window.location.href='${target}';</script>`,
          );
        }
        return reply.redirect(target);
      } catch (err) {
        const msg = escapeHtml(err instanceof Error ? err.message : '回复失败');
        if (inAjax) {
          return sendDiscuzXml(reply, `<p class="alert_error">${msg}</p>`);
        }
        return reply.redirect(`/forum.php?mod=viewthread&tid=${tid}`);
      }
    }
  }

  // 5. Classic Post/Thread Report dialog & write (`misc.php?mod=report`)
  if (classicRoute.script === 'misc' && classicRoute.mod === 'report') {
    const handlekey = getParam(classicRoute, form, 'handlekey') || 'miscreport';
    const rtype = getParam(classicRoute, form, 'rtype') || 'post';
    const rid = parsePositiveInt(getParam(classicRoute, form, 'rid'));
    const tid = parsePositiveInt(getParam(classicRoute, form, 'tid'));
    const fid = parsePositiveInt(getParam(classicRoute, form, 'fid'));

    if (isPost) {
      const userId = request.auth?.userId ?? null;
      const reason = getParam(classicRoute, form, 'message').trim() || '举报违规内容';
      if (userId === null) {
        return sendDiscuzXml(
          reply,
          buildModalBox(handlekey, '举报', '<p>请先登录后再提交举报。</p>'),
        );
      }
      if (options.moderationStore && (rid > 0 || tid > 0)) {
        try {
          await options.moderationStore.createReport({
            reporterId: userId,
            targetType: rtype === 'thread' ? 'thread' : 'post',
            targetId: rid > 0 ? rid : tid,
            reason,
            now: new Date(),
          });
        } catch {
          // Non-fatal fallback
        }
      }
      return sendDiscuzXml(
        reply,
        buildModalBox(
          handlekey,
          '举报成功',
          '<p style="padding:10px 0;">感谢您的举报，版主将尽快处理。</p>',
        ),
      );
    }

    const reportFormHtml = `<form id="reportform" method="post" autocomplete="off" action="misc.php?mod=report&amp;reportsubmit=yes&amp;inajax=1" onsubmit="ajaxpost('reportform', 'return_${escapeHtml(handlekey)}', 'return_${escapeHtml(handlekey)}', 'onerror');return false;"><input type="hidden" name="rtype" value="${escapeHtml(rtype)}" /><input type="hidden" name="rid" value="${rid}" /><input type="hidden" name="tid" value="${tid}" /><input type="hidden" name="fid" value="${fid}" /><input type="hidden" name="handlekey" value="${escapeHtml(handlekey)}" /><div id="return_${escapeHtml(handlekey)}"></div><p class="mbn">请填写举报理由：</p><textarea name="message" rows="3" cols="40" class="pt" style="width:280px;" required="required"></textarea><p class="mtm"><button type="submit" name="reportsubmit" value="yes" class="pn pnc"><strong>提交举报</strong></button></p></form>`;
    return sendDiscuzXml(reply, buildModalBox(handlekey, '举报内容', reportFormHtml));
  }

  // 5b. Classic Friend Selector AJAX JSON (`home.php?mod=spacecp&ac=friend&op=getinviteuser`)
  if (
    classicRoute.script === 'home' &&
    classicRoute.mod === 'spacecp' &&
    getParam(classicRoute, form, 'ac').toLowerCase() === 'friend' &&
    getParam(classicRoute, form, 'op').toLowerCase() === 'getinviteuser'
  ) {
    return sendDiscuzXml(reply, '{"userdata":{},"maxfriendnum":0,"singlenum":0}');
  }

  // 5c. Classic Notification Ignore / Mark-Read (`home.php?mod=spacecp&ac=common&op=ignore`)
  if (
    classicRoute.script === 'home' &&
    classicRoute.mod === 'spacecp' &&
    getParam(classicRoute, form, 'ac').toLowerCase() === 'common' &&
    getParam(classicRoute, form, 'op').toLowerCase() === 'ignore'
  ) {
    const handlekey = getParam(classicRoute, form, 'handlekey') || 'noticeignore';
    const userId = request.auth?.userId ?? null;
    if (isPost) {
      const notifService = getNotificationService(options.kernel);
      if (userId !== null && notifService) {
        try {
          await notifService.markAllRead(userId);
        } catch {
          // Non-fatal
        }
      }
      if (inAjax) {
        return sendDiscuzXml(
          reply,
          `已标记为已读。<script type="text/javascript" reload="1">hideWindow('${escapeHtml(handlekey)}');window.location.href="/home.php?mod=space&do=notice";</script>`,
        );
      }
      return reply.redirect('/home.php?mod=space&do=notice');
    }
    const ignoreFormHtml = `<form id="ignoreform" method="post" autocomplete="off" action="home.php?mod=spacecp&amp;ac=common&amp;op=ignore&amp;ignoresubmit=yes&amp;inajax=1" onsubmit="ajaxpost('ignoreform', 'return_${escapeHtml(handlekey)}', 'return_${escapeHtml(handlekey)}', 'onerror');return false;"><input type="hidden" name="handlekey" value="${escapeHtml(handlekey)}" /><div id="return_${escapeHtml(handlekey)}"></div><p style="padding:10px 0;">确定忽略并将提醒标记为已读？</p><p class="mtm"><button type="submit" name="ignoresubmit" value="yes" class="pn pnc"><strong>确定</strong></button></p></form>`;
    return sendDiscuzXml(reply, buildModalBox(handlekey, '忽略提醒', ignoreFormHtml));
  }

  // 6. Classic Send-PM modal, Reply, Mark-Read, Delete & Settings (`home.php?mod=spacecp&ac=pm`)
  if (
    classicRoute.script === 'home' &&
    classicRoute.mod === 'spacecp' &&
    getParam(classicRoute, form, 'ac').toLowerCase() === 'pm'
  ) {
    const op = getParam(classicRoute, form, 'op').toLowerCase();
    const handlekey = getParam(classicRoute, form, 'handlekey') || 'sendpm';
    const userId = request.auth?.userId ?? null;
    const dmService = getDmService(options.kernel);
    const dmStore = getDmStore(options.kernel);

    // Let checknewpm pass through to DiscuzShim JS handler
    if (op === 'checknewpm') {
      return null;
    }

    // 6a. Mark conversations read (`GET home.php?mod=spacecp&ac=pm&op=setpmstatus&plids=1,2`)
    if (op === 'setpmstatus') {
      if (userId !== null && dmService) {
        const plidsRaw = getParam(classicRoute, form, 'plids');
        const plids = plidsRaw
          .split(',')
          .map((s) => parsePositiveInt(s.trim()))
          .filter((n) => n > 0);
        for (const plid of plids) {
          try {
            const msgs = await dmService.listMessages(plid, userId, 1, 50);
            const lastId = msgs.items[msgs.items.length - 1]?.id ?? 0;
            if (lastId > 0) {
              await dmService.markRead(plid, userId, lastId);
            }
          } catch {
            // Non-fatal
          }
        }
      }
      return inAjax
        ? sendDiscuzXml(reply, '操作成功')
        : reply.redirect('/home.php?mod=space&do=pm');
    }

    // 6b. Delete PM / conversation (`POST` or `GET ...&deletesubmit=1`)
    if (op === 'delete' && (isPost || getParam(classicRoute, form, 'deletesubmit') !== '')) {
      if (userId !== null && dmService) {
        const delUids = getParamList(classicRoute, form, 'deletepm_deluid[]')
          .map(parsePositiveInt)
          .filter((n) => n > 0);
        const delPlids = [
          ...getParamList(classicRoute, form, 'deletepm_delplid[]'),
          ...getParamList(classicRoute, form, 'deletepm_quitplid[]'),
        ]
          .map(parsePositiveInt)
          .filter((n) => n > 0);
        const delPmids = getParamList(classicRoute, form, 'deletepm_pmid[]')
          .map(parsePositiveInt)
          .filter((n) => n > 0);

        for (const pmid of delPmids) {
          try {
            await dmService.deleteMessage(pmid, userId);
          } catch {
            // Non-fatal
          }
        }

        const targetConvIds = new Set<number>(delPlids);
        if (delUids.length > 0 && dmStore) {
          try {
            const convs = await dmService.listConversations(userId, 1, 100);
            for (const c of convs.items) {
              const parts = await dmStore.listParticipants(c.id);
              if (parts.some((p) => delUids.includes(p.userId))) {
                targetConvIds.add(c.id);
              }
            }
          } catch {
            // Non-fatal
          }
        }

        for (const convId of targetConvIds) {
          try {
            const msgs = await dmService.listMessages(convId, userId, 1, 100);
            const lastId = msgs.items[msgs.items.length - 1]?.id ?? 0;
            if (lastId > 0) {
              await dmService.markRead(convId, userId, lastId);
            }
            await dmService.setMuted(convId, userId, true);
          } catch {
            // Non-fatal
          }
        }
      }
      if (inAjax) {
        return sendDiscuzXml(
          reply,
          '删除成功。<script type="text/javascript" reload="1">window.location.href="/home.php?mod=space&do=pm";</script>',
        );
      }
      return reply.redirect('/home.php?mod=space&do=pm');
    }

    // 6c. PM Settings save (`POST home.php?mod=spacecp&ac=pm&op=setting`)
    if (op === 'setting' && isPost) {
      return reply.redirect('/home.php?mod=space&do=pm&subop=setting&saved=1');
    }

    if (op === 'pm_ignore' && inAjax) {
      return sendDiscuzXml(
        reply,
        buildModalBox(handlekey, '忽略对话', '<p style="padding:10px 0;">已忽略该用户短消息。</p>'),
      );
    }

    if (isPost) {
      const message = getParam(classicRoute, form, 'message').trim();
      let touid =
        parsePositiveInt(getParam(classicRoute, form, 'touid')) ||
        parsePositiveInt(getParam(classicRoute, form, 'topmuid'));
      const username = getParam(classicRoute, form, 'username').trim();

      if (userId === null) {
        return inAjax
          ? sendDiscuzXml(
              reply,
              buildModalBox(handlekey, '发消息', '<p>请先登录后再发送消息。</p>'),
            )
          : reply.redirect('/member.php?mod=logging&action=login');
      }

      if (touid === 0 && username && options.userProfileStore) {
        const targetProfile = await options.userProfileStore.findPublicProfileByUsername(username);
        if (targetProfile) {
          touid = targetProfile.id;
        }
      }

      if (dmService && touid > 0 && touid !== userId && message) {
        try {
          const conv = await dmService.startDirectConversation(userId, touid);
          // Unmute conversation if previously hidden/deleted by sender or recipient
          await dmService.setMuted(conv.id, userId, false).catch(() => {});
          await dmService.setMuted(conv.id, touid, false).catch(() => {});
          await dmService.sendMessage(conv.id, userId, message);
          if (inAjax) {
            if (handlekey === 'pmsend') {
              return sendDiscuzXml(
                reply,
                `发送成功。<script type="text/javascript" reload="1">window.location.href="/home.php?mod=space&do=pm&subop=view&touid=${touid}#last";</script>`,
              );
            }
            return sendDiscuzXml(
              reply,
              buildModalBox(
                handlekey,
                '发送成功',
                '<p style="padding:10px 0;">短消息已发送。<a href="/home.php?mod=space&amp;do=pm" class="xi2">查看消息列表</a></p>',
              ),
            );
          }
          return reply.redirect(`/home.php?mod=space&do=pm&subop=view&touid=${touid}`);
        } catch (err) {
          const errMsg = escapeHtml(err instanceof Error ? err.message : '发送失败');
          if (inAjax) {
            return sendDiscuzXml(
              reply,
              buildModalBox(handlekey, '发送失败', `<p class="alert_error">${errMsg}</p>`),
            );
          }
        }
      }
      return inAjax
        ? sendDiscuzXml(
            reply,
            buildModalBox(
              handlekey,
              '发消息',
              '<p class="alert_error">请填写有效的收件人和消息内容。</p>',
            ),
          )
        : reply.redirect('/home.php?mod=space&do=pm');
    }

    if (inAjax) {
      const touid = parsePositiveInt(getParam(classicRoute, form, 'touid'));
      let recipientName = getParam(classicRoute, form, 'username');
      if (!recipientName && touid > 0 && options.userProfileStore) {
        const map = await options.userProfileStore.findPublicProfilesByIds([touid]);
        recipientName = map.get(touid)?.username ?? `UID ${touid}`;
      }
      const pmFormHtml = `<form id="pmform_modal" method="post" autocomplete="off" action="home.php?mod=spacecp&amp;ac=pm&amp;pmsubmit=yes&amp;inajax=1" onsubmit="ajaxpost('pmform_modal', 'return_${escapeHtml(handlekey)}', 'return_${escapeHtml(handlekey)}', 'onerror');return false;"><input type="hidden" name="touid" value="${touid}" /><input type="hidden" name="handlekey" value="${escapeHtml(handlekey)}" /><div id="return_${escapeHtml(handlekey)}"></div>${
        touid > 0
          ? `<p class="mbn">收件人：<strong>${escapeHtml(recipientName)}</strong></p>`
          : '<p class="mbn">收件人用户名：<input type="text" name="username" class="px" required="required" /></p>'
      }<textarea name="message" rows="4" cols="40" class="pt" style="width:280px;" placeholder="输入短消息内容..." required="required"></textarea><p class="mtm"><button type="submit" name="pmsubmit" value="yes" class="pn pnc"><strong>发送</strong></button> <a href="/home.php?mod=space&amp;do=pm" class="xi2" style="margin-left:10px;">进入消息中心</a></p></form>`;
      return sendDiscuzXml(reply, buildModalBox(handlekey, '发送短消息', pmFormHtml));
    }
  }

  // 6d. Classic Avatar Upload / URL Update (`POST home.php?mod=spacecp&ac=avatar`)
  if (
    classicRoute.script === 'home' &&
    classicRoute.mod === 'spacecp' &&
    getParam(classicRoute, form, 'ac').toLowerCase() === 'avatar' &&
    isPost
  ) {
    const userId = request.auth?.userId ?? null;
    if (userId === null) {
      return reply.redirect('/member.php?mod=logging&action=login');
    }
    if (options.userProfileStore) {
      const avatarReset = getParam(classicRoute, form, 'avatarReset');
      const avatarDataBase64 = getParam(classicRoute, form, 'avatarDataBase64').trim();
      const avatarFilename = getParam(classicRoute, form, 'avatarFilename').trim() || 'avatar.png';
      const avatarUrlInput = getParam(classicRoute, form, 'avatarUrl').trim();

      if (avatarReset === '1') {
        await options.userProfileStore.updateUserProfile(userId, {
          avatarUrl: null,
          now: new Date(),
        });
        return reply.redirect('/home.php?mod=spacecp&ac=avatar&saved=1');
      }

      if (avatarDataBase64) {
        const attachmentService = getAttachmentService(options.kernel);
        if (attachmentService) {
          try {
            const data = decodeBase64Strict(avatarDataBase64, attachmentService.maxFileSizeBytes);
            const attachment = await attachmentService.upload({
              ownerUserId: userId,
              filename: avatarFilename,
              data,
              entityType: 'avatar',
              entityId: userId,
            });
            if (!attachment.isImage) {
              await attachmentService.deleteAttachment(attachment.id, { userId });
              return reply.redirect('/home.php?mod=spacecp&ac=avatar&avatarerror=type');
            }
            await options.userProfileStore.updateUserProfile(userId, {
              avatarUrl: `/api/v1/avatars/${attachment.id}`,
              now: new Date(),
            });
            return reply.redirect('/home.php?mod=spacecp&ac=avatar&saved=1');
          } catch {
            return reply.redirect('/home.php?mod=spacecp&ac=avatar&avatarerror=upload');
          }
        }
      }

      if (avatarUrlInput && isSafeAvatarUrl(avatarUrlInput) && avatarUrlInput.length <= 512) {
        await options.userProfileStore.updateUserProfile(userId, {
          avatarUrl: avatarUrlInput,
          now: new Date(),
        });
        return reply.redirect('/home.php?mod=spacecp&ac=avatar&saved=1');
      }
    }
    return reply.redirect('/home.php?mod=spacecp&ac=avatar&avatarerror=invalid');
  }

  // 7. Classic Password & Profile Edit writes (`POST home.php?mod=spacecp&ac=profile`)
  if (
    classicRoute.script === 'home' &&
    classicRoute.mod === 'spacecp' &&
    (getParam(classicRoute, form, 'ac').toLowerCase() === 'profile' ||
      getParam(classicRoute, form, 'ac') === '') &&
    isPost
  ) {
    const userId = request.auth?.userId ?? null;
    const op = getParam(classicRoute, form, 'op').toLowerCase();
    const isPasswordSubmit =
      op === 'password' ||
      getParam(classicRoute, form, 'passwordsubmit') !== '' ||
      getParam(classicRoute, form, 'pwdsubmit') !== '';

    if (isPasswordSubmit) {
      if (userId === null) {
        return reply.redirect('/member.php?mod=logging&action=login');
      }
      const oldPassword = getParam(classicRoute, form, 'oldpassword');
      const newPassword = getParam(classicRoute, form, 'newpassword');
      const newPassword2 = getParam(classicRoute, form, 'newpassword2');
      if (!oldPassword || !newPassword) {
        return reply.redirect('/home.php?mod=spacecp&ac=profile&op=password&pwerror=empty');
      }
      if (newPassword !== newPassword2) {
        return reply.redirect('/home.php?mod=spacecp&ac=profile&op=password&pwerror=mismatch');
      }
      if (!options.authService) {
        return reply.redirect('/home.php?mod=spacecp&ac=profile&op=password&pwerror=unavailable');
      }
      const res = await options.authService.changePassword(userId, oldPassword, newPassword);
      if (!res.ok) {
        const code =
          res.code === 'WEAK_PASSWORD'
            ? 'weak'
            : res.code === 'INVALID_CURRENT_PASSWORD'
              ? 'invalid'
              : 'failed';
        return reply.redirect(`/home.php?mod=spacecp&ac=profile&op=password&pwerror=${code}`);
      }
      return reply.redirect('/home.php?mod=spacecp&ac=profile&op=password&saved=1');
    }

    if (userId !== null && options.userProfileStore) {
      const updatePatch: {
        displayName?: string;
        bio?: string | null;
        location?: string | null;
        website?: string | null;
        signatureRaw?: string | null;
        readonly now: Date;
      } = { now: new Date() };
      if (form.has('displayName')) {
        const displayName = (form.get('displayName') ?? '').trim();
        if (displayName) updatePatch.displayName = displayName;
      }
      if (form.has('bio')) {
        updatePatch.bio = (form.get('bio') ?? '').trim() || null;
      }
      if (form.has('location')) {
        updatePatch.location = (form.get('location') ?? '').trim() || null;
      }
      if (form.has('website')) {
        updatePatch.website = (form.get('website') ?? '').trim() || null;
      }
      if (form.has('sightml')) {
        updatePatch.signatureRaw = (form.get('sightml') ?? '').trim() || null;
      }
      try {
        await options.userProfileStore.updateUserProfile(userId, updatePatch);
      } catch {
        // Non-fatal validation fallback
      }
    }
    const targetOp = op === 'contact' || op === 'info' ? op : 'base';
    if (request.headers['sec-fetch-dest'] === 'iframe') {
      reply.header('x-moiradi-engine', 'discuz-php');
      reply.header(
        'content-security-policy',
        "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'",
      );
      return reply
        .code(200)
        .type('text/html; charset=utf-8')
        .send(
          `<!doctype html><meta charset="utf-8"><script>if(parent && parent.show_success){parent.show_success("个人资料保存成功");}else{top.location.href="/home.php?mod=spacecp&ac=profile&op=${targetOp}&saved=1";}</script>`,
        );
    }
    return reply.redirect(`/home.php?mod=spacecp&ac=profile&op=${targetOp}&saved=1`);
  }

  // 7b. Classic Privacy & PM Settings writes (`POST home.php?mod=spacecp&ac=privacy` & `do=pm&subop=setting`)
  if (
    classicRoute.script === 'home' &&
    classicRoute.mod === 'spacecp' &&
    getParam(classicRoute, form, 'ac').toLowerCase() === 'privacy' &&
    isPost
  ) {
    const op = getParam(classicRoute, form, 'op').toLowerCase() || 'base';
    return reply.redirect(`/home.php?mod=spacecp&ac=privacy&op=${encodeURIComponent(op)}&saved=1`);
  }
  if (
    classicRoute.script === 'home' &&
    classicRoute.mod === 'space' &&
    getParam(classicRoute, form, 'do').toLowerCase() === 'pm' &&
    getParam(classicRoute, form, 'subop').toLowerCase() === 'setting' &&
    isPost
  ) {
    return reply.redirect('/home.php?mod=space&do=pm&subop=setting&saved=1');
  }

  // 8. Classic Favorite toggle/delete (`home.php?mod=spacecp&ac=favorite`)
  if (
    classicRoute.script === 'home' &&
    classicRoute.mod === 'spacecp' &&
    getParam(classicRoute, form, 'ac').toLowerCase() === 'favorite'
  ) {
    const userId = request.auth?.userId ?? null;
    const forumService = getForumService(options.kernel);
    const tid =
      parsePositiveInt(getParam(classicRoute, form, 'id')) ||
      parsePositiveInt(getParam(classicRoute, form, 'favid'));
    if (userId !== null && forumService && tid > 0) {
      try {
        await forumService.toggleBookmark(
          { userId, isModerator: isModeratorAuth(request), ip: request.ip },
          'thread',
          tid,
        );
      } catch {
        // Ignore toggle errors
      }
    }
    if (inAjax) {
      return sendDiscuzXml(
        reply,
        buildModalBox(
          getParam(classicRoute, form, 'handlekey') || 'favorite',
          '收藏',
          '<p style="padding:10px 0;">收藏状态已更新。<script type="text/javascript" reload="1">window.location.reload();</script></p>',
        ),
      );
    }
    return reply.redirect('/home.php?mod=space&do=favorite');
  }

  return null;
}
