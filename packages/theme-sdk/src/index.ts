import { type ContentFormat, type RenderMode, ThemeEngineSchema } from '@moiradi/shared';
import { z } from 'zod';

export type { ContentFormat, RenderMode };

export const ThemeColorSchemeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  previewColor: z.string().optional(),
  stylesheet: z.string().optional(),
});
export type ThemeColorScheme = z.infer<typeof ThemeColorSchemeSchema>;

export const ThemeManifestSchema = z.object({
  id: z
    .string()
    .min(1)
    .regex(/^[a-z0-9-]+$/, 'Theme ID must be lowercase alphanumeric with hyphens'),
  name: z.string().min(1),
  version: z.string().min(1),
  author: z.string().min(1),
  engine: ThemeEngineSchema,
  supportsDesktop: z.boolean().default(true),
  supportsMobile: z.boolean().default(true),
  colorSchemes: z.array(ThemeColorSchemeSchema).default([]),
});
export type ThemeManifest = z.infer<typeof ThemeManifestSchema>;

export type CoreThemeSlotName =
  | 'header.actions'
  | 'forum.top'
  | 'thread.above_posts'
  | 'thread.below_post'
  | 'composer.toolbar'
  | 'login.providers'
  | 'footer';

export type PluginThemeSlotName = `plugin:${string}:${string}`;
export type ThemeSlotName = CoreThemeSlotName | PluginThemeSlotName;

export function pluginSlotName(pluginId: string, slot: string): PluginThemeSlotName {
  return `plugin:${pluginId}:${slot}`;
}

export type ThemeRouteName =
  | 'home'
  | 'forum'
  | 'thread'
  | 'composer'
  | 'login'
  | 'register'
  | 'password_reset'
  | 'verify_email'
  | 'notifications'
  | 'messages'
  | 'settings'
  | 'search'
  | 'admin'
  | 'guide'
  | 'bookmarks'
  | 'profile'
  | 'tag'
  | 'mod'
  | 'plugin_page';

export interface ThemePackAssetManifest {
  readonly themeId: string;
  readonly contentHash: string;
  readonly entryUrl: string;
  readonly cssUrls: readonly string[];
}

export interface ThemeAuthView {
  readonly authenticated: boolean;
  readonly userId: number | null;
  readonly username: string | null;
  readonly displayName: string | null;
  readonly roleSlugs: readonly string[];
  readonly csrfToken: string;
}

export interface ThemeForumNode {
  readonly id: number;
  readonly parentId: number | null;
  readonly isCategory: boolean;
  readonly name: string;
  readonly slug: string;
  readonly description: string | null;
  readonly visibility?: 'public' | 'unlisted' | 'private' | 'archived';
  readonly displayOrder?: number;
  readonly threadsCount: number;
  readonly postsCount: number;
  readonly todayPostsCount: number;
  readonly children: readonly ThemeForumNode[];
}

export interface ThemeAuthorSummary {
  readonly id: number;
  readonly username: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly roleSlugs: readonly string[];
  readonly signatureRaw?: string | null;
}

export interface ThemeThreadSummary {
  readonly id: number;
  readonly forumId: number;
  readonly authorId: number | null;
  readonly author?: ThemeAuthorSummary | null;
  readonly subject: string;
  readonly status?: 'published' | 'pending_review' | 'draft' | 'hidden' | 'deleted';
  readonly pinScope: 'none' | 'forum' | 'category' | 'global';
  readonly isFeatured: boolean;
  readonly isLocked: boolean;
  readonly viewsCount: number;
  readonly repliesCount: number;
  readonly lastPostAt: string;
}

export interface ThemeRenderedPost {
  readonly id: number;
  readonly threadId: number;
  readonly authorId: number | null;
  readonly author?: ThemeAuthorSummary | null;
  readonly isFirst: boolean;
  readonly position: number;
  readonly subject: string;
  readonly contentRaw: string;
  readonly contentFormat: ContentFormat;
  readonly html: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export {
  createTranslator,
  DEFAULT_LOCALE,
  formatMessage,
  getSupportedLocales,
  negotiateAcceptLanguage,
  registerLocale,
  registerLocaleMessages,
  resolveLocale,
  SUPPORTED_LOCALES,
  unregisterLocale,
  type BuiltInLocaleCode,
  type LocaleCode,
  type LocaleDescriptor,
  type MessageKey,
  type ScopedLocaleCatalogs,
  type TranslationParams,
  type Translator,
} from '@moiradi/shared';

export interface ThemeBootstrapData {
  readonly siteName: string;
  readonly renderMode: RenderMode;
  readonly activeThemeId: string;
  readonly colorScheme: string;
  readonly locale?: string;
  readonly apiBaseUrl: string;
  readonly slots?: readonly ClientSlotRegistration[];
}

export interface ClientSlotRegistration {
  readonly pluginId: string;
  readonly slotName: ThemeSlotName;
  readonly kind: 'native-esm' | 'legacy-html';
  readonly moduleUrl?: string;
  readonly html?: string;
}

export interface ThemeComponentMap {
  readonly [key: string]: unknown;
}

export interface ThemePagesMap {
  readonly home?: unknown;
  readonly forum?: unknown;
  readonly thread?: unknown;
  readonly composer?: unknown;
  readonly login?: unknown;
  readonly register?: unknown;
  readonly passwordReset?: unknown;
  readonly verifyEmail?: unknown;
  readonly notifications?: unknown;
  readonly messages?: unknown;
  readonly settings?: unknown;
  readonly search?: unknown;
  readonly admin?: unknown;
  readonly guide?: unknown;
  readonly bookmarks?: unknown;
  readonly profile?: unknown;
  readonly tag?: unknown;
  readonly mod?: unknown;
  readonly notFound?: unknown;
  readonly [key: string]: unknown;
}

export interface ThemeToast {
  readonly id: number;
  readonly kind: 'info' | 'success' | 'error';
  readonly message: string;
}

export interface ThemePagination {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export interface ThemeThreadTag {
  readonly id: number;
  readonly slug?: string;
  readonly name: string;
  readonly forumId?: number | null;
  readonly color: string;
}

export interface ThemeAnnouncementItem {
  readonly id: number;
  readonly title: string;
  readonly content: string;
  readonly scopeForumIds: readonly number[];
  readonly startsAt: string;
  readonly endsAt: string | null;
  readonly createdAt: string;
}

export interface ThemeReportItem {
  readonly id: number;
  readonly reporterId: number;
  readonly reporterName?: string | null;
  readonly targetType: 'thread' | 'post' | 'user';
  readonly targetId: number;
  readonly threadId?: number | null;
  readonly targetTitle?: string | null;
  readonly targetExcerpt?: string | null;
  readonly reason: string;
  readonly status: 'open' | 'resolved' | 'dismissed';
  readonly resolvedBy: number | null;
  readonly resolutionNote: string;
  readonly createdAt: string;
  readonly resolvedAt: string | null;
}

export interface ThemeContentFilterItem {
  readonly id: number;
  readonly pattern: string;
  readonly matchType: 'literal' | 'regex';
  readonly action: 'replace' | 'moderate' | 'block';
  readonly replacement: string;
  readonly isEnabled: boolean;
  readonly createdAt: string;
}

export interface ThemePostEntry {
  readonly post: ThemeRenderedPost;
  readonly html: string;
}

export interface ThemeNavItem {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  readonly pluginId: string;
}

export interface ThemeLayoutProps<TNode = unknown> {
  readonly siteName: string;
  readonly activeRoute: ThemeRouteName | 'not_found';
  readonly pluginNavItems?: readonly ThemeNavItem[];
  readonly auth: ThemeAuthView | null;
  readonly authLoading: boolean;
  readonly colorScheme: string;
  readonly locale?: string;
  readonly unreadNotifications: number;
  readonly unreadDms: number;
  readonly toasts: readonly ThemeToast[];
  readonly onNavigate: (path: string) => void;
  readonly onToggleColorScheme: () => void;
  readonly onChangeLocale?: (locale: string) => void;
  readonly onLogout: () => void;
  readonly onDismissToast: (id: number) => void;
  readonly renderSlot: (name: ThemeSlotName) => TNode;
  readonly children: TNode;
}

export interface HomePageProps<TNode = unknown> {
  readonly forums: readonly ThemeForumNode[];
  readonly announcements?: readonly ThemeAnnouncementItem[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly onNavigate: (path: string) => void;
  readonly onRetry: () => void;
  readonly renderSlot: (name: ThemeSlotName) => TNode;
}

export interface ForumPageProps<TNode = unknown> {
  readonly forumId: number;
  readonly forum: ThemeForumNode | null;
  readonly parentForum: ThemeForumNode | null;
  readonly announcements?: readonly ThemeAnnouncementItem[];
  readonly threads: readonly ThemeThreadSummary[];
  readonly pagination: ThemePagination;
  readonly loading: boolean;
  readonly error: string | null;
  readonly canCreateThread: boolean;
  readonly onNavigate: (path: string) => void;
  readonly onPageChange: (page: number) => void;
  readonly onRetry: () => void;
  readonly renderSlot: (name: ThemeSlotName) => TNode;
}

export interface ThemeUploadedAttachment {
  readonly id: number;
  readonly filename: string;
  readonly downloadUrl: string;
}

export interface ComposerSubmitInput {
  readonly subject?: string;
  readonly contentRaw: string;
  readonly contentFormat: ContentFormat;
}

export interface ComposerWidgetProps<TNode = unknown> {
  readonly mode: 'thread' | 'reply';
  readonly initialSubject?: string;
  readonly initialContent?: string;
  readonly initialFormat?: ContentFormat;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly onSubmit: (input: ComposerSubmitInput) => Promise<void> | void;
  readonly onPreview: (contentRaw: string, format: ContentFormat) => Promise<string>;
  readonly onConvertBbcode?: (contentRaw: string) => Promise<string>;
  readonly onUploadAttachment?: (file: {
    readonly filename: string;
    readonly contentBase64: string;
  }) => Promise<ThemeUploadedAttachment>;
  readonly onDeleteAttachment?: (attachmentId: number) => Promise<void>;
  readonly onCancel?: () => void;
  readonly renderSlot: (name: ThemeSlotName) => TNode;
}

export interface ComposerPageProps<TNode = unknown> {
  readonly forumId: number;
  readonly forum: ThemeForumNode | null;
  readonly parentForum: ThemeForumNode | null;
  readonly availableTags?: readonly ThemeThreadTag[];
  readonly canCreateThread: boolean;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly onNavigate: (path: string) => void;
  readonly onSubmit: (input: {
    readonly subject: string;
    readonly contentRaw: string;
    readonly contentFormat: ContentFormat;
    readonly tagIds?: readonly number[];
  }) => Promise<void> | void;
  readonly onPreview: (contentRaw: string, format: ContentFormat) => Promise<string>;
  readonly onConvertBbcode: (contentRaw: string) => Promise<string>;
  readonly onUploadAttachment: (file: {
    readonly filename: string;
    readonly contentBase64: string;
  }) => Promise<ThemeUploadedAttachment>;
  readonly onDeleteAttachment?: (attachmentId: number) => Promise<void>;
  readonly renderSlot: (name: ThemeSlotName) => TNode;
}

export interface ThreadPageProps<TNode = unknown> {
  readonly threadId: number;
  readonly thread: ThemeThreadSummary | null;
  readonly forum: ThemeForumNode | null;
  readonly tags: readonly ThemeThreadTag[];
  readonly posts: readonly ThemePostEntry[];
  readonly pagination: ThemePagination;
  readonly loading: boolean;
  readonly error: string | null;
  readonly bookmarked: boolean;
  readonly likedPostIds: ReadonlySet<number>;
  readonly canInteract: boolean;
  readonly currentUserId?: number | null;
  readonly isModerator?: boolean;
  readonly replySubmitting?: boolean;
  readonly replyError?: string | null;
  readonly onNavigate: (path: string) => void;
  readonly onPageChange: (page: number) => void;
  readonly onToggleBookmark: () => void;
  readonly onToggleReaction: (postId: number, reaction: string) => void;
  readonly onEditPost?: (postId: number, contentRaw: string) => Promise<void> | void;
  readonly onDeletePost?: (postId: number) => Promise<void> | void;
  readonly onReportPost?: (postId: number, reason: string) => Promise<void> | void;
  readonly onModerateThread?: (input: {
    readonly pinScope?: 'none' | 'forum' | 'category' | 'global';
    readonly isFeatured?: boolean;
    readonly isLocked?: boolean;
  }) => Promise<void> | void;
  readonly onApproveThread?: () => Promise<void> | void;
  readonly onDeleteThread?: () => Promise<void> | void;
  readonly onSubmitReply?: (input: {
    readonly contentRaw: string;
    readonly contentFormat: ContentFormat;
  }) => Promise<void> | void;
  readonly onPreviewContent?: (contentRaw: string, format: ContentFormat) => Promise<string>;
  readonly onConvertBbcode?: (contentRaw: string) => Promise<string>;
  readonly onUploadAttachment?: (file: {
    readonly filename: string;
    readonly contentBase64: string;
  }) => Promise<ThemeUploadedAttachment>;
  readonly onDeleteAttachment?: (attachmentId: number) => Promise<void>;
  readonly onRetry: () => void;
  readonly renderSlot: (name: ThemeSlotName) => TNode;
}

export interface NotFoundPageProps {
  readonly path: string;
  readonly onNavigate: (path: string) => void;
}

export interface ThemeNotificationItem {
  readonly id: number;
  readonly type: string;
  readonly title: string;
  readonly body: string;
  readonly readAt: string | null;
  readonly createdAt: string;
}

export interface ThemeDmConversation {
  readonly id: number;
  readonly type: 'direct' | 'group';
  readonly subject: string;
  readonly unreadCount: number;
  readonly lastMessageAt: string;
}

export interface ThemeDmMessage {
  readonly id: number;
  readonly senderId: number;
  readonly body: string;
  readonly createdAt: string;
}

export interface ThemeCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly engine: string;
  readonly supportsDesktop: boolean;
  readonly supportsMobile: boolean;
  readonly colorSchemes: readonly ThemeColorScheme[];
}

export interface ThemeAppearancePreferences {
  readonly desktopThemeId: string | null;
  readonly mobileThemeId: string | null;
  readonly colorScheme: string | null;
  readonly renderMode: 'site-default' | RenderMode;
}

export interface LoginPageProps<TNode = unknown> {
  readonly siteName: string;
  readonly authenticated: boolean;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly requiresSecques: boolean;
  readonly onSubmit: (input: {
    readonly identifier: string;
    readonly password: string;
    readonly secques?: { readonly questionId: number; readonly answer: string };
  }) => Promise<void> | void;
  readonly onNavigate: (path: string) => void;
  readonly renderSlot?: (name: ThemeSlotName) => TNode;
}

export interface RegisterPageProps {
  readonly siteName: string;
  readonly authenticated: boolean;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly verificationNotice: string | null;
  readonly onSubmit: (input: {
    readonly username: string;
    readonly email: string;
    readonly password: string;
    readonly displayName?: string;
    readonly captchaToken?: string;
  }) => Promise<void> | void;
  readonly onNavigate: (path: string) => void;
}

export interface PasswordResetPageProps {
  readonly siteName: string;
  readonly initialToken?: string;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly requestSent: boolean;
  readonly devResetToken?: string | null;
  readonly resetCompleted: boolean;
  readonly onRequestReset: (input: {
    readonly identifier: string;
    readonly captchaToken?: string;
  }) => Promise<void> | void;
  readonly onConfirmReset: (input: {
    readonly token: string;
    readonly newPassword: string;
  }) => Promise<void> | void;
  readonly onNavigate: (path: string) => void;
}

export interface VerifyEmailPageProps {
  readonly siteName: string;
  readonly initialToken?: string;
  readonly submitting: boolean;
  readonly verified: boolean;
  readonly error: string | null;
  readonly onVerify: (token: string) => Promise<void> | void;
  readonly onNavigate: (path: string) => void;
}

export interface NotificationsPageProps {
  readonly authenticated: boolean;
  readonly items: readonly ThemeNotificationItem[];
  readonly unreadCount: number;
  readonly unreadOnly: boolean;
  readonly pagination: ThemePagination;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onToggleUnreadOnly: (unreadOnly: boolean) => void;
  readonly onMarkRead: (id: number) => void;
  readonly onMarkAllRead: () => void;
  readonly onPageChange: (page: number) => void;
  readonly onRetry: () => void;
  readonly onNavigate: (path: string) => void;
}

export interface MessagesPageProps {
  readonly authenticated: boolean;
  readonly currentUserId: number | null;
  readonly conversations: readonly ThemeDmConversation[];
  readonly activeConversationId: number | null;
  readonly messages: readonly ThemeDmMessage[];
  readonly loadingConversations: boolean;
  readonly loadingMessages: boolean;
  readonly sending: boolean;
  readonly error: string | null;
  readonly onSelectConversation: (conversationId: number) => void;
  readonly onStartDirect: (target: number | string) => Promise<void> | void;
  readonly onSendMessage: (conversationId: number, body: string) => Promise<void> | void;
  readonly onNavigate: (path: string) => void;
}

export type SettingsSection = 'profile' | 'appearance' | 'security' | 'credits' | 'notifications';

export interface ThemeNotificationPrefs {
  readonly onReply: boolean;
  readonly onMention: boolean;
  readonly onDm: boolean;
  readonly onFollow: boolean;
  readonly onSystem: boolean;
}

export interface ThemeUserSession {
  readonly id: string;
  readonly ip: string;
  readonly userAgent: string;
  readonly deviceLabel: string;
  readonly expiresAt: string;
  readonly lastActiveAt: string;
  readonly isCurrent: boolean;
}

export interface ThemeCreditBalance {
  readonly currencyId: number;
  readonly currencyCode: string;
  readonly currencyName: string;
  readonly currencyUnit: string;
  readonly balance: number;
}

export interface ThemeCreditLedgerEntry {
  readonly id: number;
  readonly currencyId: number;
  readonly delta: number;
  readonly balanceAfter: number;
  readonly operation: string;
  readonly reason: string;
  readonly createdAt: string;
}

export interface SettingsPageProps {
  readonly authenticated: boolean;
  readonly section?: SettingsSection;
  readonly availableThemes: readonly ThemeCatalogEntry[];
  readonly activeThemeId: string;
  readonly colorScheme: string;
  readonly appearance: ThemeAppearancePreferences | null;
  readonly profile?: ThemePublicProfile | null;
  readonly notificationPrefs?: ThemeNotificationPrefs | null;
  readonly sessions?: readonly ThemeUserSession[];
  readonly creditsEnabled?: boolean;
  readonly creditBalances?: readonly ThemeCreditBalance[];
  readonly creditLedger?: readonly ThemeCreditLedgerEntry[];
  readonly loadingSection?: boolean;
  readonly saving: boolean;
  readonly error: string | null;
  readonly onSaveAppearance: (prefs: Partial<ThemeAppearancePreferences>) => Promise<void> | void;
  readonly onSaveProfile?: (input: {
    readonly displayName?: string;
    readonly bio?: string | null;
    readonly location?: string | null;
    readonly website?: string | null;
    readonly signatureRaw?: string | null;
  }) => Promise<void> | void;
  readonly onUploadAvatar?: (file: {
    readonly filename: string;
    readonly contentBase64: string;
  }) => Promise<void> | void;
  readonly onRemoveAvatar?: () => Promise<void> | void;
  readonly onChangePassword?: (input: {
    readonly currentPassword: string;
    readonly newPassword: string;
  }) => Promise<boolean> | boolean;
  readonly onRevokeSession?: (sessionId: string) => Promise<void> | void;
  readonly onSaveNotificationPrefs?: (
    prefs: Partial<ThemeNotificationPrefs>,
  ) => Promise<void> | void;
  readonly onNavigate: (path: string) => void;
}

export interface ThemeSearchHit {
  readonly threadId: number;
  readonly forumId: number;
  readonly authorId: number | null;
  readonly subject: string;
  readonly snippet: string;
  readonly repliesCount: number;
  readonly viewsCount: number;
  readonly lastPostAt: string;
}

export interface SearchPageProps {
  readonly query: string;
  readonly items: readonly ThemeSearchHit[];
  readonly pagination: ThemePagination;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onSearch: (query: string) => void;
  readonly onPageChange: (page: number) => void;
  readonly onNavigate: (path: string) => void;
}

export interface ThemeAdminThemeItem {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly engine: string;
  readonly status: 'staged' | 'active' | 'disabled';
  readonly contentHash: string;
}

export interface ThemeAdminCheckpoint {
  readonly id: string;
  readonly createdAt: string;
}

export interface ThemeAdminPluginSettingField {
  readonly key: string;
  readonly kind: 'string' | 'number' | 'boolean' | 'enum';
  readonly label: string;
  readonly required: boolean;
  readonly secret?: boolean;
  readonly defaultValue?: unknown;
  readonly min?: number;
  readonly max?: number;
  readonly options?: readonly string[];
}

export interface ThemeAdminPluginItem {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly ring: number;
  readonly state: string;
  readonly canToggle?: boolean;
  readonly settings?: Readonly<Record<string, unknown>>;
  readonly settingsFields?: readonly ThemeAdminPluginSettingField[];
}

export interface ThemeAdminSettingItem {
  readonly key: string;
  readonly valueJson: unknown;
  readonly updatedAt: string;
}

export interface ThemeAdminAuditItem {
  readonly id: number;
  readonly actorUserId: number | null;
  readonly actorUsername?: string | null;
  readonly targetUsername?: string | null;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string;
  readonly metadataJson?: Record<string, unknown>;
  readonly createdAt: string;
}

export type AdminSection =
  | 'dashboard'
  | 'boards'
  | 'tags'
  | 'announcements'
  | 'moderation'
  | 'users'
  | 'settings'
  | 'themes'
  | 'plugins'
  | 'audit'
  | 'diagnostics';

export interface ThemeAdminUserItem {
  readonly id: number;
  readonly username: string;
  readonly email: string | null;
  readonly status: 'active' | 'pending' | 'suspended' | 'banned' | 'deleted';
  readonly roleSlugs?: readonly string[];
  readonly createdAt: string;
}

export interface ThemeAdminPageviewPoint {
  readonly date: string;
  readonly loggedIn: number;
  readonly anonymous: number;
  readonly crawlers: number;
}

export interface ThemeAdminDailyActivityPoint {
  readonly date: string;
  readonly newUsers: number;
  readonly newTopics: number;
  readonly newPosts: number;
}

export interface ThemeAdminActivityRow {
  readonly today: number;
  readonly last7d: number;
  readonly last30d: number;
  readonly total: number;
}

export interface ThemeAdminTopSearchItem {
  readonly term: string;
  readonly searches: number;
  readonly uniqueUsers: number;
}

export interface ThemeAdminCommunityHealth {
  readonly dau: number;
  readonly mau: number;
  readonly unansweredTopics: number;
  readonly uploadsCount: number;
  readonly uploadsBytes: number;
}

export interface ThemeAdminDashboardStats {
  readonly days: number;
  readonly pageviews: readonly ThemeAdminPageviewPoint[];
  readonly daily: readonly ThemeAdminDailyActivityPoint[];
  readonly metrics: {
    readonly pageviews: ThemeAdminActivityRow;
    readonly newUsers: ThemeAdminActivityRow;
    readonly newTopics: ThemeAdminActivityRow;
    readonly newPosts: ThemeAdminActivityRow;
  };
  readonly memberBreakdown: {
    readonly admins: number;
    readonly moderators: number;
    readonly active: number;
    readonly suspended: number;
    readonly banned: number;
  };
  readonly topSearches?: readonly ThemeAdminTopSearchItem[];
  readonly communityHealth?: ThemeAdminCommunityHealth;
}

export interface ThemeAdminFeatureReadiness {
  readonly id: string;
  readonly label: string;
  readonly ready: boolean;
  readonly pluginId: string;
  readonly reason: string | null;
}

export interface ThemeAdminPluginDiagnostic {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly ring: number;
  readonly state: string;
  readonly bootDurationMs: number | null;
  readonly providedServices: readonly string[];
  readonly warnings: readonly string[];
  readonly errors: readonly string[];
}

export interface ThemeAdminDiagnostics {
  readonly status: 'healthy' | 'degraded';
  readonly themesCount: number;
  readonly features: readonly ThemeAdminFeatureReadiness[];
  readonly kernel: {
    readonly startedAt: string | null;
    readonly uptimeSeconds: number;
    readonly plugins: readonly ThemeAdminPluginDiagnostic[];
    readonly services: readonly { readonly token: string; readonly ownerPluginId: string }[];
    readonly hooks: readonly {
      readonly hookName: string;
      readonly owners: readonly { readonly pluginId: string; readonly priority: number }[];
    }[];
    readonly events: readonly {
      readonly eventName: string;
      readonly listenerPluginIds: readonly string[];
    }[];
    readonly slots: readonly {
      readonly slotName: string;
      readonly owners: readonly { readonly pluginId: string }[];
    }[];
  };
}

export interface AdminPageProps {
  readonly isAdmin: boolean;
  readonly currentUserId?: number | null;
  readonly section?: AdminSection;
  readonly loading: boolean;
  readonly error: string | null;
  readonly forums?: readonly ThemeForumNode[];
  readonly tags?: readonly ThemeThreadTag[];
  readonly announcements?: readonly ThemeAnnouncementItem[];
  readonly reports?: readonly ThemeReportItem[];
  readonly pendingThreads?: readonly ThemeThreadSummary[];
  readonly deletedThreads?: readonly ThemeThreadSummary[];
  readonly filters?: readonly ThemeContentFilterItem[];
  readonly users?: readonly ThemeAdminUserItem[];
  readonly themes: readonly ThemeAdminThemeItem[];
  readonly checkpoints: readonly ThemeAdminCheckpoint[];
  readonly plugins: readonly ThemeAdminPluginItem[];
  readonly settings: readonly ThemeAdminSettingItem[];
  readonly auditLogs: readonly ThemeAdminAuditItem[];
  readonly dashboardStats?: ThemeAdminDashboardStats | null;
  readonly diagnostics?: ThemeAdminDiagnostics | null;
  readonly onLoadDashboardStats?: (days: number) => Promise<void> | void;
  readonly onRefreshDiagnostics?: () => Promise<void> | void;
  readonly onActivateTheme: (themeId: string) => Promise<void> | void;
  readonly onCreateCheckpoint: () => Promise<void> | void;
  readonly onRollbackCheckpoint: (checkpointId: string) => Promise<void> | void;
  readonly onUpdateSetting: (key: string, value: unknown) => Promise<void> | void;
  readonly onUpdateSettings?: (
    updates: readonly { readonly key: string; readonly value: unknown }[],
  ) => Promise<void> | void;
  readonly onCreateForum?: (input: {
    readonly parentId: number | null;
    readonly isCategory: boolean;
    readonly name: string;
    readonly slug: string;
    readonly description: string | null;
    readonly visibility: 'public' | 'unlisted' | 'private' | 'archived';
  }) => Promise<void> | void;
  readonly onUpdateForum?: (
    forumId: number,
    patch: {
      readonly parentId?: number | null;
      readonly isCategory?: boolean;
      readonly name?: string;
      readonly slug?: string;
      readonly description?: string | null;
      readonly visibility?: 'public' | 'unlisted' | 'private' | 'archived';
      readonly displayOrder?: number;
    },
  ) => Promise<void> | void;
  readonly onCreateTag?: (input: {
    readonly name: string;
    readonly slug: string;
    readonly forumId: number | null;
    readonly color: string;
  }) => Promise<void> | void;
  readonly onUpdateTag?: (
    id: number,
    patch: {
      readonly name?: string;
      readonly slug?: string;
      readonly forumId?: number | null;
      readonly color?: string;
    },
  ) => Promise<void> | void;
  readonly onDeleteTag?: (id: number) => Promise<void> | void;
  readonly onCreateAnnouncement?: (input: {
    readonly title: string;
    readonly content: string;
  }) => Promise<void> | void;
  readonly onUpdateAnnouncement?: (
    id: number,
    patch: {
      readonly title?: string;
      readonly content?: string;
    },
  ) => Promise<void> | void;
  readonly onDeleteAnnouncement?: (id: number) => Promise<void> | void;
  readonly onResolveReport?: (
    reportId: number,
    status: 'resolved' | 'dismissed',
    resolutionNote: string,
  ) => Promise<void> | void;
  readonly onApproveThread?: (threadId: number) => Promise<void> | void;
  readonly onRejectThread?: (threadId: number) => Promise<void> | void;
  readonly onRestoreThread?: (threadId: number) => Promise<void> | void;
  readonly onCreateFilter?: (input: {
    readonly pattern: string;
    readonly matchType: 'literal' | 'regex';
    readonly action: 'replace' | 'moderate' | 'block';
    readonly replacement: string;
  }) => Promise<void> | void;
  readonly onUpdateFilter?: (
    id: number,
    patch: {
      readonly pattern?: string;
      readonly matchType?: 'literal' | 'regex';
      readonly action?: 'replace' | 'moderate' | 'block';
      readonly replacement?: string;
      readonly isEnabled?: boolean;
    },
  ) => Promise<void> | void;
  readonly onToggleFilter?: (id: number, isEnabled: boolean) => Promise<void> | void;
  readonly onDeleteFilter?: (id: number) => Promise<void> | void;
  readonly onSearchUsers?: (query: string, status?: string) => Promise<void> | void;
  readonly onUpdateUserStatus?: (
    userId: number,
    status: 'active' | 'suspended' | 'banned',
  ) => Promise<void> | void;
  readonly onSetUserRole?: (
    userId: number,
    roleSlug: 'admin' | 'moderator' | 'member',
  ) => Promise<void> | void;
  readonly onFilterAudit?: (action: string, targetType: string) => Promise<void> | void;
  readonly onTogglePlugin?: (pluginId: string, enable: boolean) => Promise<void> | void;
  readonly onUpdatePluginSettings?: (
    pluginId: string,
    settings: Readonly<Record<string, unknown>>,
  ) => Promise<void> | void;
  readonly onNavigate: (path: string) => void;
}

export interface ThemePublicProfile {
  readonly id: number;
  readonly username: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly bio: string | null;
  readonly location: string | null;
  readonly website: string | null;
  readonly signatureRaw: string | null;
  readonly roleSlugs: readonly string[];
  readonly threadsCount: number;
  readonly postsCount: number;
  readonly followersCount: number;
  readonly followingCount: number;
  readonly createdAt: string;
}

export interface GuidePageProps {
  readonly tab: 'latest' | 'hot' | 'featured';
  readonly threads: readonly ThemeThreadSummary[];
  readonly pagination: ThemePagination;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onTabChange: (tab: 'latest' | 'hot' | 'featured') => void;
  readonly onPageChange: (page: number) => void;
  readonly onNavigate: (path: string) => void;
}

export interface BookmarksPageProps {
  readonly authenticated: boolean;
  readonly threads: readonly ThemeThreadSummary[];
  readonly pagination: ThemePagination;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onRemoveBookmark: (threadId: number) => Promise<void> | void;
  readonly onPageChange: (page: number) => void;
  readonly onNavigate: (path: string) => void;
}

export interface ProfilePageProps {
  readonly username: string;
  readonly profile: ThemePublicProfile | null;
  readonly threads: readonly ThemeThreadSummary[];
  readonly pagination: ThemePagination;
  readonly loading: boolean;
  readonly error: string | null;
  readonly isSelf: boolean;
  readonly canInteract: boolean;
  readonly isFollowing: boolean;
  readonly isBlocked: boolean;
  readonly onToggleFollow: () => Promise<void> | void;
  readonly onToggleBlock: () => Promise<void> | void;
  readonly onStartDm: (targetUserId: number) => Promise<void> | void;
  readonly onPageChange: (page: number) => void;
  readonly onNavigate: (path: string) => void;
}

export interface TagPageProps {
  readonly slug: string;
  readonly tag: ThemeThreadTag | null;
  readonly allTags?: readonly ThemeThreadTag[];
  readonly threads: readonly ThemeThreadSummary[];
  readonly pagination: ThemePagination;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onPageChange: (page: number) => void;
  readonly onNavigate: (path: string) => void;
}

export interface ModQueuePageProps {
  readonly isModerator: boolean;
  readonly tab: 'reports' | 'pending' | 'recycle' | 'manage';
  readonly loading: boolean;
  readonly error: string | null;
  readonly reports: readonly ThemeReportItem[];
  readonly reportFilter: 'open' | 'resolved' | 'dismissed';
  readonly pendingThreads: readonly ThemeThreadSummary[];
  readonly deletedThreads: readonly ThemeThreadSummary[];
  readonly announcements: readonly ThemeAnnouncementItem[];
  readonly filters: readonly ThemeContentFilterItem[];
  readonly onTabChange: (tab: 'reports' | 'pending' | 'recycle' | 'manage') => void;
  readonly onReportFilterChange: (status: 'open' | 'resolved' | 'dismissed') => void;
  readonly onResolveReport: (
    reportId: number,
    status: 'resolved' | 'dismissed',
    resolutionNote: string,
  ) => Promise<void> | void;
  readonly onApproveThread: (threadId: number) => Promise<void> | void;
  readonly onRejectThread?: (threadId: number) => Promise<void> | void;
  readonly onRestoreThread: (threadId: number) => Promise<void> | void;
  readonly onCreateAnnouncement: (input: {
    readonly title: string;
    readonly content: string;
  }) => Promise<void> | void;
  readonly onDeleteAnnouncement: (id: number) => Promise<void> | void;
  readonly onCreateFilter: (input: {
    readonly pattern: string;
    readonly matchType: 'literal' | 'regex';
    readonly action: 'replace' | 'moderate' | 'block';
    readonly replacement: string;
  }) => Promise<void> | void;
  readonly onToggleFilter: (id: number, isEnabled: boolean) => Promise<void> | void;
  readonly onDeleteFilter: (id: number) => Promise<void> | void;
  readonly onNavigate: (path: string) => void;
}

export interface ThemeDefinition {
  readonly manifest: ThemeManifest;
  /** Optional parent theme ID (defaults to 'default-native'). */
  readonly extends?: string;
  readonly Layout?: unknown;
  readonly layouts?: ThemeComponentMap;
  readonly pages?: ThemePagesMap;
  readonly components?: ThemeComponentMap;
}

export function defineTheme(definition: ThemeDefinition): ThemeDefinition {
  ThemeManifestSchema.parse(definition.manifest);
  return definition;
}
