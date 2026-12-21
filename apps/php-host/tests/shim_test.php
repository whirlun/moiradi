<?php
declare(strict_types=1);

require_once __DIR__ . '/../lib/BridgeAuth.php';
require_once __DIR__ . '/../lib/SideEffectCollector.php';
require_once __DIR__ . '/../lib/UcenterStubs.php';
require_once __DIR__ . '/../shim/DiscuzShim.php';

function assertTrue(bool $cond, string $msg): void
{
    if (!$cond) {
        fwrite(STDERR, "FAIL: {$msg}\n");
        exit(1);
    }
}

// 1. BridgeAuth valid + replay + tamper checks
$secret = 'php-test-secret';
$body = '{"mode":"render-template"}';
$ts = '1700000000';
$sig = hash_hmac('sha256', "{$ts}.render-template.{$body}", $secret);

$valid = BridgeAuth::verify([
    'HTTP_X_MOIRADI_SIGNATURE' => $sig,
    'HTTP_X_MOIRADI_TIMESTAMP' => $ts,
    'HTTP_X_MOIRADI_MODE' => 'render-template',
], $body, $secret, 1700000010);
assertTrue($valid['valid'] === true, 'Valid HMAC signature should pass');

$expired = BridgeAuth::verify([
    'HTTP_X_MOIRADI_SIGNATURE' => $sig,
    'HTTP_X_MOIRADI_TIMESTAMP' => $ts,
    'HTTP_X_MOIRADI_MODE' => 'render-template',
], $body, $secret, 1700000099);
assertTrue($expired['valid'] === false, 'Expired timestamp should fail');

// 2. DiscuzShim hydrates $_G and forces archive/split settings OFF
$collector = new SideEffectCollector();
$G = DiscuzShim::hydrateGlobals([
    'auth' => [
        'userId' => 42,
        'username' => 'alice',
        'primaryRoleId' => 1,
        'adminRole' => 1,
        'formhash' => 'a1b2c3d4',
        'sessionId' => 'sess_1',
        'clientIp' => '10.0.0.5',
    ],
    'request' => [
        'method' => 'GET',
        'url' => '/forum.php',
        'script' => 'forum',
        'mod' => 'index',
        'query' => ['mod' => 'index'],
        'cookies' => ['styleid' => '1'],
    ],
    'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
    'tsPluginHooks' => ['global_footer' => '<div>TS Plugin</div>'],
], $collector);

assertTrue($G['uid'] === 42, 'Hydrated uid should be 42');
assertTrue($G['setting']['membersplit'] === 0, 'membersplit must be forced to 0');
assertTrue($G['setting']['threadtableids'] === [0], 'threadtableids must be [0]');
assertTrue($G['setting']['posttableids'] === [0], 'posttableids must be [0]');
assertTrue($G['setting']['pluginhooks']['global_footer'] === '<div>TS Plugin</div>', 'tsPluginHooks merged');

// 3. Path traversal rejection in run-plugin
$traversal = DiscuzShim::dispatch('run-plugin', [
    'auth' => [],
    'request' => ['script' => 'plugin', 'mod' => 'plugin', 'query' => ['id' => '../../etc/passwd']],
    'style' => [],
], $collector, '/tmp/nonexistent');
assertTrue($traversal['ok'] === false && $traversal['status'] === 400, 'Traversal plugin ID must return 400');

// 4. UCenter stubs emit dm.legacy_send side effect
uc_pm_send(42, 'bob', 'Hi', 'Hello');
$effects = $collector->toArray();
assertTrue(count($effects['events']) === 1 && $effects['events'][0]['name'] === 'dm.legacy_send', 'uc_pm_send emits dm.legacy_send');
assertTrue(uc_avatar(42, 'virtual', 0) === '/api/v1/users/42/avatar', 'uc_avatar returns modern API URL');

// 6. SideEffectCollector creditAdjustments, notifications, directMessages & auditLogs
$mutCollector = new SideEffectCollector();
$mutCollector->adjustCredit(42, 'points', 10, 'legacy_checkin', 'Daily check-in');
$mutCollector->notify(42, 'Check-in Reward', 'legacy_php', '+10 points awarded', '/p/checkin', 1);
$mutCollector->sendDirectMessage(1, 42, 'Welcome aboard!', 'Greeting');
$mutCollector->recordAuditLog('legacy.mod.pin', 1, 'thread', 99, ['reason' => 'pinned']);
$mutArr = $mutCollector->toArray();
assert(count($mutArr['creditAdjustments']) === 1, 'Expected 1 credit adjustment');
assert($mutArr['creditAdjustments'][0]['delta'] === 10, 'Expected +10 delta');
assert(count($mutArr['notifications']) === 1, 'Expected 1 notification');
assert($mutArr['notifications'][0]['title'] === 'Check-in Reward', 'Expected notification title');
assert(count($mutArr['directMessages']) === 1, 'Expected 1 direct message');
assert($mutArr['directMessages'][0]['toUserId'] === 42, 'Expected DM recipient 42');
assert(count($mutArr['auditLogs']) === 1, 'Expected 1 audit log');
assert($mutArr['auditLogs'][0]['action'] === 'legacy.mod.pin', 'Expected audit action');

// 7. DB::* PDO prepared-statement wrapper + Discuz! compliance + Ring-0 guardrails (Unit 8.2)
$pdo = new PDO('sqlite::memory:');
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$pdo->exec('CREATE TABLE pre_zqlj_sign (uid INTEGER PRIMARY KEY, days INTEGER NOT NULL, note TEXT)');
$pdo->exec('CREATE TABLE pre_common_member (uid INTEGER PRIMARY KEY, username TEXT NOT NULL)');
$pdo->exec('CREATE TABLE pre_forum_thread (tid INTEGER PRIMARY KEY, subject TEXT NOT NULL)');
$pdo->exec("INSERT INTO pre_common_member (uid, username) VALUES (7, 'alice'), (8, 'bob')");
$pdo->exec("INSERT INTO pre_forum_thread (tid, subject) VALUES (101, 'Hello Thread')");
DB::init($pdo, 'pre_');
C::reset();

// Parameterized prepareFormatted() binds values as `?` placeholders (never concatenating values)
[$prepSql, $prepParams] = DB::prepareFormatted(
    'SELECT * FROM %t WHERE uid IN (%n) AND note = %s',
    ['zqlj_sign', [7, 8], "O'Reilly; DROP TABLE pre_zqlj_sign; --"]
);
assert($prepSql === 'SELECT * FROM pre_zqlj_sign WHERE uid IN (?,?) AND note = ?', 'Expected parameterized SQL');
assert($prepParams === [7, 8, "O'Reilly; DROP TABLE pre_zqlj_sign; --"], 'Expected bound params');

// Discuz! compliance: fetch_first returns [] on miss, fetch_all supports $keyfield, DB::fetch iterates
$memberRow = DB::fetch_first('SELECT uid, username FROM %t WHERE uid = %d', ['common_member', 7]);
assert($memberRow['username'] === 'alice', 'Expected read from pre_common_member');
$missingRow = DB::fetch_first('SELECT uid FROM %t WHERE uid = %d', ['common_member', 999]);
assert($missingRow === [], 'Expected Discuz!-compliant empty array [] on miss');

$indexedMembers = DB::fetch_all('SELECT uid, username FROM %t WHERE uid IN (%n)', ['common_member', [7, 8]], 'uid');
assert($indexedMembers[7]['username'] === 'alice' && $indexedMembers[8]['username'] === 'bob', 'Expected keyfield indexing');

$cursor = DB::query('SELECT uid FROM %t ORDER BY uid ASC', ['common_member']);
$firstFromCursor = DB::fetch($cursor);
assert(is_array($firstFromCursor) && (int) $firstFromCursor['uid'] === 7, 'Expected DB::fetch() cursor iteration');
DB::free_result($cursor);

// C::t() uses real Discuz! primary keys (uid for common_member, tid for forum_thread)
$proxyMember = C::t('common_member')->fetch(7);
assert($proxyMember['username'] === 'alice', 'Expected C::t(common_member)->fetch()');
$proxyThread = C::t('forum_thread')->fetch(101);
assert($proxyThread['subject'] === 'Hello Thread', 'Expected C::t(forum_thread)->fetch() using tid PK');
$proxyMulti = C::t('common_member')->fetch_all([7, 8]);
assert(count($proxyMulti) === 2 && $proxyMulti[8]['username'] === 'bob', 'Expected C::t()->fetch_all()');

// Parameterized writes to plugin-owned table pre_zqlj_sign succeed even with SQLi-like payload
$sqliNote = "'; DROP TABLE pre_zqlj_sign; --";
DB::insert('zqlj_sign', ['uid' => 7, 'days' => 1, 'note' => $sqliNote]);
DB::update('zqlj_sign', ['days' => 2], ['uid' => 7]);
assert((int) DB::result_first('SELECT days FROM %t WHERE uid = %d', ['zqlj_sign', 7]) === 2, 'Expected updated plugin row');
assert(DB::result_first('SELECT note FROM %t WHERE uid = %d', ['zqlj_sign', 7]) === $sqliNote, 'Expected literal SQLi string stored safely');
DB::insert('zqlj_sign', ['uid' => 7, 'days' => 3, 'note' => 'replaced'], false, true);
assert((int) DB::result_first('SELECT days FROM %t WHERE uid = %d', ['zqlj_sign', 7]) === 3, 'Expected REPLACE INTO update');
DB::delete('zqlj_sign', ['where' => 'uid = %d', 'arg' => [7]]);
assert(DB::fetch_first('SELECT * FROM %t WHERE uid = %d', ['zqlj_sign', 7]) === [], 'Expected deleted plugin row');

// Discuz! core constants & helpers: IN_DISCUZ, getglobal/setglobal, dintval, submitcheck
assert(defined('IN_DISCUZ') && IN_DISCUZ === true, 'Expected IN_DISCUZ constant');
assert(dintval('42') === 42 && dintval(['1', '2'], true) === [1, 2], 'Expected dintval compliance');

// Writes to Ring-0 mr_* tables, protected core pre_* views, and SQL bypass vectors are blocked
foreach ([
    "UPDATE mr_users SET status = 'banned' WHERE id = 1",
    "/* bypass */ UPDATE mr_users SET status = 'banned'",
    "/*!50000 UPDATE mr_users SET status = 'banned' */",
    "UPDATE LOW_PRIORITY mr_users SET status = 'banned'",
    "UPDATE moiradi.mr_users SET status = 'banned'",
    "SELECT 1; DROP TABLE mr_users",
    "SELECT * FROM pre_common_member INTO OUTFILE '/tmp/pwn'",
    "SELECT LOAD_FILE('/etc/passwd')",
    "LOAD DATA INFILE '/etc/passwd' INTO TABLE pre_zqlj_sign",
    "CALL dangerous_proc()",
    "GRANT ALL ON *.* TO 'evil'@'%'",
    "WITH cte AS (SELECT 1) DELETE FROM pre_common_member",
    "DELETE FROM pre_common_member WHERE uid = 7",
    "DROP TABLE mr_sessions",
    "INSERT INTO pre_forum_thread (tid) VALUES (1)",
] as $blockedSql) {
    $blocked = false;
    try {
        DB::assertWriteAllowed($blockedSql);
    } catch (RuntimeException $e) {
        $blocked = str_contains($e->getMessage(), 'RING0_WRITE_BLOCKED');
    }
    assert($blocked, 'Expected RING0_WRITE_BLOCKED for: ' . $blockedSql);
}

// String literal mentioning 'mr_users' in a legitimate plugin table write is still allowed
DB::assertWriteAllowed("INSERT INTO pre_zqlj_sign (uid, note) VALUES (7, 'mentions mr_users safely')");

// dheader() blocks open redirects and security-header overrides while allowing safe relative redirects
$GLOBALS['__MOIRADI_RESPONSE_HEADERS'] = [];
$GLOBALS['__MOIRADI_RESPONSE_STATUS'] = 0;
dheader('Location: https://evil.example/phish');
dheader('Location: //evil.example/phish');
dheader('Location: javascript:alert(1)');
dheader('Content-Security-Policy: default-src *');
dheader('Set-Cookie: moiradi_session=forged');
assert($GLOBALS['__MOIRADI_RESPONSE_HEADERS'] === [], 'Expected unsafe redirects and security headers to be blocked');
dheader('Location: plugin.php?id=zqlj_sign');
assert(($GLOBALS['__MOIRADI_RESPONSE_HEADERS']['location'] ?? '') === '/plugin.php?id=zqlj_sign', 'Expected normalized relative Location');
assert($GLOBALS['__MOIRADI_RESPONSE_STATUS'] === 302, 'Expected 302 status on safe Location');

// 8. Discuz! global helpers (submitcheck, getglobal, updatemembercount, notification_add, writelog, dsetcookie, savecache, showmessage)
$tmpLegacy = sys_get_temp_dir() . '/moiradi-shim-test-' . bin2hex(random_bytes(4));
mkdir($tmpLegacy . '/source/plugin/demo_sign', 0755, true);
file_put_contents(
    $tmpLegacy . '/source/plugin/demo_sign/sign.inc.php',
    <<<'PHP'
<?php
if (!defined('IN_DISCUZ')) { exit('Access Denied'); }
if (!submitcheck('signsubmit')) { showmessage('Invalid formhash'); }
$uid = (int) getglobal('uid');
updatemembercount($uid, ['extcredits1' => 5], true, 'SIGN', 0, 'Daily check-in');
notification_add($uid, 'system', 'Signed in for {pts} points', ['pts' => 5], 1);
writelog('sign', 'User checked in');
dsetcookie('demo_signed', '1', 86400, 1, true);
savecache('demo_sign_rank', ['top' => $uid]);
showmessage('Check-in succeeded!', '/p/checkin');
PHP
);

try {
    $pluginCollector = new SideEffectCollector();
    $pluginRes = DiscuzShim::dispatch(
        'run-plugin',
        [
            'auth' => ['userId' => 7, 'username' => 'alice', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'deadbeef', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
            'request' => [
                'method' => 'POST',
                'url' => '/plugin.php?id=demo_sign:sign',
                'script' => 'plugin',
                'mod' => 'sign',
                'query' => ['id' => 'demo_sign:sign'],
                'headers' => ['content-type' => 'application/x-www-form-urlencoded'],
                'cookies' => [],
                'body' => 'signsubmit=yes&formhash=deadbeef',
            ],
            'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
        ],
        $pluginCollector,
        $tmpLegacy
    );
    assert($pluginRes['ok'] === true, 'Expected ok response from showmessage');
    assert($pluginRes['status'] === 302, 'Expected 302 redirect from showmessage with urlForward');
    assert(($pluginRes['headers']['location'] ?? '') === '/p/checkin', 'Expected Location header');
    assert($pluginRes['sideEffects']['creditAdjustments'][0]['currencyCode'] === 'points', 'Expected extcredits1 -> points');
    assert($pluginRes['sideEffects']['creditAdjustments'][0]['delta'] === 5, 'Expected +5 credit delta');
    assert($pluginRes['sideEffects']['notifications'][0]['title'] === 'Signed in for 5 points', 'Expected interpolated notification');
    assert($pluginRes['sideEffects']['auditLogs'][0]['action'] === 'legacy.log.sign', 'Expected writelog audit entry');
    assert($pluginRes['sideEffects']['setCookies'][0]['name'] === 'demo_signed', 'Expected dsetcookie entry');
    assert($pluginRes['sideEffects']['invalidateCaches'] === ['legacy:demo_sign_rank'], 'Expected savecache invalidation');

    // Wrong formhash must be rejected by submitcheck()
    $badFormRes = DiscuzShim::dispatch(
        'run-plugin',
        [
            'auth' => ['userId' => 7, 'username' => 'alice', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'deadbeef', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
            'request' => [
                'method' => 'POST',
                'url' => '/plugin.php?id=demo_sign:sign',
                'script' => 'plugin',
                'mod' => 'sign',
                'query' => ['id' => 'demo_sign:sign'],
                'headers' => ['content-type' => 'application/x-www-form-urlencoded'],
                'cookies' => [],
                'body' => 'signsubmit=yes&formhash=wronghash',
            ],
            'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
        ],
        new SideEffectCollector(),
        $tmpLegacy
    );
    assert($badFormRes['status'] === 200 && str_contains((string) $badFormRes['body'], 'Invalid formhash'), 'Expected submitcheck failure on bad formhash');
    assert($badFormRes['sideEffects']['creditAdjustments'] === [], 'Expected no side effects on rejected submitcheck');

    // Symlink escaping legacyRoot must be blocked by resolveConfinedFile()
    $outsideSecretFile = sys_get_temp_dir() . '/moiradi-outside-' . bin2hex(random_bytes(4)) . '.php';
    file_put_contents($outsideSecretFile, '<?php echo "LEAKED_OUTSIDE";');
    mkdir($tmpLegacy . '/source/plugin/evil_link', 0755, true);
    symlink($outsideSecretFile, $tmpLegacy . '/source/plugin/evil_link/escape.inc.php');
    try {
        $escapeRes = DiscuzShim::dispatch(
            'run-plugin',
            [
                'auth' => ['userId' => 7, 'username' => 'alice', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'deadbeef', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
                'request' => ['method' => 'GET', 'url' => '/plugin.php?id=evil_link:escape', 'script' => 'plugin', 'mod' => 'escape', 'query' => ['id' => 'evil_link:escape'], 'headers' => [], 'cookies' => []],
                'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
            ],
            new SideEffectCollector(),
            $tmpLegacy
        );
        assert($escapeRes['ok'] === false && $escapeRes['status'] === 404, 'Expected symlink escape to be rejected with 404');
    } finally {
        unlink($tmpLegacy . '/source/plugin/evil_link/escape.inc.php');
        rmdir($tmpLegacy . '/source/plugin/evil_link');
        unlink($outsideSecretFile);
    }

    // Internal PHP exception details must not leak to HTTP response
    file_put_contents($tmpLegacy . '/source/plugin/demo_sign/crash.inc.php', '<?php throw new RuntimeException("SENSITIVE_DB_PASSWORD_LEAK");');
    try {
        $crashRes = DiscuzShim::dispatch(
            'run-plugin',
            [
                'auth' => ['userId' => 7, 'username' => 'alice', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'deadbeef', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
                'request' => ['method' => 'GET', 'url' => '/plugin.php?id=demo_sign:crash', 'script' => 'plugin', 'mod' => 'crash', 'query' => ['id' => 'demo_sign:crash'], 'headers' => [], 'cookies' => []],
                'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
            ],
            new SideEffectCollector(),
            $tmpLegacy
        );
        assert($crashRes['ok'] === false && $crashRes['status'] === 500, 'Expected 500 on uncaught exception');
        assert(!str_contains((string) ($crashRes['error']['message'] ?? ''), 'SENSITIVE_DB_PASSWORD_LEAK'), 'Expected raw exception message to be redacted');
    } finally {
        unlink($tmpLegacy . '/source/plugin/demo_sign/crash.inc.php');
    }
} finally {
    unlink($tmpLegacy . '/source/plugin/demo_sign/sign.inc.php');
    rmdir($tmpLegacy . '/source/plugin/demo_sign');
    rmdir($tmpLegacy . '/source/plugin');
    rmdir($tmpLegacy . '/source');
    rmdir($tmpLegacy);
}

// 9. Unit 8.3 Discuz! template helpers & safe dunserialize (blocks PHP Object Injection)
assert(avatar(7, 'small', true) === '/api/v1/users/7/avatar?size=small', 'Expected avatar src URL');
assert(str_contains(avatar(7), '<img src="/api/v1/users/7/avatar?size=middle"'), 'Expected avatar img tag');
assert(strlen(random(12, 1)) === 12 && ctype_digit(random(12, 1)), 'Expected 12-digit CSPRNG random');
assert(dnumber(12500) === '1.3万' && dnumber(99) === '99', 'Expected dnumber formatting');
assert(sizecount(2048) === '2 KB', 'Expected sizecount formatting');
assert(str_contains(multi(50, 10, 2, '/forum.php?mod=forumdisplay&fid=1'), '<strong>2</strong>'), 'Expected multi pagination');
$safeUnserialized = dunserialize(serialize(['a' => 1]));
assert($safeUnserialized === ['a' => 1], 'Expected safe array unserialization');
$blockedObj = dunserialize('O:8:"stdClass":1:{s:1:"x";i:1;}');
assert($blockedObj instanceof __PHP_Incomplete_Class, 'Expected PHP Object Injection blocked via allowed_classes=false');

// 10. Unit 8.3 Classic `.htm` Template Compiler & Renderer + TS Hooks + Read-Only DIY Playback
$tplRoot = sys_get_temp_dir() . '/moiradi-tpl-test-' . bin2hex(random_bytes(4));
$tplCache = sys_get_temp_dir() . '/moiradi-tpl-cache-test-' . bin2hex(random_bytes(4));
mkdir($tplRoot . '/template/default/common', 0755, true);
mkdir($tplRoot . '/template/default/forum', 0755, true);
putenv('PHP_CACHE_DIR=' . $tplCache);

file_put_contents(
    $tplRoot . '/template/default/common/header.htm',
    '<header><!--{hook/global_header}-->{avatar($_G[\'uid\'], \'small\')}</header>'
);
file_put_contents(
    $tplRoot . '/template/default/forum/index.htm',
    <<<'HTM'
<!--{template common/header}-->
<!--[diy=diy1]--><div id="diy1" class="area"></div><!--[/diy]-->
<!--{block/42}-->
<!--{if $showList}-->
<ul>
<!--{loop $threads $t}-->
<li>{$t[subject]}</li>
<!--{/loop}-->
</ul>
<!--{/if}-->
HTM
);

try {
    $GLOBALS['__MOIRADI_LANG'] = ['template' => ['welcome' => 'Welcome']];
    $renderCollector = new SideEffectCollector();
    $renderEnvelope = [
        'auth' => ['userId' => 7, 'username' => 'alice', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'f1234567', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
        'request' => ['method' => 'GET', 'url' => '/forum.php', 'script' => 'forum', 'mod' => 'index', 'query' => [], 'headers' => [], 'cookies' => []],
        'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
        'tsPluginHooks' => [
            'global_header' => '<a href="/p/checkin">Check in (+5)</a>',
            'diy_diy1' => '<div class="ts-banner">Moiradi DIY Bridge</div>',
        ],
        'viewModel' => [
            'template' => 'forum/index',
            'showList' => true,
            'threads' => [
                ['subject' => 'First Classic Thread'],
                ['subject' => 'Second Classic Thread'],
            ],
        ],
    ];

    $renderRes = DiscuzShim::dispatch('render-template', $renderEnvelope, $renderCollector, $tplRoot);
    assert($renderRes['ok'] === true && $renderRes['status'] === 200, 'Expected 200 from render-template');
    $renderedHtml = (string) ($renderRes['body'] ?? '');
    assert(str_contains($renderedHtml, '<a href="/p/checkin">Check in (+5)</a>'), 'Expected TS plugin hook inside Classic header');
    assert(str_contains($renderedHtml, '<img src="/api/v1/users/7/avatar?size=small"'), 'Expected {avatar()} rendered');
    assert(str_contains($renderedHtml, '<div id="diy1" class="area"><div class="ts-banner">Moiradi DIY Bridge</div></div>'), 'Expected DIY region bridged to Moiradi slot');
    assert(str_contains($renderedHtml, '<li>First Classic Thread</li>'), 'Expected loop thread 1');
    assert(str_contains($renderedHtml, '<li>Second Classic Thread</li>'), 'Expected loop thread 2');

    // Path traversal in viewModel.template must be rejected with 400
    $traversalEnvelope = $renderEnvelope;
    $traversalEnvelope['viewModel'] = ['template' => '../../etc/passwd'];
    $traversalRes = DiscuzShim::dispatch('render-template', $traversalEnvelope, new SideEffectCollector(), $tplRoot);
    assert($traversalRes['ok'] === false && $traversalRes['status'] === 400, 'Expected 400 on template traversal');
} finally {
    putenv('PHP_CACHE_DIR');
    foreach (glob($tplCache . '/*') ?: [] as $f) {
        unlink($f);
    }
    if (is_dir($tplCache)) rmdir($tplCache);
    unlink($tplRoot . '/template/default/common/header.htm');
    unlink($tplRoot . '/template/default/forum/index.htm');
    rmdir($tplRoot . '/template/default/common');
    rmdir($tplRoot . '/template/default/forum');
    rmdir($tplRoot . '/template/default');
    rmdir($tplRoot . '/template');
    rmdir($tplRoot);
}

// 11. Unit 8.4 Legacy PHP Plugin Discovery, invoke-hooks, crash isolation & coexistence in render-template
$hookRoot = sys_get_temp_dir() . '/moiradi-hook-test-' . bin2hex(random_bytes(4));
$hookCache = sys_get_temp_dir() . '/moiradi-hook-cache-' . bin2hex(random_bytes(4));
mkdir($hookRoot . '/source/plugin/demo_hook', 0755, true);
mkdir($hookRoot . '/source/plugin/broken_hook', 0755, true);
mkdir($hookRoot . '/template/default/forum', 0755, true);
putenv('PHP_CACHE_DIR=' . $hookCache);

file_put_contents(
    $hookRoot . '/source/plugin/demo_hook/demo_hook.class.php',
    <<<'PHP'
<?php
if (!defined('IN_DISCUZ')) { exit('Access Denied'); }
class plugin_demo_hook {
    public function global_header(): string {
        return '<a href="plugin.php?id=demo_hook">Legacy Sign</a>';
    }
    public function global_nav_extra(): string {
        return '<li class="legacy-nav">Extra Nav</li>';
    }
}
class plugin_demo_hook_forum extends plugin_demo_hook {
    public function viewthread_postbottom_output(): array {
        return [0 => '<span class="legacy-badge">OP Legacy Badge</span>'];
    }
    public function viewthread_title_extra(): string {
        return '<span class="title-tag">[Verified]</span>';
    }
    public function viewthread_message(): string {
        return 'SHOULD_NOT_RUN_DURING_RENDER';
    }
}
PHP
);

file_put_contents(
    $hookRoot . '/source/plugin/broken_hook/broken_hook.class.php',
    <<<'PHP'
<?php
class plugin_broken_hook {
    public function global_header(): string {
        throw new RuntimeException('Broken legacy plugin crash');
    }
}
PHP
);

file_put_contents(
    $hookRoot . '/template/default/forum/viewthread.htm',
    '<div class="hdr"><!--{hook/global_header}--></div><div class="p0"><!--{hook/viewthread_postbottom 0}--></div>'
);

try {
    $hookEnvelope = [
        'auth' => ['userId' => 7, 'username' => 'alice', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'f1234567', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
        'request' => ['method' => 'GET', 'url' => '/forum.php?mod=viewthread&tid=1', 'script' => 'forum', 'mod' => 'viewthread', 'query' => ['tid' => '1'], 'headers' => [], 'cookies' => []],
        'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
        'tsPluginHooks' => ['global_header' => '<a href="/p/checkin">TS Check-in</a>'],
    ];

    // invoke-hooks: returns merged TS + legacy PHP hooks, isolating broken_hook crash
    $invokeRes = DiscuzShim::dispatch('invoke-hooks', $hookEnvelope, new SideEffectCollector(), $hookRoot);
    assert($invokeRes['ok'] === true && $invokeRes['status'] === 200, 'Expected 200 from invoke-hooks');
    assert(str_contains((string) ($invokeRes['pluginHooks']['global_header'] ?? ''), 'TS Check-in'), 'Expected TS hook preserved');
    assert(str_contains((string) ($invokeRes['pluginHooks']['global_header'] ?? ''), 'Legacy Sign'), 'Expected legacy PHP global_header hook');
    assert(($invokeRes['pluginHooks']['global_nav_extra'] ?? '') === '<li class="legacy-nav">Extra Nav</li>', 'Expected dynamically discovered global_nav_extra hook');
    assert(($invokeRes['pluginHooks']['viewthread_postbottom']['0'] ?? '') === '<span class="legacy-badge">OP Legacy Badge</span>', 'Expected _output variant normalized to viewthread_postbottom');
    assert(($invokeRes['pluginHooks']['viewthread_title_extra'] ?? '') === '<span class="title-tag">[Verified]</span>', 'Expected dynamically discovered viewthread_title_extra hook');
    assert(!isset($invokeRes['pluginHooks']['viewthread_message']), 'Expected *_message excluded from normal hook invocation');

    // render-template: BOTH TS hook and legacy PHP hook coexist inside Classic .htm template
    $renderHookEnvelope = $hookEnvelope;
    $renderHookEnvelope['viewModel'] = ['template' => 'forum/viewthread'];
    $renderHookRes = DiscuzShim::dispatch('render-template', $renderHookEnvelope, new SideEffectCollector(), $hookRoot);
    assert($renderHookRes['ok'] === true && $renderHookRes['status'] === 200, 'Expected 200 from render-template with hooks');
    $html = (string) ($renderHookRes['body'] ?? '');
    assert(str_contains($html, 'TS Check-in') && str_contains($html, 'Legacy Sign'), 'Expected TS + PHP hooks coexisting in Classic template');
    assert(str_contains($html, 'OP Legacy Badge'), 'Expected indexed hook rendered in Classic template');
} finally {
    putenv('PHP_CACHE_DIR');
    foreach (glob($hookCache . '/*') ?: [] as $f) {
        unlink($f);
    }
    if (is_dir($hookCache)) rmdir($hookCache);
    unlink($hookRoot . '/source/plugin/demo_hook/demo_hook.class.php');
    unlink($hookRoot . '/source/plugin/broken_hook/broken_hook.class.php');
    unlink($hookRoot . '/template/default/forum/viewthread.htm');
    rmdir($hookRoot . '/source/plugin/demo_hook');
    rmdir($hookRoot . '/source/plugin/broken_hook');
    rmdir($hookRoot . '/source/plugin');
    rmdir($hookRoot . '/source');
    rmdir($hookRoot . '/template/default/forum');
    rmdir($hookRoot . '/template/default');
    rmdir($hookRoot . '/template');
    rmdir($hookRoot);
}

// 12. Hydration safety: strip moiradi_* cookies, block moiradi_* setCookie, isolate memory() & $_REQUEST across requests
$c1 = new SideEffectCollector();
$g1 = DiscuzShim::hydrateGlobals([
    'auth' => ['userId' => 7, 'username' => 'alice', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'h1', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
    'request' => ['method' => 'GET', 'url' => '/forum.php?foo=bar', 'script' => 'forum', 'mod' => 'index', 'query' => ['foo' => 'bar'], 'headers' => [], 'cookies' => ['moiradi_session' => 'TOP_SECRET', 'styleid' => '2']],
    'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
], $c1);
assert(!isset($_COOKIE['moiradi_session']) && !isset($g1['cookie']['moiradi_session']), 'Expected moiradi_session stripped from hydrated PHP cookies');
assert(($_COOKIE['styleid'] ?? '') === '2', 'Expected non-Ring-0 cookie preserved');
assert(($_REQUEST['foo'] ?? '') === 'bar', 'Expected $_REQUEST hydrated');
memory('set', 'user_secret', 'alice_private');
dsetcookie('moiradi_session', 'forged');
assert($c1->toArray()['setCookies'] === [], 'Expected dsetcookie(moiradi_session) blocked');

// Next request for a different user must see clean memory() and clean $_REQUEST
DiscuzShim::hydrateGlobals([
    'auth' => ['userId' => 8, 'username' => 'bob', 'primaryRoleId' => 2, 'adminRole' => 0, 'formhash' => 'h2', 'sessionId' => 's2', 'clientIp' => '127.0.0.1'],
    'request' => ['method' => 'GET', 'url' => '/forum.php', 'script' => 'forum', 'mod' => 'index', 'query' => [], 'headers' => [], 'cookies' => []],
    'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
], new SideEffectCollector());
assert(memory('get', 'user_secret') === false, 'Expected memory() reset between requests');
assert(!isset($_REQUEST['foo']), 'Expected $_REQUEST reset between requests');

// 13. AST-based SqlGuard::splitAndRewriteStatements() & runquery() (Unit 8.5)
$ddlScript = <<<'SQL'
DROP TABLE IF EXISTS cdb_myrepeats;
CREATE TABLE `cdb_myrepeats` (
  `uid` mediumint(8) unsigned NOT NULL,
  `note` varchar(64) NOT NULL DEFAULT 'cdb_literal_untouched',
  PRIMARY KEY (`uid`)
) ENGINE=INNODB;
SQL;
$rewritten = SqlGuard::splitAndRewriteStatements($ddlScript, 'dz_', ['common_member']);
assert(count($rewritten) === 2, 'Expected 2 DDL statements parsed');
assert(str_contains($rewritten[0], 'dz_myrepeats'), 'Expected cdb_ rewritten to dz_ on DROP TABLE');
assert(str_contains($rewritten[1], '`dz_myrepeats`'), 'Expected backticked cdb_ rewritten on CREATE TABLE');
assert(str_contains($rewritten[1], "'cdb_literal_untouched'"), 'Expected string literal untouched by prefix rewrite');

$blockedRunquery = false;
try {
    SqlGuard::splitAndRewriteStatements('DROP TABLE IF EXISTS cdb_common_member;', 'pre_', ['common_member']);
} catch (RuntimeException $e) {
    $blockedRunquery = str_contains($e->getMessage(), 'RING0_WRITE_BLOCKED');
}
assert($blockedRunquery, 'Expected runquery targeting cdb_common_member blocked by SqlGuard');

$blockedMrRunquery = false;
try {
    SqlGuard::splitAndRewriteStatements('CREATE TABLE mr_rogue (id INT);', 'pre_', ['common_member']);
} catch (RuntimeException $e) {
    $blockedMrRunquery = str_contains($e->getMessage(), 'RING0_WRITE_BLOCKED');
}
assert($blockedMrRunquery, 'Expected runquery targeting mr_* blocked by SqlGuard');

// 14. LifecycleCronRunner (install/upgrade/cron/list-crons + authorization + confinement + Ring-0 guard)
$lifeRoot = sys_get_temp_dir() . '/moiradi_life_test_' . bin2hex(random_bytes(4));
$outsideFile = sys_get_temp_dir() . '/moiradi_outside_' . bin2hex(random_bytes(4)) . '.php';
mkdir($lifeRoot . '/source/plugin/demo_life/cron', 0755, true);
mkdir($lifeRoot . '/source/plugin/evil_life', 0755, true);
mkdir($lifeRoot . '/source/include/cron', 0755, true);
file_put_contents($outsideFile, '<?php echo "ESCAPED";');
file_put_contents($lifeRoot . '/source/plugin/demo_life/install.php', <<<'PHP'
<?php
if (!defined('IN_DISCUZ')) exit('Access Denied');
runquery("CREATE TABLE cdb_demo_life_items (id INTEGER PRIMARY KEY, label TEXT); INSERT INTO cdb_demo_life_items (id, label) VALUES (1, 'installed');");
$finish = true;
PHP);
file_put_contents($lifeRoot . '/source/plugin/demo_life/upgrade.php', <<<'PHP'
<?php
echo "upgraded:{$fromversion}->{$toversion}";
$finish = true;
PHP);
file_put_contents($lifeRoot . '/source/plugin/evil_life/install.php', <<<'PHP'
<?php
runquery("DROP TABLE mr_sessions;");
$finish = true;
PHP);
file_put_contents($lifeRoot . '/source/plugin/demo_life/cron/cron_daily.php', <<<'PHP'
<?php
updatemembercount(7, ['extcredits2' => 5], false, 'CRON', 0, '', 'Daily cron bonus');
savecache('demo_life_cron', ['ok' => true]);
echo "plugin-cron-ok";
PHP);
file_put_contents($lifeRoot . '/source/include/cron/cron_cleanup.php', <<<'PHP'
<?php
updatecache('cleanup_done');
echo "sys-cron-ok";
PHP);
symlink($outsideFile, $lifeRoot . '/source/include/cron/cron_escape.php');

$lifePdo = new PDO('sqlite::memory:');
$lifePdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
DB::init($lifePdo, 'pre_');

try {
    $baseReq = ['method' => 'POST', 'url' => '/admin.php', 'script' => 'admin', 'mod' => 'plugins', 'query' => [], 'headers' => [], 'cookies' => []];
    $baseStyle = ['styleId' => 1, 'isMobile' => false, 'isAjax' => true];
    $adminAuth = ['userId' => 1, 'username' => 'root', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'fh', 'sessionId' => 's', 'clientIp' => '127.0.0.1'];
    $memberAuth = ['userId' => 7, 'username' => 'alice', 'primaryRoleId' => 2, 'adminRole' => 0, 'formhash' => 'fh', 'sessionId' => 's', 'clientIp' => '127.0.0.1'];

    // Missing action rejected
    $badAction = DiscuzShim::dispatch('lifecycle-cron', ['auth' => $adminAuth, 'request' => $baseReq, 'style' => $baseStyle, 'viewModel' => []], new SideEffectCollector(), $lifeRoot);
    assert($badAction['ok'] === false && $badAction['status'] === 400 && $badAction['error']['code'] === 'INVALID_LIFECYCLE_ACTION', 'Expected 400 on missing lifecycle action');

    // Non-admin lifecycle rejected
    $nonAdminLife = DiscuzShim::dispatch('lifecycle-cron', [
        'auth' => $memberAuth,
        'request' => $baseReq,
        'style' => $baseStyle,
        'viewModel' => ['action' => 'lifecycle', 'pluginId' => 'demo_life', 'lifecycle' => 'install'],
    ], new SideEffectCollector(), $lifeRoot);
    assert($nonAdminLife['ok'] === false && $nonAdminLife['status'] === 403 && $nonAdminLife['error']['code'] === 'ADMIN_REQUIRED', 'Expected 403 ADMIN_REQUIRED for non-admin lifecycle');

    // Admin install executes runquery() and returns finished=true + audit log
    $installCollector = new SideEffectCollector();
    $installRes = DiscuzShim::dispatch('lifecycle-cron', [
        'auth' => $adminAuth,
        'request' => $baseReq,
        'style' => $baseStyle,
        'viewModel' => ['action' => 'lifecycle', 'pluginId' => 'demo_life', 'lifecycle' => 'install'],
    ], $installCollector, $lifeRoot);
    assert($installRes['ok'] === true && $installRes['status'] === 200, 'Expected 200 on demo_life install');
    $installBody = json_decode((string) $installRes['body'], true);
    assert($installBody['finished'] === true && $installBody['pluginId'] === 'demo_life', 'Expected install finished=true');
    assert(DB::result_first('SELECT label FROM %t WHERE id=%d', ['demo_life_items', 1]) === 'installed', 'Expected runquery() to create and seed pre_demo_life_items');
    assert(count($installRes['sideEffects']['auditLogs']) === 1 && $installRes['sideEffects']['auditLogs'][0]['action'] === 'legacy_plugin_install', 'Expected audit log for lifecycle install');

    // Upgrade binds fromversion/toversion
    $upgradeRes = DiscuzShim::dispatch('lifecycle-cron', [
        'auth' => $adminAuth,
        'request' => $baseReq,
        'style' => $baseStyle,
        'viewModel' => ['action' => 'lifecycle', 'pluginId' => 'demo_life', 'lifecycle' => 'upgrade', 'fromVersion' => '1.0', 'toVersion' => '2.0'],
    ], new SideEffectCollector(), $lifeRoot);
    assert($upgradeRes['ok'] === true, 'Expected upgrade ok');
    $upgradeBody = json_decode((string) $upgradeRes['body'], true);
    assert($upgradeBody['output'] === 'upgraded:1.0->2.0', 'Expected upgrade version vars bound');

    // Evil lifecycle attempting DROP TABLE mr_sessions blocked with 403 RING0_WRITE_BLOCKED
    $evilLifeRes = DiscuzShim::dispatch('lifecycle-cron', [
        'auth' => $adminAuth,
        'request' => $baseReq,
        'style' => $baseStyle,
        'viewModel' => ['action' => 'lifecycle', 'pluginId' => 'evil_life', 'lifecycle' => 'install'],
    ], new SideEffectCollector(), $lifeRoot);
    assert($evilLifeRes['ok'] === false && $evilLifeRes['status'] === 403 && $evilLifeRes['error']['code'] === 'RING0_WRITE_BLOCKED', 'Expected 403 RING0_WRITE_BLOCKED for evil_life install');

    // Path traversal rejected
    $travRes = DiscuzShim::dispatch('lifecycle-cron', [
        'auth' => $adminAuth,
        'request' => $baseReq,
        'style' => $baseStyle,
        'viewModel' => ['action' => 'lifecycle', 'pluginId' => '../evil', 'lifecycle' => 'install'],
    ], new SideEffectCollector(), $lifeRoot);
    assert($travRes['ok'] === false && $travRes['status'] === 400, 'Expected 400 on lifecycle pluginId traversal');

    // Plugin cron runs via systemCron=true, collects credit + cache + audit side effects
    $cronRes = DiscuzShim::dispatch('lifecycle-cron', [
        'auth' => $memberAuth,
        'request' => $baseReq,
        'style' => $baseStyle,
        'viewModel' => ['action' => 'cron', 'target' => 'demo_life:cron_daily.php', 'systemCron' => true, 'enabledPlugins' => ['demo_life']],
    ], new SideEffectCollector(), $lifeRoot);
    assert($cronRes['ok'] === true && $cronRes['status'] === 200, 'Expected 200 on plugin cron');
    $cronBody = json_decode((string) $cronRes['body'], true);
    assert($cronBody['output'] === 'plugin-cron-ok' && $cronBody['scope'] === 'plugin', 'Expected plugin cron output');
    assert(count($cronRes['sideEffects']['creditAdjustments']) === 1 && $cronRes['sideEffects']['creditAdjustments'][0]['delta'] === 5, 'Expected credit side effect from cron');
    assert(in_array('legacy:demo_life_cron', $cronRes['sideEffects']['invalidateCaches'], true), 'Expected cache invalidation from cron');

    // Disabled plugin cron rejected with 403
    $disabledCron = DiscuzShim::dispatch('lifecycle-cron', [
        'auth' => $adminAuth,
        'request' => $baseReq,
        'style' => $baseStyle,
        'viewModel' => ['action' => 'cron', 'target' => 'demo_life:cron_daily.php', 'enabledPlugins' => ['other_plugin']],
    ], new SideEffectCollector(), $lifeRoot);
    assert($disabledCron['ok'] === false && $disabledCron['status'] === 403 && $disabledCron['error']['code'] === 'PLUGIN_NOT_ENABLED', 'Expected 403 on disabled plugin cron');

    // System cron runs & symlink escape blocked
    $sysCron = DiscuzShim::dispatch('lifecycle-cron', [
        'auth' => $adminAuth,
        'request' => $baseReq,
        'style' => $baseStyle,
        'viewModel' => ['action' => 'cron', 'target' => 'cron_cleanup.php'],
    ], new SideEffectCollector(), $lifeRoot);
    assert($sysCron['ok'] === true && str_contains((string) $sysCron['body'], 'sys-cron-ok'), 'Expected system cron execution');

    $symlinkEscape = DiscuzShim::dispatch('lifecycle-cron', [
        'auth' => $adminAuth,
        'request' => $baseReq,
        'style' => $baseStyle,
        'viewModel' => ['action' => 'cron', 'target' => 'cron_escape.php'],
    ], new SideEffectCollector(), $lifeRoot);
    assert($symlinkEscape['ok'] === false && $symlinkEscape['status'] === 404, 'Expected symlink cron escape blocked');

    // list-crons discovers confined system & plugin crons (excluding symlink escape)
    $listRes = DiscuzShim::dispatch('lifecycle-cron', [
        'auth' => $adminAuth,
        'request' => $baseReq,
        'style' => $baseStyle,
        'viewModel' => ['action' => 'list-crons', 'enabledPlugins' => ['demo_life']],
    ], new SideEffectCollector(), $lifeRoot);
    assert($listRes['ok'] === true, 'Expected list-crons ok');
    $listBody = json_decode((string) $listRes['body'], true);
    $targets = array_map(static fn (array $c): string => $c['target'], $listBody['crons']);
    assert(in_array('cron_cleanup.php', $targets, true), 'Expected cron_cleanup.php in list-crons');
    assert(in_array('demo_life:cron_daily.php', $targets, true), 'Expected demo_life:cron_daily.php in list-crons');
    assert(!in_array('cron_escape.php', $targets, true), 'Expected symlink cron_escape.php excluded from list-crons');
} finally {
    DB::init(null, 'pre_');
    @unlink($outsideFile);
    @unlink($lifeRoot . '/source/include/cron/cron_escape.php');
    @unlink($lifeRoot . '/source/include/cron/cron_cleanup.php');
    @unlink($lifeRoot . '/source/plugin/demo_life/cron/cron_daily.php');
    @unlink($lifeRoot . '/source/plugin/demo_life/install.php');
    @unlink($lifeRoot . '/source/plugin/demo_life/upgrade.php');
    @unlink($lifeRoot . '/source/plugin/evil_life/install.php');
    @rmdir($lifeRoot . '/source/plugin/demo_life/cron');
    @rmdir($lifeRoot . '/source/plugin/demo_life');
    @rmdir($lifeRoot . '/source/plugin/evil_life');
    @rmdir($lifeRoot . '/source/plugin');
    @rmdir($lifeRoot . '/source/include/cron');
    @rmdir($lifeRoot . '/source/include');
    @rmdir($lifeRoot . '/source');
    @rmdir($lifeRoot);
}

// 13. Classic Discuz! X3.5 Template Parity (nested bare vars, array blocks, smcols, AJAX endpoints)
$compiledNested = TemplateCompiler::compileSource('$postno[$post[number]]');
assert(
    str_contains($compiledNested, '$postno[$post[\'number\']]'),
    'Expected bare nested array index to compile cleanly without Array[1] artifact: ' . $compiledNested
);
$compiledBlockArr = TemplateCompiler::compileSource('<!--{block srchhotkeywords[]}--><a>Hot</a><!--{/block}--><!--{block slist[forum]}--><li>F</li><!--{/block}-->');
assert(
    str_contains($compiledBlockArr, '$srchhotkeywords[] = (string) ob_get_clean();')
        && str_contains($compiledBlockArr, '$slist[\'forum\'] = (string) ob_get_clean();'),
    'Expected array-append and keyed {block} tags to compile cleanly'
);
$ajaxCheckPm = DiscuzShim::dispatch('route', [
    'auth' => ['userId' => 1, 'username' => 'admin', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'a1b2c3d4', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
    'request' => ['method' => 'GET', 'url' => '/home.php?mod=spacecp&ac=pm&op=checknewpm', 'script' => 'home', 'mod' => 'spacecp', 'query' => ['mod' => 'spacecp', 'ac' => 'pm', 'op' => 'checknewpm'], 'headers' => [], 'cookies' => []],
    'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
], new SideEffectCollector(), null);
assert($ajaxCheckPm['ok'] === true && $ajaxCheckPm['status'] === 200 && str_contains($ajaxCheckPm['contentType'], 'javascript'), 'Expected 200 JS from checknewpm');
assert(($_G['setting']['smcols'] ?? 0) === 8, 'Expected $_G[setting][smcols] hydrated to 8 for seditor.htm');

$ajaxPatch = DiscuzShim::dispatch('route', [
    'auth' => ['userId' => 1, 'username' => 'admin', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'a1b2c3d4', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
    'request' => ['method' => 'GET', 'url' => '/misc.php?mod=patch&action=checkpatch&inajax=1', 'script' => 'misc', 'mod' => 'patch', 'query' => ['mod' => 'patch', 'action' => 'checkpatch', 'inajax' => '1'], 'headers' => [], 'cookies' => []],
    'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => true],
], new SideEffectCollector(), null);
assert($ajaxPatch['ok'] === true && $ajaxPatch['status'] === 200 && str_contains($ajaxPatch['contentType'], 'xml'), 'Expected 200 XML from misc.php?mod=patch');

$scriptPatch = DiscuzShim::dispatch('route', [
    'auth' => ['userId' => 1, 'username' => 'admin', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'a1b2c3d4', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
    'request' => ['method' => 'GET', 'url' => '/misc.php?mod=patch&action=checkpatch', 'script' => 'misc', 'mod' => 'patch', 'query' => ['mod' => 'patch', 'action' => 'checkpatch'], 'headers' => [], 'cookies' => []],
    'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
], new SideEffectCollector(), null);
assert($scriptPatch['ok'] === true && $scriptPatch['status'] === 200 && str_contains($scriptPatch['contentType'], 'javascript'), 'Expected 200 JS from non-ajax misc.php?mod=patch');

$ajaxPostModal = DiscuzShim::dispatch('route', [
    'auth' => ['userId' => 1, 'username' => 'admin', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'a1b2c3d4', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
    'request' => ['method' => 'GET', 'url' => '/forum.php?mod=post&action=newthread&fid=2&inajax=1', 'script' => 'forum', 'mod' => 'post', 'query' => ['mod' => 'post', 'action' => 'newthread', 'fid' => '2', 'inajax' => '1'], 'headers' => [], 'cookies' => []],
    'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => true],
], new SideEffectCollector(), null);
assert($ajaxPostModal['ok'] === true && $ajaxPostModal['status'] === 200 && str_contains((string) $ajaxPostModal['body'], 'classicpostmodal'), 'Expected 200 XML modal with Classic posting form');

$diyHelpScript = DiscuzShim::dispatch('route', [
    'auth' => ['userId' => 1, 'username' => 'admin', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'a1b2c3d4', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
    'request' => ['method' => 'GET', 'url' => '/misc.php?mod=diyhelp&action=get&type=index', 'script' => 'misc', 'mod' => 'diyhelp', 'query' => ['mod' => 'diyhelp', 'action' => 'get', 'type' => 'index'], 'headers' => [], 'cookies' => []],
    'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
], new SideEffectCollector(), null);
assert($diyHelpScript['ok'] === true && str_contains($diyHelpScript['contentType'], 'javascript'), 'Expected 200 JS from non-ajax misc.php?mod=diyhelp');
assert(helper_access::check_module('guide') === true, 'Expected guide module enabled in helper_access');
$compiledEvalLang = TemplateCompiler::compileSource("<!--{eval \$_G['home_tpl_titles'] = array('{lang pm}');}-->\n\$lang['guide_'.\$view]");
assert(!str_contains($compiledEvalLang, '<?php echo lang') && str_contains($compiledEvalLang, "\$lang['guide_'.\$view] ?? ''"), 'Expected {eval} with nested {lang} and concat subscript to compile cleanly: ' . $compiledEvalLang);

// 14. Third-party Classic Discuz! Theme Loading (`ClassicStyleLoader` + `tplDir` fallback + X3.1 shims)
$themeRoot = sys_get_temp_dir() . '/moiradi_theme_test_' . bin2hex(random_bytes(4));
mkdir($themeRoot . '/template/default/common', 0755, true);
mkdir($themeRoot . '/template/custom_anime/common', 0755, true);
mkdir($themeRoot . '/template/custom_anime/forum', 0755, true);
mkdir($themeRoot . '/template/custom_anime/img/common', 0755, true);
mkdir($themeRoot . '/template/custom_anime/img/extend', 0755, true);
file_put_contents($themeRoot . '/template/custom_anime/img/extend/logo.gif', 'GIF89a');
file_put_contents($themeRoot . '/template/custom_anime/img/extend/t9_bg.gif', 'GIF89a');
file_put_contents($themeRoot . '/template/default/common/common.css', "@font-face { font-family: \"dzicon\"; src: url('{IMGDIR}/dzicon.woff2') format('woff2'); }\nbody { {BGCODE}; }\na { color: {LINK}; }\n.xi2 { color: {HIGHLIGHTLINK}; }\n.ct2_a { background-image: linear-gradient(0deg, {SIDEBGCOLOR}, {SIDEBGCOLOR}); }\n");
file_put_contents($themeRoot . '/template/default/common/module.css', "/** forum::index **/\n.fl_base { border-color: {COMMONBORDER}; }\n/** end **/\n/** portal::index **/\n.portal_only { color: red; }\n/** end **/\n");
file_put_contents($themeRoot . '/template/custom_anime/common/extend_common.css', ".t9_nav { border-bottom: 3px solid {HIGHLIGHTLINK}; }\n/* </style> escape test */\n.t9_safe { content: '</style><script>alert(1)</script>'; }\n");
file_put_contents($themeRoot . '/template/custom_anime/common/extend_module.css', "/** forum::index **/\n.fl .bm_h { background: url({STYLEIMGDIR}/t9_bg.gif); }\n/** end **/\n/** portal::index **/\n.portal_ext { display: none; }\n/** end **/\n");
$gbkXml = mb_convert_encoding(
    '<?xml version="1.0" encoding="ISO-8859-1"?><root><item id="Data"><item id="style">'
    . '<item id="highlightlink"><![CDATA[#CC0000]]></item>'
    . '<item id="menubgcolor"><![CDATA[#FFF]]></item>'
    . '<item id="menuhoverbgcolor"><![CDATA[#CC0000]]></item>'
    . '<item id="link"><![CDATA[#333333]]></item>'
    . '<item id="bgcolor"><![CDATA[#FFFFFF t9_bg.gif repeat-x 0 0]]></item>'
    . '<item id="sidebgcolor"><![CDATA[#FFF side.gif repeat-y 0 0]]></item>'
    . '<item id="imgdir"><![CDATA[./template/custom_anime/img/common]]></item>'
    . '<item id="styleimgdir"><![CDATA[./template/custom_anime/img/extend]]></item>'
    . '<item id="boardimg"><![CDATA[logo.gif]]></item>'
    . '</item></item></root>',
    'GBK',
    'UTF-8'
);
file_put_contents($themeRoot . '/template/custom_anime/discuz_style_custom.xml', $gbkXml);
file_put_contents($themeRoot . '/template/default/common/fallback_part.htm', '<span class="fallback-part">{IMGDIR}</span>');
file_put_contents(
    $themeRoot . '/template/custom_anime/forum/discuz.htm',
    '<!--{csstemplate}--><div class="custom-anime">{$_G[\'style\'][\'boardlogo\']}<!--{subtemplate common/fallback_part}--><!--{eval helper_manyou::checkupdate(); userappprompt();}--></div>'
);

try {
    // Path traversal falls back to template/default
    assert(ClassicStyleLoader::normalizeTplDir('template/../etc', $themeRoot) === 'template/default', 'Expected traversal tplDir rejected');
    assert(ClassicStyleLoader::normalizeTplDir('template/custom_anime', $themeRoot) === 'template/custom_anime', 'Expected valid tplDir accepted');

    // Loads GBK style XML & compiles CSS tokens cleanly
    $loadedAnimeStyle = ClassicStyleLoader::loadStyle($themeRoot, 'template/custom_anime', 'AnimeSite');
    assert($loadedAnimeStyle['highlightlink'] === '#CC0000', 'Expected highlightlink loaded from GBK XML');
    assert($loadedAnimeStyle['imgdir'] === '/template/custom_anime/img/common', 'Expected imgdir normalized');
    assert($loadedAnimeStyle['styleimgdir'] === '/template/custom_anime/img/extend', 'Expected styleimgdir normalized');
    assert(str_contains((string) $loadedAnimeStyle['boardlogo'], '/template/custom_anime/img/extend/logo.gif'), 'Expected boardlogo resolved to extend/logo.gif');
    assert(str_contains((string) $loadedAnimeStyle['searchlogo'], '/template/custom_anime/img/extend/logo.gif'), 'Expected searchlogo resolved to extend/logo.gif');

    // Dispatches render-template with custom tplDir, fallback subtemplate, compiled CSS, and X3.1 shims
    $themeRes = DiscuzShim::dispatch('render-template', [
        'auth' => ['userId' => 1, 'username' => 'admin', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'a1b2c3d4', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
        'request' => ['method' => 'GET', 'url' => '/forum.php?tpl=custom_anime', 'script' => 'forum', 'mod' => 'index', 'query' => ['tpl' => 'custom_anime'], 'headers' => [], 'cookies' => []],
        'style' => ['styleId' => 1, 'tplDir' => 'template/custom_anime', 'isMobile' => false, 'isAjax' => false],
        'viewModel' => ['template' => 'forum/discuz'],
    ], new SideEffectCollector(), $themeRoot);
    assert($themeRes['ok'] === true && $themeRes['status'] === 200, 'Expected 200 rendering custom_anime theme');
    $themeHtml = (string) ($themeRes['body'] ?? '');
    assert(str_contains($themeHtml, '<style id="moiradi-classic-theme"'), 'Expected compiled inline theme CSS');
    assert(str_contains($themeHtml, "url('/template/custom_anime/img/extend/t9_bg.gif')"), 'Expected BGCODE resolved to extend/t9_bg.gif');
    assert(str_contains($themeHtml, "url('/static/image/common/dzicon.woff2')"), 'Expected missing theme dzicon.woff2 to fall back to /static/image/common');
    assert(str_contains($themeHtml, '#scbar_btn, #scform_submit, .pgsbtn { background: #CC0000; color: #FFF; }'), 'Expected white-navbar button accent override');
    assert(str_contains($themeHtml, 'border-bottom: 3px solid #CC0000'), 'Expected {HIGHLIGHTLINK} substituted in extend_common.css');
    assert(str_contains($themeHtml, 'linear-gradient(0deg, #FFF, #FFF)'), 'Expected {SIDEBGCOLOR} color-only substitution');
    assert(str_contains($themeHtml, '.fl_base') && !str_contains($themeHtml, '.portal_only') && !str_contains($themeHtml, '.portal_ext'), 'Expected only matching forum::index module CSS');
    assert(str_contains($themeHtml, '.ct2 .mn { width: calc(100% - 230px); }'), 'Expected fluid X3.5->X3.1 column width compatibility rules when inheriting default common.css');
    assert(strpos($themeHtml, '.ct2 .mn { width: calc(100% - 230px); }') < strpos($themeHtml, 'border-bottom: 3px solid #CC0000'), 'Expected fluid column rules to precede theme extend_common.css so theme overrides still win');
    assert(!str_contains($themeHtml, '</style><script>'), 'Expected </style escaped inside compiled CSS');
    assert(str_contains($themeHtml, '<span class="fallback-part">/template/custom_anime/img/common</span>'), 'Expected un-overridden subtemplate to fall back to template/default with active {IMGDIR}');

    // Plugin extend_common.css & extend_module.css compilation for both third-party themes and template/default
    mkdir($themeRoot . '/source/plugin/demo_css_plug/template', 0755, true);
    file_put_contents($themeRoot . '/source/plugin/demo_css_plug/template/extend_common.css', '.plug_common_badge { color: {HIGHLIGHTLINK}; }');
    file_put_contents(
        $themeRoot . '/source/plugin/demo_css_plug/template/extend_module.css',
        "/** forum::viewthread **/\n.plug_vt_smile { margin: 4px; }\n/** end **/\n/** portal::index **/\n.plug_portal_only { display: none; }\n/** end **/"
    );
    $prevEnabledCss = getenv('MOIRADI_ENABLED_LEGACY_PLUGINS');
    putenv('MOIRADI_ENABLED_LEGACY_PLUGINS=demo_css_plug');
    try {
        $plugThemeCss = ClassicStyleLoader::compileThemeCss($themeRoot, 'template/custom_anime', $loadedAnimeStyle, 'forum', 'viewthread');
        assert(str_contains($plugThemeCss, '.plug_common_badge { color: #CC0000; }'), 'Expected plugin extend_common.css compiled into third-party theme CSS');
        assert(str_contains($plugThemeCss, '.plug_vt_smile') && !str_contains($plugThemeCss, '.plug_portal_only'), 'Expected only matching plugin extend_module.css sections compiled');
        $defaultTags = ClassicStyleLoader::renderStyleTags($themeRoot, 'template/default', ClassicStyleLoader::loadStyle($themeRoot, 'template/default'), 'forum', 'viewthread');
        assert(str_contains($defaultTags, '<style id="moiradi-classic-plugin-css"') && str_contains($defaultTags, '.plug_vt_smile') && !str_contains($defaultTags, '.plug_portal_only'), 'Expected plugin CSS style tag emitted on template/default');
    } finally {
        putenv($prevEnabledCss === false ? 'MOIRADI_ENABLED_LEGACY_PLUGINS' : 'MOIRADI_ENABLED_LEGACY_PLUGINS=' . $prevEnabledCss);
    }

    // Discuz! template() AJAX header/footer rewrite (common/header -> common/header_ajax when inajax=1)
    file_put_contents($themeRoot . '/template/default/common/header.htm', '<header>FULL</header>');
    file_put_contents($themeRoot . '/template/default/common/header_ajax.htm', '<root><![CDATA[');
    $prevRootAjax = $GLOBALS['__MOIRADI_LEGACY_ROOT'] ?? null;
    $prevGAjax = $GLOBALS['_G'] ?? null;
    $GLOBALS['__MOIRADI_LEGACY_ROOT'] = $themeRoot;
    $GLOBALS['_G'] = ['inajax' => 1, 'style' => ['tpldir' => 'template/default']];
    assert(str_ends_with(template('common/header', 0, '', 1), '/common/header_ajax.htm'), 'Expected template(common/header) to resolve header_ajax.htm when inajax=1');
    $GLOBALS['_G']['inajax'] = 0;
    assert(str_ends_with(template('common/header', 0, '', 1), '/common/header.htm'), 'Expected template(common/header) to resolve header.htm when inajax=0');
    $GLOBALS['__MOIRADI_LEGACY_ROOT'] = $prevRootAjax;
    $GLOBALS['_G'] = $prevGAjax;

    // XML-less third-party theme with conventional images/ folder & full common/common.css override
    mkdir($themeRoot . '/template/minimal_xml_less/common', 0755, true);
    mkdir($themeRoot . '/template/minimal_xml_less/images', 0755, true);
    file_put_contents($themeRoot . '/template/minimal_xml_less/images/logo.png', 'PNG');
    file_put_contents($themeRoot . '/template/minimal_xml_less/common/common.css', '.custom_base { background: url({STYLEIMGDIR}/logo.png); }');
    $xmlLessStyle = ClassicStyleLoader::loadStyle($themeRoot, 'template/minimal_xml_less', 'XmlLessSite');
    assert($xmlLessStyle['styleimgdir'] === '/template/minimal_xml_less/images', 'Expected XML-less theme to auto-detect images/ as styleimgdir');
    assert(str_contains((string) $xmlLessStyle['boardlogo'], '/template/minimal_xml_less/images/logo.png'), 'Expected XML-less theme to resolve images/logo.png');
    $xmlLessCss = ClassicStyleLoader::compileThemeCss($themeRoot, 'template/minimal_xml_less', $xmlLessStyle, 'forum', 'index');
    assert(str_contains($xmlLessCss, '.custom_base') && str_contains($xmlLessCss, '/template/minimal_xml_less/images/logo.png'), 'Expected theme-supplied common/common.css to replace default base CSS');
    assert(!str_contains($xmlLessCss, '.ct2 .mn { width: calc(100% - 230px); }'), 'Expected themes supplying their own common/common.css not to receive default X3.5 fluid override');
} finally {
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($themeRoot, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
    foreach ($it as $entry) {
        $entry->isDir() ? @rmdir($entry->getPathname()) : @unlink($entry->getPathname());
    }
    @rmdir($themeRoot);
}

// 15. General Discuz! Plugin Runtime (non-standard *.class.php hooks, .php templates, libfile subdirs, numeric credits, loadcache('plugin'))
$plugRoot = sys_get_temp_dir() . '/moiradi_plug_test_' . bin2hex(random_bytes(4));
mkdir($plugRoot . '/source/plugin/demo_checkin/class', 0755, true);
mkdir($plugRoot . '/source/plugin/demo_checkin/template', 0755, true);
file_put_contents($plugRoot . '/source/plugin/demo_checkin/class/class_demo_event.php', '<?php final class demo_event_helper { public static function tag(): string { return "event-ok"; } }');
file_put_contents($plugRoot . '/source/plugin/demo_checkin/functions.php', <<<'PHP'
<?php
global $demo_shared_state;
$demo_shared_state = ['ready' => 'yes'];
PHP);
file_put_contents($plugRoot . '/source/plugin/demo_checkin/hook.class.php', <<<'PHP'
<?php
include_once __DIR__ . '/functions.php';
class plugin_demo_checkin {
    public function global_usernav_extra1(): string {
        loadcache('plugin');
        $label = (string) ($GLOBALS['_G']['cache']['plugin']['demo_checkin']['label'] ?? 'missing');
        return '<a href="plugin.php?id=demo_checkin">' . $label . '</a>';
    }
}
PHP);
file_put_contents($plugRoot . '/source/plugin/demo_checkin/template/page.php', "<?php if(!defined('IN_DISCUZ')) exit('Access Denied');?>\n<div class=\"demo-tpl\">{\$msg}|<!--{echo demo_event_helper::tag()}--></div>");
file_put_contents($plugRoot . '/source/plugin/demo_checkin/demo_checkin.inc.php', <<<'PHP'
<?php
if (!defined('IN_DISCUZ')) exit('Access Denied');
include_once __DIR__ . '/functions.php';
include_once libfile('class/demo_event', 'plugin/demo_checkin');
loadcache('plugin');
assert(($demo_shared_state['ready'] ?? '') === 'yes', 'Expected include_once global from hook.class.php visible in .inc.php');
assert(($_G['cache']['plugin']['demo_checkin']['label'] ?? '') === 'DailySign', 'Expected loadcache() mutation visible via $_G reference');
updatemembercount((int) $_G['uid'], [1 => 7], true, 'CHECKIN', 0, '', '', 'Daily sign');
$msg = currentlang() . ':' . (checkmobile() ? 'm' : 'pc') . ':' . getcookie('demo_k') . ':' . memory('check');
assert(!discuz_process::islocked('demo_lock', 5), 'Expected first lock acquisition to succeed');
assert(discuz_process::islocked('demo_lock', 5), 'Expected second lock check while locked to return true');
discuz_process::unlock('demo_lock');
C::t('common_member')->clear_cache((int) $_G['uid']);
include template('demo_checkin:page');
PHP);

$plugPdo = new PDO('sqlite::memory:');
$plugPdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$plugPdo->exec('CREATE TABLE pre_common_plugin (pluginid INTEGER PRIMARY KEY, available INTEGER, identifier TEXT)');
$plugPdo->exec('CREATE TABLE pre_common_pluginvar (pluginid INTEGER, variable TEXT, value TEXT)');
$plugPdo->exec("INSERT INTO pre_common_plugin VALUES (1, 1, 'demo_checkin')");
$plugPdo->exec("INSERT INTO pre_common_pluginvar VALUES (1, 'label', 'DailySign')");
DB::init($plugPdo, 'pre_');

try {
    $hooks = LegacyPluginRunner::invokeHooks($plugRoot, 'forum', 'index', false, [], null, ['demo_checkin']);
    assert(str_contains((string) ($hooks['global_usernav_extra1'] ?? ''), 'DailySign'), 'Expected hook.class.php discovered and loadcache(plugin) hydrated from DB');

    $plugCollector = new SideEffectCollector();
    $plugRes = DiscuzShim::dispatch('run-plugin', [
        'auth' => ['userId' => 1, 'username' => 'admin', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'a1b2c3d4', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
        'request' => ['method' => 'GET', 'url' => '/plugin.php?id=demo_checkin', 'script' => 'plugin', 'mod' => 'index', 'query' => ['id' => 'demo_checkin'], 'headers' => [], 'cookies' => ['demo_k' => 'v1']],
        'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
    ], $plugCollector, $plugRoot);
    assert($plugRes['ok'] === true && $plugRes['status'] === 200, 'Expected 200 from demo_checkin plugin.php');
    assert(str_contains((string) $plugRes['body'], '<div class="demo-tpl">SC_UTF8:pc:v1:redis|event-ok</div>'), 'Expected .php plugin template + libfile + shims output: ' . ($plugRes['body'] ?? ''));
    assert(count($plugRes['sideEffects']['creditAdjustments']) === 1 && $plugRes['sideEffects']['creditAdjustments'][0]['currencyCode'] === 'points' && $plugRes['sideEffects']['creditAdjustments'][0]['delta'] === 7, 'Expected numeric credit key 1 mapped to points');

    // Plugin XML language loading, authcode(), dexit(), dgmdate() timeoffset, and spacecpPluginId
    file_put_contents($plugRoot . '/source/plugin/demo_checkin/discuz_plugin_demo_checkin.xml', <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<root><item id="Data"><item id="language">
<item id="scriptlang"><item id="hello"><![CDATA[你好 {name}]]></item></item>
<item id="templatelang"><item id="title"><![CDATA[插件标题]]></item></item>
</item></item></root>
XML);
    $GLOBALS['__MOIRADI_LEGACY_ROOT'] = $plugRoot;
    $GLOBALS['__MOIRADI_LANG'] = [];
    assert(lang('plugin/demo_checkin', 'hello', ['name' => 'Alice']) === '你好 Alice', 'Expected plugin XML scriptlang interpolation');
    assert(lang('plugin/demo_checkin', 'title') === '插件标题', 'Expected plugin XML templatelang lookup');

    $enc = authcode("secret\t0\tanswer", 'ENCODE', 'test-key');
    assert($enc !== '' && authcode($enc, 'DECODE', 'test-key') === "secret\t0\tanswer", 'Expected authcode encode/decode round-trip');
    assert(dgmdate(0, 'H:i', 8) === '08:00', 'Expected dgmdate() to honor numeric timeoffset');

    file_put_contents($plugRoot . '/source/plugin/demo_checkin/exit_test.inc.php', '<?php echo "<p>before-dexit</p>"; dexit(); echo "<p>unreachable</p>";');
    $exitRes = DiscuzShim::dispatch('run-plugin', [
        'auth' => ['userId' => 1, 'username' => 'admin', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'a1b2c3d4', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
        'request' => ['method' => 'GET', 'url' => '/plugin.php?id=demo_checkin:exit_test', 'script' => 'plugin', 'mod' => 'index', 'query' => ['id' => 'demo_checkin:exit_test'], 'headers' => [], 'cookies' => []],
        'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
    ], new SideEffectCollector(), $plugRoot);
    assert($exitRes['ok'] === true && $exitRes['status'] === 200 && $exitRes['body'] === '<p>before-dexit</p>', 'Expected dexit() to return buffered output cleanly');

    // Discuz! `_init_input()` merges POST fields into `$_GET`, and `dsetcookie()` tolerates null values
    file_put_contents($plugRoot . '/source/plugin/demo_checkin/post_merge.inc.php', '<?php dsetcookie("null_test", null, 60); echo "got:" . (string) ($_GET["usernamenew"] ?? "");');
    $postMergeRes = DiscuzShim::dispatch('run-plugin', [
        'auth' => ['userId' => 1, 'username' => 'admin', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'a1b2c3d4', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
        'request' => [
            'method' => 'POST',
            'url' => '/plugin.php?id=demo_checkin:post_merge',
            'script' => 'plugin',
            'mod' => 'index',
            'query' => ['id' => 'demo_checkin:post_merge'],
            'headers' => ['content-type' => 'application/x-www-form-urlencoded'],
            'cookies' => [],
            'body' => 'usernamenew=alice&commentnew=Alt',
        ],
        'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
    ], new SideEffectCollector(), $plugRoot);
    assert($postMergeRes['ok'] === true && $postMergeRes['body'] === 'got:alice', 'Expected POST fields merged into $_GET and null-safe dsetcookie');

    // SITEURL computed from validated Host header, HTTP_REFERER hydrated for dreferer(), regname='register',
    // forum/ajax checkpostrule returns 200 XML, null-safe multi(), and rssforumperm() template rewrite
    $hydratedHostG = DiscuzShim::hydrateGlobals([
        'auth' => ['userId' => 1, 'username' => 'admin', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'a1b2c3d4', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
        'request' => [
            'method' => 'GET',
            'url' => '/plugin.php?id=demo_checkin',
            'script' => 'plugin',
            'mod' => 'index',
            'query' => [],
            'headers' => ['host' => 'localhost:3100', 'referer' => 'http://localhost:3100/plugin.php?id=demo_checkin'],
            'cookies' => ['dz_invisible' => '1'],
        ],
        'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => false],
    ], new SideEffectCollector(), $plugRoot);
    assert($hydratedHostG['siteurl'] === 'http://localhost:3100/', 'Expected full siteurl from validated Host header');
    assert($hydratedHostG['setting']['regname'] === 'register', 'Expected regname=register in setting');
    assert(($hydratedHostG['session']['invisible'] ?? 0) === 1, 'Expected dz_invisible cookie hydrated into session.invisible');
    assert(dreferer('/') === '/plugin.php?id=demo_checkin', 'Expected dreferer() to preserve hydrated HTTP_REFERER path');

    $ajaxRuleRes = DiscuzShim::dispatch('render-template', [
        'auth' => ['userId' => 1, 'username' => 'admin', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'a1b2c3d4', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
        'request' => ['method' => 'GET', 'url' => '/forum.php?mod=ajax&action=checkpostrule&inajax=yes', 'script' => 'forum', 'mod' => 'ajax', 'query' => ['action' => 'checkpostrule'], 'headers' => [], 'cookies' => []],
        'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => true],
    ], new SideEffectCollector(), $plugRoot);
    assert($ajaxRuleRes['ok'] === true && $ajaxRuleRes['status'] === 200 && str_contains((string) $ajaxRuleRes['body'], '<root><![CDATA[]]></root>'), 'Expected 200 XML for forum/ajax checkpostrule');

    assert(multi(null, 20, 1, 'plugin.php?id=demo') === '', 'Expected multi() to accept null num without TypeError');
    assert(dstrlen(null) === 0 && strexists(null, 'a') === false && dimplode(null) === '0', 'Expected PHP 5-7 null-safe shim helpers');
    assert(getuserbyuid(null) === [] && getcookie(null) === '' && authcode(null, 'DECODE') === '' && censormod(null) === false, 'Expected widened mixed signatures on hot Discuz shims');
    assert(str_ends_with(libfile('function/cache'), '/libfile_noop.php') && str_ends_with(libfile('function/plugin'), '/libfile_noop.php'), 'Expected libfile(function/cache|plugin) to resolve to safe no-op stub');
    $compiledOptHelpers = TemplateCompiler::compileSource('<!--{if rssforumperm($_G[forum]) && allowverify() && ckfollow(1)}--><!--{eval showstars(3); $bg = getreplybg(); $cl = makecreditlog(array());}--><!--{/if}-->');
    foreach (['moiradi_rssforumperm(', 'moiradi_allowverify(', 'moiradi_ckfollow(', 'moiradi_showstars(', 'moiradi_getreplybg(', 'moiradi_makecreditlog('] as $wrapped) {
        assert(str_contains($compiledOptHelpers, $wrapped), 'Expected optional-library helper wrapped as ' . $wrapped);
    }
    assert(moiradi_rssforumperm([]) === true && moiradi_getreplybg('') === '' && moiradi_allowverify() === false && moiradi_ckfollow(1) === false, 'Expected moiradi_* template wrappers to return safe defaults');

    // Generalized `libfile('function/member')` shim: userlogin() + setloginstatus() emits Ring-0 `sessionLogin` side effect,
    // and AJAX showmessage() returns valid Discuz! XML `<root><![CDATA[...]]></root>` (stripping Location header).
    assert(str_ends_with(libfile('function/member'), '/libfile_member.php'), 'Expected libfile(function/member) to resolve to libfile_member.php');
    file_put_contents($plugRoot . '/source/plugin/demo_checkin/switch_test.inc.php', <<<'PHP'
<?php
require_once libfile('function/member');
loaducenter();
$perm = logincheck('alice');
$res = userlogin('alice', 'AlicePass123!', '', '', 'username', '127.0.0.1');
if ($res['status'] > 0) {
    setloginstatus($res['member'], 2592000);
    C::t('common_member_status')->update($_G['uid'], ['lastvisit' => TIMESTAMP], 'UNBUFFERED');
    showmessage('demo_checkin:hello', '/forum.php', ['name' => $_G['username']], ['locationtime' => 2]);
}
PHP);
    $plugPdo->exec('DROP TABLE IF EXISTS pre_common_member');
    $plugPdo->exec('CREATE TABLE pre_common_member (uid INTEGER PRIMARY KEY, username TEXT, groupid INTEGER, adminid INTEGER)');
    $plugPdo->exec('CREATE TABLE IF NOT EXISTS pre_common_member_status (uid INTEGER PRIMARY KEY, lastvisit INTEGER)');
    $plugPdo->exec("INSERT OR REPLACE INTO pre_common_member (uid, username, groupid, adminid) VALUES (2, 'alice', 4, 0)");
    $plugPdo->exec('INSERT OR REPLACE INTO pre_common_member_status (uid, lastvisit) VALUES (2, 0)');
    $switchCollector = new SideEffectCollector();
    $switchRes = DiscuzShim::dispatch('run-plugin', [
        'auth' => ['userId' => 1, 'username' => 'admin', 'primaryRoleId' => 1, 'adminRole' => 1, 'formhash' => 'a1b2c3d4', 'sessionId' => 's1', 'clientIp' => '127.0.0.1'],
        'request' => ['method' => 'GET', 'url' => '/plugin.php?id=demo_checkin:switch_test&inajax=1', 'script' => 'plugin', 'mod' => 'index', 'query' => ['id' => 'demo_checkin:switch_test', 'inajax' => '1'], 'headers' => [], 'cookies' => []],
        'style' => ['styleId' => 1, 'isMobile' => false, 'isAjax' => true],
    ], $switchCollector, $plugRoot);
    assert($switchRes['ok'] === true && $switchRes['status'] === 200, 'Expected 200 from AJAX switch_test');
    assert(str_contains((string) $switchRes['contentType'], 'text/xml'), 'Expected text/xml contentType for AJAX showmessage');
    assert(str_contains((string) $switchRes['body'], '<root><![CDATA[') && str_contains((string) $switchRes['body'], '你好 alice'), 'Expected Discuz XML body with interpolated target username, got: ' . (string) ($switchRes['body'] ?? ''));
    assert(!isset(((array) $switchRes['headers'])['location']), 'Expected Location header stripped on AJAX showmessage XML');
    assert(($switchRes['sideEffects']['sessionLogin']['username'] ?? '') === 'alice' && ($switchRes['sideEffects']['sessionLogin']['password'] ?? '') === 'AlicePass123!', 'Expected sessionLogin side effect emitted for Ring-0 verification');
    assert(!defined('IN_MOBILE'), 'Expected IN_MOBILE to stay undefined on desktop requests');
} finally {
    DB::init(null, 'pre_');
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($plugRoot, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
    foreach ($it as $entry) {
        $entry->isDir() ? @rmdir($entry->getPathname()) : @unlink($entry->getPathname());
    }
    @rmdir($plugRoot);
}

echo "All PHP shim tests passed!\n";
