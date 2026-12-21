<?php
declare(strict_types=1);

/**
 * Discuz! X3.5 `.htm` Classic Template Compiler & Cache.
 *
 * Compiles Discuz! template directives into cached PHP files:
 *  - `<!--{template name}-->` / `{template name}` (subtemplates, confined via realpath)
 *  - `<!--{hook/hookname}-->` & `<!--{hook/hookname $key}-->` (renders TS `tsPluginHooks` & PHP plugin hooks)
 *  - `<!--[diy=id]-->...<!--[/diy]-->` (read-only DIY playback + Moiradi `diy_<id>` slot bridge; editing disabled)
 *  - `<!--{block/123}-->` (read-only `block_display(123)`)
 *  - `<!--{if ...}-->`, `<!--{elseif ...}-->`, `<!--{else}-->`, `<!--{/if}-->`
 *  - `<!--{loop $arr $val}-->`, `<!--{loop $arr $k $v}-->`, `<!--{/loop}-->`
 *  - `<!--{eval ...}-->`, `{lang key}`, `{echo expr}`, `{$var}` / `{$arr[key]}`
 */
final class TemplateCompiler
{
    private const SAFE_TPL_NAME_RE = '/^[a-zA-Z0-9_]+(?:\/[a-zA-Z0-9_]+)*$/';
    private const SAFE_PLUGIN_TPL_RE = '/^([a-zA-Z0-9_]+):([a-zA-Z0-9_]+(?:\/[a-zA-Z0-9_]+)*)$/';

    /**
     * Resolves a `.htm` template path strictly inside `$legacyRoot` via `realpath()`.
     * Supports standard (`forum/viewthread`) and plugin (`zqlj_sign:sign`) template names.
     */
    public static function resolveSourcePath(
        string $name,
        string $legacyRoot,
        string $tplDir = 'template/default'
    ): string {
        $realRoot = realpath($legacyRoot);
        if ($realRoot === false) {
            throw new RuntimeException('LEGACY_ROOT_NOT_MOUNTED: Legacy root directory does not exist.');
        }

        $cleanName = trim($name);
        $candidates = [];

        if (preg_match(self::SAFE_PLUGIN_TPL_RE, $cleanName, $m) === 1) {
            $pluginId = $m[1];
            $tplSub = $m[2];
            $pluginRoots = class_exists('LegacyPluginRunner', false)
                ? LegacyPluginRunner::getPluginRoots($legacyRoot)
                : [$realRoot . '/source/plugin'];
            foreach ($pluginRoots as $pRoot) {
                $candidates[] = $pRoot . '/' . $pluginId . '/template/' . $tplSub . '.htm';
                $candidates[] = $pRoot . '/' . $pluginId . '/template/' . $tplSub . '.php';
            }
        } elseif (preg_match(self::SAFE_TPL_NAME_RE, $cleanName) === 1) {
            $cleanDir = trim($tplDir, '/');
            if (preg_match('/^[a-zA-Z0-9_\/-]+$/', $cleanDir) !== 1 || str_contains($cleanDir, '..')) {
                $cleanDir = 'template/default';
            }
            $candidates[] = $realRoot . '/' . $cleanDir . '/' . $cleanName . '.htm';
            if ($cleanDir !== 'template/default') {
                $candidates[] = $realRoot . '/template/default/' . $cleanName . '.htm';
            }
        } else {
            throw new InvalidArgumentException('INVALID_TEMPLATE_NAME: Disallowed template name "' . $cleanName . '".');
        }

        foreach ($candidates as $candidate) {
            if (!is_file($candidate)) {
                continue;
            }
            $realCandidate = realpath($candidate);
            if ($realCandidate !== false && str_starts_with($realCandidate, $realRoot . DIRECTORY_SEPARATOR)) {
                return $realCandidate;
            }
        }

        throw new RuntimeException('TEMPLATE_NOT_FOUND: Template "' . $cleanName . '" not found.');
    }

    /**
     * Compiles a `.htm` template file to a cached `.tpl.php` file (recompiling only when source mtime changes).
     */
    public static function compileToCache(
        string $sourcePath,
        ?string $cacheDir = null
    ): string {
        $dir = $cacheDir ?? (getenv('PHP_CACHE_DIR') ?: (sys_get_temp_dir() . '/moiradi-tpl-cache'));
        if (!is_dir($dir) && !mkdir($dir, 0755, true) && !is_dir($dir)) {
            throw new RuntimeException('Failed to create template cache directory.');
        }

        $cacheKey = hash('sha256', 'v13:' . $sourcePath);
        $compiledPath = rtrim($dir, '/') . '/' . $cacheKey . '.tpl.php';
        $srcMtime = (int) (filemtime($sourcePath) ?: 0);
        $cacheMtime = is_file($compiledPath) ? (int) (filemtime($compiledPath) ?: 0) : 0;

        if (!is_file($compiledPath) || $srcMtime > $cacheMtime) {
            $raw = file_get_contents($sourcePath);
            if ($raw === false) {
                throw new RuntimeException('Unable to read template source: ' . $sourcePath);
            }
            $phpCode = self::compileSource($raw);
            $tmpFile = $compiledPath . '.' . bin2hex(random_bytes(4)) . '.tmp';
            file_put_contents($tmpFile, $phpCode);
            rename($tmpFile, $compiledPath);
        }

        return $compiledPath;
    }

    /**
     * Compiles Discuz! X3.5 `.htm` template markup into executable PHP source.
     */
    public static function compileSource(string $template): string
    {
        // Strip UTF-8 BOM if present
        if (str_starts_with($template, "\xEF\xBB\xBF")) {
            $template = substr($template, 3);
        }
        // Strip leading Discuz! `.php` template access guards (IN_DISCUZ exit header)
        $template = (string) preg_replace(
            '/^\s*<\?php\s+if\s*\(\s*!\s*defined\s*\(\s*[\'"]IN_DISCUZ[\'"]\s*\)\s*\)\s*(?:\{\s*)?exit\s*\([^)]*\)\s*;(?:\s*\})?\s*\?>\r?\n?/i',
            '',
            $template
        );

        // Normalize Discuz! HTML-commented tags `<!--{...}-->` to `{...}`
        $template = (string) preg_replace('/<!--\{(.+?)\}-->/s', '{$1}', $template);
        // Route optional-library template helpers through `moiradi_*` wrappers so plugins requiring
        // `function_forum.php`, `function_forumlist.php`, `function_credit.php`, `function_home.php`,
        // or `function_spacecp.php` never hit PHP function-redeclaration fatals.
        $template = (string) preg_replace(
            '/\b(rssforumperm|getreplybg|showstars|makecreditlog|allowverify|ckfollow)\s*\(/',
            'moiradi_$1(',
            $template
        );

        // 0. Strip Discuz! ad tags (`{ad/...}` & `{ad varname/...}`) and expand `{csstemplate}`
        $template = (string) preg_replace('/\{ad(?:\s+[a-zA-Z0-9_]+)?\/[^}]+\}/i', '', $template);
        $template = str_replace(
            '{csstemplate}',
            '<?php echo ClassicStyleLoader::renderStyleTags('
            . '(string) ($GLOBALS[\'__MOIRADI_LEGACY_ROOT\'] ?? \'/var/www/legacy\'), '
            . '(string) ($_G[\'style\'][\'tpldir\'] ?? \'template/default\'), '
            . 'is_array($_G[\'style\'] ?? null) ? $_G[\'style\'] : [], '
            . '(string) ($GLOBALS[\'__MOIRADI_CURSCRIPT\'] ?? $_G[\'basescript\'] ?? (defined(\'CURSCRIPT\') ? CURSCRIPT : \'forum\')), '
            . '(string) ($GLOBALS[\'__MOIRADI_CURMODULE\'] ?? (defined(\'CURMODULE\') ? CURMODULE : \'index\')), '
            . 'defined(\'VERHASH\') ? (string) VERHASH : \'moiradi2\''
            . '); ?>',
            $template
        );

        // 1. Read-only DIY regions: `<!--[diy=diy1]-->...<!--[/diy]-->`
        // Bridges `diy_<id>` from Moiradi TS plugin slots + optional legacy cached DIY HTML.
        $template = (string) preg_replace_callback(
            '/<!--\[diy=([a-zA-Z0-9_-]+)\]-->.*?<!--\[\/diy\]-->/s',
            static function (array $m): string {
                $diyId = $m[1];
                $escapedId = htmlspecialchars($diyId, ENT_QUOTES, 'UTF-8');
                $varExportId = var_export($diyId, true);
                return '<div id="' . $escapedId . '" class="area">'
                    . '<?php echo (string) ($_G[\'setting\'][\'pluginhooks\'][\'diy_\' . ' . $varExportId . '] ?? \'\'); ?>'
                    . '<?php echo (string) ($_G[\'cache\'][\'diy_html\'][' . $varExportId . '] ?? \'\'); ?>'
                    . '</div>';
            },
            $template
        );

        // 2. Read-only DIY block tag: `{block/123}` and template capture blocks: `{block varname}...{/block}`
        $template = (string) preg_replace_callback(
            '/\{block\/(\d+)\}/i',
            static fn (array $m): string => '<?php block_display(' . (int) $m[1] . '); ?>',
            $template
        );
        $template = (string) preg_replace_callback(
            '/\{block\s+([a-zA-Z_][a-zA-Z0-9_]*(?:\[[^\]]*\])?)\}(.*?)\{\/block\}/is',
            static fn (array $m): string => '<?php ob_start(); ?>' . $m[2] . '<?php $' . self::quoteArrayKeys($m[1]) . ' = (string) ob_get_clean(); ?>',
            $template
        );

        // 3. Subtemplate inclusion: `{template common/header}` or `{subtemplate common/header}`
        $template = (string) preg_replace_callback(
            '/\{(?:sub)?template\s+([a-zA-Z0-9_:\/]+)\}/',
            static fn (array $m): string => '<?php include template(' . var_export($m[1], true) . '); ?>',
            $template
        );

        // 4. Plugin hook points: `{hook/global_header}` or `{hook/viewthread_postbottom $postcount}`
        $template = (string) preg_replace_callback(
            '/\{hook\/([a-zA-Z0-9_]+)(?:\s+(\$[a-zA-Z0-9_\[\]\'"]+|\d+))?\}/',
            static function (array $m): string {
                $hookKey = var_export($m[1], true);
                if (isset($m[2]) && $m[2] !== '') {
                    $indexExpr = $m[2];
                    return '<?php if (isset($_G[\'setting\'][\'pluginhooks\'][' . $hookKey . '])) {'
                        . ' $__h = $_G[\'setting\'][\'pluginhooks\'][' . $hookKey . '];'
                        . ' echo is_array($__h) ? (string) ($__h[' . $indexExpr . '] ?? \'\') : (string) $__h;'
                        . ' } ?>';
                }
                return '<?php if (isset($_G[\'setting\'][\'pluginhooks\'][' . $hookKey . '])) {'
                    . ' $__h = $_G[\'setting\'][\'pluginhooks\'][' . $hookKey . '];'
                    . ' echo is_array($__h) ? implode(\'\', $__h) : (string) $__h;'
                    . ' } ?>';
            },
            $template
        );

        // 4b. Inline eval & echo directives (MUST run BEFORE `{lang}` so `{eval ... '{lang key}'}` stays valid PHP)
        // Supports Discuz! `{eval}...{/eval}`, multiline `{eval\n...\n}`, and single-line `{eval ...}`.
        $template = (string) preg_replace_callback(
            '/\{eval\}(.*?)\{\/eval\}/is',
            static function (array $m): string {
                $body = str_replace(['<!--', '-->'], '', $m[1]);
                $body = self::resolveEvalLang($body);
                return '<?php ' . self::quoteArrayKeys(trim($body)) . ' ?>';
            },
            $template
        );
        $template = (string) preg_replace_callback(
            '/\{eval[ \t]*\r?\n(.*?)\r?\n[ \t]*\}/is',
            static function (array $m): string {
                $body = trim(self::resolveEvalLang($m[1]));
                $suffix = ($body === '' || str_ends_with($body, ';') || str_ends_with($body, '{') || str_ends_with($body, '}')) ? '' : ';';
                return '<?php ' . self::quoteArrayKeys($body) . $suffix . ' ?>';
            },
            $template
        );
        $template = (string) preg_replace_callback(
            '/\{eval[ \t]+((?:[^{}\r\n]|\{[^{}\r\n]*\})+)\}/i',
            static function (array $m): string {
                $body = trim(self::resolveEvalLang($m[1]));
                $suffix = ($body === '' || str_ends_with($body, ';') || str_ends_with($body, '{') || str_ends_with($body, '}')) ? '' : ';';
                return '<?php ' . self::quoteArrayKeys($body) . $suffix . ' ?>';
            },
            $template
        );
        $template = (string) preg_replace_callback(
            '/\{echo\s+(.+?)\}/is',
            static fn (array $m): string => '<?php echo ' . self::quoteArrayKeys($m[1]) . '; ?>',
            $template
        );

        // 5. Language lookup: `{lang template_key}` or `{lang plugin_id:key}`
        // If a Discuz! lang string embeds template variables (e.g. `search_result_keyword`, `pm_num`),
        // expand it inline so subsequent variable rules (#11/#13) interpolate `$keyword` / `{$index['num']}`.
        $template = (string) preg_replace_callback(
            '/\{lang\s+([a-zA-Z0-9_:\/.-]+)\}/',
            static function (array $m): string {
                $key = $m[1];
                if (str_contains($key, ':')) {
                    [$file, $var] = explode(':', $key, 2);
                    return '<?php echo lang(' . var_export('plugin/' . $file, true) . ', ' . var_export($var, true) . '); ?>';
                }
                if (function_exists('lang')) {
                    $resolved = lang('template', $key);
                    if ($resolved !== $key && str_contains($resolved, '$')) {
                        return $resolved;
                    }
                }
                return '<?php echo lang(\'template\', ' . var_export($key, true) . '); ?>';
            },
            $template
        );

        // 6. Control structures: if / elseif / else / /if (case-insensitive to match real Discuz! templates e.g. `{/If}`)
        $template = (string) preg_replace_callback(
            '/\{if\s+(.+?)\}/is',
            static fn (array $m): string => '<?php if (' . self::quoteArrayKeys($m[1]) . ') { ?>',
            $template
        );
        $template = (string) preg_replace_callback(
            '/\{elseif\s+(.+?)\}/is',
            static fn (array $m): string => '<?php } elseif (' . self::quoteArrayKeys($m[1]) . ') { ?>',
            $template
        );
        $template = str_ireplace('{else}', '<?php } else { ?>', $template);
        $template = str_ireplace('{/if}', '<?php } ?>', $template);

        // 7. Loops: `{loop $arr $key $val}` and `{loop $arr $val}`
        $template = (string) preg_replace_callback(
            '/\{loop\s+(\S+)\s+(\$[a-zA-Z_\x7f-\xff][a-zA-Z0-9_\x7f-\xff]*)\s+(\$[a-zA-Z_\x7f-\xff][a-zA-Z0-9_\x7f-\xff]*)\}/i',
            static fn (array $m): string => '<?php if (is_array(' . self::quoteArrayKeys($m[1]) . ')) { foreach (' . self::quoteArrayKeys($m[1]) . ' as ' . $m[2] . ' => ' . $m[3] . ') { ?>',
            $template
        );
        $template = (string) preg_replace_callback(
            '/\{loop\s+(\S+)\s+(\$[a-zA-Z_\x7f-\xff][a-zA-Z0-9_\x7f-\xff]*)\}/i',
            static fn (array $m): string => '<?php if (is_array(' . self::quoteArrayKeys($m[1]) . ')) { foreach (' . self::quoteArrayKeys($m[1]) . ' as ' . $m[2] . ') { ?>',
            $template
        );
        $template = str_ireplace('{/loop}', '<?php } } ?>', $template);

        // 8. (Inline eval & echo handled in step 4b above)

        // 9. Helper call tags: `{avatar($uid, 'small')}` and `{date($ts, 'u')}`
        $template = (string) preg_replace_callback(
            '/\{avatar\((.+?)\)\}/',
            static fn (array $m): string => '<?php echo avatar(' . self::quoteArrayKeys($m[1]) . '); ?>',
            $template
        );
        $template = (string) preg_replace_callback(
            '/\{date\((.+?)\)\}/',
            static fn (array $m): string => '<?php echo dgmdate(' . self::quoteArrayKeys($m[1]) . '); ?>',
            $template
        );

        // 10. Discuz! X3.5 fallback expressions: `{$var or 'default'}` (supports 1-level nested array indices like `[$post[pid]]`)
        $template = (string) preg_replace_callback(
            '/\{(\$[a-zA-Z_\x7f-\xff][a-zA-Z0-9_\x7f-\xff]*(?:\[(?:[^\[\]]|\[[^\[\]]*\])*\])*)\s+or\s+(.+?)\}/',
            static function (array $m): string {
                $expr = self::quoteArrayKeys($m[1]);
                $fallback = self::quoteArrayKeys($m[2]);
                return '<?php echo !empty(' . $expr . ') ? ' . $expr . ' : (' . $fallback . '); ?>';
            },
            $template
        );

        // 11. Braced variable interpolation: `{$var}`, `{$arr['key']}`, `{$arr[key]}` (supports nested array indices)
        $template = (string) preg_replace_callback(
            '/\{(\$[a-zA-Z_\x7f-\xff][a-zA-Z0-9_\x7f-\xff]*(?:\[(?:[^\[\]]|\[[^\[\]]*\])*\])*)\}/',
            static fn (array $m): string => '<?php echo ' . self::quoteArrayKeys($m[1]) . ' ?? \'\'; ?>',
            $template
        );

        // 12. Uppercase constants: `{FORMHASH}`, `{IMGDIR}`, `{STYLEIMGDIR}`, `{TPLDIR}`
        // Style path constants prefer `$_G['style']` so per-request third-party themes work cleanly.
        $template = str_replace(
            ['{IMGDIR}', '{STYLEIMGDIR}', '{TPLDIR}'],
            [
                '<?php echo (string) ($_G[\'style\'][\'imgdir\'] ?? (defined(\'IMGDIR\') ? IMGDIR : \'/static/image/common\')); ?>',
                '<?php echo (string) ($_G[\'style\'][\'styleimgdir\'] ?? (defined(\'STYLEIMGDIR\') ? STYLEIMGDIR : \'/static/image/common\')); ?>',
                '<?php echo (string) ($_G[\'style\'][\'tpldir\'] ?? (defined(\'TPLDIR\') ? TPLDIR : \'template/default\')); ?>',
            ],
            $template
        );
        $template = (string) preg_replace(
            '/\{([A-Z][A-Z0-9_]{2,})\}/',
            '<?php echo defined(\'$1\') ? constant(\'$1\') : \'\'; ?>',
            $template
        );

        // 13. Bare Discuz! variables outside PHP tags (e.g. `$_G['setting']['bbname']`, `$navtitle`)
        $parts = preg_split('/(<\?php.*?\?>)/s', $template, -1, PREG_SPLIT_DELIM_CAPTURE);
        if (is_array($parts)) {
            $rebuilt = '';
            foreach ($parts as $idx => $segment) {
                if ($idx % 2 === 1) {
                    $rebuilt .= $segment;
                } else {
                    $rebuilt .= (string) preg_replace_callback(
                        '/(\$[a-zA-Z_\x7f-\xff][a-zA-Z0-9_\x7f-\xff]*(?:\[(?:[a-zA-Z0-9_\'"$.-]+|\[[a-zA-Z0-9_\'"$-]+\])+\])*)/',
                        static fn (array $m): string => '<?php echo ' . self::quoteArrayKeys($m[1]) . ' ?? \'\'; ?>',
                        $segment
                    );
                }
            }
            $template = $rebuilt;
        }

        return "<?php if (!defined('IN_DISCUZ')) { exit('Access Denied'); } ?>\n" . $template;
    }

    /**
     * Resolves `{lang ...}` placeholders nested inside `{eval ...}` blocks at compile time
     * (matching Discuz! `class_template.php` behavior for `array('{lang pm}')` and `array({lang timezone})`).
     */
    private static function resolveEvalLang(string $code): string
    {
        return (string) preg_replace_callback(
            '/\{lang\s+([a-zA-Z0-9_:\/.-]+)\}/',
            static function (array $m): string {
                $key = $m[1];
                if ($key === 'timezone') {
                    $resolved = function_exists('lang') ? lang('template', 'timezone') : 'timezone';
                    if ($resolved === 'timezone' || !str_contains($resolved, '=>')) {
                        return "'9999' => '使用系统默认', '0' => '(GMT) UTC', '8' => '(GMT +08:00) 北京, 香港, 台北'";
                    }
                    return $resolved;
                }
                if (function_exists('lang')) {
                    if (str_contains($key, ':')) {
                        [$file, $var] = explode(':', $key, 2);
                        $val = lang('plugin/' . $file, $var);
                    } else {
                        $val = lang('template', $key);
                    }
                } else {
                    $val = $key;
                }
                return str_replace(["\\", "'", '"'], ["\\\\", "\\'", '\\"'], $val);
            },
            $code
        );
    }

    /**
     * Quotes bare Discuz! array keys (`$_G[setting][bbname]` -> `$_G['setting']['bbname']`)
     * so compiled templates do not throw PHP 8 `Undefined constant` errors.
     */
    private static function quoteArrayKeys(string $expr): string
    {
        return (string) preg_replace('/\[([a-zA-Z_][a-zA-Z0-9_]*)\]/', "['$1']", $expr);
    }
}
