<?php
declare(strict_types=1);

require_once __DIR__ . '/../lib/SideEffectCollector.php';
require_once __DIR__ . '/LegacyPluginRunner.php';

/**
 * Confined Discuz! X3.5 Plugin Lifecycle & Cron Runner.
 *
 * Handles `mode: 'lifecycle-cron'` bridge requests with strict authorization,
 * identifier allowlisting, `realpath()` confinement, output buffering, and
 * Ring-0 SQL write guardrails:
 *
 *  - `action: 'lifecycle'` (adminRole === 1 required):
 *    Runs `<pluginRoot>/<pluginId>/{install,uninstall,upgrade,check,enable,disable}.php`
 *    with `$finish = false` (plus optional `$fromversion` / `$toversion`).
 *
 *  - `action: 'cron'` (adminRole === 1 or `systemCron: true` required):
 *    Runs either a plugin cron (`<pluginId>:cron_<name>.php` under `<pluginRoot>/<pluginId>/cron/`,
 *    subject to enabled plugin allowlist) or a system cron (`cron_<name>.php` under
 *    `<legacyRoot>/source/include/cron/`).
 *
 *  - `action: 'list-crons'` (adminRole === 1 or `systemCron: true` required):
 *    Discovers confined system & enabled plugin cron targets without executing them.
 */
final class LifecycleCronRunner
{
    private const SAFE_IDENT_RE = '/^[a-zA-Z0-9_]{1,64}$/';
    private const SAFE_CRON_RE = '/^cron_[a-zA-Z0-9_]{1,64}(?:\.php)?$/';
    private const MAX_OUTPUT_BYTES = 65536;

    /** @var list<string> */
    private const ALLOWED_LIFECYCLES = [
        'install',
        'uninstall',
        'upgrade',
        'check',
        'enable',
        'disable',
    ];

    /**
     * @param array<string, mixed> $G
     * @param array<string, mixed> $envelope
     * @return array<string, mixed>
     */
    public static function dispatch(
        string $legacyRoot,
        array $G,
        array $envelope,
        SideEffectCollector $collector
    ): array {
        /** @var array<string, mixed> $viewModel */
        $viewModel = is_array($envelope['viewModel'] ?? null) ? $envelope['viewModel'] : [];
        /** @var array<string, mixed> $req */
        $req = is_array($envelope['request'] ?? null) ? $envelope['request'] : [];
        /** @var array<string, mixed> $query */
        $query = is_array($req['query'] ?? null) ? $req['query'] : [];

        $action = strtolower(trim((string) ($viewModel['action'] ?? ($query['action'] ?? ''))));
        $adminId = (int) ($G['adminid'] ?? 0);
        $actorUserId = isset($G['uid']) && is_int($G['uid']) && $G['uid'] > 0 ? $G['uid'] : null;
        $isSystemCron = ($viewModel['systemCron'] ?? false) === true;

        if ($action === 'lifecycle') {
            if ($adminId !== 1) {
                return self::errorResponse(
                    403,
                    'ADMIN_REQUIRED',
                    'Plugin lifecycle scripts require Ring-0 administrator privileges.',
                    $collector
                );
            }
            $pluginId = (string) ($viewModel['pluginId'] ?? ($query['pluginId'] ?? ''));
            $lifecycle = strtolower((string) ($viewModel['lifecycle'] ?? ($query['lifecycle'] ?? '')));
            $fromVersion = isset($viewModel['fromVersion']) ? (string) $viewModel['fromVersion'] : '';
            $toVersion = isset($viewModel['toVersion']) ? (string) $viewModel['toVersion'] : '';
            return self::runLifecycle(
                $legacyRoot,
                $G,
                $pluginId,
                $lifecycle,
                $fromVersion,
                $toVersion,
                $actorUserId,
                $collector
            );
        }

        if ($action === 'cron') {
            if ($adminId !== 1 && !$isSystemCron) {
                return self::errorResponse(
                    403,
                    'CRON_FORBIDDEN',
                    'Legacy cron execution requires administrator or system scheduler privileges.',
                    $collector
                );
            }
            $target = (string) ($viewModel['target'] ?? ($query['target'] ?? ''));
            $enabledPlugins = is_array($viewModel['enabledPlugins'] ?? null)
                ? array_values(array_filter($viewModel['enabledPlugins'], 'is_string'))
                : null;
            return self::runCron(
                $legacyRoot,
                $G,
                $target,
                $enabledPlugins,
                $actorUserId,
                $collector
            );
        }

        if ($action === 'list-crons') {
            if ($adminId !== 1 && !$isSystemCron) {
                return self::errorResponse(
                    403,
                    'CRON_FORBIDDEN',
                    'Listing legacy crons requires administrator or system scheduler privileges.',
                    $collector
                );
            }
            $enabledPlugins = is_array($viewModel['enabledPlugins'] ?? null)
                ? array_values(array_filter($viewModel['enabledPlugins'], 'is_string'))
                : null;
            return [
                'ok' => true,
                'status' => 200,
                'contentType' => 'application/json; charset=utf-8',
                'headers' => new stdClass(),
                'body' => json_encode([
                    'crons' => self::listCrons($legacyRoot, $enabledPlugins),
                ]),
                'sideEffects' => $collector->toArray(),
            ];
        }

        return self::errorResponse(
            400,
            'INVALID_LIFECYCLE_ACTION',
            'Unsupported lifecycle-cron action. Expected "lifecycle", "cron", or "list-crons".',
            $collector
        );
    }

    /**
     * @param array<string, mixed> $G
     * @return array<string, mixed>
     */
    private static function runLifecycle(
        string $legacyRoot,
        array $G,
        string $pluginId,
        string $lifecycle,
        string $fromVersion,
        string $toVersion,
        ?int $actorUserId,
        SideEffectCollector $collector
    ): array {
        if (preg_match(self::SAFE_IDENT_RE, $pluginId) !== 1) {
            return self::errorResponse(400, 'INVALID_PLUGIN_ID', 'Invalid plugin identifier.', $collector);
        }
        if (!in_array($lifecycle, self::ALLOWED_LIFECYCLES, true)) {
            return self::errorResponse(400, 'INVALID_LIFECYCLE_STEP', 'Unsupported plugin lifecycle script.', $collector);
        }

        $scriptPath = LegacyPluginRunner::resolveConfinedPluginFile($legacyRoot, $pluginId, $lifecycle . '.php');
        if ($scriptPath === null) {
            $hasRoots = LegacyPluginRunner::getPluginRoots($legacyRoot) !== [];
            return self::errorResponse(
                $hasRoots ? 404 : 503,
                $hasRoots ? 'LIFECYCLE_SCRIPT_NOT_FOUND' : 'LEGACY_ROOT_NOT_MOUNTED',
                $hasRoots
                    ? 'Legacy plugin lifecycle script not found.'
                    : 'Legacy Discuz! plugin root is not mounted.',
                $collector
            );
        }

        $result = self::executeIsolatedScript($scriptPath, $G, [
            'finish' => false,
            'fromversion' => $fromVersion,
            'toversion' => $toVersion,
            'pluginid' => $pluginId,
        ]);

        if (!$result['ok']) {
            return self::errorResponse(
                $result['status'],
                $result['code'],
                $result['message'],
                $collector
            );
        }

        $collector->recordAuditLog(
            'legacy_plugin_' . $lifecycle,
            $actorUserId,
            'legacy_plugin',
            0,
            [
                'pluginId' => $pluginId,
                'lifecycle' => $lifecycle,
                'finished' => $result['finished'],
            ]
        );

        return [
            'ok' => true,
            'status' => 200,
            'contentType' => 'application/json; charset=utf-8',
            'headers' => new stdClass(),
            'body' => json_encode([
                'executed' => true,
                'kind' => 'lifecycle',
                'pluginId' => $pluginId,
                'lifecycle' => $lifecycle,
                'finished' => $result['finished'],
                'output' => $result['output'],
            ]),
            'sideEffects' => $collector->toArray(),
        ];
    }

    /**
     * @param array<string, mixed> $G
     * @param list<string>|null $enabledPlugins
     * @return array<string, mixed>
     */
    private static function runCron(
        string $legacyRoot,
        array $G,
        string $target,
        ?array $enabledPlugins,
        ?int $actorUserId,
        SideEffectCollector $collector
    ): array {
        $resolved = self::resolveConfinedCronFile($legacyRoot, $target, $enabledPlugins);
        if (!$resolved['ok']) {
            return self::errorResponse(
                $resolved['status'],
                $resolved['code'],
                $resolved['message'],
                $collector
            );
        }

        $result = self::executeIsolatedScript($resolved['path'], $G, []);
        if (!$result['ok']) {
            return self::errorResponse(
                $result['status'],
                $result['code'],
                $result['message'],
                $collector
            );
        }

        $collector->recordAuditLog(
            'legacy_cron_executed',
            $actorUserId,
            'legacy_cron',
            0,
            [
                'target' => $resolved['normalizedTarget'],
                'scope' => $resolved['scope'],
            ]
        );

        return [
            'ok' => true,
            'status' => 200,
            'contentType' => 'application/json; charset=utf-8',
            'headers' => new stdClass(),
            'body' => json_encode([
                'executed' => true,
                'kind' => 'cron',
                'target' => $resolved['normalizedTarget'],
                'scope' => $resolved['scope'],
                'output' => $result['output'],
            ]),
            'sideEffects' => $collector->toArray(),
        ];
    }

    /**
     * Resolves either a plugin cron (`<pluginId>:cron_<name>.php`) or system cron (`cron_<name>.php`)
     * strictly within its confined directory via `realpath()`.
     *
     * @param list<string>|null $enabledPlugins
     * @return array{ok: true, path: string, normalizedTarget: string, scope: string}|array{ok: false, status: int, code: string, message: string}
     */
    public static function resolveConfinedCronFile(
        string $legacyRoot,
        string $target,
        ?array $enabledPlugins = null
    ): array {
        $trimmed = trim($target);
        if ($trimmed === '' || str_contains($trimmed, '..') || str_contains($trimmed, '/') || str_contains($trimmed, '\\')) {
            return [
                'ok' => false,
                'status' => 400,
                'code' => 'INVALID_CRON_TARGET',
                'message' => 'Invalid legacy cron target.',
            ];
        }

        if (str_contains($trimmed, ':')) {
            $parts = explode(':', $trimmed, 2);
            $pluginId = $parts[0] ?? '';
            $cronFile = $parts[1] ?? '';
            if (
                preg_match(self::SAFE_IDENT_RE, $pluginId) !== 1 ||
                preg_match(self::SAFE_CRON_RE, $cronFile) !== 1
            ) {
                return [
                    'ok' => false,
                    'status' => 400,
                    'code' => 'INVALID_CRON_TARGET',
                    'message' => 'Invalid plugin cron identifier.',
                ];
            }
            if (!str_ends_with($cronFile, '.php')) {
                $cronFile .= '.php';
            }

            $allowedIds = LegacyPluginRunner::discoverPluginIds($legacyRoot, $enabledPlugins);
            if (!in_array($pluginId, $allowedIds, true)) {
                return [
                    'ok' => false,
                    'status' => 403,
                    'code' => 'PLUGIN_NOT_ENABLED',
                    'message' => 'Target legacy plugin is not enabled.',
                ];
            }

            $path = LegacyPluginRunner::resolveConfinedPluginFile($legacyRoot, $pluginId, 'cron/' . $cronFile);
            if ($path === null) {
                return [
                    'ok' => false,
                    'status' => 404,
                    'code' => 'CRON_FILE_NOT_FOUND',
                    'message' => 'Legacy plugin cron script not found.',
                ];
            }
            return [
                'ok' => true,
                'path' => $path,
                'normalizedTarget' => $pluginId . ':' . $cronFile,
                'scope' => 'plugin',
            ];
        }

        if (preg_match(self::SAFE_CRON_RE, $trimmed) !== 1) {
            return [
                'ok' => false,
                'status' => 400,
                'code' => 'INVALID_CRON_TARGET',
                'message' => 'System cron filename must match cron_<name>.php.',
            ];
        }
        $cronFile = str_ends_with($trimmed, '.php') ? $trimmed : ($trimmed . '.php');
        $cronDir = rtrim($legacyRoot, '/') . '/source/include/cron';
        $realCronDir = realpath($cronDir);
        if ($realCronDir === false || !is_dir($realCronDir)) {
            return [
                'ok' => false,
                'status' => 503,
                'code' => 'LEGACY_ROOT_NOT_MOUNTED',
                'message' => 'Legacy Discuz! cron directory is not mounted.',
            ];
        }

        $candidate = $realCronDir . '/' . $cronFile;
        $realFile = realpath($candidate);
        if (
            $realFile === false ||
            !is_file($realFile) ||
            !str_starts_with($realFile, $realCronDir . DIRECTORY_SEPARATOR)
        ) {
            return [
                'ok' => false,
                'status' => 404,
                'code' => 'CRON_FILE_NOT_FOUND',
                'message' => 'Legacy system cron script not found.',
            ];
        }

        return [
            'ok' => true,
            'path' => $realFile,
            'normalizedTarget' => $cronFile,
            'scope' => 'system',
        ];
    }

    /**
     * Lists discoverable confined system & enabled plugin cron targets.
     *
     * @param list<string>|null $enabledPlugins
     * @return list<array{target: string, scope: string, pluginId: ?string}>
     */
    public static function listCrons(string $legacyRoot, ?array $enabledPlugins = null): array
    {
        $results = [];

        $sysDir = realpath(rtrim($legacyRoot, '/') . '/source/include/cron');
        if ($sysDir !== false && is_dir($sysDir)) {
            $entries = scandir($sysDir);
            if (is_array($entries)) {
                sort($entries);
                foreach ($entries as $entry) {
                    if (preg_match('/^cron_[a-zA-Z0-9_]{1,64}\.php$/', $entry) !== 1) {
                        continue;
                    }
                    $real = realpath($sysDir . '/' . $entry);
                    if ($real !== false && is_file($real) && str_starts_with($real, $sysDir . DIRECTORY_SEPARATOR)) {
                        $results[] = [
                            'target' => $entry,
                            'scope' => 'system',
                            'pluginId' => null,
                        ];
                    }
                }
            }
        }

        $seenPluginCrons = [];
        foreach (LegacyPluginRunner::discoverPluginIds($legacyRoot, $enabledPlugins) as $pluginId) {
            foreach (LegacyPluginRunner::getPluginRoots($legacyRoot) as $pluginRoot) {
                $cronDir = realpath($pluginRoot . '/' . $pluginId . '/cron');
                if (
                    $cronDir === false ||
                    !is_dir($cronDir) ||
                    !str_starts_with($cronDir, $pluginRoot . DIRECTORY_SEPARATOR)
                ) {
                    continue;
                }
                $entries = scandir($cronDir);
                if (!is_array($entries)) {
                    continue;
                }
                sort($entries);
                foreach ($entries as $entry) {
                    if (preg_match('/^cron_[a-zA-Z0-9_]{1,64}\.php$/', $entry) !== 1) {
                        continue;
                    }
                    $real = realpath($cronDir . '/' . $entry);
                    if ($real !== false && is_file($real) && str_starts_with($real, $cronDir . DIRECTORY_SEPARATOR)) {
                        $target = $pluginId . ':' . $entry;
                        if (!isset($seenPluginCrons[$target])) {
                            $seenPluginCrons[$target] = true;
                            $results[] = [
                                'target' => $target,
                                'scope' => 'plugin',
                                'pluginId' => $pluginId,
                            ];
                        }
                    }
                }
            }
        }

        return $results;
    }

    /**
     * Executes a confined lifecycle or cron script inside an isolated closure scope.
     *
     * @param array<string, mixed> $G
     * @param array<string, mixed> $initialVars
     * @return array{ok: true, finished: bool, output: string}|array{ok: false, status: int, code: string, message: string}
     */
    private static function executeIsolatedScript(
        string $scriptPath,
        array $G,
        array $initialVars
    ): array {
        $runner = static function (string $__scriptPath, array $_G, array $__vars): array {
            $finish = (bool) ($__vars['finish'] ?? false);
            $fromversion = (string) ($__vars['fromversion'] ?? '');
            $toversion = (string) ($__vars['toversion'] ?? '');
            $pluginid = (string) ($__vars['pluginid'] ?? '');
            include $__scriptPath;
            return ['finished' => (bool) $finish];
        };

        ob_start();
        try {
            $meta = $runner($scriptPath, $G, $initialVars);
            $output = (string) ob_get_clean();
            if (strlen($output) > self::MAX_OUTPUT_BYTES) {
                $output = substr($output, 0, self::MAX_OUTPUT_BYTES);
            }
            return [
                'ok' => true,
                'finished' => (bool) ($meta['finished'] ?? false),
                'output' => $output,
            ];
        } catch (DiscuzShowMessageException $msg) {
            ob_end_clean();
            return [
                'ok' => false,
                'status' => $msg->statusCode >= 400 ? $msg->statusCode : 422,
                'code' => 'LIFECYCLE_SHOWMESSAGE',
                'message' => lang('message', $msg->messageKey, $msg->values, $msg->messageKey),
            ];
        } catch (Throwable $e) {
            ob_end_clean();
            error_log('[moiradi:php-host] Lifecycle/cron error: ' . $e->getMessage());
            $isGuardrail = str_contains($e->getMessage(), 'RING0_WRITE_BLOCKED');
            return [
                'ok' => false,
                'status' => $isGuardrail ? 403 : 500,
                'code' => $isGuardrail ? 'RING0_WRITE_BLOCKED' : 'LIFECYCLE_CRON_EXCEPTION',
                'message' => $isGuardrail
                    ? 'Direct write to protected Moiradi core table is forbidden.'
                    : 'Legacy lifecycle/cron script failed during execution.',
            ];
        }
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
