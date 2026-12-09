import type {
  PluginPageApiResponse,
  PluginUiPageDescriptor,
  PluginUiSlotDescriptor,
  ResolvedNavItem,
  ResolvedSlotItem,
  SlotActionNode,
} from '@moiradi/shared';
import { useCallback, useEffect, useState } from 'react';
import type { AppRoute } from './router.js';
import type { MoiradiAppStore } from './store.js';

export interface DynamicSlotsState {
  readonly dynamicSlots: Readonly<Record<string, readonly ResolvedSlotItem[]>>;
  readonly dynamicUiSlots: Readonly<Record<string, readonly PluginUiSlotDescriptor[]>>;
  readonly dynamicUiPages: readonly PluginUiPageDescriptor[];
  readonly pluginNavItems: readonly ResolvedNavItem[];
  readonly slotsError: string | null;
  readonly pluginPageData: PluginPageApiResponse | null;
  readonly pluginPageLoading: boolean;
  readonly pluginPageError: string | null;
  readonly refreshDynamicSlots: () => Promise<void>;
  readonly refreshPluginPage: () => Promise<void>;
  readonly handleSlotAction: (item: SlotActionNode) => Promise<void>;
}

/**
 * Coordinates server-resolved plugin slots (`SlotNode`s), dynamic ESM `uiSlots` / `uiPages`,
 * `ctx.nav` navigation items, and standalone `/p/:slug` plugin pages across route/auth/locale changes.
 */
export function useDynamicSlots(
  store: MoiradiAppStore,
  route: AppRoute,
  viewerUserId: number | null,
  locale: string,
  onSlotsError?: (message: string) => void,
): DynamicSlotsState {
  const [dynamicSlots, setDynamicSlots] = useState<
    Readonly<Record<string, readonly ResolvedSlotItem[]>>
  >({});
  const [dynamicUiSlots, setDynamicUiSlots] = useState<
    Readonly<Record<string, readonly PluginUiSlotDescriptor[]>>
  >({});
  const [dynamicUiPages, setDynamicUiPages] = useState<readonly PluginUiPageDescriptor[]>([]);
  const [pluginNavItems, setPluginNavItems] = useState<readonly ResolvedNavItem[]>([]);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [pluginPageData, setPluginPageData] = useState<PluginPageApiResponse | null>(null);
  const [pluginPageLoading, setPluginPageLoading] = useState(false);
  const [pluginPageError, setPluginPageError] = useState<string | null>(null);

  const pluginPageSlug = route.name === 'plugin_page' ? route.slug : null;
  const refreshPluginPage = useCallback(async () => {
    if (!pluginPageSlug) {
      setPluginPageData(null);
      setPluginPageError(null);
      return;
    }
    setPluginPageLoading(true);
    setPluginPageError(null);
    try {
      const page = await store.api.getPluginPage(pluginPageSlug);
      setPluginPageData(page);
    } catch (err) {
      setPluginPageData(null);
      setPluginPageError(err instanceof Error ? err.message : 'Plugin page not found.');
    } finally {
      setPluginPageLoading(false);
    }
  }, [store, pluginPageSlug]);

  useEffect(() => {
    void viewerUserId;
    void locale;
    void refreshPluginPage();
  }, [refreshPluginPage, viewerUserId, locale]);

  const refreshDynamicSlots = useCallback(async () => {
    const names: string[] = ['header.actions', 'footer'];
    let forumId: number | undefined;
    let threadId: number | undefined;
    if (route.name === 'home') {
      names.push('forum.top');
    } else if (route.name === 'forum') {
      names.push('forum.top');
      forumId = route.forumId;
    } else if (route.name === 'thread') {
      names.push('thread.above_posts', 'thread.below_post', 'composer.toolbar');
      threadId = route.threadId;
    } else if (route.name === 'composer') {
      names.push('composer.toolbar');
      forumId = route.forumId;
    } else if (route.name === 'login') {
      names.push('login.providers');
    }
    try {
      const currentPath = typeof window !== 'undefined' ? window.location.pathname : '/';
      const res = await store.api.getSlots(names, {
        path: currentPath,
        ...(forumId !== undefined ? { forumId } : {}),
        ...(threadId !== undefined ? { threadId } : {}),
      });
      setDynamicSlots(res.slots);
      setDynamicUiSlots(res.uiSlots ?? {});
      setDynamicUiPages(res.uiPages ?? []);
      setPluginNavItems(res.navItems ?? []);
      setSlotsError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load plugin slots.';
      setSlotsError(msg);
      console.warn('[moiradi:slots] Failed to load plugin slots:', msg);
      onSlotsError?.(msg);
    }
  }, [store, route, onSlotsError]);

  useEffect(() => {
    void viewerUserId;
    void locale;
    void refreshDynamicSlots();
  }, [refreshDynamicSlots, viewerUserId, locale]);

  const handleSlotAction = useCallback(
    async (item: SlotActionNode) => {
      try {
        const res = await store.api.invokeSlotAction(item.actionEndpoint, item.payload);
        if (typeof res.message === 'string' && res.message.trim()) {
          store.pushToast('success', res.message);
        }
        await Promise.all([refreshDynamicSlots(), refreshPluginPage()]);
      } catch (err) {
        store.pushToast(
          'error',
          err instanceof Error ? err.message : store.t('toast.actionFailed'),
        );
      }
    },
    [store, refreshDynamicSlots, refreshPluginPage],
  );

  return {
    dynamicSlots,
    dynamicUiSlots,
    dynamicUiPages,
    pluginNavItems,
    slotsError,
    pluginPageData,
    pluginPageLoading,
    pluginPageError,
    refreshDynamicSlots,
    refreshPluginPage,
    handleSlotAction,
  };
}
