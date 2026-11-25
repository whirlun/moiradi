import { describe, expect, it } from 'vitest';
import {
  type RegisteredTheme,
  ThemeRegistry,
  buildThemeAssetUrl,
  renderNativeShellHtml,
} from './theme-registry.js';

const defaultTheme: RegisteredTheme = {
  id: 'default-native',
  engine: 'native-ts',
  status: 'active',
  name: 'Moiradi Default',
  version: '0.1.0',
  contentHash: 'a1b2c3d4e5f6',
  author: 'Moiradi Core',
  supportsDesktop: true,
  supportsMobile: true,
  colorSchemes: [
    { id: 'light', name: 'Light' },
    { id: 'dark', name: 'Dark' },
  ],
};

const animeTheme: RegisteredTheme = {
  id: 'anime-modern',
  engine: 'native-ts',
  status: 'staged',
  name: 'Anime Modern',
  version: '1.0.0',
  contentHash: '99887766aabb',
  author: 'Community',
  supportsDesktop: true,
  supportsMobile: false,
  colorSchemes: [{ id: 'dark', name: 'Dark' }],
};

describe('ThemeRegistry & Import-Map Native Shell', () => {
  it('supports staging, activation, last-active protection, checkpoint rollback, and device-aware resolution', () => {
    const registry = new ThemeRegistry();
    registry.register(defaultTheme);
    registry.register(animeTheme);

    // Cannot disable the last active native-ts theme
    expect(() => registry.disable('default-native')).toThrow(/last active/);

    // Checkpoint before activating anime-modern
    const chk = registry.createCheckpoint('before-anime-activation');
    registry.activate('anime-modern');
    expect(registry.get('anime-modern')?.status).toBe('active');

    // Desktop resolves forum override -> anime-modern; mobile falls back to default-native (supportsMobile: true)
    expect(
      registry.resolveForRequest({
        engine: 'native-ts',
        device: 'desktop',
        forumOverrideId: 'anime-modern',
        siteDefaultId: 'default-native',
      })?.id,
    ).toBe('anime-modern');

    expect(
      registry.resolveForRequest({
        engine: 'native-ts',
        device: 'mobile',
        forumOverrideId: 'anime-modern',
        siteDefaultId: 'default-native',
      })?.id,
    ).toBe('default-native');

    // Rollback restores anime-modern back to staged
    registry.rollback(chk.id);
    expect(registry.get('anime-modern')?.status).toBe('staged');
  });

  it('builds safe content-hashed asset URLs and escapes </script> in importmap/bootstrap HTML shell', () => {
    expect(buildThemeAssetUrl('default-native', 'a1b2c3d4', 'index.js')).toBe(
      '/themes/default-native/a1b2c3d4/index.js',
    );
    expect(() => buildThemeAssetUrl('default-native', 'a1b2c3d4', '../secret.js')).toThrow();
    expect(() => buildThemeAssetUrl('BAD_ID', 'a1b2c3d4', 'index.js')).toThrow();

    const html = renderNativeShellHtml({
      title: 'Moiradi </script><script>alert(1)</script>',
      theme: defaultTheme,
      colorScheme: 'dark',
      renderMode: 'hybrid',
      bootstrap: { banner: '</script><img onerror=alert(1)>' },
    });

    expect(html).toContain('<script type="importmap">');
    expect(html).toContain('/themes/default-native/a1b2c3d4e5f6/index.js');
    expect(html).toContain('/themes/default-native/a1b2c3d4e5f6/theme.css');
    expect(html).toContain('data-color-scheme="dark"');
    // Must never allow </script> breakout inside JSON or title
    expect(html).not.toContain('alert(1)</script>');
    expect(html).toContain('\\u003c/script\\u003e');
  });
});
