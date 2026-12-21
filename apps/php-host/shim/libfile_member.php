<?php
declare(strict_types=1);

/**
 * Generalized Discuz! `function/member` shim (`libfile('function/member')`).
 *
 * Replaces UCenter (`loaducenter`, `uc_user_login`) and legacy Discuz! `auth` cookie
 * minting (`setloginstatus`) with Moiradi Ring-0 verified `sessionLogin` / `sessionLogout`
 * bridge side effects so ANY legacy Discuz! account-switching or login plugin (e.g.
 * `myrepeats`) works while Ring-0 `AuthService` retains exclusive control over password
 * verification and `mr_session` cookie issuance.
 */

if (!function_exists('loaducenter')) {
    function loaducenter(): bool
    {
        return true;
    }
}

if (!function_exists('logincheck')) {
    function logincheck(mixed $username = ''): int
    {
        // Ring-0 AuthService enforces real account lockout & rate limiting on replay.
        return 5;
    }
}

if (!function_exists('loginfailed')) {
    function loginfailed(mixed $username = ''): void
    {
        // Handled by Ring-0 AuthService when credential verification fails.
    }
}

if (!function_exists('uc_user_synlogin')) {
    function uc_user_synlogin(mixed $uid = 0): string
    {
        return '';
    }
}

if (!function_exists('clearcookies')) {
    function clearcookies(): void
    {
        $GLOBALS['_G']['uid'] = 0;
        $GLOBALS['_G']['username'] = '';
        if (isset($GLOBALS['_G']['member']) && is_array($GLOBALS['_G']['member'])) {
            $GLOBALS['_G']['member']['uid'] = 0;
            $GLOBALS['_G']['member']['username'] = '';
        }
        $collector = $GLOBALS['__MOIRADI_SIDE_EFFECTS'] ?? null;
        if ($collector instanceof SideEffectCollector) {
            $collector->sessionLogout();
        }
    }
}

if (!function_exists('userlogin')) {
    /**
     * Looks up the target member and stages credentials for Ring-0 `AuthService` verification
     * when `setloginstatus()` is invoked. PHP never reads `mr_users.password_hash`.
     *
     * @return array{status: int, member: array<string, mixed>, ucresult: array<string, mixed>}
     */
    function userlogin(
        mixed $username,
        mixed $password,
        mixed $questionid = '',
        mixed $answer = '',
        mixed $loginfield = 'username',
        mixed $ip = ''
    ): array {
        $ident = trim((string) ($username ?? ''));
        $pass = (string) ($password ?? '');
        $field = strtolower(trim((string) ($loginfield ?? 'username')));
        if ($ident === '' || $pass === '') {
            return [
                'status' => 0,
                'member' => [],
                'ucresult' => ['uid' => -1, 'username' => $ident, 'email' => ''],
            ];
        }

        $member = [];
        if (class_exists('DB', false) && DB::object() !== null) {
            try {
                if ($field === 'uid' && ctype_digit($ident)) {
                    $member = DB::fetch_first(
                        'SELECT uid, username, groupid, adminid FROM %t WHERE uid=%d',
                        ['common_member', (int) $ident]
                    );
                } elseif ($field === 'email') {
                    $member = DB::fetch_first(
                        'SELECT uid, username, groupid, adminid FROM %t WHERE email=%s',
                        ['common_member', $ident]
                    );
                } else {
                    $member = DB::fetch_first(
                        'SELECT uid, username, groupid, adminid FROM %t WHERE username=%s',
                        ['common_member', $ident]
                    );
                }
            } catch (Throwable) {
                $member = [];
            }
        }

        if ($member === [] || empty($member['uid'])) {
            return [
                'status' => 0,
                'member' => [],
                'ucresult' => ['uid' => -1, 'username' => $ident, 'email' => ''],
            ];
        }

        $uid = (int) $member['uid'];
        $uname = (string) ($member['username'] ?? $ident);
        if (!isset($GLOBALS['__MOIRADI_PENDING_LOGINS']) || !is_array($GLOBALS['__MOIRADI_PENDING_LOGINS'])) {
            $GLOBALS['__MOIRADI_PENDING_LOGINS'] = [];
        }
        $GLOBALS['__MOIRADI_PENDING_LOGINS'][$uid] = [
            'username' => $uname,
            'password' => $pass,
        ];

        return [
            'status' => 1,
            'member' => $member,
            'ucresult' => [
                'uid' => $uid,
                'username' => $uname,
                'email' => (string) ($member['email'] ?? ''),
            ],
        ];
    }
}

if (!function_exists('setloginstatus')) {
    /**
     * Updates in-request `$_G` identity and emits a Ring-0 `sessionLogin` side effect
     * so Moiradi's TypeScript gateway cryptographically verifies the password via
     * `AuthService.loginWithPassword()` before issuing `mr_session`.
     */
    function setloginstatus(mixed $member, mixed $cookietime = 0): void
    {
        if (!is_array($member) || empty($member['uid'])) {
            return;
        }
        $uid = (int) $member['uid'];
        $username = (string) ($member['username'] ?? '');
        $groupid = (int) ($member['groupid'] ?? 4);
        $adminid = (int) ($member['adminid'] ?? 0);

        $GLOBALS['_G']['uid'] = $uid;
        $GLOBALS['_G']['username'] = $username;
        $GLOBALS['_G']['groupid'] = $groupid;
        $GLOBALS['_G']['adminid'] = $adminid;
        if (!isset($GLOBALS['_G']['member']) || !is_array($GLOBALS['_G']['member'])) {
            $GLOBALS['_G']['member'] = [];
        }
        $GLOBALS['_G']['member']['uid'] = $uid;
        $GLOBALS['_G']['member']['username'] = $username;
        $GLOBALS['_G']['member']['groupid'] = $groupid;
        $GLOBALS['_G']['member']['adminid'] = $adminid;

        $pending = is_array($GLOBALS['__MOIRADI_PENDING_LOGINS'] ?? null)
            ? ($GLOBALS['__MOIRADI_PENDING_LOGINS'][$uid] ?? null)
            : null;
        $collector = $GLOBALS['__MOIRADI_SIDE_EFFECTS'] ?? null;
        if (
            $collector instanceof SideEffectCollector &&
            is_array($pending) &&
            is_string($pending['username'] ?? null) &&
            is_string($pending['password'] ?? null) &&
            $pending['password'] !== ''
        ) {
            $collector->sessionLogin(
                $pending['username'],
                $pending['password'],
                max(0, (int) $cookietime)
            );
        }
    }
}
