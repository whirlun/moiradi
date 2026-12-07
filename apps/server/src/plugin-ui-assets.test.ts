import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MoiradiKernel } from '@moiradi/kernel';
import { definePlugin } from '@moiradi/plugin-sdk';
import { describe, expect, it } from 'vitest';
import { createServer } from './index.js';

describe('Unit 6.7: Dynamic ESM ctx.ui Runtime & /assets/plugins/:slug/*', () => {
  it('serves built plugin ESM assets, blocks path traversal, exposes uiSlots/uiPages in /api/v1/slots, and tears down on disablePlugin()', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'moiradi-ui-plugin-'));
    const outsideFile = path.join(os.tmpdir(), `moiradi-secret-${Date.now()}.js`);
    writeFileSync(outsideFile, 'export const secret = 42;\n', 'utf8');
    writeFileSync(
      path.join(tmpDir, 'index.js'),
      'export default function Widget() { return null; }\n',
      'utf8',
    );
    symlinkSync(outsideFile, path.join(tmpDir, 'escape.js'));

    const uiPlugin = definePlugin({
      manifest: {
        id: '@moiradi/plugin-widget-demo',
        name: 'Widget Demo',
        version: '0.1.0',
        routePrefix: 'widget-demo',
      },
      boot(ctx) {
        ctx.ui.registerBundle({ assetsDir: tmpDir, entry: 'index.js' });
        ctx.ui.registerSlot({ slotName: 'header.actions', exportName: 'default', priority: 5 });
        ctx.ui.registerPage({
          path: '/p/widget-demo',
          exportName: 'default',
          title: 'Widget Demo',
        });
      },
    });

    const { app, kernel } = await createServer({
      renderMode: 'all-native',
      extraPlugins: [uiPlugin],
    });

    try {
      // 1. Serves registered ESM bundle with JS Content-Type & nosniff
      const assetRes = await app.inject({
        method: 'GET',
        url: '/assets/plugins/widget-demo/index.js',
      });
      expect(assetRes.statusCode).toBe(200);
      expect(assetRes.headers['content-type']).toContain('javascript');
      expect(assetRes.headers['x-content-type-options']).toBe('nosniff');
      expect(assetRes.body).toContain('export default function Widget');

      // 2. Blocks path traversal, symlink escape, & unknown plugin slugs
      const traversalRes = await app.inject({
        method: 'GET',
        url: '/assets/plugins/widget-demo/..%2F..%2Fetc%2Fpasswd',
      });
      expect(traversalRes.statusCode).toBe(400);

      const symlinkRes = await app.inject({
        method: 'GET',
        url: '/assets/plugins/widget-demo/escape.js',
      });
      expect(symlinkRes.statusCode).toBe(400);

      const unknownPluginRes = await app.inject({
        method: 'GET',
        url: '/assets/plugins/does-not-exist/index.js',
      });
      expect(unknownPluginRes.statusCode).toBe(404);

      // 3. /api/v1/slots exposes uiSlots & uiPages
      const slotsRes = await app.inject({
        method: 'GET',
        url: '/api/v1/slots?names=header.actions',
      });
      expect(slotsRes.statusCode).toBe(200);
      expect(slotsRes.json()).toMatchObject({
        uiSlots: {
          'header.actions': [
            {
              pluginId: '@moiradi/plugin-widget-demo',
              pluginSlug: 'widget-demo',
              entryUrl: '/assets/plugins/widget-demo/index.js',
              exportName: 'default',
            },
          ],
        },
        uiPages: [
          {
            pluginId: '@moiradi/plugin-widget-demo',
            path: '/p/widget-demo',
            entryUrl: '/assets/plugins/widget-demo/index.js',
          },
        ],
      });

      // 4. disablePlugin() tears down static asset serving, uiSlots, and uiPages
      await kernel.disablePlugin('@moiradi/plugin-widget-demo');

      const afterDisableAsset = await app.inject({
        method: 'GET',
        url: '/assets/plugins/widget-demo/index.js',
      });
      expect(afterDisableAsset.statusCode).toBe(404);

      const afterDisableSlots = await app.inject({
        method: 'GET',
        url: '/api/v1/slots?names=header.actions',
      });
      expect(afterDisableSlots.statusCode).toBe(200);
      const body = afterDisableSlots.json() as {
        uiSlots?: Record<string, unknown>;
        uiPages?: unknown[];
      };
      expect(body.uiSlots).toBeUndefined();
      expect(body.uiPages).toBeUndefined();
    } finally {
      await app.close();
      rmSync(tmpDir, { recursive: true, force: true });
      rmSync(outsideFile, { force: true });
    }
  });

  it('enforces Ring-2 /p/<slug> page scope while allowing Ring-1 canonical UI pages', async () => {
    const ring2Bad = definePlugin({
      manifest: {
        id: '@moiradi/plugin-rogue-ui',
        name: 'Rogue',
        version: '0.1.0',
        routePrefix: 'rogue',
      },
      boot(ctx) {
        ctx.ui.registerBundle({ assetsDir: '/tmp', entry: 'index.js' });
        ctx.ui.registerPage({ path: '/admin', exportName: 'default' });
      },
    });
    const badKernel = new MoiradiKernel();
    badKernel.registerPlugin(ring2Bad);
    await expect(badKernel.start()).rejects.toMatchObject({ code: 'UI_PAGE_SCOPE_FORBIDDEN' });

    const ring1Good = definePlugin({
      manifest: {
        id: '@moiradi/core-ui-test',
        name: 'Core UI',
        version: '0.1.0',
        routePrefix: 'core-ui',
      },
      boot(ctx) {
        ctx.ui.registerBundle({ assetsDir: '/tmp', entry: 'index.js' });
        ctx.ui.registerPage({ path: '/search', exportName: 'SearchPage' });
      },
    });
    const goodKernel = new MoiradiKernel();
    goodKernel.registerCorePlugin(ring1Good);
    await goodKernel.start();

    expect(goodKernel.getPluginState('@moiradi/core-ui-test')).toBe('active');
    expect(goodKernel.getUiPages()).toEqual([
      expect.objectContaining({
        pluginId: '@moiradi/core-ui-test',
        path: '/search',
        exportName: 'SearchPage',
      }),
    ]);
  });
});
