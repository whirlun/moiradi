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
 *
 * Runtime Invariant — Archive/Split Features Disabled:
 *   All legacy member/thread/post split tables are unified into mr_* during import.
 *   The Discuz Compat Shim forces:
 *     $_G['setting']['membersplit'] = 0;
 *     $_G['setting']['threadtableids'] = [0];
 *     $_G['setting']['posttableids'] = [0];
 *   so legacy PHP code never queries *_archive, forum_thread_{N}, or forum_post_{N}.
 */

require_once __DIR__ . '/lib/BridgeAuth.php';

header('Content-Type: application/json; charset=utf-8');

$secret = getenv('PHP_BRIDGE_SECRET') ?: '';
$rawBody = file_get_contents('php://input') ?: '';

$auth = BridgeAuth::verify($_SERVER, $rawBody, $secret);
if (!$auth['valid']) {
    $status = $auth['status'] ?? 403;
    http_response_code($status);
    echo json_encode([
        'ok' => false,
        'status' => $status,
        'contentType' => 'application/json; charset=utf-8',
        'headers' => new stdClass(),
        'sideEffects' => [
            'invalidateCaches' => [],
            'events' => [],
            'setCookies' => [],
        ],
        'error' => [
            'code' => $auth['code'] ?? 'FORBIDDEN',
            'message' => $auth['message'] ?? 'Forbidden.',
        ],
    ]);
    exit;
}

echo json_encode([
    'ok' => true,
    'status' => 200,
    'contentType' => 'application/json; charset=utf-8',
    'headers' => new stdClass(),
    'body' => json_encode(['mode' => $auth['mode'], 'ready' => true]),
    'sideEffects' => [
        'invalidateCaches' => [],
        'events' => [],
        'setCookies' => [],
    ],
]);
