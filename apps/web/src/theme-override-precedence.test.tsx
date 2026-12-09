import { defaultNativeTheme } from '@moiradi/theme-default-native';
import type { HomePageProps, ThemeBootstrapData, ThemeDefinition } from '@moiradi/theme-sdk';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App.js';
import { loadActiveThemePack, resolveThemePack } from './theme-loader.js';
import { createAdminErrorReporter, resolveThemeComponents } from './theme-resolver.js';

describe('Unit 6.8: Theme Pack Page Override Precedence & Plugin Slot Preservation', () => {
  it('custom Theme Pack overrides target pages while falling back to default-native and preserving plugin slots', () => {
    function CustomHomePage({ renderSlot }: HomePageProps<ReactNode>) {
      return (
        <section data-custom-theme-home="true">
          <h1>Custom Home Override</h1>
          <div data-custom-slot="forum.top">{renderSlot('forum.top')}</div>
        </section>
      );
    }

    const partialCustomTheme: ThemeDefinition = {
      manifest: {
        id: 'acme-custom',
        name: 'Acme Custom Theme',
        version: '1.0.0',
        author: 'Acme',
        engine: 'native-ts',
        supportsDesktop: true,
        supportsMobile: true,
        colorSchemes: [{ id: 'light', name: 'Light' }],
      },
      pages: {
        home: CustomHomePage,
      },
    };

    const merged = resolveThemePack(partialCustomTheme, defaultNativeTheme);
    const resolved = resolveThemeComponents(merged, defaultNativeTheme);

    // Custom Home overrides default-native, while un-overridden pages & Layout fall back
    expect(resolved.HomeComponent).toBe(CustomHomePage);
    expect(resolved.LayoutComponent).toBe(defaultNativeTheme.Layout);
    expect(resolved.ForumComponent).toBe(defaultNativeTheme.pages?.forum);
    expect(resolved.ThreadComponent).toBe(defaultNativeTheme.pages?.thread);
    expect(resolved.NotFoundComponent).toBe(defaultNativeTheme.pages?.notFound);

    // End-to-end SSR render of <App> with themeOverride preserves both custom page and plugin slots
    const bootstrap: ThemeBootstrapData = {
      siteName: 'Moiradi Test',
      renderMode: 'all-native',
      activeThemeId: 'acme-custom',
      colorScheme: 'light',
      locale: 'en-US',
      apiBaseUrl: '/api/v1',
      slots: [
        {
          pluginId: '@moiradi/plugin-checkin',
          slotName: 'forum.top',
          kind: 'legacy-html',
          html: '<span data-plugin-banner="checkin">Daily Check-in Banner</span>',
        },
      ],
    };

    const html = renderToStaticMarkup(
      <App bootstrap={bootstrap} initialUrl="/" themeOverride={merged} />,
    );
    expect(html).toContain('data-custom-theme-home="true"');
    expect(html).toContain('Custom Home Override');
    expect(html).toContain('Moiradi Test');
    expect(html).toContain('Daily Check-in Banner');
  });

  it('conveys theme fallback, slot load, and plugin UI errors to admins only (deduplicated)', async () => {
    const toasts: Array<{ kind: string; message: string }> = [];
    const warnings: string[] = [];
    const reporter = createAdminErrorReporter(
      (kind, message) => toasts.push({ kind, message }),
      (_prefix, message) => warnings.push(message),
    );

    // Theme load failure produces a fallbackReason
    const failedTheme = await loadActiveThemePack({
      fallback: defaultNativeTheme,
      importer: async () => {
        throw new Error('404 theme bundle missing');
      },
    });
    expect(failedTheme.usedFallback).toBe(true);
    expect(failedTheme.fallbackReason).toContain('404 theme bundle missing');

    // Non-admin visitor: logged as warning, no error toast shown
    const shownToGuest = reporter.report(
      `theme-fallback:${failedTheme.fallbackReason}`,
      `Active theme fell back to default (${failedTheme.fallbackReason}).`,
      false,
    );
    expect(shownToGuest).toBe(false);
    expect(toasts).toHaveLength(0);
    expect(warnings).toHaveLength(1);

    // Admin viewer: receives toast once (deduplicated on repeat)
    const shownToAdminFirst = reporter.report(
      `theme-fallback:${failedTheme.fallbackReason}`,
      `Active theme fell back to default (${failedTheme.fallbackReason}).`,
      true,
    );
    const shownToAdminRepeat = reporter.report(
      `theme-fallback:${failedTheme.fallbackReason}`,
      `Active theme fell back to default (${failedTheme.fallbackReason}).`,
      true,
    );
    expect(shownToAdminFirst).toBe(true);
    expect(shownToAdminRepeat).toBe(false);
    expect(toasts).toEqual([
      {
        kind: 'error',
        message: `Active theme fell back to default (${failedTheme.fallbackReason}).`,
      },
    ]);

    // Plugin UI error is reported separately to admin
    expect(
      reporter.report(
        'plugin-ui:@moiradi/plugin-broken:Boom',
        'Plugin "@moiradi/plugin-broken" UI error: Boom',
        true,
      ),
    ).toBe(true);
    expect(toasts).toHaveLength(2);
  });
});
