import {
  type MessageKey,
  type RenderMode,
  type TranslationParams,
  createTranslator,
  resolveLocale,
} from '@moiradi/shared';
import type { ThemeAuthView, ThemeBootstrapData, ThemeForumNode } from '@moiradi/theme-sdk';
import type { AppearanceSettings, MoiradiApiClient } from './api-client.js';
import { QueryCache } from './query-cache.js';
import { type AppRoute, parseAppRoute } from './router.js';

export interface AppToast {
  readonly id: number;
  readonly kind: 'info' | 'success' | 'error';
  readonly message: string;
}

export interface AppState {
  readonly siteName: string;
  readonly route: AppRoute;
  readonly auth: ThemeAuthView | null;
  readonly authLoading: boolean;
  readonly activeThemeId: string;
  readonly colorScheme: string;
  readonly locale: string;
  readonly renderMode: RenderMode;
  readonly appearance: AppearanceSettings | null;
  readonly forums: readonly ThemeForumNode[];
  readonly forumsLoaded: boolean;
  readonly unreadNotifications: number;
  readonly unreadDms: number;
  readonly toasts: readonly AppToast[];
}

export type StoreListener = () => void;

export interface MoiradiStoreDeps {
  readonly api: MoiradiApiClient;
  readonly bootstrap: ThemeBootstrapData;
  readonly initialUrl?: string;
  readonly queryCache?: QueryCache;
}

export class MoiradiAppStore {
  readonly api: MoiradiApiClient;
  readonly queries: QueryCache;
  private state: AppState;
  private readonly listeners = new Set<StoreListener>();
  private readonly toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private nextToastId = 1;

  constructor(deps: MoiradiStoreDeps) {
    this.api = deps.api;
    this.queries = deps.queryCache ?? new QueryCache();
    const initialUrl =
      deps.initialUrl ??
      (typeof window !== 'undefined'
        ? `${window.location.pathname}${window.location.search}`
        : '/');

    let savedUserLocale: string | null = null;
    let savedColorScheme: string | null = null;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        savedUserLocale = window.localStorage.getItem('moiradi:locale');
        const rawScheme = window.localStorage.getItem('moiradi:color-scheme');
        if (rawScheme && /^[a-z0-9-]+$/i.test(rawScheme)) {
          savedColorScheme = rawScheme;
        }
      }
    } catch {
      // Ignore storage access errors in restricted contexts
    }
    const initialLocale = resolveLocale(savedUserLocale ?? deps.bootstrap.locale);
    const initialColorScheme = savedColorScheme ?? deps.bootstrap.colorScheme;
    this.api.setLocale(initialLocale);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = initialLocale;
    }
    this.applyColorSchemeToDom(initialColorScheme);

    this.state = {
      siteName: deps.bootstrap.siteName,
      route: parseAppRoute(initialUrl),
      auth: null,
      authLoading: true,
      activeThemeId: deps.bootstrap.activeThemeId,
      colorScheme: initialColorScheme,
      locale: initialLocale,
      renderMode: deps.bootstrap.renderMode,
      appearance: null,
      forums: [],
      forumsLoaded: false,
      unreadNotifications: 0,
      unreadDms: 0,
      toasts: [],
    };
  }

  getState = (): AppState => this.state;

  subscribe = (listener: StoreListener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setState(updater: Partial<AppState> | ((prev: AppState) => AppState)): void {
    const next =
      typeof updater === 'function' ? updater(this.state) : { ...this.state, ...updater };
    if (next === this.state) {
      return;
    }
    this.state = next;
    for (const listener of this.listeners) {
      listener();
    }
  }

  syncRouteFromUrl(url: string): void {
    this.setState({ route: parseAppRoute(url) });
  }

  navigate(path: string): void {
    if (typeof window !== 'undefined' && window.history) {
      window.history.pushState(null, '', path);
    }
    this.setState({ route: parseAppRoute(path) });
  }

  pushToast(kind: AppToast['kind'], message: string, durationMs = 2000): number {
    const id = this.nextToastId++;
    this.setState((prev) => ({
      ...prev,
      toasts: [...prev.toasts, { id, kind, message }],
    }));
    if (durationMs > 0) {
      const timer = setTimeout(() => {
        this.dismissToast(id);
      }, durationMs);
      this.toastTimers.set(id, timer);
    }
    return id;
  }

  dismissToast(id: number): void {
    const timer = this.toastTimers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.toastTimers.delete(id);
    }
    this.setState((prev) => ({
      ...prev,
      toasts: prev.toasts.filter((t) => t.id !== id),
    }));
  }

  async hydrateSession(): Promise<void> {
    this.setState({ authLoading: true });
    try {
      const auth = await this.api.getMe();
      this.setState({ auth, authLoading: false });
      if (auth.authenticated) {
        await Promise.all([this.refreshUnreadCounts(), this.loadAppearance()]);
      } else {
        this.setState({ unreadNotifications: 0, unreadDms: 0, appearance: null });
      }
    } catch {
      this.setState({ auth: null, authLoading: false, unreadNotifications: 0, unreadDms: 0 });
    }
  }

  t(key: MessageKey, params?: TranslationParams): string {
    return createTranslator(this.state.locale)(key, params);
  }

  async login(input: {
    readonly identifier: string;
    readonly password: string;
    readonly secques?: { readonly questionId: number; readonly answer: string };
  }): Promise<void> {
    await this.api.login(input);
    this.queries.clear();
    await this.hydrateSession();
    void this.loadForums(true).catch(() => {});
    this.pushToast('success', this.t('toast.signedIn'));
  }

  async logout(): Promise<void> {
    await this.api.logout();
    this.api.setCsrfToken('');
    this.queries.clear();
    this.setState({
      auth: {
        authenticated: false,
        userId: null,
        username: null,
        displayName: null,
        roleSlugs: ['guest'],
        csrfToken: '',
      },
      forums: [],
      forumsLoaded: false,
      unreadNotifications: 0,
      unreadDms: 0,
      appearance: null,
    });
    void this.loadForums(true).catch(() => {});
    this.pushToast('info', this.t('toast.signedOut'));
  }

  async loadForums(force = false): Promise<readonly ThemeForumNode[]> {
    if (this.state.forumsLoaded && !force) {
      return this.state.forums;
    }
    const forums = await this.api.listForums();
    this.setState({ forums, forumsLoaded: true });
    return forums;
  }

  async refreshUnreadCounts(): Promise<void> {
    if (!this.state.auth?.authenticated) {
      return;
    }
    const [notifRes, dmRes] = await Promise.allSettled([
      this.api.listNotifications(true, 1),
      this.api.listDmConversations(1),
    ]);
    const unreadNotifications =
      notifRes.status === 'fulfilled' ? notifRes.value.unreadCount : this.state.unreadNotifications;
    const unreadDms =
      dmRes.status === 'fulfilled'
        ? dmRes.value.items.reduce((sum, conv) => sum + conv.unreadCount, 0)
        : this.state.unreadDms;
    this.setState({ unreadNotifications, unreadDms });
  }

  async loadAppearance(): Promise<void> {
    if (!this.state.auth?.authenticated) {
      return;
    }
    try {
      const appearance = await this.api.getAppearance();
      const nextScheme = appearance.colorScheme ?? this.state.colorScheme;
      this.applyColorSchemeToDom(nextScheme);
      this.setState({ appearance, colorScheme: nextScheme });
    } catch {
      // Appearance endpoint is optional when ThemeStore is not mounted
    }
  }

  async setColorScheme(colorScheme: string): Promise<void> {
    if (!/^[a-z0-9-]+$/i.test(colorScheme)) {
      return;
    }
    this.applyColorSchemeToDom(colorScheme);
    this.setState({ colorScheme });
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem('moiradi:color-scheme', colorScheme);
      }
    } catch {
      // Ignore storage errors
    }
    if (this.state.auth?.authenticated) {
      try {
        const updated = await this.api.updateAppearance({ colorScheme });
        this.setState({ appearance: updated });
      } catch {
        // Keep local toggle responsive even if persistence is unavailable
      }
    }
  }

  setLocale(locale: string, persistUserPref = true): void {
    const resolved = resolveLocale(locale);
    this.api.setLocale(resolved);
    this.setState({ locale: resolved });
    if (typeof document !== 'undefined') {
      document.documentElement.lang = resolved;
    }
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        if (persistUserPref) {
          window.localStorage.setItem('moiradi:locale', resolved);
        } else {
          window.localStorage.removeItem('moiradi:locale');
        }
      }
    } catch {
      // Ignore storage errors
    }
  }

  setSiteName(siteName: string): void {
    const trimmed = siteName.trim();
    if (!trimmed) return;
    this.setState({ siteName: trimmed });
    if (typeof document !== 'undefined') {
      document.title = trimmed;
    }
  }

  private applyColorSchemeToDom(colorScheme: string): void {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-color-scheme', colorScheme);
    }
  }
}
