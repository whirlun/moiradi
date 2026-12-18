import type { ForumStore } from '@moiradi/db';
import type { ContextEnvelope, PhpHostClient } from '@moiradi/plugin-php-compat';
import { definePlugin } from '@moiradi/plugin-sdk';
import { describe, expect, it, vi } from 'vitest';
import { createServer } from './index.js';

describe('GET /api/v1/slots security & classic gateway tsPluginHooks bridge', () => {
  it('resolves sanitized declarative slots, short-circuits unknown slots, and enforces Cache-Control: private, no-store', async () => {
    const spy = vi.fn();
    const demoPlugin = definePlugin({
      manifest: { id: '@moiradi/plugin-slot-demo', name: 'Slot Demo', version: '0.1.0' },
      register(ctx) {
        ctx.slots.register('header.actions', {
          resolveNative: (viewer) => {
            spy(viewer);
            return [
              {
                kind: 'badge',
                id: 'streak',
                label: `Locale:${viewer.locale}`,
                tone: 'primary',
              },
              {
                kind: 'html',
                id: 'unsafe',
                html: '<span>Safe</span><script>alert(1)</script>',
              },
              {
                // External action endpoint must be dropped by sanitizer
                kind: 'action',
                id: 'bad-action',
                label: 'Bad',
                actionEndpoint: 'https://evil.example/pwn',
              },
            ];
          },
        });
      },
    });

    const { app } = await createServer({
      renderMode: 'all-native',
      extraPlugins: [demoPlugin],
    });

    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/slots?names=header.actions,nonexistent.slot',
        headers: { 'accept-language': 'zh-CN,en;q=0.8' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('private, no-store');

      const body = res.json() as {
        slots: Record<string, Array<{ kind: string; label?: string; html?: string }>>;
      };
      expect(body.slots['nonexistent.slot']).toEqual([]);
      expect(body.slots['header.actions']).toHaveLength(2);
      expect(body.slots['header.actions']?.[0]?.label).toBe('Locale:zh-CN');
      expect(body.slots['header.actions']?.[1]?.html).toBe('<span>Safe</span>');
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it('blocks IDOR leakage by stripping private forumId / pending threadId for anonymous viewers', async () => {
    const capturedViewers: Array<{ forumId?: number; threadId?: number }> = [];
    const spyPlugin = definePlugin({
      manifest: { id: '@moiradi/plugin-idor-spy', name: 'IDOR Spy', version: '0.1.0' },
      register(ctx) {
        ctx.slots.register('thread.above_posts', {
          resolveNative: (viewer) => {
            capturedViewers.push({
              ...(viewer.forumId !== undefined ? { forumId: viewer.forumId } : {}),
              ...(viewer.threadId !== undefined ? { threadId: viewer.threadId } : {}),
            });
            return { kind: 'badge', label: 'ok' };
          },
        });
      },
    });

    const mockForumStore = {
      findForumById: vi.fn(async (id: number) =>
        id === 99
          ? { id: 99, visibility: 'private', name: 'VIP', slug: 'vip', isCategory: false }
          : null,
      ),
      findThreadById: vi.fn(async (id: number) =>
        id === 500
          ? { id: 500, forumId: 99, authorId: 7, status: 'pending_review', subject: 'Secret' }
          : null,
      ),
    } as unknown as ForumStore;

    const { app } = await createServer({
      renderMode: 'all-native',
      forumStore: mockForumStore,
      extraPlugins: [spyPlugin],
    });

    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/slots?names=thread.above_posts&forumId=99&threadId=500',
      });
      expect(res.statusCode).toBe(200);
      expect(capturedViewers).toEqual([{}]);
    } finally {
      await app.close();
    }
  });

  it('injects TS plugin slot HTML into Classic PHP ContextEnvelope tsPluginHooks', async () => {
    const capturedEnvelopes: ContextEnvelope[] = [];
    const mockPhpClient = {
      invoke: async (envelope: ContextEnvelope) => {
        capturedEnvelopes.push(envelope);
        return {
          ok: true,
          status: 200,
          contentType: 'text/html; charset=utf-8',
          headers: {},
          body: '<html>classic</html>',
          sideEffects: {
            invalidateCaches: [],
            events: [],
            setCookies: [],
            creditAdjustments: [],
            notifications: [],
            directMessages: [],
            auditLogs: [],
          },
        };
      },
    } as unknown as PhpHostClient;

    const tsSlotPlugin = definePlugin({
      manifest: { id: '@moiradi/plugin-ts-banner', name: 'TS Banner', version: '0.1.0' },
      register(ctx) {
        ctx.slots.register('header.actions', {
          resolveNative: () => ({ kind: 'link', label: 'Native Widget', href: '/widget' }),
        });
      },
    });

    const { app } = await createServer({
      renderMode: 'all-classic',
      phpHostClient: mockPhpClient,
      extraPlugins: [tsSlotPlugin],
    });

    try {
      const res = await app.inject({ method: 'GET', url: '/forum.php?mod=index' });
      expect(res.statusCode).toBe(200);
      expect(capturedEnvelopes).toHaveLength(1);
      const { global_header } = capturedEnvelopes[0]?.tsPluginHooks ?? {};
      expect(global_header).toContain('Native Widget');
      expect(global_header).toContain('href="/widget"');
    } finally {
      await app.close();
    }
  });
});
