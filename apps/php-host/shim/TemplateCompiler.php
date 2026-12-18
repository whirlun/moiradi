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
            $candidates[] = $realRoot . '/source/plugin/' . $pluginId . '/template/' . $tplSub . '.htm';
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

        $cacheKey = hash('sha256', $sourcePath);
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

        // Normalize Discuz! HTML-commented tags `<!--{...}-->` to `{...}`
        $template = (string) preg_replace('/<!--\{(.+?)\}-->/s', '{$1}', $template);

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

        // 2. Read-only DIY block tag: `{block/123}`
        $template = (string) preg_replace_callback(
            '/\{block\/(\d+)\}/',
            static fn (array $m): string => '<?php block_display(' . (int) $m[1] . '); ?>',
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

        // 5. Language lookup: `{lang template_key}` or `{lang plugin_id:key}`
        $template = (string) preg_replace_callback(
            '/\{lang\s+([a-zA-Z0-9_:\/.-]+)\}/',
            static function (array $m): string {
                $key = $m[1];
                if (str_contains($key, ':')) {
                    [$file, $var] = explode(':', $key, 2);
                    return '<?php echo lang(' . var_export('plugin/' . $file, true) . ', ' . var_export($var, true) . '); ?>';
                }
                return '<?php echo lang(\'template\', ' . var_export($key, true) . '); ?>';
            },
            $template
        );

        // 6. Control structures: if / elseif / else / /if
        $template = (string) preg_replace('/\{if\s+(.+?)\}/s', '<?php if ($1) { ?>', $template);
        $template = (string) preg_replace('/\{elseif\s+(.+?)\}/s', '<?php } elseif ($1) { ?>', $template);
        $template = str_replace('{else}', '<?php } else { ?>', $template);
        $template = str_replace('{/if}', '<?php } ?>', $template);

        // 7. Loops: `{loop $arr $key $val}` and `{loop $arr $val}`
        $template = (string) preg_replace(
            '/\{loop\s+(\S+)\s+(\$[a-zA-Z_\x7f-\xff][a-zA-Z0-9_\x7f-\xff]*)\s+(\$[a-zA-Z_\x7f-\xff][a-zA-Z0-9_\x7f-\xff]*)\}/',
            '<?php if (is_array($1)) { foreach ($1 as $2 => $3) { ?>',
            $template
        );
        $template = (string) preg_replace(
            '/\{loop\s+(\S+)\s+(\$[a-zA-Z_\x7f-\xff][a-zA-Z0-9_\x7f-\xff]*)\}/',
            '<?php if (is_array($1)) { foreach ($1 as $2) { ?>',
            $template
        );
        $template = str_replace('{/loop}', '<?php } } ?>', $template);

        // 8. Inline eval & echo directives
        $template = (string) preg_replace('/\{eval\s+(.+?)\}/s', '<?php $1; ?>', $template);
        $template = (string) preg_replace('/\{echo\s+(.+?)\}/s', '<?php echo $1; ?>', $template);

        // 9. Helper call tags: `{avatar($uid, 'small')}` and `{date($ts, 'u')}`
        $template = (string) preg_replace('/\{avatar\((.+?)\)\}/', '<?php echo avatar($1); ?>', $template);
        $template = (string) preg_replace('/\{date\((.+?)\)\}/', '<?php echo dgmdate($1); ?>', $template);

        // 10. Variable interpolation: `{$var}`, `{$arr['key']}`, `{$arr[key]}`
        $template = (string) preg_replace_callback(
            '/\{(\$[a-zA-Z_\x7f-\xff][a-zA-Z0-9_\x7f-\xff]*(?:\[[a-zA-Z0-9_\'"$-]+\])*)\}/',
            static function (array $m): string {
                $expr = (string) preg_replace('/\[([a-zA-Z_][a-zA-Z0-9_]*)\]/', "['$1']", $m[1]);
                return '<?php echo ' . $expr . '; ?>';
            },
            $template
        );

        // 11. Uppercase constants: `{FORMHASH}`, `{IMGDIR}` (only if defined)
        $template = (string) preg_replace(
            '/\{([A-Z][A-Z0-9_]{2,})\}/',
            '<?php echo defined(\'$1\') ? constant(\'$1\') : \'\'; ?>',
            $template
        );

        return "<?php if (!defined('IN_DISCUZ')) { exit('Access Denied'); } ?>\n" . $template;
    }
}
