import { execFile, execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BRIDGE_HEADER_MODE,
  BRIDGE_HEADER_SIGNATURE,
  BRIDGE_HEADER_TIMESTAMP,
  BridgeResponseSchema,
  type ContextEnvelope,
  signBridgeRequest,
} from '@moiradi/plugin-php-compat';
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
      $out['response'] = DiscuzShim::dispatch((string) $auth['mode'], $decoded, $collector);
    }
    echo json_encode($out);
  `;
  const child = execFile('php', ['-r', phpCode]);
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
});
