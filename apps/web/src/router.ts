export type AppRoute =
  | { readonly name: 'home' }
  | { readonly name: 'forum'; readonly forumId: number; readonly page: number }
  | { readonly name: 'composer'; readonly forumId: number }
  | { readonly name: 'thread'; readonly threadId: number; readonly page: number }
  | { readonly name: 'login' }
  | { readonly name: 'notifications' }
  | { readonly name: 'messages'; readonly conversationId: number | null }
  | { readonly name: 'settings' }
  | { readonly name: 'not_found'; readonly path: string };

function parsePositiveInt(raw: string | null | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function parseAppRoute(rawUrl: string): AppRoute {
  const [pathnameRaw = '/', queryRaw = ''] = rawUrl.split('?');
  const pathname = pathnameRaw.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(queryRaw);
  const page = parsePositiveInt(params.get('page'), 1);

  if (pathname === '/') {
    return { name: 'home' };
  }
  if (pathname === '/login') {
    return { name: 'login' };
  }
  if (pathname === '/notifications') {
    return { name: 'notifications' };
  }
  if (pathname === '/settings/appearance') {
    return { name: 'settings' };
  }
  if (pathname === '/messages') {
    return { name: 'messages', conversationId: null };
  }

  const dmMatch = /^\/messages\/(\d+)$/.exec(pathname);
  if (dmMatch) {
    return { name: 'messages', conversationId: Number.parseInt(dmMatch[1] ?? '0', 10) };
  }

  const newThreadMatch = /^\/f\/(\d+)\/new$/.exec(pathname);
  if (newThreadMatch) {
    return { name: 'composer', forumId: Number.parseInt(newThreadMatch[1] ?? '0', 10) };
  }

  const forumMatch = /^\/f\/(\d+)$/.exec(pathname);
  if (forumMatch) {
    return { name: 'forum', forumId: Number.parseInt(forumMatch[1] ?? '0', 10), page };
  }

  const threadMatch = /^\/t\/(\d+)$/.exec(pathname);
  if (threadMatch) {
    return { name: 'thread', threadId: Number.parseInt(threadMatch[1] ?? '0', 10), page };
  }

  return { name: 'not_found', path: pathname };
}
