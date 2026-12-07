import type { AdminStore, ForumStore } from '@moiradi/db';
import type { MoiradiKernel } from '@moiradi/kernel';
import {
  type PluginUiSlotDescriptor,
  type ResolvedSlotItem,
  type SlotViewerContext,
  type SlotsApiResponse,
  negotiateAcceptLanguage,
} from '@moiradi/shared';
import type { FastifyInstance } from 'fastify';

const MAX_SLOTS_PER_REQUEST = 10;
const SLOT_NAME_RE = /^[a-z0-9_.:-]+$/i;

export interface SlotRoutesOptions {
  readonly forumStore?: ForumStore;
  readonly adminStore?: AdminStore;
}

function isModeratorOrAdmin(roleSlugs: readonly string[]): boolean {
  return (
    roleSlugs.includes('admin') ||
    roleSlugs.includes('super_moderator') ||
    roleSlugs.includes('moderator')
  );
}

function parsePositiveInt(raw: unknown): number | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const num = Number.parseInt(raw, 10);
  return Number.isSafeInteger(num) && num > 0 ? num : undefined;
}

/**
 * Registers the guarded `GET /api/v1/slots` endpoint for Native React `<PluginSlot />` rendering.
 *
 * Security guardrails:
 * 1. Allowlist & batch cap (max 10 slot names; unknown/unregistered names short-circuit to `[]`).
 * 2. Verified `request.auth` + IDOR visibility checks on `forumId` and `threadId`.
 * 3. Server-side sanitization via `kernel.resolveSlotNodes()` (`sanitizeSlotNode` / `sanitizeSlotHtml`).
 * 4. `Cache-Control: private, no-store` so user-scoped slot output is never shared across visitors.
 */
export function registerSlotRoutes(
  app: FastifyInstance,
  kernel: MoiradiKernel,
  options: SlotRoutesOptions = {},
): void {
  app.get('/api/v1/slots', async (request, reply) => {
    const {
      names: namesParam,
      forumId: forumIdParam,
      threadId: threadIdParam,
      postId: postIdParam,
      path: pathParam,
    } = (request.query ?? {}) as Record<string, unknown>;
    const rawNames = typeof namesParam === 'string' ? namesParam : '';
    const requestedNames = rawNames
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && SLOT_NAME_RE.test(s));

    const uniqueNames = [...new Set(requestedNames)].slice(0, MAX_SLOTS_PER_REQUEST);

    reply.header('cache-control', 'private, no-store');
    reply.header('vary', 'Cookie, Accept-Language, X-Moiradi-Locale');

    if (uniqueNames.length === 0) {
      return reply.code(200).send({ slots: {} } satisfies SlotsApiResponse);
    }

    // Short-circuit immediately if neither slots, UI slots/pages, nor nav items have active providers
    const activeNames = uniqueNames.filter((name) => kernel.hasSlot(name));
    const activeUiNames = uniqueNames.filter((name) => kernel.hasUiSlots(name));
    const uiPages = kernel.getUiPages();
    if (
      activeNames.length === 0 &&
      activeUiNames.length === 0 &&
      uiPages.length === 0 &&
      !kernel.hasNavItems()
    ) {
      const empty: Record<string, readonly ResolvedSlotItem[]> = {};
      for (const name of uniqueNames) {
        empty[name] = [];
      }
      return reply.code(200).send({ slots: empty, navItems: [] } satisfies SlotsApiResponse);
    }

    const auth = request.auth;
    const userId = auth?.userId ?? null;
    const username = auth?.username ?? null;
    const roleSlugs = auth?.roleSlugs ?? ['guest'];
    const isStaff = isModeratorOrAdmin(roleSlugs);

    // Resolve viewer locale via explicit X-Moiradi-Locale -> Accept-Language -> site.locale -> default
    const siteLocaleSetting = options.adminStore
      ? await options.adminStore.getSetting('site.locale').catch(() => null)
      : null;
    const siteLocale =
      typeof siteLocaleSetting?.valueJson === 'string' && siteLocaleSetting.valueJson.trim()
        ? siteLocaleSetting.valueJson.trim()
        : 'en-US';
    const rawExplicitLocale = request.headers['x-moiradi-locale'];
    const explicitLocale = Array.isArray(rawExplicitLocale)
      ? rawExplicitLocale[0]
      : rawExplicitLocale;
    const rawAccept = request.headers['accept-language'];
    const acceptHeader = Array.isArray(rawAccept) ? rawAccept.join(',') : rawAccept;
    const locale = negotiateAcceptLanguage(
      explicitLocale?.trim() ? explicitLocale : acceptHeader,
      siteLocale,
    );

    // IDOR guard: authorize forumId / threadId before exposing them to slot resolvers
    let authorizedForumId = parsePositiveInt(forumIdParam);
    let authorizedThreadId = parsePositiveInt(threadIdParam);
    const postId = parsePositiveInt(postIdParam);

    if (options.forumStore && authorizedThreadId !== undefined) {
      const thread = await options.forumStore.findThreadById(authorizedThreadId).catch(() => null);
      if (!thread) {
        authorizedThreadId = undefined;
      } else {
        const isAuthor = userId !== null && thread.authorId === userId;
        const hiddenStatus = thread.status === 'deleted' || thread.status === 'pending_review';
        if (hiddenStatus && !isStaff && !isAuthor) {
          authorizedThreadId = undefined;
        } else if (authorizedForumId === undefined) {
          authorizedForumId = thread.forumId;
        }
      }
    }

    if (options.forumStore && authorizedForumId !== undefined) {
      const forum = await options.forumStore.findForumById(authorizedForumId).catch(() => null);
      if (!forum) {
        authorizedForumId = undefined;
        authorizedThreadId = undefined;
      } else {
        const vis = forum.visibility ?? 'public';
        const denied = (vis === 'archived' && !isStaff) || (vis === 'private' && userId === null);
        if (denied) {
          authorizedForumId = undefined;
          authorizedThreadId = undefined;
        }
      }
    }

    const rawPath = typeof pathParam === 'string' && pathParam.startsWith('/') ? pathParam : '/';
    const viewer: SlotViewerContext = {
      userId,
      username,
      roleSlugs,
      locale,
      path: rawPath.slice(0, 256),
      ...(authorizedForumId !== undefined ? { forumId: authorizedForumId } : {}),
      ...(authorizedThreadId !== undefined ? { threadId: authorizedThreadId } : {}),
      ...(postId !== undefined ? { postId } : {}),
    };

    const [resolvedEntries, navItems] = await Promise.all([
      Promise.all(
        uniqueNames.map(async (name) => {
          if (!kernel.hasSlot(name)) {
            return [name, [] as readonly ResolvedSlotItem[]] as const;
          }
          const items = await kernel.resolveSlotNodes(name, viewer);
          return [name, items] as const;
        }),
      ),
      kernel.resolveNavItems(viewer),
    ]);

    const slots: Record<string, readonly ResolvedSlotItem[]> = {};
    for (const [name, items] of resolvedEntries) {
      slots[name] = items;
    }

    const uiSlots: Record<string, readonly PluginUiSlotDescriptor[]> = {};
    for (const name of uniqueNames) {
      const list = kernel.getUiSlots(name);
      if (list.length > 0) {
        uiSlots[name] = list;
      }
    }

    return reply.code(200).send({
      slots,
      navItems,
      ...(Object.keys(uiSlots).length > 0 ? { uiSlots } : {}),
      ...(uiPages.length > 0 ? { uiPages } : {}),
    } satisfies SlotsApiResponse);
  });
}
