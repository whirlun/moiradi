import { execFile, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AdminStore } from '@moiradi/db';
import { MoiradiKernel, ThemeRegistry } from '@moiradi/kernel';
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
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { registerStranglerGateway } from './gateway-routes.js';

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

  it.skipIf(!hasPhp)(
    'renders Classic .htm templates end-to-end through Fastify gateway with coexisting TS hooks, legacy PHP hooks, and DIY slots (Unit 8.6)',
    async () => {
      const secret = 'cross-lang-unit-8-6-classic';
      const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'moiradi-e2e-classic-'));
      await mkdir(path.join(tmpRoot, 'source/plugin/legacy_bar'), { recursive: true });
      await mkdir(path.join(tmpRoot, 'template/default/forum'), { recursive: true });
      await writeFile(
        path.join(tmpRoot, 'source/plugin/legacy_bar/legacy_bar.class.php'),
        `<?php
          class plugin_legacy_bar {
            public function global_header(): string {
              return '<span class="legacy-bar">Legacy Bar</span>';
            }
          }`,
      );
      await writeFile(
        path.join(tmpRoot, 'template/default/forum/discuz.htm'),
        `<!doctype html><html><body>
          <header><!--{hook/global_header}--></header>
          <section><!--[diy=diy_top]--><div id="diy_top"></div><!--[/diy]--></section>
          <main>Welcome {$_G['username']}</main>
        </body></html>`,
      );
      await writeFile(
        path.join(tmpRoot, 'forum.php'),
        `<?php
          include template('forum/discuz');`,
      );

      const kernel = new MoiradiKernel();
      kernel.registerPlugin(
        definePlugin({
          manifest: { id: '@test/ts-classic-hooks', name: 'TS Classic Hooks', version: '0.1.0' },
          register(ctx) {
            ctx.slots.register('header.actions', {
              legacyHtml: () => '<a href="/p/checkin">TS Check-in</a>',
            });
            ctx.slots.register('classic.diy.diy_top', {
              legacyHtml: () => '<div class="ts-diy">TS DIY Banner</div>',
            });
          },
        }),
      );
      await kernel.start();

      const app = Fastify();
      app.addHook('onRequest', async (req) => {
        req.auth = {
          userId: 7,
          username: 'alice',
          primaryRoleId: 2,
          roleSlugs: ['member'],
          sessionId: 'sid-classic',
          csrfToken: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
          clientIp: '127.0.0.1',
        };
      });

      const client = new PhpHostClient({
        baseUrl: 'http://127.0.0.1:9',
        secret,
        transport: async (rawBody, headers) => {
          const res = await runPhpBridgeCli({ secret, rawBody, headers, legacyRoot: tmpRoot });
          return { statusCode: 200, body: JSON.stringify(res.response) };
        },
      });

      registerStranglerGateway(app, {
        renderMode: 'all-classic',
        kernel,
        themeRegistry: new ThemeRegistry(),
        phpHostClient: client,
      });

      try {
        const res = await app.inject({
          method: 'GET',
          url: '/forum.php?mod=index',
        });
        expect(res.statusCode).toBe(200);
        expect(res.headers['x-moiradi-engine']).toBe('discuz-php');
        expect(res.body).toContain('TS Check-in');
        expect(res.body).toContain('Legacy Bar');
        expect(res.body).toContain('TS DIY Banner');
        expect(res.body).toContain('Welcome alice');
      } finally {
        await app.close();
        await rm(tmpRoot, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(!hasPhp)(
    'submits form-urlencoded POST to /plugin.php and replays credit, notification, DM, audit, and safe cookie side effects into Ring-1 services (Unit 8.6)',
    async () => {
      const secret = 'cross-lang-unit-8-6-plugin';
      const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'moiradi-e2e-plugin-'));
      await mkdir(path.join(tmpRoot, 'source/plugin/reward_demo'), { recursive: true });
      await writeFile(
        path.join(tmpRoot, 'source/plugin/reward_demo/claim.inc.php'),
        `<?php
          if (!defined('IN_DISCUZ')) exit('Access Denied');
          if (!submitcheck('claimsubmit')) {
            showmessage('invalid_formhash');
          }
          $leakedSession = isset($_COOKIE['moiradi_session']) ? 'LEAKED' : 'STRIPPED';
          updatemembercount($_G['uid'], ['extcredits2' => 15], false, 'RWD', 0, '', 'Legacy plugin reward');
          notification_add($_G['uid'], 'system', 'You received 15 gold from reward_demo', [], 1);
          uc_pm_send(1, (string) $_G['uid'], 'Reward Notice', 'Enjoy your reward!');
          writelog('reward_claim', 'claimed_by_' . $_G['uid']);
          dsetcookie('demo_claimed', '1', 3600);
          dsetcookie('moiradi_session', 'forged_token', 3600);
          echo 'CLAIMED:' . $leakedSession . ':' . ($_COOKIE['theme'] ?? 'none');`,
      );

      const creditCalls: unknown[] = [];
      const notifCalls: unknown[] = [];
      const dmCalls: unknown[] = [];
      const auditCalls: unknown[] = [];

      const kernel = new MoiradiKernel();
      kernel.registerPlugin(
        definePlugin({
          manifest: { id: '@test/mock-ring1', name: 'Mock Ring 1', version: '0.1.0' },
          register(ctx) {
            ctx.services.provide('credit.service', {
              isEnabled: () => true,
              adjustBalance: async (req: unknown) => {
                creditCalls.push(req);
              },
            });
            ctx.services.provide('notifications.service', {
              notify: async (req: unknown) => {
                notifCalls.push(req);
              },
            });
            ctx.services.provide('dm.service', {
              startDirectConversation: async (from: number, to: number) => {
                dmCalls.push({ kind: 'start', from, to });
                return { id: 99 };
              },
              sendMessage: async (convId: number, senderId: number, body: string) => {
                dmCalls.push({ kind: 'send', convId, senderId, body });
              },
            });
          },
        }),
      );
      await kernel.start();

      const mockAdminStore = {
        appendAuditLog: async (entry: unknown) => {
          auditCalls.push(entry);
        },
      } as unknown as AdminStore;

      const app = Fastify();
      app.addHook('onRequest', async (req) => {
        req.auth = {
          userId: 7,
          username: 'alice',
          primaryRoleId: 2,
          roleSlugs: ['member'],
          sessionId: 'sid-plugin',
          csrfToken: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
          clientIp: '127.0.0.1',
        };
      });

      const client = new PhpHostClient({
        baseUrl: 'http://127.0.0.1:9',
        secret,
        transport: async (rawBody, headers) => {
          const res = await runPhpBridgeCli({ secret, rawBody, headers, legacyRoot: tmpRoot });
          return { statusCode: 200, body: JSON.stringify(res.response) };
        },
      });

      registerStranglerGateway(app, {
        renderMode: 'hybrid',
        kernel,
        themeRegistry: new ThemeRegistry(),
        adminStore: mockAdminStore,
        phpHostClient: client,
      });

      try {
        const res = await app.inject({
          method: 'POST',
          url: '/plugin.php?id=reward_demo:claim',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            cookie: 'moiradi_session=TOP_SECRET; theme=dark',
          },
          payload: 'claimsubmit=1&formhash=a1b2c3d4',
        });

        expect(res.statusCode).toBe(200);
        expect(res.body).toBe('CLAIMED:STRIPPED:dark');

        expect(creditCalls).toEqual([
          {
            userId: 7,
            currencyCode: 'gold',
            delta: 15,
            operation: 'legacy_rwd',
            reason: 'Legacy plugin reward',
          },
        ]);
        expect(notifCalls).toHaveLength(1);
        expect(notifCalls[0]).toMatchObject({
          userId: 7,
          type: 'system',
        });
        expect(dmCalls).toEqual([
          { kind: 'start', from: 1, to: 7 },
          { kind: 'send', convId: 99, senderId: 1, body: '[Reward Notice] Enjoy your reward!' },
        ]);
        expect(auditCalls).toHaveLength(1);
        expect(auditCalls[0]).toMatchObject({
          actorUserId: 7,
          action: 'legacy.log.reward_claim',
        });

        const rawSetCookie = res.headers['set-cookie'];
        const setCookies = Array.isArray(rawSetCookie)
          ? rawSetCookie
          : rawSetCookie
            ? [rawSetCookie]
            : [];
        expect(setCookies.some((c) => c.startsWith('demo_claimed=1;'))).toBe(true);
        expect(setCookies.some((c) => c.toLowerCase().includes('moiradi_session'))).toBe(false);
      } finally {
        await app.close();
        await rm(tmpRoot, { recursive: true, force: true });
      }
    },
  );
});
