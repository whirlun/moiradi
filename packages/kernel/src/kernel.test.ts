import { definePlugin, z } from '@moiradi/plugin-sdk';
import { describe, expect, it, vi } from 'vitest';
import { MoiradiKernel } from './kernel.js';
import { resolveRenderEngine } from './render-mode.js';

describe('MoiradiKernel', () => {
  it('boots plugins in topological dependency order and shuts down in reverse', async () => {
    const trace: string[] = [];
    const kernel = new MoiradiKernel();

    const pluginB = definePlugin({
      manifest: {
        id: '@moiradi/plugin-b',
        name: 'Plugin B',
        version: '1.0.0',
        requires: { '@moiradi/plugin-a': '^1.0.0' },
      },
      boot() {
        trace.push('boot:b');
      },
      shutdown() {
        trace.push('shutdown:b');
      },
    });

    const pluginA = definePlugin({
      manifest: {
        id: '@moiradi/plugin-a',
        name: 'Plugin A',
        version: '1.0.0',
      },
      boot() {
        trace.push('boot:a');
      },
      shutdown() {
        trace.push('shutdown:a');
      },
    });

    // Intentionally register dependent before dependency
    kernel.registerPlugin(pluginB);
    kernel.registerPlugin(pluginA);

    await kernel.start();
    await kernel.shutdown();

    expect(trace).toEqual(['boot:a', 'boot:b', 'shutdown:b', 'shutdown:a']);
  });

  it('rejects circular plugin dependencies', async () => {
    const kernel = new MoiradiKernel();

    kernel.registerPlugin(
      definePlugin({
        manifest: { id: 'a', name: 'A', version: '1.0.0', requires: { b: '^1.0.0' } },
      }),
    );
    kernel.registerPlugin(
      definePlugin({
        manifest: { id: 'b', name: 'B', version: '1.0.0', requires: { a: '^1.0.0' } },
      }),
    );

    await expect(kernel.start()).rejects.toThrow(/Circular plugin dependency/);
  });

  it('isolates failing plugin hooks without crashing other plugins', async () => {
    const errorSpy = vi.fn();
    const kernel = new MoiradiKernel({
      logger: { info: vi.fn(), warn: vi.fn(), error: errorSpy },
    });

    kernel.registerPlugin(
      definePlugin({
        manifest: { id: 'broken', name: 'Broken', version: '1.0.0' },
        register(ctx) {
          ctx.hooks.register(
            'content.render',
            () => {
              throw new Error('boom');
            },
            10,
          );
        },
      }),
    );

    kernel.registerPlugin(
      definePlugin({
        manifest: { id: 'healthy', name: 'Healthy', version: '1.0.0' },
        register(ctx) {
          ctx.hooks.register<string, unknown>('content.render', (val) => `${val}!`, 20);
        },
      }),
    );

    await kernel.start();
    const result = await kernel.applyHook('content.render', 'hello', {});

    expect(result).toBe('hello!');
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it('creates checkpoints and rolls back plugin states and settings atomically', async () => {
    const kernel = new MoiradiKernel();

    kernel.registerPlugin(
      definePlugin({
        manifest: { id: 'checkin', name: 'Checkin', version: '1.0.0' },
        settingsSchema: z.object({ reward: z.number().int().default(5) }),
      }),
      { reward: 5 },
    );

    await kernel.start();
    const cp = kernel.createCheckpoint('before-upgrade');

    kernel.updatePluginSettings('checkin', { reward: 99 });
    kernel.registerPlugin(
      definePlugin({
        manifest: { id: 'bad-new-plugin', name: 'Bad', version: '1.0.0' },
      }),
    );

    kernel.rollbackToCheckpoint(cp.id);

    expect(kernel.getPluginState('checkin')).toBe('active');
    expect(kernel.getPluginState('bad-new-plugin')).toBe('rolled_back');
  });

  it('captures boot timings, service ownership, hooks, and warnings in getDiagnostics()', async () => {
    const kernel = new MoiradiKernel({
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });

    kernel.registerPlugin(
      definePlugin({
        manifest: { id: '@moiradi/plugin-demo', name: 'Demo', version: '1.0.0', ring: 1 },
        boot(ctx) {
          ctx.services.provide('demo.service', { ok: true });
          ctx.hooks.register('demo.hook', (v) => v, 50);
          ctx.logger.warn('Optional store missing; running in degraded mode');
        },
      }),
    );

    await kernel.start();
    const diag = kernel.getDiagnostics();

    expect(diag.startedAt).toBeTruthy();
    expect(diag.plugins).toHaveLength(1);
    expect(diag.plugins[0]?.id).toBe('@moiradi/plugin-demo');
    expect(diag.plugins[0]?.bootDurationMs).toBeGreaterThanOrEqual(0);
    expect(diag.plugins[0]?.providedServices).toEqual(['demo.service']);
    expect(diag.plugins[0]?.warnings).toEqual(['Optional store missing; running in degraded mode']);
    expect(diag.services).toEqual([
      { token: 'demo.service', ownerPluginId: '@moiradi/plugin-demo' },
    ]);
    expect(diag.hooks).toEqual([
      { hookName: 'demo.hook', owners: [{ pluginId: '@moiradi/plugin-demo', priority: 50 }] },
    ]);
  });
});

describe('resolveRenderEngine', () => {
  it('supports all-native, all-classic, and hybrid operation modes', () => {
    expect(resolveRenderEngine('all-native', '/forum.php?mod=viewthread&tid=1')).toBe('native-ts');
    expect(resolveRenderEngine('all-native', '/t/1')).toBe('native-ts');

    expect(resolveRenderEngine('all-classic', '/t/1')).toBe('discuz-php');
    expect(resolveRenderEngine('all-classic', '/thread-1-1-1.html')).toBe('discuz-php');

    expect(resolveRenderEngine('hybrid', '/t/1')).toBe('native-ts');
    expect(resolveRenderEngine('hybrid', '/')).toBe('native-ts');
    expect(resolveRenderEngine('hybrid', '/forum.php?mod=index')).toBe('discuz-php');
    expect(resolveRenderEngine('hybrid', '/thread-42-1-1.html')).toBe('discuz-php');
  });
});
