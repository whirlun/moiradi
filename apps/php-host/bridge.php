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
 *
 * Runtime Invariant — Archive/Split Features Disabled:
 *   All legacy member/thread/post split tables are unified into mr_* during import.
 *   The Discuz Compat Shim forces:
 *     $_G['setting']['membersplit'] = 0;
 *     $_G['setting']['threadtableids'] = [0];
 *     $_G['setting']['posttableids'] = [0];
 *   so legacy PHP code never queries *_archive, forum_thread_{N}, or forum_post_{N}.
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
