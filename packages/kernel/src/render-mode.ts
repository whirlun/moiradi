import type { RenderMode, ThemeEngine } from '@moiradi/shared';

const CLASSIC_ROUTE_PATTERNS: readonly RegExp[] = [
  /^\/(forum|home|portal|member|misc|search|group|plugin|admin|api|connect)\.php(\?.*)?$/i,
  /^\/(forum|thread|space|article|topic|blog)-[^/]+\.html(\?.*)?$/i,
  /^\/archiver(\/.*)?$/i,
];

export function isClassicRoutePath(pathname: string): boolean {
  return CLASSIC_ROUTE_PATTERNS.some((pattern) => pattern.test(pathname));
}

export function resolveRenderEngine(mode: RenderMode, pathname: string): ThemeEngine {
  switch (mode) {
    case 'all-native':
      return 'native-ts';
    case 'all-classic':
      return 'discuz-php';
    case 'hybrid':
      return isClassicRoutePath(pathname) ? 'discuz-php' : 'native-ts';
  }
}
