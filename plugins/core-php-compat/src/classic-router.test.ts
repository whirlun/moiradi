import { describe, expect, it } from 'vitest';
import { classicToNativePath, nativeToClassicRoute, parseClassicRoute } from './classic-router.js';

describe('parseClassicRoute', () => {
  it('parses all live .htaccess SEO rewrite rules cleanly', () => {
    expect(parseClassicRoute('/thread-12345-2-3.html')).toEqual({
      script: 'forum',
      mod: 'viewthread',
      params: { tid: '12345', page: '2', extra: 'page=3' },
      isAjax: false,
      isMobile: false,
      isRewritten: true,
    });

    expect(parseClassicRoute('/forum-anime_board-4.html?filter=digest')).toEqual({
      script: 'forum',
      mod: 'forumdisplay',
      params: { fid: 'anime_board', page: '4', filter: 'digest' },
      isAjax: false,
      isMobile: false,
      isRewritten: true,
    });

    expect(parseClassicRoute('/article-88-1.html')).toEqual({
      script: 'portal',
      mod: 'view',
      params: { aid: '88', page: '1' },
      isAjax: false,
      isMobile: false,
      isRewritten: true,
    });

    expect(parseClassicRoute('/topic-spring-2026.html')).toEqual({
      script: 'portal',
      mod: 'topic',
      params: { topic: 'spring-2026' },
      isAjax: false,
      isMobile: false,
      isRewritten: true,
    });

    expect(parseClassicRoute('/tid-999.html')).toEqual({
      script: 'archiver',
      mod: 'index',
      params: { action: 'tid', value: '999' },
      isAjax: false,
      isMobile: false,
      isRewritten: true,
    });

    expect(parseClassicRoute('/space-uid-42.html')).toEqual({
      script: 'home',
      mod: 'space',
      params: { uid: '42' },
      isAjax: false,
      isMobile: false,
      isRewritten: true,
    });

    expect(parseClassicRoute('/blog-42-7.html')).toEqual({
      script: 'home',
      mod: 'space',
      params: { uid: '42', do: 'blog', id: '7' },
      isAjax: false,
      isMobile: false,
      isRewritten: true,
    });

    expect(parseClassicRoute('/group-12-1.html')).toEqual({
      script: 'forum',
      mod: 'group',
      params: { fid: '12', page: '1' },
      isAjax: false,
      isMobile: false,
      isRewritten: true,
    });
  });

  it('parses direct PHP entry points, default mods, plugin targets, and ajax/mobile flags', () => {
    expect(parseClassicRoute('/forum.php')).toEqual({
      script: 'forum',
      mod: 'index',
      params: {},
      isAjax: false,
      isMobile: false,
      isRewritten: false,
    });

    expect(parseClassicRoute('/plugin.php?id=zqlj_sign&inajax=1&mobile=2')).toEqual({
      script: 'plugin',
      mod: 'plugin',
      params: { id: 'zqlj_sign', inajax: '1', mobile: '2' },
      isAjax: true,
      isMobile: true,
      isRewritten: false,
      pluginTarget: { pluginId: 'zqlj_sign', module: 'zqlj_sign' },
    });

    expect(parseClassicRoute('/plugin.php?id=dsu_paulsign:sign')).toEqual({
      script: 'plugin',
      mod: 'plugin',
      params: { id: 'dsu_paulsign:sign' },
      isAjax: false,
      isMobile: false,
      isRewritten: false,
      pluginTarget: { pluginId: 'dsu_paulsign', module: 'sign' },
    });

    expect(parseClassicRoute('/archiver/')).toEqual({
      script: 'archiver',
      mod: 'index',
      params: {},
      isAjax: false,
      isMobile: false,
      isRewritten: false,
    });

    // Rejects unknown PHP scripts and native paths
    expect(parseClassicRoute('/evil.php')).toBeNull();
    expect(parseClassicRoute('/t/123')).toBeNull();
  });
});

describe('classicToNativePath & nativeToClassicRoute (bidirectional mapping)', () => {
  it('translates classic routes to native paths and keeps plugin.php/inajax on PHP host', () => {
    const thread = parseClassicRoute('/thread-55-3-1.html');
    expect(thread).not.toBeNull();
    if (thread) {
      expect(classicToNativePath(thread)).toBe('/t/55?page=3');
    }

    const forumPage1 = parseClassicRoute('/forum-2-1.html');
    if (forumPage1) {
      expect(classicToNativePath(forumPage1)).toBe('/f/2');
    }

    const space = parseClassicRoute('/space-uid-42.html');
    if (space) {
      expect(classicToNativePath(space)).toBe('/u/42');
    }

    const article = parseClassicRoute('/article-10-2.html');
    if (article) {
      expect(classicToNativePath(article)).toBe('/portal/articles/10?page=2');
    }

    const plugin = parseClassicRoute('/plugin.php?id=zqlj_sign');
    if (plugin) {
      expect(classicToNativePath(plugin)).toBeNull();
    }

    const ajaxThread = parseClassicRoute('/forum.php?mod=viewthread&tid=55&inajax=1');
    if (ajaxThread) {
      expect(classicToNativePath(ajaxThread)).toBeNull();
    }
  });

  it('translates native paths to classic routes for all-classic mode', () => {
    expect(nativeToClassicRoute('/')).toMatchObject({ script: 'forum', mod: 'index' });
    expect(nativeToClassicRoute('/f/12?page=2')).toMatchObject({
      script: 'forum',
      mod: 'forumdisplay',
      params: { fid: '12', page: '2' },
    });
    expect(nativeToClassicRoute('/t/999?page=3')).toMatchObject({
      script: 'forum',
      mod: 'viewthread',
      params: { tid: '999', page: '3' },
    });
    expect(nativeToClassicRoute('/u/42')).toMatchObject({
      script: 'home',
      mod: 'space',
      params: { uid: '42' },
    });
    expect(nativeToClassicRoute('/portal/articles/7')).toMatchObject({
      script: 'portal',
      mod: 'view',
      params: { aid: '7' },
    });
    expect(nativeToClassicRoute('/login')).toMatchObject({
      script: 'member',
      mod: 'logging',
      params: { action: 'login' },
    });
    expect(nativeToClassicRoute('/register')).toMatchObject({ script: 'member', mod: 'register' });
    expect(nativeToClassicRoute('/search')).toMatchObject({ script: 'search', mod: 'forum' });
    expect(nativeToClassicRoute('/admin')).toMatchObject({ script: 'admin', mod: 'index' });
    expect(nativeToClassicRoute('/unknown/custom/path')).toBeNull();
  });
});
