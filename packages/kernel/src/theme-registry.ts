import { randomUUID } from 'node:crypto';
import { MoiradiError, type RenderMode, type ThemeEngine } from '@moiradi/shared';

export type ThemeLifecycleStatus = 'staged' | 'active' | 'disabled';
export type DeviceProfile = 'desktop' | 'mobile';

export interface RegisteredTheme {
  readonly id: string;
  readonly engine: ThemeEngine;
  readonly status: ThemeLifecycleStatus;
  readonly name: string;
  readonly version: string;
  readonly contentHash: string;
  readonly author: string;
  readonly supportsDesktop: boolean;
  readonly supportsMobile: boolean;
  readonly colorSchemes: readonly { readonly id: string; readonly name: string }[];
}

export interface ThemeCheckpoint {
  readonly id: string;
  readonly reason: string;
  readonly createdAt: string;
  readonly statuses: Readonly<Record<string, ThemeLifecycleStatus>>;
}

export interface ResolveThemeInput {
  readonly engine: ThemeEngine;
  readonly device: DeviceProfile;
  readonly forumOverrideId?: string | null;
  readonly userPreferenceId?: string | null;
  readonly siteDefaultId?: string | null;
}

export interface NativeShellOptions {
  readonly title: string;
  readonly theme: RegisteredTheme;
  readonly colorScheme: string;
  readonly locale?: string;
  readonly renderMode: RenderMode;
  readonly appEntryUrl?: string;
  readonly themeCssFiles?: readonly string[];
  readonly extraImportMap?: Readonly<Record<string, string>>;
  readonly bootstrap?: Record<string, unknown>;
}

const SAFE_THEME_ID_RE = /^[a-z0-9-]+$/;
const SAFE_HASH_RE = /^[a-f0-9]{8,64}$/i;
const SAFE_COLOR_SCHEME_RE = /^[a-z0-9-]+$/i;

function assertSafeLocalAssetUrl(url: string, label: string): string {
  if (
    !url.startsWith('/') ||
    url.startsWith('//') ||
    url.startsWith('/\\') ||
    url.includes('\0') ||
    url.includes('\\')
  ) {
    throw new MoiradiError('INVALID_ASSET_URL', `Unsafe ${label} URL "${url}"`, 400);
  }
  return url;
}

function escapeHtmlAttr(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Safely serializes JSON for embedding inside `<script type="application/json">`,
 * preventing `</script>` breakout and Unicode line-separator syntax errors.
 */
export function safeJsonForScriptTag(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Builds an immutable, content-hashed theme asset URL for zero-downtime hot reload:
 * `/themes/<themeId>/<contentHash>/<assetPath>`
 */
export function buildThemeAssetUrl(
  themeId: string,
  contentHash: string,
  assetPath: string,
): string {
  if (!SAFE_THEME_ID_RE.test(themeId)) {
    throw new MoiradiError('INVALID_THEME_ID', `Invalid theme id "${themeId}"`, 400);
  }
  if (!SAFE_HASH_RE.test(contentHash)) {
    throw new MoiradiError('INVALID_THEME_HASH', `Invalid theme contentHash "${contentHash}"`, 400);
  }
  if (
    !assetPath ||
    assetPath.startsWith('/') ||
    assetPath.includes('\\') ||
    assetPath.includes('\0') ||
    assetPath.split('/').some((seg) => !seg || seg === '.' || seg === '..')
  ) {
    throw new MoiradiError('INVALID_THEME_ASSET', `Unsafe theme asset path "${assetPath}"`, 400);
  }
  return `/themes/${themeId}/${contentHash}/${assetPath}`;
}

/**
 * Renders the HTML5 Native UI shell with `<script type="importmap">` pointing
 * `@moiradi/theme-active` to the content-hashed ESM bundle of the resolved theme.
 */
export function renderNativeShellHtml(options: NativeShellOptions): string {
  const themeEntryUrl = buildThemeAssetUrl(options.theme.id, options.theme.contentHash, 'index.js');
  const cssLinks = (options.themeCssFiles ?? ['theme.css'])
    .map((file) => {
      const href = buildThemeAssetUrl(options.theme.id, options.theme.contentHash, file);
      return `<link rel="stylesheet" href="${escapeHtmlAttr(href)}" />`;
    })
    .join('\n    ');

  const safeColorScheme = SAFE_COLOR_SCHEME_RE.test(options.colorScheme)
    ? options.colorScheme
    : 'light';
  const safeLocale =
    options.locale && /^[a-z]{2}(?:-[A-Za-z0-9]{2,8})*$/.test(options.locale)
      ? options.locale
      : 'en-US';

  const safeExtraImports: Record<string, string> = {};
  if (options.extraImportMap) {
    for (const [specifier, target] of Object.entries(options.extraImportMap)) {
      safeExtraImports[specifier] = assertSafeLocalAssetUrl(target, `importmap(${specifier})`);
    }
  }

  const importMap = {
    imports: {
      '@moiradi/theme-active': themeEntryUrl,
      ...safeExtraImports,
    },
  };

  const bootstrapPayload = {
    siteName: options.title,
    renderMode: options.renderMode,
    activeThemeId: options.theme.id,
    activeThemeHash: options.theme.contentHash,
    colorScheme: safeColorScheme,
    locale: safeLocale,
    apiBaseUrl: '/api/v1',
    ...(options.bootstrap ?? {}),
  };

  const appEntry = assertSafeLocalAssetUrl(
    options.appEntryUrl ?? '/assets/web/main.js',
    'appEntryUrl',
  );

  return `<!doctype html>
<html lang="${escapeHtmlAttr(safeLocale)}" data-theme="${escapeHtmlAttr(options.theme.id)}" data-color-scheme="${escapeHtmlAttr(safeColorScheme)}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtmlAttr(options.title)}</title>
    ${cssLinks}
    <script type="importmap">${safeJsonForScriptTag(importMap)}</script>
  </head>
  <body>
    <div id="moiradi-root"></div>
    <script id="moiradi-bootstrap" type="application/json">${safeJsonForScriptTag(bootstrapPayload)}</script>
    <script type="module" src="${escapeHtmlAttr(appEntry)}"></script>
  </body>
</html>`;
}

export class ThemeRegistry {
  private readonly themes = new Map<string, RegisteredTheme>();
  private readonly checkpoints = new Map<string, ThemeCheckpoint>();

  register(theme: RegisteredTheme): void {
    if (!SAFE_THEME_ID_RE.test(theme.id)) {
      throw new MoiradiError('INVALID_THEME_ID', `Invalid theme id "${theme.id}"`, 400);
    }
    if (!SAFE_HASH_RE.test(theme.contentHash)) {
      throw new MoiradiError(
        'INVALID_THEME_HASH',
        `Theme "${theme.id}" requires an 8-64 hex contentHash`,
        400,
      );
    }
    this.themes.set(theme.id, { ...theme });
  }

  list(engine?: ThemeEngine): readonly RegisteredTheme[] {
    const all = [...this.themes.values()];
    return engine ? all.filter((t) => t.engine === engine) : all;
  }

  get(themeId: string): RegisteredTheme | null {
    return this.themes.get(themeId) ?? null;
  }

  createCheckpoint(reason: string): ThemeCheckpoint {
    const statuses: Record<string, ThemeLifecycleStatus> = {};
    for (const [id, theme] of this.themes.entries()) {
      statuses[id] = theme.status;
    }
    const checkpoint: ThemeCheckpoint = {
      id: `theme-chk-${randomUUID().slice(0, 8)}`,
      reason,
      createdAt: new Date().toISOString(),
      statuses,
    };
    this.checkpoints.set(checkpoint.id, checkpoint);
    return checkpoint;
  }

  listCheckpoints(): readonly ThemeCheckpoint[] {
    return [...this.checkpoints.values()];
  }

  rollback(checkpointId: string): void {
    const checkpoint = this.checkpoints.get(checkpointId);
    if (!checkpoint) {
      throw new MoiradiError(
        'THEME_CHECKPOINT_NOT_FOUND',
        `Theme checkpoint "${checkpointId}" not found`,
        404,
      );
    }
    for (const [id, theme] of this.themes.entries()) {
      const prevStatus = Object.hasOwn(checkpoint.statuses, id)
        ? checkpoint.statuses[id]
        : undefined;
      if (prevStatus) {
        this.themes.set(id, { ...theme, status: prevStatus });
      }
    }
  }

  activate(themeId: string): RegisteredTheme {
    const existing = this.themes.get(themeId);
    if (!existing) {
      throw new MoiradiError('THEME_NOT_FOUND', `Theme "${themeId}" not found`, 404);
    }
    const updated: RegisteredTheme = { ...existing, status: 'active' };
    this.themes.set(themeId, updated);
    return updated;
  }

  disable(themeId: string): RegisteredTheme {
    const existing = this.themes.get(themeId);
    if (!existing) {
      throw new MoiradiError('THEME_NOT_FOUND', `Theme "${themeId}" not found`, 404);
    }
    const otherActiveSameEngine = [...this.themes.values()].some(
      (t) => t.id !== themeId && t.engine === existing.engine && t.status === 'active',
    );
    if (existing.status === 'active' && !otherActiveSameEngine) {
      throw new MoiradiError(
        'LAST_ACTIVE_THEME',
        `Cannot disable the last active "${existing.engine}" theme`,
        409,
      );
    }
    const updated: RegisteredTheme = { ...existing, status: 'disabled' };
    this.themes.set(themeId, updated);
    return updated;
  }

  /**
   * Resolves the active theme for a request with precedence:
   * `forumOverrideId` > `userPreferenceId` > `siteDefaultId` > first active theme matching engine+device.
   */
  resolveForRequest(input: ResolveThemeInput): RegisteredTheme | null {
    const supportsDevice = (theme: RegisteredTheme): boolean =>
      input.device === 'mobile' ? theme.supportsMobile : theme.supportsDesktop;

    const candidates = [input.forumOverrideId, input.userPreferenceId, input.siteDefaultId];
    for (const candidateId of candidates) {
      if (!candidateId) continue;
      const found = this.themes.get(candidateId);
      if (
        found &&
        found.engine === input.engine &&
        found.status === 'active' &&
        supportsDevice(found)
      ) {
        return found;
      }
    }

    return (
      [...this.themes.values()].find(
        (t) => t.engine === input.engine && t.status === 'active' && supportsDevice(t),
      ) ?? null
    );
  }
}
