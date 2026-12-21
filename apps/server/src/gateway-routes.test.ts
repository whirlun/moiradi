import { MoiradiKernel, ThemeRegistry } from '@moiradi/kernel';
import {
  type ContextEnvelope,
  PhpHostClient,
  type PhpHostTransport,
} from '@moiradi/plugin-php-compat';
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { registerStranglerGateway } from './gateway-routes.js';
import { createServer } from './index.js';

function createMockPhpHost() {
  const captured: ContextEnvelope[] = [];
  const transport: PhpHostTransport = async (rawBody) => {
    const envelope = JSON.parse(rawBody) as ContextEnvelope;
    captured.push(envelope);
    return {
      statusCode: 200,
      body: JSON.stringify({
        ok: true,
        status: 200,
        contentType: 'text/html; charset=utf-8',
        headers: { 'x-legacy-script': `${envelope.request.script}:${envelope.request.mod}` },
        body: `<html>Classic ${envelope.mode} ${envelope.request.script}</html>`,
        sideEffects: {
          invalidateCaches: ['forum:2'],
          events: [{ name: 'legacy.rendered', payload: { script: envelope.request.script } }],
          setCookies: [{ name: 'styleid', value: '1', path: '/' }],
        },
      }),
    };
  };

  return {
    captured,
    client: new PhpHostClient({
      socketPath: '/run/moiradi/php-host.sock',
      secret: 'gateway-test-secret',
      transport,
    }),
  };
}

describe('Strangler-Fig 3-Mode Gateway', () => {
  it('hybrid mode dispatches classic paths to PHP host (replaying sideEffects) and native paths to Native UI', async () => {
    const mockPhp = createMockPhpHost();
    const invalidated: string[] = [];
    const receivedEvents: unknown[] = [];

    const { app, kernel } = await createServer({
      renderMode: 'hybrid',
      phpHostClient: mockPhp.client,
      onInvalidateCache: (key) => {
        invalidated.push(key);
      },
    });

    kernel.registerPlugin({
      manifest: { id: 'event-spy', name: 'Spy', version: '1.0.0' },
      register(ctx) {
        ctx.events.on('legacy.rendered', (payload) => {
          receivedEvents.push(payload);
        });
      },
    });
    await kernel.start();

    try {
      // Classic rewritten thread -> PHP host (render-template)
      const classicRes = await app.inject({ method: 'GET', url: '/thread-123-2-1.html' });
      expect(classicRes.statusCode).toBe(200);
      expect(classicRes.headers['x-moiradi-engine']).toBe('discuz-php');
      expect(classicRes.headers['x-legacy-script']).toBe('forum:viewthread');
      expect(String(classicRes.headers['set-cookie'] ?? '')).toContain('styleid=1');
      expect(invalidated).toEqual(['forum:2']);
      expect(receivedEvents).toEqual([{ script: 'forum' }]);
      expect(mockPhp.captured[0]?.mode).toBe('render-template');
      expect(mockPhp.captured[0]?.auth.formhash).toHaveLength(8);

      // Native thread path -> Native TS UI importmap shell
      const nativeRes = await app.inject({ method: 'GET', url: '/t/123' });
      expect(nativeRes.statusCode).toBe(200);
      expect(nativeRes.headers['x-moiradi-engine']).toBe('native-ts');
      expect(nativeRes.headers['x-moiradi-native-path']).toBe('/t/123');
      expect(nativeRes.body).toContain('<script type="importmap">');
      expect(nativeRes.body).toContain('@moiradi/theme-active');
    } finally {
      await app.close();
    }
  });

  it('all-classic mode translates native paths (/t/123) to classic Discuz routes on PHP host', async () => {
    const mockPhp = createMockPhpHost();
    const { app } = await createServer({
      renderMode: 'all-classic',
      phpHostClient: mockPhp.client,
    });

    try {
      const res = await app.inject({ method: 'GET', url: '/t/456?page=2' });
      expect(res.statusCode).toBe(200);
      expect(res.headers['x-moiradi-engine']).toBe('discuz-php');
      expect(mockPhp.captured[0]?.request.script).toBe('forum');
      expect(mockPhp.captured[0]?.request.mod).toBe('viewthread');
      expect(mockPhp.captured[0]?.request.query).toEqual({ tid: '456', page: '2' });
    } finally {
      await app.close();
    }
  });

  it('all-native mode translates classic URLs to native paths while keeping plugin.php on PHP host', async () => {
    const mockPhp = createMockPhpHost();
    const onInvalidate = vi.fn();
    const { app } = await createServer({
      renderMode: 'all-native',
      phpHostClient: mockPhp.client,
      onInvalidateCache: onInvalidate,
    });

    try {
      // Classic thread URL -> translated to Native TS UI
      const threadRes = await app.inject({ method: 'GET', url: '/thread-789-3-1.html' });
      expect(threadRes.statusCode).toBe(200);
      expect(threadRes.headers['x-moiradi-engine']).toBe('native-ts');
      expect(threadRes.headers['x-moiradi-native-path']).toBe('/t/789?page=3');
      expect(mockPhp.captured).toHaveLength(0);

      // Standalone legacy plugin.php -> still runs on PHP host in run-plugin mode
      const pluginRes = await app.inject({ method: 'GET', url: '/plugin.php?id=zqlj_sign' });
      expect(pluginRes.statusCode).toBe(200);
      expect(pluginRes.headers['x-moiradi-engine']).toBe('discuz-php');
      expect(mockPhp.captured[0]?.mode).toBe('run-plugin');
      expect(onInvalidate).toHaveBeenCalledWith('forum:2');
    } finally {
      await app.close();
    }
  });

  it('negotiates locale from Accept-Language header with fallback to site.locale', async () => {
    const { app } = await createServer({ renderMode: 'all-native' });

    try {
      const zhRes = await app.inject({
        method: 'GET',
        url: '/',
        headers: { 'accept-language': 'fr-FR,zh-CN;q=0.9,en-US;q=0.8' },
      });
      expect(zhRes.statusCode).toBe(200);
      expect(zhRes.headers.vary).toBe('Accept-Language');
      expect(zhRes.body).toContain('<html lang="zh-CN"');
      expect(zhRes.body).toContain('"locale":"zh-CN"');

      const fallbackRes = await app.inject({
        method: 'GET',
        url: '/',
        headers: { 'accept-language': 'fr-FR,de;q=0.8' },
      });
      expect(fallbackRes.statusCode).toBe(200);
      expect(fallbackRes.body).toContain('<html lang="en-US"');
      expect(fallbackRes.body).toContain('"locale":"en-US"');
    } finally {
      await app.close();
    }
  });

  it('strips Ring-0 moiradi_session cookies and sensitive auth headers before hydrating PHP ContextEnvelope', async () => {
    const mockPhp = createMockPhpHost();
    const { app } = await createServer({
      renderMode: 'all-classic',
      phpHostClient: mockPhp.client,
    });

    try {
      const res = await app.inject({
        method: 'GET',
        url: '/forum.php',
        headers: {
          cookie: 'moiradi_session=TOP_SECRET_TOKEN; moiradi_csrf=CSRF123; styleid=2',
          authorization: 'Bearer secret-bearer',
          'x-csrf-token': 'csrf-header-token',
          'x-moiradi-signature': 'spoofed',
          'accept-language': 'en-US',
        },
      });
      expect(res.statusCode).toBe(200);
      const env = mockPhp.captured[0];
      expect(env).toBeDefined();
      expect(env?.request.cookies).toEqual({ styleid: '2' });
      expect(env?.request.headers).not.toHaveProperty('cookie');
      expect(env?.request.headers).not.toHaveProperty('authorization');
      expect(env?.request.headers).not.toHaveProperty('x-csrf-token');
      expect(env?.request.headers).not.toHaveProperty('x-moiradi-signature');
      expect(env?.request.headers).toHaveProperty('accept-language');
    } finally {
      await app.close();
    }
  });

  it('passes validated third-party Classic tplDir via ?tpl= query, persists classic_tpl cookie, and resets on ?tpl=default', async () => {
    const mockPhp = createMockPhpHost();
    const { app } = await createServer({
      renderMode: 'all-classic',
      phpHostClient: mockPhp.client,
    });

    try {
      const selectRes = await app.inject({
        method: 'GET',
        url: '/forum.php?tpl=custom_theme',
      });
      expect(selectRes.statusCode).toBe(200);
      expect(mockPhp.captured[0]?.style.tplDir).toBe('template/custom_theme');
      const setCookie = selectRes.headers['set-cookie'];
      const cookieList = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
      expect(cookieList.some((c) => c.startsWith('classic_tpl=custom_theme;'))).toBe(true);

      // Follow-up request persists via classic_tpl cookie
      const persistedRes = await app.inject({
        method: 'GET',
        url: '/forum.php?mod=forumdisplay&fid=2',
        headers: { cookie: 'classic_tpl=custom_theme' },
      });
      expect(persistedRes.statusCode).toBe(200);
      expect(mockPhp.captured[1]?.style.tplDir).toBe('template/custom_theme');

      // Reset via ?tpl=default clears cookie and restores default
      const resetRes = await app.inject({
        method: 'GET',
        url: '/forum.php?tpl=default',
        headers: { cookie: 'classic_tpl=custom_theme' },
      });
      expect(resetRes.statusCode).toBe(200);
      expect(mockPhp.captured[2]?.style.tplDir).toBe('template/default');
      const resetCookie = resetRes.headers['set-cookie'];
      const resetList = Array.isArray(resetCookie) ? resetCookie : resetCookie ? [resetCookie] : [];
      expect(resetList.some((c) => c.startsWith('classic_tpl=; Path=/; Max-Age=0'))).toBe(true);

      // Malicious traversal query is ignored
      const evilRes = await app.inject({
        method: 'GET',
        url: '/forum.php?tpl=../etc',
      });
      expect(evilRes.statusCode).toBe(200);
      expect(mockPhp.captured[3]?.style.tplDir).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it('verifies legacy PHP sessionLogin side effects via Ring-0 AuthService before minting mr_session', async () => {
    const loginWithPassword = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, rawToken: 'ring0-alice-token' })
      .mockResolvedValueOnce({ ok: false, message: 'Invalid credentials.' });

    const app = Fastify({ logger: false });
    const kernel = new MoiradiKernel();
    const themeRegistry = new ThemeRegistry();
    registerStranglerGateway(app, {
      renderMode: 'hybrid',
      kernel,
      themeRegistry,
      authService: { loginWithPassword } as never,
      phpHostClient: new PhpHostClient({
        socketPath: '/run/moiradi/php-host.sock',
        secret: 'gateway-test-secret',
        transport: async () => ({
          statusCode: 200,
          body: JSON.stringify({
            ok: true,
            status: 200,
            contentType: 'text/xml; charset=utf-8',
            headers: {},
            body: '<?xml version="1.0" encoding="utf-8"?><root><![CDATA[switched]]></root>',
            sideEffects: {
              invalidateCaches: [],
              events: [],
              setCookies: [],
              creditAdjustments: [],
              notifications: [],
              directMessages: [],
              auditLogs: [],
              sessionLogin: {
                username: 'alice',
                password: 'AlicePass123!',
                cookietime: 2592000,
              },
            },
          }),
        }),
      }),
    });

    try {
      // Valid credentials -> Ring-0 verifies & issues mr_session cookie
      const okRes = await app.inject({
        method: 'GET',
        url: '/plugin.php?id=myrepeats:switch&username=alice&inajax=1',
      });
      expect(okRes.statusCode).toBe(200);
      expect(loginWithPassword).toHaveBeenCalledWith(
        expect.objectContaining({ identifier: 'alice', password: 'AlicePass123!' }),
      );
      const cookies = okRes.headers['set-cookie'];
      const list = Array.isArray(cookies) ? cookies : cookies ? [cookies] : [];
      expect(list.some((c) => c.startsWith('mr_session=ring0-alice-token;'))).toBe(true);

      // Invalid credentials -> Ring-0 blocks impersonation (no mr_session cookie + XML error)
      const failRes = await app.inject({
        method: 'GET',
        url: '/plugin.php?id=myrepeats:switch&username=alice&inajax=1',
      });
      expect(failRes.statusCode).toBe(200);
      expect(failRes.headers['content-type']).toContain('text/xml');
      expect(failRes.body).toContain('Invalid credentials.');
      const failCookies = failRes.headers['set-cookie'];
      const failList = Array.isArray(failCookies) ? failCookies : failCookies ? [failCookies] : [];
      expect(failList.some((c) => c.startsWith('mr_session='))).toBe(false);
    } finally {
      await app.close();
    }
  });
});
