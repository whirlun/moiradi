<?php
declare(strict_types=1);

/**
 * Minimal UCenter function stubs for legacy Discuz! templates & plugins.
 * Ensures uc_client and uc_server are never required at runtime.
 */

if (!function_exists('uc_user_synlogin')) {
    function uc_user_synlogin(int $uid): string
    {
        return '';
    }
}

if (!function_exists('uc_user_synlogout')) {
    function uc_user_synlogout(): string
    {
        return '';
    }
}

if (!function_exists('uc_avatar')) {
    function uc_avatar(int $uid, string $type = 'virtual', int $returnhtml = 1): string
    {
        $url = '/api/v1/users/' . $uid . '/avatar';
        if ($returnhtml === 0) {
            return $url;
        }
        return '<img src="' . htmlspecialchars($url, ENT_QUOTES, 'UTF-8') . '" alt="avatar" />';
    }
}

if (!function_exists('uc_pm_send')) {
    function uc_pm_send(
        int $fromuid,
        string $msgto,
        string $subject,
        string $message,
        int $instantly = 1,
        int $replypmid = 0,
        int $isusername = 0
    ): int {
        $collector = $GLOBALS['__MOIRADI_SIDE_EFFECTS'] ?? null;
        if ($collector instanceof SideEffectCollector) {
            if ($isusername === 0 && ctype_digit($msgto)) {
                $collector->sendDirectMessage($fromuid, (int) $msgto, $message, $subject);
            } else {
                $collector->emitEvent('dm.legacy_send', [
                    'fromUserId' => $fromuid,
                    'to' => $msgto,
                    'subject' => $subject,
                    'message' => $message,
                    'isUsername' => $isusername === 1,
                ]);
            }
        }
        return 1;
    }
}

if (!function_exists('uc_get_user')) {
    /**
     * @return array{0: int, 1: string, 2: string}|int
     */
    function uc_get_user(string|int $username, int $isuid = 0): array|int
    {
        if (class_exists('DB', false)) {
            $field = $isuid === 1 ? 'uid' : 'username';
            /** @var array<string, mixed>|false $row */
            $row = DB::fetch_first(
                'SELECT uid, username, email FROM %t WHERE ' . $field . '=%s LIMIT 1',
                ['common_member', (string) $username]
            );
            if (is_array($row)) {
                return [
                    (int) ($row['uid'] ?? 0),
                    (string) ($row['username'] ?? ''),
                    (string) ($row['email'] ?? ''),
                ];
            }
        }
        return 0;
    }
}
