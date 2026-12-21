import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from '@moiradi/plugin-sdk';

export const BRIDGE_HEADER_SIGNATURE = 'x-moiradi-signature';
export const BRIDGE_HEADER_TIMESTAMP = 'x-moiradi-timestamp';
export const BRIDGE_HEADER_MODE = 'x-moiradi-mode';
export const DEFAULT_REPLAY_WINDOW_SEC = 30;

export const BridgeModeSchema = z.enum([
  'render-template',
  'invoke-hooks',
  'run-plugin',
  'lifecycle-cron',
]);
export type BridgeMode = z.infer<typeof BridgeModeSchema>;

export const BridgeAuthContextSchema = z.object({
  userId: z.number().int().positive().nullable(),
  username: z.string(),
  primaryRoleId: z.number().int().nonnegative(),
  adminRole: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  roleSlugs: z.array(z.string()),
  formhash: z.string(),
  sessionId: z.string(),
  clientIp: z.string(),
});
export type BridgeAuthContext = z.infer<typeof BridgeAuthContextSchema>;

export const ContextEnvelopeSchema = z.object({
  mode: BridgeModeSchema,
  auth: BridgeAuthContextSchema,
  request: z.object({
    method: z.string().min(1),
    url: z.string(),
    script: z.string(),
    mod: z.string(),
    query: z.record(z.string(), z.string()),
    headers: z.record(z.string(), z.string()),
    cookies: z.record(z.string(), z.string()),
    body: z.string().optional(),
  }),
  style: z.object({
    styleId: z.number().int().positive(),
    tplDir: z
      .string()
      .regex(/^template\/[a-zA-Z0-9_-]{1,64}$/)
      .optional(),
    colorScheme: z.string().optional(),
    isMobile: z.boolean(),
    isAjax: z.boolean(),
  }),
  viewModel: z.record(z.string(), z.unknown()).optional(),
  tsPluginHooks: z
    .record(z.string(), z.union([z.string(), z.record(z.string(), z.string())]))
    .optional(),
});
export type ContextEnvelope = z.infer<typeof ContextEnvelopeSchema>;

export const BridgeCookieSchema = z.object({
  name: z.string().min(1),
  value: z.string(),
  maxAge: z.number().int().optional(),
  httpOnly: z.boolean().optional(),
  path: z.string().optional(),
});

export const BridgeCreditAdjustmentSchema = z.object({
  userId: z.number().int().positive(),
  currencyCode: z.string().min(1).max(32),
  delta: z
    .number()
    .int()
    .refine((n) => n !== 0, 'Credit delta must be non-zero'),
  operation: z.string().min(1).max(64).default('legacy_php_plugin'),
  reason: z.string().max(255).optional(),
});
export type BridgeCreditAdjustment = z.infer<typeof BridgeCreditAdjustmentSchema>;

export const BridgeNotificationSchema = z.object({
  userId: z.number().int().positive(),
  type: z.string().min(1).max(64).default('legacy_php'),
  title: z.string().min(1).max(200),
  body: z.string().max(2000).optional(),
  linkUrl: z.string().max(500).optional(),
  actorUserId: z.number().int().positive().nullable().optional(),
});
export type BridgeNotification = z.infer<typeof BridgeNotificationSchema>;

export const BridgeDirectMessageSchema = z.object({
  fromUserId: z.number().int().positive(),
  toUserId: z.number().int().positive(),
  body: z.string().min(1).max(10_000),
  subject: z.string().max(255).optional(),
});
export type BridgeDirectMessage = z.infer<typeof BridgeDirectMessageSchema>;

export const BridgeAuditLogSchema = z.object({
  actorUserId: z.number().int().positive().nullable().optional(),
  action: z.string().min(1).max(100),
  entityType: z.string().min(1).max(64).default('plugin'),
  entityId: z.number().int().nonnegative().default(0),
  metadata: z.record(z.string(), z.unknown()).default({}),
});
export type BridgeAuditLog = z.infer<typeof BridgeAuditLogSchema>;

export const BridgeSessionLoginSchema = z.object({
  username: z.string().min(1).max(128),
  password: z.string().min(1).max(256),
  cookietime: z.number().int().nonnegative().default(0),
});
export type BridgeSessionLogin = z.infer<typeof BridgeSessionLoginSchema>;

export const BridgeSideEffectsSchema = z.object({
  invalidateCaches: z.array(z.string()).default([]),
  events: z
    .array(
      z.object({
        name: z.string().min(1),
        payload: z.record(z.string(), z.unknown()),
      }),
    )
    .default([]),
  setCookies: z.array(BridgeCookieSchema).default([]),
  creditAdjustments: z.array(BridgeCreditAdjustmentSchema).default([]),
  notifications: z.array(BridgeNotificationSchema).default([]),
  directMessages: z.array(BridgeDirectMessageSchema).default([]),
  auditLogs: z.array(BridgeAuditLogSchema).default([]),
  sessionLogin: BridgeSessionLoginSchema.optional(),
  sessionLogout: z.boolean().optional(),
});
export type BridgeSideEffects = z.infer<typeof BridgeSideEffectsSchema>;

export const BridgeResponseSchema = z.object({
  ok: z.boolean(),
  status: z.number().int().min(100).max(599),
  contentType: z.string().default('text/html; charset=utf-8'),
  headers: z.record(z.string(), z.string()).default({}),
  body: z.string().optional(),
  pluginHooks: z
    .record(z.string(), z.union([z.string(), z.record(z.string(), z.string())]))
    .optional(),
  sideEffects: BridgeSideEffectsSchema.default({
    invalidateCaches: [],
    events: [],
    setCookies: [],
    creditAdjustments: [],
    notifications: [],
    directMessages: [],
    auditLogs: [],
  }),
  error: z
    .object({
      code: z.string(),
      message: z.string(),
    })
    .optional(),
});
export type BridgeResponse = z.infer<typeof BridgeResponseSchema>;

export type SignedBridgeHeaders = {
  readonly [BRIDGE_HEADER_SIGNATURE]: string;
  readonly [BRIDGE_HEADER_TIMESTAMP]: string;
  readonly [BRIDGE_HEADER_MODE]: BridgeMode;
};

export const DISCUZ_GUEST_GROUP_ID = 7;

/** Derives Discuz! legacy `adminid` (0..3) strictly inside @moiradi/plugin-php-compat. */
export function deriveLegacyAdminId(roleSlugs: readonly string[]): 0 | 1 | 2 | 3 {
  if (roleSlugs.includes('admin')) return 1;
  if (roleSlugs.includes('super_moderator')) return 2;
  if (roleSlugs.includes('moderator')) return 3;
  return 0;
}

/** Derives Discuz! legacy 8-char (32-bit) FORMHASH from the first 32 bits of Moiradi's 128-bit CSRF token. */
export function deriveLegacyFormhash(csrfToken: string): string {
  return csrfToken.slice(0, 8);
}

export function computeBridgeHmac(
  timestampSec: string,
  mode: BridgeMode,
  rawBody: string,
  secret: string,
): string {
  return createHmac('sha256', secret)
    .update(`${timestampSec}.${mode}.${rawBody}`, 'utf8')
    .digest('hex');
}

export function signBridgeRequest(
  mode: BridgeMode,
  rawBody: string,
  secret: string,
  timestampSec = Math.floor(Date.now() / 1000),
): SignedBridgeHeaders {
  const ts = String(timestampSec);
  return {
    [BRIDGE_HEADER_SIGNATURE]: computeBridgeHmac(ts, mode, rawBody, secret),
    [BRIDGE_HEADER_TIMESTAMP]: ts,
    [BRIDGE_HEADER_MODE]: mode,
  };
}

export function verifyBridgeSignature(
  headers: Readonly<Record<string, string | undefined>>,
  rawBody: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
  maxSkewSec = DEFAULT_REPLAY_WINDOW_SEC,
): { readonly valid: boolean; readonly reason?: string } {
  const signature = headers[BRIDGE_HEADER_SIGNATURE];
  const timestampStr = headers[BRIDGE_HEADER_TIMESTAMP];
  const modeRaw = headers[BRIDGE_HEADER_MODE];

  if (!secret || !signature || !timestampStr || !modeRaw) {
    return { valid: false, reason: 'Missing bridge authentication headers' };
  }

  const parsedMode = BridgeModeSchema.safeParse(modeRaw);
  if (!parsedMode.success) {
    return { valid: false, reason: 'Invalid bridge mode' };
  }

  const timestampNum = Number(timestampStr);
  if (!Number.isInteger(timestampNum) || Math.abs(nowSec - timestampNum) > maxSkewSec) {
    return { valid: false, reason: 'Bridge request timestamp outside replay window' };
  }

  const expected = computeBridgeHmac(timestampStr, parsedMode.data, rawBody, secret);
  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: 'Invalid bridge HMAC signature' };
  }

  return { valid: true };
}
