import type {
  ContentFormat,
  PluginPageApiResponse,
  ResolvedNavItem,
  ResolvedSlotItem,
  SlotActionNode,
} from '@moiradi/shared';
import { defaultNativeTheme } from '@moiradi/theme-default-native';
import type {
  AdminPageProps,
  BookmarksPageProps,
  ComposerPageProps,
  ForumPageProps,
  GuidePageProps,
  HomePageProps,
  LoginPageProps,
  MessagesPageProps,
  ModQueuePageProps,
  NotFoundPageProps,
  NotificationsPageProps,
  PasswordResetPageProps,
  ProfilePageProps,
  RegisterPageProps,
  SearchPageProps,
  SettingsPageProps,
  TagPageProps,
  ThemeAdminAuditItem,
  ThemeAdminCheckpoint,
  ThemeAdminDashboardStats,
  ThemeAdminDiagnostics,
  ThemeAdminPluginItem,
  ThemeAdminSettingItem,
  ThemeAdminThemeItem,
  ThemeAdminUserItem,
  ThemeAnnouncementItem,
  ThemeAppearancePreferences,
  ThemeBootstrapData,
  ThemeCatalogEntry,
  ThemeContentFilterItem,
  ThemeCreditBalance,
  ThemeCreditLedgerEntry,
  ThemeDefinition,
  ThemeDmConversation,
  ThemeDmMessage,
  ThemeForumNode,
  ThemeLayoutProps,
  ThemeNotificationItem,
  ThemeNotificationPrefs,
  ThemePostEntry,
  ThemePublicProfile,
  ThemeReportItem,
  ThemeSearchHit,
  ThemeSlotName,
  ThemeThreadSummary,
  ThemeThreadTag,
  ThemeUploadedAttachment,
  ThemeUserSession,
  ThreadPageProps,
  VerifyEmailPageProps,
} from '@moiradi/theme-sdk';
import {
  type ComponentType,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { ApiClientError, MoiradiApiClient, type PaginatedResponse } from './api-client.js';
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
  const locale = useStoreSelector((s) => s.locale);
  const activeThemeId = useStoreSelector((s) => s.activeThemeId);
  const appearance = useStoreSelector((s) => s.appearance);
  const toasts = useStoreSelector((s) => s.toasts);

  const [loadedTheme, setLoadedTheme] = useState<ThemeDefinition>(defaultNativeTheme);
  const activeTheme = useMemo(
    () => (themeOverride ? resolveThemePack(themeOverride, defaultNativeTheme) : loadedTheme),
    [themeOverride, loadedTheme],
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

  // Login, Registration & Password Reset state
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [requiresSecques, setRequiresSecques] = useState(false);
  const [registerSubmitting, setRegisterSubmitting] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [registerNotice, setRegisterNotice] = useState<string | null>(null);
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetRequestSent, setResetRequestSent] = useState(false);
  const [devResetToken, setDevResetToken] = useState<string | null>(null);
  const [resetCompleted, setResetCompleted] = useState(false);
  const [verifySubmitting, setVerifySubmitting] = useState(false);
  const [verifyCompleted, setVerifyCompleted] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  // Notifications state
  const [notifUnreadOnly, setNotifUnreadOnly] = useState(false);
  const [notifPage, setNotifPage] = useState(1);
  const [notifState, setNotifState] = useState<
    RouteQueryState<PaginatedResponse<ThemeNotificationItem> & { readonly unreadCount: number }>
  >({ data: null, loading: false, error: null });

  // Direct messages state
  const [dmConversations, setDmConversations] = useState<readonly ThemeDmConversation[]>([]);
  const [dmConvLoading, setDmConvLoading] = useState(false);
  const [dmMessages, setDmMessages] = useState<readonly ThemeDmMessage[]>([]);
  const [dmMsgLoading, setDmMsgLoading] = useState(false);
  const [dmSending, setDmSending] = useState(false);
  const [dmError, setDmError] = useState<string | null>(null);

  // User settings state (profile, appearance, security, credits, notifications)
  const [availableThemes, setAvailableThemes] = useState<readonly ThemeCatalogEntry[]>([]);
  const [settingsProfile, setSettingsProfile] = useState<ThemePublicProfile | null>(null);
  const [settingsNotifPrefs, setSettingsNotifPrefs] = useState<ThemeNotificationPrefs | null>(null);
  const [settingsSessions, setSettingsSessions] = useState<readonly ThemeUserSession[]>([]);
  const [settingsCreditsEnabled, setSettingsCreditsEnabled] = useState(true);
  const [settingsCreditBalances, setSettingsCreditBalances] = useState<
    readonly ThemeCreditBalance[]
  >([]);
  const [settingsCreditLedger, setSettingsCreditLedger] = useState<
    readonly ThemeCreditLedgerEntry[]
  >([]);
  const [settingsSectionLoading, setSettingsSectionLoading] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  // Search state
  const [searchState, setSearchState] = useState<
    RouteQueryState<PaginatedResponse<ThemeSearchHit> & { readonly query: string }>
  >({ data: null, loading: false, error: null });

  // Admin state
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [adminThemes, setAdminThemes] = useState<readonly ThemeAdminThemeItem[]>([]);
  const [adminCheckpoints, setAdminCheckpoints] = useState<readonly ThemeAdminCheckpoint[]>([]);
  const [adminPlugins, setAdminPlugins] = useState<readonly ThemeAdminPluginItem[]>([]);
  const [adminSettings, setAdminSettings] = useState<readonly ThemeAdminSettingItem[]>([]);
  const [adminAuditLogs, setAdminAuditLogs] = useState<readonly ThemeAdminAuditItem[]>([]);
  const [adminUsers, setAdminUsers] = useState<readonly ThemeAdminUserItem[]>([]);
  const [adminStats, setAdminStats] = useState<ThemeAdminDashboardStats | null>(null);
  const [adminDiagnostics, setAdminDiagnostics] = useState<ThemeAdminDiagnostics | null>(null);

  // Guide, Bookmarks & Profile state
  const [guideState, setGuideState] = useState<
    RouteQueryState<PaginatedResponse<ThemeThreadSummary>>
  >({ data: null, loading: false, error: null });
  const [bookmarksState, setBookmarksState] = useState<
    RouteQueryState<PaginatedResponse<ThemeThreadSummary>>
  >({ data: null, loading: false, error: null });
  const [profileState, setProfileState] = useState<
    RouteQueryState<{
      readonly profile: ThemePublicProfile;
      readonly threads: PaginatedResponse<ThemeThreadSummary>;
      readonly isFollowing: boolean;
      readonly isBlocked: boolean;
    }>
  >({ data: null, loading: false, error: null });

  // Unit 4.4 state: announcements, tags, tag archive, mod queue
  const [announcements, setAnnouncements] = useState<readonly ThemeAnnouncementItem[]>([]);
  const [composerTags, setComposerTags] = useState<readonly ThemeThreadTag[]>([]);
  const [tagState, setTagState] = useState<
    RouteQueryState<{
      readonly tag: ThemeThreadTag;
      readonly threads: PaginatedResponse<ThemeThreadSummary>;
    }>
  >({ data: null, loading: false, error: null });
  const [modLoading, setModLoading] = useState(false);
  const [modError, setModError] = useState<string | null>(null);
  const [modReportFilter, setModReportFilter] = useState<'open' | 'resolved' | 'dismissed'>('open');
  const [modReports, setModReports] = useState<readonly ThemeReportItem[]>([]);
  const [modPendingThreads, setModPendingThreads] = useState<readonly ThemeThreadSummary[]>([]);
  const [modDeletedThreads, setModDeletedThreads] = useState<readonly ThemeThreadSummary[]>([]);
  const [modAnnouncements, setModAnnouncements] = useState<readonly ThemeAnnouncementItem[]>([]);
  const [modFilters, setModFilters] = useState<readonly ThemeContentFilterItem[]>([]);

  // Load active theme pack dynamically unless overridden or in safe mode
  useEffect(() => {
    if (themeOverride) {
      return;
    }
    const safeMode =
      typeof window !== 'undefined' ? isSafeModeRequested(window.location.search) : false;
    let cancelled = false;
    void loadActiveThemePack({ fallback: defaultNativeTheme, safeMode }).then((result) => {
      if (!cancelled) {
        setLoadedTheme(result.theme);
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
    async (forumId: number, page: number, force = false, isCancelled?: () => boolean) => {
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
        if (!isCancelled?.()) {
          setForumState({ data, loading: false, error: null });
        }
      } catch (err) {
        if (!isCancelled?.()) {
          setForumState((prev) => ({
            data: prev.data,
            loading: false,
            error: err instanceof Error ? err.message : 'Failed to load topics.',
          }));
        }
      }
    },
    [store],
  );

  useEffect(() => {
    if (route.name !== 'forum') return;
    let cancelled = false;
    void loadForumThreads(route.forumId, route.page, false, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [route, loadForumThreads]);

  // Fetch thread detail + posts on /t/:threadId
  const loadThreadDetail = useCallback(
    async (
      threadId: number,
      page: number,
      force = false,
      isCancelled?: () => boolean,
      countView = true,
    ) => {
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
        const data = await store.queries.fetch(
          key,
          () => store.api.getThread(threadId, page, 20, { countView }),
          {
            force,
          },
        );
        if (!isCancelled?.()) {
          setThreadState({ data, loading: false, error: null });
        }
      } catch (err) {
        if (!isCancelled?.()) {
          setThreadState((prev) => ({
            data: prev.data,
            loading: false,
            error: err instanceof Error ? err.message : 'Failed to load topic.',
          }));
        }
      }
    },
    [store],
  );

  useEffect(() => {
    if (route.name !== 'thread') return;
    let cancelled = false;
    void loadThreadDetail(route.threadId, route.page, false, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [route, loadThreadDetail]);

  // Fetch notifications on /notifications
  const loadNotifications = useCallback(
    async (unreadOnly: boolean, page: number, isCancelled?: () => boolean) => {
      if (!auth?.authenticated) return;
      setNotifState((prev) => ({ data: prev.data, loading: true, error: null }));
      try {
        const data = await store.api.listNotifications(unreadOnly, page);
        if (!isCancelled?.()) {
          setNotifState({ data, loading: false, error: null });
        }
      } catch (err) {
        if (!isCancelled?.()) {
          setNotifState((prev) => ({
            data: prev.data,
            loading: false,
            error: err instanceof Error ? err.message : 'Failed to load notifications.',
          }));
        }
      }
    },
    [auth?.authenticated, store],
  );

  useEffect(() => {
    if (route.name !== 'notifications' || !auth?.authenticated) return;
    let cancelled = false;
    void loadNotifications(notifUnreadOnly, notifPage, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [route.name, auth?.authenticated, notifUnreadOnly, notifPage, loadNotifications]);

  // Fetch DM conversations & messages on /messages
  const loadDmConversations = useCallback(
    async (isCancelled?: () => boolean) => {
      if (!auth?.authenticated) return;
      setDmConvLoading(true);
      setDmError(null);
      try {
        const res = await store.api.listDmConversations(1);
        if (!isCancelled?.()) {
          setDmConversations(res.items);
        }
      } catch (err) {
        if (!isCancelled?.()) {
          setDmError(err instanceof Error ? err.message : 'Failed to load conversations.');
        }
      } finally {
        if (!isCancelled?.()) {
          setDmConvLoading(false);
        }
      }
    },
    [auth?.authenticated, store],
  );

  const loadDmMessages = useCallback(
    async (conversationId: number, isCancelled?: () => boolean) => {
      if (!auth?.authenticated) return;
      setDmMsgLoading(true);
      setDmError(null);
      try {
        const res = await store.api.listDmMessages(conversationId, 1);
        if (isCancelled?.()) return;
        setDmMessages(res.items);
        const latest = res.items[res.items.length - 1];
        if (latest) {
          await store.api.markDmRead(conversationId, latest.id).catch(() => {});
          void store.refreshUnreadCounts();
        }
      } catch (err) {
        if (!isCancelled?.()) {
          setDmError(err instanceof Error ? err.message : 'Failed to load messages.');
        }
      } finally {
        if (!isCancelled?.()) {
          setDmMsgLoading(false);
        }
      }
    },
    [auth?.authenticated, store],
  );

  useEffect(() => {
    if (route.name !== 'messages' || !auth?.authenticated) return;
    let cancelled = false;
    void loadDmConversations(() => cancelled);
    if (route.conversationId !== null) {
      void loadDmMessages(route.conversationId, () => cancelled);
    } else {
      setDmMessages([]);
    }
    return () => {
      cancelled = true;
    };
  }, [route, auth?.authenticated, loadDmConversations, loadDmMessages]);

  // Fetch theme catalog on /settings/appearance
  useEffect(() => {
    if (route.name !== 'settings') return;
    let cancelled = false;
    setSettingsError(null);

    if (route.section === 'appearance') {
      void store.api
        .listThemes()
        .then((themes) => {
          if (!cancelled) setAvailableThemes(themes);
        })
        .catch(() => {
          if (!cancelled) setAvailableThemes([]);
        });
      return () => {
        cancelled = true;
      };
    }

    if (!auth?.authenticated) return;
    setSettingsSectionLoading(true);
    const loadSection = async () => {
      try {
        if (route.section === 'profile') {
          const res = await store.api.getMyProfileSettings();
          if (!cancelled) setSettingsProfile(res.profile);
        } else if (route.section === 'notifications') {
          const res = await store.api.getNotificationPrefs();
          if (!cancelled) setSettingsNotifPrefs(res.prefs);
        } else if (route.section === 'security') {
          const res = await store.api.listActiveSessions();
          if (!cancelled) setSettingsSessions(res.sessions);
        } else if (route.section === 'credits') {
          const [balRes, ledgerRes] = await Promise.all([
            store.api.getCreditBalances(),
            store.api.listCreditLedger(1, 20),
          ]);
          if (!cancelled) {
            setSettingsCreditsEnabled(balRes.enabled);
            setSettingsCreditBalances(balRes.balances);
            setSettingsCreditLedger(ledgerRes.items);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setSettingsError(err instanceof Error ? err.message : 'Failed to load settings.');
        }
      } finally {
        if (!cancelled) setSettingsSectionLoading(false);
      }
    };
    void loadSection();
    return () => {
      cancelled = true;
    };
  }, [route, auth?.authenticated, store]);

  // Fetch search hits on /search?q=...
  useEffect(() => {
    if (route.name !== 'search') return;
    if (!route.query.trim()) {
      setSearchState({ data: null, loading: false, error: null });
      return;
    }
    let cancelled = false;
    setSearchState((prev) => ({ data: prev.data, loading: true, error: null }));
    void store.api
      .searchThreads(route.query.trim(), route.page, 20)
      .then((data) => {
        if (!cancelled) setSearchState({ data, loading: false, error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setSearchState((prev) => ({
            data: prev.data,
            loading: false,
            error: err instanceof Error ? err.message : 'Search failed.',
          }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [route, store]);

  // Fetch admin data on /admin
  const isAdminUser = Boolean(auth?.authenticated && auth.roleSlugs.includes('admin'));
  const loadAdminData = useCallback(
    async (isCancelled?: () => boolean) => {
      if (!isAdminUser) return;
      setAdminLoading(true);
      setAdminError(null);
      try {
        const [
          themesRes,
          pluginsRes,
          settingsRes,
          auditRes,
          usersRes,
          tagsRes,
          annRes,
          reportsRes,
          pendingRes,
          deletedRes,
          filtersRes,
          statsRes,
          diagRes,
        ] = await Promise.all([
          store.api.adminListThemes(),
          store.api.adminListPlugins(),
          store.api.adminListSettings(),
          store.api.adminListAuditLogs(1),
          store.api.adminListUsers({ page: 1 }),
          store.api.listTags().catch(() => ({ items: [] })),
          store.api.modListAnnouncements().catch(() => ({ items: [] })),
          store.api
            .modListReports('open', 1)
            .catch(() => ({ items: [], total: 0, page: 1, pageSize: 20 })),
          store.api
            .modListQueue('pending', 1)
            .catch(() => ({ items: [], total: 0, page: 1, pageSize: 20 })),
          store.api
            .modListQueue('recycle', 1)
            .catch(() => ({ items: [], total: 0, page: 1, pageSize: 20 })),
          store.api.modListFilters().catch(() => ({ items: [] })),
          store.api.adminGetStats(30).catch(() => null),
          store.api.adminGetDiagnostics().catch(() => null),
        ]);
        if (isCancelled?.()) return;
        setAdminThemes(themesRes.themes);
        setAdminCheckpoints(themesRes.checkpoints);
        setAdminPlugins(pluginsRes.kernel.plugins);
        setAdminSettings(settingsRes.settings);
        setAdminAuditLogs(auditRes.items);
        setAdminUsers(usersRes.items);
        setComposerTags(tagsRes.items);
        setModAnnouncements(annRes.items);
        setModReports(reportsRes.items);
        setModPendingThreads(pendingRes.items);
        setModDeletedThreads(deletedRes.items);
        setModFilters(filtersRes.items);
        if (statsRes) setAdminStats(statsRes);
        if (diagRes) setAdminDiagnostics(diagRes);
      } catch (err) {
        if (!isCancelled?.()) {
          setAdminError(err instanceof Error ? err.message : 'Failed to load admin data.');
        }
      } finally {
        if (!isCancelled?.()) setAdminLoading(false);
      }
    },
    [isAdminUser, store],
  );

  useEffect(() => {
    if (route.name !== 'admin' || !isAdminUser) return;
    let cancelled = false;
    void loadAdminData(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [route.name, isAdminUser, loadAdminData]);

  // Fetch /guide feed
  useEffect(() => {
    if (route.name !== 'guide') return;
    let cancelled = false;
    setGuideState((prev) => ({ data: prev.data, loading: true, error: null }));
    void store.api
      .listGuideThreads(route.tab, route.page, 20)
      .then((data) => {
        if (!cancelled) setGuideState({ data, loading: false, error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setGuideState((prev) => ({
            data: prev.data,
            loading: false,
            error: err instanceof Error ? err.message : 'Failed to load feed.',
          }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [route, store]);

  // Fetch /bookmarks
  const loadBookmarks = useCallback(
    async (page: number, isCancelled?: () => boolean) => {
      if (!auth?.authenticated) return;
      setBookmarksState((prev) => ({ data: prev.data, loading: true, error: null }));
      try {
        const data = await store.api.listBookmarkedThreads(page, 20);
        if (!isCancelled?.()) setBookmarksState({ data, loading: false, error: null });
      } catch (err) {
        if (!isCancelled?.()) {
          setBookmarksState((prev) => ({
            data: prev.data,
            loading: false,
            error: err instanceof Error ? err.message : 'Failed to load bookmarks.',
          }));
        }
      }
    },
    [auth?.authenticated, store],
  );

  useEffect(() => {
    if (route.name !== 'bookmarks' || !auth?.authenticated) return;
    let cancelled = false;
    void loadBookmarks(route.page, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [route, auth?.authenticated, loadBookmarks]);

  // Fetch active announcements on / (home)
  useEffect(() => {
    if (route.name !== 'home') return;
    let cancelled = false;
    void store.api
      .listActiveAnnouncements()
      .then((res) => {
        if (!cancelled) setAnnouncements(res.items);
      })
      .catch(() => {
        if (!cancelled) setAnnouncements([]);
      });
    return () => {
      cancelled = true;
    };
  }, [route.name, store]);

  // Fetch available tags on /f/:forumId/new
  useEffect(() => {
    if (route.name !== 'composer') return;
    let cancelled = false;
    void store.api
      .listTags(route.forumId)
      .then((res) => {
        if (!cancelled) setComposerTags(res.items);
      })
      .catch(() => {
        if (!cancelled) setComposerTags([]);
      });
    return () => {
      cancelled = true;
    };
  }, [route, store]);

  // Fetch /tags or /tags/:slug
  useEffect(() => {
    if (route.name !== 'tag') return;
    let cancelled = false;
    if (!route.slug) {
      setTagState({ data: null, loading: true, error: null });
      void store.api
        .listTags()
        .then((res) => {
          if (!cancelled) {
            setComposerTags(res.items);
            setTagState({ data: null, loading: false, error: null });
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setTagState({
              data: null,
              loading: false,
              error: err instanceof Error ? err.message : 'Failed to load tags.',
            });
          }
        });
      return () => {
        cancelled = true;
      };
    }

    setTagState((prev) => ({ data: prev.data, loading: true, error: null }));
    void store.api
      .listThreadsByTagSlug(route.slug, route.page, 20)
      .then((data) => {
        if (!cancelled) setTagState({ data, loading: false, error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setTagState({
            data: null,
            loading: false,
            error: err instanceof Error ? err.message : 'Tag not found.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [route, store]);

  // Fetch /mod queue data
  const isModRouteAllowed = Boolean(
    auth?.authenticated &&
      (auth.roleSlugs.includes('admin') ||
        auth.roleSlugs.includes('super_moderator') ||
        auth.roleSlugs.includes('moderator')),
  );
  useEffect(() => {
    if (route.name !== 'mod' || !isModRouteAllowed) return;
    let cancelled = false;
    setModLoading(true);
    setModError(null);
    const load = async () => {
      try {
        if (route.tab === 'reports') {
          const res = await store.api.modListReports(modReportFilter, 1);
          if (!cancelled) setModReports(res.items);
        } else if (route.tab === 'pending') {
          const res = await store.api.modListQueue('pending', 1);
          if (!cancelled) setModPendingThreads(res.items);
        } else if (route.tab === 'recycle') {
          const res = await store.api.modListQueue('recycle', 1);
          if (!cancelled) setModDeletedThreads(res.items);
        } else if (route.tab === 'manage') {
          const [annRes, filRes] = await Promise.all([
            store.api.modListAnnouncements(),
            store.api.modListFilters(),
          ]);
          if (!cancelled) {
            setModAnnouncements(annRes.items);
            setModFilters(filRes.items);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setModError(err instanceof Error ? err.message : 'Failed to load moderation data.');
        }
      } finally {
        if (!cancelled) setModLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [route, isModRouteAllowed, modReportFilter, store]);

  // Fetch /u/:username
  const loadProfile = useCallback(
    async (username: string, page: number, isCancelled?: () => boolean) => {
      setProfileState((prev) => ({ data: prev.data, loading: true, error: null }));
      try {
        const data = await store.api.getUserProfile(username, page);
        if (!isCancelled?.()) setProfileState({ data, loading: false, error: null });
      } catch (err) {
        if (!isCancelled?.()) {
          setProfileState({
            data: null,
            loading: false,
            error: err instanceof Error ? err.message : 'Member not found.',
          });
        }
      }
    },
    [store],
  );

  useEffect(() => {
    if (route.name !== 'profile') return;
    let cancelled = false;
    void loadProfile(route.username, route.page, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [route, loadProfile]);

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

  const [dynamicSlots, setDynamicSlots] = useState<
    Readonly<Record<string, readonly ResolvedSlotItem[]>>
  >({});
  const [pluginNavItems, setPluginNavItems] = useState<readonly ResolvedNavItem[]>([]);
  const [pluginPageData, setPluginPageData] = useState<PluginPageApiResponse | null>(null);
  const [pluginPageLoading, setPluginPageLoading] = useState(false);
  const [pluginPageError, setPluginPageError] = useState<string | null>(null);

  const viewerUserId = auth?.userId ?? null;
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
      setPluginNavItems(res.navItems ?? []);
    } catch {
      // Slot loading is non-critical; never block page rendering
    }
  }, [store, route]);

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

  const slots = bootstrap.slots ?? [];
  const renderSlot = useCallback(
    (name: ThemeSlotName): ReactNode => (
      <SlotOutlet
        name={name}
        slots={slots}
        resolvedItems={dynamicSlots[name] ?? []}
        onNavigate={handleNavigate}
        onAction={handleSlotAction}
      />
    ),
    [slots, dynamicSlots, handleNavigate, handleSlotAction],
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
        readonly tagIds?: readonly number[];
      },
    ) => {
      setComposerSubmitting(true);
      setComposerError(null);
      try {
        const res = await store.api.createThread(forumId, input);
        store.queries.invalidatePrefix(`forum:${forumId}:`);
        store.queries.invalidatePrefix('guide:');
        void loadForums(true);
        store.pushToast(
          res.thread.status === 'pending_review' ? 'info' : 'success',
          res.thread.status === 'pending_review'
            ? store.t('toast.topicPending')
            : store.t('toast.topicPublished'),
        );
        store.navigate(`/t/${res.thread.id}`);
      } catch (err) {
        setComposerError(err instanceof Error ? err.message : 'Unable to publish topic.');
      } finally {
        setComposerSubmitting(false);
      }
    },
    [store, loadForums],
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
        await loadThreadDetail(threadId, page, true, undefined, false);
        store.pushToast('success', store.t('toast.replyPosted'));
      } catch (err) {
        setReplyError(err instanceof Error ? err.message : 'Unable to post reply.');
      } finally {
        setReplySubmitting(false);
      }
    },
    [store, loadThreadDetail],
  );

  const handleLogin = useCallback(
    async (input: {
      readonly identifier: string;
      readonly password: string;
      readonly secques?: { readonly questionId: number; readonly answer: string };
    }) => {
      setLoginSubmitting(true);
      setLoginError(null);
      try {
        await store.login(input);
        setRequiresSecques(false);
        store.navigate('/');
      } catch (err) {
        if (
          err instanceof ApiClientError &&
          (err.status === 428 || err.code === 'REQUIRES_SECQUES')
        ) {
          setRequiresSecques(true);
          setLoginError('Please answer your security question to continue.');
        } else {
          setLoginError(err instanceof Error ? err.message : 'Sign in failed.');
        }
      } finally {
        setLoginSubmitting(false);
      }
    },
    [store],
  );

  const handleMarkNotificationRead = useCallback(
    async (id: number) => {
      try {
        await store.api.markNotificationRead(id);
        await Promise.all([
          loadNotifications(notifUnreadOnly, notifPage),
          store.refreshUnreadCounts(),
        ]);
      } catch (err) {
        store.pushToast('error', err instanceof Error ? err.message : 'Failed to mark as read.');
      }
    },
    [store, loadNotifications, notifUnreadOnly, notifPage],
  );

  const handleMarkAllNotificationsRead = useCallback(async () => {
    try {
      await store.api.markAllNotificationsRead();
      await Promise.all([
        loadNotifications(notifUnreadOnly, notifPage),
        store.refreshUnreadCounts(),
      ]);
      store.pushToast('success', store.t('toast.allNotifsRead'));
    } catch (err) {
      store.pushToast('error', err instanceof Error ? err.message : 'Failed to mark all read.');
    }
  }, [store, loadNotifications, notifUnreadOnly, notifPage]);

  const handleStartDirectDm = useCallback(
    async (targetUserId: number) => {
      setDmError(null);
      try {
        const res = await store.api.startDirectDm(targetUserId);
        await loadDmConversations();
        store.navigate(`/messages/${res.conversation.id}`);
      } catch (err) {
        setDmError(err instanceof Error ? err.message : 'Unable to start conversation.');
      }
    },
    [store, loadDmConversations],
  );

  const handleSendDmMessage = useCallback(
    async (conversationId: number, body: string) => {
      setDmSending(true);
      setDmError(null);
      try {
        await store.api.sendDmMessage(conversationId, body);
        await Promise.all([loadDmMessages(conversationId), loadDmConversations()]);
      } catch (err) {
        setDmError(err instanceof Error ? err.message : 'Unable to send message.');
      } finally {
        setDmSending(false);
      }
    },
    [store, loadDmMessages, loadDmConversations],
  );

  const handleSaveAppearance = useCallback(
    async (prefs: Partial<ThemeAppearancePreferences>) => {
      setSettingsSaving(true);
      setSettingsError(null);
      try {
        if (prefs.colorScheme) {
          await store.setColorScheme(prefs.colorScheme);
        }
        await store.api.updateAppearance(prefs);
        await store.loadAppearance();
        store.pushToast('success', store.t('toast.appearanceSaved'));
      } catch (err) {
        setSettingsError(err instanceof Error ? err.message : 'Unable to save preferences.');
      } finally {
        setSettingsSaving(false);
      }
    },
    [store],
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
  const LoginComponent = resolveComponent<LoginPageProps>(
    activeTheme.pages?.login,
    defaultNativeTheme.pages?.login,
  );
  const RegisterComponent = resolveComponent<RegisterPageProps>(
    activeTheme.pages?.register,
    defaultNativeTheme.pages?.register,
  );
  const PasswordResetComponent = resolveComponent<PasswordResetPageProps>(
    activeTheme.pages?.passwordReset,
    defaultNativeTheme.pages?.passwordReset,
  );
  const VerifyEmailComponent = resolveComponent<VerifyEmailPageProps>(
    activeTheme.pages?.verifyEmail,
    defaultNativeTheme.pages?.verifyEmail,
  );
  const NotificationsComponent = resolveComponent<NotificationsPageProps>(
    activeTheme.pages?.notifications,
    defaultNativeTheme.pages?.notifications,
  );
  const MessagesComponent = resolveComponent<MessagesPageProps>(
    activeTheme.pages?.messages,
    defaultNativeTheme.pages?.messages,
  );
  const SettingsComponent = resolveComponent<SettingsPageProps>(
    activeTheme.pages?.settings,
    defaultNativeTheme.pages?.settings,
  );
  const SearchComponent = resolveComponent<SearchPageProps>(
    activeTheme.pages?.search,
    defaultNativeTheme.pages?.search,
  );
  const AdminComponent = resolveComponent<AdminPageProps>(
    activeTheme.pages?.admin,
    defaultNativeTheme.pages?.admin,
  );
  const GuideComponent = resolveComponent<GuidePageProps>(
    activeTheme.pages?.guide,
    defaultNativeTheme.pages?.guide,
  );
  const BookmarksComponent = resolveComponent<BookmarksPageProps>(
    activeTheme.pages?.bookmarks,
    defaultNativeTheme.pages?.bookmarks,
  );
  const ProfileComponent = resolveComponent<ProfilePageProps>(
    activeTheme.pages?.profile,
    defaultNativeTheme.pages?.profile,
  );
  const TagComponent = resolveComponent<TagPageProps>(
    activeTheme.pages?.tag,
    defaultNativeTheme.pages?.tag,
  );
  const ModQueueComponent = resolveComponent<ModQueuePageProps>(
    activeTheme.pages?.mod,
    defaultNativeTheme.pages?.mod,
  );
  const NotFoundComponent = resolveComponent<NotFoundPageProps>(
    activeTheme.pages?.notFound,
    defaultNativeTheme.pages?.notFound,
  );

  const isModeratorUser = Boolean(
    auth?.authenticated &&
      (auth.roleSlugs.includes('admin') ||
        auth.roleSlugs.includes('super_moderator') ||
        auth.roleSlugs.includes('moderator')),
  );

  let pageNode: ReactNode;
  if (route.name === 'home') {
    pageNode = (
      <HomeComponent
        forums={forums}
        announcements={announcements}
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
        currentUserId={auth?.userId ?? null}
        isModerator={isModeratorUser}
        replySubmitting={replySubmitting}
        replyError={replyError}
        onNavigate={handleNavigate}
        onPageChange={(nextPage) => handleNavigate(`/t/${route.threadId}?page=${nextPage}`)}
        onToggleBookmark={() => void handleToggleBookmark(route.threadId)}
        onToggleReaction={(postId, reaction) => void handleToggleReaction(postId, reaction)}
        onEditPost={async (postId, contentRaw) => {
          try {
            await store.api.editPost(postId, { contentRaw });
            store.queries.invalidatePrefix(`thread:${route.threadId}:`);
            await loadThreadDetail(route.threadId, route.page, true, undefined, false);
            store.pushToast('success', store.t('toast.postUpdated'));
          } catch (err) {
            store.pushToast(
              'error',
              err instanceof Error ? err.message : store.t('toast.actionFailed'),
            );
          }
        }}
        onDeletePost={async (postId) => {
          try {
            await store.api.deletePost(postId);
            store.queries.invalidatePrefix(`thread:${route.threadId}:`);
            await loadThreadDetail(route.threadId, route.page, true, undefined, false);
            store.pushToast('info', store.t('toast.postDeleted'));
          } catch (err) {
            store.pushToast(
              'error',
              err instanceof Error ? err.message : store.t('toast.actionFailed'),
            );
          }
        }}
        onReportPost={async (postId, reason) => {
          try {
            await store.api.createReport({ targetType: 'post', targetId: postId, reason });
            store.pushToast('success', store.t('toast.reportSubmitted'));
          } catch (err) {
            store.pushToast(
              'error',
              err instanceof Error ? err.message : store.t('toast.actionFailed'),
            );
          }
        }}
        onModerateThread={async (modInput) => {
          try {
            await store.api.moderateThread(route.threadId, modInput);
            store.queries.invalidatePrefix(`thread:${route.threadId}:`);
            store.queries.invalidatePrefix('forum:');
            store.queries.invalidatePrefix('guide:');
            await loadThreadDetail(route.threadId, route.page, true, undefined, false);
            store.pushToast('success', store.t('toast.topicUpdated'));
          } catch (err) {
            store.pushToast(
              'error',
              err instanceof Error ? err.message : store.t('toast.actionFailed'),
            );
          }
        }}
        onApproveThread={async () => {
          try {
            await store.api.modApproveThread(route.threadId);
            store.queries.invalidatePrefix(`thread:${route.threadId}:`);
            store.queries.invalidatePrefix('forum:');
            store.queries.invalidatePrefix('guide:');
            void loadForums(true);
            await loadThreadDetail(route.threadId, route.page, true, undefined, false);
            store.pushToast('success', store.t('toast.topicApproved'));
          } catch (err) {
            store.pushToast(
              'error',
              err instanceof Error ? err.message : store.t('toast.actionFailed'),
            );
          }
        }}
        onDeleteThread={async () => {
          try {
            const res = await store.api.deleteThread(route.threadId);
            store.queries.invalidatePrefix(`thread:${route.threadId}:`);
            store.queries.invalidatePrefix('forum:');
            store.queries.invalidatePrefix('guide:');
            void loadForums(true);
            store.pushToast('info', store.t('toast.topicDeleted'));
            handleNavigate(res.forumId ? `/f/${res.forumId}` : '/');
          } catch (err) {
            store.pushToast(
              'error',
              err instanceof Error ? err.message : store.t('toast.actionFailed'),
            );
          }
        }}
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
        availableTags={composerTags}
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
  } else if (route.name === 'login') {
    pageNode = (
      <LoginComponent
        siteName={siteName}
        authenticated={Boolean(auth?.authenticated)}
        submitting={loginSubmitting}
        error={loginError}
        requiresSecques={requiresSecques}
        onSubmit={(input) => void handleLogin(input)}
        onNavigate={handleNavigate}
        renderSlot={renderSlot}
      />
    );
  } else if (route.name === 'register') {
    pageNode = (
      <RegisterComponent
        siteName={siteName}
        authenticated={Boolean(auth?.authenticated)}
        submitting={registerSubmitting}
        error={registerError}
        verificationNotice={registerNotice}
        onSubmit={async (input) => {
          setRegisterSubmitting(true);
          setRegisterError(null);
          try {
            const res = await store.api.register(input);
            if (res.requiresEmailVerification) {
              setRegisterNotice(
                res.devVerificationToken
                  ? `Account created! Dev verification token: ${res.devVerificationToken}`
                  : 'Account created! Please check your email to verify your address.',
              );
            } else {
              await store.hydrateSession();
              store.pushToast('success', store.t('toast.welcome'));
              handleNavigate('/');
            }
          } catch (err) {
            setRegisterError(err instanceof Error ? err.message : 'Unable to register.');
          } finally {
            setRegisterSubmitting(false);
          }
        }}
        onNavigate={handleNavigate}
      />
    );
  } else if (route.name === 'password_reset') {
    pageNode = (
      <PasswordResetComponent
        siteName={siteName}
        initialToken={route.token}
        submitting={resetSubmitting}
        error={resetError}
        requestSent={resetRequestSent}
        devResetToken={devResetToken}
        resetCompleted={resetCompleted}
        onRequestReset={async (input) => {
          setResetSubmitting(true);
          setResetError(null);
          try {
            const res = await store.api.requestPasswordReset(input);
            setResetRequestSent(true);
            setDevResetToken(res.devResetToken ?? null);
          } catch (err) {
            setResetError(err instanceof Error ? err.message : 'Unable to request reset.');
          } finally {
            setResetSubmitting(false);
          }
        }}
        onConfirmReset={async (input) => {
          setResetSubmitting(true);
          setResetError(null);
          try {
            await store.api.confirmPasswordReset(input);
            setResetCompleted(true);
            store.pushToast('success', store.t('toast.passwordUpdatedSignIn'));
          } catch (err) {
            setResetError(err instanceof Error ? err.message : 'Unable to reset password.');
          } finally {
            setResetSubmitting(false);
          }
        }}
        onNavigate={handleNavigate}
      />
    );
  } else if (route.name === 'verify_email') {
    pageNode = (
      <VerifyEmailComponent
        siteName={siteName}
        initialToken={route.token}
        submitting={verifySubmitting}
        verified={verifyCompleted}
        error={verifyError}
        onVerify={async (token) => {
          setVerifySubmitting(true);
          setVerifyError(null);
          try {
            await store.api.verifyEmail(token);
            setVerifyCompleted(true);
            store.pushToast('success', store.t('toast.emailVerified'));
          } catch (err) {
            setVerifyError(err instanceof Error ? err.message : 'Verification failed.');
          } finally {
            setVerifySubmitting(false);
          }
        }}
        onNavigate={handleNavigate}
      />
    );
  } else if (route.name === 'notifications') {
    const data = notifState.data;
    pageNode = (
      <NotificationsComponent
        authenticated={Boolean(auth?.authenticated)}
        items={data?.items ?? []}
        unreadCount={data?.unreadCount ?? unreadNotifications}
        unreadOnly={notifUnreadOnly}
        pagination={{
          page: data?.page ?? notifPage,
          pageSize: data?.pageSize ?? 20,
          total: data?.total ?? 0,
        }}
        loading={notifState.loading}
        error={notifState.error}
        onToggleUnreadOnly={(next) => {
          setNotifUnreadOnly(next);
          setNotifPage(1);
        }}
        onMarkRead={(id) => void handleMarkNotificationRead(id)}
        onMarkAllRead={() => void handleMarkAllNotificationsRead()}
        onPageChange={(nextPage) => setNotifPage(nextPage)}
        onRetry={() => void loadNotifications(notifUnreadOnly, notifPage)}
        onNavigate={handleNavigate}
      />
    );
  } else if (route.name === 'messages') {
    pageNode = (
      <MessagesComponent
        authenticated={Boolean(auth?.authenticated)}
        currentUserId={auth?.userId ?? null}
        conversations={dmConversations}
        activeConversationId={route.conversationId}
        messages={dmMessages}
        loadingConversations={dmConvLoading}
        loadingMessages={dmMsgLoading}
        sending={dmSending}
        error={dmError}
        onSelectConversation={(id) => handleNavigate(`/messages/${id}`)}
        onStartDirect={(uid) => void handleStartDirectDm(uid)}
        onSendMessage={(convId, body) => void handleSendDmMessage(convId, body)}
        onNavigate={handleNavigate}
      />
    );
  } else if (route.name === 'settings') {
    pageNode = (
      <SettingsComponent
        authenticated={Boolean(auth?.authenticated)}
        section={route.section}
        availableThemes={availableThemes}
        activeThemeId={activeThemeId}
        colorScheme={colorScheme}
        appearance={appearance}
        profile={settingsProfile}
        notificationPrefs={settingsNotifPrefs}
        sessions={settingsSessions}
        creditsEnabled={settingsCreditsEnabled}
        creditBalances={settingsCreditBalances}
        creditLedger={settingsCreditLedger}
        loadingSection={settingsSectionLoading}
        saving={settingsSaving}
        error={settingsError}
        onSaveAppearance={(prefs) => void handleSaveAppearance(prefs)}
        onSaveProfile={async (input) => {
          setSettingsSaving(true);
          setSettingsError(null);
          try {
            const res = await store.api.updateMyProfileSettings(input);
            setSettingsProfile(res.profile);
            store.pushToast('success', store.t('toast.profileUpdated'));
          } catch (err) {
            setSettingsError(err instanceof Error ? err.message : 'Unable to save profile.');
          } finally {
            setSettingsSaving(false);
          }
        }}
        onUploadAvatar={async (file) => {
          setSettingsSaving(true);
          setSettingsError(null);
          try {
            const res = await store.api.uploadAvatar(file);
            setSettingsProfile(res.profile);
            store.pushToast('success', store.t('toast.avatarUpdated'));
          } catch (err) {
            setSettingsError(err instanceof Error ? err.message : 'Unable to upload avatar.');
          } finally {
            setSettingsSaving(false);
          }
        }}
        onRemoveAvatar={async () => {
          setSettingsSaving(true);
          setSettingsError(null);
          try {
            const res = await store.api.updateMyProfileSettings({ avatarUrl: null });
            setSettingsProfile(res.profile);
            store.pushToast('info', store.t('toast.avatarRemoved'));
          } catch (err) {
            setSettingsError(err instanceof Error ? err.message : 'Unable to remove avatar.');
          } finally {
            setSettingsSaving(false);
          }
        }}
        onChangePassword={async (input) => {
          setSettingsSaving(true);
          setSettingsError(null);
          try {
            await store.api.changePassword(input);
            store.pushToast('success', store.t('toast.passwordUpdated'));
            return true;
          } catch (err) {
            setSettingsError(err instanceof Error ? err.message : 'Unable to change password.');
            return false;
          } finally {
            setSettingsSaving(false);
          }
        }}
        onRevokeSession={async (sessionId) => {
          setSettingsError(null);
          try {
            await store.api.revokeSession(sessionId);
            setSettingsSessions((prev) => prev.filter((s) => s.id !== sessionId));
            store.pushToast('info', store.t('toast.sessionRevoked'));
          } catch (err) {
            setSettingsError(err instanceof Error ? err.message : 'Unable to revoke session.');
          }
        }}
        onSaveNotificationPrefs={async (prefs) => {
          setSettingsSaving(true);
          setSettingsError(null);
          try {
            const res = await store.api.updateNotificationPrefs(prefs);
            setSettingsNotifPrefs(res.prefs);
            store.pushToast('success', store.t('toast.notifPrefsSaved'));
          } catch (err) {
            setSettingsError(
              err instanceof Error ? err.message : 'Unable to save notification preferences.',
            );
          } finally {
            setSettingsSaving(false);
          }
        }}
        onNavigate={handleNavigate}
      />
    );
  } else if (route.name === 'search') {
    const data = searchState.data;
    pageNode = (
      <SearchComponent
        query={route.query}
        items={data?.items ?? []}
        pagination={{
          page: data?.page ?? route.page,
          pageSize: data?.pageSize ?? 20,
          total: data?.total ?? 0,
        }}
        loading={searchState.loading}
        error={searchState.error}
        onSearch={(q) => handleNavigate(`/search?q=${encodeURIComponent(q)}`)}
        onPageChange={(p) =>
          handleNavigate(`/search?q=${encodeURIComponent(route.query)}&page=${p}`)
        }
        onNavigate={handleNavigate}
      />
    );
  } else if (route.name === 'admin') {
    pageNode = (
      <AdminComponent
        isAdmin={isAdminUser}
        currentUserId={auth?.userId ?? null}
        section={route.section}
        loading={adminLoading}
        error={adminError}
        forums={forums}
        tags={composerTags}
        announcements={modAnnouncements}
        reports={modReports}
        pendingThreads={modPendingThreads}
        deletedThreads={modDeletedThreads}
        filters={modFilters}
        users={adminUsers}
        themes={adminThemes}
        checkpoints={adminCheckpoints}
        plugins={adminPlugins}
        settings={adminSettings}
        auditLogs={adminAuditLogs}
        dashboardStats={adminStats}
        diagnostics={adminDiagnostics}
        onLoadDashboardStats={async (days) => {
          try {
            const statsRes = await store.api.adminGetStats(days);
            setAdminStats(statsRes);
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to load statistics.');
          }
        }}
        onRefreshDiagnostics={async () => {
          try {
            const diagRes = await store.api.adminGetDiagnostics();
            setAdminDiagnostics(diagRes);
            store.pushToast('success', store.t('toast.healthRefreshed'));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to refresh system health.');
          }
        }}
        onActivateTheme={async (themeId) => {
          try {
            await store.api.adminActivateTheme(themeId);
            await loadAdminData();
            store.pushToast('success', store.t('toast.themeActivated', { name: themeId }));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to activate theme.');
          }
        }}
        onCreateCheckpoint={async () => {
          try {
            const res = await store.api.adminCreateThemeCheckpoint();
            await loadAdminData();
            store.pushToast('success', store.t('toast.snapshotSaved', { id: res.checkpoint.id }));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to save snapshot.');
          }
        }}
        onRollbackCheckpoint={async (checkpointId) => {
          try {
            await store.api.adminRollbackThemeCheckpoint(checkpointId);
            await loadAdminData();
            store.pushToast('info', store.t('toast.snapshotRestored', { id: checkpointId }));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Rollback failed.');
          }
        }}
        onUpdateSetting={async (key, value) => {
          try {
            await store.api.adminUpdateSetting(key, value);
            if (key === 'site.locale' && typeof value === 'string') {
              store.setLocale(value, false);
            }
            if (key === 'site.name' && typeof value === 'string') {
              store.setSiteName(value);
            }
            await loadAdminData();
            store.pushToast('success', store.t('toast.settingSaved'));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to save setting.');
          }
        }}
        onUpdateSettings={async (updates) => {
          if (updates.length === 0) return;
          try {
            for (const { key, value } of updates) {
              await store.api.adminUpdateSetting(key, value);
              if (key === 'site.locale' && typeof value === 'string') {
                store.setLocale(value, false);
              }
              if (key === 'site.name' && typeof value === 'string') {
                store.setSiteName(value);
              }
            }
            await loadAdminData();
            store.pushToast('success', store.t('toast.settingsSaved'));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to save settings.');
          }
        }}
        onCreateForum={async (input) => {
          try {
            await store.api.adminCreateForum(input);
            await loadForums(true);
            await loadAdminData();
            store.pushToast(
              'success',
              input.isCategory ? store.t('toast.categoryCreated') : store.t('toast.boardCreated'),
            );
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to create board.');
          }
        }}
        onUpdateForum={async (forumId, patch) => {
          try {
            await store.api.adminUpdateForum(forumId, patch);
            await loadForums(true);
            await loadAdminData();
            store.pushToast('success', store.t('toast.boardUpdated'));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to update board.');
          }
        }}
        onCreateTag={async (input) => {
          try {
            const res = await store.api.modCreateTag(input);
            setComposerTags((prev) => [...prev, res.tag]);
            store.pushToast('success', store.t('toast.tagCreated', { name: res.tag.name }));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to create tag.');
          }
        }}
        onUpdateTag={async (id, patch) => {
          try {
            const res = await store.api.modUpdateTag(id, patch);
            setComposerTags((prev) => prev.map((t) => (t.id === id ? res.tag : t)));
            store.pushToast('success', store.t('toast.tagUpdated', { name: res.tag.name }));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to update tag.');
          }
        }}
        onDeleteTag={async (id) => {
          try {
            await store.api.modDeleteTag(id);
            setComposerTags((prev) => prev.filter((t) => t.id !== id));
            store.pushToast('info', store.t('toast.tagDeleted'));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to delete tag.');
          }
        }}
        onCreateAnnouncement={async (input) => {
          try {
            const res = await store.api.modCreateAnnouncement(input);
            setModAnnouncements((prev) => [res.announcement, ...prev]);
            setAnnouncements((prev) => [res.announcement, ...prev]);
            store.pushToast('success', store.t('toast.announcementPublished'));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to publish announcement.');
          }
        }}
        onUpdateAnnouncement={async (id, patch) => {
          try {
            const res = await store.api.modUpdateAnnouncement(id, patch);
            setModAnnouncements((prev) => prev.map((a) => (a.id === id ? res.announcement : a)));
            setAnnouncements((prev) => prev.map((a) => (a.id === id ? res.announcement : a)));
            store.pushToast('success', store.t('toast.announcementUpdated'));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to update announcement.');
          }
        }}
        onDeleteAnnouncement={async (id) => {
          try {
            await store.api.modDeleteAnnouncement(id);
            setModAnnouncements((prev) => prev.filter((a) => a.id !== id));
            setAnnouncements((prev) => prev.filter((a) => a.id !== id));
            store.pushToast('info', store.t('toast.announcementDeleted'));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to delete announcement.');
          }
        }}
        onResolveReport={async (reportId, status, resolutionNote) => {
          try {
            await store.api.modResolveReport(reportId, { status, resolutionNote });
            setModReports((prev) => prev.filter((r) => r.id !== reportId));
            store.pushToast('success', store.t('toast.reportUpdated', { status }));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to update report.');
          }
        }}
        onApproveThread={async (threadId) => {
          try {
            await store.api.modApproveThread(threadId);
            setModPendingThreads((prev) => prev.filter((t) => t.id !== threadId));
            store.queries.invalidatePrefix(`thread:${threadId}:`);
            store.queries.invalidatePrefix('forum:');
            store.queries.invalidatePrefix('guide:');
            void loadForums(true);
            store.pushToast('success', store.t('toast.topicApproved'));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to approve topic.');
          }
        }}
        onRejectThread={async (threadId) => {
          try {
            await store.api.deleteThread(threadId);
            setModPendingThreads((prev) => prev.filter((t) => t.id !== threadId));
            store.queries.invalidatePrefix(`thread:${threadId}:`);
            store.pushToast('info', store.t('toast.topicMovedRecycle'));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to reject topic.');
          }
        }}
        onRestoreThread={async (threadId) => {
          try {
            await store.api.modRestoreThread(threadId);
            setModDeletedThreads((prev) => prev.filter((t) => t.id !== threadId));
            store.queries.invalidatePrefix('forum:');
            store.queries.invalidatePrefix('guide:');
            void loadForums(true);
            store.pushToast('success', store.t('toast.topicRestored'));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to restore topic.');
          }
        }}
        onCreateFilter={async (input) => {
          try {
            const res = await store.api.modCreateFilter(input);
            setModFilters((prev) => [res.filter, ...prev]);
            store.pushToast('success', store.t('toast.filterAdded'));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to add filter.');
          }
        }}
        onUpdateFilter={async (id, patch) => {
          try {
            const res = await store.api.modUpdateFilter(id, patch);
            setModFilters((prev) => prev.map((f) => (f.id === id ? res.filter : f)));
            store.pushToast('success', store.t('toast.filterUpdated'));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to update filter.');
          }
        }}
        onToggleFilter={async (id, isEnabled) => {
          try {
            const res = await store.api.modUpdateFilter(id, { isEnabled });
            setModFilters((prev) => prev.map((f) => (f.id === id ? res.filter : f)));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to update filter.');
          }
        }}
        onDeleteFilter={async (id) => {
          try {
            await store.api.modDeleteFilter(id);
            setModFilters((prev) => prev.filter((f) => f.id !== id));
            store.pushToast('info', store.t('toast.filterDeleted'));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to delete filter.');
          }
        }}
        onSearchUsers={async (query, status) => {
          try {
            const res = await store.api.adminListUsers({
              ...(query ? { q: query } : {}),
              ...(status ? { status } : {}),
              page: 1,
            });
            setAdminUsers(res.items);
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to search members.');
          }
        }}
        onUpdateUserStatus={async (userId, status) => {
          try {
            await store.api.adminUpdateUserStatus(userId, status);
            setAdminUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, status } : u)));
            store.pushToast('success', store.t('toast.memberStatusSet', { status }));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to update member status.');
          }
        }}
        onSetUserRole={async (userId, roleSlug) => {
          try {
            await store.api.adminSetUserRole(userId, roleSlug);
            const roleSlugs = roleSlug === 'member' ? ['member'] : [roleSlug, 'member'];
            setAdminUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, roleSlugs } : u)));
            store.pushToast('success', store.t('toast.memberRoleSet', { role: roleSlug }));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to update member role.');
          }
        }}
        onFilterAudit={async (action, targetType) => {
          try {
            const res = await store.api.adminListAuditLogsFiltered({
              ...(action ? { action } : {}),
              ...(targetType ? { targetType } : {}),
              page: 1,
            });
            setAdminAuditLogs(res.items);
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : 'Unable to filter audit log.');
          }
        }}
        onTogglePlugin={async (pluginId, enable) => {
          try {
            const res = enable
              ? await store.api.adminEnablePlugin(pluginId)
              : await store.api.adminDisablePlugin(pluginId);
            setAdminPlugins(res.kernel.plugins);
            void refreshDynamicSlots();
            store.pushToast(
              enable ? 'success' : 'info',
              enable ? store.t('toast.pluginEnabled') : store.t('toast.pluginDisabled'),
            );
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : store.t('toast.actionFailed'));
          }
        }}
        onUpdatePluginSettings={async (pluginId, settings) => {
          try {
            const res = await store.api.adminUpdatePluginSettings(pluginId, settings);
            setAdminPlugins(res.kernel.plugins);
            void refreshDynamicSlots();
            store.pushToast('success', store.t('toast.settingsSaved'));
          } catch (err) {
            setAdminError(err instanceof Error ? err.message : store.t('toast.actionFailed'));
          }
        }}
        onNavigate={handleNavigate}
      />
    );
  } else if (route.name === 'guide') {
    const data = guideState.data;
    pageNode = (
      <GuideComponent
        tab={route.tab}
        threads={data?.items ?? []}
        pagination={{
          page: data?.page ?? route.page,
          pageSize: data?.pageSize ?? 20,
          total: data?.total ?? 0,
        }}
        loading={guideState.loading}
        error={guideState.error}
        onTabChange={(nextTab) => handleNavigate(`/guide?tab=${nextTab}`)}
        onPageChange={(p) => handleNavigate(`/guide?tab=${route.tab}&page=${p}`)}
        onNavigate={handleNavigate}
      />
    );
  } else if (route.name === 'bookmarks') {
    const data = bookmarksState.data;
    pageNode = (
      <BookmarksComponent
        authenticated={Boolean(auth?.authenticated)}
        threads={data?.items ?? []}
        pagination={{
          page: data?.page ?? route.page,
          pageSize: data?.pageSize ?? 20,
          total: data?.total ?? 0,
        }}
        loading={bookmarksState.loading}
        error={bookmarksState.error}
        onRemoveBookmark={async (tid) => {
          await handleToggleBookmark(tid);
          await loadBookmarks(route.page);
        }}
        onPageChange={(p) => handleNavigate(`/bookmarks?page=${p}`)}
        onNavigate={handleNavigate}
      />
    );
  } else if (route.name === 'profile') {
    const data = profileState.data;
    pageNode = (
      <ProfileComponent
        username={route.username}
        profile={data?.profile ?? null}
        threads={data?.threads.items ?? []}
        pagination={{
          page: data?.threads.page ?? route.page,
          pageSize: data?.threads.pageSize ?? 20,
          total: data?.threads.total ?? 0,
        }}
        loading={profileState.loading}
        error={profileState.error}
        isSelf={Boolean(auth?.authenticated && auth.userId === data?.profile.id)}
        canInteract={Boolean(auth?.authenticated)}
        isFollowing={Boolean(data?.isFollowing)}
        isBlocked={Boolean(data?.isBlocked)}
        onToggleFollow={async () => {
          if (!data?.profile) return;
          const res = await store.api.toggleFollowUser(data.profile.id);
          setProfileState((prev) =>
            prev.data ? { ...prev, data: { ...prev.data, isFollowing: res.following } } : prev,
          );
        }}
        onToggleBlock={async () => {
          if (!data?.profile) return;
          const res = await store.api.toggleBlockUser(data.profile.id);
          setProfileState((prev) =>
            prev.data ? { ...prev, data: { ...prev.data, isBlocked: res.blocked } } : prev,
          );
        }}
        onStartDm={(uid) => void handleStartDirectDm(uid)}
        onPageChange={(p) => handleNavigate(`/u/${encodeURIComponent(route.username)}?page=${p}`)}
        onNavigate={handleNavigate}
      />
    );
  } else if (route.name === 'tag') {
    const data = tagState.data;
    pageNode = (
      <TagComponent
        slug={route.slug}
        tag={data?.tag ?? null}
        allTags={composerTags}
        threads={data?.threads.items ?? []}
        pagination={{
          page: data?.threads.page ?? route.page,
          pageSize: data?.threads.pageSize ?? 20,
          total: data?.threads.total ?? 0,
        }}
        loading={tagState.loading}
        error={tagState.error}
        onPageChange={(p) => handleNavigate(`/tags/${encodeURIComponent(route.slug)}?page=${p}`)}
        onNavigate={handleNavigate}
      />
    );
  } else if (route.name === 'mod') {
    pageNode = (
      <ModQueueComponent
        isModerator={isModeratorUser}
        tab={route.tab}
        loading={modLoading}
        error={modError}
        reports={modReports}
        reportFilter={modReportFilter}
        pendingThreads={modPendingThreads}
        deletedThreads={modDeletedThreads}
        announcements={modAnnouncements}
        filters={modFilters}
        onTabChange={(nextTab) => handleNavigate(`/mod?tab=${nextTab}`)}
        onReportFilterChange={(nextStatus) => setModReportFilter(nextStatus)}
        onResolveReport={async (reportId, status, resolutionNote) => {
          try {
            await store.api.modResolveReport(reportId, { status, resolutionNote });
            setModReports((prev) => prev.filter((r) => r.id !== reportId));
            store.pushToast('success', store.t('toast.reportUpdated', { status }));
          } catch (err) {
            setModError(err instanceof Error ? err.message : 'Unable to update report.');
          }
        }}
        onApproveThread={async (threadId) => {
          try {
            await store.api.modApproveThread(threadId);
            setModPendingThreads((prev) => prev.filter((t) => t.id !== threadId));
            store.queries.invalidatePrefix(`thread:${threadId}:`);
            store.queries.invalidatePrefix('forum:');
            store.queries.invalidatePrefix('guide:');
            void loadForums(true);
            store.pushToast('success', store.t('toast.topicApproved'));
          } catch (err) {
            setModError(err instanceof Error ? err.message : 'Unable to approve topic.');
          }
        }}
        onRejectThread={async (threadId) => {
          try {
            await store.api.deleteThread(threadId);
            setModPendingThreads((prev) => prev.filter((t) => t.id !== threadId));
            store.queries.invalidatePrefix(`thread:${threadId}:`);
            store.pushToast('info', store.t('toast.topicMovedRecycle'));
          } catch (err) {
            setModError(err instanceof Error ? err.message : 'Unable to reject topic.');
          }
        }}
        onRestoreThread={async (threadId) => {
          try {
            await store.api.modRestoreThread(threadId);
            setModDeletedThreads((prev) => prev.filter((t) => t.id !== threadId));
            store.queries.invalidatePrefix('forum:');
            store.queries.invalidatePrefix('guide:');
            void loadForums(true);
            store.pushToast('success', store.t('toast.topicRestored'));
          } catch (err) {
            setModError(err instanceof Error ? err.message : 'Unable to restore topic.');
          }
        }}
        onCreateAnnouncement={async (input) => {
          try {
            const res = await store.api.modCreateAnnouncement(input);
            setModAnnouncements((prev) => [res.announcement, ...prev]);
            setAnnouncements((prev) => [res.announcement, ...prev]);
            store.pushToast('success', store.t('toast.announcementPublished'));
          } catch (err) {
            setModError(err instanceof Error ? err.message : 'Unable to publish announcement.');
          }
        }}
        onDeleteAnnouncement={async (id) => {
          try {
            await store.api.modDeleteAnnouncement(id);
            setModAnnouncements((prev) => prev.filter((a) => a.id !== id));
            setAnnouncements((prev) => prev.filter((a) => a.id !== id));
            store.pushToast('info', store.t('toast.announcementDeleted'));
          } catch (err) {
            setModError(err instanceof Error ? err.message : 'Unable to delete announcement.');
          }
        }}
        onCreateFilter={async (input) => {
          try {
            const res = await store.api.modCreateFilter(input);
            setModFilters((prev) => [res.filter, ...prev]);
            store.pushToast('success', store.t('toast.filterAdded'));
          } catch (err) {
            setModError(err instanceof Error ? err.message : 'Unable to add content filter.');
          }
        }}
        onToggleFilter={async (id, isEnabled) => {
          try {
            const res = await store.api.modUpdateFilter(id, { isEnabled });
            setModFilters((prev) => prev.map((f) => (f.id === id ? res.filter : f)));
          } catch (err) {
            setModError(err instanceof Error ? err.message : 'Unable to update filter.');
          }
        }}
        onDeleteFilter={async (id) => {
          try {
            await store.api.modDeleteFilter(id);
            setModFilters((prev) => prev.filter((f) => f.id !== id));
            store.pushToast('info', store.t('toast.filterDeleted'));
          } catch (err) {
            setModError(err instanceof Error ? err.message : 'Unable to delete filter.');
          }
        }}
        onNavigate={handleNavigate}
      />
    );
  } else if (route.name === 'plugin_page') {
    pageNode = (
      <div className="max-w-3xl mx-auto space-y-4">
        {pluginPageLoading ? (
          <div className="card bg-base-100 border border-base-300 p-6 flex items-center justify-center">
            <span className="loading loading-spinner loading-md text-primary" />
          </div>
        ) : pluginPageError || !pluginPageData ? (
          <NotFoundComponent path={`/p/${route.slug}`} onNavigate={handleNavigate} />
        ) : (
          <>
            <div className="space-y-1">
              <h1 className="text-xl font-bold tracking-tight">{pluginPageData.title}</h1>
              {pluginPageData.description && (
                <p className="text-sm text-base-content/70">{pluginPageData.description}</p>
              )}
            </div>
            <SlotOutlet
              name="forum.top"
              slots={[]}
              resolvedItems={pluginPageData.nodes}
              onNavigate={handleNavigate}
              onAction={handleSlotAction}
            />
          </>
        )}
      </div>
    );
  } else {
    pageNode = <NotFoundComponent path={route.path} onNavigate={handleNavigate} />;
  }

  return (
    <LayoutComponent
      siteName={siteName}
      activeRoute={route.name}
      auth={auth}
      authLoading={authLoading}
      colorScheme={colorScheme}
      locale={locale}
      unreadNotifications={unreadNotifications}
      unreadDms={unreadDms}
      toasts={toasts}
      pluginNavItems={pluginNavItems}
      onNavigate={handleNavigate}
      onToggleColorScheme={handleToggleColorScheme}
      onChangeLocale={(nextLocale) => store.setLocale(nextLocale, true)}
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
