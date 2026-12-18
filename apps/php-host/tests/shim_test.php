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

echo "All PHP shim tests passed!\n";
