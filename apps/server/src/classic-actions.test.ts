import { MoiradiKernel, ThemeRegistry } from '@moiradi/kernel';
import { coreAdminPlugin } from '@moiradi/plugin-admin';
import { coreForumPlugin } from '@moiradi/plugin-forum';
import { phpCompatPlugin } from '@moiradi/plugin-php-compat';
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE_NAME } from './auth-routes.js';
import { registerStranglerGateway } from './gateway-routes.js';

async function createTestApp(overrides?: {
  readonly logoutSpy?: ReturnType<typeof vi.fn>;
  readonly createReportSpy?: ReturnType<typeof vi.fn>;
  readonly listPosts?: () => Promise<{
    readonly items: readonly { readonly id: number; readonly threadId: number }[];
    readonly total: number;
  }>;
}) {
  const kernel = new MoiradiKernel();
  kernel.registerCorePlugin(coreForumPlugin);
  kernel.registerCorePlugin(coreAdminPlugin);
  kernel.registerCorePlugin(phpCompatPlugin);
  await kernel.start();

  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    req.auth = {
      userId: 1,
      username: 'admin',
      primaryRoleId: 1,
      roleSlugs: ['admin'],
      sessionId: 'sess-1',
      csrfToken: 'a1b2c3d4',
      clientIp: '127.0.0.1',
    };
  });

  const themeRegistry = new ThemeRegistry();
  const logoutSpy = overrides?.logoutSpy ?? vi.fn().mockResolvedValue(undefined);
  const createReportSpy = overrides?.createReportSpy ?? vi.fn().mockResolvedValue({ id: 99 });

  registerStranglerGateway(app, {
    renderMode: 'hybrid',
    kernel,
    themeRegistry,
    authService: {
      logout: logoutSpy,
    } as never,
    moderationStore: {
      createReport: createReportSpy,
    } as never,
    phpHostClient: {
      invoke: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        contentType: 'text/html; charset=utf-8',
        headers: {},
        body: '<div>ok</div>',
        sideEffects: [],
      }),
    } as never,
  });

  return { app, logoutSpy, createReportSpy, kernel };
}

describe('Unit 8.7 Classic Actions & Engine-Consistent Routing', () => {
  it('always redirects admin.php -> /admin and forum.php?mod=modcp -> /mod', async () => {
    const { app, kernel } = await createTestApp();
    try {
      const adminRes = await app.inject({ method: 'GET', url: '/admin.php' });
      expect(adminRes.statusCode).toBe(302);
      expect(adminRes.headers.location).toBe('/admin');

      const modcpRes = await app.inject({ method: 'GET', url: '/forum.php?mod=modcp&fid=2' });
      expect(modcpRes.statusCode).toBe(302);
      expect(modcpRes.headers.location).toBe('/mod');
    } finally {
      await app.close();
      await kernel.shutdown();
    }
  });

  it('redirects forum.php?mod=redirect&tid=1&goto=lastpost cleanly inside Classic viewthread', async () => {
    const { app, kernel } = await createTestApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/forum.php?mod=redirect&tid=1&goto=lastpost',
      });
      expect(res.statusCode).toBe(302);
      expect(res.headers.location).toMatch(/^\/forum\.php\?mod=viewthread&tid=1#/);
    } finally {
      await app.close();
      await kernel.shutdown();
    }
  });

  it('revokes session and clears mr_session cookie on member.php?mod=logging&action=logout', async () => {
    const logoutSpy = vi.fn().mockResolvedValue(undefined);
    const { app, kernel } = await createTestApp({ logoutSpy });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/member.php?mod=logging&action=logout&formhash=a1b2c3d4',
        headers: { cookie: `${SESSION_COOKIE_NAME}=raw-token-xyz` },
      });
      expect(res.statusCode).toBe(302);
      expect(res.headers.location).toBe('/forum.php');
      expect(logoutSpy).toHaveBeenCalledWith('raw-token-xyz');
      expect(String(res.headers['set-cookie'] ?? '')).toContain('Max-Age=0');
    } finally {
      await app.close();
      await kernel.shutdown();
    }
  });

  it('returns Discuz XML for member.php?mod=switchstatus, misc.php?mod=report, and sendpm modal', async () => {
    const createReportSpy = vi.fn().mockResolvedValue({ id: 5 });
    const { app, kernel } = await createTestApp({ createReportSpy });
    try {
      const statusRes = await app.inject({
        method: 'GET',
        url: '/member.php?mod=switchstatus&inajax=1',
      });
      expect(statusRes.statusCode).toBe(200);
      expect(statusRes.headers['content-type']).toContain('text/xml');
      expect(statusRes.body).toContain('<root><![CDATA[在线]]></root>');

      const reportForm = await app.inject({
        method: 'GET',
        url: '/misc.php?mod=report&rtype=post&rid=2&tid=1&fid=2&inajax=1',
      });
      expect(reportForm.statusCode).toBe(200);
      expect(reportForm.headers['content-type']).toContain('text/xml');
      expect(reportForm.body).toContain('reportform');

      const reportPost = await app.inject({
        method: 'POST',
        url: '/misc.php?mod=report&reportsubmit=yes&inajax=1',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'rtype=post&rid=2&tid=1&fid=2&message=Spam+post',
      });
      expect(reportPost.statusCode).toBe(200);
      expect(createReportSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          reporterId: 1,
          targetType: 'post',
          targetId: 2,
          reason: 'Spam post',
        }),
      );

      const pmModal = await app.inject({
        method: 'GET',
        url: '/home.php?mod=spacecp&ac=pm&op=showmsg&touid=2&inajax=1',
      });
      expect(pmModal.statusCode).toBe(200);
      expect(pmModal.headers['content-type']).toContain('text/xml');
      expect(pmModal.body).toContain('pmform_modal');
    } finally {
      await app.close();
      await kernel.shutdown();
    }
  });
});
