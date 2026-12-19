<?php
declare(strict_types=1);

/**
 * Loads Discuz! Classic theme metadata (`discuz_style_*.xml`) and compiles
 * theme-specific CSS (`common.css` + `extend_common.css` + module sections
 * from `module.css` + `extend_module.css`) with full Discuz! style token
 * substitution and cached output under `PHP_CACHE_DIR`.
 */
final class ClassicStyleLoader
{
    private const SAFE_TPLDIR_RE = '/^template\/[a-zA-Z0-9_-]{1,64}$/';

    /** @var array<string, string> Default Discuz! X3.5 style tokens used when omitted by a theme XML. */
    private const DEFAULT_TOKENS = [
        'link' => '#333333',
        'highlightlink' => '#369',
        'menutext' => '#FFFFFF',
        'footertext' => '#666666',
        'menubgcolor' => '#2B7ACD',
        'menucurbgcolor' => '#005AB4',
        'menuhoverbgcolor' => '#005AB4',
        'menuhovertext' => '#FFFFFF',
        'headertext' => '#444444',
        'lightlink' => '#FFFFFF',
        'floatbgcolor' => '#FFFFFF',
        'dropmenubgcolor' => '#FEFEFE',
        'floatmaskbgcolor' => '#000000',
        'dropmenuborder' => '#DDDDDD',
        'specialbg' => '#E5EDF2',
        'specialborder' => '#C2D5E3',
        'commonbg' => '#F2F2F2',
        'commonborder' => '#CDCDCD',
        'inputbg' => '#FFFFFF',
        'inputborder' => '#E0E0E0',
        'inputborderdarkcolor' => '#848484',
        'sidebgcolor' => '#E5EDF2',
        'headerbgcolor' => '',
        'headerborder' => '0',
        'bgcolor' => '#FFFFFF',
        'titlebgcolor' => '#E5EDF2',
        'noticetext' => '#F26C4F',
        'lighttext' => '#999999',
        'midtext' => '#666666',
        'tabletext' => '#444444',
        'font' => "Tahoma,'Microsoft YaHei','Simsun'",
        'fontsize' => '12px/1.5',
        'smfont' => 'Tahoma,Helvetica,sans-serif',
        'smfontsize' => '0.83em',
        'threadtitlefont' => "Tahoma,'Microsoft YaHei','Simsun'",
        'threadtitlefontsize' => '14px',
        'msgfontsize' => '14px',
        'wrapbg' => '#FFFFFF',
        'wrapbordercolor' => '#CCCCCC',
        'contentseparate' => '#C2D5E3',
    ];

    /**
     * Strictly validates and confines a Classic template directory under `$legacyRoot`.
     */
    public static function normalizeTplDir(?string $rawTplDir, string $legacyRoot): string
    {
        if ($rawTplDir === null || $rawTplDir === '' || $rawTplDir === 'template/default') {
            return 'template/default';
        }
        $trimmed = trim($rawTplDir, '/');
        if (str_starts_with($trimmed, './')) {
            $trimmed = substr($trimmed, 2);
        }
        if (preg_match(self::SAFE_TPLDIR_RE, $trimmed) !== 1 || str_contains($trimmed, '..')) {
            return 'template/default';
        }
        $realRoot = realpath($legacyRoot);
        if ($realRoot === false) {
            return 'template/default';
        }
        $realDir = realpath($realRoot . '/' . $trimmed);
        if ($realDir === false || !is_dir($realDir) || !str_starts_with($realDir, $realRoot . DIRECTORY_SEPARATOR)) {
            return 'template/default';
        }
        return $trimmed;
    }

    /**
     * Loads style metadata (`imgdir`, `styleimgdir`, `boardlogo`, and color/font tokens)
     * from `<tplDir>/discuz_style_*.xml` (supporting both UTF-8 and GBK-encoded Discuz! XMLs).
     *
     * @return array<string, mixed>
     */
    public static function loadStyle(string $legacyRoot, string $tplDir, string $bbname = 'Moiradi'): array
    {
        $safeTplDir = self::normalizeTplDir($tplDir, $legacyRoot);
        $defaultLogo = '<img src="/static/image/common/logo.svg" alt="' . htmlspecialchars($bbname, ENT_QUOTES, 'UTF-8') . '" border="0" />';
        $defaultStyle = array_merge(self::DEFAULT_TOKENS, [
            'tpldir' => 'template/default',
            'imgdir' => '/static/image/common',
            'styleimgdir' => '/static/image/common',
            'boardimg' => 'logo.svg',
            'boardlogo' => $defaultLogo,
            'searchlogo' => $defaultLogo,
        ]);

        if ($safeTplDir === 'template/default') {
            return $defaultStyle;
        }

        $realRoot = realpath($legacyRoot);
        if ($realRoot === false) {
            return $defaultStyle;
        }
        $realTplDir = realpath($realRoot . '/' . $safeTplDir);
        if ($realTplDir === false || !is_dir($realTplDir)) {
            return $defaultStyle;
        }

        $tokens = self::DEFAULT_TOKENS;
        $parsed = [];
        $xmlFiles = glob($realTplDir . '/discuz_style_*.xml') ?: [];
        sort($xmlFiles);
        if ($xmlFiles !== []) {
            $parsed = self::parseStyleXml($xmlFiles[0]);
            foreach ($parsed as $k => $v) {
                if ($v !== '') {
                    $tokens[$k] = $v;
                }
            }
        }

        // X3.1-X3.4 themes often define `menuhoverbgcolor` without X3.5's `menucurbgcolor`
        if (empty($tokens['menucurbgcolor']) || (!isset($parsed['menucurbgcolor']) && !empty($parsed['menuhoverbgcolor']))) {
            $tokens['menucurbgcolor'] = $tokens['menuhoverbgcolor'];
        }

        $imgdir = self::normalizeAssetDir($tokens['imgdir'] ?? '', $realRoot, '/static/image/common');
        $defaultStyleImgDir = $imgdir;
        if (empty($tokens['styleimgdir'])) {
            foreach (['images', 'image', 'img'] as $sub) {
                if (is_dir($realTplDir . '/' . $sub)) {
                    $defaultStyleImgDir = '/' . $safeTplDir . '/' . $sub;
                    break;
                }
            }
        }
        $styleimgdir = self::normalizeAssetDir($tokens['styleimgdir'] ?? '', $realRoot, $defaultStyleImgDir);
        $boardimg = self::sanitizeFilename((string) ($tokens['boardimg'] ?? 'logo.png'));
        $logoUrl = self::resolveImageUrl($boardimg, $realRoot, $styleimgdir, $imgdir, '/static/image/common/logo.svg');

        $logoHtml = '<img src="' . htmlspecialchars($logoUrl, ENT_QUOTES, 'UTF-8') . '" alt="' . htmlspecialchars($bbname, ENT_QUOTES, 'UTF-8') . '" border="0" />';
        $style = array_merge($tokens, [
            'tpldir' => $safeTplDir,
            'imgdir' => $imgdir,
            'styleimgdir' => $styleimgdir,
            'boardimg' => $boardimg,
            'boardlogo' => $logoHtml,
            'searchlogo' => $logoHtml,
        ]);

        return $style;
    }

    /**
     * Emits `<link>` tags for `template/default`, or a compiled `<style>` block
     * combining `common.css`, `extend_common.css`, and matching `module.css` +
     * `extend_module.css` rules for third-party Classic Discuz! themes.
     *
     * @param array<string, mixed> $style
     */
    public static function renderStyleTags(
        string $legacyRoot,
        string $tplDir,
        array $style,
        string $script,
        string $mod,
        string $verhash = 'moiradi2',
        ?string $cacheDir = null
    ): string {
        $safeTplDir = self::normalizeTplDir($tplDir, $legacyRoot);
        $escapedVer = htmlspecialchars($verhash, ENT_QUOTES, 'UTF-8');

        if ($safeTplDir === 'template/default') {
            $modCss = '/data/cache/style_1_' . preg_replace('/[^a-zA-Z0-9_]/', '', $script)
                . '_' . preg_replace('/[^a-zA-Z0-9_]/', '', $mod) . '.css';
            $tags = '<link rel="stylesheet" type="text/css" href="/data/cache/style_1_common.css?' . $escapedVer . '" />'
                . '<link rel="stylesheet" type="text/css" href="' . htmlspecialchars($modCss, ENT_QUOTES, 'UTF-8') . '?' . $escapedVer . '" />';
            $realRoot = realpath($legacyRoot);
            if ($realRoot !== false) {
                $cleanScript = strtolower((string) preg_replace('/[^a-zA-Z0-9_]/', '', $script));
                $cleanMod = strtolower((string) preg_replace('/[^a-zA-Z0-9_]/', '', $mod));
                $pluginCss = self::compilePluginCss($realRoot, $style, $cleanScript, $cleanMod, $cacheDir);
                if ($pluginCss !== '') {
                    $safePluginCss = str_ireplace('</style', '<\\/style', $pluginCss);
                    $tags .= '<style id="moiradi-classic-plugin-css" type="text/css">' . $safePluginCss . '</style>';
                }
            }
            return $tags;
        }

        $compiledCss = self::compileThemeCss($legacyRoot, $safeTplDir, $style, $script, $mod, $cacheDir);
        // Prevent any CSS sequence from breaking out of the `<style>` element
        $safeCss = str_ireplace('</style', '<\\/style', $compiledCss);
        return '<style id="moiradi-classic-theme" type="text/css">' . $safeCss . '</style>';
    }

    /**
     * Compiles and caches theme CSS for a third-party Classic Discuz! theme.
     *
     * @param array<string, mixed> $style
     */
    public static function compileThemeCss(
        string $legacyRoot,
        string $safeTplDir,
        array $style,
        string $script,
        string $mod,
        ?string $cacheDir = null
    ): string {
        $realRoot = realpath($legacyRoot);
        if ($realRoot === false) {
            return '';
        }

        $themeCommon = $realRoot . '/' . $safeTplDir . '/common/common.css';
        $themeModule = $realRoot . '/' . $safeTplDir . '/common/module.css';
        $inheritsDefaultCommon = !is_file($themeCommon);
        $sources = [
            'baseCommon' => $inheritsDefaultCommon ? ($realRoot . '/template/default/common/common.css') : $themeCommon,
            'extCommon' => $realRoot . '/' . $safeTplDir . '/common/extend_common.css',
            'baseModule' => is_file($themeModule) ? $themeModule : ($realRoot . '/template/default/common/module.css'),
            'extModule' => $realRoot . '/' . $safeTplDir . '/common/extend_module.css',
        ];
        $pluginCssFiles = self::collectPluginCssFiles($realRoot);
        $xmlFiles = glob($realRoot . '/' . $safeTplDir . '/discuz_style_*.xml') ?: [];
        sort($xmlFiles);

        $mtimes = [];
        foreach ($sources as $path) {
            $mtimes[] = is_file($path) ? (string) (filemtime($path) ?: 0) : '0';
        }
        foreach ($xmlFiles as $xf) {
            $mtimes[] = (string) (filemtime($xf) ?: 0);
        }
        foreach (array_merge($pluginCssFiles['common'], $pluginCssFiles['module']) as $pf) {
            $mtimes[] = $pf . '@' . (filemtime($pf) ?: 0);
        }

        $dir = $cacheDir ?? (getenv('PHP_CACHE_DIR') ?: (sys_get_temp_dir() . '/moiradi-tpl-cache'));
        if (!is_dir($dir)) {
            @mkdir($dir, 0755, true);
        }
        $cleanScript = strtolower((string) preg_replace('/[^a-zA-Z0-9_]/', '', $script));
        $cleanMod = strtolower((string) preg_replace('/[^a-zA-Z0-9_]/', '', $mod));
        $cacheKey = hash('sha256', 'css-v5:' . $safeTplDir . ':' . $cleanScript . ':' . $cleanMod . ':' . implode('|', $mtimes));
        $cacheFile = rtrim($dir, '/') . '/' . $cacheKey . '.css';

        if (is_file($cacheFile)) {
            $cached = file_get_contents($cacheFile);
            if ($cached !== false) {
                return $cached;
            }
        }

        $parts = [];
        if (is_file($sources['baseCommon'])) {
            $parts[] = (string) file_get_contents($sources['baseCommon']);
        }
        // Discuz! X3.5 `common.css` hardcodes 1200px column widths (`.ct2 .mn: 970px`, `.ct2_a .mn: 1010px`,
        // `.ct3_a .mn: 775px`, `#toptb: min-width 1200px`). Make them fluid BEFORE `extend_common.css` so
        // themes with custom `.wp` widths (e.g. X3.1-X3.4 960px themes) keep two/three-column layouts aligned
        // while staying pixel-identical at 1200px and allowing themes to override in `extend_common.css`.
        if ($inheritsDefaultCommon) {
            $parts[] = "body, #toptb { min-width: 0; }\n"
                . ".ct2 .mn { width: calc(100% - 230px); }\n"
                . ".ct2_a .mn { width: calc(100% - 190px); }\n"
                . ".ct3_a .mn { width: calc(100% - 425px); }";
        }
        if (is_file($sources['baseModule'])) {
            $parts[] = self::extractModuleCss((string) file_get_contents($sources['baseModule']), $cleanScript, $cleanMod);
        }
        if (is_file($sources['extCommon'])) {
            $parts[] = (string) file_get_contents($sources['extCommon']);
        }
        if (is_file($sources['extModule'])) {
            $parts[] = self::extractModuleCss((string) file_get_contents($sources['extModule']), $cleanScript, $cleanMod);
        }
        foreach ($pluginCssFiles['common'] as $pCommon) {
            $parts[] = (string) file_get_contents($pCommon);
        }
        foreach ($pluginCssFiles['module'] as $pModule) {
            $parts[] = self::extractModuleCss((string) file_get_contents($pModule), $cleanScript, $cleanMod);
        }

        $compiled = self::finalizeCss($parts, $style, $realRoot, true);

        if (is_dir($dir)) {
            $tmp = $cacheFile . '.' . bin2hex(random_bytes(4)) . '.tmp';
            if (@file_put_contents($tmp, $compiled) !== false) {
                @rename($tmp, $cacheFile);
            }
        }

        return $compiled;
    }

    /**
     * Collects `template/extend_common.css` and `template/extend_module.css` files from
     * enabled legacy plugins (strictly confined under `$realRoot`).
     *
     * @return array{common: list<string>, module: list<string>}
     */
    private static function collectPluginCssFiles(string $realRoot): array
    {
        if (!class_exists('LegacyPluginRunner', false)) {
            return ['common' => [], 'module' => []];
        }
        $enabled = LegacyPluginRunner::discoverPluginIds($realRoot);
        if ($enabled === []) {
            return ['common' => [], 'module' => []];
        }
        $roots = LegacyPluginRunner::getPluginRoots($realRoot);
        $common = [];
        $module = [];
        foreach ($enabled as $pluginId) {
            if (preg_match('/^[a-zA-Z0-9_]+$/', $pluginId) !== 1) {
                continue;
            }
            $foundCommon = false;
            $foundModule = false;
            foreach ($roots as $pRoot) {
                $realPRoot = realpath($pRoot);
                if ($realPRoot === false) {
                    continue;
                }
                if (!$foundCommon) {
                    $cand = realpath($realPRoot . '/' . $pluginId . '/template/extend_common.css');
                    if ($cand !== false && is_file($cand) && str_starts_with($cand, $realPRoot . DIRECTORY_SEPARATOR)) {
                        $common[] = $cand;
                        $foundCommon = true;
                    }
                }
                if (!$foundModule) {
                    $cand = realpath($realPRoot . '/' . $pluginId . '/template/extend_module.css');
                    if ($cand !== false && is_file($cand) && str_starts_with($cand, $realPRoot . DIRECTORY_SEPARATOR)) {
                        $module[] = $cand;
                        $foundModule = true;
                    }
                }
            }
        }
        return ['common' => $common, 'module' => $module];
    }

    /**
     * Compiles and caches CSS contributed by enabled plugins (`extend_common.css` + matching
     * `extend_module.css` sections) for use on `template/default`.
     *
     * @param array<string, mixed> $style
     */
    private static function compilePluginCss(
        string $realRoot,
        array $style,
        string $cleanScript,
        string $cleanMod,
        ?string $cacheDir = null
    ): string {
        $files = self::collectPluginCssFiles($realRoot);
        if ($files['common'] === [] && $files['module'] === []) {
            return '';
        }
        $mtimes = [];
        foreach (array_merge($files['common'], $files['module']) as $pf) {
            $mtimes[] = $pf . '@' . (filemtime($pf) ?: 0);
        }
        $dir = $cacheDir ?? (getenv('PHP_CACHE_DIR') ?: (sys_get_temp_dir() . '/moiradi-tpl-cache'));
        if (!is_dir($dir)) {
            @mkdir($dir, 0755, true);
        }
        $cacheKey = hash('sha256', 'css-plugin-v1:' . $cleanScript . ':' . $cleanMod . ':' . implode('|', $mtimes));
        $cacheFile = rtrim($dir, '/') . '/' . $cacheKey . '.css';
        if (is_file($cacheFile)) {
            $cached = file_get_contents($cacheFile);
            if ($cached !== false) {
                return $cached;
            }
        }

        $parts = [];
        foreach ($files['common'] as $pCommon) {
            $parts[] = (string) file_get_contents($pCommon);
        }
        foreach ($files['module'] as $pModule) {
            $parts[] = self::extractModuleCss((string) file_get_contents($pModule), $cleanScript, $cleanMod);
        }
        $compiled = self::finalizeCss($parts, $style, $realRoot, false);

        if (is_dir($dir)) {
            $tmp = $cacheFile . '.' . bin2hex(random_bytes(4)) . '.tmp';
            if (@file_put_contents($tmp, $compiled) !== false) {
                @rename($tmp, $cacheFile);
            }
        }

        return $compiled;
    }

    /**
     * Strips comments, resolves `{IMGDIR}`/`{STYLEIMGDIR}` URLs, substitutes Discuz! style tokens,
     * and optionally appends white-navbar accent overrides for third-party themes.
     *
     * @param list<string> $parts
     * @param array<string, mixed> $style
     */
    private static function finalizeCss(array $parts, array $style, string $realRoot, bool $includeAccentFix): string
    {
        $rawCss = implode("\n", array_filter($parts, static fn (string $s): bool => $s !== ''));
        if ($rawCss === '') {
            return '';
        }
        // Strip standard block comments cleanly (section markers were already consumed)
        $rawCss = (string) preg_replace('/\/\*.*?\*\//s', '', $rawCss);

        $imgdir = (string) ($style['imgdir'] ?? '/static/image/common');
        $styleimgdir = (string) ($style['styleimgdir'] ?? $imgdir);
        // Fall back missing theme assets (e.g. X3.5 dzicon.woff2/.woff/.eot in X3.1-X3.4 themes) to /static/image/common
        $rawCss = (string) preg_replace_callback(
            '/url\(\s*([\'"]?)\{(IMGDIR|STYLEIMGDIR)\}\/([^\'")?#\s]+)([^\'")\s]*)\1\s*\)/i',
            static function (array $m) use ($realRoot, $imgdir, $styleimgdir): string {
                $quote = $m[1];
                $token = strtoupper($m[2]);
                $file = $m[3];
                $suffix = $m[4];
                $preferred = $token === 'STYLEIMGDIR' ? $styleimgdir : $imgdir;
                $resolved = self::resolveImageUrl($file, $realRoot, $preferred, $imgdir, '/static/image/common/' . $file);
                return 'url(' . $quote . $resolved . $suffix . $quote . ')';
            },
            $rawCss
        );

        $replacements = self::buildCssTokenMap($style, $realRoot);
        $compiled = strtr($rawCss, $replacements);

        if ($includeAccentFix) {
            // X3.5 buttons/search/accent classes use {MENUBGCOLOR} with white foregrounds; for white-navbar
            // third-party themes (e.g. menubgcolor=#FFF), map them to the theme's accent color.
            $menuColor = strtolower($replacements['{MENUBGCOLOR}'] ?? '');
            if ($menuColor === '#fff' || $menuColor === '#ffffff' || $menuColor === 'white') {
                $accent = self::DEFAULT_TOKENS['menubgcolor'];
                foreach (['{MENUHOVERBGCOLOR}', '{HIGHLIGHTLINK}'] as $candidateKey) {
                    $cand = trim((string) ($replacements[$candidateKey] ?? ''));
                    if ($cand !== '' && !in_array(strtolower($cand), ['#fff', '#ffffff', 'white'], true)) {
                        $accent = $cand;
                        break;
                    }
                }
                $compiled .= "\n#scbar_btn, #scform_submit, .pgsbtn { background: {$accent}; color: #FFF; }"
                    . "\n#scform_srchtxt { border-color: {$accent}; }"
                    . "\n#scform_tb .a::before { border-bottom-color: {$accent}; }"
                    . "\n.fc-p, .appl li a i:before { color: {$accent}; }";
            }
        }
        // Compact excessive blank lines
        $compiled = (string) preg_replace("/\r\n?/", "\n", $compiled);
        $compiled = (string) preg_replace("/\n{2,}/", "\n", $compiled);
        return trim($compiled);
    }

    /**
     * Extracts CSS rules matching Discuz module section markers (e.g. `forum::index`)
     * from `module.css` and `extend_module.css`.
     */
    public static function extractModuleCss(string $css, string $script, string $mod): string
    {
        if ($css === '') {
            return '';
        }
        $targetFull = strtolower($script . '::' . $mod);
        $targetScript = strtolower($script);
        $matched = [];

        if (preg_match_all('/\/\*\*\s*([a-zA-Z0-9_:, \t-]+?)\s*\*\*\/(.*?)\/\*\*\s*end\s*\*\*\//is', $css, $matches, PREG_SET_ORDER) > 0) {
            foreach ($matches as $m) {
                $selectors = explode(',', strtolower(trim($m[1])));
                foreach ($selectors as $sel) {
                    $s = trim($sel);
                    if ($s === $targetFull || $s === $targetScript) {
                        $matched[] = trim($m[2]);
                        break;
                    }
                }
            }
        }
        return implode("\n", $matched);
    }

    /**
     * Parses a Discuz! `discuz_style_*.xml` file safely (no network entities, GBK -> UTF-8 conversion).
     *
     * @return array<string, string>
     */
    private static function parseStyleXml(string $xmlPath): array
    {
        $raw = @file_get_contents($xmlPath);
        if (!is_string($raw) || $raw === '') {
            return [];
        }
        if (function_exists('mb_check_encoding') && !mb_check_encoding($raw, 'UTF-8')) {
            $raw = (string) mb_convert_encoding($raw, 'UTF-8', 'GB18030,GBK,ISO-8859-1');
        }
        // Always normalize XML declaration encoding to UTF-8 so SimpleXML parses UTF-8 bytes cleanly
        $raw = (string) preg_replace('/<\?xml\s+version="1\.0"\s+encoding="[^"]+"\s*\?>/i', '<?xml version="1.0" encoding="UTF-8"?>', $raw, 1);

        $prevUseErrors = libxml_use_internal_errors(true);
        $xml = simplexml_load_string($raw, SimpleXMLElement::class, LIBXML_NOCDATA | LIBXML_NONET);
        libxml_clear_errors();
        libxml_use_internal_errors($prevUseErrors);

        if (!$xml instanceof SimpleXMLElement) {
            return [];
        }

        $result = [];
        foreach ($xml->item as $topItem) {
            if ((string) ($topItem['id'] ?? '') !== 'Data') {
                continue;
            }
            foreach ($topItem->item as $dataItem) {
                if ((string) ($dataItem['id'] ?? '') !== 'style') {
                    continue;
                }
                foreach ($dataItem->item as $styleItem) {
                    $key = strtolower(trim((string) ($styleItem['id'] ?? '')));
                    $val = trim((string) $styleItem);
                    if ($key !== '' && preg_match('/^[a-z0-9_]+$/', $key) === 1) {
                        $result[$key] = $val;
                    }
                }
            }
        }
        return $result;
    }

    /**
     * Builds the Discuz! `{TOKEN}` -> CSS replacement map (matching Discuz! `cache_styles.php`).
     *
     * @param array<string, mixed> $style
     * @return array<string, string>
     */
    private static function buildCssTokenMap(array $style, string $realRoot): array
    {
        $imgdir = (string) ($style['imgdir'] ?? '/static/image/common');
        $styleimgdir = (string) ($style['styleimgdir'] ?? $imgdir);

        $get = static function (string $key, string $fallback = '') use ($style): string {
            $v = isset($style[$key]) && is_string($style[$key]) ? trim($style[$key]) : '';
            return $v !== '' ? $v : ($fallback !== '' ? $fallback : (self::DEFAULT_TOKENS[$key] ?? ''));
        };

        $bgCode = static function (string $rawVal) use ($realRoot, $styleimgdir, $imgdir): string {
            $val = trim($rawVal);
            if ($val === '') {
                return '';
            }
            $parts = preg_split('/\s+/', $val) ?: [];
            if ($parts === []) {
                return '';
            }
            $color = array_shift($parts);
            if ($parts === []) {
                return 'background: ' . $color;
            }
            $img = array_shift($parts);
            $rest = $parts !== [] ? ' ' . implode(' ', $parts) : '';
            if (str_starts_with($img, 'url(')) {
                return 'background: ' . $color . ' ' . $img . $rest;
            }
            $imgUrl = self::resolveImageUrl($img, $realRoot, $styleimgdir, $imgdir, $imgdir . '/' . $img);
            return "background: {$color} url('{$imgUrl}'){$rest}";
        };

        $colorOnly = static function (string $rawVal): string {
            $parts = preg_split('/\s+/', trim($rawVal)) ?: [];
            return $parts[0] ?? '';
        };

        $headerBorder = $get('headerborder', '0');
        if (ctype_digit($headerBorder) && $headerBorder !== '0') {
            $headerBorder .= 'px';
        }

        $menucur = $get('menucurbgcolor', $get('menuhoverbgcolor', '#005AB4'));

        return [
            '{IMGDIR}' => $imgdir,
            '{STYLEIMGDIR}' => $styleimgdir,
            '{TPLDIR}' => '/' . ltrim((string) ($style['tpldir'] ?? 'template/default'), '/'),
            '{STATICURL}' => '/static/',
            '{BGCODE}' => $bgCode($get('bgcolor', '#FFFFFF')),
            '{HEADERBGCODE}' => $bgCode($get('headerbgcolor', '')),
            '{HEADERBORDER}' => $headerBorder,
            '{MENUBGCODE}' => $bgCode($get('menubgcolor', '#2B7ACD')),
            '{MENUCURBGCODE}' => $bgCode($menucur),
            '{TITLEBGCODE}' => $bgCode($get('titlebgcolor', '#E5EDF2')),
            '{DROPMENUBGCODE}' => $bgCode($get('dropmenubgcolor', '#FEFEFE')),
            '{FLOATBGCODE}' => $bgCode($get('floatbgcolor', '#FFFFFF')),
            '{FLOATMASKBGCODE}' => $bgCode($get('floatmaskbgcolor', '#000000')),
            '{MENUBGCOLOR}' => $colorOnly($get('menubgcolor', '#2B7ACD')),
            '{MENUCURBGCOLOR}' => $colorOnly($menucur),
            '{MENUHOVERBGCOLOR}' => $colorOnly($get('menuhoverbgcolor', '#005AB4')),
            '{MENUHOVERTEXT}' => $get('menuhovertext', '#FFFFFF'),
            '{MENUTEXT}' => $get('menutext', '#FFFFFF'),
            '{SIDEBGCOLOR}' => $colorOnly($get('sidebgcolor', '#FFFFFF')),
            '{LINK}' => $get('link', '#333333'),
            '{HIGHLIGHTLINK}' => $get('highlightlink', '#369'),
            '{LIGHTLINK}' => $get('lightlink', '#FFFFFF'),
            '{NOTICETEXT}' => $get('noticetext', '#F26C4F'),
            '{LIGHTTEXT}' => $get('lighttext', '#999999'),
            '{MIDTEXT}' => $get('midtext', '#666666'),
            '{TABLETEXT}' => $get('tabletext', '#444444'),
            '{FOOTERTEXT}' => $get('footertext', '#666666'),
            '{HEADERTEXT}' => $get('headertext', '#444444'),
            '{WRAPBG}' => $colorOnly($get('wrapbg', '#FFFFFF')),
            '{WRAPBORDERCOLOR}' => $get('wrapbordercolor', '#CCCCCC'),
            '{COMMONBG}' => $colorOnly($get('commonbg', '#F2F2F2')),
            '{COMMONBORDER}' => $get('commonborder', '#CDCDCD'),
            '{SPECIALBG}' => $colorOnly($get('specialbg', '#E5EDF2')),
            '{SPECIALBORDER}' => $get('specialborder', '#C2D5E3'),
            '{DROPMENUBORDER}' => $get('dropmenuborder', '#DDDDDD'),
            '{INPUTBG}' => $colorOnly($get('inputbg', '#FFFFFF')),
            '{INPUTBORDER}' => $get('inputborder', '#E0E0E0'),
            '{INPUTBORDERDARKCOLOR}' => $get('inputborderdarkcolor', '#848484'),
            '{CONTENTSEPARATE}' => $get('contentseparate', '#C2D5E3'),
            '{FONT}' => $get('font'),
            '{FONTSIZE}' => $get('fontsize'),
            '{SMFONT}' => $get('smfont'),
            '{SMFONTSIZE}' => $get('smfontsize'),
            '{THREADTITLEFONT}' => $get('threadtitlefont'),
            '{THREADTITLEFONTSIZE}' => $get('threadtitlefontsize'),
            '{MSGFONTSIZE}' => $get('msgfontsize'),
        ];
    }

    private static function normalizeAssetDir(string $raw, string $realRoot, string $fallback): string
    {
        $trimmed = trim($raw);
        if ($trimmed === '') {
            return $fallback;
        }
        if (str_starts_with($trimmed, './')) {
            $trimmed = substr($trimmed, 2);
        }
        $trimmed = trim($trimmed, '/');
        if ($trimmed === '' || str_contains($trimmed, '..') || preg_match('/^(?:template|static)\/[a-zA-Z0-9_\/-]+$/', $trimmed) !== 1) {
            return $fallback;
        }
        $realDir = realpath($realRoot . '/' . $trimmed);
        if ($realDir === false || !is_dir($realDir) || !str_starts_with($realDir, $realRoot . DIRECTORY_SEPARATOR)) {
            return $fallback;
        }
        return '/' . $trimmed;
    }

    private static function sanitizeFilename(string $raw): string
    {
        $trimmed = trim($raw);
        if ($trimmed === '' || str_contains($trimmed, '..') || preg_match('/^[a-zA-Z0-9_\/.-]+$/', $trimmed) !== 1) {
            return '';
        }
        return ltrim($trimmed, '/');
    }

    private static function resolveImageUrl(
        string $img,
        string $realRoot,
        string $styleimgdir,
        string $imgdir,
        string $fallback
    ): string {
        if ($img === '') {
            return $fallback;
        }
        if (str_starts_with($img, '/static/') || str_starts_with($img, '/template/')) {
            return $img;
        }
        $safe = self::sanitizeFilename($img);
        if ($safe === '') {
            return $fallback;
        }
        foreach ([$styleimgdir, $imgdir, '/static/image/common'] as $dir) {
            $rel = ltrim($dir, '/') . '/' . $safe;
            $cand = realpath($realRoot . '/' . $rel);
            if ($cand !== false && is_file($cand) && str_starts_with($cand, $realRoot . DIRECTORY_SEPARATOR)) {
                return '/' . $rel;
            }
        }
        return $fallback;
    }
}
