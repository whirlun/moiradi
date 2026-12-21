import type { AdminStore, ModerationStore, ThemeStore, UserProfileStore } from '@moiradi/db';
import {
  type AuthService,
  type MoiradiKernel,
  type RequestAuthContext,
  type ThemeRegistry,
  renderNativeShellHtml,
  resolveRenderEngine,
} from '@moiradi/kernel';
import {
  type ClassicRoute,
  type PhpHostClient,
  buildContextEnvelope,
  classicToNativePath,
  collectTsPluginHooksForClassic,
  nativeToClassicRoute,
  parseClassicRoute,
  replayBridgeSideEffects,
} from '@moiradi/plugin-php-compat';
import { type RenderMode, negotiateAcceptLanguage } from '@moiradi/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { SESSION_COOKIE_NAME, parseCookieHeader, serializeSessionCookie } from './auth-routes.js';
import { handleClassicAction } from './classic-actions.js';
import { buildClassicViewModel } from './classic-viewmodel.js';

export interface StranglerGatewayOptions {
  readonly renderMode: RenderMode;
  readonly kernel: MoiradiKernel;
  readonly themeRegistry: ThemeRegistry;
  readonly themeStore?: ThemeStore;
  readonly adminStore?: AdminStore;
  readonly authService?: AuthService;
  readonly userProfileStore?: UserProfileStore;
  readonly moderationStore?: ModerationStore;
  readonly isProduction?: boolean;
  readonly phpHostClient?: PhpHostClient;
  readonly phpHostBaseUrl?: string;
  readonly vendorImportMap?: Readonly<Record<string, string>>;
  readonly onInvalidateCache?: (cacheKey: string) => void | Promise<void>;
}

const MOBILE_UA_RE = /Mobile|Android|iPhone|iPad|iPod/i;
const SAFE_CLASSIC_TPL_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const CLASSIC_TPL_COOKIE_NAME = 'classic_tpl';

function resolveClassicTplSelection(
  classicRoute: ClassicRoute,
  cookies: Readonly<Record<string, string>>,
): { readonly tplDir?: string; readonly setCookieHeader?: string } {
  const { tpl: queryTpl } = classicRoute.params;
  if (queryTpl !== undefined) {
    if (queryTpl === '' || queryTpl === 'default') {
      return {
        tplDir: 'template/default',
        setCookieHeader: `${CLASSIC_TPL_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax`,
      };
    }
    if (SAFE_CLASSIC_TPL_ID_RE.test(queryTpl)) {
      return {
        tplDir: `template/${queryTpl}`,
        setCookieHeader: `${CLASSIC_TPL_COOKIE_NAME}=${encodeURIComponent(queryTpl)}; Path=/; Max-Age=86400; SameSite=Lax`,
      };
    }
  }

  const cookieTpl = cookies[CLASSIC_TPL_COOKIE_NAME];
  if (cookieTpl && cookieTpl !== 'default' && SAFE_CLASSIC_TPL_ID_RE.test(cookieTpl)) {
    return { tplDir: `template/${cookieTpl}` };
  }

  const { CLASSIC_TPL_DIR: rawEnvTpl } = process.env;
  const envTpl = rawEnvTpl?.trim();
  if (envTpl) {
    const bare = envTpl.startsWith('template/') ? envTpl.slice('template/'.length) : envTpl;
    if (SAFE_CLASSIC_TPL_ID_RE.test(bare)) {
      return { tplDir: `template/${bare}` };
    }
  }

  return {};
}

function getFallbackGuestAuth(request: FastifyRequest): RequestAuthContext {
  if (request.auth) {
    return request.auth;
  }
  return {
    userId: null,
    username: '',
    primaryRoleId: null,
    roleSlugs: ['guest'],
    sessionId: '',
    csrfToken: '00000000000000000000000000000000',
    clientIp: request.ip,
  };
}

function serializeRequestBodyForClassic(request: FastifyRequest): string | undefined {
  if (typeof request.body === 'string') {
    return request.body;
  }
  if (request.body === undefined || request.body === null) {
    return undefined;
  }
  const contentType = String(request.headers['content-type'] ?? '').toLowerCase();
  if (
    typeof request.body === 'object' &&
    (contentType === '' || contentType.includes('application/x-www-form-urlencoded'))
  ) {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(request.body as Record<string, unknown>)) {
      if (Array.isArray(v)) {
        for (const item of v) {
          if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
            sp.append(k, String(item));
          }
        }
      } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        sp.set(k, String(v));
      }
    }
    return sp.toString();
  }
  return JSON.stringify(request.body);
}

const STRIPPED_PHP_HEADERS = new Set([
  'cookie',
  'authorization',
  'proxy-authorization',
  'x-csrf-token',
]);

function normalizeHeadersForPhp(raw: FastifyRequest['headers']): Readonly<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const lower = k.toLowerCase();
    if (STRIPPED_PHP_HEADERS.has(lower) || lower.startsWith('x-moiradi-')) {
      continue;
    }
    if (typeof v === 'string') {
      result[lower] = v;
    } else if (Array.isArray(v)) {
      result[lower] = v.join(', ');
    }
  }
  return result;
}

function filterCookiesForPhp(
  rawCookies: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const safe: Record<string, string> = {};
  for (const [name, value] of Object.entries(rawCookies)) {
    const lower = name.toLowerCase();
    if (lower.startsWith('moiradi_') || lower === SESSION_COOKIE_NAME) {
      continue;
    }
    safe[name] = value;
  }
  return safe;
}

async function dispatchToPhpHost(
  request: FastifyRequest,
  reply: FastifyReply,
  classicRoute: ClassicRoute,
  options: StranglerGatewayOptions,
): Promise<FastifyReply> {
  if (!options.phpHostClient) {
    return reply.code(503).send({
      error: 'PHP_COMPAT_UNAVAILABLE',
      message: 'PHP Compatibility Host is not configured for this server.',
    });
  }

  const mode = classicRoute.script === 'plugin' ? 'run-plugin' : 'render-template';
  const auth = getFallbackGuestAuth(request);
  const cookies = filterCookiesForPhp(parseCookieHeader(request.headers.cookie));
  const classicTpl = resolveClassicTplSelection(classicRoute, cookies);

  let tsPluginHooks: Record<string, string> | undefined;
  let viewModel: Record<string, unknown> | undefined;

  let activeCurrencies: readonly {
    readonly id: number;
    readonly code: string;
    readonly name: string;
    readonly symbol: string;
  }[] = [];
  try {
    const creditSvc = options.kernel.getService<{
      isEnabled(): boolean;
      listCurrencies(): Promise<
        readonly {
          readonly id: number;
          readonly code: string;
          readonly name: string;
          readonly symbol: string;
        }[]
      >;
    }>('credit.service');
    if (creditSvc.isEnabled()) {
      const listed = await creditSvc.listCurrencies();
      activeCurrencies = [...listed].sort((a, b) => a.id - b.id);
    }
  } catch {
    // Credit service optional
  }

  const dynamicExtCreditsMap: Record<string, string> = {};
  const dynamicExtCreditsMeta: Record<string, { title: string; unit: string; available: number }> =
    {};
  activeCurrencies.forEach((cur, idx) => {
    const slot = String(idx + 1);
    dynamicExtCreditsMap[slot] = cur.code;
    dynamicExtCreditsMap[`extcredits${slot}`] = cur.code;
    dynamicExtCreditsMeta[slot] = { title: cur.name, unit: cur.symbol, available: 1 };
  });

  if (mode === 'render-template') {
    const rawAccept = request.headers['accept-language'];
    const acceptHeader = Array.isArray(rawAccept) ? rawAccept.join(',') : rawAccept;
    const { fid, tid } = classicRoute.params;
    const fidNum = fid ? Number.parseInt(fid, 10) : Number.NaN;
    const tidNum = tid ? Number.parseInt(tid, 10) : Number.NaN;
    const diyRegionIds = options.kernel
      .getRegisteredSlotNames()
      .filter((name) => name.startsWith('classic.diy.'))
      .map((name) => name.slice('classic.diy.'.length));
    const classicRawBody = serializeRequestBodyForClassic(request);
    const [collected, builtViewModel] = await Promise.all([
      collectTsPluginHooksForClassic({
        resolveLegacySlotHtml: (slotName, viewer) =>
          options.kernel.resolveLegacySlotHtml(slotName, viewer),
        applyHook: (hookName, initialValue, ctx) =>
          options.kernel.applyHook(hookName, initialValue, ctx),
        classicRoute,
        ...(diyRegionIds.length > 0 ? { diyRegionIds } : {}),
        viewer: {
          userId: auth.userId,
          username: auth.username || null,
          roleSlugs: auth.roleSlugs,
          locale: negotiateAcceptLanguage(acceptHeader),
          path: request.url,
          ...(Number.isSafeInteger(fidNum) && fidNum > 0 ? { forumId: fidNum } : {}),
          ...(Number.isSafeInteger(tidNum) && tidNum > 0 ? { threadId: tidNum } : {}),
        },
      }),
      buildClassicViewModel({
        classicRoute,
        kernel: options.kernel,
        auth,
        ...(classicRawBody !== undefined ? { rawBody: classicRawBody } : {}),
        ...(options.adminStore !== undefined ? { adminStore: options.adminStore } : {}),
        ...(options.userProfileStore !== undefined
          ? { userProfileStore: options.userProfileStore }
          : {}),
      }),
    ]);
    if (Object.keys(collected).length > 0) {
      tsPluginHooks = collected;
    }
    if (builtViewModel && Object.keys(dynamicExtCreditsMap).length > 0) {
      const { G: rawG } = builtViewModel;
      const existingG =
        typeof rawG === 'object' && rawG !== null ? (rawG as Record<string, unknown>) : {};
      const { setting: rawSetting } = existingG;
      const existingSetting =
        typeof rawSetting === 'object' && rawSetting !== null
          ? (rawSetting as Record<string, unknown>)
          : {};
      viewModel = {
        ...builtViewModel,
        G: {
          ...existingG,
          setting: {
            ...existingSetting,
            moiradi_extcredits_map: dynamicExtCreditsMap,
            extcredits: dynamicExtCreditsMeta,
          },
        },
      };
    } else {
      viewModel = builtViewModel;
    }
  } else if (mode === 'run-plugin') {
    const siteNameSetting = options.adminStore
      ? await options.adminStore.getSetting('site.name').catch(() => null)
      : null;
    const bbname =
      typeof siteNameSetting?.valueJson === 'string' && siteNameSetting.valueJson.trim()
        ? siteNameSetting.valueJson.trim()
        : 'Moiradi';
    let userCredits = 0;
    if (auth.userId !== null) {
      try {
        const creditService = options.kernel.getService<{
          getUserBalances(userId: number): Promise<readonly { readonly balance: number }[]>;
        }>('credit.service');
        const balances = await creditService.getUserBalances(auth.userId);
        userCredits = balances.reduce((sum, b) => sum + b.balance, 0);
      } catch {
        // Credit service optional
      }
    }
    viewModel = {
      G: {
        setting: {
          bbname,
          sitename: bbname,
          ...(Object.keys(dynamicExtCreditsMap).length > 0
            ? {
                moiradi_extcredits_map: dynamicExtCreditsMap,
                extcredits: dynamicExtCreditsMeta,
              }
            : {}),
        },
        member: { credits: userCredits },
      },
    };
  }

  const rawBody = serializeRequestBodyForClassic(request);

  const envelope = buildContextEnvelope({
    mode,
    auth,
    method: request.method,
    url: request.url,
    classicRoute,
    headers: normalizeHeadersForPhp(request.headers),
    cookies,
    ...(classicTpl.tplDir !== undefined ? { tplDir: classicTpl.tplDir } : {}),
    ...(rawBody !== undefined ? { body: rawBody } : {}),
    ...(viewModel !== undefined ? { viewModel } : {}),
    ...(tsPluginHooks !== undefined ? { tsPluginHooks } : {}),
  });

  const bridgeRes = await options.phpHostClient.invoke(envelope);
  let sessionLoginFailed = false;
  let sessionLoginErrorMsg = '';
  const setCookieHeaders = await replayBridgeSideEffects(bridgeRes.sideEffects, {
    emitEvent: (name, payload) => options.kernel.emitEvent(name, payload),
    onSessionLogin: async (req) => {
      if (!options.authService) {
        sessionLoginFailed = true;
        sessionLoginErrorMsg = '当前环境未启用认证服务，无法切换账号。';
        return null;
      }
      const loginRes = await options.authService.loginWithPassword({
        identifier: req.username,
        password: req.password,
        ip: request.ip,
        userAgent: String(request.headers['user-agent'] ?? ''),
      });
      if (!loginRes.ok) {
        sessionLoginFailed = true;
        sessionLoginErrorMsg = loginRes.message ?? '账号或密码验证失败，无法切换。';
        return null;
      }
      const maxAgeSec =
        req.cookietime > 0 ? Math.min(req.cookietime, 60 * 60 * 24 * 30) : 60 * 60 * 24 * 7;
      return serializeSessionCookie(loginRes.rawToken, {
        maxAgeSec,
        secure: Boolean(options.isProduction),
      });
    },
    onSessionLogout: async () => {
      if (options.authService) {
        const rawCookies = parseCookieHeader(request.headers.cookie);
        const rawToken = Object.hasOwn(rawCookies, SESSION_COOKIE_NAME)
          ? rawCookies[SESSION_COOKIE_NAME]
          : undefined;
        await options.authService.logout(rawToken);
      }
      return serializeSessionCookie('', {
        maxAgeSec: 0,
        secure: Boolean(options.isProduction),
      });
    },
    onCreditAdjustment: async (adj) => {
      try {
        const creditService = options.kernel.getService<{
          isEnabled(): boolean;
          adjustBalance(req: {
            readonly userId: number;
            readonly currencyCode: string;
            readonly delta: number;
            readonly operation: string;
            readonly reason?: string;
          }): Promise<unknown>;
        }>('credit.service');
        if (creditService.isEnabled()) {
          let resolvedCode = adj.currencyCode;
          if (
            activeCurrencies.length > 0 &&
            !activeCurrencies.some((c) => c.code === resolvedCode)
          ) {
            const mapped =
              dynamicExtCreditsMap[resolvedCode] ??
              (resolvedCode === 'points' ? activeCurrencies[0]?.code : undefined);
            if (mapped) {
              resolvedCode = mapped;
            }
          }
          await creditService.adjustBalance({
            userId: adj.userId,
            currencyCode: resolvedCode,
            delta: adj.delta,
            operation: adj.operation,
            ...(adj.reason !== undefined ? { reason: adj.reason } : {}),
          });
        }
      } catch (err) {
        request.log.warn({ err, adj }, 'Failed to replay legacy PHP credit adjustment');
      }
    },
    onNotification: async (notif) => {
      try {
        const notifService = options.kernel.getService<{
          notify(input: {
            readonly userId: number;
            readonly type: string;
            readonly title?: string;
            readonly body: string;
            readonly payloadJson?: Record<string, unknown>;
            readonly actorUserId?: number | null;
          }): Promise<unknown>;
        }>('notifications.service');
        await notifService.notify({
          userId: notif.userId,
          type: notif.type,
          title: notif.title,
          body: notif.body ?? notif.title,
          ...(notif.linkUrl !== undefined ? { payloadJson: { linkUrl: notif.linkUrl } } : {}),
          ...(notif.actorUserId !== undefined ? { actorUserId: notif.actorUserId } : {}),
        });
      } catch (err) {
        request.log.warn({ err, notif }, 'Failed to replay legacy PHP notification');
      }
    },
    onDirectMessage: async (dm) => {
      try {
        const dmService = options.kernel.getService<{
          startDirectConversation(
            actorUserId: number,
            targetUserId: number,
          ): Promise<{ readonly id: number }>;
          sendMessage(conversationId: number, senderId: number, body: string): Promise<unknown>;
        }>('dm.service');
        const conv = await dmService.startDirectConversation(dm.fromUserId, dm.toUserId);
        const content = dm.subject ? `[${dm.subject}] ${dm.body}` : dm.body;
        await dmService.sendMessage(conv.id, dm.fromUserId, content);
      } catch {
        // DM plugin may not be registered or users may have blocked each other
      }
    },
    onAuditLog: async (entry) => {
      if (!options.adminStore) return;
      try {
        await options.adminStore.appendAuditLog({
          actorUserId: entry.actorUserId ?? auth.userId ?? null,
          action: entry.action,
          targetType: entry.entityType,
          targetId: String(entry.entityId),
          metadataJson: entry.metadata,
          ip: auth.clientIp,
          createdAt: new Date(),
        });
      } catch {
        // Do not fail HTTP response on non-fatal audit write error
      }
    },
    ...(options.onInvalidateCache !== undefined
      ? { onInvalidateCache: options.onInvalidateCache }
      : {}),
  });

  const SAFE_PHP_RESPONSE_HEADERS = new Set([
    'location',
    'cache-control',
    'content-disposition',
    'etag',
    'last-modified',
    'vary',
  ]);
  reply.header('x-moiradi-engine', 'discuz-php');
  // Discuz! X3.5 legacy common.js requires 'unsafe-eval' for showMenu/showWindow;
  // relax CSP strictly on Classic PHP responses while keeping Native UI CSP strict.
  reply.header(
    'content-security-policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
  );
  reply.header('content-type', bridgeRes.contentType);
  for (const [k, v] of Object.entries(bridgeRes.headers)) {
    const lower = k.toLowerCase();
    if (!SAFE_PHP_RESPONSE_HEADERS.has(lower) && !lower.startsWith('x-legacy-')) {
      continue;
    }
    if (lower === 'location' && (!v.startsWith('/') || v.startsWith('//') || v.startsWith('/\\'))) {
      continue;
    }
    reply.header(lower, v);
  }
  const allCookies = classicTpl.setCookieHeader
    ? [...setCookieHeaders, classicTpl.setCookieHeader]
    : [...setCookieHeaders];
  if (allCookies.length > 0) {
    reply.header('set-cookie', allCookies);
  }

  if (sessionLoginFailed) {
    reply.removeHeader('location');
    const safeErr = (sessionLoginErrorMsg || '账号或密码验证失败，无法切换。')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
    if (classicRoute.isAjax) {
      reply.header('content-type', 'text/xml; charset=utf-8');
      return reply
        .code(200)
        .send(
          `<?xml version="1.0" encoding="utf-8"?><root><![CDATA[<div class="f_c"><h3 class="flb"><em>切换失败</em><span><a href="javascript:;" class="flbc" onclick="hideWindow('myrepeat');" title="关闭">关闭</a></span></h3><div class="c altw"><div class="alert_error"><p>${safeErr}</p></div></div></div>]]></root>`,
        );
    }
    reply.header('content-type', 'text/html; charset=utf-8');
    return reply.code(401).send(`<div class="moiradi-legacy-message">${safeErr}</div>`);
  }

  if (!bridgeRes.ok && bridgeRes.body === undefined) {
    return reply.code(bridgeRes.status).send({
      error: bridgeRes.error?.code ?? 'PHP_BRIDGE_ERROR',
      message: bridgeRes.error?.message ?? 'Legacy PHP request failed.',
    });
  }

  return reply.code(bridgeRes.status).send(bridgeRes.body ?? '');
}

const CLASSIC_STATIC_PATH_RE =
  /^\/(?:static\/[a-zA-Z0-9_./-]+\.(?:css|js|png|gif|jpe?g|svg|ico|woff2?|ttf|eot)|data\/cache\/(?:style_[a-zA-Z0-9_]+\.css|common_[a-zA-Z0-9_]+\.js)|template\/[a-zA-Z0-9_./-]+\.(?:css|js|png|gif|jpe?g|svg|ico|woff2?)|source\/plugin\/[a-zA-Z0-9_]+\/[a-zA-Z0-9_./-]+\.(?:css|js|png|gif|jpe?g|svg|ico|woff2?))$/i;

async function tryProxyClassicStaticAsset(
  request: FastifyRequest,
  reply: FastifyReply,
  phpHostBaseUrl: string,
): Promise<FastifyReply | null> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return null;
  }
  const pathname = request.url.split('?')[0] ?? '';
  if (pathname.includes('..') || !CLASSIC_STATIC_PATH_RE.test(pathname)) {
    return null;
  }
  try {
    const upstream = await fetch(`${phpHostBaseUrl.replace(/\/+$/, '')}${pathname}`, {
      method: request.method,
    });
    if (!upstream.ok) {
      if (pathname.startsWith('/data/cache/style_') && pathname.endsWith('.css')) {
        reply.header('content-type', 'text/css; charset=utf-8');
        reply.header('cache-control', 'public, max-age=60');
        return reply.code(200).send('/* no per-module classic css */\n');
      }
      return reply.code(upstream.status).send({ error: 'NOT_FOUND', message: 'Asset not found.' });
    }
    const contentType = upstream.headers.get('content-type') ?? 'application/octet-stream';
    reply.header('content-type', contentType);
    if (pathname.endsWith('.css')) {
      reply.header('cache-control', 'public, max-age=60');
      // Rewrite hardcoded legacy Discuz! origin URLs (e.g. http://127.0.0.1:8888/static/...)
      // inside cached style_*.css files to root-relative paths so fonts/images load same-origin.
      const cssText = await upstream.text();
      const rewritten = cssText.replace(
        /url\(\s*(['"]?)https?:\/\/[^/'"\s)]+(\/(?:static|template|data)\/[^'"\s)]+)\1\s*\)/gi,
        "url('$2')",
      );
      return reply.code(200).send(rewritten);
    }
    reply.header('cache-control', 'public, max-age=3600');
    const buf = Buffer.from(await upstream.arrayBuffer());
    return reply.code(200).send(buf);
  } catch {
    return reply.code(502).send({ error: 'PHP_ASSET_PROXY_ERROR', message: 'Asset unavailable.' });
  }
}

/**
 * Registers the 3-mode Strangler-Fig fallback handler (`all-native`, `all-classic`, `hybrid`).
 * API routes (`/api/*`) and `/healthz` registered earlier take precedence.
 */
export function registerStranglerGateway(
  app: FastifyInstance,
  options: StranglerGatewayOptions,
): void {
  if (!app.hasContentTypeParser('application/x-www-form-urlencoded')) {
    app.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string', bodyLimit: 16 * 1024 * 1024 },
      (_req, body, done) => {
        done(null, body);
      },
    );
  }
  if (!app.hasContentTypeParser('multipart/form-data')) {
    app.addContentTypeParser(
      'multipart/form-data',
      { parseAs: 'string', bodyLimit: 2 * 1024 * 1024 },
      (_req, body, done) => {
        done(null, body);
      },
    );
  }

  app.setNotFoundHandler(async (request, reply) => {
    if (
      request.url.startsWith('/api/') ||
      request.url.startsWith('/themes/') ||
      request.url.startsWith('/assets/')
    ) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Resource not found.' });
    }

    if (options.phpHostBaseUrl) {
      const assetReply = await tryProxyClassicStaticAsset(request, reply, options.phpHostBaseUrl);
      if (assetReply !== null) {
        return assetReply;
      }
    }

    const classicParsed = parseClassicRoute(request.url);
    const resolvedEngine = resolveRenderEngine(options.renderMode, request.url);

    // Legacy plugin.php & AJAX popup requests always stay on PHP Host when available
    const mustUsePhpHost =
      classicParsed !== null &&
      (classicParsed.script === 'plugin' || classicParsed.isAjax || classicParsed.script === 'api');

    if (resolvedEngine === 'discuz-php' || mustUsePhpHost) {
      const targetRoute = classicParsed ?? nativeToClassicRoute(request.url);
      if (!targetRoute) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Route not found.' });
      }
      const actionReply = await handleClassicAction(request, reply, targetRoute, {
        kernel: options.kernel,
        ...(options.authService !== undefined ? { authService: options.authService } : {}),
        ...(options.userProfileStore !== undefined
          ? { userProfileStore: options.userProfileStore }
          : {}),
        ...(options.moderationStore !== undefined
          ? { moderationStore: options.moderationStore }
          : {}),
        ...(options.isProduction !== undefined ? { isProduction: options.isProduction } : {}),
      });
      if (actionReply !== null) {
        return actionReply;
      }
      return dispatchToPhpHost(request, reply, targetRoute, options);
    }

    // Native TS UI engine: render importmap HTML shell for the resolved theme pack
    const canonicalNativePath =
      classicParsed !== null ? (classicToNativePath(classicParsed) ?? request.url) : request.url;

    const ua = String(request.headers['user-agent'] ?? '');
    const device = MOBILE_UA_RE.test(ua) ? 'mobile' : 'desktop';
    const queryStr = request.url.includes('?')
      ? request.url.slice(request.url.indexOf('?') + 1)
      : '';
    const queryParams = new URLSearchParams(queryStr);
    const safeMode = queryParams.get('theme') === 'safe';
    const previewThemeId = queryParams.get('previewTheme');
    const isAdminUser = Boolean(request.auth?.roleSlugs.includes('admin'));
    const userId = request.auth?.userId ?? null;
    const appearance =
      !safeMode && userId !== null && options.themeStore
        ? await options.themeStore.getUserAppearance(userId)
        : null;
    const preferredThemeId =
      device === 'mobile' ? appearance?.mobileThemeId : appearance?.desktopThemeId;

    const previewCandidate =
      !safeMode && isAdminUser && previewThemeId
        ? options.themeRegistry.get(previewThemeId)
        : undefined;

    const activeTheme =
      previewCandidate && previewCandidate.engine === 'native-ts'
        ? previewCandidate
        : options.themeRegistry.resolveForRequest({
            engine: 'native-ts',
            device,
            userPreferenceId: safeMode ? null : (preferredThemeId ?? null),
            siteDefaultId: 'default-native',
          });

    reply.header('x-moiradi-engine', 'native-ts');
    reply.header('x-moiradi-native-path', canonicalNativePath);

    if (!activeTheme) {
      return reply.code(503).send({
        error: 'NO_ACTIVE_NATIVE_THEME',
        message: 'No active native-ts theme is registered.',
      });
    }

    const [siteNameSetting, siteLocaleSetting] = options.adminStore
      ? await Promise.all([
          options.adminStore.getSetting('site.name').catch(() => null),
          options.adminStore.getSetting('site.locale').catch(() => null),
        ])
      : [null, null];
    const siteName =
      typeof siteNameSetting?.valueJson === 'string' && siteNameSetting.valueJson.trim()
        ? siteNameSetting.valueJson.trim()
        : 'Moiradi';
    const siteLocale =
      typeof siteLocaleSetting?.valueJson === 'string' && siteLocaleSetting.valueJson.trim()
        ? siteLocaleSetting.valueJson.trim()
        : 'en-US';
    const rawAcceptLanguage = request.headers['accept-language'];
    const acceptLanguage = Array.isArray(rawAcceptLanguage)
      ? rawAcceptLanguage.join(',')
      : rawAcceptLanguage;
    const effectiveLocale = negotiateAcceptLanguage(acceptLanguage, siteLocale);

    const html = renderNativeShellHtml({
      title: siteName,
      theme: activeTheme,
      colorScheme: appearance?.colorScheme ?? 'light',
      locale: effectiveLocale,
      renderMode: options.renderMode,
      ...(options.vendorImportMap ? { extraImportMap: options.vendorImportMap } : {}),
      bootstrap: { initialPath: canonicalNativePath },
    });

    reply.header('vary', 'Accept-Language');
    return reply.code(200).type('text/html; charset=utf-8').send(html);
  });
}
