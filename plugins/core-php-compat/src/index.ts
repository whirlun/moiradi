import { generateCompatTeardownSql, generateCompatViewsSql } from '@moiradi/db';
import { definePlugin, z } from '@moiradi/plugin-sdk';
import { DbDialectSchema, MoiradiError } from '@moiradi/shared';

export * from './bridge-protocol.js';
export * from './classic-router.js';
export * from './gateway.js';
export * from './hook-bridge.js';
export * from './php-host-client.js';

export const PhpCompatSettingsSchema = z.object({
  dbDialect: DbDialectSchema.default('mysql'),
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
    if (settings.dbDialect !== 'mysql') {
      throw new MoiradiError(
        'PHP_COMPAT_REQUIRES_MYSQL',
        `"@moiradi/plugin-php-compat" requires database dialect "mysql" (received "${settings.dbDialect}"). Discuz! legacy PHP plugins use mysqli and MySQL compatibility views.`,
        500,
      );
    }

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
