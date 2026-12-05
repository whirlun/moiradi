import { type ScopedLocaleCatalogs, type SlotNode, definePlugin, z } from '@moiradi/plugin-sdk';
import { type OAuthProfileFetcher, createDefaultOAuthProfileFetcher } from './providers.js';

export const OAUTH_PLUGIN_ID = '@moiradi/plugin-oauth';
export const OAUTH_PROFILE_FETCHER_TOKEN = 'plugin.oauth.profileFetcher';

export const OAUTH_CATALOGS: ScopedLocaleCatalogs = {
  'en-US': {
    pageTitle: 'Social Login & Connected Accounts',
    pageDesc: 'Sign in or link external identity providers.',
    noProvidersTitle: 'No OAuth providers configured',
    noProvidersBody: 'An administrator can enable GitHub or Google login in AdminCP → Plugins.',
    signInWith: 'Continue with {{provider}}',
    linkProvider: 'Link {{provider}}',
    headerSocialLogin: 'Social Login',
  },
  'zh-CN': {
    pageTitle: '第三方登录与账号绑定',
    pageDesc: '使用外部社交账号快捷登录或绑定当前账户。',
    noProvidersTitle: '尚未配置第三方登录',
    noProvidersBody: '管理员可在后台 → 插件管理中启用 GitHub 或 Google 登录。',
    signInWith: '使用 {{provider}} 登录',
    linkProvider: '绑定 {{provider}}',
    headerSocialLogin: '社交登录',
  },
};

export const oauthSettingsSchema = z.object({
  publicBaseUrl: z.string().min(1).default('http://localhost:3000'),
  allowAutoRegister: z.boolean().default(true),
  githubEnabled: z.boolean().default(false),
  githubClientId: z.string().default(''),
  githubClientSecret: z.string().default(''),
  googleEnabled: z.boolean().default(false),
  googleClientId: z.string().default(''),
  googleClientSecret: z.string().default(''),
});

export type OAuthSettings = z.infer<typeof oauthSettingsSchema>;

/**
 * Declarative Ring-2 OAuth Provider Pack (GitHub & Google).
 * All OAuth2 protocol security (PKCE, signed HttpOnly state cookies via `@fastify/oauth2`,
 * verified-email linking, and `mr_session` issuance) is owned by Ring-0 kernel & server.
 */
export const oauthPlugin = definePlugin({
  manifest: {
    id: OAUTH_PLUGIN_ID,
    name: 'OAuth / Social Login',
    version: '0.1.0',
    ring: 2,
  },
  settingsSchema: oauthSettingsSchema,

  async register(ctx) {
    const fetcher = ctx.services.has(OAUTH_PROFILE_FETCHER_TOKEN)
      ? ctx.services.get<OAuthProfileFetcher>(OAUTH_PROFILE_FETCHER_TOKEN)
      : createDefaultOAuthProfileFetcher();

    ctx.auth.registerOAuthProvider({
      id: 'github',
      displayName: 'GitHub',
      authorizeHost: 'https://github.com',
      authorizePath: '/login/oauth/authorize',
      tokenHost: 'https://github.com',
      tokenPath: '/login/oauth/access_token',
      scopes: ['read:user', 'user:email'],
      pkce: false,
      getConfig: async () => {
        const s = await ctx.getSettings();
        return {
          enabled: s.githubEnabled,
          clientId: s.githubClientId,
          clientSecret: s.githubClientSecret,
          publicBaseUrl: s.publicBaseUrl,
          allowAutoRegister: s.allowAutoRegister,
        };
      },
      fetchProfile: (accessToken) => fetcher.fetchProfile('github', accessToken),
    });

    ctx.auth.registerOAuthProvider({
      id: 'google',
      displayName: 'Google',
      authorizeHost: 'https://accounts.google.com',
      authorizePath: '/o/oauth2/v2/auth',
      tokenHost: 'https://oauth2.googleapis.com',
      tokenPath: '/token',
      scopes: ['openid', 'email', 'profile'],
      pkce: 'S256',
      getConfig: async () => {
        const s = await ctx.getSettings();
        return {
          enabled: s.googleEnabled,
          clientId: s.googleClientId,
          clientSecret: s.googleClientSecret,
          publicBaseUrl: s.publicBaseUrl,
          allowAutoRegister: s.allowAutoRegister,
        };
      },
      fetchProfile: (accessToken) => fetcher.fetchProfile('google', accessToken),
    });

    const listEnabled = async (): Promise<
      ReadonlyArray<{ readonly id: 'github' | 'google'; readonly displayName: string }>
    > => {
      const s = await ctx.getSettings();
      const out: Array<{ readonly id: 'github' | 'google'; readonly displayName: string }> = [];
      if (s.githubEnabled && s.githubClientId.trim() && s.githubClientSecret.trim()) {
        out.push({ id: 'github', displayName: 'GitHub' });
      }
      if (s.googleEnabled && s.googleClientId.trim() && s.googleClientSecret.trim()) {
        out.push({ id: 'google', displayName: 'Google' });
      }
      return out;
    };

    ctx.slots.register('login.providers', {
      priority: 100,
      resolveNative: async (viewer) => {
        if (viewer.userId !== null) return null;
        const providers = await listEnabled();
        if (providers.length === 0) return null;
        const t = ctx.i18n.createTranslator(viewer.locale, OAUTH_CATALOGS);
        return providers.map((p) => ({
          kind: 'link' as const,
          id: `oauth-login-btn-${p.id}`,
          label: t('signInWith', { provider: p.displayName }),
          href: `/api/v1/auth/oauth/${p.id}/start`,
          tone: 'neutral' as const,
        }));
      },
    });

    ctx.slots.register('header.actions', {
      priority: 120,
      resolveNative: async (viewer) => {
        if (viewer.userId !== null) return null;
        const providers = await listEnabled();
        if (providers.length === 0) return null;
        const t = ctx.i18n.createTranslator(viewer.locale, OAUTH_CATALOGS);
        return {
          kind: 'link',
          id: 'oauth-header-link',
          label: t('headerSocialLogin'),
          href: '/p/oauth',
          tone: 'neutral',
        };
      },
    });

    ctx.pages.register({
      slug: 'oauth',
      resolve: async (viewer) => {
        const t = ctx.i18n.createTranslator(viewer.locale, OAUTH_CATALOGS);
        const providers = await listEnabled();
        const nodes: SlotNode[] = [];

        if (providers.length === 0) {
          nodes.push({
            kind: 'card',
            id: 'oauth-empty',
            title: t('noProvidersTitle'),
            body: t('noProvidersBody'),
            tone: 'neutral',
          });
        } else {
          for (const p of providers) {
            nodes.push({
              kind: 'card',
              id: `oauth-provider-${p.id}`,
              title: p.displayName,
              ctaLabel:
                viewer.userId === null
                  ? t('signInWith', { provider: p.displayName })
                  : t('linkProvider', { provider: p.displayName }),
              ctaHref: `/api/v1/auth/oauth/${p.id}/start`,
              tone: viewer.userId === null ? 'primary' : 'neutral',
            });
          }
        }

        return {
          title: t('pageTitle'),
          description: t('pageDesc'),
          nodes,
        };
      },
    });
  },

  boot(ctx) {
    ctx.logger.info('OAuth / Social Login Ring-2 provider pack booted');
  },
});

export * from './providers.js';
export default oauthPlugin;
