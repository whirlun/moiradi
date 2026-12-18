<?php
declare(strict_types=1);

require_once __DIR__ . '/../lib/SideEffectCollector.php';
require_once __DIR__ . '/../lib/UcenterStubs.php';
require_once __DIR__ . '/DiscuzDb.php';
require_once __DIR__ . '/TemplateCompiler.php';
require_once __DIR__ . '/LegacyPluginRunner.php';
require_once __DIR__ . '/LifecycleCronRunner.php';
require_once __DIR__ . '/DiscuzFunctions.php';

// Unregister phar:// stream wrapper to prevent phar deserialization gadgets in file ops
if (in_array('phar', stream_get_wrappers(), true)) {
    @stream_wrapper_unregister('phar');
}

/**
 * Discuz! X3.5 Compatibility Shim for Moiradi PHP Host.
 *
 * Responsibilities:
 *  1. Hydrates $_G, $_GET, $_COOKIE, and request globals from Moiradi's verified ContextEnvelope.
 *  2. Enforces all Discuz! archive/table-split features OFF (membersplit=0, threadtableids=[0], posttableids=[0]).
 *  3. Merges TS plugin hook fragments (tsPluginHooks) into $_G['setting']['pluginhooks'].
 *  4. Dispatches the 4 bridge modes safely with strict identifier validation and output buffering.
 */
final class DiscuzShim
{
    private const SAFE_IDENT_PATTERN = '/^[a-zA-Z0-9_]+$/';

    /** @var list<string> */
    private const ALLOWED_SCRIPTS = [
        'forum',
        'home',
        'portal',
        'member',
        'misc',
        'search',
        'group',
        'plugin',
        'admin',
        'api',
        'connect',
        'archiver',
        'index',
    ];

    /**
     * Forces all legacy archive/split settings OFF so Discuz! PHP code
     * never queries *_archive, forum_thread_{N}, or forum_post_{N}.
     *
     * @param array<string, mixed> $G
     */
    public static function enforceNoArchiveSplits(array &$G): void
    {
        if (!isset($G['setting']) || !is_array($G['setting'])) {
            $G['setting'] = [];
        }
        $G['setting']['membersplit'] = 0;
        $G['setting']['threadtableids'] = [0];
        $G['setting']['threadtable_info'] = [];
        $G['setting']['posttableids'] = [0];
        $G['setting']['posttable_info'] = [];
    }

    /**
     * Hydrates a Discuz-compatible $_G array from Moiradi's ContextEnvelope.
     *
     * @param array<string, mixed> $envelope
     * @return array<string, mixed>
     */
    public static function hydrateGlobals(array $envelope, SideEffectCollector $collector): array
    {
        /** @var array<string, mixed> $auth */
        $auth = is_array($envelope['auth'] ?? null) ? $envelope['auth'] : [];
        /** @var array<string, mixed> $req */
        $req = is_array($envelope['request'] ?? null) ? $envelope['request'] : [];
        /** @var array<string, mixed> $style */
        $style = is_array($envelope['style'] ?? null) ? $envelope['style'] : [];

        $uid = isset($auth['userId']) && is_int($auth['userId']) ? $auth['userId'] : 0;
        $username = (string) ($auth['username'] ?? '');
        $groupid = (int) ($auth['primaryRoleId'] ?? 7);
        $adminid = (int) ($auth['adminRole'] ?? 0);
        $formhash = (string) ($auth['formhash'] ?? '');
        $sid = (string) ($auth['sessionId'] ?? '');
        $clientIp = (string) ($auth['clientIp'] ?? '127.0.0.1');

        $isAjax = (bool) ($style['isAjax'] ?? false);
        $isMobile = (bool) ($style['isMobile'] ?? false);
        $styleId = (int) ($style['styleId'] ?? 1);

        /** @var array<string, string> $query */
        $query = is_array($req['query'] ?? null) ? $req['query'] : [];
        /** @var array<string, string> $rawCookies */
        $rawCookies = is_array($req['cookies'] ?? null) ? $req['cookies'] : [];
        // Defense-in-depth: never hydrate Ring-0 moiradi_* session/CSRF cookies into PHP
        $cookies = [];
        foreach ($rawCookies as $cName => $cVal) {
            if (is_string($cName) && !str_starts_with(strtolower($cName), 'moiradi_')) {
                $cookies[$cName] = (string) $cVal;
            }
        }
        /** @var array<string, mixed> $tsPluginHooks */
        $tsPluginHooks = is_array($envelope['tsPluginHooks'] ?? null) ? $envelope['tsPluginHooks'] : [];
        $tablePrefix = getenv('LEGACY_TABLE_PREFIX') ?: 'pre_';

        $G = [
            'uid' => $uid,
            'username' => $username,
            'groupid' => $groupid,
            'adminid' => $adminid,
            'formhash' => $formhash,
            'sid' => $sid,
            'clientip' => $clientIp,
            'timestamp' => time(),
            'timenow' => ['time' => gmdate('Y-m-d H:i'), 'offset' => '+0'],
            'charset' => 'utf-8',
            'siteroot' => '/',
            'siteurl' => '/',
            'scheme' => 'http',
            'currenturl_encode' => rawurlencode((string) ($req['url'] ?? '/')),
            'dynamicurl' => '',
            'inajax' => $isAjax ? 1 : 0,
            'mobile' => $isMobile ? '2' : '',
            'basescript' => (string) ($req['script'] ?? 'forum'),
            'cookie' => $cookies,
            'cache' => [
                'plugin' => [],
                'userstats' => ['totalmembers' => 0, 'newsetuser' => ''],
                'diy_html' => [],
            ],
            'config' => [
                'db' => [1 => ['tablepre' => $tablePrefix]],
                'cookie' => ['cookiepre' => 'dz_', 'cookiedomain' => '', 'cookiepath' => '/'],
                'security' => ['attackevasive' => 0, 'authkey' => 'moiradi-compat'],
            ],
            'style' => [
                'styleid' => $styleId,
                'tpldir' => 'template/default',
                'extstyle' => isset($style['colorScheme']) ? (string) $style['colorScheme'] : '',
                'defaultextstyle' => '',
                'boardlogo' => '<img src="/static/image/common/logo.svg" alt="Moiradi" border="0" />',
                'specialborder' => '#CDCDCD',
                'commonbg' => '#FFFFFF',
                'tabletext' => '#444444',
            ],
            'setting' => [
                'bbname' => 'Moiradi',
                'sitename' => 'Moiradi',
                'siteurl' => '/',
                'version' => 'X3.5',
                'seohead' => '',
                'forumstatus' => 1,
                'portalstatus' => 0,
                'groupstatus' => 0,
                'archiver' => 0,
                'guidestatus' => 1,
                'forumallowside' => 0,
                'switchwidthauto' => 0,
                'showusercard' => 1,
                'authoronleft' => 1,
                'bannedmessages' => 0,
                'vtonlinestatus' => 1,
                'favoritestatus' => 1,
                'friendstatus' => 0,
                'followstatus' => 0,
                'bbclosed' => 0,
                'fastsmilies' => 0,
                'smcols' => 8,
                'smrows' => 5,
                'smthumb' => 20,
                'showfjump' => 0,
                'minpostsize' => 0,
                'maxpostsize' => 10000,
                'minsubjectsize' => 1,
                'maxsubjectsize' => 80,
                'disallowfloat' => '',
                'creditnotice' => 0,
                'creditnames' => '',
                'csspath' => '/data/cache/style_',
                'jspath' => '/static/js/',
                'search' => [
                    'forum' => ['status' => 1],
                    'portal' => ['status' => 0],
                    'blog' => ['status' => 0],
                    'album' => ['status' => 0],
                    'group' => ['status' => 0],
                ],
                'srchhotkeywords' => ['Moiradi', 'Announcement'],
                'mobile' => ['allowmobile' => 0, 'nomobileurl' => ''],
                'navs' => [
                    1 => ['navid' => 'mn_portal', 'filename' => 'portal.php', 'navname' => '门户', 'available' => 0, 'level' => 0, 'nav' => 'id="mn_portal"><a href="/portal.php" hidefocus="true">门户</a'],
                    2 => ['navid' => 'mn_forum', 'filename' => 'forum.php', 'navname' => '论坛', 'available' => 1, 'level' => 0, 'nav' => 'id="mn_forum"><a href="/forum.php" hidefocus="true">论坛</a'],
                    3 => ['navid' => 'mn_group', 'filename' => 'group.php', 'navname' => '群组', 'available' => 0, 'level' => 0, 'nav' => 'id="mn_group"><a href="/group.php" hidefocus="true">群组</a'],
                    4 => ['navid' => 'mn_home', 'filename' => 'home.php', 'navname' => '家园', 'available' => 0, 'level' => 0, 'nav' => 'id="mn_home"><a href="/home.php" hidefocus="true">家园</a'],
                ],
                'topnavs' => [
                    0 => [
                        ['available' => 1, 'level' => 0, 'code' => '<a href="javascript:;" onclick="setHomepage(location.href);">设为首页</a>'],
                        ['available' => 1, 'level' => 0, 'code' => '<a href="javascript:;" onclick="addFavorite(location.href, document.title);">收藏本站</a>'],
                    ],
                    1 => [],
                ],
                'mynavs' => [
                    ['available' => 1, 'level' => 0, 'code' => '<a href="/forum.php" style="background-image:url(/static/image/feed/thread_b.png) !important">论坛</a>'],
                    ['available' => 1, 'level' => 0, 'code' => '<a href="/guide" style="background-image:url(/static/image/feed/guide_b.png) !important">导读</a>'],
                    ['available' => 1, 'level' => 0, 'code' => '<a href="/bookmarks" style="background-image:url(/static/image/feed/favorite_b.png) !important">收藏</a>'],
                    ['available' => 1, 'level' => 0, 'code' => '<a href="/search.php" style="background-image:url(/static/image/feed/magic_b.png) !important">搜索</a>'],
                    ['available' => 1, 'level' => 0, 'code' => '<a href="/settings" style="background-image:url(/static/image/feed/task_b.png) !important">设置</a>'],
                ],
                'footernavs' => [
                    ['available' => 1, 'type' => 1, 'level' => 0, 'id' => 'native', 'code' => '<a href="/">现代版</a>'],
                    ['available' => 1, 'type' => 1, 'level' => 0, 'id' => 'guide', 'code' => '<a href="/guide">导读</a>'],
                    ['available' => 1, 'type' => 1, 'level' => 0, 'id' => 'tags', 'code' => '<a href="/tags">标签</a>'],
                ],
                'plugins' => ['available' => [], 'spacecp' => []],
                'pluginhooks' => $tsPluginHooks,
            ],
            'session' => [
                'invisible' => 0,
            ],
            'group' => [
                'groupid' => $groupid,
                'grouptitle' => $adminid === 1 ? '管理员' : ($adminid === 2 ? '超级版主' : ($adminid === 3 ? '版主' : ($uid > 0 ? '注册会员' : '游客'))),
                'radminid' => $adminid,
                'allowsearch' => 31,
                'allowpost' => $uid > 0 ? 1 : 0,
                'allowreply' => $uid > 0 ? 1 : 0,
                'disablepostctrl' => $adminid === 1 ? 1 : 0,
                'allowmanagearticle' => 0,
                'allowpostarticle' => 0,
                'allowdiy' => 0,
                'allowinvisible' => 1,
                'allowstatdata' => $adminid === 1 ? 1 : 0,
            ],
            'member' => [
                'uid' => $uid,
                'username' => $username,
                'groupid' => $groupid,
                'adminid' => $adminid,
                'allowadmincp' => $adminid === 1 ? 1 : 0,
                'credits' => 0,
                'newpm' => 0,
                'newprompt' => 0,
                'freeze' => 0,
            ],
            'forum' => [],
            'thread' => [],
        ];

        self::enforceNoArchiveSplits($G);

        $postData = [];
        $rawBody = isset($req['body']) && is_string($req['body']) ? $req['body'] : '';
        if ($rawBody !== '' && strtoupper((string) ($req['method'] ?? 'GET')) === 'POST') {
            $contentType = strtolower((string) ($req['headers']['content-type'] ?? ''));
            if ($contentType === '' || str_contains($contentType, 'application/x-www-form-urlencoded')) {
                parse_str($rawBody, $postData);
            }
        }

        $_GET = $query;
        $_POST = $postData;
        $_REQUEST = array_merge($query, $postData);
        $_COOKIE = $cookies;
        $_SERVER['REQUEST_METHOD'] = strtoupper((string) ($req['method'] ?? 'GET'));
        $_SERVER['REQUEST_URI'] = (string) ($req['url'] ?? '/');
        $_SERVER['REMOTE_ADDR'] = $clientIp;

        foreach (array_merge($query, $postData) as $gpKey => $gpVal) {
            if (is_string($gpKey) && preg_match('/^[a-zA-Z0-9_]+$/', $gpKey) === 1) {
                $G['gp_' . $gpKey] = $gpVal;
            }
        }

        // Reset all per-request globals cleanly so persistent workers never leak cross-user state
        $GLOBALS['_G'] = $G;
        $GLOBALS['__MOIRADI_SIDE_EFFECTS'] = $collector;
        $GLOBALS['__MOIRADI_MEMCACHE'] = [];
        $GLOBALS['__MOIRADI_RESPONSE_HEADERS'] = [];
        $GLOBALS['__MOIRADI_RESPONSE_STATUS'] = 0;

        return $G;
    }

    /**
     * Dispatches a verified RPC request in one of the 4 bridge modes.
     *
     * @param array<string, mixed> $envelope
     * @return array<string, mixed>
     */
    public static function dispatch(
        string $mode,
        array $envelope,
        SideEffectCollector $collector,
        ?string $legacyRoot = null
    ): array {
        $root = $legacyRoot ?? (getenv('MOIRADI_LEGACY_ROOT') ?: '/var/www/legacy');
        $GLOBALS['__MOIRADI_LEGACY_ROOT'] = $root;
        $G = self::hydrateGlobals($envelope, $collector);

        /** @var array<string, mixed> $req */
        $req = is_array($envelope['request'] ?? null) ? $envelope['request'] : [];
        $script = strtolower((string) ($req['script'] ?? 'forum'));
        $mod = (string) ($req['mod'] ?? 'index');

        // Define standard Discuz! X3.5 runtime constants expected by templates and plugins
        if (!defined('DISCUZ_ROOT')) {
            define('DISCUZ_ROOT', rtrim($root, '/') . '/');
        }
        if (!defined('FORMHASH')) {
            define('FORMHASH', (string) ($G['formhash'] ?? ''));
        }
        if (!defined('CURSCRIPT')) {
            define('CURSCRIPT', $script);
        }
        if (!defined('CURMODULE')) {
            define('CURMODULE', $mod);
        }
        if (!defined('STYLEID')) {
            define('STYLEID', (string) ($G['style']['styleid'] ?? 1));
        }
        if (!defined('STATICURL')) {
            define('STATICURL', '/static/');
        }
        if (!defined('IMGDIR')) {
            define('IMGDIR', 'static/image/common');
        }
        if (!defined('VERHASH')) {
            define('VERHASH', 'moiradi2');
        }
        if (!defined('CHARSET')) {
            define('CHARSET', 'utf-8');
        }
        if (!defined('TPLDIR')) {
            define('TPLDIR', 'template/default');
        }
        if (!defined('IS_ROBOT')) {
            define('IS_ROBOT', false);
        }
        if (!defined('IN_MOBILE')) {
            define('IN_MOBILE', ($G['mobile'] ?? '') !== '');
        }

        if (!in_array($script, self::ALLOWED_SCRIPTS, true)) {
            return self::errorResponse(400, 'INVALID_SCRIPT', 'Unsupported legacy script.', $collector);
        }

        if ($mode === 'run-plugin') {
            $rawId = (string) (($req['query']['id'] ?? '') ?: '');
            $parts = explode(':', $rawId, 2);
            $pluginId = $parts[0] ?? '';
            $module = ($parts[1] ?? '') !== '' ? $parts[1] : $pluginId;

            if (
                preg_match(self::SAFE_IDENT_PATTERN, $pluginId) !== 1 ||
                preg_match(self::SAFE_IDENT_PATTERN, $module) !== 1
            ) {
                return self::errorResponse(400, 'INVALID_PLUGIN_TARGET', 'Invalid plugin identifier or module.', $collector);
            }

            $confined = LegacyPluginRunner::resolveConfinedPluginFile($root, $pluginId, $module . '.inc.php');
            if ($confined === null) {
                return self::errorResponse(
                    LegacyPluginRunner::getPluginRoots($root) !== [] ? 404 : 503,
                    LegacyPluginRunner::getPluginRoots($root) !== [] ? 'PLUGIN_FILE_NOT_FOUND' : 'LEGACY_ROOT_NOT_MOUNTED',
                    LegacyPluginRunner::getPluginRoots($root) !== []
                        ? 'Legacy plugin script not found.'
                        : 'Legacy Discuz! root directory is not mounted.',
                    $collector
                );
            }

            return self::executeBufferedPhp($confined, $G, $collector);
        }

        /** @var array<string, mixed>|null $viewModel */
        $viewModel = is_array($envelope['viewModel'] ?? null) ? $envelope['viewModel'] : null;
        $isMobile = ($G['mobile'] ?? '') !== '';
        $enabledPlugins = (is_array($viewModel['enabledPlugins'] ?? null))
            ? array_values(array_filter($viewModel['enabledPlugins'], 'is_string'))
            : null;
        $requestedHooks = (is_array($viewModel['hooks'] ?? null))
            ? array_values(array_filter($viewModel['hooks'], 'is_string'))
            : null;

        if ($mode === 'invoke-hooks') {
            /** @var array<string, string|array<string|int, string>> $existingHooks */
            $existingHooks = is_array($G['setting']['pluginhooks'] ?? null) ? $G['setting']['pluginhooks'] : [];
            $resolvedHooks = LegacyPluginRunner::invokeHooks(
                $root,
                $script,
                $mod,
                $isMobile,
                $existingHooks,
                $requestedHooks,
                $enabledPlugins
            );
            return [
                'ok' => true,
                'status' => 200,
                'contentType' => 'application/json; charset=utf-8',
                'headers' => new stdClass(),
                'pluginHooks' => $resolvedHooks !== [] ? $resolvedHooks : new stdClass(),
                'sideEffects' => $collector->toArray(),
            ];
        }

        if ($mode === 'lifecycle-cron') {
            return LifecycleCronRunner::dispatch($root, $G, $envelope, $collector);
        }

        // Handle Discuz! Classic background JS/AJAX utility endpoints cleanly without invoking stock class_core.php
        $queryMap = is_array($req['query'] ?? null) ? $req['query'] : [];
        if ($script === 'home') {
            $ac = strtolower((string) ($queryMap['ac'] ?? ''));
            $op = strtolower((string) ($queryMap['op'] ?? ''));
            if (
                ($mod === 'misc' && $ac === 'sendmail') ||
                ($mod === 'spacecp' && (($ac === 'pm' && $op === 'checknewpm') || ($ac === 'follow' && $op === 'checkfeed')))
            ) {
                return [
                    'ok' => true,
                    'status' => 200,
                    'contentType' => 'application/javascript; charset=utf-8',
                    'headers' => new stdClass(),
                    'body' => '/* moiradi-compat */',
                    'sideEffects' => $collector->toArray(),
                ];
            }
        }
        if ($script === 'misc' && in_array($mod, ['patch', 'diyhelp', 'ranklist'], true)) {
            $isAjaxReq = (int) ($G['inajax'] ?? 0) === 1;
            return [
                'ok' => true,
                'status' => 200,
                'contentType' => $isAjaxReq ? 'text/xml; charset=utf-8' : 'text/html; charset=utf-8',
                'headers' => new stdClass(),
                'body' => $isAjaxReq ? '<?xml version="1.0" encoding="utf-8"?><root><![CDATA[]]></root>' : '',
                'sideEffects' => $collector->toArray(),
            ];
        }
        if ($script === 'forum' && $mod === 'post') {
            $fid = max(0, (int) ($queryMap['fid'] ?? 0));
            $tid = max(0, (int) ($queryMap['tid'] ?? 0));
            $action = strtolower((string) ($queryMap['action'] ?? 'newthread'));
            $isAjaxReq = (int) ($G['inajax'] ?? 0) === 1;
            $targetHref = $action === 'reply' && $tid > 0 ? '/t/' . $tid : ($fid > 0 ? '/f/' . $fid . '/new' : '/');
            if ($isAjaxReq) {
                $modalHtml = '<h3 class="flb"><em>' . ($action === 'reply' ? '回复主题' : '发表新帖') . '</em>'
                    . '<span><a href="javascript:;" class="flbc" onclick="hideWindow(\'newthread\');hideWindow(\'reply\');" title="关闭">关闭</a></span></h3>'
                    . '<div class="c" style="padding:16px 20px;min-width:340px">'
                    . '<p style="margin-bottom:12px">请前往编辑器发表内容：</p>'
                    . '<p><a href="' . $targetHref . '" class="pn pnc" style="display:inline-block;padding:4px 14px;color:#fff;text-decoration:none">'
                    . ($action === 'reply' ? '打开回复编辑器' : '打开新帖编辑器') . '</a></p></div>';
                return [
                    'ok' => true,
                    'status' => 200,
                    'contentType' => 'text/xml; charset=utf-8',
                    'headers' => new stdClass(),
                    'body' => '<?xml version="1.0" encoding="utf-8"?><root><![CDATA[' . $modalHtml . ']]></root>',
                    'sideEffects' => $collector->toArray(),
                ];
            }
            return [
                'ok' => true,
                'status' => 302,
                'contentType' => 'text/html; charset=utf-8',
                'headers' => ['location' => $targetHref],
                'body' => '',
                'sideEffects' => $collector->toArray(),
            ];
        }

        // Default: render-template
        // Merge legacy PHP plugin hooks alongside TS `tsPluginHooks` before rendering Classic templates.
        /** @var array<string, string|array<string|int, string>> $tsHooks */
        $tsHooks = is_array($G['setting']['pluginhooks'] ?? null) ? $G['setting']['pluginhooks'] : [];
        $G['setting']['pluginhooks'] = LegacyPluginRunner::invokeHooks(
            $root,
            $script,
            $mod,
            $isMobile,
            $tsHooks,
            $requestedHooks,
            $enabledPlugins
        );
        $GLOBALS['_G'] = $G;

        // If `viewModel.template` is provided, compile and render the Classic `.htm` template directly
        // with `viewModel` variables bound in scope (injecting `tsPluginHooks` + legacy PHP hooks & DIY regions).
        if ($viewModel !== null && isset($viewModel['template']) && is_string($viewModel['template']) && $viewModel['template'] !== '') {
            if (isset($viewModel['G']) && is_array($viewModel['G'])) {
                foreach ($viewModel['G'] as $gKey => $gVal) {
                    if (is_string($gKey) && in_array($gKey, ['fid', 'tid', 'forum', 'forum_thread', 'forum_threadlist', 'forum_threadcount', 'thread', 'setting', 'cache', 'member', 'group'], true)) {
                        if (is_array($gVal) && isset($G[$gKey]) && is_array($G[$gKey])) {
                            $G[$gKey] = array_replace_recursive($G[$gKey], $gVal);
                        } else {
                            $G[$gKey] = $gVal;
                        }
                    }
                }
                $GLOBALS['_G'] = $G;
            }
            try {
                $compiledPath = template($viewModel['template']);
            } catch (Throwable $e) {
                error_log('[moiradi:php-host] Template resolution/compile failed: ' . $e->getMessage());
                $isNotFound = str_contains($e->getMessage(), 'TEMPLATE_NOT_FOUND');
                $isInvalid = str_contains($e->getMessage(), 'INVALID_TEMPLATE_NAME');
                return self::errorResponse(
                    $isInvalid ? 400 : ($isNotFound ? 404 : 503),
                    $isInvalid ? 'INVALID_TEMPLATE_NAME' : ($isNotFound ? 'TEMPLATE_NOT_FOUND' : 'LEGACY_ROOT_NOT_MOUNTED'),
                    $isInvalid ? 'Invalid template name.' : ($isNotFound ? 'Template not found.' : 'Legacy template root not mounted.'),
                    $collector
                );
            }
            return self::executeBufferedPhp($compiledPath, $G, $collector, $viewModel);
        }

        $entryFile = $script === 'archiver'
            ? rtrim($root, '/') . '/archiver/index.php'
            : rtrim($root, '/') . '/' . $script . '.php';

        $confinedEntry = self::resolveConfinedFile($entryFile, $root);
        if ($confinedEntry === null) {
            return self::errorResponse(
                503,
                'LEGACY_ROOT_NOT_MOUNTED',
                'Legacy Discuz! entry script is not mounted at MOIRADI_LEGACY_ROOT.',
                $collector
            );
        }

        return self::executeBufferedPhp($confinedEntry, $G, $collector, $viewModel ?? []);
    }

    /**
     * Resolves a PHP file path strictly within `$rootDir` via `realpath()`,
     * preventing symlink escapes outside the mounted legacy root.
     */
    private static function resolveConfinedFile(string $filePath, string $rootDir): ?string
    {
        $realRoot = realpath($rootDir);
        if ($realRoot === false || !is_file($filePath)) {
            return null;
        }
        $realFile = realpath($filePath);
        if ($realFile === false || !str_starts_with($realFile, $realRoot . DIRECTORY_SEPARATOR)) {
            return null;
        }
        return $realFile;
    }

    /**
     * @param array<string, mixed> $G
     * @param array<string, mixed> $templateVars
     * @return array<string, mixed>
     */
    private static function executeBufferedPhp(
        string $filePath,
        array $G,
        SideEffectCollector $collector,
        array $templateVars = []
    ): array {
        $GLOBALS['__MOIRADI_RESPONSE_HEADERS'] = [];
        $GLOBALS['__MOIRADI_RESPONSE_STATUS'] = 0;
        $prevCwd = getcwd();
        $legacyRoot = (string) ($GLOBALS['__MOIRADI_LEGACY_ROOT'] ?? '');
        if ($legacyRoot !== '' && is_dir($legacyRoot)) {
            @chdir($legacyRoot);
        }
        // Run inside an instance context exposing `$this->setting` (required by Discuz! member/login.htm, etc.)
        $setting = is_array($G['setting'] ?? null) ? $G['setting'] : [];
        $runner = new class($setting) {
            /** @var array<string, mixed> */
            public array $setting;

            /** @param array<string, mixed> $setting */
            public function __construct(array $setting)
            {
                $this->setting = $setting;
            }

            /**
             * @param array<string, mixed> $_G
             * @param array<string, mixed> $__templateVars
             */
            public function run(string $__filePath, array $_G, array $__templateVars): void
            {
                foreach ($__templateVars as $__k => $__v) {
                    if (
                        is_string($__k) &&
                        preg_match('/^[a-zA-Z_][a-zA-Z0-9_]*$/', $__k) === 1 &&
                        !in_array($__k, ['_G', 'G', '__filePath', '__templateVars', '__k', '__v', 'GLOBALS', '_SERVER', '_GET', '_POST', '_COOKIE', 'this'], true)
                    ) {
                        ${$__k} = $__v;
                    }
                }
                include $__filePath;
            }
        };
        ob_start();
        try {
            $runner->run($filePath, $G, $templateVars);
            $html = (string) ob_get_clean();
        } catch (DiscuzShowMessageException $msg) {
            ob_end_clean();
            $capturedHeaders = is_array($GLOBALS['__MOIRADI_RESPONSE_HEADERS'] ?? null)
                ? $GLOBALS['__MOIRADI_RESPONSE_HEADERS']
                : [];
            $status = (int) ($GLOBALS['__MOIRADI_RESPONSE_STATUS'] ?: $msg->statusCode);
            $renderedMsg = lang('message', $msg->messageKey, $msg->values, $msg->messageKey);
            $isAjax = (int) ($G['inajax'] ?? 0) === 1;
            if ($isAjax) {
                return [
                    'ok' => $status < 400,
                    'status' => $status,
                    'contentType' => 'application/json; charset=utf-8',
                    'headers' => $capturedHeaders !== [] ? $capturedHeaders : new stdClass(),
                    'body' => json_encode([
                        'message' => $renderedMsg,
                        'urlForward' => $msg->urlForward,
                    ]),
                    'sideEffects' => $collector->toArray(),
                ];
            }
            $escaped = htmlspecialchars($renderedMsg, ENT_QUOTES, 'UTF-8');
            return [
                'ok' => $status < 400,
                'status' => $status,
                'contentType' => 'text/html; charset=utf-8',
                'headers' => $capturedHeaders !== [] ? $capturedHeaders : new stdClass(),
                'body' => '<div class="moiradi-legacy-message">' . $escaped . '</div>',
                'sideEffects' => $collector->toArray(),
            ];
        } catch (Throwable $e) {
            ob_end_clean();
            error_log('[moiradi:php-host] Legacy PHP exception: ' . $e->getMessage());
            $isGuardrail = str_contains($e->getMessage(), 'RING0_WRITE_BLOCKED');
            return self::errorResponse(
                $isGuardrail ? 403 : 500,
                $isGuardrail ? 'RING0_WRITE_BLOCKED' : 'LEGACY_PHP_EXCEPTION',
                $isGuardrail
                    ? 'Direct write to protected Moiradi core table is forbidden.'
                    : 'Internal legacy PHP execution error.',
                $collector
            );
        } finally {
            if (is_string($prevCwd) && $prevCwd !== '' && is_dir($prevCwd)) {
                @chdir($prevCwd);
            }
        }

        $capturedHeaders = is_array($GLOBALS['__MOIRADI_RESPONSE_HEADERS'] ?? null)
            ? $GLOBALS['__MOIRADI_RESPONSE_HEADERS']
            : [];
        $capturedStatus = (int) ($GLOBALS['__MOIRADI_RESPONSE_STATUS'] ?? 0);

        return [
            'ok' => true,
            'status' => $capturedStatus > 0 ? $capturedStatus : (http_response_code() ?: 200),
            'contentType' => 'text/html; charset=utf-8',
            'headers' => $capturedHeaders !== [] ? $capturedHeaders : new stdClass(),
            'body' => $html,
            'sideEffects' => $collector->toArray(),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private static function errorResponse(
        int $status,
        string $code,
        string $message,
        SideEffectCollector $collector
    ): array {
        return [
            'ok' => false,
            'status' => $status,
            'contentType' => 'application/json; charset=utf-8',
            'headers' => new stdClass(),
            'sideEffects' => $collector->toArray(),
            'error' => [
                'code' => $code,
                'message' => $message,
            ],
        ];
    }
}
