<?php
declare(strict_types=1);

/**
 * Constant-time HMAC-SHA256 verification matching
 * `plugins/core-php-compat/src/bridge-protocol.ts`.
 */
final class BridgeAuth
{
    public const VALID_MODES = [
        'render-template',
        'invoke-hooks',
        'run-plugin',
        'lifecycle-cron',
    ];

    public const DEFAULT_REPLAY_WINDOW_SEC = 30;

    /**
     * @param array<string, string> $server
     * @return array{valid: bool, mode?: string, status?: int, code?: string, message?: string}
     */
    public static function verify(
        array $server,
        string $rawBody,
        string $secret,
        ?int $nowSec = null,
        int $maxSkewSec = self::DEFAULT_REPLAY_WINDOW_SEC
    ): array {
        $signature = $server['HTTP_X_MOIRADI_SIGNATURE'] ?? '';
        $timestampStr = $server['HTTP_X_MOIRADI_TIMESTAMP'] ?? '';
        $mode = $server['HTTP_X_MOIRADI_MODE'] ?? '';

        if ($secret === '' || $signature === '' || $timestampStr === '' || $mode === '') {
            return [
                'valid' => false,
                'status' => 401,
                'code' => 'UNAUTHORIZED',
                'message' => 'Missing bridge authentication headers.',
            ];
        }

        if (!in_array($mode, self::VALID_MODES, true)) {
            return [
                'valid' => false,
                'status' => 400,
                'code' => 'INVALID_MODE',
                'message' => 'Invalid bridge mode.',
            ];
        }

        if (!ctype_digit($timestampStr)) {
            return [
                'valid' => false,
                'status' => 401,
                'code' => 'INVALID_TIMESTAMP',
                'message' => 'Invalid bridge timestamp.',
            ];
        }

        $now = $nowSec ?? time();
        if (abs($now - (int) $timestampStr) > $maxSkewSec) {
            return [
                'valid' => false,
                'status' => 401,
                'code' => 'REPLAY_WINDOW_EXCEEDED',
                'message' => 'Bridge request timestamp outside replay window.',
            ];
        }

        $expected = hash_hmac('sha256', $timestampStr . '.' . $mode . '.' . $rawBody, $secret);
        if (!hash_equals($expected, $signature)) {
            return [
                'valid' => false,
                'status' => 403,
                'code' => 'FORBIDDEN',
                'message' => 'Invalid bridge HMAC signature.',
            ];
        }

        return ['valid' => true, 'mode' => $mode];
    }
}
