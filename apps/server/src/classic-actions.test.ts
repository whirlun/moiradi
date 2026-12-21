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
  readonly changePasswordSpy?: ReturnType<typeof vi.fn>;
  readonly requestPasswordResetSpy?: ReturnType<typeof vi.fn>;
  readonly updateUserProfileSpy?: ReturnType<typeof vi.fn>;
  readonly createReportSpy?: ReturnType<typeof vi.fn>;
  readonly markAllReadSpy?: ReturnType<typeof vi.fn>;
  readonly listPosts?: () => Promise<{
    readonly items: readonly { readonly id: number; readonly threadId: number }[];
    readonly total: number;
  }>;
}) {
  const kernel = new MoiradiKernel();
  kernel.registerCorePlugin(coreForumPlugin);
  kernel.registerCorePlugin(coreAdminPlugin);
  kernel.registerCorePlugin(phpCompatPlugin);
  const markAllReadSpy = overrides?.markAllReadSpy ?? vi.fn().mockResolvedValue(1);
  kernel.registerCorePlugin({
    manifest: {
      id: 'test-notif-stub',
      name: 'Test Notification Stub',
      version: '1.0.0',
    },
    register(ctx) {
      ctx.services.provide('notifications.service', { markAllRead: markAllReadSpy });
    },
  });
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
  const changePasswordSpy = overrides?.changePasswordSpy ?? vi.fn().mockResolvedValue({ ok: true });
  const requestPasswordResetSpy =
    overrides?.requestPasswordResetSpy ?? vi.fn().mockResolvedValue({ ok: true });
  const updateUserProfileSpy = overrides?.updateUserProfileSpy ?? vi.fn().mockResolvedValue({});
  const createReportSpy = overrides?.createReportSpy ?? vi.fn().mockResolvedValue({ id: 99 });

  registerStranglerGateway(app, {
    renderMode: 'hybrid',
    kernel,
    themeRegistry,
    authService: {
      logout: logoutSpy,
      changePassword: changePasswordSpy,
      requestPasswordReset: requestPasswordResetSpy,
    } as never,
    userProfileStore: {
      updateUserProfile: updateUserProfileSpy,
      findPublicProfilesByIds: vi.fn().mockResolvedValue(new Map()),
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

  return {
    app,
    logoutSpy,
    changePasswordSpy,
    requestPasswordResetSpy,
    updateUserProfileSpy,
    createReportSpy,
    markAllReadSpy,
    kernel,
  };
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
      expect(statusRes.body).toContain('隐身');
      expect(String(statusRes.headers['set-cookie'] ?? '')).toContain('dz_invisible=1');

      const statusBackRes = await app.inject({
        method: 'GET',
        url: '/member.php?mod=switchstatus&inajax=1',
        headers: { cookie: 'dz_invisible=1' },
      });
      expect(statusBackRes.statusCode).toBe(200);
      expect(statusBackRes.body).toContain('在线');
      expect(String(statusBackRes.headers['set-cookie'] ?? '')).toContain('dz_invisible=0');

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

  it('handles op=password without wiping profile fields, lostpasswd, avatar, friend selector, and notice ignore', async () => {
    const changePasswordSpy = vi.fn().mockResolvedValue({ ok: true });
    const updateUserProfileSpy = vi.fn().mockResolvedValue({});
    const markAllReadSpy = vi.fn().mockResolvedValue(2);
    const { app, kernel } = await createTestApp({
      changePasswordSpy,
      updateUserProfileSpy,
      markAllReadSpy,
    });
    try {
      const pwRes = await app.inject({
        method: 'POST',
        url: '/home.php?mod=spacecp&ac=profile',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload:
          'oldpassword=OldPass123!&newpassword=NewPass456!&newpassword2=NewPass456!&passwordsubmit=true',
      });
      expect(pwRes.statusCode).toBe(302);
      expect(pwRes.headers.location).toBe('/home.php?mod=spacecp&ac=profile&op=password&saved=1');
      expect(changePasswordSpy).toHaveBeenCalledWith(1, 'OldPass123!', 'NewPass456!');
      expect(updateUserProfileSpy).not.toHaveBeenCalled();

      const partialProfile = await app.inject({
        method: 'POST',
        url: '/home.php?mod=spacecp&ac=profile&op=contact',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'location=Kyoto',
      });
      expect(partialProfile.statusCode).toBe(302);
      expect(updateUserProfileSpy).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ location: 'Kyoto' }),
      );
      const patchArg = updateUserProfileSpy.mock.calls[0]?.[1] as Record<string, unknown>;
      expect('bio' in patchArg).toBe(false);

      const lostPwRes = await app.inject({
        method: 'POST',
        url: '/member.php?mod=lostpasswd&lostpwsubmit=yes&infloat=yes&inajax=1',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'email=alice@example.com&username=alice',
      });
      expect(lostPwRes.statusCode).toBe(200);
      expect(lostPwRes.headers['content-type']).toContain('text/xml');
      expect(lostPwRes.body).toContain('密码重置说明已发送');

      const friendSelRes = await app.inject({
        method: 'GET',
        url: '/home.php?mod=spacecp&ac=friend&op=getinviteuser&inajax=1&page=1&gid=-1',
      });
      expect(friendSelRes.statusCode).toBe(200);
      expect(friendSelRes.body).toContain('"userdata":{}');

      const ignoreGet = await app.inject({
        method: 'GET',
        url: '/home.php?mod=spacecp&ac=common&op=ignore&authorid=2&inajax=1',
      });
      expect(ignoreGet.statusCode).toBe(200);
      expect(ignoreGet.body).toContain('ignoreform');

      const ignorePost = await app.inject({
        method: 'POST',
        url: '/home.php?mod=spacecp&ac=common&op=ignore&ignoresubmit=yes&inajax=1',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'ignoresubmit=yes',
      });
      expect(ignorePost.statusCode).toBe(200);
      expect(markAllReadSpy).toHaveBeenCalledWith(1);

      const avatarRes = await app.inject({
        method: 'POST',
        url: '/home.php?mod=spacecp&ac=avatar',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'avatarUrl=https%3A%2F%2Fexample.com%2Fa.png',
      });
      expect(avatarRes.statusCode).toBe(302);
      expect(avatarRes.headers.location).toBe('/home.php?mod=spacecp&ac=avatar&saved=1');

      const searchPrg = await app.inject({
        method: 'POST',
        url: '/search.php?searchsubmit=yes',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'mod=forum&srchtxt=Welcome&searchsubmit=true',
      });
      expect(searchPrg.statusCode).toBe(302);
      expect(searchPrg.headers.location).toBe(
        '/search.php?mod=forum&searchsubmit=yes&srchtxt=Welcome',
      );
    } finally {
      await app.close();
      await kernel.shutdown();
    }
  });
});
