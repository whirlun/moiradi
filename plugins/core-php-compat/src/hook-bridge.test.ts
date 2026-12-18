import { MoiradiKernel } from '@moiradi/kernel';
import { definePlugin } from '@moiradi/plugin-sdk';
import { describe, expect, it, vi } from 'vitest';
import type { ContextEnvelope } from './bridge-protocol.js';
import {
  collectTsPluginHooksForClassic,
  registerLegacyPhpSlotBridge,
  sanitizeLegacyDiscuzHookHtml,
} from './hook-bridge.js';
import type { PhpHostClient } from './php-host-client.js';

describe('bidirectional TS <-> Classic PHP hook & slot bridge', () => {
  it('Direction 1 (TS Plugin -> Classic PHP Template): collects sanitized TS slot HTML and applies classic.template_hooks', async () => {
    const kernel = new MoiradiKernel();
    kernel.registerPlugin(
      definePlugin({
        manifest: { id: '@moiradi/plugin-demo-checkin', name: 'Demo Check-in', version: '0.1.0' },
        register(ctx) {
          ctx.slots.register('header.actions', {
            resolveNative: () => ({
              kind: 'link',
              label: 'Daily Check-in',
              href: '/checkin',
            }),
          });
          ctx.slots.register('thread.above_posts', {
            legacyHtml: () => '<div><strong>Poll</strong><script>alert(1)</script></div>',
          });
          ctx.hooks.register<Record<string, string>, unknown>(
            'classic.template_hooks',
            (hooks) => ({
              ...hooks,
              global_footer: '<span>Powered by TS Hook</span>',
            }),
          );
        },
      }),
    );
    await kernel.start();

    const hooks = await collectTsPluginHooksForClassic({
      resolveLegacySlotHtml: (slot, viewer) => kernel.resolveLegacySlotHtml(slot, viewer),
      applyHook: (name, val, ctx) => kernel.applyHook(name, val, ctx),
      classicRoute: {
        script: 'forum',
        mod: 'viewthread',
        params: { tid: '42' },
        isMobile: false,
        isAjax: false,
        isRewritten: false,
      },
      viewer: {
        userId: 1,
        username: 'alice',
        roleSlugs: ['member'],
        locale: 'en-US',
        threadId: 42,
      },
    });

    const { global_header, viewthread_top, global_footer } = hooks;
    expect(global_header).toContain('Daily Check-in');
    expect(global_header).toContain('href="/checkin"');
    expect(viewthread_top).toContain('<strong>Poll</strong>');
    expect(viewthread_top).not.toContain('<script');
    expect(global_footer).toBe('<span>Powered by TS Hook</span>');
  });

  it('Direction 2 (Legacy PHP Plugin -> Native React Slot): sanitizes legacy hookoutput and degrades gracefully on timeout', async () => {
    const captured: ContextEnvelope[] = [];
    const mockPhpClient: Pick<PhpHostClient, 'invoke'> = {
      invoke: vi.fn(async (envelope: ContextEnvelope) => {
        captured.push(envelope);
        return {
          ok: true,
          status: 200,
          contentType: 'application/json',
          headers: {},
          pluginHooks: {
            global_header:
              '<a href="/plugin.php?id=zqlj_sign" onclick="steal()" style="position:fixed">Sign In</a><script>xss()</script>',
          },
          sideEffects: {
            invalidateCaches: [],
            events: [],
            setCookies: [],
            creditAdjustments: [],
            notifications: [],
            directMessages: [],
            auditLogs: [],
          },
        };
      }),
    };

    const kernel = new MoiradiKernel();
    kernel.registerPlugin(
      definePlugin({
        manifest: { id: '@moiradi/plugin-php-compat-test', name: 'PHP Bridge', version: '0.1.0' },
        register(ctx) {
          registerLegacyPhpSlotBridge(ctx, {
            phpHostClient: mockPhpClient,
            enabledSlots: ['header.actions'],
            timeoutMs: 200,
          });
        },
      }),
    );
    await kernel.start();

    const nodes = await kernel.resolveSlotNodes('header.actions', {
      userId: 1,
      username: 'alice',
      roleSlugs: ['member'],
      locale: 'en-US',
      path: '/',
    });

    expect(captured).toHaveLength(1);
    expect(captured[0]?.mode).toBe('invoke-hooks');
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.kind).toBe('html');
    if (nodes[0]?.kind === 'html') {
      expect(nodes[0].html).toContain('Sign In');
      expect(nodes[0].html).not.toContain('<script');
      expect(nodes[0].html).not.toContain('onclick');
      expect(nodes[0].html).not.toContain('position:fixed');
    }

    // Timeout graceful degradation test
    const slowClient: Pick<PhpHostClient, 'invoke'> = {
      invoke: () => new Promise(() => {}),
    };
    const slowKernel = new MoiradiKernel();
    slowKernel.registerPlugin(
      definePlugin({
        manifest: { id: '@moiradi/plugin-php-slow', name: 'Slow PHP', version: '0.1.0' },
        register(ctx) {
          registerLegacyPhpSlotBridge(ctx, {
            phpHostClient: slowClient,
            enabledSlots: ['forum.top'],
            timeoutMs: 25,
          });
        },
      }),
    );
    await slowKernel.start();

    const slowNodes = await slowKernel.resolveSlotNodes('forum.top', {
      userId: null,
      username: null,
      roleSlugs: ['guest'],
      locale: 'en-US',
    });
    expect(slowNodes).toEqual([]);
  });

  it('normalizes real zqlj_sign relative plugin.php links and dsu_paulsign showWindow() links safely', () => {
    // Real zqlj_sign::global_usernav_extra1() output (relative plugin.php + <font>)
    const zqlj =
      '<a href="plugin.php?id=zqlj_sign" target="_balnk"><font color="#FF0000"><strong>打卡签到</strong></font></a>';
    const cleanZqlj = sanitizeLegacyDiscuzHookHtml(zqlj);
    expect(cleanZqlj).toContain('href="/plugin.php?id=zqlj_sign"');
    expect(cleanZqlj).toContain('target="_blank"');
    expect(cleanZqlj).toContain('rel="noopener noreferrer nofollow"');
    expect(cleanZqlj).toContain('<strong>打卡签到</strong>');

    // Real dsu_paulsign::global_usernav_extra2() output (javascript:; + onclick showWindow)
    const dsu =
      '<span class="pipe">|</span><a href="javascript:;" onclick="showWindow(\'dsu_paulsign\', \'plugin.php?id=dsu_paulsign:sign&abcd1234\')"><font color="red">每日签到</font></a>';
    const cleanDsu = sanitizeLegacyDiscuzHookHtml(dsu);
    expect(cleanDsu).toContain('href="/plugin.php?id=dsu_paulsign:sign&amp;abcd1234"');
    expect(cleanDsu).not.toContain('javascript:');
    expect(cleanDsu).not.toContain('onclick');
    expect(cleanDsu).toContain('每日签到');

    // Malicious showWindow trying to inject javascript: or external URL is still blocked
    const evil =
      '<a href="javascript:;" onclick="showWindow(\'x\', \'javascript:alert(1)\')">Bad</a>';
    const cleanEvil = sanitizeLegacyDiscuzHookHtml(evil);
    expect(cleanEvil).not.toContain('javascript:');
    expect(cleanEvil).not.toContain('href=');
  });

  it('collects expanded Discuz! viewthread/profile hooks and classic DIY regions into tsPluginHooks (Unit 8.0)', async () => {
    const collected = await collectTsPluginHooksForClassic({
      resolveLegacySlotHtml: async (slotName) => {
        if (slotName === 'thread.post_sidebar_bottom') return '<span>Medal</span>';
        if (slotName === 'classic.diy.diy1') return '<div>Featured Banner</div>';
        return '';
      },
      classicRoute: {
        script: 'forum',
        mod: 'viewthread',
        params: { tid: '1' },
        isMobile: false,
        isAjax: false,
        isRewritten: false,
      },
      viewer: { userId: 1, username: 'alice', roleSlugs: ['member'], locale: 'en-US' },
      diyRegionIds: ['diy1', '../evil'],
    });

    const { viewthread_sidebottom, diy_diy1 } = collected;
    expect(viewthread_sidebottom).toContain('Medal');
    expect(diy_diy1).toContain('Featured Banner');
    expect(collected['diy_../evil']).toBeUndefined();
  });
});
