import { execFile, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MoiradiKernel } from '@moiradi/kernel';
import {
  BRIDGE_HEADER_MODE,
  BRIDGE_HEADER_SIGNATURE,
  BRIDGE_HEADER_TIMESTAMP,
  BridgeResponseSchema,
  type ContextEnvelope,
  PhpHostClient,
  registerLegacyPhpSlotBridge,
  signBridgeRequest,
} from '@moiradi/plugin-php-compat';
import { definePlugin } from '@moiradi/plugin-sdk';
import { describe, expect, it } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const phpHostDir = path.resolve(__dirname, '../../php-host');

function isPhpAvailable(): boolean {
  try {
    execFileSync('php', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function runPhpBridgeCli(input: {
  readonly secret: string;
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly legacyRoot?: string;
}): Promise<{
  readonly auth: { readonly valid: boolean; readonly status?: number; readonly code?: string };
  readonly response?: unknown;
}> {
  const phpCode = `
    require_once ${JSON.stringify(path.join(phpHostDir, 'lib/BridgeAuth.php'))};
    require_once ${JSON.stringify(path.join(phpHostDir, 'lib/SideEffectCollector.php'))};
    require_once ${JSON.stringify(path.join(phpHostDir, 'shim/DiscuzShim.php'))};
    $payload = json_decode(stream_get_contents(STDIN), true);
    $server = [
      'HTTP_X_MOIRADI_SIGNATURE' => (string) ($payload['headers']['${BRIDGE_HEADER_SIGNATURE}'] ?? ''),
      'HTTP_X_MOIRADI_TIMESTAMP' => (string) ($payload['headers']['${BRIDGE_HEADER_TIMESTAMP}'] ?? ''),
      'HTTP_X_MOIRADI_MODE' => (string) ($payload['headers']['${BRIDGE_HEADER_MODE}'] ?? ''),
    ];
    $auth = BridgeAuth::verify($server, (string) $payload['rawBody'], (string) $payload['secret']);
    $out = ['auth' => $auth];
    if ($auth['valid']) {
      $collector = new SideEffectCollector();
      $decoded = json_decode((string) $payload['rawBody'], true);
      $legacyRoot = isset($payload['legacyRoot']) && is_string($payload['legacyRoot']) ? $payload['legacyRoot'] : null;
      $out['response'] = DiscuzShim::dispatch((string) $auth['mode'], $decoded, $collector, $legacyRoot);
    }
    echo json_encode($out);
  `;
  const child = execFile('php', ['-c', path.join(phpHostDir, 'php.ini'), '-r', phpCode]);
  const stdoutPromise = new Promise<string>((resolve, reject) => {
    let out = '';
    let err = '';
    child.stdout?.on('data', (chunk) => {
      out += String(chunk);
    });
    child.stderr?.on('data', (chunk) => {
      err += String(chunk);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`php exited with ${code}: ${err}`));
      } else {
        resolve(out);
      }
    });
  });
  child.stdin?.end(JSON.stringify(input));
  const raw = await stdoutPromise;
  return JSON.parse(raw) as {
    readonly auth: { readonly valid: boolean; readonly status?: number; readonly code?: string };
    readonly response?: unknown;
  };
}

describe('Node <-> PHP Bridge Cross-Language HMAC & Envelope Interop (Unit 8.1)', () => {
  const hasPhp = isPhpAvailable();

  it.skipIf(!hasPhp)(
    'verifies Node-signed HMAC-SHA256 envelopes in PHP BridgeAuth and parses PHP response via BridgeResponseSchema',
    async () => {
      const secret = 'cross-lang-unit-8-1-secret';
      const envelope: ContextEnvelope = {
        mode: 'invoke-hooks',
        auth: {
          userId: 7,
          username: 'alice',
          primaryRoleId: 1,
          adminRole: 1,
          roleSlugs: ['admin', 'member'],
          formhash: 'a1b2c3d4',
          sessionId: 'sid-123',
          clientIp: '127.0.0.1',
        },
        request: {
          method: 'GET',
          url: '/forum.php',
          script: 'forum',
          mod: 'index',
          query: {},
          headers: {},
          cookies: {},
        },
        style: {
          styleId: 1,
          isMobile: false,
          isAjax: false,
        },
        tsPluginHooks: {
          global_header: '<a href="/p/checkin">Check in</a>',
        },
      };

      const rawBody = JSON.stringify(envelope);
      const headers = signBridgeRequest(envelope.mode, rawBody, secret);

      const result = await runPhpBridgeCli({ secret, rawBody, headers });
      expect(result.auth.valid).toBe(true);

      const parsed = BridgeResponseSchema.parse(result.response);
      expect(parsed.ok).toBe(true);
      expect(parsed.status).toBe(200);
      const { global_header } = parsed.pluginHooks ?? {};
      expect(global_header).toContain('/p/checkin');
      expect(parsed.sideEffects.creditAdjustments).toEqual([]);
      expect(parsed.sideEffects.notifications).toEqual([]);

      // Tampered body must be rejected with 403 FORBIDDEN by PHP BridgeAuth
      const tampered = await runPhpBridgeCli({
        secret,
        rawBody: `${rawBody} `,
        headers,
      });
      expect(tampered.auth.valid).toBe(false);
      expect(tampered.auth.status).toBe(403);
      expect(tampered.auth.code).toBe('FORBIDDEN');

      // Wrong secret must be rejected with 403
      const wrongSecret = await runPhpBridgeCli({
        secret: 'wrong-secret',
        rawBody,
        headers,
      });
      expect(wrongSecret.auth.valid).toBe(false);
      expect(wrongSecret.auth.status).toBe(403);
    },
  );

  it.skipIf(!hasPhp)(
    'executes a real legacy Discuz! PHP plugin hook via invoke-hooks and sanitizes it into Native React slots (Unit 8.4)',
    async () => {
      const secret = 'cross-lang-unit-8-4-secret';
      const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'moiradi-php-slot-'));
      await mkdir(path.join(tmpRoot, 'source/plugin/zqlj_demo'), { recursive: true });
      await writeFile(
        path.join(tmpRoot, 'source/plugin/zqlj_demo/zqlj_demo.class.php'),
        `<?php
          class plugin_zqlj_demo {
            public function global_header(): string {
              return '<a href="plugin.php?id=zqlj_demo" target="_balnk"><strong>打卡签到</strong></a><script>alert(1)</script>';
            }
          }`,
      );

      try {
        const cliPhpClient: Pick<PhpHostClient, 'invoke'> = {
          async invoke(env: ContextEnvelope) {
            const rawBody = JSON.stringify(env);
            const headers = signBridgeRequest(env.mode, rawBody, secret);
            const res = await runPhpBridgeCli({ secret, rawBody, headers, legacyRoot: tmpRoot });
            return BridgeResponseSchema.parse(res.response);
          },
        };

        const kernel = new MoiradiKernel();
        kernel.registerPlugin(
          definePlugin({
            manifest: { id: '@test/php-bridge', name: 'PHP Bridge', version: '0.1.0' },
            register(ctx) {
              registerLegacyPhpSlotBridge(ctx, {
                phpHostClient: cliPhpClient,
                enabledSlots: ['header.actions'],
              });
            },
          }),
        );
        await kernel.start();

        const nodes = await kernel.resolveSlotNodes('header.actions', {
          userId: 7,
          username: 'alice',
          roleSlugs: ['member'],
          locale: 'zh-CN',
        });
        expect(nodes).toHaveLength(1);
        expect(nodes[0]?.kind).toBe('html');
        if (nodes[0]?.kind === 'html') {
          expect(nodes[0].html).toContain('href="/plugin.php?id=zqlj_demo"');
          expect(nodes[0].html).toContain('target="_blank"');
          expect(nodes[0].html).toContain('打卡签到');
          expect(nodes[0].html).not.toContain('<script>');
        }
      } finally {
        await rm(tmpRoot, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(!hasPhp)(
    'runs confined lifecycle/cron via PhpHostClient under hardened php.ini and blocks OS exec (Unit 8.5)',
    async () => {
      const secret = 'cross-lang-unit-8-5-secret';
      const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'moiradi-php-cron-'));
      await mkdir(path.join(tmpRoot, 'source/plugin/safe_plug/cron'), { recursive: true });
      await mkdir(path.join(tmpRoot, 'source/plugin/rce_plug/cron'), { recursive: true });
      await writeFile(
        path.join(tmpRoot, 'source/plugin/safe_plug/install.php'),
        `<?php
          if (!defined('IN_DISCUZ')) exit('Access Denied');
          echo 'installed-ok';
          $finish = true;`,
      );
      await writeFile(
        path.join(tmpRoot, 'source/plugin/safe_plug/cron/cron_ping.php'),
        `<?php
          updatemembercount(42, ['extcredits2' => 10], false, 'CRON', 0, '', 'Ping reward');
          echo 'pong';`,
      );
      await writeFile(
        path.join(tmpRoot, 'source/plugin/rce_plug/cron/cron_exec.php'),
        `<?php
          echo shell_exec('id');`,
      );
      await writeFile(
        path.join(tmpRoot, 'source/plugin/rce_plug/cron/cron_ffi.php'),
        `<?php
          $ffi = FFI::cdef('int getpid(void);');
          echo $ffi->getpid();`,
      );
      await writeFile(
        path.join(tmpRoot, 'source/plugin/rce_plug/cron/cron_phar.php'),
        `<?php
          if (in_array('phar', stream_get_wrappers(), true)) {
            echo 'PHAR_ACTIVE';
          } else {
            throw new RuntimeException('PHAR_DISABLED');
          }`,
      );

      try {
        const client = new PhpHostClient({
          baseUrl: 'http://127.0.0.1:9',
          secret,
          transport: async (rawBody, headers) => {
            const res = await runPhpBridgeCli({ secret, rawBody, headers, legacyRoot: tmpRoot });
            return { statusCode: 200, body: JSON.stringify(res.response) };
          },
        });

        const adminAuth = {
          userId: 1,
          username: 'admin',
          primaryRoleId: 1,
          adminRole: 1 as const,
          roleSlugs: ['admin'],
          formhash: 'a1b2c3d4',
          sessionId: 'sid-admin',
          clientIp: '127.0.0.1',
        };

        const installRes = await client.runLegacyLifecycle({
          auth: adminAuth,
          pluginId: 'safe_plug',
          lifecycle: 'install',
        });
        expect(installRes.ok).toBe(true);
        expect(JSON.parse(installRes.body ?? '{}')).toMatchObject({
          executed: true,
          kind: 'lifecycle',
          pluginId: 'safe_plug',
          lifecycle: 'install',
          finished: true,
          output: 'installed-ok',
        });

        const cronList = await client.listLegacyCrons(['safe_plug']);
        expect(cronList.ok).toBe(true);
        expect(JSON.parse(cronList.body ?? '{}')).toEqual({
          crons: [{ target: 'safe_plug:cron_ping.php', scope: 'plugin', pluginId: 'safe_plug' }],
        });

        const cronRes = await client.runLegacyCron({
          target: 'safe_plug:cron_ping.php',
          enabledPlugins: ['safe_plug'],
        });
        expect(cronRes.ok).toBe(true);
        expect(cronRes.sideEffects.creditAdjustments).toEqual([
          {
            userId: 42,
            currencyCode: 'gold',
            delta: 10,
            operation: 'legacy_cron',
            reason: 'Ping reward',
          },
        ]);

        // Under hardened php.ini, shell_exec and FFI::cdef are disabled and phar:// is unregistered
        const rceRes = await client.runLegacyCron({
          target: 'rce_plug:cron_exec.php',
          enabledPlugins: ['rce_plug'],
        });
        expect(rceRes.ok).toBe(false);
        expect(rceRes.status).toBe(500);
        expect(rceRes.error?.code).toBe('LIFECYCLE_CRON_EXCEPTION');

        const ffiRes = await client.runLegacyCron({
          target: 'rce_plug:cron_ffi.php',
          enabledPlugins: ['rce_plug'],
        });
        expect(ffiRes.ok).toBe(false);
        expect(ffiRes.status).toBe(500);
        expect(ffiRes.error?.code).toBe('LIFECYCLE_CRON_EXCEPTION');

        const pharRes = await client.runLegacyCron({
          target: 'rce_plug:cron_phar.php',
          enabledPlugins: ['rce_plug'],
        });
        expect(pharRes.ok).toBe(false);
        expect(pharRes.status).toBe(500);
        expect(pharRes.error?.code).toBe('LIFECYCLE_CRON_EXCEPTION');
      } finally {
        await rm(tmpRoot, { recursive: true, force: true });
      }
    },
  );
});
