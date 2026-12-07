import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  clearPluginUiModuleCache,
  defaultPluginUiImporter,
  isPluginUiSafeMode,
  loadPluginUiComponent,
} from './plugin-ui-loader.js';
import { PluginSlotErrorBoundary } from './theme-boundary.js';

describe('Unit 6.7: Client Dynamic ESM Plugin UI Loader & PluginSlotErrorBoundary', () => {
  it('enforces strict specifier validation, blocks prototype exports, times out with cache eviction, and supports safe mode', async () => {
    clearPluginUiModuleCache();

    // Specifier validation: external URL, traversal, encoded traversal, query/hash, non-JS
    for (const bad of [
      'https://evil.example/xss.js',
      '/assets/plugins/foo/../bar.js',
      '/assets/plugins/foo/%2e%2e/bar.js',
      '/assets/plugins/foo/index.js?v=1',
      '/assets/plugins/foo/index.js#frag',
      '/assets/plugins/foo/style.css',
    ]) {
      await expect(defaultPluginUiImporter(bad)).rejects.toThrow(/invalid plugin UI module/i);
      await expect(loadPluginUiComponent(bad, 'default')).rejects.toThrow(
        /invalid plugin UI module/i,
      );
    }

    let importCalls = 0;
    const MockWidget = () => null;
    const importer = async () => {
      importCalls += 1;
      return { default: MockWidget, NamedWidget: MockWidget };
    };

    // Prototype / non-own property lookup blocked (e.g. constructor -> Object)
    for (const badExport of ['constructor', '__proto__', 'prototype', 'toString']) {
      await expect(
        loadPluginUiComponent('/assets/plugins/demo/index.js', badExport, importer),
      ).rejects.toThrow(/disallowed|does not export/i);
    }

    const comp1 = await loadPluginUiComponent('/assets/plugins/demo/index.js', 'default', importer);
    const comp2 = await loadPluginUiComponent(
      '/assets/plugins/demo/index.js',
      'NamedWidget',
      importer,
    );
    expect(comp1).toBe(MockWidget);
    expect(comp2).toBe(MockWidget);
    expect(importCalls).toBe(1);

    await expect(
      loadPluginUiComponent('/assets/plugins/demo/index.js', 'MissingExport', importer),
    ).rejects.toThrow(/does not export a React component named "MissingExport"/);

    // Timeout evicts stuck cache entry so subsequent attempt succeeds
    const hangingImporter = () => new Promise<Record<string, unknown>>(() => {});
    await expect(
      loadPluginUiComponent('/assets/plugins/slow/index.js', 'default', {
        importer: hangingImporter,
        timeoutMs: 20,
      }),
    ).rejects.toThrow(/timed out/i);
    const recovered = await loadPluginUiComponent('/assets/plugins/slow/index.js', 'default', {
      importer,
      timeoutMs: 100,
    });
    expect(recovered).toBe(MockWidget);

    // Safe mode query detection
    expect(isPluginUiSafeMode('?plugins=safe')).toBe(true);
    expect(isPluginUiSafeMode('?safe=1')).toBe(true);
    expect(isPluginUiSafeMode('?tab=latest')).toBe(false);
  });

  it('PluginSlotErrorBoundary isolates a throwing plugin component without affecting siblings', () => {
    // Verify static getDerivedStateFromError transitions boundary to isolated error state
    expect(PluginSlotErrorBoundary.getDerivedStateFromError()).toEqual({ hasError: true });

    const caught: Array<{ msg: string; pluginId: string }> = [];
    const boundary = new PluginSlotErrorBoundary({
      pluginId: '@moiradi/plugin-broken',
      fallback: <span data-fallback="isolated">Plugin error isolated</span>,
      onError: (err, pluginId) => caught.push({ msg: err.message, pluginId }),
      children: <span>Healthy child</span>,
    });

    // Simulate React error boundary lifecycle
    boundary.state = PluginSlotErrorBoundary.getDerivedStateFromError();
    boundary.componentDidCatch(new Error('Boom in plugin render'));
    expect(caught).toEqual([{ msg: 'Boom in plugin render', pluginId: '@moiradi/plugin-broken' }]);

    const renderedFallback = renderToStaticMarkup(<div>{boundary.render()}</div>);
    expect(renderedFallback).toContain('Plugin error isolated');

    // Healthy sibling inside its own boundary still renders normally
    const healthyHtml = renderToStaticMarkup(
      <div>
        <PluginSlotErrorBoundary pluginId="@moiradi/plugin-healthy">
          <span>Healthy sibling</span>
        </PluginSlotErrorBoundary>
      </div>,
    );
    expect(healthyHtml).toContain('Healthy sibling');
  });
});
