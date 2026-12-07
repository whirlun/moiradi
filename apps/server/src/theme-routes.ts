import type { ThemeStore } from '@moiradi/db';
import type { ThemeRegistry } from '@moiradi/kernel';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

const updateAppearanceBodySchema = z.object({
  desktopThemeId: z.string().min(1).max(128).nullable().optional(),
  mobileThemeId: z.string().min(1).max(128).nullable().optional(),
  colorScheme: z.string().min(1).max(64).nullable().optional(),
  renderMode: z.enum(['site-default', 'all-native', 'all-classic', 'hybrid']).optional(),
});

function requireUserId(request: FastifyRequest, reply: FastifyReply): number | null {
  if (!request.auth || request.auth.userId === null) {
    reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Authentication required.' });
    return null;
  }
  return request.auth.userId;
}

/**
 * Pure Ring-0 Host routes for active Theme discovery and per-user appearance preferences.
 */
export function registerThemeRoutes(
  app: FastifyInstance,
  deps: {
    readonly themeRegistry?: ThemeRegistry;
    readonly themeStore?: ThemeStore;
  },
): void {
  const api = app.withTypeProvider<ZodTypeProvider>();

  if (deps.themeRegistry) {
    const registry = deps.themeRegistry;
    api.get('/api/v1/themes', async () => ({
      themes: registry.list().filter((t) => t.status === 'active'),
    }));
  }

  if (deps.themeStore) {
    const themeStore = deps.themeStore;
    api.get('/api/v1/appearance', async (request, reply) => {
      const userId = requireUserId(request, reply);
      if (userId === null) return;
      const existing = await themeStore.getUserAppearance(userId);
      return (
        existing ?? {
          userId,
          desktopThemeId: null,
          mobileThemeId: null,
          colorScheme: null,
          renderMode: 'site-default' as const,
        }
      );
    });

    api.patch(
      '/api/v1/appearance',
      { schema: { body: updateAppearanceBodySchema } },
      async (request, reply) => {
        const userId = requireUserId(request, reply);
        if (userId === null) return;
        const current = (await themeStore.getUserAppearance(userId)) ?? {
          userId,
          desktopThemeId: null,
          mobileThemeId: null,
          colorScheme: null,
          renderMode: 'site-default' as const,
        };
        return themeStore.upsertUserAppearance({
          userId,
          desktopThemeId:
            request.body.desktopThemeId !== undefined
              ? request.body.desktopThemeId
              : current.desktopThemeId,
          mobileThemeId:
            request.body.mobileThemeId !== undefined
              ? request.body.mobileThemeId
              : current.mobileThemeId,
          colorScheme:
            request.body.colorScheme !== undefined ? request.body.colorScheme : current.colorScheme,
          renderMode:
            request.body.renderMode !== undefined ? request.body.renderMode : current.renderMode,
        });
      },
    );
  }
}
