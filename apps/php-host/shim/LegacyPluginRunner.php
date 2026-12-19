<?php
declare(strict_types=1);

/**
 * Discuz! X3.5 Legacy PHP Plugin Discovery & Hook Runner.
 *
 * Mirrors Discuz! X3.5's `hookscript()` conventions:
 *  - Discovers plugins under `<legacyRoot>/source/plugin/<id>/` (and optional `DISCUZ_PLUGINS_DIR`)
 *    with strict identifier validation and `realpath()` confinement.
 *  - Automatically discovers all declared `global_*` and `<mod>_*` public hook methods via
 *    `ReflectionClass` (covering all 443 Discuz! template hook placements without brittle
 *    hardcoded lists), including both `hookname()` and `hookname_output()` variants.
 *  - Runs `common()` and module pre-hook `<mod>()` when defined, excludes `*_message()` during
 *    normal rendering, and isolates per-plugin exceptions so one crashing plugin never breaks others.
 */
final class LegacyPluginRunner
{
    private const SAFE_IDENT_RE = '/^[a-zA-Z0-9_]+$/';

    /**
     * Resolves candidate plugin root directories (`DISCUZ_PLUGINS_DIR` if set + `<legacyRoot>/source/plugin`).
     *
     * @return list<string>
     */
    public static function getPluginRoots(string $legacyRoot): array
    {
        $roots = [];
        $externalDir = getenv('DISCUZ_PLUGINS_DIR') ?: '';
        if ($externalDir !== '' && is_dir($externalDir)) {
            $realExt = realpath($externalDir);
            if ($realExt !== false) {
                $roots[] = $realExt;
            }
        }
        $legacyPluginsDir = rtrim($legacyRoot, '/') . '/source/plugin';
        if (is_dir($legacyPluginsDir)) {
            $realLegacy = realpath($legacyPluginsDir);
            if ($realLegacy !== false && !in_array($realLegacy, $roots, true)) {
                $roots[] = $realLegacy;
            }
        }
        return $roots;
    }

    /**
     * Resolves the hook class file for a Discuz! plugin, supporting standard `<id>.class.php`,
     * mobile variants (`mobile_<id>.class.php`, `*_mobile.class.php`), and custom hook class
     * names declared in Discuz! plugins (e.g. `hook.class.php`, `sign.class.php`).
     */
    private static function resolvePluginHookClassFile(
        string $legacyRoot,
        string $pluginId,
        bool $isMobile
    ): ?string {
        if ($isMobile) {
            $mobileDirect = self::resolveConfinedPluginFile($legacyRoot, $pluginId, 'mobile_' . $pluginId . '.class.php');
            if ($mobileDirect !== null) {
                return $mobileDirect;
            }
        }
        $direct = self::resolveConfinedPluginFile($legacyRoot, $pluginId, $pluginId . '.class.php');
        if (!$isMobile && $direct !== null) {
            return $direct;
        }

        // Scan `<pluginRoot>/<id>/*.class.php` deterministically for non-standard Discuz! hook class filenames
        foreach (self::getPluginRoots($legacyRoot) as $pluginRoot) {
            $pluginDir = $pluginRoot . '/' . $pluginId;
            if (!is_dir($pluginDir)) {
                continue;
            }
            $matches = glob($pluginDir . '/*.class.php') ?: [];
            sort($matches);
            $fallback = null;
            foreach ($matches as $cand) {
                $base = basename($cand);
                $isMobileFile = str_contains(strtolower($base), 'mobile');
                $confined = self::resolveConfinedPluginFile($legacyRoot, $pluginId, $base);
                if ($confined === null) {
                    continue;
                }
                if ($isMobile && $isMobileFile) {
                    return $confined;
                }
                if (!$isMobile && !$isMobileFile) {
                    return $confined;
                }
                if ($fallback === null && !$isMobileFile) {
                    $fallback = $confined;
                }
            }
            if ($fallback !== null) {
                return $fallback;
            }
        }

        return $direct;
    }

    /**
     * Resolves a plugin file (e.g. `<id>/<mod>.inc.php` or `<id>/<id>.class.php`) strictly inside
     * one of the configured plugin roots via `realpath()`.
     */
    public static function resolveConfinedPluginFile(
        string $legacyRoot,
        string $pluginId,
        string $relativeFile
    ): ?string {
        if (preg_match(self::SAFE_IDENT_RE, $pluginId) !== 1) {
            return null;
        }
        if (str_contains($relativeFile, '..') || str_starts_with($relativeFile, '/')) {
            return null;
        }

        foreach (self::getPluginRoots($legacyRoot) as $pluginRoot) {
            $candidate = $pluginRoot . '/' . $pluginId . '/' . $relativeFile;
            if (!is_file($candidate)) {
                continue;
            }
            $realCandidate = realpath($candidate);
            if ($realCandidate !== false && str_starts_with($realCandidate, $pluginRoot . DIRECTORY_SEPARATOR)) {
                return $realCandidate;
            }
        }
        return null;
    }

    /**
     * Discovers safe, confined plugin identifiers across configured plugin roots.
     *
     * @param list<string>|null $allowlist Optional explicit enabled plugin list.
     * @return list<string>
     */
    public static function discoverPluginIds(string $legacyRoot, ?array $allowlist = null): array
    {
        $envAllow = getenv('MOIRADI_ENABLED_LEGACY_PLUGINS');
        if ($allowlist === null && is_string($envAllow)) {
            $trimmedEnv = trim($envAllow);
            if ($trimmedEnv === '' || strtolower($trimmedEnv) === 'none') {
                return [];
            }
            $allowlist = array_values(array_filter(array_map('trim', explode(',', $trimmedEnv)), static fn (string $v): bool => $v !== ''));
        }

        $discovered = [];
        foreach (self::getPluginRoots($legacyRoot) as $pluginRoot) {
            $entries = scandir($pluginRoot);
            if (!is_array($entries)) {
                continue;
            }
            foreach ($entries as $entry) {
                if ($entry === '.' || $entry === '..' || str_starts_with($entry, '.')) {
                    continue;
                }
                if (preg_match(self::SAFE_IDENT_RE, $entry) !== 1) {
                    continue;
                }
                if ($allowlist !== null && !in_array($entry, $allowlist, true)) {
                    continue;
                }
                $dirPath = $pluginRoot . '/' . $entry;
                $realDir = realpath($dirPath);
                if (
                    $realDir === false ||
                    !is_dir($realDir) ||
                    !str_starts_with($realDir, $pluginRoot . DIRECTORY_SEPARATOR)
                ) {
                    continue;
                }
                $discovered[$entry] = true;
            }
        }

        $ids = array_keys($discovered);
        sort($ids);
        return $ids;
    }

    /**
     * Discovers callable hook methods on `$instance` matching Discuz! conventions:
     *  - When `$requestedHooks` is specified: matches `<hook>` and `<hook>_output`.
     *  - Otherwise: discovers all public `global_*` and `<mod>_*` methods (excluding `*_message`
     *    and magic `__*` methods), normalizing `*_output` to its canonical template hook key.
     *
     * @param list<string>|null $requestedHooks
     * @return list<array{method: string, hookKey: string}>
     */
    public static function discoverCallableHooks(
        object $instance,
        string $mod,
        ?array $requestedHooks = null
    ): array {
        $ref = new ReflectionClass($instance);
        $publicMethods = [];
        foreach ($ref->getMethods(ReflectionMethod::IS_PUBLIC) as $m) {
            if ($m->isStatic() || str_starts_with($m->getName(), '__')) {
                continue;
            }
            $publicMethods[$m->getName()] = true;
        }

        $calls = [];
        if ($requestedHooks !== null && $requestedHooks !== []) {
            foreach ($requestedHooks as $rawHook) {
                if (!is_string($rawHook) || preg_match(self::SAFE_IDENT_RE, $rawHook) !== 1) {
                    continue;
                }
                if (isset($publicMethods[$rawHook])) {
                    $calls[] = ['method' => $rawHook, 'hookKey' => $rawHook];
                }
                $outputMethod = $rawHook . '_output';
                if (isset($publicMethods[$outputMethod])) {
                    $calls[] = ['method' => $outputMethod, 'hookKey' => $rawHook];
                }
            }
            return $calls;
        }

        $safeMod = preg_match(self::SAFE_IDENT_RE, $mod) === 1 ? strtolower($mod) : '';
        $modPrefix = $safeMod !== '' ? $safeMod . '_' : '';

        foreach (array_keys($publicMethods) as $methodName) {
            $lower = strtolower($methodName);
            if ($lower === 'common' || $lower === $safeMod || str_ends_with($lower, '_message')) {
                continue;
            }
            $isGlobal = str_starts_with($lower, 'global_');
            $isModHook = $modPrefix !== '' && str_starts_with($lower, $modPrefix);
            if (!$isGlobal && !$isModHook) {
                continue;
            }
            // Discuz! stores both `hook()` and `hook_output()` under `pluginhooks['hook']`
            $hookKey = str_ends_with($methodName, '_output')
                ? substr($methodName, 0, -7)
                : $methodName;
            if ($hookKey === '' || $hookKey === $safeMod) {
                continue;
            }
            $calls[] = ['method' => $methodName, 'hookKey' => $hookKey];
        }

        return $calls;
    }

    /**
     * Loads enabled legacy plugins and invokes their hook methods, merging outputs
     * into `$existingHooks` (preserving any TS `tsPluginHooks` already present).
     *
     * @param array<string, string|array<string|int, string>> $existingHooks
     * @param list<string>|null $requestedHooks
     * @param list<string>|null $enabledPlugins
     * @return array<string, string|array<string|int, string>>
     */
    public static function invokeHooks(
        string $legacyRoot,
        string $script,
        string $mod,
        bool $isMobile,
        array $existingHooks = [],
        ?array $requestedHooks = null,
        ?array $enabledPlugins = null
    ): array {
        $merged = $existingHooks;
        $pluginIds = self::discoverPluginIds($legacyRoot, $enabledPlugins);
        $classPrefix = $isMobile ? 'mobileplugin_' : 'plugin_';
        $safeMod = preg_match(self::SAFE_IDENT_RE, $mod) === 1 ? $mod : '';

        foreach ($pluginIds as $pluginId) {
            $classFile = self::resolvePluginHookClassFile($legacyRoot, $pluginId, $isMobile);

            if ($classFile === null) {
                continue;
            }

            try {
                require_once $classFile;

                $scriptClass = $classPrefix . $pluginId . '_' . $script;
                $baseClass = $classPrefix . $pluginId;
                $targetClass = class_exists($scriptClass, false)
                    ? $scriptClass
                    : (class_exists($baseClass, false) ? $baseClass : null);

                if ($targetClass === null) {
                    continue;
                }

                $instance = new $targetClass();

                if (method_exists($instance, 'common')) {
                    $instance->common();
                }
                if ($safeMod !== '' && method_exists($instance, $safeMod)) {
                    $instance->$safeMod();
                }

                $hookCalls = self::discoverCallableHooks($instance, $safeMod, $requestedHooks);
                foreach ($hookCalls as $call) {
                    $method = $call['method'];
                    $hookKey = $call['hookKey'];
                    $output = $instance->$method();
                    if (is_string($output) && $output !== '') {
                        if (isset($merged[$hookKey]) && is_string($merged[$hookKey])) {
                            $merged[$hookKey] .= $output;
                        } elseif (!isset($merged[$hookKey])) {
                            $merged[$hookKey] = $output;
                        }
                    } elseif (is_array($output) && $output !== []) {
                        $bucket = isset($merged[$hookKey]) && is_array($merged[$hookKey]) ? $merged[$hookKey] : [];
                        foreach ($output as $k => $v) {
                            if (!is_string($v) || $v === '') {
                                continue;
                            }
                            $key = (string) $k;
                            $bucket[$key] = isset($bucket[$key]) ? ($bucket[$key] . $v) : $v;
                        }
                        if ($bucket !== []) {
                            $merged[$hookKey] = $bucket;
                        }
                    }
                }
            } catch (Throwable $e) {
                error_log('[moiradi:php-host] Legacy plugin hook error (' . $pluginId . '): ' . $e->getMessage());
            }
        }

        return $merged;
    }
}
