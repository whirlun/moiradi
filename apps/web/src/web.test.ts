import { defineTheme } from '@moiradi/theme-sdk';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { ApiClientError, MoiradiApiClient } from './api-client.js';
import { QueryCache } from './query-cache.js';
import { parseAppRoute } from './router.js';
import { MoiradiAppStore } from './store.js';
import { sanitizeSlotHtml } from './theme-boundary.js';
import { isSafeModeRequested, loadActiveThemePack, resolveThemePack } from './theme-loader.js';

describe('@moiradi/web router & typed API client', () => {
  it('parses all native SPA routes and pagination query params', () => {
    expect(parseAppRoute('/')).toEqual({ name: 'home' });
    expect(parseAppRoute('/f/12?page=3')).toEqual({ name: 'forum', forumId: 12, page: 3 });
    expect(parseAppRoute('/f/12/new')).toEqual({ name: 'composer', forumId: 12 });
    expect(parseAppRoute('/t/99?page=2')).toEqual({ name: 'thread', threadId: 99, page: 2 });
    expect(parseAppRoute('/login')).toEqual({ name: 'login' });
    expect(parseAppRoute('/register')).toEqual({ name: 'register' });
    expect(parseAppRoute('/password-reset?token=abc')).toEqual({
      name: 'password_reset',
      token: 'abc',
    });
    expect(parseAppRoute('/verify-email?token=xyz')).toEqual({
      name: 'verify_email',
      token: 'xyz',
    });
    expect(parseAppRoute('/notifications')).toEqual({ name: 'notifications' });
    expect(parseAppRoute('/messages')).toEqual({ name: 'messages', conversationId: null });
    expect(parseAppRoute('/messages/7')).toEqual({ name: 'messages', conversationId: 7 });
    expect(parseAppRoute('/settings')).toEqual({ name: 'settings', section: 'profile' });
    expect(parseAppRoute('/settings/profile')).toEqual({ name: 'settings', section: 'profile' });
    expect(parseAppRoute('/settings/appearance')).toEqual({
      name: 'settings',
      section: 'appearance',
    });
    expect(parseAppRoute('/settings/security')).toEqual({ name: 'settings', section: 'security' });
    expect(parseAppRoute('/settings/credits')).toEqual({ name: 'settings', section: 'credits' });
    expect(parseAppRoute('/settings/notifications')).toEqual({
      name: 'settings',
      section: 'notifications',
    });
    expect(parseAppRoute('/tags')).toEqual({ name: 'tag', slug: '', page: 1 });
    expect(parseAppRoute('/tags/release?page=2')).toEqual({
      name: 'tag',
      slug: 'release',
      page: 2,
    });
    expect(parseAppRoute('/mod?tab=recycle')).toEqual({ name: 'mod', tab: 'recycle' });
    expect(parseAppRoute('/admin')).toEqual({ name: 'admin', section: 'dashboard' });
    expect(parseAppRoute('/admin/boards')).toEqual({ name: 'admin', section: 'boards' });
    expect(parseAppRoute('/admin/tags')).toEqual({ name: 'admin', section: 'tags' });
    // Long-form canonical route aliases (P2-5)
    expect(parseAppRoute('/forums/12?page=2')).toEqual({ name: 'forum', forumId: 12, page: 2 });
    expect(parseAppRoute('/forums/12/new')).toEqual({ name: 'composer', forumId: 12 });
    expect(parseAppRoute('/threads/99?page=3')).toEqual({ name: 'thread', threadId: 99, page: 3 });
    expect(parseAppRoute('/users/alice')).toEqual({ name: 'profile', username: 'alice', page: 1 });
    expect(parseAppRoute('/credits')).toEqual({ name: 'settings', section: 'credits' });
    expect(parseAppRoute('/unknown/path')).toEqual({ name: 'not_found', path: '/unknown/path' });
  });

  it('hydrates 128-bit CSRF token from /auth/me and attaches X-CSRF-Token on mutating calls', async () => {
    const calls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, method, headers });

      if (url.endsWith('/auth/me')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            auth: {
              userId: 10,
              username: 'alice',
              roleSlugs: ['member'],
              csrfToken: '0123456789abcdef0123456789abcdef',
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/forums/2/threads')) {
        return new Response(JSON.stringify({ thread: { id: 1 }, post: { id: 1 } }), {
          status: 201,
        });
      }
      return new Response(JSON.stringify({ error: 'FORBIDDEN', message: 'Denied' }), {
        status: 403,
      });
    };

    const client = new MoiradiApiClient({ baseUrl: '/api/v1', fetchImpl: mockFetch });
    const me = await client.getMe();
    expect(me.authenticated).toBe(true);
    expect(client.getCsrfToken()).toBe('0123456789abcdef0123456789abcdef');
    expect(calls[0]?.headers['X-CSRF-Token']).toBeUndefined();

    await client.createThread(2, { subject: 'Hello', contentRaw: 'World' });
    expect(calls[1]?.method).toBe('POST');
    expect(calls[1]?.headers['X-CSRF-Token']).toBe('0123456789abcdef0123456789abcdef');

    await expect(client.deletePost(5)).rejects.toThrow(ApiClientError);
  });

  it('MoiradiAppStore centrally manages session hydration, unread badges, color scheme persistence, toasts, and logout', async () => {
    const patchedBodies: unknown[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/auth/me')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            auth: {
              userId: 10,
              username: 'alice',
              roleSlugs: ['member'],
              csrfToken: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/notifications')) {
        return new Response(
          JSON.stringify({ items: [], total: 0, page: 1, pageSize: 20, unreadCount: 3 }),
          { status: 200 },
        );
      }
      if (url.includes('/dm/conversations')) {
        return new Response(
          JSON.stringify({
            items: [{ id: 1, type: 'direct', subject: '', unreadCount: 2, lastMessageAt: '' }],
            total: 1,
            page: 1,
            pageSize: 20,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/appearance') && method === 'GET') {
        return new Response(
          JSON.stringify({
            desktopThemeId: 'default-native',
            mobileThemeId: null,
            colorScheme: 'dark',
            renderMode: 'site-default',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/appearance') && method === 'PATCH') {
        patchedBodies.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(
          JSON.stringify({
            desktopThemeId: 'default-native',
            mobileThemeId: null,
            colorScheme: 'light',
            renderMode: 'site-default',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/auth/logout')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    };

    const api = new MoiradiApiClient({ baseUrl: '/api/v1', fetchImpl: mockFetch });
    const store = new MoiradiAppStore({
      api,
      bootstrap: {
        siteName: 'Moiradi',
        renderMode: 'hybrid',
        activeThemeId: 'default-native',
        colorScheme: 'light',
        apiBaseUrl: '/api/v1',
      },
      initialUrl: '/f/2',
    });

    let notifications = 0;
    const unsub = store.subscribe(() => {
      notifications += 1;
    });

    expect(store.getState().route).toEqual({ name: 'forum', forumId: 2, page: 1 });
    await store.hydrateSession();

    expect(store.getState().auth?.authenticated).toBe(true);
    expect(store.getState().unreadNotifications).toBe(3);
    expect(store.getState().unreadDms).toBe(2);
    expect(store.getState().colorScheme).toBe('dark');
    expect(notifications).toBeGreaterThan(0);

    await store.setColorScheme('light');
    expect(store.getState().colorScheme).toBe('light');
    expect(patchedBodies).toEqual([{ colorScheme: 'light' }]);

    const toastId = store.pushToast('info', 'Saved');
    expect(store.getState().toasts).toHaveLength(1);
    store.dismissToast(toastId);
    expect(store.getState().toasts).toHaveLength(0);

    await store.logout();
    expect(store.getState().auth?.authenticated).toBe(false);
    expect(store.getState().unreadNotifications).toBe(0);
    expect(store.getState().unreadDms).toBe(0);
    unsub();
  });

  it('QueryCache deduplicates concurrent fetches, supports optimistic rollback, prefix invalidation, and LRU bounds', async () => {
    let now = 1000;
    const cache = new QueryCache({ defaultStaleTimeMs: 5000, maxEntries: 2, clock: () => now });
    let fetchCalls = 0;

    const fetcher = async () => {
      fetchCalls += 1;
      await Promise.resolve();
      return { count: fetchCalls };
    };

    // Concurrent calls share one in-flight request
    const [a, b] = await Promise.all([
      cache.fetch('forum:1', fetcher),
      cache.fetch('forum:1', fetcher),
    ]);
    expect(a).toEqual({ count: 1 });
    expect(b).toEqual({ count: 1 });
    expect(fetchCalls).toBe(1);
    expect(cache.inflightCount()).toBe(0);

    // Optimistic update + rollback
    const rollback = cache.setOptimistic<{ count: number }>('forum:1', (prev) => ({
      count: prev.count + 10,
    }));
    expect(cache.get<{ count: number }>('forum:1')?.data).toEqual({ count: 11 });
    rollback();
    expect(cache.get<{ count: number }>('forum:1')?.data).toEqual({ count: 1 });

    // Prefix invalidation marks entry stale
    expect(cache.invalidatePrefix('forum:')).toBe(1);
    expect(cache.isFresh('forum:1')).toBe(false);

    // LRU cap evicts oldest when exceeding maxEntries=2
    now += 10;
    cache.set('k1', 1);
    cache.set('k2', 2);
    cache.set('k3', 3);
    expect(cache.size()).toBe(2);
    expect(cache.get('k1')).toBeUndefined();
  });

  it('loadActiveThemePack merges partial overrides, blocks prototype pollution, and falls back on timeout/error/safe mode', async () => {
    const fallback = defineTheme({
      manifest: {
        id: 'default-native',
        name: 'Default',
        version: '0.1.0',
        author: 'Core',
        engine: 'native-ts',
        supportsDesktop: true,
        supportsMobile: true,
        colorSchemes: [],
      },
      pages: { home: 'DefaultHome', thread: 'DefaultThread' },
    });

    // Safe mode query check
    expect(isSafeModeRequested('?theme=safe')).toBe(true);
    expect(isSafeModeRequested('?page=2')).toBe(false);

    const safeRes = await loadActiveThemePack({ fallback, safeMode: true });
    expect(safeRes.usedFallback).toBe(true);
    expect(safeRes.fallbackReason).toBe('safe_mode');

    // Partial override inherits unspecified pages from fallback & ignores __proto__
    const partial = defineTheme({
      manifest: { ...fallback.manifest, id: 'custom-skin', name: 'Custom' },
      pages: JSON.parse('{"home":"CustomHome","__proto__":{"polluted":true}}'),
    });
    const merged = resolveThemePack(partial, fallback);
    const mergedPages = new Map(Object.entries(merged.pages ?? {}));
    expect(mergedPages.get('home')).toBe('CustomHome');
    expect(mergedPages.get('thread')).toBe('DefaultThread');
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);

    // Timeout fallback
    const timedOut = await loadActiveThemePack({
      fallback,
      timeoutMs: 15,
      importer: () => new Promise(() => {}),
    });
    expect(timedOut.usedFallback).toBe(true);
    expect(timedOut.fallbackReason).toContain('timed out');
  });

  it('sanitizeSlotHtml uses DOMPurify to block entity-encoded javascript: URIs, mXSS, and CSS injection', () => {
    const dom = new JSDOM('');
    const attack = [
      '<a href="java&#x09;script:alert(1)">tab-js</a>',
      '<a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;:alert(2)">dec-js</a>',
      '<div style="background:url(javascript:alert(3))">css</div>',
      '<style>body{display:none}</style>',
      '<svg onload="alert(4)"></svg>',
      '<a href="https://moiradi.dev">safe</a>',
    ].join('');

    const clean = sanitizeSlotHtml(
      attack,
      dom.window as unknown as Parameters<typeof sanitizeSlotHtml>[1],
    );
    expect(clean).not.toContain('javascript:');
    expect(clean).not.toContain('alert(');
    expect(clean).not.toContain('<style');
    expect(clean).not.toContain('style=');
    expect(clean).not.toContain('<svg');
    expect(clean).toContain('<a href="https://moiradi.dev">safe</a>');
    dom.window.close();
  });
});
