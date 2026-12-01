import type { ThemeBootstrapData } from '@moiradi/theme-sdk';

const DEFAULT_BOOTSTRAP: ThemeBootstrapData = {
  siteName: 'Moiradi',
  renderMode: 'hybrid',
  activeThemeId: 'default-native',
  colorScheme: 'light',
  locale: 'en-US',
  apiBaseUrl: '/api/v1',
};

export function readBootstrapData(
  doc: Document | undefined = globalThis.document,
): ThemeBootstrapData {
  if (!doc) {
    return DEFAULT_BOOTSTRAP;
  }
  const el = doc.getElementById('moiradi-bootstrap');
  if (!el?.textContent) {
    return DEFAULT_BOOTSTRAP;
  }
  try {
    const parsed = JSON.parse(el.textContent) as Partial<ThemeBootstrapData>;
    return {
      siteName: parsed.siteName ?? DEFAULT_BOOTSTRAP.siteName,
      renderMode: parsed.renderMode ?? DEFAULT_BOOTSTRAP.renderMode,
      activeThemeId: parsed.activeThemeId ?? DEFAULT_BOOTSTRAP.activeThemeId,
      colorScheme: parsed.colorScheme ?? DEFAULT_BOOTSTRAP.colorScheme,
      locale: parsed.locale ?? DEFAULT_BOOTSTRAP.locale ?? 'en-US',
      apiBaseUrl: parsed.apiBaseUrl ?? DEFAULT_BOOTSTRAP.apiBaseUrl,
      ...(Array.isArray(parsed.slots) ? { slots: parsed.slots } : {}),
    };
  } catch {
    return DEFAULT_BOOTSTRAP;
  }
}
