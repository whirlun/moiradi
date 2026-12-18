export type SettingsRouteSection =
  | 'profile'
  | 'appearance'
  | 'security'
  | 'credits'
  | 'notifications';

export type AdminRouteSection =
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

export type AppRoute =
  | { readonly name: 'home' }
  | { readonly name: 'forum'; readonly forumId: number; readonly page: number }
  | { readonly name: 'composer'; readonly forumId: number }
  | { readonly name: 'thread'; readonly threadId: number; readonly page: number }
  | { readonly name: 'login' }
  | { readonly name: 'register' }
  | { readonly name: 'password_reset'; readonly token: string }
  | { readonly name: 'verify_email'; readonly token: string }
  | { readonly name: 'notifications' }
  | { readonly name: 'messages'; readonly conversationId: number | null }
  | { readonly name: 'settings'; readonly section: SettingsRouteSection }
  | { readonly name: 'search'; readonly query: string; readonly page: number }
  | { readonly name: 'admin'; readonly section: AdminRouteSection }
  | { readonly name: 'guide'; readonly tab: 'latest' | 'hot' | 'featured'; readonly page: number }
  | { readonly name: 'bookmarks'; readonly page: number }
  | { readonly name: 'profile'; readonly username: string; readonly page: number }
  | { readonly name: 'tag'; readonly slug: string; readonly page: number }
  | { readonly name: 'mod'; readonly tab: 'reports' | 'pending' | 'recycle' | 'manage' }
  | { readonly name: 'plugin_page'; readonly slug: string }
  | { readonly name: 'not_found'; readonly path: string };

function parseSafePositiveId(raw: string | undefined): number | null {
  if (!raw || raw.length > 15) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parsePositiveInt(raw: string | null | undefined, fallback: number): number {
  if (!raw || raw.length > 10) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

export function parseAppRoute(rawUrl: string): AppRoute {
  const [withoutHash = '/'] = rawUrl.split('#');
  const [pathnameRaw = '/', queryRaw = ''] = withoutHash.split('?');
  const pathname = pathnameRaw.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(queryRaw);
  const page = parsePositiveInt(params.get('page'), 1);

  if (pathname === '/') {
    return { name: 'home' };
  }
  if (pathname === '/login') {
    return { name: 'login' };
  }
  if (pathname === '/register') {
    return { name: 'register' };
  }
  if (pathname === '/password-reset') {
    return { name: 'password_reset', token: params.get('token') ?? '' };
  }
  if (pathname === '/verify-email') {
    return { name: 'verify_email', token: params.get('token') ?? '' };
  }
  if (pathname === '/notifications') {
    return { name: 'notifications' };
  }
  if (pathname === '/settings' || pathname === '/settings/profile') {
    return { name: 'settings', section: 'profile' };
  }
  if (pathname === '/settings/appearance') {
    return { name: 'settings', section: 'appearance' };
  }
  if (pathname === '/settings/security') {
    return { name: 'settings', section: 'security' };
  }
  if (pathname === '/settings/credits' || pathname === '/credits') {
    return { name: 'settings', section: 'credits' };
  }
  if (pathname === '/settings/notifications') {
    return { name: 'settings', section: 'notifications' };
  }
  if (pathname === '/search') {
    return { name: 'search', query: params.get('q') ?? '', page };
  }
  if (pathname === '/admin' || pathname === '/admin/dashboard') {
    return { name: 'admin', section: 'dashboard' };
  }
  const adminMatch = /^\/admin\/([a-z]+)$/.exec(pathname);
  if (adminMatch?.[1]) {
    const s = adminMatch[1];
    if (
      s === 'boards' ||
      s === 'tags' ||
      s === 'announcements' ||
      s === 'moderation' ||
      s === 'users' ||
      s === 'settings' ||
      s === 'themes' ||
      s === 'plugins' ||
      s === 'audit' ||
      s === 'diagnostics'
    ) {
      return { name: 'admin', section: s };
    }
  }
  if (pathname === '/guide') {
    const rawTab = params.get('tab');
    const tab = rawTab === 'hot' || rawTab === 'featured' ? rawTab : 'latest';
    return { name: 'guide', tab, page };
  }
  if (pathname === '/bookmarks') {
    return { name: 'bookmarks', page };
  }
  if (pathname === '/mod') {
    const rawTab = params.get('tab');
    const tab =
      rawTab === 'pending' || rawTab === 'recycle' || rawTab === 'manage' ? rawTab : 'reports';
    return { name: 'mod', tab };
  }

  if (pathname === '/tags') {
    return { name: 'tag', slug: '', page: 1 };
  }

  const tagMatch = /^\/tags\/([^/]+)$/.exec(pathname);
  if (tagMatch?.[1]) {
    try {
      const slug = decodeURIComponent(tagMatch[1]).trim().toLowerCase();
      if (slug) {
        return { name: 'tag', slug, page };
      }
    } catch {
      return { name: 'not_found', path: pathname };
    }
  }

  const profileMatch = /^\/(?:u|users)\/([^/]+)$/.exec(pathname);
  if (profileMatch?.[1]) {
    try {
      const username = decodeURIComponent(profileMatch[1]).trim();
      if (username) {
        return { name: 'profile', username, page };
      }
    } catch {
      return { name: 'not_found', path: pathname };
    }
  }
  if (pathname === '/messages') {
    return { name: 'messages', conversationId: null };
  }

  const dmMatch = /^\/messages\/(\d+)$/.exec(pathname);
  if (dmMatch) {
    const id = parseSafePositiveId(dmMatch[1]);
    return id !== null
      ? { name: 'messages', conversationId: id }
      : { name: 'not_found', path: pathname };
  }

  const newThreadMatch = /^\/(?:f|forums)\/(\d+)\/new$/.exec(pathname);
  if (newThreadMatch) {
    const id = parseSafePositiveId(newThreadMatch[1]);
    return id !== null ? { name: 'composer', forumId: id } : { name: 'not_found', path: pathname };
  }

  const forumMatch = /^\/(?:f|forums)\/(\d+)$/.exec(pathname);
  if (forumMatch) {
    const id = parseSafePositiveId(forumMatch[1]);
    return id !== null
      ? { name: 'forum', forumId: id, page }
      : { name: 'not_found', path: pathname };
  }

  const threadMatch = /^\/(?:t|threads)\/(\d+)$/.exec(pathname);
  if (threadMatch) {
    const id = parseSafePositiveId(threadMatch[1]);
    return id !== null
      ? { name: 'thread', threadId: id, page }
      : { name: 'not_found', path: pathname };
  }

  const pluginPageMatch = /^\/p\/([a-z0-9_-]+)$/i.exec(pathname);
  if (pluginPageMatch?.[1]) {
    return { name: 'plugin_page', slug: pluginPageMatch[1].toLowerCase() };
  }

  return { name: 'not_found', path: pathname };
}
