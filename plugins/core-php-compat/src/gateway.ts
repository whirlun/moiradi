import {
  type BridgeAuditLog,
  type BridgeCreditAdjustment,
  type BridgeDirectMessage,
  type BridgeMode,
  type BridgeNotification,
  type BridgeSessionLogin,
  type BridgeSideEffects,
  type ContextEnvelope,
  DISCUZ_GUEST_GROUP_ID,
  deriveLegacyAdminId,
  deriveLegacyFormhash,
} from './bridge-protocol.js';
import type { ClassicRoute } from './classic-router.js';

export interface GatewayAuthInput {
  readonly userId: number | null;
  readonly username: string;
  readonly primaryRoleId: number | null;
  readonly roleSlugs: readonly string[];
  readonly sessionId: string;
  readonly csrfToken: string;
  readonly clientIp: string;
}

export interface BuildEnvelopeInput {
  readonly mode: BridgeMode;
  readonly auth: GatewayAuthInput;
  readonly method: string;
  readonly url: string;
  readonly classicRoute: ClassicRoute;
  readonly headers: Readonly<Record<string, string>>;
  readonly cookies: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly styleId?: number;
  readonly tplDir?: string;
  readonly colorScheme?: string;
  readonly viewModel?: Readonly<Record<string, unknown>>;
  readonly tsPluginHooks?: Readonly<Record<string, string | Readonly<Record<string, string>>>>;
}

export function buildContextEnvelope(input: BuildEnvelopeInput): ContextEnvelope {
  return {
    mode: input.mode,
    auth: {
      userId: input.auth.userId,
      username: input.auth.username,
      primaryRoleId: input.auth.primaryRoleId ?? DISCUZ_GUEST_GROUP_ID,
      adminRole: deriveLegacyAdminId(input.auth.roleSlugs),
      roleSlugs: [...input.auth.roleSlugs],
      formhash: deriveLegacyFormhash(input.auth.csrfToken),
      sessionId: input.auth.sessionId,
      clientIp: input.auth.clientIp,
    },
    request: {
      method: input.method,
      url: input.url,
      script: input.classicRoute.script,
      mod: input.classicRoute.mod,
      query: { ...input.classicRoute.params },
      headers: { ...input.headers },
      cookies: { ...input.cookies },
      ...(input.body !== undefined ? { body: input.body } : {}),
    },
    style: {
      styleId: input.styleId ?? 1,
      ...(input.tplDir !== undefined ? { tplDir: input.tplDir } : {}),
      ...(input.colorScheme !== undefined ? { colorScheme: input.colorScheme } : {}),
      isMobile: input.classicRoute.isMobile,
      isAjax: input.classicRoute.isAjax,
    },
    ...(input.viewModel !== undefined ? { viewModel: { ...input.viewModel } } : {}),
    ...(input.tsPluginHooks !== undefined
      ? {
          tsPluginHooks: Object.fromEntries(
            Object.entries(input.tsPluginHooks).map(([k, v]) => [
              k,
              typeof v === 'string' ? v : { ...v },
            ]),
          ),
        }
      : {}),
  };
}

export interface SideEffectReplayHooks {
  readonly emitEvent: (name: string, payload: Record<string, unknown>) => Promise<void>;
  readonly onInvalidateCache?: (cacheKey: string) => void | Promise<void>;
  readonly onCreditAdjustment?: (adj: BridgeCreditAdjustment) => void | Promise<void>;
  readonly onNotification?: (notif: BridgeNotification) => void | Promise<void>;
  readonly onDirectMessage?: (dm: BridgeDirectMessage) => void | Promise<void>;
  readonly onAuditLog?: (entry: BridgeAuditLog) => void | Promise<void>;
  /**
   * Ring-0 credential verification & session cookie issuance for legacy Discuz!
   * `function/member` (`userlogin` + `setloginstatus`) plugins. Must verify password
   * cryptographically in Ring-0 before returning a `Set-Cookie` header string.
   */
  readonly onSessionLogin?: (req: BridgeSessionLogin) => Promise<string | null>;
  /** Ring-0 session revocation (`clearcookies()`); may return a clearing `Set-Cookie` header. */
  readonly onSessionLogout?: () => Promise<string | null>;
}

export async function replayBridgeSideEffects(
  sideEffects: BridgeSideEffects,
  hooks: SideEffectReplayHooks,
): Promise<readonly string[]> {
  if (hooks.onInvalidateCache) {
    for (const cacheKey of sideEffects.invalidateCaches) {
      await hooks.onInvalidateCache(cacheKey);
    }
  }

  if (hooks.onCreditAdjustment) {
    for (const adj of sideEffects.creditAdjustments) {
      await hooks.onCreditAdjustment(adj);
    }
  }

  if (hooks.onNotification) {
    for (const notif of sideEffects.notifications) {
      await hooks.onNotification(notif);
    }
  }

  if (hooks.onDirectMessage) {
    for (const dm of sideEffects.directMessages) {
      await hooks.onDirectMessage(dm);
    }
  }

  if (hooks.onAuditLog) {
    for (const entry of sideEffects.auditLogs) {
      await hooks.onAuditLog(entry);
    }
  }

  for (const event of sideEffects.events) {
    await hooks.emitEvent(event.name, event.payload);
  }

  const SAFE_COOKIE_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;
  const setCookieHeaders: string[] = [];
  for (const cookie of sideEffects.setCookies) {
    // Never allow legacy PHP to overwrite Ring-0 auth/session/CSRF cookies
    if (
      !SAFE_COOKIE_NAME_RE.test(cookie.name) ||
      cookie.name.toLowerCase().startsWith('moiradi_')
    ) {
      continue;
    }
    const safePath =
      cookie.path?.startsWith('/') && !/[\r\n;]/.test(cookie.path) ? cookie.path : '/';
    const parts = [`${cookie.name}=${encodeURIComponent(cookie.value)}`, `Path=${safePath}`];
    if (cookie.maxAge !== undefined) {
      parts.push(`Max-Age=${cookie.maxAge}`);
    }
    if (cookie.httpOnly) {
      parts.push('HttpOnly');
    }
    parts.push('SameSite=Lax');
    setCookieHeaders.push(parts.join('; '));
  }

  if (sideEffects.sessionLogin && hooks.onSessionLogin) {
    const authCookie = await hooks.onSessionLogin(sideEffects.sessionLogin);
    if (authCookie) {
      setCookieHeaders.push(authCookie);
    }
  } else if (sideEffects.sessionLogout && hooks.onSessionLogout) {
    const clearCookie = await hooks.onSessionLogout();
    if (clearCookie) {
      setCookieHeaders.push(clearCookie);
    }
  }

  return setCookieHeaders;
}
