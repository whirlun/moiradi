export type DiscuzEntryScript =
  | 'forum'
  | 'home'
  | 'portal'
  | 'member'
  | 'misc'
  | 'search'
  | 'group'
  | 'plugin'
  | 'admin'
  | 'api'
  | 'connect'
  | 'archiver'
  | 'index';

export interface ClassicRoute {
  readonly script: DiscuzEntryScript;
  readonly mod: string;
  readonly params: Readonly<Record<string, string>>;
  readonly isAjax: boolean;
  readonly isMobile: boolean;
  readonly isRewritten: boolean;
  readonly pluginTarget?: {
    readonly pluginId: string;
    readonly module: string;
  };
}

const DEFAULT_MOD_BY_SCRIPT: Readonly<Record<DiscuzEntryScript, string>> = {
  forum: 'index',
  home: 'space',
  portal: 'index',
  member: 'logging',
  misc: 'error',
  search: 'forum',
  group: 'index',
  plugin: 'plugin',
  admin: 'index',
  api: 'js',
  connect: 'login',
  archiver: 'index',
  index: 'index',
};

const ALLOWED_SCRIPTS = new Set<string>(Object.keys(DEFAULT_MOD_BY_SCRIPT));

interface RewriteRule {
  readonly pattern: RegExp;
  readonly toRoute: (
    match: RegExpExecArray,
    searchParams: URLSearchParams,
  ) => { readonly script: DiscuzEntryScript; readonly mod: string };
}

/**
 * Matches Discuz! X3.5 + live `html/.htaccess` rewrite rules in priority order.
 */
const REWRITE_RULES: readonly RewriteRule[] = [
  {
    pattern: /^\/thread-(\d+)-(\d+)-(\d+)\.html$/i,
    toRoute: (m, sp) => {
      sp.set('tid', m[1] ?? '');
      sp.set('page', m[2] ?? '1');
      sp.set('extra', `page=${m[3] ?? '1'}`);
      return { script: 'forum', mod: 'viewthread' };
    },
  },
  {
    pattern: /^\/forum-([a-zA-Z0-9_]+)-(\d+)\.html$/i,
    toRoute: (m, sp) => {
      sp.set('fid', m[1] ?? '');
      sp.set('page', m[2] ?? '1');
      return { script: 'forum', mod: 'forumdisplay' };
    },
  },
  {
    pattern: /^\/topic-(.+)\.html$/i,
    toRoute: (m, sp) => {
      sp.set('topic', decodeURIComponent(m[1] ?? ''));
      return { script: 'portal', mod: 'topic' };
    },
  },
  {
    pattern: /^\/article-(\d+)-(\d+)\.html$/i,
    toRoute: (m, sp) => {
      sp.set('aid', m[1] ?? '');
      sp.set('page', m[2] ?? '1');
      return { script: 'portal', mod: 'view' };
    },
  },
  {
    pattern: /^\/(fid|tid)-(\d+)\.html$/i,
    toRoute: (m, sp) => {
      sp.set('action', (m[1] ?? '').toLowerCase());
      sp.set('value', m[2] ?? '');
      return { script: 'archiver', mod: 'index' };
    },
  },
  {
    pattern: /^\/space-(uid|username)-(.+)\.html$/i,
    toRoute: (m, sp) => {
      sp.set((m[1] ?? 'uid').toLowerCase(), decodeURIComponent(m[2] ?? ''));
      return { script: 'home', mod: 'space' };
    },
  },
  {
    pattern: /^\/blog-(\d+)-(\d+)\.html$/i,
    toRoute: (m, sp) => {
      sp.set('uid', m[1] ?? '');
      sp.set('do', 'blog');
      sp.set('id', m[2] ?? '');
      return { script: 'home', mod: 'space' };
    },
  },
  {
    pattern: /^\/group-(\d+)-(\d+)\.html$/i,
    toRoute: (m, sp) => {
      sp.set('fid', m[1] ?? '');
      sp.set('page', m[2] ?? '1');
      return { script: 'forum', mod: 'group' };
    },
  },
];

function getParam(params: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.hasOwn(params, key) ? params[key] : undefined;
}

function searchParamsToRecord(sp: URLSearchParams): Record<string, string> {
  return Object.fromEntries(sp.entries());
}

function parsePluginTarget(
  rawId: string | null,
): { readonly pluginId: string; readonly module: string } | undefined {
  if (!rawId) {
    return undefined;
  }
  const [pluginId, mod] = rawId.split(':');
  if (!pluginId || !/^[a-zA-Z0-9_]+$/.test(pluginId)) {
    return undefined;
  }
  const moduleName = mod && /^[a-zA-Z0-9_]+$/.test(mod) ? mod : pluginId;
  return { pluginId, module: moduleName };
}

function detectFlags(sp: URLSearchParams): {
  readonly isAjax: boolean;
  readonly isMobile: boolean;
} {
  const inAjax = sp.get('inajax');
  const mobile = sp.get('mobile');
  return {
    isAjax: inAjax === '1' || inAjax === 'true',
    isMobile: mobile === '1' || mobile === '2' || mobile === '3' || mobile === 'yes',
  };
}

/**
 * Parses any Discuz! classic PHP entry URL or rewritten `.html` URL into a typed ClassicRoute.
 * Returns `null` if the URL is not a recognized classic Discuz! route.
 */
export function parseClassicRoute(rawUrl: string): ClassicRoute | null {
  const url = new URL(rawUrl, 'http://moiradi.local');
  const { pathname, searchParams } = url;

  // 1. Check rewritten SEO URLs first
  for (const rule of REWRITE_RULES) {
    const match = rule.pattern.exec(pathname);
    if (match) {
      const { script, mod } = rule.toRoute(match, searchParams);
      const flags = detectFlags(searchParams);
      return {
        script,
        mod,
        params: searchParamsToRecord(searchParams),
        ...flags,
        isRewritten: true,
      };
    }
  }

  // 2. Check /archiver/ or /archiver/index.php
  if (pathname === '/archiver' || pathname === '/archiver/' || pathname === '/archiver/index.php') {
    const flags = detectFlags(searchParams);
    return {
      script: 'archiver',
      mod: 'index',
      params: searchParamsToRecord(searchParams),
      ...flags,
      isRewritten: false,
    };
  }

  // 3. Check direct top-level *.php entry scripts
  const phpMatch = /^\/([a-z]+)\.php$/i.exec(pathname);
  if (!phpMatch) {
    return null;
  }

  const candidate = (phpMatch[1] ?? '').toLowerCase();
  if (!ALLOWED_SCRIPTS.has(candidate)) {
    return null;
  }

  const script = candidate as DiscuzEntryScript;
  const mod = searchParams.get('mod') || DEFAULT_MOD_BY_SCRIPT[script];
  const flags = detectFlags(searchParams);
  const pluginTarget = script === 'plugin' ? parsePluginTarget(searchParams.get('id')) : undefined;

  return {
    script,
    mod,
    params: searchParamsToRecord(searchParams),
    ...flags,
    isRewritten: false,
    ...(pluginTarget !== undefined ? { pluginTarget } : {}),
  };
}

function appendPageQuery(basePath: string, page: string | undefined): string {
  if (!page || page === '1') {
    return basePath;
  }
  return `${basePath}?page=${encodeURIComponent(page)}`;
}

/**
 * Maps a Classic Discuz! route to its equivalent Native Moiradi UI path (used in `all-native` mode).
 * Returns `null` when the route must remain on the PHP Compatibility Host (e.g., `plugin.php`, `inajax=1`).
 */
export function classicToNativePath(route: ClassicRoute): string | null {
  if (route.isAjax || route.script === 'plugin' || route.script === 'api') {
    return null;
  }

  const page = getParam(route.params, 'page');

  switch (route.script) {
    case 'index':
      return '/';
    case 'forum': {
      if (route.mod === 'index') return '/';
      const fid = getParam(route.params, 'fid');
      if (route.mod === 'forumdisplay' && fid) {
        return appendPageQuery(`/f/${encodeURIComponent(fid)}`, page);
      }
      const tid = getParam(route.params, 'tid');
      if (route.mod === 'viewthread' && tid) {
        return appendPageQuery(`/t/${encodeURIComponent(tid)}`, page);
      }
      return null;
    }
    case 'home': {
      const uid = getParam(route.params, 'uid');
      if (route.mod === 'space' && uid) {
        return `/u/${encodeURIComponent(uid)}`;
      }
      return null;
    }
    case 'portal': {
      if (route.mod === 'index') return '/portal';
      const aid = getParam(route.params, 'aid');
      if (route.mod === 'view' && aid) {
        return appendPageQuery(`/portal/articles/${encodeURIComponent(aid)}`, page);
      }
      return null;
    }
    case 'search':
      return '/search';
    case 'member': {
      if (route.mod === 'logging') return '/login';
      if (route.mod === 'register') return '/register';
      return null;
    }
    case 'admin':
      return '/admin';
    default:
      return null;
  }
}

/**
 * Maps a Native Moiradi UI path to its equivalent Classic Discuz! route (used in `all-classic` mode).
 */
export function nativeToClassicRoute(rawUrl: string): ClassicRoute | null {
  const url = new URL(rawUrl, 'http://moiradi.local');
  const { pathname, searchParams } = url;
  const params = searchParamsToRecord(searchParams);
  const flags = detectFlags(searchParams);

  if (pathname === '/' || pathname === '') {
    return { script: 'forum', mod: 'index', params, ...flags, isRewritten: false };
  }

  const forumMatch = /^\/f\/([a-zA-Z0-9_]+)\/?$/.exec(pathname);
  if (forumMatch) {
    return {
      script: 'forum',
      mod: 'forumdisplay',
      params: { ...params, fid: forumMatch[1] ?? '' },
      ...flags,
      isRewritten: false,
    };
  }

  const threadMatch = /^\/t\/(\d+)\/?$/.exec(pathname);
  if (threadMatch) {
    return {
      script: 'forum',
      mod: 'viewthread',
      params: { ...params, tid: threadMatch[1] ?? '' },
      ...flags,
      isRewritten: false,
    };
  }

  const userMatch = /^\/u\/(\d+)\/?$/.exec(pathname);
  if (userMatch) {
    return {
      script: 'home',
      mod: 'space',
      params: { ...params, uid: userMatch[1] ?? '' },
      ...flags,
      isRewritten: false,
    };
  }

  if (pathname === '/portal' || pathname === '/portal/') {
    return { script: 'portal', mod: 'index', params, ...flags, isRewritten: false };
  }

  const articleMatch = /^\/portal\/articles\/(\d+)\/?$/.exec(pathname);
  if (articleMatch) {
    return {
      script: 'portal',
      mod: 'view',
      params: { ...params, aid: articleMatch[1] ?? '' },
      ...flags,
      isRewritten: false,
    };
  }

  if (pathname === '/search') {
    return { script: 'search', mod: 'forum', params, ...flags, isRewritten: false };
  }

  if (pathname === '/login') {
    return {
      script: 'member',
      mod: 'logging',
      params: { ...params, action: 'login' },
      ...flags,
      isRewritten: false,
    };
  }

  if (pathname === '/register') {
    return { script: 'member', mod: 'register', params, ...flags, isRewritten: false };
  }

  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    return { script: 'admin', mod: 'index', params, ...flags, isRewritten: false };
  }

  return null;
}
