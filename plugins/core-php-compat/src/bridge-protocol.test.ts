import { MoiradiError } from '@moiradi/shared';
import { describe, expect, it } from 'vitest';
import {
  BRIDGE_HEADER_MODE,
  BRIDGE_HEADER_SIGNATURE,
  BRIDGE_HEADER_TIMESTAMP,
  type ContextEnvelope,
  ContextEnvelopeSchema,
  signBridgeRequest,
  verifyBridgeSignature,
} from './bridge-protocol.js';
import { replayBridgeSideEffects } from './gateway.js';
import { PhpHostClient, type PhpHostTransport } from './php-host-client.js';

function makeEnvelope(overrides: Partial<ContextEnvelope> = {}): ContextEnvelope {
  return {
    mode: 'render-template',
    auth: {
      userId: 42,
      username: 'alice',
      primaryRoleId: 10,
      adminRole: 0,
      roleSlugs: ['member'],
      formhash: 'a1b2c3d4',
      sessionId: 'sess_123',
      clientIp: '127.0.0.1',
    },
    request: {
      method: 'GET',
      url: '/thread-123-1-1.html',
      script: 'forum',
      mod: 'viewthread',
      query: { tid: '123', page: '1' },
      headers: {},
      cookies: {},
    },
    style: {
      styleId: 1,
      isMobile: false,
      isAjax: false,
    },
    ...overrides,
  };
}

describe('bridge-protocol HMAC signing & replay protection', () => {
  const secret = 'test-bridge-secret-32bytes';

  it('signs and verifies valid requests within replay window', () => {
    const body = JSON.stringify({ hello: 'world' });
    const headers = signBridgeRequest('render-template', body, secret, 1_700_000_000);

    const ok = verifyBridgeSignature(headers, body, secret, 1_700_000_010);
    expect(ok).toEqual({ valid: true });
  });

  it('rejects tampered body, tampered mode, wrong secret, missing headers, and expired timestamps', () => {
    const body = JSON.stringify({ hello: 'world' });
    const headers = signBridgeRequest('render-template', body, secret, 1_700_000_000);

    expect(
      verifyBridgeSignature(headers, '{"hello":"tampered"}', secret, 1_700_000_005).valid,
    ).toBe(false);
    expect(
      verifyBridgeSignature(
        { ...headers, [BRIDGE_HEADER_MODE]: 'run-plugin' },
        body,
        secret,
        1_700_000_005,
      ).valid,
    ).toBe(false);
    expect(verifyBridgeSignature(headers, body, 'wrong-secret', 1_700_000_005).valid).toBe(false);
    expect(
      verifyBridgeSignature({ [BRIDGE_HEADER_SIGNATURE]: 'abc' }, body, secret, 1_700_000_005)
        .valid,
    ).toBe(false);
    // Outside 30s replay window (past and future)
    expect(verifyBridgeSignature(headers, body, secret, 1_700_000_060).valid).toBe(false);
    expect(verifyBridgeSignature(headers, body, secret, 1_699_999_900).valid).toBe(false);
    // Invalid mode
    expect(
      verifyBridgeSignature(
        {
          [BRIDGE_HEADER_SIGNATURE]: 'abc',
          [BRIDGE_HEADER_TIMESTAMP]: '1700000000',
          [BRIDGE_HEADER_MODE]: 'unknown-mode',
        },
        body,
        secret,
        1_700_000_000,
      ).valid,
    ).toBe(false);
  });
});

describe('PhpHostClient', () => {
  const secret = 'client-test-secret';

  it('sends HMAC-signed ContextEnvelope and parses validated BridgeResponse with sideEffects', async () => {
    const transport: PhpHostTransport = async (rawBody, headers) => {
      const check = verifyBridgeSignature(headers, rawBody, secret);
      expect(check.valid).toBe(true);

      return {
        statusCode: 200,
        body: JSON.stringify({
          ok: true,
          status: 200,
          contentType: 'text/html; charset=utf-8',
          headers: { 'x-rendered-by': 'discuz-compat' },
          body: '<html><body>Hello Classic</body></html>',
          sideEffects: {
            invalidateCaches: ['user:42'],
            events: [{ name: 'legacy.checkin', payload: { uid: 42 } }],
            setCookies: [{ name: 'styleid', value: '1' }],
          },
        }),
      };
    };

    const client = new PhpHostClient({
      socketPath: '/run/moiradi/php-host.sock',
      secret,
      transport,
    });
    const response = await client.invoke(makeEnvelope());

    expect(response.ok).toBe(true);
    expect(response.status).toBe(200);
    expect(response.body).toContain('Hello Classic');
    expect(response.sideEffects.invalidateCaches).toEqual(['user:42']);
    expect(response.sideEffects.events).toHaveLength(1);
  });

  it('rejects non-JSON responses, schema violations, timeouts, and empty secrets', async () => {
    expect(() => new PhpHostClient({ socketPath: '/tmp/unused.sock', secret: '' })).toThrow(
      /must not be empty/,
    );

    const badJsonClient = new PhpHostClient({
      baseUrl: 'http://127.0.0.1:9001',
      secret,
      transport: async () => ({ statusCode: 500, body: 'PHP Fatal error: syntax error' }),
    });
    await expect(badJsonClient.invoke(makeEnvelope())).rejects.toThrow(/non-JSON response/);

    const badSchemaClient = new PhpHostClient({
      baseUrl: 'http://127.0.0.1:9001',
      secret,
      transport: async () => ({ statusCode: 200, body: JSON.stringify({ unexpected: true }) }),
    });
    await expect(badSchemaClient.invoke(makeEnvelope())).rejects.toThrow(/BridgeResponseSchema/);

    const timeoutClient = new PhpHostClient({
      socketPath: '/run/moiradi/php-host.sock',
      secret,
      timeoutMs: 80,
      transport: async (_body, _headers, ms) => {
        throw new MoiradiError('PHP_BRIDGE_TIMEOUT', `timed out after ${ms}ms`, 504);
      },
    });
    await expect(timeoutClient.invoke(makeEnvelope())).rejects.toThrow(/timed out/);
  });

  it('parses and replays creditAdjustments and notifications in BridgeSideEffects (Unit 8.0)', async () => {
    const transport: PhpHostTransport = async () => ({
      statusCode: 200,
      body: JSON.stringify({
        ok: true,
        status: 200,
        body: '<p>Signed in</p>',
        sideEffects: {
          creditAdjustments: [
            {
              userId: 42,
              currencyCode: 'points',
              delta: 10,
              operation: 'legacy_checkin',
              reason: 'zqlj_sign daily reward',
            },
          ],
          notifications: [
            {
              userId: 42,
              type: 'legacy_php',
              title: 'Daily Check-in Reward',
              body: '+10 points awarded',
            },
          ],
          directMessages: [
            {
              fromUserId: 1,
              toUserId: 42,
              subject: 'Welcome',
              body: 'Thanks for checking in!',
            },
          ],
          auditLogs: [
            {
              actorUserId: 1,
              action: 'legacy.mod.pin',
              entityType: 'thread',
              entityId: 99,
              metadata: { source: 'php-plugin' },
            },
          ],
        },
      }),
    });

    const client = new PhpHostClient({ baseUrl: 'http://127.0.0.1:9001', secret, transport });
    const response = await client.invoke(makeEnvelope());
    expect(response.sideEffects.creditAdjustments).toHaveLength(1);
    expect(response.sideEffects.notifications).toHaveLength(1);
    expect(response.sideEffects.directMessages).toHaveLength(1);
    expect(response.sideEffects.auditLogs).toHaveLength(1);

    const credits: unknown[] = [];
    const notifs: unknown[] = [];
    const dms: unknown[] = [];
    const audits: unknown[] = [];
    await replayBridgeSideEffects(response.sideEffects, {
      emitEvent: async () => {},
      onCreditAdjustment: async (adj) => {
        credits.push(adj);
      },
      onNotification: async (notif) => {
        notifs.push(notif);
      },
      onDirectMessage: async (dm) => {
        dms.push(dm);
      },
      onAuditLog: async (entry) => {
        audits.push(entry);
      },
    });
    expect(credits).toEqual([
      expect.objectContaining({ userId: 42, currencyCode: 'points', delta: 10 }),
    ]);
    expect(notifs).toEqual([
      expect.objectContaining({ userId: 42, title: 'Daily Check-in Reward' }),
    ]);
    expect(dms).toEqual([expect.objectContaining({ fromUserId: 1, toUserId: 42 })]);
    expect(audits).toEqual([expect.objectContaining({ action: 'legacy.mod.pin', entityId: 99 })]);
  });

  it('validates optional style.tplDir against path traversal', () => {
    const valid = ContextEnvelopeSchema.safeParse({
      ...makeEnvelope(),
      style: {
        styleId: 1,
        tplDir: 'template/custom_theme',
        isMobile: false,
        isAjax: false,
      },
    });
    expect(valid.success).toBe(true);

    for (const badTplDir of ['template/../etc', '../evil', 'other/dir', 'template/a/b']) {
      const invalid = ContextEnvelopeSchema.safeParse({
        ...makeEnvelope(),
        style: { styleId: 1, tplDir: badTplDir, isMobile: false, isAjax: false },
      });
      expect(invalid.success).toBe(false);
    }
  });
});
