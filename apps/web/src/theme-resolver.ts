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
  ThemeDefinition,
  ThemeForumNode,
  ThemeLayoutProps,
  ThreadPageProps,
  VerifyEmailPageProps,
} from '@moiradi/theme-sdk';
import type { ComponentType, ReactNode } from 'react';

export interface ForumLookupResult {
  readonly forum: ThemeForumNode | null;
  readonly parentForum: ThemeForumNode | null;
}

export function findForumById(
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

export interface ResolvedThemeComponents {
  readonly LayoutComponent: ComponentType<ThemeLayoutProps<ReactNode>>;
  readonly HomeComponent: ComponentType<HomePageProps<ReactNode>>;
  readonly ForumComponent: ComponentType<ForumPageProps<ReactNode>>;
  readonly ThreadComponent: ComponentType<ThreadPageProps<ReactNode>>;
  readonly ComposerComponent: ComponentType<ComposerPageProps<ReactNode>>;
  readonly LoginComponent: ComponentType<LoginPageProps>;
  readonly RegisterComponent: ComponentType<RegisterPageProps>;
  readonly PasswordResetComponent: ComponentType<PasswordResetPageProps>;
  readonly VerifyEmailComponent: ComponentType<VerifyEmailPageProps>;
  readonly NotificationsComponent: ComponentType<NotificationsPageProps>;
  readonly MessagesComponent: ComponentType<MessagesPageProps>;
  readonly SettingsComponent: ComponentType<SettingsPageProps>;
  readonly SearchComponent: ComponentType<SearchPageProps>;
  readonly AdminComponent: ComponentType<AdminPageProps>;
  readonly GuideComponent: ComponentType<GuidePageProps>;
  readonly BookmarksComponent: ComponentType<BookmarksPageProps>;
  readonly ProfileComponent: ComponentType<ProfilePageProps>;
  readonly TagComponent: ComponentType<TagPageProps>;
  readonly ModQueueComponent: ComponentType<ModQueuePageProps>;
  readonly NotFoundComponent: ComponentType<NotFoundPageProps>;
}

/**
 * Resolves the active Theme Pack's Layout and page components with strict
 * Theme Pack override precedence: any page provided by `activeTheme` overrides
 * `fallbackTheme`, while omitted pages seamlessly fall back to `fallbackTheme`.
 */
export interface AdminErrorReporter {
  report(dedupeKey: string, message: string, isAdmin: boolean): boolean;
}

/**
 * Deduplicates shell/plugin/theme diagnostics and surfaces them as admin-only toasts
 * while keeping non-admin visitors' UI quiet and resilient.
 */
export function createAdminErrorReporter(
  pushToast: (kind: 'error', message: string) => void,
  logWarn: (prefix: string, message: string) => void = (prefix, msg) => console.warn(prefix, msg),
): AdminErrorReporter {
  const seen = new Set<string>();
  return {
    report(dedupeKey: string, message: string, isAdmin: boolean): boolean {
      logWarn('[moiradi:shell]', message);
      if (!isAdmin || seen.has(dedupeKey)) {
        return false;
      }
      seen.add(dedupeKey);
      pushToast('error', message);
      return true;
    },
  };
}

export function resolveThemeComponents(
  activeTheme: ThemeDefinition,
  fallbackTheme: ThemeDefinition,
): ResolvedThemeComponents {
  return {
    LayoutComponent: resolveComponent<ThemeLayoutProps<ReactNode>>(
      activeTheme.Layout,
      fallbackTheme.Layout,
    ),
    HomeComponent: resolveComponent<HomePageProps<ReactNode>>(
      activeTheme.pages?.home,
      fallbackTheme.pages?.home,
    ),
    ForumComponent: resolveComponent<ForumPageProps<ReactNode>>(
      activeTheme.pages?.forum,
      fallbackTheme.pages?.forum,
    ),
    ThreadComponent: resolveComponent<ThreadPageProps<ReactNode>>(
      activeTheme.pages?.thread,
      fallbackTheme.pages?.thread,
    ),
    ComposerComponent: resolveComponent<ComposerPageProps<ReactNode>>(
      activeTheme.pages?.composer,
      fallbackTheme.pages?.composer,
    ),
    LoginComponent: resolveComponent<LoginPageProps>(
      activeTheme.pages?.login,
      fallbackTheme.pages?.login,
    ),
    RegisterComponent: resolveComponent<RegisterPageProps>(
      activeTheme.pages?.register,
      fallbackTheme.pages?.register,
    ),
    PasswordResetComponent: resolveComponent<PasswordResetPageProps>(
      activeTheme.pages?.passwordReset,
      fallbackTheme.pages?.passwordReset,
    ),
    VerifyEmailComponent: resolveComponent<VerifyEmailPageProps>(
      activeTheme.pages?.verifyEmail,
      fallbackTheme.pages?.verifyEmail,
    ),
    NotificationsComponent: resolveComponent<NotificationsPageProps>(
      activeTheme.pages?.notifications,
      fallbackTheme.pages?.notifications,
    ),
    MessagesComponent: resolveComponent<MessagesPageProps>(
      activeTheme.pages?.messages,
      fallbackTheme.pages?.messages,
    ),
    SettingsComponent: resolveComponent<SettingsPageProps>(
      activeTheme.pages?.settings,
      fallbackTheme.pages?.settings,
    ),
    SearchComponent: resolveComponent<SearchPageProps>(
      activeTheme.pages?.search,
      fallbackTheme.pages?.search,
    ),
    AdminComponent: resolveComponent<AdminPageProps>(
      activeTheme.pages?.admin,
      fallbackTheme.pages?.admin,
    ),
    GuideComponent: resolveComponent<GuidePageProps>(
      activeTheme.pages?.guide,
      fallbackTheme.pages?.guide,
    ),
    BookmarksComponent: resolveComponent<BookmarksPageProps>(
      activeTheme.pages?.bookmarks,
      fallbackTheme.pages?.bookmarks,
    ),
    ProfileComponent: resolveComponent<ProfilePageProps>(
      activeTheme.pages?.profile,
      fallbackTheme.pages?.profile,
    ),
    TagComponent: resolveComponent<TagPageProps>(activeTheme.pages?.tag, fallbackTheme.pages?.tag),
    ModQueueComponent: resolveComponent<ModQueuePageProps>(
      activeTheme.pages?.mod,
      fallbackTheme.pages?.mod,
    ),
    NotFoundComponent: resolveComponent<NotFoundPageProps>(
      activeTheme.pages?.notFound,
      fallbackTheme.pages?.notFound,
    ),
  };
}
