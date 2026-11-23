<?php
declare(strict_types=1);

/**
 * Moiradi PHP Compatibility Host — Internal RPC Bridge Entry Point (Phase 0 Skeleton)
 *
 * Accepts HMAC-SHA256 authenticated requests from @moiradi/plugin-php-compat over
 * a private Unix domain socket in four modes:
 *   1. render-template
 *   2. invoke-hooks
 *   3. run-plugin
 *   4. lifecycle-cron
 */

header('Content-Type: application/json; charset=utf-8');

$secret = getenv('PHP_BRIDGE_SECRET') ?: '';
$signature = $_SERVER['HTTP_X_MOIRADI_SIGNATURE'] ?? '';
$timestamp = $_SERVER['HTTP_X_MOIRADI_TIMESTAMP'] ?? '';
$mode = $_SERVER['HTTP_X_MOIRADI_MODE'] ?? '';
$rawBody = file_get_contents('php://input') ?: '';

if ($secret === '' || $signature === '' || $timestamp === '') {
    http_response_code(401);
    echo json_encode(['error' => 'UNAUTHORIZED', 'message' => 'Missing bridge authentication headers.']);
    exit;
}

$expected = hash_hmac('sha256', $timestamp . '.' . $rawBody, $secret);
if (!hash_equals($expected, $signature)) {
    http_response_code(403);
    echo json_encode(['error' => 'FORBIDDEN', 'message' => 'Invalid bridge signature.']);
    exit;
}

echo json_encode([
    'ok' => true,
    'mode' => $mode,
    'phase' => 'phase-0-skeleton',
]);
