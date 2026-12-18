import type { ModerationStore, UserProfileStore } from '@moiradi/db';
import type { AuthService, MoiradiKernel } from '@moiradi/kernel';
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
      if (typeof v === 'string' || typeof v === 'number') {
        sp.set(k, String(v));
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
      const label = request.auth?.userId ? '在线' : '游客';
      if (inAjax) {
        return sendDiscuzXml(reply, label);
      }
      return reply.redirect('/forum.php');
    }

    if (classicRoute.mod === 'register') {
      return reply.redirect('/register');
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
        const errMsg = escapeHtml(loginRes.message ?? '用户名或密码错误');
        if (inAjax) {
          return sendDiscuzXml(
            reply,
            buildModalBox('login', '登录失败', `<p class="alert_error">${errMsg}</p>`),
          );
        }
        return reply.redirect('/member.php?mod=logging&action=login&loginerror=1');
      }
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

    const reportFormHtml = `<form id="reportform" method="post" autocomplete="off" action="/misc.php?mod=report&amp;reportsubmit=yes&amp;inajax=1" onsubmit="ajaxpost('reportform', 'return_${escapeHtml(handlekey)}', 'return_${escapeHtml(handlekey)}', 'onerror');return false;"><input type="hidden" name="rtype" value="${escapeHtml(rtype)}" /><input type="hidden" name="rid" value="${rid}" /><input type="hidden" name="tid" value="${tid}" /><input type="hidden" name="fid" value="${fid}" /><input type="hidden" name="handlekey" value="${escapeHtml(handlekey)}" /><div id="return_${escapeHtml(handlekey)}"></div><p class="mbn">请填写举报理由：</p><textarea name="message" rows="3" cols="40" class="pt" style="width:280px;" required="required"></textarea><p class="mtm"><button type="submit" name="reportsubmit" value="yes" class="pn pnc"><strong>提交举报</strong></button></p></form>`;
    return sendDiscuzXml(reply, buildModalBox(handlekey, '举报内容', reportFormHtml));
  }

  // 6. Classic Send-PM modal & write (`home.php?mod=spacecp&ac=pm`)
  if (
    classicRoute.script === 'home' &&
    classicRoute.mod === 'spacecp' &&
    getParam(classicRoute, form, 'ac').toLowerCase() === 'pm'
  ) {
    const op = getParam(classicRoute, form, 'op').toLowerCase();
    const handlekey = getParam(classicRoute, form, 'handlekey') || 'sendpm';

    // Let checknewpm pass through to DiscuzShim JS handler
    if (op === 'checknewpm') {
      return null;
    }

    if (isPost) {
      const userId = request.auth?.userId ?? null;
      const dmService = getDmService(options.kernel);
      const message = getParam(classicRoute, form, 'message').trim();
      let touid = parsePositiveInt(getParam(classicRoute, form, 'touid'));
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
          await dmService.sendMessage(conv.id, userId, message);
          if (inAjax) {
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
      const pmFormHtml = `<form id="pmform_modal" method="post" autocomplete="off" action="/home.php?mod=spacecp&amp;ac=pm&amp;pmsubmit=yes&amp;inajax=1" onsubmit="ajaxpost('pmform_modal', 'return_${escapeHtml(handlekey)}', 'return_${escapeHtml(handlekey)}', 'onerror');return false;"><input type="hidden" name="touid" value="${touid}" /><input type="hidden" name="handlekey" value="${escapeHtml(handlekey)}" /><div id="return_${escapeHtml(handlekey)}"></div>${
        touid > 0
          ? `<p class="mbn">收件人：<strong>${escapeHtml(recipientName)}</strong></p>`
          : '<p class="mbn">收件人用户名：<input type="text" name="username" class="px" required="required" /></p>'
      }<textarea name="message" rows="4" cols="40" class="pt" style="width:280px;" placeholder="输入短消息内容..." required="required"></textarea><p class="mtm"><button type="submit" name="pmsubmit" value="yes" class="pn pnc"><strong>发送</strong></button> <a href="/home.php?mod=space&amp;do=pm" class="xi2" style="margin-left:10px;">进入消息中心</a></p></form>`;
      return sendDiscuzXml(reply, buildModalBox(handlekey, '发送短消息', pmFormHtml));
    }
  }

  // 7. Classic Profile Edit write (`POST home.php?mod=spacecp&ac=profile`)
  if (
    classicRoute.script === 'home' &&
    classicRoute.mod === 'spacecp' &&
    (getParam(classicRoute, form, 'ac').toLowerCase() === 'profile' ||
      getParam(classicRoute, form, 'ac') === '') &&
    isPost
  ) {
    const userId = request.auth?.userId ?? null;
    if (userId !== null && options.userProfileStore) {
      const displayName = getParam(classicRoute, form, 'displayName').trim();
      const bio = getParam(classicRoute, form, 'bio').trim();
      const location = getParam(classicRoute, form, 'location').trim();
      const website = getParam(classicRoute, form, 'website').trim();
      const sightml = getParam(classicRoute, form, 'sightml').trim();
      try {
        await options.userProfileStore.updateUserProfile(userId, {
          ...(displayName ? { displayName } : {}),
          bio: bio || null,
          location: location || null,
          website: website || null,
          signatureRaw: sightml || null,
          now: new Date(),
        });
      } catch {
        // Non-fatal validation fallback
      }
    }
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
          '<!doctype html><meta charset="utf-8"><script>if(parent && parent.show_success){parent.show_success("个人资料保存成功");}else{top.location.href="/home.php?mod=spacecp&ac=profile&saved=1";}</script>',
        );
    }
    return reply.redirect('/home.php?mod=spacecp&ac=profile&saved=1');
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
