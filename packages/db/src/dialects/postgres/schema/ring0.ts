import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

export const pgMrUsers = pgTable(
  'mr_users',
  {
    id: serial('id').primaryKey(),
    username: varchar('username', { length: 64 }).notNull(),
    displayName: varchar('display_name', { length: 64 }).notNull().default(''),
    email: varchar('email', { length: 255 }),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    phone: varchar('phone', { length: 32 }),
    avatarUrl: varchar('avatar_url', { length: 512 }),
    status: varchar('status', { length: 16 }).notNull().default('active'),
    timezone: varchar('timezone', { length: 64 }).notNull().default('UTC'),
    locale: varchar('locale', { length: 16 }).notNull().default('zh-CN'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('uq_mr_users_username').on(t.username),
    uniqueIndex('uq_mr_users_email').on(t.email),
    index('idx_mr_users_status').on(t.status),
  ],
);

export const pgMrUserCredentials = pgTable('mr_user_credentials', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => pgMrUsers.id, { onDelete: 'cascade' }),
  passwordHash: varchar('password_hash', { length: 255 }),
  legacyUcHash: varchar('legacy_uc_hash', { length: 255 }),
  legacyUcSalt: varchar('legacy_uc_salt', { length: 32 }),
  legacyUcSecques: varchar('legacy_uc_secques', { length: 16 }),
  passwordUpdatedAt: timestamp('password_updated_at', { withTimezone: true }).notNull(),
});

export const pgMrUserOauthAccounts = pgTable(
  'mr_user_oauth_accounts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => pgMrUsers.id, { onDelete: 'cascade' }),
    provider: varchar('provider', { length: 64 }).notNull(),
    providerAccountId: varchar('provider_account_id', { length: 191 }).notNull(),
    email: varchar('email', { length: 255 }),
    profileJson: jsonb('profile_json').$type<Record<string, unknown>>(),
    accessTokenEnc: text('access_token_enc'),
    refreshTokenEnc: text('refresh_token_enc'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    linkedAt: timestamp('linked_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_mr_oauth_provider_account').on(t.provider, t.providerAccountId),
    index('idx_mr_oauth_user').on(t.userId),
  ],
);

export const pgMrUserPasskeys = pgTable(
  'mr_user_passkeys',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => pgMrUsers.id, { onDelete: 'cascade' }),
    credentialId: varchar('credential_id', { length: 255 }).notNull(),
    publicKey: text('public_key').notNull(),
    counter: integer('counter').notNull().default(0),
    transports: jsonb('transports').$type<string[]>().notNull().default([]),
    deviceName: varchar('device_name', { length: 128 }).notNull().default('Passkey'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('uq_mr_passkeys_credential').on(t.credentialId),
    index('idx_mr_passkeys_user').on(t.userId),
  ],
);

export const pgMrUserMfa = pgTable('mr_user_mfa', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => pgMrUsers.id, { onDelete: 'cascade' }),
  totpSecretEnc: text('totp_secret_enc').notNull(),
  backupCodesHash: jsonb('backup_codes_hash').$type<string[]>().notNull().default([]),
  enabledAt: timestamp('enabled_at', { withTimezone: true }).notNull(),
});

export const pgMrUserSessions = pgTable(
  'mr_user_sessions',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => pgMrUsers.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 128 }).notNull(),
    ip: varchar('ip', { length: 45 }).notNull().default(''),
    userAgent: varchar('user_agent', { length: 512 }).notNull().default(''),
    deviceLabel: varchar('device_label', { length: 128 }).notNull().default(''),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('uq_mr_sessions_token').on(t.tokenHash),
    index('idx_mr_sessions_user').on(t.userId),
  ],
);

export const pgMrUserProfiles = pgTable('mr_user_profiles', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => pgMrUsers.id, { onDelete: 'cascade' }),
  bio: text('bio'),
  location: varchar('location', { length: 128 }),
  website: varchar('website', { length: 255 }),
  signatureRaw: text('signature_raw'),
  signatureHtml: text('signature_html'),
  customFields: jsonb('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
});

export const pgMrUserPreferences = pgTable('mr_user_preferences', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => pgMrUsers.id, { onDelete: 'cascade' }),
  desktopThemeId: varchar('desktop_theme_id', { length: 128 }),
  mobileThemeId: varchar('mobile_theme_id', { length: 128 }),
  colorScheme: varchar('color_scheme', { length: 64 }),
  renderMode: varchar('render_mode', { length: 16 }).notNull().default('site-default'),
  notificationPrefs: jsonb('notification_prefs')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  privacyPrefs: jsonb('privacy_prefs').$type<Record<string, unknown>>().notNull().default({}),
});

export const pgMrRoles = pgTable(
  'mr_roles',
  {
    id: serial('id').primaryKey(),
    slug: varchar('slug', { length: 64 }).notNull(),
    name: varchar('name', { length: 128 }).notNull(),
    description: text('description'),
    color: varchar('color', { length: 32 }).notNull().default(''),
    icon: varchar('icon', { length: 255 }).notNull().default(''),
    priority: integer('priority').notNull().default(0),
    isSystem: boolean('is_system').notNull().default(false),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex('uq_mr_roles_slug').on(t.slug)],
);

export const pgMrRoleAssignments = pgTable(
  'mr_role_assignments',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => pgMrUsers.id, { onDelete: 'cascade' }),
    roleId: integer('role_id')
      .notNull()
      .references(() => pgMrRoles.id, { onDelete: 'cascade' }),
    scopeType: varchar('scope_type', { length: 16 }).notNull().default('global'),
    scopeId: varchar('scope_id', { length: 128 }),
    isPrimary: boolean('is_primary').notNull().default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('idx_mr_role_assign_user').on(t.userId),
    index('idx_mr_role_assign_scope').on(t.scopeType, t.scopeId),
  ],
);

export const pgMrAuthPolicies = pgTable(
  'mr_auth_policies',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 128 }).notNull(),
    effect: varchar('effect', { length: 16 }).notNull().default('allow'),
    subjectType: varchar('subject_type', { length: 16 }).notNull(),
    subjectId: varchar('subject_id', { length: 128 }),
    action: varchar('action', { length: 128 }).notNull(),
    resourceType: varchar('resource_type', { length: 64 }).notNull().default('global'),
    resourceId: varchar('resource_id', { length: 128 }),
    conditionsJson: jsonb('conditions_json').$type<Record<string, unknown>>().notNull().default({}),
    priority: integer('priority').notNull().default(0),
    isEnabled: boolean('is_enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('idx_mr_policy_subject').on(t.subjectType, t.subjectId),
    index('idx_mr_policy_resource').on(t.resourceType, t.resourceId, t.action),
  ],
);

export const pgMrThemes = pgTable('mr_themes', {
  id: varchar('id', { length: 128 }).primaryKey(),
  engine: varchar('engine', { length: 16 }).notNull(),
  status: varchar('status', { length: 16 }).notNull().default('staged'),
  name: varchar('name', { length: 128 }).notNull(),
  version: varchar('version', { length: 32 }).notNull(),
  contentHash: varchar('content_hash', { length: 64 }),
  author: varchar('author', { length: 128 }).notNull().default(''),
  supportsDesktop: boolean('supports_desktop').notNull().default(true),
  supportsMobile: boolean('supports_mobile').notNull().default(true),
  colorSchemes: jsonb('color_schemes').$type<Record<string, unknown>[]>().notNull().default([]),
  metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const pgMrPlugins = pgTable('mr_plugins', {
  id: varchar('id', { length: 128 }).primaryKey(),
  name: varchar('name', { length: 128 }).notNull(),
  version: varchar('version', { length: 32 }).notNull(),
  ring: integer('ring').notNull().default(2),
  state: varchar('state', { length: 16 }).notNull().default('installed'),
  settingsJson: jsonb('settings_json').$type<Record<string, unknown>>().notNull().default({}),
  installedAt: timestamp('installed_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const pgMrCheckpoints = pgTable('mr_checkpoints', {
  id: varchar('id', { length: 64 }).primaryKey(),
  reason: varchar('reason', { length: 255 }).notNull(),
  actorUserId: integer('actor_user_id'),
  snapshotJson: jsonb('snapshot_json').$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

export const pgMrVerificationTokens = pgTable(
  'mr_verification_tokens',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => pgMrUsers.id, { onDelete: 'cascade' }),
    type: varchar('type', { length: 32 }).notNull(),
    identifier: varchar('identifier', { length: 255 }).notNull(),
    tokenHash: varchar('token_hash', { length: 128 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_mr_verif_token_hash').on(t.tokenHash),
    index('idx_mr_verif_identifier').on(t.type, t.identifier),
  ],
);

export const pgMrSettings = pgTable('mr_settings', {
  key: varchar('key', { length: 128 }).primaryKey(),
  valueJson: jsonb('value_json').$type<unknown>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const pgMrPluginKv = pgTable(
  'mr_plugin_kv',
  {
    pluginId: varchar('plugin_id', { length: 128 }).notNull(),
    key: varchar('key', { length: 191 }).notNull(),
    valueJson: jsonb('value_json').$type<unknown>().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex('uq_mr_plugin_kv').on(t.pluginId, t.key)],
);

export const pgMrAuditLog = pgTable(
  'mr_audit_log',
  {
    id: serial('id').primaryKey(),
    actorUserId: integer('actor_user_id'),
    action: varchar('action', { length: 128 }).notNull(),
    targetType: varchar('target_type', { length: 64 }).notNull(),
    targetId: varchar('target_id', { length: 128 }).notNull(),
    ip: varchar('ip', { length: 45 }).notNull().default(''),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('idx_mr_audit_actor').on(t.actorUserId),
    index('idx_mr_audit_target').on(t.targetType, t.targetId),
    index('idx_mr_audit_created').on(t.createdAt),
  ],
);

export const pgMrDailyPageviews = pgTable('mr_daily_pageviews', {
  statDate: varchar('stat_date', { length: 10 }).primaryKey(),
  loggedInViews: integer('logged_in_views').notNull().default(0),
  anonymousViews: integer('anonymous_views').notNull().default(0),
  crawlerViews: integer('crawler_views').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});
