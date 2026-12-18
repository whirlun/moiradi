import type {
  ContentFormat,
  PluginPageApiResponse,
  RenderMode,
  SlotsApiResponse,
} from '@moiradi/shared';
import type {
  ThemeAdminAuditItem,
  ThemeAdminCheckpoint,
  ThemeAdminDashboardStats,
  ThemeAdminDiagnostics,
  ThemeAdminPluginItem,
  ThemeAdminSettingItem,
  ThemeAdminThemeItem,
  ThemeAdminUserItem,
  ThemeAnnouncementItem,
  ThemeAuthView,
  ThemeCatalogEntry,
  ThemeContentFilterItem,
  ThemeCreditBalance,
  ThemeCreditLedgerEntry,
  ThemeForumNode,
  ThemeNotificationPrefs,
  ThemePublicProfile,
  ThemeRenderedPost,
  ThemeReportItem,
  ThemeSearchHit,
  ThemeThreadSummary,
  ThemeThreadTag,
  ThemeUserSession,
} from '@moiradi/theme-sdk';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    if (details) {
      this.details = details;
    }
  }
}

export interface PaginatedResponse<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface ApiClientOptions {
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

export interface AppearanceSettings {
  readonly desktopThemeId: string | null;
  readonly mobileThemeId: string | null;
  readonly colorScheme: string | null;
  readonly renderMode: 'site-default' | RenderMode;
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export class MoiradiApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private csrfToken = '';
  private locale: string | null = null;

  constructor(options: ApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? '/api/v1').replace(/\/$/, '');
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  getCsrfToken(): string {
    return this.csrfToken;
  }

  setCsrfToken(token: string): void {
    this.csrfToken = token;
  }

  setLocale(locale: string | null): void {
    this.locale = locale?.trim() || null;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    options?: { readonly skipCsrf?: boolean },
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (this.locale) {
      headers['X-Moiradi-Locale'] = this.locale;
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (MUTATING_METHODS.has(method) && !options?.skipCsrf && this.csrfToken) {
      headers['X-CSRF-Token'] = this.csrfToken;
    }

    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    const text = await res.text();
    let json: { error?: unknown; message?: unknown; details?: unknown } = {};
    if (text) {
      try {
        const parsed = JSON.parse(text) as unknown;
        if (typeof parsed === 'object' && parsed !== null) {
          json = parsed as { error?: unknown; message?: unknown; details?: unknown };
        }
      } catch {
        if (res.ok) {
          throw new ApiClientError(res.status, 'INVALID_JSON', 'Server returned invalid JSON');
        }
      }
    }

    if (!res.ok) {
      const code = typeof json.error === 'string' ? json.error : `HTTP_${res.status}`;
      const message =
        typeof json.message === 'string' ? json.message : `Request failed (${res.status})`;
      const details =
        typeof json.details === 'object' && json.details !== null
          ? (json.details as Record<string, unknown>)
          : undefined;
      throw new ApiClientError(res.status, code, message, details);
    }

    return json as unknown as T;
  }

  async getMe(): Promise<ThemeAuthView> {
    const res = await this.request<{
      readonly authenticated: boolean;
      readonly auth: {
        readonly userId: number | null;
        readonly username: string;
        readonly roleSlugs: readonly string[];
        readonly csrfToken: string;
      };
    }>('GET', '/auth/me');
    this.csrfToken = res.auth.csrfToken ?? '';
    return {
      authenticated: res.authenticated,
      userId: res.auth.userId,
      username: res.auth.username || null,
      displayName: res.auth.username || null,
      roleSlugs: res.auth.roleSlugs,
      csrfToken: this.csrfToken,
    };
  }

  async login(input: {
    readonly identifier: string;
    readonly password: string;
    readonly secques?: { readonly questionId: number; readonly answer: string };
  }): Promise<{ readonly ok: boolean; readonly upgraded: boolean }> {
    const res = await this.request<{ readonly ok: boolean; readonly upgraded: boolean }>(
      'POST',
      '/auth/login',
      input,
      { skipCsrf: true },
    );
    await this.getMe();
    return res;
  }

  async logout(): Promise<void> {
    await this.request('POST', '/auth/logout');
    this.csrfToken = '';
  }

  async listForums(): Promise<readonly ThemeForumNode[]> {
    type WireForumNode =
      | ThemeForumNode
      | {
          readonly forum: Omit<ThemeForumNode, 'children'>;
          readonly children?: readonly WireForumNode[];
        };

    const normalize = (node: WireForumNode): ThemeForumNode => {
      if ('forum' in node) {
        return {
          ...node.forum,
          children: (node.children ?? []).map(normalize),
        };
      }
      return {
        ...node,
        children: (node.children ?? []).map(normalize),
      };
    };

    const res = await this.request<{ readonly forums: readonly WireForumNode[] }>('GET', '/forums');
    return res.forums.map(normalize);
  }

  async listThreads(
    forumId: number,
    page = 1,
    pageSize = 20,
  ): Promise<PaginatedResponse<ThemeThreadSummary>> {
    return this.request('GET', `/forums/${forumId}/threads?page=${page}&pageSize=${pageSize}`);
  }

  async createThread(
    forumId: number,
    input: {
      readonly subject: string;
      readonly contentRaw: string;
      readonly contentFormat?: ContentFormat;
      readonly tagIds?: readonly number[];
    },
  ): Promise<{ readonly thread: ThemeThreadSummary; readonly post: { readonly id: number } }> {
    return this.request('POST', `/forums/${forumId}/threads`, input);
  }

  async getThread(
    threadId: number,
    page = 1,
    pageSize = 20,
    options?: { readonly countView?: boolean },
  ): Promise<{
    readonly thread: ThemeThreadSummary;
    readonly tags: readonly {
      readonly id: number;
      readonly name: string;
      readonly color: string;
    }[];
    readonly posts: PaginatedResponse<{ readonly post: ThemeRenderedPost; readonly html: string }>;
  }> {
    const countViewParam = options?.countView === false ? '&countView=false' : '';
    return this.request(
      'GET',
      `/threads/${threadId}?page=${page}&pageSize=${pageSize}${countViewParam}`,
    );
  }

  async createReply(
    threadId: number,
    input: { readonly contentRaw: string; readonly contentFormat?: ContentFormat },
  ): Promise<{ readonly post: { readonly id: number; readonly position: number } }> {
    return this.request('POST', `/threads/${threadId}/replies`, input);
  }

  async editPost(
    postId: number,
    input: {
      readonly subject?: string;
      readonly contentRaw: string;
      readonly contentFormat?: ContentFormat;
    },
  ): Promise<{ readonly post: { readonly id: number } }> {
    return this.request('PATCH', `/posts/${postId}`, input);
  }

  async deletePost(postId: number): Promise<void> {
    await this.request('DELETE', `/posts/${postId}`);
  }

  async toggleReaction(postId: number, reaction: string): Promise<{ readonly active: boolean }> {
    return this.request('POST', `/posts/${postId}/reactions`, { reaction });
  }

  async toggleBookmark(threadId: number): Promise<{ readonly bookmarked: boolean }> {
    return this.request('POST', `/threads/${threadId}/bookmark`, {});
  }

  async uploadAttachment(input: {
    readonly filename: string;
    readonly contentBase64: string;
    readonly entityType?: string;
    readonly entityId?: number;
  }): Promise<{ readonly attachment: { readonly id: number }; readonly downloadUrl: string }> {
    return this.request('POST', '/attachments', input);
  }

  async deleteAttachment(attachmentId: number): Promise<void> {
    await this.request('DELETE', `/attachments/${attachmentId}`);
  }

  async listNotifications(
    unreadOnly = false,
    page = 1,
  ): Promise<
    PaginatedResponse<{
      readonly id: number;
      readonly type: string;
      readonly title: string;
      readonly body: string;
      readonly readAt: string | null;
      readonly createdAt: string;
    }> & { readonly unreadCount: number }
  > {
    return this.request('GET', `/notifications?unreadOnly=${unreadOnly}&page=${page}`);
  }

  async markNotificationRead(id: number): Promise<void> {
    await this.request('POST', `/notifications/${id}/read`);
  }

  async markAllNotificationsRead(): Promise<void> {
    await this.request('POST', '/notifications/read-all');
  }

  async listDmConversations(page = 1): Promise<
    PaginatedResponse<{
      readonly id: number;
      readonly type: 'direct' | 'group';
      readonly subject: string;
      readonly unreadCount: number;
      readonly lastMessageAt: string;
    }>
  > {
    return this.request('GET', `/dm/conversations?page=${page}`);
  }

  async startDirectDm(
    target: number | string,
  ): Promise<{ readonly conversation: { readonly id: number } }> {
    const trimmed = typeof target === 'string' ? target.trim() : '';
    const payload =
      typeof target === 'number'
        ? { targetUserId: target }
        : /^\d+$/.test(trimmed)
          ? { targetUserId: Number.parseInt(trimmed, 10) }
          : { targetUsername: trimmed.replace(/^@/, '') };
    return this.request('POST', '/dm/conversations/direct', payload);
  }

  async listDmMessages(
    conversationId: number,
    page = 1,
  ): Promise<
    PaginatedResponse<{
      readonly id: number;
      readonly senderId: number;
      readonly body: string;
      readonly createdAt: string;
    }>
  > {
    return this.request('GET', `/dm/conversations/${conversationId}/messages?page=${page}`);
  }

  async sendDmMessage(
    conversationId: number,
    body: string,
  ): Promise<{ readonly message: { readonly id: number } }> {
    return this.request('POST', `/dm/conversations/${conversationId}/messages`, { body });
  }

  async markDmRead(conversationId: number, lastReadMessageId: number): Promise<void> {
    await this.request('POST', `/dm/conversations/${conversationId}/read`, { lastReadMessageId });
  }

  async listThemes(): Promise<readonly ThemeCatalogEntry[]> {
    const res = await this.request<{ readonly themes: readonly ThemeCatalogEntry[] }>(
      'GET',
      '/themes',
    );
    return res.themes;
  }

  async getAppearance(): Promise<AppearanceSettings> {
    return this.request('GET', '/appearance');
  }

  async updateAppearance(prefs: Partial<AppearanceSettings>): Promise<AppearanceSettings> {
    return this.request('PATCH', '/appearance', prefs);
  }

  async previewContent(input: {
    readonly contentRaw: string;
    readonly contentFormat: ContentFormat;
  }): Promise<{ readonly html: string }> {
    return this.request('POST', '/content/preview', input);
  }

  async convertBbcodeToMarkdown(contentRaw: string): Promise<{ readonly markdown: string }> {
    return this.request('POST', '/content/convert', { contentRaw });
  }

  async searchThreads(
    query: string,
    page = 1,
    pageSize = 20,
  ): Promise<PaginatedResponse<ThemeSearchHit> & { readonly query: string }> {
    return this.request(
      'GET',
      `/search?q=${encodeURIComponent(query)}&page=${page}&pageSize=${pageSize}`,
    );
  }

  async adminListThemes(): Promise<{
    readonly themes: readonly ThemeAdminThemeItem[];
    readonly checkpoints: readonly ThemeAdminCheckpoint[];
  }> {
    return this.request('GET', '/admin/themes');
  }

  async adminActivateTheme(themeId: string): Promise<{ readonly ok: boolean }> {
    return this.request('POST', `/admin/themes/${encodeURIComponent(themeId)}/activate`, {});
  }

  async adminCreateThemeCheckpoint(): Promise<{ readonly checkpoint: ThemeAdminCheckpoint }> {
    return this.request('POST', '/admin/themes/checkpoints', {});
  }

  async adminRollbackThemeCheckpoint(checkpointId: string): Promise<{ readonly ok: boolean }> {
    return this.request(
      'POST',
      `/admin/themes/checkpoints/${encodeURIComponent(checkpointId)}/rollback`,
      {},
    );
  }

  async adminListPlugins(): Promise<{
    readonly kernel: { readonly plugins: readonly ThemeAdminPluginItem[] };
  }> {
    return this.request('GET', '/admin/plugins');
  }

  async adminEnablePlugin(pluginId: string): Promise<{
    readonly ok: boolean;
    readonly kernel: { readonly plugins: readonly ThemeAdminPluginItem[] };
  }> {
    return this.request('POST', '/admin/plugins/enable', { pluginId });
  }

  async adminDisablePlugin(pluginId: string): Promise<{
    readonly ok: boolean;
    readonly kernel: { readonly plugins: readonly ThemeAdminPluginItem[] };
  }> {
    return this.request('POST', '/admin/plugins/disable', { pluginId });
  }

  async adminUpdatePluginSettings(
    pluginId: string,
    settings: Readonly<Record<string, unknown>>,
  ): Promise<{
    readonly ok: boolean;
    readonly kernel: { readonly plugins: readonly ThemeAdminPluginItem[] };
  }> {
    return this.request('PATCH', '/admin/plugins/settings', { pluginId, settings });
  }

  async adminListSettings(): Promise<{ readonly settings: readonly ThemeAdminSettingItem[] }> {
    return this.request('GET', '/admin/settings');
  }

  async adminUpdateSetting(
    key: string,
    value: unknown,
  ): Promise<{ readonly setting: ThemeAdminSettingItem }> {
    return this.request('PUT', `/admin/settings/${encodeURIComponent(key)}`, { value });
  }

  async adminListAuditLogs(page = 1): Promise<PaginatedResponse<ThemeAdminAuditItem>> {
    return this.request('GET', `/admin/audit-logs?page=${page}`);
  }

  async moderateThread(
    threadId: number,
    input: {
      readonly pinScope?: 'none' | 'forum' | 'category' | 'global';
      readonly isFeatured?: boolean;
      readonly isLocked?: boolean;
    },
  ): Promise<{ readonly thread: ThemeThreadSummary }> {
    return this.request('PATCH', `/threads/${threadId}/moderate`, input);
  }

  async deleteThread(
    threadId: number,
  ): Promise<{ readonly ok: boolean; readonly forumId: number }> {
    return this.request('DELETE', `/threads/${threadId}`);
  }

  async listGuideThreads(
    tab: 'latest' | 'hot' | 'featured' = 'latest',
    page = 1,
    pageSize = 20,
  ): Promise<PaginatedResponse<ThemeThreadSummary> & { readonly tab: string }> {
    return this.request('GET', `/guide?tab=${tab}&page=${page}&pageSize=${pageSize}`);
  }

  async listBookmarkedThreads(
    page = 1,
    pageSize = 20,
  ): Promise<PaginatedResponse<ThemeThreadSummary>> {
    return this.request('GET', `/bookmarks?page=${page}&pageSize=${pageSize}`);
  }

  async getUserProfile(
    username: string,
    page = 1,
  ): Promise<{
    readonly profile: ThemePublicProfile;
    readonly threads: PaginatedResponse<ThemeThreadSummary>;
    readonly isFollowing: boolean;
    readonly isBlocked: boolean;
  }> {
    return this.request('GET', `/users/${encodeURIComponent(username)}?page=${page}`);
  }

  async toggleFollowUser(targetUserId: number): Promise<{ readonly following: boolean }> {
    return this.request('POST', `/users/${targetUserId}/follow`, {});
  }

  async toggleBlockUser(targetUserId: number): Promise<{ readonly blocked: boolean }> {
    return this.request('POST', `/users/${targetUserId}/block`, {});
  }

  async getMyProfileSettings(): Promise<{ readonly profile: ThemePublicProfile }> {
    return this.request('GET', '/settings/profile');
  }

  async updateMyProfileSettings(input: {
    readonly displayName?: string;
    readonly avatarUrl?: null;
    readonly bio?: string | null;
    readonly location?: string | null;
    readonly website?: string | null;
    readonly signatureRaw?: string | null;
  }): Promise<{ readonly profile: ThemePublicProfile }> {
    return this.request('PATCH', '/settings/profile', input);
  }

  async uploadAvatar(input: {
    readonly filename: string;
    readonly contentBase64: string;
  }): Promise<{ readonly profile: ThemePublicProfile; readonly avatarUrl: string }> {
    return this.request('POST', '/settings/avatar', input);
  }

  async getNotificationPrefs(): Promise<{ readonly prefs: ThemeNotificationPrefs }> {
    return this.request('GET', '/settings/notifications');
  }

  async updateNotificationPrefs(
    prefs: Partial<ThemeNotificationPrefs>,
  ): Promise<{ readonly prefs: ThemeNotificationPrefs }> {
    return this.request('PATCH', '/settings/notifications', prefs);
  }

  async changePassword(input: {
    readonly currentPassword: string;
    readonly newPassword: string;
  }): Promise<{ readonly ok: boolean }> {
    return this.request('POST', '/settings/password', input);
  }

  async listActiveSessions(): Promise<{ readonly sessions: readonly ThemeUserSession[] }> {
    return this.request('GET', '/settings/sessions');
  }

  async revokeSession(sessionId: string): Promise<{ readonly ok: boolean }> {
    return this.request('DELETE', `/settings/sessions/${encodeURIComponent(sessionId)}`);
  }

  async getCreditBalances(): Promise<{
    readonly enabled: boolean;
    readonly balances: readonly ThemeCreditBalance[];
  }> {
    return this.request('GET', '/credits/balances');
  }

  async listCreditLedger(
    page = 1,
    pageSize = 20,
  ): Promise<PaginatedResponse<ThemeCreditLedgerEntry>> {
    return this.request('GET', `/credits/ledger?page=${page}&pageSize=${pageSize}`);
  }

  async register(input: {
    readonly username: string;
    readonly email: string;
    readonly password: string;
    readonly displayName?: string;
    readonly captchaToken?: string;
  }): Promise<{
    readonly ok: boolean;
    readonly requiresEmailVerification: boolean;
    readonly devVerificationToken?: string;
  }> {
    return this.request('POST', '/auth/register', input);
  }

  async verifyEmail(token: string): Promise<{ readonly ok: boolean }> {
    return this.request('POST', '/auth/verify-email', { token });
  }

  async requestPasswordReset(input: {
    readonly identifier: string;
    readonly captchaToken?: string;
  }): Promise<{ readonly ok: boolean; readonly devResetToken?: string }> {
    return this.request('POST', '/auth/password-reset/request', input);
  }

  async confirmPasswordReset(input: {
    readonly token: string;
    readonly newPassword: string;
  }): Promise<{ readonly ok: boolean }> {
    return this.request('POST', '/auth/password-reset/confirm', input);
  }

  async listActiveAnnouncements(
    forumId?: number,
  ): Promise<{ readonly items: readonly ThemeAnnouncementItem[] }> {
    const qs = forumId !== undefined ? `?forumId=${forumId}` : '';
    return this.request('GET', `/announcements${qs}`);
  }

  async listTags(forumId?: number): Promise<{ readonly items: readonly ThemeThreadTag[] }> {
    const qs = forumId !== undefined ? `?forumId=${forumId}` : '';
    return this.request('GET', `/tags${qs}`);
  }

  async listThreadsByTagSlug(
    slug: string,
    page = 1,
    pageSize = 20,
  ): Promise<{
    readonly tag: ThemeThreadTag;
    readonly threads: PaginatedResponse<ThemeThreadSummary>;
  }> {
    return this.request(
      'GET',
      `/tags/${encodeURIComponent(slug)}/threads?page=${page}&pageSize=${pageSize}`,
    );
  }

  async createReport(input: {
    readonly targetType: 'thread' | 'post' | 'user';
    readonly targetId: number;
    readonly reason: string;
  }): Promise<{ readonly report: ThemeReportItem }> {
    return this.request('POST', '/reports', input);
  }

  async modListReports(
    status?: 'open' | 'resolved' | 'dismissed',
    page = 1,
  ): Promise<PaginatedResponse<ThemeReportItem>> {
    const qs = status ? `&status=${status}` : '';
    return this.request('GET', `/mod/reports?page=${page}${qs}`);
  }

  async modResolveReport(
    reportId: number,
    input: { readonly status: 'resolved' | 'dismissed'; readonly resolutionNote: string },
  ): Promise<{ readonly report: ThemeReportItem }> {
    return this.request('PATCH', `/mod/reports/${reportId}`, input);
  }

  async modListQueue(
    tab: 'pending' | 'recycle',
    page = 1,
  ): Promise<PaginatedResponse<ThemeThreadSummary>> {
    return this.request('GET', `/mod/queue?tab=${tab}&page=${page}`);
  }

  async modApproveThread(threadId: number): Promise<{ readonly thread: ThemeThreadSummary }> {
    return this.request('POST', `/mod/threads/${threadId}/approve`, {});
  }

  async modRestoreThread(threadId: number): Promise<{ readonly thread: ThemeThreadSummary }> {
    return this.request('POST', `/mod/threads/${threadId}/restore`, {});
  }

  async modListAnnouncements(): Promise<{ readonly items: readonly ThemeAnnouncementItem[] }> {
    return this.request('GET', '/mod/announcements');
  }

  async modCreateAnnouncement(input: {
    readonly title: string;
    readonly content: string;
    readonly scopeForumIds?: readonly number[];
  }): Promise<{ readonly announcement: ThemeAnnouncementItem }> {
    return this.request('POST', '/mod/announcements', input);
  }

  async modUpdateAnnouncement(
    id: number,
    patch: {
      readonly title?: string;
      readonly content?: string;
      readonly scopeForumIds?: readonly number[];
      readonly displayOrder?: number;
    },
  ): Promise<{ readonly announcement: ThemeAnnouncementItem }> {
    return this.request('PATCH', `/mod/announcements/${id}`, patch);
  }

  async modDeleteAnnouncement(id: number): Promise<{ readonly ok: boolean }> {
    return this.request('DELETE', `/mod/announcements/${id}`);
  }

  async modListFilters(): Promise<{ readonly items: readonly ThemeContentFilterItem[] }> {
    return this.request('GET', '/mod/filters');
  }

  async modCreateFilter(input: {
    readonly pattern: string;
    readonly matchType: 'literal' | 'regex';
    readonly action: 'replace' | 'moderate' | 'block';
    readonly replacement: string;
  }): Promise<{ readonly filter: ThemeContentFilterItem }> {
    return this.request('POST', '/mod/filters', input);
  }

  async modUpdateFilter(
    id: number,
    patch: {
      readonly pattern?: string;
      readonly matchType?: 'literal' | 'regex';
      readonly action?: 'replace' | 'moderate' | 'block';
      readonly replacement?: string;
      readonly isEnabled?: boolean;
    },
  ): Promise<{ readonly filter: ThemeContentFilterItem }> {
    return this.request('PATCH', `/mod/filters/${id}`, patch);
  }

  async modDeleteFilter(id: number): Promise<{ readonly ok: boolean }> {
    return this.request('DELETE', `/mod/filters/${id}`);
  }

  async modCreateTag(input: {
    readonly name: string;
    readonly slug: string;
    readonly forumId: number | null;
    readonly color: string;
  }): Promise<{ readonly tag: ThemeThreadTag }> {
    return this.request('POST', '/mod/tags', input);
  }

  async modUpdateTag(
    id: number,
    patch: {
      readonly name?: string;
      readonly slug?: string;
      readonly forumId?: number | null;
      readonly color?: string;
    },
  ): Promise<{ readonly tag: ThemeThreadTag }> {
    return this.request('PATCH', `/mod/tags/${id}`, patch);
  }

  async modDeleteTag(id: number): Promise<{ readonly ok: boolean }> {
    return this.request('DELETE', `/mod/tags/${id}`);
  }

  async adminListUsers(params?: {
    readonly q?: string;
    readonly status?: string;
    readonly page?: number;
  }): Promise<PaginatedResponse<ThemeAdminUserItem>> {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.status) qs.set('status', params.status);
    if (params?.page) qs.set('page', String(params.page));
    const qstr = qs.toString();
    return this.request('GET', `/admin/users${qstr ? `?${qstr}` : ''}`);
  }

  async adminUpdateUserStatus(
    userId: number,
    status: 'active' | 'suspended' | 'banned',
  ): Promise<{ readonly ok: boolean }> {
    return this.request('PATCH', `/admin/users/${userId}/status`, { status });
  }

  async adminSetUserRole(
    userId: number,
    roleSlug: 'admin' | 'moderator' | 'member',
  ): Promise<{ readonly ok: boolean }> {
    return this.request('PATCH', `/admin/users/${userId}/role`, { roleSlug });
  }

  async adminCreateForum(input: {
    readonly parentId: number | null;
    readonly isCategory: boolean;
    readonly name: string;
    readonly slug: string;
    readonly description: string | null;
    readonly visibility: 'public' | 'unlisted' | 'private' | 'archived';
  }): Promise<{ readonly forum: ThemeForumNode }> {
    return this.request('POST', '/admin/forums', input);
  }

  async adminUpdateForum(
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
  ): Promise<{ readonly forum: ThemeForumNode }> {
    return this.request('PATCH', `/admin/forums/${forumId}`, patch);
  }

  async adminGetStats(days = 30): Promise<ThemeAdminDashboardStats> {
    return this.request('GET', `/admin/stats?days=${days}`);
  }

  async adminGetDiagnostics(): Promise<ThemeAdminDiagnostics> {
    return this.request('GET', '/admin/diagnostics');
  }

  async adminListAuditLogsFiltered(params: {
    readonly action?: string;
    readonly targetType?: string;
    readonly page?: number;
  }): Promise<PaginatedResponse<ThemeAdminAuditItem>> {
    const qs = new URLSearchParams();
    if (params.action) qs.set('action', params.action);
    if (params.targetType) qs.set('targetType', params.targetType);
    if (params.page) qs.set('page', String(params.page));
    const qstr = qs.toString();
    return this.request('GET', `/admin/audit-logs${qstr ? `?${qstr}` : ''}`);
  }

  async getSlots(
    names: readonly string[],
    context: {
      readonly path?: string;
      readonly forumId?: number;
      readonly threadId?: number;
      readonly postId?: number;
    } = {},
  ): Promise<SlotsApiResponse> {
    if (names.length === 0) {
      return { slots: {} };
    }
    const qs = new URLSearchParams();
    qs.set('names', names.join(','));
    if (context.path) qs.set('path', context.path);
    if (context.forumId !== undefined) qs.set('forumId', String(context.forumId));
    if (context.threadId !== undefined) qs.set('threadId', String(context.threadId));
    if (context.postId !== undefined) qs.set('postId', String(context.postId));
    return this.request('GET', `/slots?${qs.toString()}`);
  }

  async invokeSlotAction(
    actionEndpoint: string,
    payload?: Readonly<Record<string, unknown>>,
  ): Promise<{ readonly message?: string; readonly [key: string]: unknown }> {
    const normalized = actionEndpoint.startsWith('/api/v1')
      ? actionEndpoint.slice('/api/v1'.length)
      : actionEndpoint;
    return this.request('POST', normalized, payload ?? {});
  }

  async getPluginPage(slug: string): Promise<PluginPageApiResponse> {
    return this.request('GET', `/plugin-pages/${encodeURIComponent(slug)}`);
  }
}
