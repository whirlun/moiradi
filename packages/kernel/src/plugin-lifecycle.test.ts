import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { definePlugin, z } from '@moiradi/plugin-sdk';
import { SUPPORTED_LOCALES, createTranslator, resolveLocale } from '@moiradi/shared';
import { describe, expect, it, vi } from 'vitest';
import { MoiradiKernel } from './kernel.js';
import { installPluginFromModule } from './plugin-loader.js';

describe('Ring-2 plugin live lifecycle, teardown, scoped i18n & dynamic ESM loader', () => {
  it('cleanly tears down hooks, slots, events, and services on disablePlugin() and restores on enablePlugin()', async () => {
    const shutdownSpy = vi.fn();
    const eventSpy = vi.fn();
    const kernel = new MoiradiKernel();

    kernel.registerPlugin(
      definePlugin({
        manifest: { id: '@moiradi/plugin-core-demo', name: 'Core Demo', version: '0.1.0', ring: 1 },
      }),
    );

    kernel.registerPlugin(
      definePlugin({
        manifest: {
          id: '@moiradi/plugin-ring2-demo',
          name: 'Ring-2 Demo',
          version: '0.1.0',
          ring: 2,
        },
        settingsSchema: z.object({ bonus: z.number().default(5) }),
        register(ctx) {
          const t = ctx.i18n.createTranslator('zh-CN', {
            'zh-CN': { badge: '签到 +{{pts}}' },
            'en-US': { badge: 'Check-in +{{pts}}' },
          });
          ctx.services.provide('demo:svc', { ok: true });
          ctx.hooks.register<string, unknown>('demo.text', (val) => `${val}!`);
          ctx.events.on('demo.ping', eventSpy);
          ctx.slots.register('header.actions', {
            resolveNative: async () => {
              const s = await ctx.getSettings();
              return { kind: 'badge', label: t('badge', { pts: s.bonus }) };
            },
          });
        },
        shutdown() {
          shutdownSpy();
        },
      }),
      { bonus: 10 },
    );

    await kernel.start();

    // Active before disable
    expect(kernel.isPluginActive('@moiradi/plugin-ring2-demo')).toBe(true);
    expect(kernel.hasSlot('header.actions')).toBe(true);
    expect(await kernel.applyHook('demo.text', 'hi', {})).toBe('hi!');
    await kernel.emitEvent('demo.ping', { n: 1 });
    expect(eventSpy).toHaveBeenCalledTimes(1);

    const nodesActive = await kernel.resolveSlotNodes('header.actions', {
      userId: 1,
      username: 'alice',
      roleSlugs: ['member'],
      locale: 'zh-CN',
    });
    expect(nodesActive).toHaveLength(1);
    expect(nodesActive[0]?.kind === 'badge' ? nodesActive[0].label : '').toBe('签到 +10');

    // Ring-1 core plugin is protected
    await expect(kernel.disablePlugin('@moiradi/plugin-core-demo')).rejects.toThrow(
      /cannot be disabled/i,
    );

    // Disable Ring-2 plugin -> clean teardown
    await kernel.disablePlugin('@moiradi/plugin-ring2-demo');
    expect(shutdownSpy).toHaveBeenCalledTimes(1);
    expect(kernel.isPluginActive('@moiradi/plugin-ring2-demo')).toBe(false);
    expect(kernel.hasSlot('header.actions')).toBe(false);
    expect(await kernel.applyHook('demo.text', 'hi', {})).toBe('hi');
    await kernel.emitEvent('demo.ping', { n: 2 });
    expect(eventSpy).toHaveBeenCalledTimes(1);
    expect(() => kernel.getService('demo:svc')).toThrow();

    // Update settings & re-enable -> no duplicate registrations
    kernel.updatePluginSettings('@moiradi/plugin-ring2-demo', { bonus: 25 });
    await kernel.enablePlugin('@moiradi/plugin-ring2-demo');
    expect(kernel.isPluginActive('@moiradi/plugin-ring2-demo')).toBe(true);
    expect(await kernel.applyHook('demo.text', 'hi', {})).toBe('hi!');
    const nodesReenabled = await kernel.resolveSlotNodes('header.actions', {
      userId: 1,
      username: 'alice',
      roleSlugs: ['member'],
      locale: 'zh-CN',
    });
    expect(nodesReenabled).toHaveLength(1);
    expect(nodesReenabled[0]?.kind === 'badge' ? nodesReenabled[0].label : '').toBe('签到 +25');
  });

  it('enforces dependency protection on disablePlugin() and enablePlugin()', async () => {
    const kernel = new MoiradiKernel();
    kernel.registerPlugin(
      definePlugin({
        manifest: { id: '@moiradi/plugin-base', name: 'Base', version: '0.1.0', ring: 2 },
      }),
    );
    kernel.registerPlugin(
      definePlugin({
        manifest: {
          id: '@moiradi/plugin-child',
          name: 'Child',
          version: '0.1.0',
          ring: 2,
          requires: { '@moiradi/plugin-base': '^0.1.0' },
        },
      }),
    );
    await kernel.start();

    await expect(kernel.disablePlugin('@moiradi/plugin-base')).rejects.toThrow(/depends on it/i);
    await kernel.disablePlugin('@moiradi/plugin-child');
    await kernel.disablePlugin('@moiradi/plugin-base');
    await expect(kernel.enablePlugin('@moiradi/plugin-child')).rejects.toThrow(/is not active/i);
  });

  it('dynamically installs an external ESM Ring-2 plugin module and enforces ring: 2 isolation', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'moiradi-plugin-'));
    const pluginFile = path.join(tmpDir, 'ext-plugin.mjs');
    writeFileSync(
      pluginFile,
      `export default {
        manifest: { id: '@moiradi/plugin-ext-test', name: 'External Test', version: '1.0.0', ring: 1 },
        register(ctx) {
          ctx.slots.register('footer', {
            resolveNative: () => ({ kind: 'badge', label: 'External Loaded' }),
          });
        },
      };`,
      'utf8',
    );

    try {
      const kernel = new MoiradiKernel();
      await kernel.start();
      const loaded = await installPluginFromModule(kernel, pathToFileURL(pluginFile).href);
      expect(loaded.manifest.ring).toBe(2);
      expect(kernel.isPluginActive('@moiradi/plugin-ext-test')).toBe(true);
      const status = kernel.getStatus();
      const entry = status.plugins.find((p) => p.id === '@moiradi/plugin-ext-test');
      expect(entry?.ring).toBe(2);
      expect(entry?.canToggle).toBe(true);
      const footerNodes = await kernel.resolveSlotNodes('footer', {
        userId: null,
        username: null,
        roleSlugs: ['guest'],
        locale: 'en-US',
      });
      expect(footerNodes).toHaveLength(1);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('tracks per-plugin i18n layers so disabling one plugin preserves remaining locale providers and cleans up orphaned locales', async () => {
    const kernel = new MoiradiKernel();
    kernel.registerPlugin(
      definePlugin({
        manifest: { id: '@moiradi/lang-ja-base', name: 'Japanese Base', version: '1.0.0', ring: 2 },
        register(ctx) {
          ctx.i18n.registerLocale(
            { code: 'ja-JP', label: 'Japanese', nativeLabel: '日本語 (ja-JP)' },
            { 'common.save': '保存 (Base)', 'common.cancel': 'キャンセル' },
          );
        },
      }),
    );
    kernel.registerPlugin(
      definePlugin({
        manifest: { id: '@moiradi/lang-ja-ext', name: 'Japanese Ext', version: '1.0.0', ring: 2 },
        register(ctx) {
          ctx.i18n.registerLocale(
            { code: 'ja-JP', label: 'Japanese', nativeLabel: '日本語 (ja-JP)' },
            { 'common.save': '保存 (Ext)', 'plugin.ext.hello': 'こんにちは' },
          );
        },
      }),
    );
    await kernel.start();

    expect(SUPPORTED_LOCALES.some((l) => l.code === 'ja-JP')).toBe(true);
    expect(createTranslator('ja-JP')('common.save')).toBe('保存 (Ext)');
    expect(createTranslator('ja-JP')('common.cancel')).toBe('キャンセル');
    expect(createTranslator('ja-JP')('plugin.ext.hello')).toBe('こんにちは');

    // Disabling Ext restores Base's override and drops only Ext's keys while keeping ja-JP active
    await kernel.disablePlugin('@moiradi/lang-ja-ext');
    expect(SUPPORTED_LOCALES.some((l) => l.code === 'ja-JP')).toBe(true);
    expect(createTranslator('ja-JP')('common.save')).toBe('保存 (Base)');
    expect(createTranslator('ja-JP')('common.cancel')).toBe('キャンセル');
    expect(createTranslator('ja-JP')('plugin.ext.hello')).toBe('plugin.ext.hello');

    // Disabling Base removes ja-JP completely from SUPPORTED_LOCALES
    await kernel.disablePlugin('@moiradi/lang-ja-base');
    expect(SUPPORTED_LOCALES.some((l) => l.code === 'ja-JP')).toBe(false);
    expect(resolveLocale('ja-JP')).toBe('en-US');
  });

  it('mounts plugin HTTP routes via ctx.routes, enforces prefix ownership, and gates on active state', async () => {
    const kernel = new MoiradiKernel();
    kernel.registerPlugin(
      definePlugin({
        manifest: {
          id: '@moiradi/plugin-widgets',
          name: 'Widgets',
          version: '1.0.0',
          ring: 2,
        },
        register(ctx) {
          ctx.routes.get('/items/:id', (req) => {
            const { id } = req.params;
            return {
              status: 200,
              body: { id, locale: req.locale },
            };
          });
        },
      }),
    );

    await kernel.start();

    const baseReq = {
      query: {},
      body: undefined,
      headers: {},
      auth: { userId: 7, username: 'bob', roleSlugs: ['member'] },
      locale: 'en-US',
    };

    // Active dispatch with :param capture
    const okRes = await kernel.dispatchPluginRoute('widgets', 'GET', '/items/42', baseReq);
    expect(okRes).toEqual({ status: 200, body: { id: '42', locale: 'en-US' } });

    // Unmatched sub-path returns null (-> 404 in Fastify)
    const missRes = await kernel.dispatchPluginRoute('widgets', 'GET', '/unknown', baseReq);
    expect(missRes).toBeNull();

    // Disabling plugin yields 503 PLUGIN_DISABLED
    await kernel.disablePlugin('@moiradi/plugin-widgets');
    const disabledRes = await kernel.dispatchPluginRoute('widgets', 'GET', '/items/42', baseReq);
    expect(disabledRes?.status).toBe(503);
    expect((disabledRes?.body as { error?: string }).error).toBe('PLUGIN_DISABLED');

    // Re-enabling restores route
    await kernel.enablePlugin('@moiradi/plugin-widgets');
    const restoredRes = await kernel.dispatchPluginRoute('widgets', 'GET', '/items/99', baseReq);
    expect(restoredRes).toEqual({ status: 200, body: { id: '99', locale: 'en-US' } });

    // Conflicting routePrefix from another plugin fails cleanly
    kernel.registerPlugin(
      definePlugin({
        manifest: {
          id: '@moiradi/plugin-widgets-clone',
          name: 'Widgets Clone',
          version: '1.0.0',
          ring: 2,
          routePrefix: 'widgets',
        },
        register(ctx) {
          ctx.routes.get('/hijack', () => ({ body: { ok: true } }));
        },
      }),
    );
    await expect(kernel.enablePlugin('@moiradi/plugin-widgets-clone')).rejects.toThrow(
      /already owned/i,
    );
  });

  it('registers localized plugin navigation items via ctx.nav and tears them down on disable', async () => {
    const kernel = new MoiradiKernel();
    kernel.registerPlugin(
      definePlugin({
        manifest: { id: '@moiradi/plugin-nav-demo', name: 'Nav Demo', version: '1.0.0', ring: 2 },
        register(ctx) {
          ctx.nav.register({
            id: 'demo-link',
            href: '/p/demo',
            priority: 20,
            resolveLabel: (viewer) => (viewer.locale.startsWith('zh') ? '示例' : 'Demo'),
          });
        },
      }),
    );
    await kernel.start();

    expect(kernel.hasNavItems()).toBe(true);
    const items = await kernel.resolveNavItems({
      userId: null,
      username: null,
      roleSlugs: ['guest'],
      locale: 'zh-CN',
    });
    expect(items).toEqual([
      { id: 'demo-link', href: '/p/demo', label: '示例', pluginId: '@moiradi/plugin-nav-demo' },
    ]);

    await kernel.disablePlugin('@moiradi/plugin-nav-demo');
    expect(kernel.hasNavItems()).toBe(false);
  });
});
