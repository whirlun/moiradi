import { generateCompatTeardownSql, generateCompatViewsSql } from '@moiradi/db';
import { definePlugin, z } from '@moiradi/plugin-sdk';

export const PhpCompatSettingsSchema = z.object({
  socketPath: z.string().default('/run/moiradi/php-host.sock'),
  legacyTablePrefix: z.string().default('pre_'),
});

export const phpCompatPlugin = definePlugin({
  manifest: {
    id: '@moiradi/plugin-php-compat',
    name: 'Discuz! PHP Compatibility Host',
    version: '0.1.0',
    ring: 1,
  },
  settingsSchema: PhpCompatSettingsSchema,

  async register(ctx) {
    const settings = await ctx.getSettings();
    ctx.services.provide('php-compat', {
      getCompatViewsSql: () => generateCompatViewsSql(settings.legacyTablePrefix),
      getTeardownSql: () => generateCompatTeardownSql(settings.legacyTablePrefix),
      socketPath: settings.socketPath,
    });
  },

  boot(ctx) {
    ctx.logger.info('PHP Compatibility Host plugin booted (Phase 0 skeleton)');
  },
});
