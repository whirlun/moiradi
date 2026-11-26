import type { ContentFormat } from '@moiradi/shared';
import { defaultNativeTheme } from '@moiradi/theme-default-native';
import type {
  ComposerPageProps,
  ForumPageProps,
  HomePageProps,
  NotFoundPageProps,
  ThemeBootstrapData,
  ThemeDefinition,
  ThemeForumNode,
  ThemeLayoutProps,
  ThemePostEntry,
  ThemeSlotName,
  ThemeThreadSummary,
  ThemeThreadTag,
  ThemeUploadedAttachment,
  ThreadPageProps,
} from '@moiradi/theme-sdk';
import {
  type ComponentType,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { MoiradiApiClient, type PaginatedResponse } from './api-client.js';
import { StoreProvider, useAppStore, useStoreSelector } from './store-context.js';
import { MoiradiAppStore } from './store.js';
import { SlotOutlet, ThemeErrorBoundary } from './theme-boundary.js';
import { isSafeModeRequested, loadActiveThemePack, resolveThemePack } from './theme-loader.js';

export interface AppProps {
  readonly bootstrap: ThemeBootstrapData;
  readonly apiClient?: MoiradiApiClient;
  readonly initialUrl?: string;
  readonly themeOverride?: ThemeDefinition;
}

interface ForumLookupResult {
  readonly forum: ThemeForumNode | null;
  readonly parentForum: ThemeForumNode | null;
}

function findForumById(
  nodes: readonly ThemeForumNode[],
  targetId: number,
  parent: ThemeForumNode | null = null,
): ForumLookupResult {
  for (const node of nodes) {
    if (node.id === targetId) {
      return { forum: node, parentForum: parent };
    }
    if (node.children.length > 0) {
      const found = findForumById(node.children, targetId, node);
      if (found.forum) {
        return found;
      }
    }
  }
  return { forum: null, parentForum: null };
}

function resolveComponent<TProps>(
  activeCandidate: unknown,
  fallbackCandidate: unknown,
): ComponentType<TProps> {
  if (typeof activeCandidate === 'function') {
    return activeCandidate as ComponentType<TProps>;
  }
  return fallbackCandidate as ComponentType<TProps>;
}

interface RouteQueryState<T> {
  readonly data: T | null;
  readonly loading: boolean;
  readonly error: string | null;
}

function AppShell({
  bootstrap,
  themeOverride,
}: {
  readonly bootstrap: ThemeBootstrapData;
  readonly themeOverride?: ThemeDefinition;
}) {
  const store = useAppStore();
  const siteName = useStoreSelector((s) => s.siteName);
  const route = useStoreSelector((s) => s.route);
  const auth = useStoreSelector((s) => s.auth);
  const authLoading = useStoreSelector((s) => s.authLoading);
  const forums = useStoreSelector((s) => s.forums);
  const forumsLoaded = useStoreSelector((s) => s.forumsLoaded);
  const unreadNotifications = useStoreSelector((s) => s.unreadNotifications);
  const unreadDms = useStoreSelector((s) => s.unreadDms);
  const colorScheme = useStoreSelector((s) => s.colorScheme);
  const toasts = useStoreSelector((s) => s.toasts);

  const [activeTheme, setActiveTheme] = useState<ThemeDefinition>(() =>
    themeOverride ? resolveThemePack(themeOverride, defaultNativeTheme) : defaultNativeTheme,
  );
  const [forumsLoading, setForumsLoading] = useState(!forumsLoaded);
  const [forumsError, setForumsError] = useState<string | null>(null);

  const [forumState, setForumState] = useState<
    RouteQueryState<PaginatedResponse<ThemeThreadSummary>>
  >({ data: null, loading: false, error: null });

  const [threadState, setThreadState] = useState<
    RouteQueryState<{
      readonly thread: ThemeThreadSummary;
      readonly tags: readonly ThemeThreadTag[];
      readonly posts: PaginatedResponse<ThemePostEntry>;
    }>
  >({ data: null, loading: false, error: null });

  const [bookmarkedThreads, setBookmarkedThreads] = useState<ReadonlySet<number>>(new Set());
  const [likedPosts, setLikedPosts] = useState<ReadonlySet<number>>(new Set());
  const [composerSubmitting, setComposerSubmitting] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [replySubmitting, setReplySubmitting] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);

  // Load active theme pack dynamically unless overridden or in safe mode
  useEffect(() => {
    if (themeOverride) {
      setActiveTheme(resolveThemePack(themeOverride, defaultNativeTheme));
      return;
    }
    const safeMode =
      typeof window !== 'undefined' ? isSafeModeRequested(window.location.search) : false;
    let cancelled = false;
    void loadActiveThemePack({ fallback: defaultNativeTheme, safeMode }).then((result) => {
      if (!cancelled) {
        setActiveTheme(result.theme);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [themeOverride]);

  const loadForums = useCallback(
    async (force = false) => {
      setForumsLoading(true);
      setForumsError(null);
      try {
        await store.loadForums(force);
      } catch (err) {
        setForumsError(err instanceof Error ? err.message : 'Failed to load boards.');
      } finally {
        setForumsLoading(false);
      }
    },
    [store],
  );

  // Hydrate session, forums, and browser popstate
  useEffect(() => {
    const onPopState = () => {
      store.syncRouteFromUrl(`${window.location.pathname}${window.location.search}`);
    };
    window.addEventListener('popstate', onPopState);
    void store.hydrateSession();
    void loadForums(false);
    return () => window.removeEventListener('popstate', onPopState);
  }, [store, loadForums]);

  // Fetch forum thread list on /f/:forumId
  const loadForumThreads = useCallback(
    async (forumId: number, page: number, force = false) => {
      const key = `forum:${forumId}:page:${page}`;
      const cached = !force
        ? store.queries.get<PaginatedResponse<ThemeThreadSummary>>(key)
        : undefined;
      if (cached) {
        setForumState({ data: cached.data, loading: false, error: null });
      } else {
        setForumState((prev) => ({ data: prev.data, loading: true, error: null }));
      }
      try {
        const data = await store.queries.fetch(
          key,
          () => store.api.listThreads(forumId, page, 20),
          { force },
        );
        setForumState({ data, loading: false, error: null });
      } catch (err) {
        setForumState((prev) => ({
          data: prev.data,
          loading: false,
          error: err instanceof Error ? err.message : 'Failed to load topics.',
        }));
      }
    },
    [store],
  );

  useEffect(() => {
    if (route.name === 'forum') {
      void loadForumThreads(route.forumId, route.page, false);
    }
  }, [route, loadForumThreads]);

  // Fetch thread detail + posts on /t/:threadId
  const loadThreadDetail = useCallback(
    async (threadId: number, page: number, force = false) => {
      const key = `thread:${threadId}:page:${page}`;
      const cached = !force
        ? store.queries.get<{
            readonly thread: ThemeThreadSummary;
            readonly tags: readonly ThemeThreadTag[];
            readonly posts: PaginatedResponse<ThemePostEntry>;
          }>(key)
        : undefined;
      if (cached) {
        setThreadState({ data: cached.data, loading: false, error: null });
      } else {
        setThreadState((prev) => ({ data: prev.data, loading: true, error: null }));
      }
      try {
        const data = await store.queries.fetch(key, () => store.api.getThread(threadId, page, 20), {
          force,
        });
        setThreadState({ data, loading: false, error: null });
      } catch (err) {
        setThreadState((prev) => ({
          data: prev.data,
          loading: false,
          error: err instanceof Error ? err.message : 'Failed to load topic.',
        }));
      }
    },
    [store],
  );

  useEffect(() => {
    if (route.name === 'thread') {
      void loadThreadDetail(route.threadId, route.page, false);
    }
  }, [route, loadThreadDetail]);

  const handleNavigate = useCallback(
    (path: string) => {
      store.navigate(path);
    },
    [store],
  );

  const handleToggleColorScheme = useCallback(() => {
    void store.setColorScheme(colorScheme === 'dark' ? 'light' : 'dark');
  }, [store, colorScheme]);

  const handleLogout = useCallback(() => {
    void store.logout();
  }, [store]);

  const handleDismissToast = useCallback(
    (id: number) => {
      store.dismissToast(id);
    },
    [store],
  );

  const slots = bootstrap.slots ?? [];
  const renderSlot = useCallback(
    (name: ThemeSlotName): ReactNode => <SlotOutlet name={name} slots={slots} />,
    [slots],
  );

  const handleToggleBookmark = useCallback(
    async (threadId: number) => {
      const wasBookmarked = bookmarkedThreads.has(threadId);
      setBookmarkedThreads((prev) => {
        const next = new Set(prev);
        if (wasBookmarked) next.delete(threadId);
        else next.add(threadId);
        return next;
      });
      try {
        const res = await store.api.toggleBookmark(threadId);
        setBookmarkedThreads((prev) => {
          const next = new Set(prev);
          if (res.bookmarked) next.add(threadId);
          else next.delete(threadId);
          return next;
        });
      } catch (err) {
        setBookmarkedThreads((prev) => {
          const next = new Set(prev);
          if (wasBookmarked) next.add(threadId);
          else next.delete(threadId);
          return next;
        });
        store.pushToast('error', err instanceof Error ? err.message : 'Unable to update bookmark.');
      }
    },
    [bookmarkedThreads, store],
  );

  const handleToggleReaction = useCallback(
    async (postId: number, reaction: string) => {
      const wasLiked = likedPosts.has(postId);
      setLikedPosts((prev) => {
        const next = new Set(prev);
        if (wasLiked) next.delete(postId);
        else next.add(postId);
        return next;
      });
      try {
        const res = await store.api.toggleReaction(postId, reaction);
        setLikedPosts((prev) => {
          const next = new Set(prev);
          if (res.active) next.add(postId);
          else next.delete(postId);
          return next;
        });
      } catch (err) {
        setLikedPosts((prev) => {
          const next = new Set(prev);
          if (wasLiked) next.add(postId);
          else next.delete(postId);
          return next;
        });
        store.pushToast('error', err instanceof Error ? err.message : 'Unable to update reaction.');
      }
    },
    [likedPosts, store],
  );

  const handlePreviewContent = useCallback(
    async (contentRaw: string, contentFormat: ContentFormat): Promise<string> => {
      const res = await store.api.previewContent({ contentRaw, contentFormat });
      return res.html;
    },
    [store],
  );

  const handleConvertBbcode = useCallback(
    async (contentRaw: string): Promise<string> => {
      const res = await store.api.convertBbcodeToMarkdown(contentRaw);
      return res.markdown;
    },
    [store],
  );

  const handleUploadAttachment = useCallback(
    async (file: {
      readonly filename: string;
      readonly contentBase64: string;
    }): Promise<ThemeUploadedAttachment> => {
      const res = await store.api.uploadAttachment(file);
      return {
        id: res.attachment.id,
        filename: file.filename,
        downloadUrl: res.downloadUrl,
      };
    },
    [store],
  );

  const handleDeleteAttachment = useCallback(
    async (attachmentId: number): Promise<void> => {
      await store.api.deleteAttachment(attachmentId);
    },
    [store],
  );

  const handleCreateThread = useCallback(
    async (
      forumId: number,
      input: {
        readonly subject: string;
        readonly contentRaw: string;
        readonly contentFormat: ContentFormat;
      },
    ) => {
      setComposerSubmitting(true);
      setComposerError(null);
      try {
        const res = await store.api.createThread(forumId, input);
        store.queries.invalidatePrefix(`forum:${forumId}:`);
        store.pushToast('success', 'Topic published.');
        store.navigate(`/t/${res.thread.id}`);
      } catch (err) {
        setComposerError(err instanceof Error ? err.message : 'Unable to publish topic.');
      } finally {
        setComposerSubmitting(false);
      }
    },
    [store],
  );

  const handleSubmitReply = useCallback(
    async (
      threadId: number,
      page: number,
      input: { readonly contentRaw: string; readonly contentFormat: ContentFormat },
    ) => {
      setReplySubmitting(true);
      setReplyError(null);
      try {
        await store.api.createReply(threadId, input);
        store.queries.invalidatePrefix(`thread:${threadId}:`);
        await loadThreadDetail(threadId, page, true);
        store.pushToast('success', 'Reply posted.');
      } catch (err) {
        setReplyError(err instanceof Error ? err.message : 'Unable to post reply.');
      } finally {
        setReplySubmitting(false);
      }
    },
    [store, loadThreadDetail],
  );

  const LayoutComponent = resolveComponent<ThemeLayoutProps<ReactNode>>(
    activeTheme.Layout,
    defaultNativeTheme.Layout,
  );
  const HomeComponent = resolveComponent<HomePageProps<ReactNode>>(
    activeTheme.pages?.home,
    defaultNativeTheme.pages?.home,
  );
  const ForumComponent = resolveComponent<ForumPageProps<ReactNode>>(
    activeTheme.pages?.forum,
    defaultNativeTheme.pages?.forum,
  );
  const ThreadComponent = resolveComponent<ThreadPageProps<ReactNode>>(
    activeTheme.pages?.thread,
    defaultNativeTheme.pages?.thread,
  );
  const ComposerComponent = resolveComponent<ComposerPageProps<ReactNode>>(
    activeTheme.pages?.composer,
    defaultNativeTheme.pages?.composer,
  );
  const NotFoundComponent = resolveComponent<NotFoundPageProps>(
    activeTheme.pages?.notFound,
    defaultNativeTheme.pages?.notFound,
  );

  let pageNode: ReactNode;
  if (route.name === 'home') {
    pageNode = (
      <HomeComponent
        forums={forums}
        loading={forumsLoading}
        error={forumsError}
        onNavigate={handleNavigate}
        onRetry={() => void loadForums(true)}
        renderSlot={renderSlot}
      />
    );
  } else if (route.name === 'forum') {
    const { forum, parentForum } = findForumById(forums, route.forumId);
    const data = forumState.data;
    pageNode = (
      <ForumComponent
        forumId={route.forumId}
        forum={forum}
        parentForum={parentForum}
        threads={data?.items ?? []}
        pagination={{
          page: data?.page ?? route.page,
          pageSize: data?.pageSize ?? 20,
          total: data?.total ?? 0,
        }}
        loading={forumState.loading}
        error={forumState.error}
        canCreateThread={Boolean(auth?.authenticated)}
        onNavigate={handleNavigate}
        onPageChange={(nextPage) => handleNavigate(`/f/${route.forumId}?page=${nextPage}`)}
        onRetry={() => void loadForumThreads(route.forumId, route.page, true)}
        renderSlot={renderSlot}
      />
    );
  } else if (route.name === 'thread') {
    const data = threadState.data;
    const { forum } = data ? findForumById(forums, data.thread.forumId) : { forum: null };
    pageNode = (
      <ThreadComponent
        threadId={route.threadId}
        thread={data?.thread ?? null}
        forum={forum}
        tags={data?.tags ?? []}
        posts={data?.posts.items ?? []}
        pagination={{
          page: data?.posts.page ?? route.page,
          pageSize: data?.posts.pageSize ?? 20,
          total: data?.posts.total ?? 0,
        }}
        loading={threadState.loading}
        error={threadState.error}
        bookmarked={bookmarkedThreads.has(route.threadId)}
        likedPostIds={likedPosts}
        canInteract={Boolean(auth?.authenticated)}
        replySubmitting={replySubmitting}
        replyError={replyError}
        onNavigate={handleNavigate}
        onPageChange={(nextPage) => handleNavigate(`/t/${route.threadId}?page=${nextPage}`)}
        onToggleBookmark={() => void handleToggleBookmark(route.threadId)}
        onToggleReaction={(postId, reaction) => void handleToggleReaction(postId, reaction)}
        onSubmitReply={(input) => void handleSubmitReply(route.threadId, route.page, input)}
        onPreviewContent={handlePreviewContent}
        onConvertBbcode={handleConvertBbcode}
        onUploadAttachment={handleUploadAttachment}
        onDeleteAttachment={handleDeleteAttachment}
        onRetry={() => void loadThreadDetail(route.threadId, route.page, true)}
        renderSlot={renderSlot}
      />
    );
  } else if (route.name === 'composer') {
    const { forum, parentForum } = findForumById(forums, route.forumId);
    pageNode = (
      <ComposerComponent
        forumId={route.forumId}
        forum={forum}
        parentForum={parentForum}
        canCreateThread={Boolean(auth?.authenticated)}
        submitting={composerSubmitting}
        error={composerError}
        onNavigate={handleNavigate}
        onSubmit={(input) => void handleCreateThread(route.forumId, input)}
        onPreview={handlePreviewContent}
        onConvertBbcode={handleConvertBbcode}
        onUploadAttachment={handleUploadAttachment}
        onDeleteAttachment={handleDeleteAttachment}
        renderSlot={renderSlot}
      />
    );
  } else if (route.name === 'not_found') {
    pageNode = <NotFoundComponent path={route.path} onNavigate={handleNavigate} />;
  } else {
    pageNode = (
      <div className="card bg-base-100 border border-base-300 p-8 text-center space-y-3">
        <h1 className="text-lg font-semibold capitalize">{route.name}</h1>
        <p className="text-sm text-base-content/65">This view is coming in the next update.</p>
        <div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => handleNavigate('/')}
          >
            Back to Boards
          </button>
        </div>
      </div>
    );
  }

  return (
    <LayoutComponent
      siteName={siteName}
      activeRoute={route.name}
      auth={auth}
      authLoading={authLoading}
      colorScheme={colorScheme}
      unreadNotifications={unreadNotifications}
      unreadDms={unreadDms}
      toasts={toasts}
      onNavigate={handleNavigate}
      onToggleColorScheme={handleToggleColorScheme}
      onLogout={handleLogout}
      onDismissToast={handleDismissToast}
      renderSlot={renderSlot}
    >
      {pageNode}
    </LayoutComponent>
  );
}

export function App({ bootstrap, apiClient, initialUrl, themeOverride }: AppProps) {
  const store = useMemo(() => {
    const api = apiClient ?? new MoiradiApiClient({ baseUrl: bootstrap.apiBaseUrl });
    return new MoiradiAppStore({
      api,
      bootstrap,
      ...(initialUrl !== undefined ? { initialUrl } : {}),
    });
  }, [bootstrap, apiClient, initialUrl]);

  return (
    <StoreProvider store={store}>
      <ThemeErrorBoundary
        fallback={
          <div className="mr-safe-fallback" role="alert">
            <h1>{bootstrap.siteName}</h1>
            <p>Theme failed to render. Reload with ?theme=safe to use the default theme.</p>
          </div>
        }
      >
        <AppShell
          bootstrap={bootstrap}
          {...(themeOverride !== undefined ? { themeOverride } : {})}
        />
      </ThemeErrorBoundary>
    </StoreProvider>
  );
}
