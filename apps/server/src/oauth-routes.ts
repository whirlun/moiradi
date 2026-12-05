import fastifyCookie from '@fastify/cookie';
import fastifyOauth2, { type OAuth2Namespace } from '@fastify/oauth2';
import type { OAuthAccountRecord, OAuthAccountStore } from '@moiradi/db';
import type { AuthService, MoiradiKernel } from '@moiradi/kernel';
import type { OAuthProviderRegistration } from '@moiradi/plugin-sdk';
import type { FastifyInstance } from 'fastify';
import { serializeSessionCookie } from './auth-routes.js';

export interface OAuthRoutesOptions {
  readonly authService: AuthService;
  readonly oauthAccountStore?: OAuthAccountStore;
  readonly sessionSecret: string;
  readonly isProduction: boolean;
  /** Optional test hook to override token exchange without live HTTP calls to GitHub/Google. */
  readonly exchangeTokenOverride?: (
    providerId: string,
    code: string,
  ) => Promise<{ readonly accessToken: string }>;
}

interface ProviderRuntimeBox {
  clientId: string;
  clientSecret: string;
  callbackUri: string;
}

class InMemoryOAuthAccountStore implements OAuthAccountStore {
  private nextId = 1;
  private readonly records: OAuthAccountRecord[] = [];

  async findByProviderAccount(provider: string, providerAccountId: string) {
    return (
      this.records.find(
        (r) => r.provider === provider && r.providerAccountId === providerAccountId,
      ) ?? null
    );
  }

  async listByUser(userId: number) {
    return this.records.filter((r) => r.userId === userId);
  }

  async upsertLink(input: {
    readonly userId: number;
    readonly provider: string;
    readonly providerAccountId: string;
    readonly email: string | null;
    readonly profileJson?: Record<string, unknown> | null;
    readonly linkedAt: Date;
  }) {
    const existingIdx = this.records.findIndex(
      (r) => r.provider === input.provider && r.providerAccountId === input.providerAccountId,
    );
    const next: OAuthAccountRecord = {
      id: existingIdx >= 0 ? (this.records[existingIdx]?.id ?? this.nextId++) : this.nextId++,
      userId: input.userId,
      provider: input.provider,
      providerAccountId: input.providerAccountId,
      email: input.email,
      profileJson: input.profileJson ?? null,
      linkedAt: input.linkedAt,
    };
    if (existingIdx >= 0) {
      this.records[existingIdx] = next;
    } else {
      this.records.push(next);
    }
    return next;
  }

  async unlink(userId: number, provider: string) {
    const idx = this.records.findIndex((r) => r.userId === userId && r.provider === provider);
    if (idx === -1) return false;
    this.records.splice(idx, 1);
    return true;
  }
}

const OAUTH_CTX_COOKIE = 'mr_oauth_ctx';

function sanitizeReturnTo(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return fallback;
  return trimmed;
}

function toNamespaceKey(providerId: string): `oauth2${Capitalize<string>}` {
  const safe = providerId.replace(/[^a-zA-Z0-9]/g, '');
  const capitalized = (safe.charAt(0).toUpperCase() + safe.slice(1)) as Capitalize<string>;
  return `oauth2${capitalized}`;
}

function getOAuth2Namespace(app: FastifyInstance, key: string): OAuth2Namespace | undefined {
  return (app as unknown as Record<string, OAuth2Namespace | undefined>)[key];
}

/**
 * Registers Ring-0 OAuth2 routes backed by official `@fastify/oauth2` + `@fastify/cookie`
 * and `mr_user_oauth_accounts`. Ring-2 plugins simply register provider definitions via
 * `ctx.auth.registerOAuthProvider(...)` without implementing any OAuth protocol or session logic.
 */
export async function registerOAuthRoutes(
  app: FastifyInstance,
  kernel: MoiradiKernel,
  options: OAuthRoutesOptions,
): Promise<void> {
  const accountStore = options.oauthAccountStore ?? new InMemoryOAuthAccountStore();

  await app.register(fastifyCookie, {
    secret: options.sessionSecret,
  });

  const providerBoxes = new Map<string, ProviderRuntimeBox>();
  const providers = kernel.listOAuthProviders();

  for (const provider of providers) {
    const box: ProviderRuntimeBox = {
      clientId: 'unconfigured',
      clientSecret: 'unconfigured',
      callbackUri: `http://localhost:3000/api/v1/auth/oauth/${provider.id}/callback`,
    };
    providerBoxes.set(provider.id, box);

    const nsName = toNamespaceKey(provider.id);
    const clientProxy = {
      get id() {
        return box.clientId;
      },
      get secret() {
        return box.clientSecret;
      },
    };

    await app.register(fastifyOauth2, {
      name: nsName,
      scope: [...provider.scopes],
      credentials: {
        client: clientProxy,
        auth: {
          authorizeHost: provider.authorizeHost,
          authorizePath: provider.authorizePath,
          tokenHost: provider.tokenHost,
          tokenPath: provider.tokenPath,
        },
      },
      callbackUri: () => box.callbackUri,
      ...(provider.pkce !== false ? { pkce: 'S256' as const } : {}),
      redirectStateCookieName: `mr_oauth_state_${provider.id}`,
      verifierCookieName: `mr_oauth_verifier_${provider.id}`,
      cookie: {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: options.isProduction,
        signed: true,
      },
    });
  }

  async function resolveActiveProvider(providerId: string): Promise<{
    readonly provider: OAuthProviderRegistration;
    readonly config: Awaited<ReturnType<OAuthProviderRegistration['getConfig']>>;
    readonly box: ProviderRuntimeBox;
    readonly nsKey: `oauth2${Capitalize<string>}`;
  } | null> {
    const provider = kernel.getOAuthProvider(providerId);
    if (!provider) return null;
    const box = providerBoxes.get(provider.id);
    if (!box) return null;
    const config = await provider.getConfig();
    if (!config.enabled || !config.clientId.trim() || !config.clientSecret.trim()) {
      return null;
    }
    box.clientId = config.clientId.trim();
    box.clientSecret = config.clientSecret.trim();
    box.callbackUri = `${config.publicBaseUrl.replace(/\/+$/, '')}/api/v1/auth/oauth/${provider.id}/callback`;
    return { provider, config, box, nsKey: toNamespaceKey(provider.id) };
  }

  app.get('/api/v1/auth/oauth/providers', async () => {
    const active: Array<{
      readonly id: string;
      readonly displayName: string;
      readonly startUrl: string;
    }> = [];
    for (const p of kernel.listOAuthProviders()) {
      const cfg = await p.getConfig();
      if (cfg.enabled && cfg.clientId.trim() && cfg.clientSecret.trim()) {
        active.push({
          id: p.id,
          displayName: p.displayName,
          startUrl: `/api/v1/auth/oauth/${p.id}/start`,
        });
      }
    }
    return { providers: active };
  });

  app.get('/api/v1/auth/oauth/:provider/start', async (request, reply) => {
    const { provider: providerId = '' } = (request.params ?? {}) as Record<string, string>;
    const resolved = await resolveActiveProvider(providerId);
    if (!resolved) {
      return reply.code(404).send({
        error: 'OAUTH_PROVIDER_UNAVAILABLE',
        message: `OAuth provider "${providerId}" is not enabled or configured.`,
      });
    }

    const oauth2 = getOAuth2Namespace(app, resolved.nsKey);
    if (!oauth2) {
      return reply.code(503).send({
        error: 'OAUTH_UNAVAILABLE',
        message: 'OAuth client is not initialized for this provider.',
      });
    }

    const viewerUserId = request.auth?.userId ?? null;
    const { returnTo: rawReturnTo } = (request.query ?? {}) as Record<string, unknown>;
    const returnTo = sanitizeReturnTo(rawReturnTo, viewerUserId !== null ? '/p/oauth' : '/');
    const ctxPayload = JSON.stringify({
      mode: viewerUserId !== null ? 'link' : 'login',
      linkUserId: viewerUserId,
      returnTo,
    });

    reply.setCookie(OAUTH_CTX_COOKIE, ctxPayload, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: options.isProduction,
      signed: true,
      maxAge: 600,
    });

    const authorizeUri = await oauth2.generateAuthorizationUri(request, reply);
    return reply.redirect(authorizeUri, 302);
  });

  app.get('/api/v1/auth/oauth/:provider/callback', async (request, reply) => {
    const { provider: providerId = '' } = (request.params ?? {}) as Record<string, string>;
    const query = (request.query ?? {}) as Record<string, unknown>;
    const { error: oauthError, code } = query;

    if (typeof oauthError === 'string' && oauthError.trim()) {
      reply.clearCookie(OAUTH_CTX_COOKIE, { path: '/' });
      return reply.redirect(`/login?oauth_error=${encodeURIComponent(oauthError.trim())}`, 302);
    }

    const resolved = await resolveActiveProvider(providerId);
    if (!resolved) {
      return reply.code(404).send({
        error: 'OAUTH_PROVIDER_UNAVAILABLE',
        message: `OAuth provider "${providerId}" is not enabled or configured.`,
      });
    }

    const oauth2 = getOAuth2Namespace(app, resolved.nsKey);
    if (!oauth2) {
      return reply.code(503).send({
        error: 'OAUTH_UNAVAILABLE',
        message: 'OAuth client is not initialized for this provider.',
      });
    }

    let accessToken: string;
    try {
      if (options.exchangeTokenOverride) {
        // Still validate @fastify/oauth2's signed browser-bound state cookie!
        const stateCookieName = `mr_oauth_state_${resolved.provider.id}`;
        const rawStateCookie = request.cookies[stateCookieName];
        const unsigned = rawStateCookie
          ? request.unsignCookie(rawStateCookie)
          : { valid: false as const, value: null };
        const { state: rawQueryState } = query;
        const queryState = typeof rawQueryState === 'string' ? rawQueryState : '';
        if (!unsigned.valid || !unsigned.value || unsigned.value !== queryState) {
          throw new Error('Invalid state');
        }
        reply.clearCookie(stateCookieName, { path: '/' });
        const tokenRes = await options.exchangeTokenOverride(
          resolved.provider.id,
          typeof code === 'string' ? code : '',
        );
        accessToken = tokenRes.accessToken;
      } else {
        const tokenObj = await oauth2.getAccessTokenFromAuthorizationCodeFlow(request, reply);
        accessToken = tokenObj.token.access_token;
      }
    } catch (err) {
      reply.clearCookie(OAUTH_CTX_COOKIE, { path: '/' });
      return reply.code(400).send({
        error: 'OAUTH_CALLBACK_FAILED',
        message: err instanceof Error ? err.message : 'OAuth state or token validation failed.',
      });
    }

    // Parse signed flow context cookie (login vs link)
    let mode: 'login' | 'link' = 'login';
    let linkUserId: number | null = null;
    let returnTo = '/';
    const rawCtxCookie = request.cookies[OAUTH_CTX_COOKIE];
    reply.clearCookie(OAUTH_CTX_COOKIE, { path: '/' });
    if (rawCtxCookie) {
      const unsigned = request.unsignCookie(rawCtxCookie);
      if (unsigned.valid && unsigned.value) {
        try {
          const parsed = JSON.parse(unsigned.value) as {
            mode?: string;
            linkUserId?: number | null;
            returnTo?: string;
          };
          if (parsed.mode === 'link' && typeof parsed.linkUserId === 'number') {
            mode = 'link';
            linkUserId = parsed.linkUserId;
          }
          returnTo = sanitizeReturnTo(parsed.returnTo, mode === 'link' ? '/p/oauth' : '/');
        } catch {
          // Fallback to default login mode
        }
      }
    }

    const profile = await resolved.provider.fetchProfile(accessToken);
    const existingLink = await accountStore.findByProviderAccount(
      resolved.provider.id,
      profile.providerAccountId,
    );
    const now = new Date();

    if (mode === 'link' && linkUserId !== null) {
      if (existingLink && existingLink.userId !== linkUserId) {
        return reply.code(409).send({
          error: 'OAUTH_ALREADY_LINKED',
          message: `This ${resolved.provider.displayName} account is already linked to another user.`,
        });
      }
      await accountStore.upsertLink({
        userId: linkUserId,
        provider: resolved.provider.id,
        providerAccountId: profile.providerAccountId,
        email: profile.email,
        profileJson: {
          username: profile.username,
          displayName: profile.displayName,
          avatarUrl: profile.avatarUrl,
        },
        linkedAt: now,
      });
      await kernel.emitEvent('oauth.linked', {
        provider: resolved.provider.id,
        userId: linkUserId,
      });
      return reply.redirect(returnTo, 302);
    }

    // Login mode: existing link -> verified email match -> auto-register
    let userId: number;
    if (existingLink) {
      userId = existingLink.userId;
    } else {
      const matched =
        profile.email && profile.emailVerified
          ? await options.authService.findUserByIdentifier(profile.email)
          : null;
      if (matched) {
        userId = matched.id;
      } else if (resolved.config.allowAutoRegister) {
        const created = await options.authService.provisionExternalUser({
          username: profile.username,
          email: profile.email,
          displayName: profile.displayName,
        });
        userId = created.id;
      } else {
        return reply.redirect('/login?oauth_error=account_not_linked', 302);
      }

      await accountStore.upsertLink({
        userId,
        provider: resolved.provider.id,
        providerAccountId: profile.providerAccountId,
        email: profile.email,
        profileJson: {
          username: profile.username,
          displayName: profile.displayName,
          avatarUrl: profile.avatarUrl,
        },
        linkedAt: now,
      });
    }

    const session = await options.authService.createSessionForUser(userId, {
      ip: request.ip,
      userAgent: String(request.headers['user-agent'] ?? 'Moiradi-OAuth'),
      deviceLabel: `OAuth (${resolved.provider.displayName})`,
    });

    await kernel.emitEvent('oauth.login', { provider: resolved.provider.id, userId });

    reply.header(
      'set-cookie',
      serializeSessionCookie(session.rawToken, {
        maxAgeSec: session.maxAgeSec,
        secure: options.isProduction,
      }),
    );
    return reply.redirect(returnTo, 302);
  });

  app.get('/api/v1/auth/oauth/accounts', async (request, reply) => {
    const userId = request.auth?.userId ?? null;
    if (userId === null) {
      return reply.code(401).send({
        error: 'UNAUTHORIZED',
        message: 'Sign in to view linked OAuth accounts.',
      });
    }
    const accounts = await accountStore.listByUser(userId);
    return { accounts };
  });

  app.post('/api/v1/auth/oauth/unlink', async (request, reply) => {
    const userId = request.auth?.userId ?? null;
    if (userId === null) {
      return reply.code(401).send({
        error: 'UNAUTHORIZED',
        message: 'Sign in to unlink an OAuth account.',
      });
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    const { provider } = body;
    if (typeof provider !== 'string' || !provider.trim()) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: 'A valid provider id is required.',
      });
    }
    const removed = await accountStore.unlink(userId, provider.trim().toLowerCase());
    if (!removed) {
      return reply.code(404).send({
        error: 'OAUTH_LINK_NOT_FOUND',
        message: 'That provider is not linked to your account.',
      });
    }
    await kernel.emitEvent('oauth.unlinked', { provider: provider.trim().toLowerCase(), userId });
    return { ok: true, message: `Unlinked ${provider.trim()} account.` };
  });
}
