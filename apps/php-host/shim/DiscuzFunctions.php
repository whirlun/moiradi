<?php
declare(strict_types=1);

require_once __DIR__ . '/../lib/SideEffectCollector.php';

if (!defined('IN_DISCUZ')) {
    define('IN_DISCUZ', true);
}
if (!defined('TIMESTAMP')) {
    define('TIMESTAMP', time());
}

if (!function_exists('dintval')) {
    /**
     * @param mixed $int
     * @return int|array<mixed>
     */
    function dintval(mixed $int, mixed $allowarray = false): int|array
    {
        if (is_array($int) && (bool) $allowarray) {
            $out = [];
            foreach ($int as $k => $v) {
                $out[$k] = dintval($v, true);
            }
            return $out;
        }
        return (int) $int;
    }
}

if (!function_exists('getglobal')) {
    function getglobal(string $key, ?string $group = null): mixed
    {
        $k = explode('/', $group === null ? $key : $group . '/' . $key);
        $cur = $GLOBALS['_G'] ?? [];
        foreach ($k as $segment) {
            if (!is_array($cur) || !array_key_exists($segment, $cur)) {
                return null;
            }
            $cur = $cur[$segment];
        }
        return $cur;
    }
}

if (!function_exists('setglobal')) {
    function setglobal(string $key, mixed $value, ?string $group = null): bool
    {
        $k = explode('/', $group === null ? $key : $group . '/' . $key);
        if (!isset($GLOBALS['_G']) || !is_array($GLOBALS['_G'])) {
            $GLOBALS['_G'] = [];
        }
        $cur = &$GLOBALS['_G'];
        foreach ($k as $segment) {
            if (!isset($cur[$segment]) || !is_array($cur[$segment])) {
                $cur[$segment] = [];
            }
            $cur = &$cur[$segment];
        }
        $cur = $value;
        return true;
    }
}

if (!function_exists('submitcheck')) {
    function submitcheck(mixed $var, mixed $allowget = 0): bool
    {
        $varName = (string) ($var ?? '');
        if ($varName === '') {
            return false;
        }
        $gpVal = $GLOBALS['_G']['gp_' . $varName] ?? ($_POST[$varName] ?? ($_GET[$varName] ?? null));
        if (empty($gpVal)) {
            return false;
        }
        if ((int) $allowget === 1) {
            return true;
        }
        $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
        if ($method !== 'POST') {
            return false;
        }
        $expected = (string) ($GLOBALS['_G']['formhash'] ?? '');
        $provided = (string) ($GLOBALS['_G']['gp_formhash'] ?? ($_POST['formhash'] ?? ($_GET['formhash'] ?? '')));
        return $expected !== '' && $provided !== '' && hash_equals($expected, $provided);
    }
}

if (!function_exists('dgmdate')) {
    function dgmdate(mixed $timestamp, mixed $format = 'dt', mixed $timeoffset = '9999'): string
    {
        $ts = is_numeric($timestamp) ? (int) $timestamp : time();
        $fmt = (string) ($format ?? 'dt');
        if ($fmt === '') {
            $fmt = 'dt';
        }
        if (is_numeric($timeoffset) && (float) $timeoffset != 9999.0) {
            $ts += (int) round(((float) $timeoffset) * 3600);
        }
        return match ($fmt) {
            'd' => gmdate('Y-m-d', $ts),
            't' => gmdate('H:i', $ts),
            'dt', 'u' => gmdate('Y-m-d H:i', $ts),
            default => gmdate($fmt, $ts),
        };
    }
}

if (!function_exists('cutstr')) {
    function cutstr(mixed $string, mixed $length, mixed $dot = ' ...'): string
    {
        $str = (string) ($string ?? '');
        $len = (int) $length;
        $suffix = (string) ($dot ?? ' ...');
        if ($len <= 0 || mb_strlen($str, 'UTF-8') <= $len) {
            return $str;
        }
        return mb_substr($str, 0, $len, 'UTF-8') . $suffix;
    }
}

if (!function_exists('formhash')) {
    function formhash(string $specialadd = ''): string
    {
        return (string) ($GLOBALS['_G']['formhash'] ?? '');
    }
}

if (!function_exists('avatar')) {
    function avatar(
        mixed $uid,
        string $size = 'middle',
        bool $returnsrc = false,
        bool $real = false,
        bool $static = false,
        string $ucenterurl = ''
    ): string {
        $safeUid = is_numeric($uid) ? max(0, (int) $uid) : 0;
        $safeSize = in_array($size, ['small', 'middle', 'big'], true) ? $size : 'middle';
        $url = '/api/v1/users/' . $safeUid . '/avatar?size=' . $safeSize;
        if ($returnsrc) {
            return $url;
        }
        return '<img src="' . htmlspecialchars($url, ENT_QUOTES, 'UTF-8') . '" alt="avatar" />';
    }
}

if (!function_exists('random')) {
    function random(mixed $length, mixed $numeric = 0): string
    {
        $len = max(1, min(256, (int) $length));
        $chars = (int) $numeric === 1
            ? '0123456789'
            : '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
        $max = strlen($chars) - 1;
        $out = '';
        for ($i = 0; $i < $len; $i++) {
            $out .= $chars[random_int(0, $max)];
        }
        return $out;
    }
}

if (!function_exists('dunserialize')) {
    /**
     * Safe Discuz! unserialize wrapper with `allowed_classes => false` to prevent
     * PHP Object Injection (POP chain) exploits from untrusted DB/cache blobs.
     */
    function dunserialize(mixed $data): mixed
    {
        if (!is_string($data) || $data === '') {
            return is_array($data) ? $data : false;
        }
        $result = @unserialize($data, ['allowed_classes' => false]);
        return $result !== false || $data === 'b:0;' ? $result : false;
    }
}

if (!function_exists('dnumber')) {
    function dnumber(mixed $number): string
    {
        $n = is_numeric($number) ? (float) $number : 0.0;
        if ($n >= 10000) {
            return round($n / 10000, 1) . '万';
        }
        return (string) (int) $n;
    }
}

if (!function_exists('sizecount')) {
    function sizecount(mixed $size): string
    {
        $n = is_numeric($size) ? (float) $size : 0.0;
        if ($n >= 1073741824) {
            return round($n / 1073741824, 2) . ' GB';
        }
        if ($n >= 1048576) {
            return round($n / 1048576, 2) . ' MB';
        }
        if ($n >= 1024) {
            return round($n / 1024, 2) . ' KB';
        }
        return (int) $n . ' Bytes';
    }
}

if (!function_exists('dstrlen')) {
    function dstrlen(mixed $str): int
    {
        return mb_strlen((string) ($str ?? ''), 'UTF-8');
    }
}

if (!function_exists('strexists')) {
    function strexists(mixed $string, mixed $find): bool
    {
        $needle = (string) ($find ?? '');
        return $needle !== '' && str_contains((string) ($string ?? ''), $needle);
    }
}

if (!function_exists('diconv')) {
    function diconv(mixed $str, mixed $inCharset, mixed $outCharset = 'UTF-8', mixed $forceTable = false): string
    {
        $s = (string) ($str ?? '');
        $in = (string) ($inCharset ?? 'UTF-8');
        $out = (string) ($outCharset ?? 'UTF-8');
        if ($in === '' || $out === '' || strcasecmp($in, $out) === 0 || $s === '') {
            return $s;
        }
        if (function_exists('mb_convert_encoding')) {
            return (string) mb_convert_encoding($s, $out, $in);
        }
        return $s;
    }
}

if (!function_exists('dimplode')) {
    function dimplode(mixed $array): string
    {
        if (!is_array($array) || $array === []) {
            return '0';
        }
        return implode(',', array_map(static fn ($v): string => (string) DB::quote(is_scalar($v) ? $v : '', true), $array));
    }
}

if (!function_exists('daddslashes')) {
    /**
     * @param mixed $string
     * @return string|array<mixed>
     */
    function daddslashes(mixed $string, int $force = 1): string|array
    {
        if (is_array($string)) {
            $out = [];
            foreach ($string as $k => $v) {
                $out[$k] = is_string($v) || is_array($v) ? daddslashes($v, $force) : $v;
            }
            return $out;
        }
        return addslashes((string) ($string ?? ''));
    }
}

if (!function_exists('dstripslashes')) {
    /**
     * @param mixed $string
     * @return string|array<mixed>
     */
    function dstripslashes(mixed $string): string|array
    {
        if (is_array($string)) {
            $out = [];
            foreach ($string as $k => $v) {
                $out[$k] = is_string($v) || is_array($v) ? dstripslashes($v) : $v;
            }
            return $out;
        }
        return stripslashes((string) ($string ?? ''));
    }
}

if (!function_exists('loadcache')) {
    /**
     * @param string|list<string> $cachenames
     */
    function loadcache(string|array $cachenames, bool $force = false): bool
    {
        if (!isset($GLOBALS['_G']['cache']) || !is_array($GLOBALS['_G']['cache'])) {
            $GLOBALS['_G']['cache'] = [];
        }
        $names = is_array($cachenames) ? $cachenames : [$cachenames];
        foreach ($names as $name) {
            if (!is_string($name) || $name === '') {
                continue;
            }
            if (!$force && array_key_exists($name, $GLOBALS['_G']['cache'])) {
                if (!in_array($name, ['plugin', 'pluginlanguage_script', 'pluginlanguage_template'], true) || $GLOBALS['_G']['cache'][$name] !== []) {
                    continue;
                }
            }
            if ($name === 'pluginlanguage_script' || $name === 'pluginlanguage_template') {
                $section = $name === 'pluginlanguage_template' ? 'templatelang' : 'scriptlang';
                $langMap = moiradi_load_all_plugin_langs($section);
                if (class_exists('DB', false) && DB::object() !== null) {
                    try {
                        $row = DB::fetch_first('SELECT data, ctype FROM %t WHERE cname=%s', ['common_syscache', $name]);
                        if (isset($row['data']) && is_string($row['data']) && $row['data'] !== '') {
                            $decoded = (int) ($row['ctype'] ?? 0) === 1 ? dunserialize($row['data']) : $row['data'];
                            if (is_array($decoded)) {
                                $langMap = array_replace_recursive($langMap, $decoded);
                            }
                        }
                    } catch (Throwable) {
                        // common_syscache is optional
                    }
                }
                $GLOBALS['_G']['cache'][$name] = $langMap;
                continue;
            }
            if ($name === 'plugin' && class_exists('DB', false) && DB::object() !== null) {
                $pluginCache = [];
                try {
                    $plugins = DB::fetch_all('SELECT pluginid, identifier FROM %t WHERE available=1', ['common_plugin']);
                    if ($plugins !== []) {
                        $idMap = [];
                        foreach ($plugins as $p) {
                            $pid = (int) ($p['pluginid'] ?? 0);
                            $ident = (string) ($p['identifier'] ?? '');
                            if ($pid > 0 && $ident !== '') {
                                $idMap[$pid] = $ident;
                                $pluginCache[$ident] = [];
                            }
                        }
                        if ($idMap !== []) {
                            $vars = DB::fetch_all(
                                'SELECT pluginid, variable, value FROM %t WHERE pluginid IN (%n)',
                                ['common_pluginvar', array_keys($idMap)]
                            );
                            foreach ($vars as $v) {
                                $pid = (int) ($v['pluginid'] ?? 0);
                                $varName = (string) ($v['variable'] ?? '');
                                if ($varName !== '' && isset($idMap[$pid])) {
                                    $pluginCache[$idMap[$pid]][$varName] = (string) ($v['value'] ?? '');
                                }
                            }
                        }
                    }
                } catch (Throwable) {
                    // Legacy common_plugin/common_pluginvar tables may not exist in minimal DBs
                }
                $GLOBALS['_G']['cache']['plugin'] = $pluginCache;
                continue;
            }
            $GLOBALS['_G']['cache'][$name] = [];
        }
        return true;
    }
}

if (!function_exists('memory')) {
    /**
     * In-request memory cache shim (`get`, `set`, `rm`, `check`).
     */
    function memory(string $cmd, string $key = '', mixed $value = '', int $ttl = 0, string $prefix = ''): mixed
    {
        if (!isset($GLOBALS['__MOIRADI_MEMCACHE']) || !is_array($GLOBALS['__MOIRADI_MEMCACHE'])) {
            $GLOBALS['__MOIRADI_MEMCACHE'] = [];
        }
        $fullKey = $prefix . $key;
        return match ($cmd) {
            'check' => 'redis',
            'get' => $GLOBALS['__MOIRADI_MEMCACHE'][$fullKey] ?? false,
            'set' => ($GLOBALS['__MOIRADI_MEMCACHE'][$fullKey] = $value) !== null,
            'rm' => (function () use ($fullKey): bool {
                unset($GLOBALS['__MOIRADI_MEMCACHE'][$fullKey]);
                return true;
            })(),
            default => false,
        };
    }
}

if (!function_exists('multi')) {
    /**
     * Minimal Discuz! `multi()` pagination HTML builder (widened to mixed for PHP 5-7 legacy plugins).
     */
    function multi(
        mixed $num,
        mixed $perpage,
        mixed $curpage,
        mixed $mpurl,
        mixed $maxpages = 0,
        mixed $page = 10
    ): string {
        $num = (int) $num;
        $perpage = (int) $perpage;
        $curpage = (int) $curpage;
        $mpurl = (string) $mpurl;
        $maxpages = (int) $maxpages;
        $page = (int) $page;
        if ($num <= $perpage || $perpage <= 0) {
            return '';
        }
        $totalPages = (int) ceil($num / $perpage);
        if ($maxpages > 0) {
            $totalPages = min($totalPages, $maxpages);
        }
        $curpage = max(1, min($totalPages, $curpage));
        $sep = str_contains($mpurl, '?') ? '&' : '?';
        $parts = ['<div class="pg">'];
        for ($i = 1; $i <= min($totalPages, $page); $i++) {
            $href = htmlspecialchars($mpurl . $sep . 'page=' . $i, ENT_QUOTES, 'UTF-8');
            $parts[] = $i === $curpage
                ? '<strong>' . $i . '</strong>'
                : '<a href="' . $href . '">' . $i . '</a>';
        }
        $parts[] = '</div>';
        return implode('', $parts);
    }
}

if (!function_exists('libfile')) {
    /**
     * Resolves a Discuz! `source/<folder>/<name>.php` file strictly inside `MOIRADI_LEGACY_ROOT`.
     */
    function libfile(string $libname, string $folder = ''): string
    {
        // `function/cache` (`updatecache`) and `function/plugin` (`runquery`) are shimmed with
        // Ring-0 guardrails and SideEffectCollector in DiscuzFunctions.php; return a safe no-op
        // stub so plugins calling `require_once libfile(...)` never hit PHP redeclaration fatals.
        if ($folder === '' && ($libname === 'function/cache' || $libname === 'function/plugin')) {
            return __DIR__ . '/libfile_noop.php';
        }
        if ($folder === '' && $libname === 'function/member') {
            return __DIR__ . '/libfile_member.php';
        }
        $legacyRoot = (string) ($GLOBALS['__MOIRADI_LEGACY_ROOT'] ?? getenv('MOIRADI_LEGACY_ROOT') ?: '');
        $realRoot = $legacyRoot !== '' ? realpath($legacyRoot) : false;
        if ($realRoot === false) {
            throw new RuntimeException('LEGACY_ROOT_NOT_MOUNTED: Cannot resolve libfile.');
        }

        $folder = trim($folder, '/');
        if ($folder !== '' && preg_match('/^[a-zA-Z0-9_\/]+$/', $folder) !== 1) {
            throw new InvalidArgumentException('Invalid libfile folder.');
        }

        $parts = explode('/', $libname, 2);
        $relCandidates = [];
        if (count($parts) === 2) {
            [$prefix, $name] = $parts;
            $baseFolder = $folder !== '' ? $folder . '/' : '';
            // Standard Discuz! X3.5 layout: source/<folder>/<prefix>/<prefix>_<name>.php
            $relCandidates[] = 'source/' . $baseFolder . $prefix . '/' . $prefix . '_' . $name . '.php';
            // Flat fallback: source/<folder>/<prefix>_<name>.php
            $relCandidates[] = 'source/' . $baseFolder . $prefix . '_' . $name . '.php';
        } else {
            $relCandidates[] = 'source/' . ($folder !== '' ? $folder . '/' : '') . $libname . '.php';
        }
        foreach ($relCandidates as $relPath) {
            if (str_contains($relPath, '..') || preg_match('/^[a-zA-Z0-9_\/.]+$/', $relPath) !== 1) {
                throw new InvalidArgumentException('Invalid libfile path.');
            }
            $fullPath = $realRoot . '/' . $relPath;
            $realFile = is_file($fullPath) ? realpath($fullPath) : false;
            if ($realFile !== false && str_starts_with($realFile, $realRoot . DIRECTORY_SEPARATOR)) {
                return $realFile;
            }
        }
        throw new RuntimeException('LIBFILE_NOT_FOUND: ' . $relCandidates[0]);
    }
}

if (!function_exists('block_display')) {
    /**
     * Read-only Discuz! DIY block renderer (`<!--{block/123}-->`).
     * Renders cached HTML from `$_G['cache']['blocks'][$bid]` if available; degrades cleanly otherwise.
     */
    function block_display(int $bid): void
    {
        if ($bid <= 0) {
            return;
        }
        $blocks = $GLOBALS['_G']['cache']['blocks'] ?? null;
        if (is_array($blocks) && isset($blocks[$bid]) && is_string($blocks[$bid])) {
            echo $blocks[$bid];
        }
    }
}

if (!function_exists('template')) {
    /**
     * Compiles and returns the cached `.tpl.php` path for a Classic Discuz! `.htm` template.
     */
    function template(
        string $file,
        int $templateid = 0,
        string $tpldir = '',
        int $gettplfile = 0,
        string $primaltpl = ''
    ): string {
        // Mirror Discuz! X3.5 `function_core.php`: redirect `common/header` & `common/footer` to `*_ajax` during AJAX requests
        if (!empty($GLOBALS['_G']['inajax']) && ($file === 'common/header' || $file === 'common/footer')) {
            $file .= '_ajax';
        }
        $legacyRoot = (string) ($GLOBALS['__MOIRADI_LEGACY_ROOT'] ?? getenv('MOIRADI_LEGACY_ROOT') ?: '/var/www/legacy');
        $effectiveDir = $tpldir !== '' ? $tpldir : (string) ($GLOBALS['_G']['style']['tpldir'] ?? 'template/default');
        $sourcePath = TemplateCompiler::resolveSourcePath($file, $legacyRoot, $effectiveDir);
        if ($gettplfile === 1) {
            return $sourcePath;
        }
        return TemplateCompiler::compileToCache($sourcePath);
    }
}

/**
 * Thrown by `dexit()` to terminate legacy script execution cleanly inside
 * `DiscuzShim::executeBufferedPhp()` while preserving buffered HTML/XML output.
 */
final class DiscuzExitException extends RuntimeException
{
}

if (!function_exists('dexit')) {
    function dexit(string $message = ''): never
    {
        if ($message !== '') {
            echo $message;
        }
        throw new DiscuzExitException();
    }
}

if (!function_exists('moiradi_load_plugin_xml_lang')) {
    /**
     * Parses `<item id="language">` (`scriptlang` / `templatelang`) from a plugin's
     * `discuz_plugin_*.xml` (supporting UTF-8 and GBK XMLs safely with LIBXML_NONET).
     *
     * @return array<string, array<string, string>>
     */
    function moiradi_load_plugin_xml_lang(string $pluginId): array
    {
        $empty = ['scriptlang' => [], 'templatelang' => []];
        if (preg_match('/^[a-zA-Z0-9_]+$/', $pluginId) !== 1) {
            return $empty;
        }
        $legacyRoot = (string) ($GLOBALS['__MOIRADI_LEGACY_ROOT'] ?? '');
        if ($legacyRoot === '') {
            return $empty;
        }
        $roots = class_exists('LegacyPluginRunner', false)
            ? LegacyPluginRunner::getPluginRoots($legacyRoot)
            : (is_dir($legacyRoot . '/source/plugin') ? [(string) realpath($legacyRoot . '/source/plugin')] : []);
        foreach ($roots as $pRoot) {
            $dir = $pRoot . '/' . $pluginId;
            if (!is_dir($dir)) {
                continue;
            }
            $xmlFiles = glob($dir . '/discuz_plugin_*.xml') ?: [];
            sort($xmlFiles);
            if ($xmlFiles === []) {
                continue;
            }
            $raw = @file_get_contents($xmlFiles[0]);
            if (!is_string($raw) || $raw === '') {
                continue;
            }
            if (function_exists('mb_check_encoding') && !mb_check_encoding($raw, 'UTF-8')) {
                $raw = (string) mb_convert_encoding($raw, 'UTF-8', 'GB18030,GBK,ISO-8859-1');
            }
            $raw = (string) preg_replace('/<\?xml\s+version="1\.0"\s+encoding="[^"]+"\s*\?>/i', '<?xml version="1.0" encoding="UTF-8"?>', $raw, 1);
            $prev = libxml_use_internal_errors(true);
            $xml = simplexml_load_string($raw, SimpleXMLElement::class, LIBXML_NOCDATA | LIBXML_NONET);
            libxml_clear_errors();
            libxml_use_internal_errors($prev);
            if (!$xml instanceof SimpleXMLElement) {
                continue;
            }
            $out = $empty;
            foreach ($xml->item as $top) {
                if ((string) ($top['id'] ?? '') !== 'Data') {
                    continue;
                }
                foreach ($top->item as $dataItem) {
                    if ((string) ($dataItem['id'] ?? '') !== 'language') {
                        continue;
                    }
                    foreach ($dataItem->item as $sec) {
                        $secName = (string) ($sec['id'] ?? '');
                        if ($secName !== 'scriptlang' && $secName !== 'templatelang') {
                            continue;
                        }
                        foreach ($sec->item as $entry) {
                            $k = (string) ($entry['id'] ?? '');
                            if ($k !== '') {
                                $out[$secName][$k] = (string) $entry;
                            }
                        }
                    }
                }
            }
            return $out;
        }
        return $empty;
    }
}

if (!function_exists('moiradi_load_all_plugin_langs')) {
    /**
     * @return array<string, array<string, string>>
     */
    function moiradi_load_all_plugin_langs(string $section = 'scriptlang'): array
    {
        $legacyRoot = (string) ($GLOBALS['__MOIRADI_LEGACY_ROOT'] ?? '');
        if ($legacyRoot === '') {
            return [];
        }
        $ids = class_exists('LegacyPluginRunner', false)
            ? LegacyPluginRunner::discoverPluginIds($legacyRoot, null)
            : [];
        $all = [];
        foreach ($ids as $pid) {
            $xmlLang = moiradi_load_plugin_xml_lang($pid);
            if ($xmlLang[$section] !== []) {
                $all[$pid] = $xmlLang[$section];
            }
        }
        return $all;
    }
}

/**
 * Thrown by `showmessage()` to terminate legacy script execution cleanly
 * inside `DiscuzShim::executeBufferedPhp()` without calling `exit`.
 */
final class DiscuzShowMessageException extends RuntimeException
{
    /**
     * @param array<string, mixed> $values
     * @param array<string, mixed> $extraparam
     */
    public function __construct(
        public readonly string $messageKey,
        public readonly string $urlForward = '',
        public readonly array $values = [],
        public readonly array $extraparam = [],
        public readonly int $statusCode = 200
    ) {
        parent::__construct($messageKey);
    }
}

if (!function_exists('dhtmlspecialchars')) {
    /**
     * @param mixed $string
     * @return string|array<mixed>
     */
    function dhtmlspecialchars(mixed $string, int $flags = ENT_QUOTES): string|array
    {
        if (is_array($string)) {
            $out = [];
            foreach ($string as $k => $v) {
                $out[$k] = is_string($v) || is_array($v) ? dhtmlspecialchars($v, $flags) : $v;
            }
            return $out;
        }
        return htmlspecialchars((string) ($string ?? ''), $flags, 'UTF-8');
    }
}

if (!function_exists('lang')) {
    /**
     * Minimal Discuz! `lang()` helper with `{key}` interpolation.
     *
     * @param array<string, string|int|float> $vars
     */
    function lang(string $file, ?string $langvar = null, array $vars = [], ?string $default = null): string
    {
        if (!isset($GLOBALS['__MOIRADI_LANG']) || !is_array($GLOBALS['__MOIRADI_LANG'])) {
            $GLOBALS['__MOIRADI_LANG'] = [];
        }
        $catalogs = &$GLOBALS['__MOIRADI_LANG'];

        if (!array_key_exists($file, $catalogs) && preg_match('/^[a-zA-Z0-9_\/]+$/', $file) === 1) {
            $legacyRoot = (string) ($GLOBALS['__MOIRADI_LEGACY_ROOT'] ?? '');
            $realRoot = $legacyRoot !== '' ? realpath($legacyRoot) : false;
            $loaded = [];
            if ($realRoot !== false) {
                $parts = explode('/', $file, 2);
                $rel = count($parts) === 2
                    ? 'source/language/' . $parts[0] . '/lang_' . $parts[1] . '.php'
                    : 'source/language/lang_' . $parts[0] . '.php';
                $cand = realpath($realRoot . '/' . $rel);
                if ($cand !== false && is_file($cand) && str_starts_with($cand, $realRoot . DIRECTORY_SEPARATOR)) {
                    $lang = [];
                    include $cand;
                    if (is_array($lang)) {
                        $loaded = $lang;
                    }
                }
                if (str_starts_with($file, 'plugin/')) {
                    $pluginId = substr($file, 7);
                    if (preg_match('/^[a-zA-Z0-9_]+$/', $pluginId) === 1) {
                        $xmlLang = moiradi_load_plugin_xml_lang($pluginId);
                        $loaded = array_merge($xmlLang['templatelang'], $xmlLang['scriptlang'], $loaded);
                        if (isset($GLOBALS['_G']['cache']['pluginlanguage_template'][$pluginId]) && is_array($GLOBALS['_G']['cache']['pluginlanguage_template'][$pluginId])) {
                            $loaded = array_merge($loaded, $GLOBALS['_G']['cache']['pluginlanguage_template'][$pluginId]);
                        }
                        if (isset($GLOBALS['_G']['cache']['pluginlanguage_script'][$pluginId]) && is_array($GLOBALS['_G']['cache']['pluginlanguage_script'][$pluginId])) {
                            $loaded = array_merge($loaded, $GLOBALS['_G']['cache']['pluginlanguage_script'][$pluginId]);
                        }
                    }
                }
                // For `lang('template', $key)`, also merge module-specific `source/language/<script>/lang_template.php`
                if ($file === 'template' && defined('CURSCRIPT')) {
                    $curScript = strtolower((string) constant('CURSCRIPT'));
                    if (preg_match('/^[a-z0-9_]+$/', $curScript) === 1) {
                        $modCand = realpath($realRoot . '/source/language/' . $curScript . '/lang_template.php');
                        if ($modCand !== false && is_file($modCand) && str_starts_with($modCand, $realRoot . DIRECTORY_SEPARATOR)) {
                            $lang = [];
                            include $modCand;
                            if (is_array($lang)) {
                                $loaded = array_merge($loaded, $lang);
                            }
                        }
                    }
                }
            }
            $catalogs[$file] = $loaded;
        }

        $text = null;
        if ($langvar !== null && isset($catalogs[$file][$langvar]) && is_string($catalogs[$file][$langvar])) {
            $text = $catalogs[$file][$langvar];
        } elseif ($default !== null) {
            $text = $default;
        } else {
            $text = $langvar ?? $file;
        }
        foreach ($vars as $k => $v) {
            $text = str_replace('{' . $k . '}', (string) $v, $text);
        }
        if (str_contains($text, '{$_G[')) {
            $timenow = is_array($GLOBALS['_G']['timenow'] ?? null) ? $GLOBALS['_G']['timenow'] : [];
            $text = str_replace(
                ["{\$_G['timenow']['offset']}", "{\$_G['timenow']['time']}"],
                [(string) ($timenow['offset'] ?? '+0'), (string) ($timenow['time'] ?? gmdate('Y-m-d H:i'))],
                $text
            );
        }
        return $text;
    }
}

if (!function_exists('moiradi_sanitize_redirect_url')) {
    /**
     * Restricts legacy redirects to safe same-origin relative URLs (blocking open redirects
     * like `https://evil.com`, `//evil.com`, `/\evil.com`, `javascript:`, and CR/LF injection).
     */
    function moiradi_sanitize_redirect_url(string $rawUrl): ?string
    {
        $trimmed = trim($rawUrl);
        if ($trimmed === '' || preg_match('/[\r\n\0]/', $trimmed) === 1) {
            return null;
        }
        if (str_starts_with($trimmed, '/')) {
            if (str_starts_with($trimmed, '//') || str_starts_with($trimmed, '/\\')) {
                return null;
            }
            return $trimmed;
        }
        if (preg_match('/^(?:plugin|forum|home|member|portal|misc|search)\.php(?:\?[^\s<>"]*)?$/i', $trimmed) === 1) {
            return '/' . $trimmed;
        }
        return null;
    }
}

if (!function_exists('dheader')) {
    function dheader(string $string, bool $replace = true, int $httpResponseCode = 0): void
    {
        $trimmed = trim($string);
        if ($trimmed === '' || preg_match('/[\r\n\0]/', $trimmed) === 1) {
            return;
        }
        if (!isset($GLOBALS['__MOIRADI_RESPONSE_HEADERS']) || !is_array($GLOBALS['__MOIRADI_RESPONSE_HEADERS'])) {
            $GLOBALS['__MOIRADI_RESPONSE_HEADERS'] = [];
        }
        // Only allow non-security-sensitive headers to be forwarded from legacy PHP.
        // Cookies must use dsetcookie() -> SideEffectCollector; security headers are owned by Fastify/Helmet.
        $allowedHeaders = [
            'location' => true,
            'cache-control' => true,
            'content-disposition' => true,
            'etag' => true,
            'last-modified' => true,
            'vary' => true,
        ];
        if (str_contains($trimmed, ':')) {
            [$name, $value] = explode(':', $trimmed, 2);
            $key = strtolower(trim($name));
            $val = trim($value);
            if ($key === 'location') {
                $safeLocation = moiradi_sanitize_redirect_url($val);
                if ($safeLocation === null) {
                    return;
                }
                $val = $safeLocation;
            }
            if ($key !== '' && (isset($allowedHeaders[$key]) || str_starts_with($key, 'x-legacy-'))) {
                if ($replace || !isset($GLOBALS['__MOIRADI_RESPONSE_HEADERS'][$key])) {
                    $GLOBALS['__MOIRADI_RESPONSE_HEADERS'][$key] = $val;
                }
                if ($key === 'location' && $httpResponseCode === 0) {
                    $GLOBALS['__MOIRADI_RESPONSE_STATUS'] = 302;
                }
            }
        }
        if ($httpResponseCode >= 100 && $httpResponseCode <= 599) {
            $GLOBALS['__MOIRADI_RESPONSE_STATUS'] = $httpResponseCode;
        }
    }
}

if (!function_exists('dsetcookie')) {
    function dsetcookie(
        string $var,
        mixed $value = '',
        int $life = 0,
        int $prefix = 1,
        bool $httponly = false
    ): void {
        $collector = $GLOBALS['__MOIRADI_SIDE_EFFECTS'] ?? null;
        if ($collector instanceof SideEffectCollector) {
            $collector->setCookie($var, (string) ($value ?? ''), $life > 0 ? $life : null, $httponly, '/');
        }
    }
}

if (!function_exists('updatemembercount')) {
    /**
     * Translates Discuz! `updatemembercount($uids, ['extcredits1' => +5])` into
     * Moiradi `creditAdjustments` side effects so `CreditService` executes them atomically.
     *
     * @param int|list<int> $uids
     * @param array<string, int|string> $dataarr
     */
    function updatemembercount(
        int|array $uids,
        array $dataarr = [],
        bool $checkgroup = true,
        string $operation = '',
        int $relatedid = 0,
        string $ruletxt = '',
        string $customtitle = '',
        string $custommemo = ''
    ): void {
        $collector = $GLOBALS['__MOIRADI_SIDE_EFFECTS'] ?? null;
        if (!($collector instanceof SideEffectCollector)) {
            return;
        }

        /** @var array<string, string> $extMap */
        $extMap = [
            '1' => 'points',
            '2' => 'gold',
            '3' => 'contribution',
            '4' => 'extcredits4',
            '5' => 'extcredits5',
            '6' => 'extcredits6',
            '7' => 'extcredits7',
            '8' => 'extcredits8',
            'extcredits1' => 'points',
            'extcredits2' => 'gold',
            'extcredits3' => 'contribution',
            'extcredits4' => 'extcredits4',
            'extcredits5' => 'extcredits5',
            'extcredits6' => 'extcredits6',
            'extcredits7' => 'extcredits7',
            'extcredits8' => 'extcredits8',
        ];
        if (isset($GLOBALS['_G']['setting']['moiradi_extcredits_map']) && is_array($GLOBALS['_G']['setting']['moiradi_extcredits_map'])) {
            $extMap = array_merge($extMap, $GLOBALS['_G']['setting']['moiradi_extcredits_map']);
        }

        $uidList = is_array($uids) ? $uids : [$uids];
        $op = $operation !== '' ? 'legacy_' . strtolower($operation) : 'legacy_php_plugin';
        $reason = $custommemo !== '' ? $custommemo : ($ruletxt !== '' ? $ruletxt : ($customtitle !== '' ? $customtitle : null));

        foreach ($uidList as $rawUid) {
            $uid = (int) $rawUid;
            if ($uid <= 0) {
                continue;
            }
            foreach ($dataarr as $field => $rawDelta) {
                $delta = (int) $rawDelta;
                if ($delta === 0) {
                    continue;
                }
                $currencyCode = $extMap[(string) $field] ?? (string) $field;
                $collector->adjustCredit($uid, $currencyCode, $delta, $op, $reason);
            }
        }
    }
}

if (!function_exists('notification_add')) {
    /**
     * Translates Discuz! `notification_add()` into Moiradi `notifications` side effects.
     *
     * @param array<string, string|int|float> $notevars
     */
    function notification_add(
        int $touid,
        string $type,
        string $note,
        array $notevars = [],
        int $system = 0
    ): void {
        $collector = $GLOBALS['__MOIRADI_SIDE_EFFECTS'] ?? null;
        if (!($collector instanceof SideEffectCollector) || $touid <= 0) {
            return;
        }
        $rendered = lang('notification', $note, $notevars, $note);
        $actorUid = $system === 1 ? null : (isset($GLOBALS['_G']['uid']) ? (int) $GLOBALS['_G']['uid'] : null);
        $collector->notify(
            $touid,
            $rendered,
            $type !== '' ? $type : 'legacy_php',
            null,
            isset($notevars['url']) ? (string) $notevars['url'] : null,
            $actorUid !== null && $actorUid > 0 ? $actorUid : null
        );
    }
}

if (!function_exists('writelog')) {
    function writelog(string $file, string $log): void
    {
        $collector = $GLOBALS['__MOIRADI_SIDE_EFFECTS'] ?? null;
        if (!($collector instanceof SideEffectCollector)) {
            return;
        }
        $actorUid = isset($GLOBALS['_G']['uid']) && (int) $GLOBALS['_G']['uid'] > 0
            ? (int) $GLOBALS['_G']['uid']
            : null;
        $collector->recordAuditLog(
            'legacy.log.' . preg_replace('/[^a-zA-Z0-9_.-]/', '_', $file),
            $actorUid,
            'plugin',
            0,
            ['message' => $log]
        );
    }
}

if (!function_exists('savecache')) {
    function savecache(string $cachename, mixed $data): void
    {
        $collector = $GLOBALS['__MOIRADI_SIDE_EFFECTS'] ?? null;
        if ($collector instanceof SideEffectCollector && $cachename !== '') {
            $collector->invalidateCache('legacy:' . $cachename);
        }
    }
}

if (!function_exists('updatecache')) {
    /**
     * @param string|list<string> $cachename
     */
    function updatecache(string|array $cachename = ''): void
    {
        $collector = $GLOBALS['__MOIRADI_SIDE_EFFECTS'] ?? null;
        if (!($collector instanceof SideEffectCollector)) {
            return;
        }
        $names = is_array($cachename) ? $cachename : [$cachename];
        foreach ($names as $name) {
            if (is_string($name) && $name !== '') {
                $collector->invalidateCache('legacy:' . $name);
            }
        }
    }
}

if (!function_exists('showmessage')) {
    /**
     * @param array<string, mixed> $values
     * @param array<string, mixed> $extraparam
     */
    function showmessage(
        string $message,
        ?string $urlForward = '',
        array $values = [],
        array $extraparam = []
    ): never {
        $forward = $urlForward ?? '';
        $safeForward = $forward !== '' ? (moiradi_sanitize_redirect_url($forward) ?? '') : '';
        if ($safeForward !== '') {
            dheader('Location: ' . $safeForward, true, 302);
        }
        throw new DiscuzShowMessageException(
            $message,
            $safeForward,
            $values,
            $extraparam,
            $safeForward !== '' ? 302 : 200
        );
    }
}

if (!function_exists('widthauto')) {
    function widthauto(): bool
    {
        return false;
    }
}

if (!function_exists('getcurrentnav')) {
    function getcurrentnav(): string
    {
        return 'mn_' . (string) ($GLOBALS['_G']['basescript'] ?? 'forum');
    }
}

if (!function_exists('updatesession')) {
    function updatesession(): bool
    {
        return true;
    }
}

if (!function_exists('output')) {
    function output(): void
    {
        // Output buffering is managed by DiscuzShim::executeBufferedPhp().
    }
}

if (!function_exists('getstatus')) {
    function getstatus(mixed $status, mixed $position): int
    {
        return (int) ((((int) $status) >> max(0, ((int) $position) - 1)) & 1);
    }
}

if (!function_exists('getfocus_rand')) {
    function getfocus_rand(mixed $module = ''): mixed
    {
        return null;
    }
}

if (!function_exists('debuginfo')) {
    function debuginfo(): bool
    {
        return false;
    }
}

if (!function_exists('moiradi_rssforumperm')) {
    /**
     * Safe wrapper for Discuz! `rssforumperm()` used by compiled templates without
     * colliding with `source/function/function_forum.php` when plugins require it.
     */
    function moiradi_rssforumperm(mixed $forum = null): bool
    {
        return function_exists('rssforumperm') ? (bool) rssforumperm($forum) : true;
    }
}

if (!function_exists('forumperm')) {
    function forumperm(mixed $permstr = '', mixed $groupid = 0): bool
    {
        return true;
    }
}

if (!function_exists('moiradi_getreplybg')) {
    function moiradi_getreplybg(mixed $bg = ''): string
    {
        return function_exists('getreplybg') ? (string) getreplybg($bg) : '';
    }
}

if (!function_exists('viewthread_profile_node')) {
    /**
     * Renders author sidebar metadata inside real Discuz! `forum/viewthread_node.htm`.
     * Discuz! invokes `{eval viewthread_profile_node('left', $post);}` without `echo`,
     * so this helper echoes directly and also returns the rendered HTML.
     *
     * @param array<string, mixed> $post
     */
    function viewthread_profile_node(string $type, array $post = []): string
    {
        if ($type !== 'left') {
            return '';
        }
        $posts = (int) ($post['posts'] ?? 0);
        $threads = (int) ($post['threads'] ?? 0);
        $credits = (int) ($post['credits'] ?? 0);
        $title = htmlspecialchars((string) ($post['authortitle'] ?? 'Member'), ENT_QUOTES, 'UTF-8');
        $stars = str_repeat('★', max(0, min(10, (int) ($post['stars'] ?? 1))));
        $html = '<div class="tns xg2"><table cellspacing="0" cellpadding="0"><tr>'
            . '<th><p><a href="/forum.php" class="xi2">' . $threads . '</a></p>主题</th>'
            . '<th><p><a href="/forum.php" class="xi2">' . $posts . '</a></p>帖子</th>'
            . '<td><p><a href="home.php?mod=spacecp&ac=credit" class="xi2">' . $credits . '</a></p>积分</td>'
            . '</tr></table></div>'
            . '<p><em><a href="home.php?mod=spacecp&ac=usergroup" class="xi2">' . $title . '</a></em></p>'
            . ($stars !== '' ? '<p><span class="fc-l">' . $stars . '</span></p>' : '');
        echo $html;
        return $html;
    }
}

if (!function_exists('moiradi_showstars')) {
    function moiradi_showstars(mixed $num): void
    {
        if (function_exists('showstars')) {
            showstars($num);
            return;
        }
        $n = max(0, min(10, (int) $num));
        echo str_repeat('★', $n);
    }
}

if (!function_exists('output_ajax')) {
    function output_ajax(): void
    {
        // Output buffering is managed by DiscuzShim::executeBufferedPhp().
    }
}

if (!function_exists('check_diy_perm')) {
    /** @param mixed $topic */
    function check_diy_perm(mixed $topic = null, string $flag = ''): bool
    {
        return false;
    }
}

if (!function_exists('dreferer')) {
    function dreferer(mixed $default = ''): string
    {
        $raw = trim((string) ($_SERVER['HTTP_REFERER'] ?? ''));
        if ($raw !== '' && preg_match('/^https?:\/\//i', $raw) === 1) {
            $parsed = parse_url($raw);
            $siteParsed = parse_url((string) ($GLOBALS['_G']['siteurl'] ?? ''));
            $refHost = strtolower((string) ($parsed['host'] ?? ''));
            $siteHost = strtolower((string) ($siteParsed['host'] ?? ''));
            $refPort = (int) ($parsed['port'] ?? 0);
            $sitePort = (int) ($siteParsed['port'] ?? 0);
            if ($refHost !== '' && $siteHost !== '' && $refHost === $siteHost && $refPort === $sitePort) {
                $path = (string) ($parsed['path'] ?? '/');
                $query = isset($parsed['query']) && $parsed['query'] !== '' ? ('?' . $parsed['query']) : '';
                $raw = $path . $query;
            }
        }
        $safe = $raw !== '' ? moiradi_sanitize_redirect_url($raw) : null;
        if ($safe !== null) {
            return $safe;
        }
        $fallback = (string) ($default ?? '');
        return $fallback !== '' ? $fallback : '/';
    }
}

if (!class_exists('helper_access', false)) {
    final class helper_access
    {
        public static function check_module(string $module): bool
        {
            return in_array($module, ['forum', 'guide', 'portal', 'group'], true);
        }
    }
}

if (!function_exists('checkperm')) {
    function checkperm(string $perm): mixed
    {
        return $GLOBALS['_G']['group'][$perm] ?? 0;
    }
}

if (!function_exists('getuserprofile')) {
    function getuserprofile(string $field): mixed
    {
        return $GLOBALS['_G']['member'][$field] ?? 0;
    }
}

if (!function_exists('moiradi_makecreditlog')) {
    /**
     * @param mixed $log
     * @param mixed $otherinfo
     * @return array<string, mixed>
     */
    function moiradi_makecreditlog(mixed $log, mixed $otherinfo = []): array
    {
        if (function_exists('makecreditlog')) {
            /** @var array<string, mixed> $res */
            $res = makecreditlog(is_array($log) ? $log : [], is_array($otherinfo) ? $otherinfo : []);
            return $res;
        }
        $row = is_array($log) ? $log : [];
        return array_merge([
            'operation' => '',
            'optype' => (string) ($row['title'] ?? '积分变动'),
            'title' => (string) ($row['title'] ?? '积分变动'),
            'credit' => (string) ($row['credit'] ?? ''),
            'opinfo' => (string) ($row['text'] ?? ''),
            'text' => (string) ($row['text'] ?? ''),
            'dateline' => (string) ($row['dateline'] ?? ''),
        ], $row);
    }
}

if (!function_exists('moiradi_allowverify')) {
    function moiradi_allowverify(): bool
    {
        return function_exists('allowverify') ? (bool) allowverify() : false;
    }
}

if (!function_exists('moiradi_ckfollow')) {
    function moiradi_ckfollow(mixed $uid = 0): bool
    {
        return function_exists('ckfollow') ? (bool) ckfollow((int) $uid) : false;
    }
}

if (!function_exists('swapclass')) {
    function swapclass(string $classname): string
    {
        static $swap = false;
        $swap = !$swap;
        return $swap ? $classname : '';
    }
}

if (!function_exists('currentlang')) {
    function currentlang(): string
    {
        return 'SC_UTF8';
    }
}

if (!function_exists('checkmobile')) {
    function checkmobile(): bool
    {
        return ((string) ($GLOBALS['_G']['mobile'] ?? '')) !== '';
    }
}

if (!function_exists('getcookie')) {
    function getcookie(mixed $key): string
    {
        $k = (string) ($key ?? '');
        if ($k === '') {
            return '';
        }
        $cookies = $GLOBALS['_G']['cookie'] ?? null;
        if (is_array($cookies) && isset($cookies[$k])) {
            return (string) $cookies[$k];
        }
        return isset($_COOKIE[$k]) ? (string) $_COOKIE[$k] : '';
    }
}

if (!function_exists('getuserbyuid')) {
    /** @return array<string, mixed> */
    function getuserbyuid(mixed $uid, mixed $fetchArchive = 0): array
    {
        $safeUid = is_numeric($uid) ? (int) $uid : 0;
        if ($safeUid <= 0 || !class_exists('DB', false) || DB::object() === null) {
            return [];
        }
        return DB::fetch_first('SELECT uid, username, groupid, adminid FROM %t WHERE uid=%d', ['common_member', $safeUid]);
    }
}

if (!class_exists('discuz_process', false)) {
    final class discuz_process
    {
        /** @var array<string, int> */
        private static array $locks = [];

        public static function islocked(string $process, int $ttl = 0, int $maxloop = 0): bool
        {
            $now = time();
            if (isset(self::$locks[$process]) && self::$locks[$process] > $now) {
                return true;
            }
            self::$locks[$process] = $now + max(1, $ttl);
            return false;
        }

        public static function unlock(string $process): void
        {
            unset(self::$locks[$process]);
        }
    }
}

if (!function_exists('authcode')) {
    /**
     * Discuz! X3.5 reversible RC4+MD5 `authcode()` helper for legacy plugin data.
     */
    function authcode(mixed $string, mixed $operation = 'DECODE', mixed $key = '', mixed $expiry = 0): string
    {
        $string = (string) ($string ?? '');
        $operation = (string) ($operation ?? 'DECODE');
        $key = (string) ($key ?? '');
        $expiry = (int) $expiry;
        $ckeyLength = 4;
        $authKey = $key !== '' ? $key : (string) ($GLOBALS['_G']['config']['security']['authkey'] ?? 'moiradi-compat');
        $keyMd5 = md5($authKey);
        $keya = md5(substr($keyMd5, 0, 16));
        $keyb = md5(substr($keyMd5, 16, 16));
        $keyc = $operation === 'DECODE'
            ? substr($string, 0, $ckeyLength)
            : substr(md5(microtime()), -$ckeyLength);

        $cryptkey = $keya . md5($keya . $keyc);
        $keyLength = strlen($cryptkey);

        if ($operation === 'DECODE') {
            $decoded = base64_decode(substr($string, $ckeyLength), false);
            $str = is_string($decoded) ? $decoded : '';
        } else {
            $str = sprintf('%010d', $expiry > 0 ? $expiry + time() : 0) . substr(md5($string . $keyb), 0, 16) . $string;
        }
        $strLen = strlen($str);
        $result = '';
        $box = range(0, 255);
        $rndkey = [];
        for ($i = 0; $i <= 255; $i++) {
            $rndkey[$i] = ord($cryptkey[$i % $keyLength]);
        }
        for ($j = $i = 0; $i < 256; $i++) {
            $j = ($j + $box[$i] + $rndkey[$i]) % 256;
            $tmp = $box[$i];
            $box[$i] = $box[$j];
            $box[$j] = $tmp;
        }
        for ($a = $j = $i = 0; $i < $strLen; $i++) {
            $a = ($a + 1) % 256;
            $j = ($j + $box[$a]) % 256;
            $tmp = $box[$a];
            $box[$a] = $box[$j];
            $box[$j] = $tmp;
            $result .= chr(ord($str[$i]) ^ ($box[($box[$a] + $box[$j]) % 256]));
        }
        if ($operation === 'DECODE') {
            $ts = (int) substr($result, 0, 10);
            if (($ts === 0 || $ts - time() > 0) && substr($result, 10, 16) === substr(md5(substr($result, 26) . $keyb), 0, 16)) {
                return substr($result, 26);
            }
            return '';
        }
        return $keyc . str_replace('=', '', base64_encode($result));
    }
}

if (!function_exists('censormod')) {
    function censormod(mixed $message): bool
    {
        return false;
    }
}

if (!function_exists('userappprompt')) {
    /**
     * Discuz! X3.1–X3.4 legacy Manyou userapp prompt no-op shim.
     */
    function userappprompt(): void
    {
        // Deprecated in Discuz! X3.5; no-op for third-party X3.1-X3.4 theme compatibility.
    }
}

if (!class_exists('helper_manyou', false)) {
    /**
     * Discuz! X3.1–X3.4 legacy Manyou helper stub.
     */
    final class helper_manyou
    {
        public static function checkupdate(): void
        {
            // Deprecated in Discuz! X3.5; no-op for third-party X3.1-X3.4 theme compatibility.
        }
    }
}

if (!function_exists('runquery')) {
    /**
     * Discuz! plugin lifecycle DDL/DML helper (`install.php`, `upgrade.php`, `uninstall.php`).
     * Parses multi-statement SQL with `phpmyadmin/sql-parser`, rewrites `cdb_`/`pre_` prefixes,
     * and enforces Ring-0 write guardrails before executing each statement.
     */
    function runquery(string $sql): void
    {
        DB::runquery($sql);
    }
}
