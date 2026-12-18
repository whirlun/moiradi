import { z } from 'zod';

export const DbDialectSchema = z.enum(['mysql', 'postgres']);
export type DbDialect = z.infer<typeof DbDialectSchema>;

export const RenderModeSchema = z.enum(['all-native', 'all-classic', 'hybrid']);
export type RenderMode = z.infer<typeof RenderModeSchema>;

export const UserRenderModePreferenceSchema = z.enum([
  'site-default',
  'all-native',
  'all-classic',
  'hybrid',
]);
export type UserRenderModePreference = z.infer<typeof UserRenderModePreferenceSchema>;

export const ThemeEngineSchema = z.enum(['discuz-php', 'native-ts']);
export type ThemeEngine = z.infer<typeof ThemeEngineSchema>;

export const ThemeStatusSchema = z.enum(['staged', 'active', 'disabled']);
export type ThemeStatus = z.infer<typeof ThemeStatusSchema>;

export const PluginLifecycleStateSchema = z.enum([
  'installed',
  'staged',
  'active',
  'disabled',
  'failed',
  'rolled_back',
]);
export type PluginLifecycleState = z.infer<typeof PluginLifecycleStateSchema>;

export const UserStatusSchema = z.enum(['active', 'pending', 'suspended', 'banned', 'deleted']);
export type UserStatus = z.infer<typeof UserStatusSchema>;

/**
 * Canonical built-in entity types used across polymorphic tables
 * (mr_entity_tags, mr_attachments, mr_bookmarks, mr_reactions, mr_reports, mr_audit_log).
 * Plugins register custom entities using `pluginEntityType(pluginId, entity)`.
 */
export const CoreEntityTypeSchema = z.enum([
  'user',
  'role',
  'forum',
  'thread',
  'post',
  'attachment',
  'dm_message',
  'announcement',
  'report',
  'plugin',
  'theme',
  'url',
]);
export type CoreEntityType = z.infer<typeof CoreEntityTypeSchema>;

export type EntityType = CoreEntityType | `plugin:${string}:${string}`;

export interface EntityRef {
  readonly entityType: EntityType;
  readonly entityId: number | string;
}

export function pluginEntityType(pluginId: string, entity: string): `plugin:${string}:${string}` {
  return `plugin:${pluginId}:${entity}`;
}

export const PolicyEffectSchema = z.enum(['allow', 'deny']);
export type PolicyEffect = z.infer<typeof PolicyEffectSchema>;

export const PolicySubjectTypeSchema = z.enum(['role', 'user', 'everyone']);
export type PolicySubjectType = z.infer<typeof PolicySubjectTypeSchema>;

export interface AuthPolicyRecord {
  readonly id: number;
  readonly name: string;
  readonly effect: PolicyEffect;
  readonly subjectType: PolicySubjectType;
  readonly subjectId: string | null;
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string | null;
  readonly conditionsJson: Record<string, unknown>;
  readonly priority: number;
  readonly isEnabled: boolean;
}

export const EnvConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  RENDER_MODE: RenderModeSchema.default('hybrid'),
  DB_DIALECT: DbDialectSchema.default('mysql'),
  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().default(3306),
  DB_NAME: z.string().default('moiradi'),
  DB_USER: z.string().default('moiradi'),
  DB_PASSWORD: z.string().default(''),
  LEGACY_TABLE_PREFIX: z
    .string()
    .regex(/^[a-zA-Z0-9_]+$/, 'Invalid SQL table prefix')
    .default('pre_'),
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
  SESSION_SECRET: z.string().min(1).default('dev-insecure-session-secret'),
  DATA_DIR: z.string().min(1).default('./data'),
  PLUGINS_DIR: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().min(1).optional(),
  ),
  THEMES_DIR: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().min(1).optional(),
  ),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  S3_BUCKET: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().min(1).optional(),
  ),
  S3_REGION: z.string().min(1).default('auto'),
  S3_ENDPOINT: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().url().optional(),
  ),
  S3_ACCESS_KEY_ID: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().min(1).optional(),
  ),
  S3_SECRET_ACCESS_KEY: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().min(1).optional(),
  ),
  S3_KEY_PREFIX: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().optional(),
  ),
  S3_FORCE_PATH_STYLE: z
    .union([z.boolean(), z.string()])
    .transform((v) => {
      if (typeof v === 'boolean') return v;
      const lower = v.trim().toLowerCase();
      return lower === 'true' || lower === '1';
    })
    .default(false),
  PHP_HOST_URL: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().url().optional(),
  ),
  PHP_HOST_SOCKET: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().min(1).optional(),
  ),
  PHP_BRIDGE_SECRET: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().min(1).optional(),
  ),
  PHP_HOST_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(5_000),
  TRUST_PROXY: z
    .union([z.boolean(), z.string()])
    .transform((v) => {
      if (typeof v === 'boolean') return v;
      const lower = v.trim().toLowerCase();
      if (lower === 'true' || lower === '1') return true;
      if (lower === 'false' || lower === '0' || lower === '') return false;
      return v.trim();
    })
    .default(false),
});
export type EnvConfig = z.infer<typeof EnvConfigSchema>;

export const LoginBodySchema = z.object({
  identifier: z.string().min(1),
  password: z.string().min(1),
  secques: z
    .object({
      questionId: z.number().int().positive(),
      answer: z.string().min(1),
    })
    .optional(),
});
export type LoginBody = z.infer<typeof LoginBodySchema>;

export * from './content/ast.js';
export * from './content/bbcode.js';
export * from './content/filter.js';
export * from './content/html-sanitizer.js';
export * from './content/markdown.js';
export * from './content/renderer.js';
export * from './i18n/index.js';
export * from './slots.js';

export class MoiradiError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, statusCode = 500, details?: Record<string, unknown>) {
    super(message);
    this.name = 'MoiradiError';
    this.code = code;
    this.statusCode = statusCode;
    if (details !== undefined) {
      this.details = details;
    }
  }
}
