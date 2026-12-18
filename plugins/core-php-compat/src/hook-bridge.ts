import type { PluginContext } from '@moiradi/plugin-sdk';
import { type SlotNode, type SlotViewerContext, sanitizeSlotHtml } from '@moiradi/shared';
import type { ClassicRoute } from './classic-router.js';
import { buildContextEnvelope } from './gateway.js';
import type { PhpHostClient } from './php-host-client.js';

export const DEFAULT_LEGACY_HOOK_TIMEOUT_MS = 800;

const DISCUZ_RELATIVE_SCRIPT_RE =
  /^(?:plugin|forum|home|member|portal|misc|search)\.php(?:\?[^\s"'<>]*)?$/i;
const SHOW_WINDOW_RE = /showWindow\(\s*['"][^'"]+['"]\s*,\s*['"]([^'"]+)['"]/i;

function normalizeDiscuzRelativeHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (DISCUZ_RELATIVE_SCRIPT_RE.test(trimmed)) {
    return `/${trimmed}`;
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\')) {
    return trimmed;
  }
  return null;
}

/**
 * Normalizes real Discuz! legacy plugin hook HTML (e.g. `zqlj_sign`, `dsu_paulsign`)
 * before running the strict `parse5` allowlist sanitizer:
 * - Rewrites relative `plugin.php?...` / `forum.php?...` hrefs to root-relative `/plugin.php?...`.
 * - Rewrites `<a href="javascript:;" onclick="showWindow('id', 'plugin.php?...')">` into
 *   a standard root-relative `<a href="/plugin.php?...">` link (since Discuz! `common.js`
 *   is not loaded in Native React).
 * - Corrects common `target="_balnk"` typos to `target="_blank"`.
 */
export function sanitizeLegacyDiscuzHookHtml(rawHtml: string): string {
  return sanitizeSlotHtml(rawHtml, {
    transformAnchor: (attrs) => {
      const { href, onclick, target } = attrs;
      let nextHref: string | undefined;
      let nextTarget: string | undefined;

      if (href) {
        const lowerHref = href.trim().toLowerCase();
        if (lowerHref.startsWith('javascript:') || lowerHref === '#') {
          const match = onclick ? SHOW_WINDOW_RE.exec(onclick) : null;
          const extracted = match?.[1] ? normalizeDiscuzRelativeHref(match[1]) : null;
          if (extracted) {
            nextHref = extracted;
          }
        } else {
          const normalized = normalizeDiscuzRelativeHref(href);
          if (normalized) {
            nextHref = normalized;
          }
        }
      }

      if (target && target.trim().toLowerCase() === '_balnk') {
        nextTarget = '_blank';
      }

      if (nextHref === undefined && nextTarget === undefined) {
        return null;
      }
      return {
        ...(nextHref !== undefined ? { href: nextHref } : {}),
        ...(nextTarget !== undefined ? { target: nextTarget } : {}),
      };
    },
  });
}

export const NATIVE_SLOT_TO_DISCUZ_HOOK: Readonly<Record<string, string>> = {
  'header.actions': 'global_header',
  'header.usernav': 'global_usernav_extra1',
  'header.cpnav': 'global_cpnav_extra1',
  'forum.top': 'index_top',
  'forum.list_top': 'forumdisplay_top',
  'forum.thread_badge': 'forumdisplay_thread',
  'thread.above_posts': 'viewthread_top',
  'thread.post_top': 'viewthread_posttop',
  'thread.below_post': 'viewthread_postbottom',
  'thread.post_sidebar_top': 'viewthread_sidetop',
  'thread.post_sidebar_bottom': 'viewthread_sidebottom',
  'thread.fastpost_content': 'viewthread_fastpost_content',
  'user.profile.badges': 'space_profile_baseinfo_bottom',
  footer: 'global_footer',
};

function classicHooksForRoute(classicRoute: ClassicRoute): readonly {
  readonly slotName: string;
  readonly discuzHookName: string;
}[] {
  const pairs: Array<{ readonly slotName: string; readonly discuzHookName: string }> = [
    { slotName: 'header.actions', discuzHookName: 'global_header' },
    { slotName: 'header.usernav', discuzHookName: 'global_usernav_extra1' },
    { slotName: 'header.cpnav', discuzHookName: 'global_cpnav_extra1' },
    { slotName: 'footer', discuzHookName: 'global_footer' },
  ];

  if (classicRoute.script === 'forum') {
    if (classicRoute.mod === 'index') {
      pairs.push({ slotName: 'forum.top', discuzHookName: 'index_top' });
    } else if (classicRoute.mod === 'forumdisplay') {
      pairs.push(
        { slotName: 'forum.top', discuzHookName: 'forumdisplay_top' },
        { slotName: 'forum.list_top', discuzHookName: 'forumdisplay_top' },
        { slotName: 'forum.thread_badge', discuzHookName: 'forumdisplay_thread' },
      );
    } else if (classicRoute.mod === 'viewthread') {
      pairs.push(
        { slotName: 'thread.above_posts', discuzHookName: 'viewthread_top' },
        { slotName: 'thread.post_top', discuzHookName: 'viewthread_posttop' },
        { slotName: 'thread.below_post', discuzHookName: 'viewthread_postbottom' },
        { slotName: 'thread.post_sidebar_top', discuzHookName: 'viewthread_sidetop' },
        { slotName: 'thread.post_sidebar_bottom', discuzHookName: 'viewthread_sidebottom' },
        { slotName: 'thread.fastpost_content', discuzHookName: 'viewthread_fastpost_content' },
      );
    }
  } else if (classicRoute.script === 'home' && classicRoute.mod === 'space') {
    pairs.push({
      slotName: 'user.profile.badges',
      discuzHookName: 'space_profile_baseinfo_bottom',
    });
  }

  return pairs;
}

export interface CollectTsPluginHooksInput {
  readonly resolveLegacySlotHtml: (slotName: string, ctx: SlotViewerContext) => Promise<string>;
  readonly applyHook?: <TValue, TContext>(
    hookName: string,
    initialValue: TValue,
    context: TContext,
  ) => Promise<TValue>;
  readonly classicRoute: ClassicRoute;
  readonly viewer: SlotViewerContext;
  /** Optional Classic DIY region IDs (e.g. `['diy1', 'diy2']`) bridged to `classic.diy.<id>` slots. */
  readonly diyRegionIds?: readonly string[];
}

/**
 * Direction 1 (`TS Plugin -> Classic PHP Template`):
 * Collects sanitized HTML contributions from active native TS plugins for the
 * classic Discuz! template hooks relevant to `classicRoute`, then runs the
 * `classic.template_hooks` kernel transform hook.
 */
export async function collectTsPluginHooksForClassic(
  input: CollectTsPluginHooksInput,
): Promise<Record<string, string>> {
  const hooks: Record<string, string> = {};
  const targets = classicHooksForRoute(input.classicRoute);

  for (const { slotName, discuzHookName } of targets) {
    const html = await input.resolveLegacySlotHtml(slotName, input.viewer);
    if (html) {
      let styledHtml = html;
      if (discuzHookName === 'global_header') {
        styledHtml = `<div class="wp cl" style="margin:6px auto;text-align:right">${html}</div>`;
      } else if (
        discuzHookName === 'index_top' ||
        discuzHookName === 'forumdisplay_top' ||
        discuzHookName === 'viewthread_top'
      ) {
        styledHtml = `<div class="bm" style="margin-bottom:10px"><div class="bm_c cl">${html}</div></div>`;
      }
      hooks[discuzHookName] = hooks[discuzHookName]
        ? `${hooks[discuzHookName]}${styledHtml}`
        : styledHtml;
    }
  }

  if (input.diyRegionIds) {
    for (const regionId of input.diyRegionIds) {
      if (!/^[a-z0-9_-]{1,64}$/i.test(regionId)) continue;
      const html = await input.resolveLegacySlotHtml(`classic.diy.${regionId}`, input.viewer);
      if (html) {
        hooks[`diy_${regionId}`] = html;
      }
    }
  }

  if (input.applyHook) {
    const transformed = await input.applyHook('classic.template_hooks', hooks, {
      classicRoute: input.classicRoute,
      viewer: input.viewer,
    });
    const sanitized: Record<string, string> = {};
    for (const [k, v] of Object.entries(transformed)) {
      const safe = sanitizeSlotHtml(v);
      if (safe) {
        sanitized[k] = safe;
      }
    }
    return sanitized;
  }

  return hooks;
}

export interface LegacyPhpSlotBridgeOptions {
  readonly phpHostClient: Pick<PhpHostClient, 'invoke'>;
  /** Only slots explicitly enabled here will invoke PHP-FPM `invoke-hooks`. */
  readonly enabledSlots: readonly string[];
  /** Per-call timeout in milliseconds (defaults to 800ms) so slow PHP never stalls native UI. */
  readonly timeoutMs?: number;
}

async function invokeWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Direction 2 (`Legacy PHP Plugin -> Native React <PluginSlot />`):
 * Registers guarded slot bridges on `@moiradi/plugin-php-compat` that invoke the
 * PHP-FPM sidecar in `invoke-hooks` mode with a strict timeout, sanitize the
 * returned HTML via `sanitizeSlotHtml`, and emit safe `SlotNode`s.
 */
export function registerLegacyPhpSlotBridge(
  ctx: PluginContext,
  options: LegacyPhpSlotBridgeOptions,
): void {
  const timeoutMs = options.timeoutMs ?? DEFAULT_LEGACY_HOOK_TIMEOUT_MS;

  for (const slotName of options.enabledSlots) {
    const discuzHookName = NATIVE_SLOT_TO_DISCUZ_HOOK[slotName] ?? slotName;
    ctx.slots.register(slotName, {
      priority: 200,
      // Classic PHP templates invoke LegacyPluginRunner directly; never loop back via invoke-hooks
      legacyHtml: () => '',
      resolveNative: async (viewer): Promise<SlotNode | null> => {
        const mod =
          viewer.threadId !== undefined
            ? 'viewthread'
            : viewer.forumId !== undefined
              ? 'forumdisplay'
              : 'index';
        const params: Record<string, string> = {
          ...(viewer.forumId !== undefined ? { fid: String(viewer.forumId) } : {}),
          ...(viewer.threadId !== undefined ? { tid: String(viewer.threadId) } : {}),
        };

        const envelope = buildContextEnvelope({
          mode: 'invoke-hooks',
          auth: {
            userId: viewer.userId,
            username: viewer.username ?? '',
            primaryRoleId: null,
            roleSlugs: viewer.roleSlugs,
            sessionId: '',
            csrfToken: '',
            clientIp: '127.0.0.1',
          },
          method: 'GET',
          url: viewer.path ?? '/',
          classicRoute: {
            script: 'forum',
            mod,
            params,
            isMobile: false,
            isAjax: false,
            isRewritten: false,
          },
          headers: { 'x-moiradi-slot': slotName, 'x-moiradi-hook': discuzHookName },
          cookies: {},
        });

        try {
          const response = await invokeWithTimeout(
            options.phpHostClient.invoke(envelope),
            timeoutMs,
          );
          if (!response || !response.ok || !response.pluginHooks) {
            return null;
          }
          const raw = response.pluginHooks[discuzHookName] ?? response.pluginHooks[slotName];
          const rawHtml =
            typeof raw === 'string'
              ? raw
              : raw && typeof raw === 'object'
                ? Object.values(raw).join('')
                : '';
          const safeHtml = sanitizeLegacyDiscuzHookHtml(rawHtml);
          if (!safeHtml) {
            return null;
          }
          return {
            kind: 'html',
            id: `php:${discuzHookName}`,
            html: safeHtml,
          };
        } catch (err) {
          ctx.logger.warn(`Legacy PHP slot bridge failed for "${slotName}"`, {
            slotName,
            discuzHookName,
            error: err instanceof Error ? err.message : String(err),
          });
          return null;
        }
      },
    });
  }
}
