import { MoiradiKernel } from '@moiradi/kernel';
import { describe, expect, it } from 'vitest';
import { phpCompatPlugin } from './index.js';

describe('@moiradi/plugin-php-compat', () => {
  it('boots cleanly when database dialect is mysql', async () => {
    const kernel = new MoiradiKernel();
    kernel.registerPlugin(phpCompatPlugin, { dbDialect: 'mysql', legacyTablePrefix: 'pre_' });
    await kernel.start();

    expect(kernel.getPluginState('@moiradi/plugin-php-compat')).toBe('active');
    const svc = kernel.getService<{ getCompatViewsSql: () => readonly unknown[] }>('php-compat');
    expect(svc.getCompatViewsSql()).toHaveLength(17);
  });

  it('fails fast when database dialect is postgres', async () => {
    const kernel = new MoiradiKernel();
    kernel.registerPlugin(phpCompatPlugin, { dbDialect: 'postgres' });

    await expect(kernel.start()).rejects.toThrow(/requires database dialect "mysql"/);
  });
});
