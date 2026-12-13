import type { AuthService, RequestAuthContext } from '@moiradi/kernel';
import { LoginBodySchema } from '@moiradi/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

const changePasswordBodySchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(8).max(256),
});

const registerBodySchema = z.object({
  username: z.string().trim().min(3).max(32),
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(256),
  displayName: z.string().trim().max(64).optional(),
  captchaToken: z.string().max(2048).optional(),
});

const verifyEmailBodySchema = z.object({
  token: z.string().min(1).max(256),
});

const requestPasswordResetBodySchema = z.object({
  identifier: z.string().trim().min(1).max(255),
  captchaToken: z.string().max(2048).optional(),
});

const confirmPasswordResetBodySchema = z.object({
  token: z.string().min(1).max(256),
  newPassword: z.string().min(8).max(256),
});

export const SESSION_COOKIE_NAME = 'mr_session';

declare module 'fastify' {
  interface FastifyRequest {
    auth: RequestAuthContext;
  }
}

export function parseCookieHeader(header: string | undefined): Readonly<Record<string, string>> {
  if (!header) {
    return {};
  }
  const map = new Map<string, string>();
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      map.set(key, decodeURIComponent(val));
    }
  }
  return Object.fromEntries(map.entries());
}

export function serializeSessionCookie(
  token: string,
  options: { readonly maxAgeSec: number; readonly secure: boolean },
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${options.maxAgeSec}`,
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function registerAuthMiddlewareAndRoutes(
  app: FastifyInstance,
  authService: AuthService,
  options: { readonly isProduction: boolean },
): void {
  app.addHook('onRequest', async (request) => {
    const cookies = parseCookieHeader(request.headers.cookie);
    const rawToken = Object.hasOwn(cookies, SESSION_COOKIE_NAME)
      ? cookies[SESSION_COOKIE_NAME]
      : undefined;
    request.auth = await authService.resolveSession(rawToken, request.ip);
  });

  app.get('/api/v1/auth/me', async (request) => ({
    authenticated: request.auth.userId !== null,
    auth: request.auth,
  }));

  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.post(
    '/api/v1/auth/login',
    { schema: { body: LoginBodySchema } },
    async (request, reply) => {
      const result = await authService.loginWithPassword({
        identifier: request.body.identifier,
        password: request.body.password,
        ...(request.body.secques !== undefined ? { secques: request.body.secques } : {}),
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? '',
      });

      if (!result.ok) {
        const status =
          result.code === 'ACCOUNT_INACTIVE' || result.code === 'LOGIN_BLOCKED'
            ? 403
            : result.code === 'REQUIRES_SECQUES'
              ? 428
              : 401;
        return reply.code(status).send({
          error: result.code,
          requiresSecques: result.requiresSecques,
          ...(result.message !== undefined ? { message: result.message } : {}),
        });
      }

      reply.header(
        'Set-Cookie',
        serializeSessionCookie(result.rawToken, {
          maxAgeSec: 60 * 60 * 24 * 30,
          secure: options.isProduction,
        }),
      );

      return reply.code(200).send({
        ok: true,
        upgraded: result.upgraded,
        user: result.user,
      });
    },
  );

  app.post('/api/v1/auth/logout', async (request, reply) => {
    const cookies = parseCookieHeader(request.headers.cookie);
    const rawToken = Object.hasOwn(cookies, SESSION_COOKIE_NAME)
      ? cookies[SESSION_COOKIE_NAME]
      : undefined;
    await authService.logout(rawToken);
    reply.header(
      'Set-Cookie',
      serializeSessionCookie('', { maxAgeSec: 0, secure: options.isProduction }),
    );
    return reply.code(200).send({ ok: true });
  });

  typedApp.post(
    '/api/v1/settings/password',
    { schema: { body: changePasswordBodySchema } },
    async (request, reply) => {
      if (request.auth.userId === null) {
        return reply
          .code(401)
          .send({ error: 'UNAUTHENTICATED', message: 'Authentication required.' });
      }
      const result = await authService.changePassword(
        request.auth.userId,
        request.body.currentPassword,
        request.body.newPassword,
      );
      if (!result.ok) {
        const status = result.code === 'WEAK_PASSWORD' ? 400 : 403;
        const message =
          result.code === 'WEAK_PASSWORD'
            ? 'New password must be at least 8 characters.'
            : 'Current password is incorrect.';
        return reply.code(status).send({ error: result.code, message });
      }
      return { ok: true };
    },
  );

  typedApp.post(
    '/api/v1/auth/register',
    { schema: { body: registerBodySchema } },
    async (request, reply) => {
      const result = await authService.registerWithPassword({
        username: request.body.username,
        email: request.body.email,
        password: request.body.password,
        ...(request.body.displayName !== undefined
          ? { displayName: request.body.displayName }
          : {}),
        ...(request.body.captchaToken !== undefined
          ? { captchaToken: request.body.captchaToken }
          : {}),
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? '',
      });

      if (!result.ok) {
        const status =
          result.code === 'USERNAME_TAKEN' || result.code === 'EMAIL_TAKEN'
            ? 409
            : result.code === 'REGISTRATION_BLOCKED'
              ? 403
              : result.code === 'REGISTRATION_UNAVAILABLE'
                ? 503
                : 400;
        return reply.code(status).send({ error: result.code, message: result.message });
      }

      if (result.rawToken) {
        reply.header(
          'Set-Cookie',
          serializeSessionCookie(result.rawToken, {
            maxAgeSec: 60 * 60 * 24 * 30,
            secure: options.isProduction,
          }),
        );
      }

      return reply.code(201).send({
        ok: true,
        user: result.user,
        requiresEmailVerification: result.requiresEmailVerification,
        ...(!options.isProduction && result.verificationToken
          ? { devVerificationToken: result.verificationToken }
          : {}),
      });
    },
  );

  typedApp.post(
    '/api/v1/auth/verify-email',
    { schema: { body: verifyEmailBodySchema } },
    async (request, reply) => {
      const result = await authService.verifyEmailToken(request.body.token);
      if (!result.ok) {
        return reply.code(400).send({
          error: result.code,
          message: 'Verification link is invalid or has expired.',
        });
      }
      return { ok: true };
    },
  );

  typedApp.post(
    '/api/v1/auth/password-reset/request',
    { schema: { body: requestPasswordResetBodySchema } },
    async (request, reply) => {
      const result = await authService.requestPasswordReset({
        identifier: request.body.identifier,
        ip: request.ip,
        ...(request.body.captchaToken !== undefined
          ? { captchaToken: request.body.captchaToken }
          : {}),
      });
      if (!result.ok) {
        return reply.code(400).send({ error: result.code, message: result.message });
      }
      return {
        ok: true,
        ...(!options.isProduction && result.resetToken ? { devResetToken: result.resetToken } : {}),
      };
    },
  );

  typedApp.post(
    '/api/v1/auth/password-reset/confirm',
    { schema: { body: confirmPasswordResetBodySchema } },
    async (request, reply) => {
      const result = await authService.confirmPasswordReset({
        token: request.body.token,
        newPassword: request.body.newPassword,
      });
      if (!result.ok) {
        return reply.code(400).send({ error: result.code, message: result.message });
      }
      return { ok: true };
    },
  );
}
