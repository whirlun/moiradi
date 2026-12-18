<?php
declare(strict_types=1);

require_once __DIR__ . '/../lib/SideEffectCollector.php';

if (!defined('IN_DISCUZ')) {
    define('IN_DISCUZ', true);
}
if (!defined('TIMESTAMP')) {
    define('TIMESTAMP', time());
}

if (!function_exists('dintval')) {
    /**
     * @param mixed $int
     * @return int|array<mixed>
     */
    function dintval(mixed $int, bool $allowarray = false): int|array
    {
        if (is_array($int) && $allowarray) {
            $out = [];
            foreach ($int as $k => $v) {
                $out[$k] = dintval($v, true);
            }
            return $out;
        }
        return (int) $int;
    }
}

if (!function_exists('getglobal')) {
    function getglobal(string $key, ?string $group = null): mixed
    {
        $k = explode('/', $group === null ? $key : $group . '/' . $key);
        $cur = $GLOBALS['_G'] ?? [];
        foreach ($k as $segment) {
            if (!is_array($cur) || !array_key_exists($segment, $cur)) {
                return null;
            }
            $cur = $cur[$segment];
        }
        return $cur;
    }
}

if (!function_exists('setglobal')) {
    function setglobal(string $key, mixed $value, ?string $group = null): bool
    {
        $k = explode('/', $group === null ? $key : $group . '/' . $key);
        if (!isset($GLOBALS['_G']) || !is_array($GLOBALS['_G'])) {
            $GLOBALS['_G'] = [];
        }
        $cur = &$GLOBALS['_G'];
        foreach ($k as $segment) {
            if (!isset($cur[$segment]) || !is_array($cur[$segment])) {
                $cur[$segment] = [];
            }
            $cur = &$cur[$segment];
        }
        $cur = $value;
        return true;
    }
}

if (!function_exists('submitcheck')) {
    function submitcheck(string $var, int $allowget = 0): bool
    {
        $gpVal = $GLOBALS['_G']['gp_' . $var] ?? ($_POST[$var] ?? ($_GET[$var] ?? null));
        if (empty($gpVal)) {
            return false;
        }
        if ($allowget === 1) {
            return true;
        }
        $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
        if ($method !== 'POST') {
            return false;
        }
        $expected = (string) ($GLOBALS['_G']['formhash'] ?? '');
        $provided = (string) ($GLOBALS['_G']['gp_formhash'] ?? ($_POST['formhash'] ?? ($_GET['formhash'] ?? '')));
        return $expected !== '' && $provided !== '' && hash_equals($expected, $provided);
    }
}

if (!function_exists('dgmdate')) {
    function dgmdate(int $timestamp, string $format = 'dt'): string
    {
        return match ($format) {
            'd' => gmdate('Y-m-d', $timestamp),
            't' => gmdate('H:i', $timestamp),
            'dt', 'u' => gmdate('Y-m-d H:i', $timestamp),
            default => gmdate($format, $timestamp),
        };
    }
}

if (!function_exists('cutstr')) {
    function cutstr(string $string, int $length, string $dot = ' ...'): string
    {
        if (mb_strlen($string, 'UTF-8') <= $length) {
            return $string;
        }
        return mb_substr($string, 0, max(0, $length), 'UTF-8') . $dot;
    }
}

/**
 * Thrown by `showmessage()` to terminate legacy script execution cleanly
 * inside `DiscuzShim::executeBufferedPhp()` without calling `exit`.
 */
final class DiscuzShowMessageException extends RuntimeException
{
    /**
     * @param array<string, mixed> $values
     * @param array<string, mixed> $extraparam
     */
    public function __construct(
        public readonly string $messageKey,
        public readonly string $urlForward = '',
        public readonly array $values = [],
        public readonly array $extraparam = [],
        public readonly int $statusCode = 200
    ) {
        parent::__construct($messageKey);
    }
}

if (!function_exists('dhtmlspecialchars')) {
    /**
     * @param string|array<mixed> $string
     * @return string|array<mixed>
     */
    function dhtmlspecialchars(string|array $string, int $flags = ENT_QUOTES): string|array
    {
        if (is_array($string)) {
            $out = [];
            foreach ($string as $k => $v) {
                $out[$k] = is_string($v) || is_array($v) ? dhtmlspecialchars($v, $flags) : $v;
            }
            return $out;
        }
        return htmlspecialchars($string, $flags, 'UTF-8');
    }
}

if (!function_exists('lang')) {
    /**
     * Minimal Discuz! `lang()` helper with `{key}` interpolation.
     *
     * @param array<string, string|int|float> $vars
     */
    function lang(string $file, ?string $langvar = null, array $vars = [], ?string $default = null): string
    {
        $catalogs = $GLOBALS['__MOIRADI_LANG'] ?? [];
        $text = null;
        if ($langvar !== null && is_array($catalogs) && isset($catalogs[$file][$langvar]) && is_string($catalogs[$file][$langvar])) {
            $text = $catalogs[$file][$langvar];
        } elseif ($default !== null) {
            $text = $default;
        } else {
            $text = $langvar ?? $file;
        }
        foreach ($vars as $k => $v) {
            $text = str_replace('{' . $k . '}', (string) $v, $text);
        }
        return $text;
    }
}

if (!function_exists('moiradi_sanitize_redirect_url')) {
    /**
     * Restricts legacy redirects to safe same-origin relative URLs (blocking open redirects
     * like `https://evil.com`, `//evil.com`, `/\evil.com`, `javascript:`, and CR/LF injection).
     */
    function moiradi_sanitize_redirect_url(string $rawUrl): ?string
    {
        $trimmed = trim($rawUrl);
        if ($trimmed === '' || preg_match('/[\r\n\0]/', $trimmed) === 1) {
            return null;
        }
        if (str_starts_with($trimmed, '/')) {
            if (str_starts_with($trimmed, '//') || str_starts_with($trimmed, '/\\')) {
                return null;
            }
            return $trimmed;
        }
        if (preg_match('/^(?:plugin|forum|home|member|portal|misc|search)\.php(?:\?[^\s<>"]*)?$/i', $trimmed) === 1) {
            return '/' . $trimmed;
        }
        return null;
    }
}

if (!function_exists('dheader')) {
    function dheader(string $string, bool $replace = true, int $httpResponseCode = 0): void
    {
        $trimmed = trim($string);
        if ($trimmed === '' || preg_match('/[\r\n\0]/', $trimmed) === 1) {
            return;
        }
        if (!isset($GLOBALS['__MOIRADI_RESPONSE_HEADERS']) || !is_array($GLOBALS['__MOIRADI_RESPONSE_HEADERS'])) {
            $GLOBALS['__MOIRADI_RESPONSE_HEADERS'] = [];
        }
        // Only allow non-security-sensitive headers to be forwarded from legacy PHP.
        // Cookies must use dsetcookie() -> SideEffectCollector; security headers are owned by Fastify/Helmet.
        $allowedHeaders = [
            'location' => true,
            'cache-control' => true,
            'content-disposition' => true,
            'etag' => true,
            'last-modified' => true,
            'vary' => true,
        ];
        if (str_contains($trimmed, ':')) {
            [$name, $value] = explode(':', $trimmed, 2);
            $key = strtolower(trim($name));
            $val = trim($value);
            if ($key === 'location') {
                $safeLocation = moiradi_sanitize_redirect_url($val);
                if ($safeLocation === null) {
                    return;
                }
                $val = $safeLocation;
            }
            if ($key !== '' && (isset($allowedHeaders[$key]) || str_starts_with($key, 'x-legacy-'))) {
                if ($replace || !isset($GLOBALS['__MOIRADI_RESPONSE_HEADERS'][$key])) {
                    $GLOBALS['__MOIRADI_RESPONSE_HEADERS'][$key] = $val;
                }
                if ($key === 'location' && $httpResponseCode === 0) {
                    $GLOBALS['__MOIRADI_RESPONSE_STATUS'] = 302;
                }
            }
        }
        if ($httpResponseCode >= 100 && $httpResponseCode <= 599) {
            $GLOBALS['__MOIRADI_RESPONSE_STATUS'] = $httpResponseCode;
        }
    }
}

if (!function_exists('dsetcookie')) {
    function dsetcookie(
        string $var,
        string $value = '',
        int $life = 0,
        int $prefix = 1,
        bool $httponly = false
    ): void {
        $collector = $GLOBALS['__MOIRADI_SIDE_EFFECTS'] ?? null;
        if ($collector instanceof SideEffectCollector) {
            $collector->setCookie($var, $value, $life > 0 ? $life : null, $httponly, '/');
        }
    }
}

if (!function_exists('updatemembercount')) {
    /**
     * Translates Discuz! `updatemembercount($uids, ['extcredits1' => +5])` into
     * Moiradi `creditAdjustments` side effects so `CreditService` executes them atomically.
     *
     * @param int|list<int> $uids
     * @param array<string, int|string> $dataarr
     */
    function updatemembercount(
        int|array $uids,
        array $dataarr = [],
        bool $checkgroup = true,
        string $operation = '',
        int $relatedid = 0,
        string $ruletxt = '',
        string $customtitle = '',
        string $custommemo = ''
    ): void {
        $collector = $GLOBALS['__MOIRADI_SIDE_EFFECTS'] ?? null;
        if (!($collector instanceof SideEffectCollector)) {
            return;
        }

        /** @var array<string, string> $extMap */
        $extMap = [
            'extcredits1' => 'points',
            'extcredits2' => 'gold',
            'extcredits3' => 'contribution',
            'extcredits4' => 'extcredits4',
            'extcredits5' => 'extcredits5',
            'extcredits6' => 'extcredits6',
            'extcredits7' => 'extcredits7',
            'extcredits8' => 'extcredits8',
        ];
        if (isset($GLOBALS['_G']['setting']['moiradi_extcredits_map']) && is_array($GLOBALS['_G']['setting']['moiradi_extcredits_map'])) {
            $extMap = array_merge($extMap, $GLOBALS['_G']['setting']['moiradi_extcredits_map']);
        }

        $uidList = is_array($uids) ? $uids : [$uids];
        $op = $operation !== '' ? 'legacy_' . strtolower($operation) : 'legacy_php_plugin';
        $reason = $custommemo !== '' ? $custommemo : ($ruletxt !== '' ? $ruletxt : ($customtitle !== '' ? $customtitle : null));

        foreach ($uidList as $rawUid) {
            $uid = (int) $rawUid;
            if ($uid <= 0) {
                continue;
            }
            foreach ($dataarr as $field => $rawDelta) {
                $delta = (int) $rawDelta;
                if ($delta === 0) {
                    continue;
                }
                $currencyCode = $extMap[(string) $field] ?? (string) $field;
                $collector->adjustCredit($uid, $currencyCode, $delta, $op, $reason);
            }
        }
    }
}

if (!function_exists('notification_add')) {
    /**
     * Translates Discuz! `notification_add()` into Moiradi `notifications` side effects.
     *
     * @param array<string, string|int|float> $notevars
     */
    function notification_add(
        int $touid,
        string $type,
        string $note,
        array $notevars = [],
        int $system = 0
    ): void {
        $collector = $GLOBALS['__MOIRADI_SIDE_EFFECTS'] ?? null;
        if (!($collector instanceof SideEffectCollector) || $touid <= 0) {
            return;
        }
        $rendered = lang('notification', $note, $notevars, $note);
        $actorUid = $system === 1 ? null : (isset($GLOBALS['_G']['uid']) ? (int) $GLOBALS['_G']['uid'] : null);
        $collector->notify(
            $touid,
            $rendered,
            $type !== '' ? $type : 'legacy_php',
            null,
            isset($notevars['url']) ? (string) $notevars['url'] : null,
            $actorUid !== null && $actorUid > 0 ? $actorUid : null
        );
    }
}

if (!function_exists('writelog')) {
    function writelog(string $file, string $log): void
    {
        $collector = $GLOBALS['__MOIRADI_SIDE_EFFECTS'] ?? null;
        if (!($collector instanceof SideEffectCollector)) {
            return;
        }
        $actorUid = isset($GLOBALS['_G']['uid']) && (int) $GLOBALS['_G']['uid'] > 0
            ? (int) $GLOBALS['_G']['uid']
            : null;
        $collector->recordAuditLog(
            'legacy.log.' . preg_replace('/[^a-zA-Z0-9_.-]/', '_', $file),
            $actorUid,
            'plugin',
            0,
            ['message' => $log]
        );
    }
}

if (!function_exists('savecache')) {
    function savecache(string $cachename, mixed $data): void
    {
        $collector = $GLOBALS['__MOIRADI_SIDE_EFFECTS'] ?? null;
        if ($collector instanceof SideEffectCollector && $cachename !== '') {
            $collector->invalidateCache('legacy:' . $cachename);
        }
    }
}

if (!function_exists('updatecache')) {
    /**
     * @param string|list<string> $cachename
     */
    function updatecache(string|array $cachename = ''): void
    {
        $collector = $GLOBALS['__MOIRADI_SIDE_EFFECTS'] ?? null;
        if (!($collector instanceof SideEffectCollector)) {
            return;
        }
        $names = is_array($cachename) ? $cachename : [$cachename];
        foreach ($names as $name) {
            if (is_string($name) && $name !== '') {
                $collector->invalidateCache('legacy:' . $name);
            }
        }
    }
}

if (!function_exists('showmessage')) {
    /**
     * @param array<string, mixed> $values
     * @param array<string, mixed> $extraparam
     */
    function showmessage(
        string $message,
        string $urlForward = '',
        array $values = [],
        array $extraparam = []
    ): never {
        $safeForward = $urlForward !== '' ? (moiradi_sanitize_redirect_url($urlForward) ?? '') : '';
        if ($safeForward !== '') {
            dheader('Location: ' . $safeForward, true, 302);
        }
        throw new DiscuzShowMessageException(
            $message,
            $safeForward,
            $values,
            $extraparam,
            $safeForward !== '' ? 302 : 200
        );
    }
}
