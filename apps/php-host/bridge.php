<?php
declare(strict_types=1);

/**
 * Moiradi PHP Compatibility Host — Internal RPC Bridge Entry Point
 *
 * Accepts HMAC-SHA256 authenticated requests from @moiradi/plugin-php-compat over
 * a private Unix domain socket in four modes:
 *   1. render-template
 *   2. invoke-hooks
 *   3. run-plugin
 *   4. lifecycle-cron
 */

require_once __DIR__ . '/lib/BridgeAuth.php';
require_once __DIR__ . '/lib/SideEffectCollector.php';
require_once __DIR__ . '/shim/DiscuzShim.php';

header('Content-Type: application/json; charset=utf-8');

// Execute inside an isolated closure so bridge-internal variables (`$secret`, `$auth`, `$decoded`, `$rawBody`)
// never pollute `$GLOBALS` or leak into legacy Discuz! template/plugin scope.
(static function (): void {
    $requestUri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
    $requestPath = parse_url($requestUri, PHP_URL_PATH);
    $requestMethod = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));

    if ($requestMethod === 'GET' && $requestPath === '/healthz') {
        http_response_code(200);
        echo json_encode([
            'status' => 'ok',
            'service' => 'moiradi-php-host',
            'phpVersion' => PHP_VERSION,
        ]);
        exit;
    }

    if ($requestMethod !== 'POST') {
        http_response_code(405);
        echo json_encode([
            'ok' => false,
            'status' => 405,
            'contentType' => 'application/json; charset=utf-8',
            'headers' => new stdClass(),
            'sideEffects' => (new SideEffectCollector())->toArray(),
            'error' => [
                'code' => 'METHOD_NOT_ALLOWED',
                'message' => 'Bridge RPC requires POST.',
            ],
        ]);
        exit;
    }

    $secret = getenv('PHP_BRIDGE_SECRET') ?: '';
    $maxBodyBytes = 16 * 1024 * 1024; // 16 MiB cap
    $rawBody = (string) file_get_contents('php://input', false, null, 0, $maxBodyBytes + 1);
    if (strlen($rawBody) > $maxBodyBytes) {
        http_response_code(413);
        echo json_encode([
            'ok' => false,
            'status' => 413,
            'contentType' => 'application/json; charset=utf-8',
            'headers' => new stdClass(),
            'sideEffects' => (new SideEffectCollector())->toArray(),
            'error' => [
                'code' => 'PAYLOAD_TOO_LARGE',
                'message' => 'Bridge request body exceeds maximum size.',
            ],
        ]);
        exit;
    }
    $collector = new SideEffectCollector();

    $bridgeAuth = BridgeAuth::verify($_SERVER, $rawBody, $secret);
    if (!$bridgeAuth['valid']) {
        $status = $bridgeAuth['status'] ?? 403;
        http_response_code($status);
        echo json_encode([
            'ok' => false,
            'status' => $status,
            'contentType' => 'application/json; charset=utf-8',
            'headers' => new stdClass(),
            'sideEffects' => $collector->toArray(),
            'error' => [
                'code' => $bridgeAuth['code'] ?? 'FORBIDDEN',
                'message' => $bridgeAuth['message'] ?? 'Forbidden.',
            ],
        ]);
        exit;
    }

    $decoded = json_decode($rawBody, true);
    if (!is_array($decoded)) {
        http_response_code(400);
        echo json_encode([
            'ok' => false,
            'status' => 400,
            'contentType' => 'application/json; charset=utf-8',
            'headers' => new stdClass(),
            'sideEffects' => $collector->toArray(),
            'error' => [
                'code' => 'INVALID_ENVELOPE_JSON',
                'message' => 'Bridge request body must be a JSON object.',
            ],
        ]);
        exit;
    }

    $GLOBALS['__MOIRADI_BRIDGE_EMITTED'] = false;
    $GLOBALS['__MOIRADI_IN_BUFFERED_PHP'] = false;
    $GLOBALS['__MOIRADI_ACTIVE_COLLECTOR'] = $collector;

    register_shutdown_function(static function (): void {
        if (!empty($GLOBALS['__MOIRADI_BRIDGE_EMITTED']) || empty($GLOBALS['__MOIRADI_IN_BUFFERED_PHP'])) {
            return;
        }
        $lastErr = error_get_last();
        $isFatal = is_array($lastErr) && in_array($lastErr['type'] ?? 0, [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR, E_USER_ERROR], true);
        if ($isFatal) {
            while (ob_get_level() > 0) {
                @ob_end_clean();
            }
            http_response_code(500);
            header('Content-Type: application/json; charset=utf-8');
            echo json_encode([
                'ok' => false,
                'status' => 500,
                'contentType' => 'application/json; charset=utf-8',
                'headers' => new stdClass(),
                'sideEffects' => (new SideEffectCollector())->toArray(),
                'error' => [
                    'code' => 'LEGACY_PHP_FATAL',
                    'message' => 'Internal legacy PHP fatal error.',
                ],
            ]);
            return;
        }
        $html = ob_get_level() > 0 ? (string) ob_get_clean() : '';
        $capturedHeaders = is_array($GLOBALS['__MOIRADI_RESPONSE_HEADERS'] ?? null)
            ? $GLOBALS['__MOIRADI_RESPONSE_HEADERS']
            : [];
        $capturedStatus = (int) ($GLOBALS['__MOIRADI_RESPONSE_STATUS'] ?? 0);
        $isAjax = (int) ($GLOBALS['_G']['inajax'] ?? 0) === 1;
        $activeCollector = $GLOBALS['__MOIRADI_ACTIVE_COLLECTOR'] ?? null;
        $sideEffects = $activeCollector instanceof SideEffectCollector
            ? $activeCollector->toArray()
            : (new SideEffectCollector())->toArray();
        $status = $capturedStatus > 0 ? $capturedStatus : 200;
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode([
            'ok' => $status < 400,
            'status' => $status,
            'contentType' => $isAjax ? 'text/xml; charset=utf-8' : 'text/html; charset=utf-8',
            'headers' => $capturedHeaders !== [] ? $capturedHeaders : new stdClass(),
            'body' => $html,
            'sideEffects' => $sideEffects,
        ]);
    });

    $response = DiscuzShim::dispatch((string) $bridgeAuth['mode'], $decoded, $collector);
    $GLOBALS['__MOIRADI_BRIDGE_EMITTED'] = true;
    http_response_code((int) ($response['status'] ?? 200));
    echo json_encode($response);
})();
