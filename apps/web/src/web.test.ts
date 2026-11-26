import { describe, expect, it } from 'vitest';
import { ApiClientError, MoiradiApiClient } from './api-client.js';
import { parseAppRoute } from './router.js';
import { MoiradiAppStore } from './store.js';

describe('@moiradi/web router & typed API client', () => {
  it('parses all native SPA routes and pagination query params', () => {
    expect(parseAppRoute('/')).toEqual({ name: 'home' });
    expect(parseAppRoute('/f/12?page=3')).toEqual({ name: 'forum', forumId: 12, page: 3 });
    expect(parseAppRoute('/f/12/new')).toEqual({ name: 'composer', forumId: 12 });
    expect(parseAppRoute('/t/99?page=2')).toEqual({ name: 'thread', threadId: 99, page: 2 });
    expect(parseAppRoute('/login')).toEqual({ name: 'login' });
    expect(parseAppRoute('/notifications')).toEqual({ name: 'notifications' });
    expect(parseAppRoute('/messages')).toEqual({ name: 'messages', conversationId: null });
    expect(parseAppRoute('/messages/7')).toEqual({ name: 'messages', conversationId: 7 });
    expect(parseAppRoute('/settings/appearance')).toEqual({ name: 'settings' });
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
});
