import {
  boolean,
  datetime,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  text,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';

export const mrUsers = mysqlTable(
  'mr_users',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    username: varchar('username', { length: 64 }).notNull(),
    displayName: varchar('display_name', { length: 64 }).notNull().default(''),
    email: varchar('email', { length: 255 }),
    emailVerifiedAt: datetime('email_verified_at'),
    phone: varchar('phone', { length: 32 }),
    avatarUrl: varchar('avatar_url', { length: 512 }),
    status: mysqlEnum('status', ['active', 'pending', 'suspended', 'banned', 'deleted'])
      .notNull()
      .default('active'),
    timezone: varchar('timezone', { length: 64 }).notNull().default('UTC'),
    locale: varchar('locale', { length: 16 }).notNull().default('zh-CN'),
    createdAt: datetime('created_at').notNull(),
    updatedAt: datetime('updated_at').notNull(),
    deletedAt: datetime('deleted_at'),
  },
  (t) => [
    uniqueIndex('uq_mr_users_username').on(t.username),
    uniqueIndex('uq_mr_users_email').on(t.email),
    index('idx_mr_users_status').on(t.status),
  ],
);

export const mrUserCredentials = mysqlTable('mr_user_credentials', {
  userId: int('user_id', { unsigned: true })
    .primaryKey()
    .references(() => mrUsers.id, { onDelete: 'cascade' }),
  passwordHash: varchar('password_hash', { length: 255 }),
  legacyUcHash: varchar('legacy_uc_hash', { length: 255 }),
  legacyUcSalt: varchar('legacy_uc_salt', { length: 32 }),
  legacyUcSecques: varchar('legacy_uc_secques', { length: 16 }),
  passwordUpdatedAt: datetime('password_updated_at').notNull(),
});

export const mrUserOauthAccounts = mysqlTable(
  'mr_user_oauth_accounts',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    userId: int('user_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'cascade' }),
    provider: varchar('provider', { length: 64 }).notNull(),
    providerAccountId: varchar('provider_account_id', { length: 191 }).notNull(),
    email: varchar('email', { length: 255 }),
    profileJson: json('profile_json').$type<Record<string, unknown>>(),
    accessTokenEnc: text('access_token_enc'),
    refreshTokenEnc: text('refresh_token_enc'),
    expiresAt: datetime('expires_at'),
    linkedAt: datetime('linked_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_mr_oauth_provider_account').on(t.provider, t.providerAccountId),
    index('idx_mr_oauth_user').on(t.userId),
  ],
);

export const mrUserPasskeys = mysqlTable(
  'mr_user_passkeys',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    userId: int('user_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'cascade' }),
    credentialId: varchar('credential_id', { length: 255 }).notNull(),
    publicKey: text('public_key').notNull(),
    counter: int('counter', { unsigned: true }).notNull().default(0),
    transports: json('transports').$type<string[]>().notNull().default([]),
    deviceName: varchar('device_name', { length: 128 }).notNull().default('Passkey'),
    createdAt: datetime('created_at').notNull(),
    lastUsedAt: datetime('last_used_at'),
  },
  (t) => [
    uniqueIndex('uq_mr_passkeys_credential').on(t.credentialId),
    index('idx_mr_passkeys_user').on(t.userId),
  ],
);

export const mrUserMfa = mysqlTable('mr_user_mfa', {
  userId: int('user_id', { unsigned: true })
    .primaryKey()
    .references(() => mrUsers.id, { onDelete: 'cascade' }),
  totpSecretEnc: text('totp_secret_enc').notNull(),
  backupCodesHash: json('backup_codes_hash').$type<string[]>().notNull().default([]),
  enabledAt: datetime('enabled_at').notNull(),
});

export const mrUserSessions = mysqlTable(
  'mr_user_sessions',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    userId: int('user_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 128 }).notNull(),
    ip: varchar('ip', { length: 45 }).notNull().default(''),
    userAgent: varchar('user_agent', { length: 512 }).notNull().default(''),
    deviceLabel: varchar('device_label', { length: 128 }).notNull().default(''),
    expiresAt: datetime('expires_at').notNull(),
    lastActiveAt: datetime('last_active_at').notNull(),
    revokedAt: datetime('revoked_at'),
  },
  (t) => [
    uniqueIndex('uq_mr_sessions_token').on(t.tokenHash),
    index('idx_mr_sessions_user').on(t.userId),
  ],
);

export const mrUserProfiles = mysqlTable('mr_user_profiles', {
  userId: int('user_id', { unsigned: true })
    .primaryKey()
    .references(() => mrUsers.id, { onDelete: 'cascade' }),
  bio: text('bio'),
  location: varchar('location', { length: 128 }),
  website: varchar('website', { length: 255 }),
  signatureRaw: text('signature_raw'),
  signatureHtml: text('signature_html'),
  customFields: json('custom_fields').$type<Record<string, unknown>>().notNull().default({}),
});

export const mrUserPreferences = mysqlTable('mr_user_preferences', {
  userId: int('user_id', { unsigned: true })
    .primaryKey()
    .references(() => mrUsers.id, { onDelete: 'cascade' }),
  desktopThemeId: varchar('desktop_theme_id', { length: 128 }),
  mobileThemeId: varchar('mobile_theme_id', { length: 128 }),
  colorScheme: varchar('color_scheme', { length: 64 }),
  renderMode: mysqlEnum('render_mode', ['site-default', 'all-native', 'all-classic', 'hybrid'])
    .notNull()
    .default('site-default'),
  notificationPrefs: json('notification_prefs')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  privacyPrefs: json('privacy_prefs').$type<Record<string, unknown>>().notNull().default({}),
});

/**
 * Rule-Based Authorization (RBAC + Declarative Policy Rules)
 * Replaces Discuz!'s hardcoded adminid (0..3), common_usergroup_field (100+ boolean cols),
 * extgroupids, forum_access, and readperm magic numbers.
 */
export const mrRoles = mysqlTable(
  'mr_roles',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    slug: varchar('slug', { length: 64 }).notNull(),
    name: varchar('name', { length: 128 }).notNull(),
    description: text('description'),
    color: varchar('color', { length: 32 }).notNull().default(''),
    icon: varchar('icon', { length: 255 }).notNull().default(''),
    priority: int('priority').notNull().default(0),
    isSystem: boolean('is_system').notNull().default(false),
    metadataJson: json('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: datetime('created_at').notNull(),
    updatedAt: datetime('updated_at').notNull(),
  },
  (t) => [uniqueIndex('uq_mr_roles_slug').on(t.slug)],
);

export const mrRoleAssignments = mysqlTable(
  'mr_role_assignments',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    userId: int('user_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'cascade' }),
    roleId: int('role_id', { unsigned: true })
      .notNull()
      .references(() => mrRoles.id, { onDelete: 'cascade' }),
    scopeType: mysqlEnum('scope_type', ['global', 'forum', 'plugin']).notNull().default('global'),
    scopeId: varchar('scope_id', { length: 128 }),
    isPrimary: boolean('is_primary').notNull().default(false),
    expiresAt: datetime('expires_at'),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [
    index('idx_mr_role_assign_user').on(t.userId),
    index('idx_mr_role_assign_scope').on(t.scopeType, t.scopeId),
  ],
);

export const mrAuthPolicies = mysqlTable(
  'mr_auth_policies',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    name: varchar('name', { length: 128 }).notNull(),
    effect: mysqlEnum('effect', ['allow', 'deny']).notNull().default('allow'),
    subjectType: mysqlEnum('subject_type', ['role', 'user', 'everyone']).notNull(),
    subjectId: varchar('subject_id', { length: 128 }),
    action: varchar('action', { length: 128 }).notNull(),
    resourceType: varchar('resource_type', { length: 64 }).notNull().default('global'),
    resourceId: varchar('resource_id', { length: 128 }),
    conditionsJson: json('conditions_json').$type<Record<string, unknown>>().notNull().default({}),
    priority: int('priority').notNull().default(0),
    isEnabled: boolean('is_enabled').notNull().default(true),
    createdAt: datetime('created_at').notNull(),
    updatedAt: datetime('updated_at').notNull(),
  },
  (t) => [
    index('idx_mr_policy_subject').on(t.subjectType, t.subjectId),
    index('idx_mr_policy_resource').on(t.resourceType, t.resourceId, t.action),
  ],
);

export const mrThemes = mysqlTable('mr_themes', {
  id: varchar('id', { length: 128 }).primaryKey(),
  engine: mysqlEnum('engine', ['discuz-php', 'native-ts']).notNull(),
  status: mysqlEnum('status', ['staged', 'active', 'disabled']).notNull().default('staged'),
  name: varchar('name', { length: 128 }).notNull(),
  version: varchar('version', { length: 32 }).notNull(),
  contentHash: varchar('content_hash', { length: 64 }),
  author: varchar('author', { length: 128 }).notNull().default(''),
  supportsDesktop: boolean('supports_desktop').notNull().default(true),
  supportsMobile: boolean('supports_mobile').notNull().default(true),
  colorSchemes: json('color_schemes').$type<Record<string, unknown>[]>().notNull().default([]),
  metadataJson: json('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: datetime('created_at').notNull(),
  updatedAt: datetime('updated_at').notNull(),
});

export const mrPlugins = mysqlTable('mr_plugins', {
  id: varchar('id', { length: 128 }).primaryKey(),
  name: varchar('name', { length: 128 }).notNull(),
  version: varchar('version', { length: 32 }).notNull(),
  ring: int('ring', { unsigned: true }).notNull().default(2),
  state: mysqlEnum('state', ['installed', 'staged', 'active', 'disabled', 'failed', 'rolled_back'])
    .notNull()
    .default('installed'),
  settingsJson: json('settings_json').$type<Record<string, unknown>>().notNull().default({}),
  installedAt: datetime('installed_at').notNull(),
  updatedAt: datetime('updated_at').notNull(),
});

export const mrCheckpoints = mysqlTable('mr_checkpoints', {
  id: varchar('id', { length: 64 }).primaryKey(),
  reason: varchar('reason', { length: 255 }).notNull(),
  actorUserId: int('actor_user_id', { unsigned: true }),
  snapshotJson: json('snapshot_json').$type<Record<string, unknown>>().notNull(),
  createdAt: datetime('created_at').notNull(),
});

export const mrVerificationTokens = mysqlTable(
  'mr_verification_tokens',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    userId: int('user_id', { unsigned: true }).references(() => mrUsers.id, {
      onDelete: 'cascade',
    }),
    type: mysqlEnum('type', [
      'email_verify',
      'password_reset',
      'magic_login',
      'email_change',
      'invite',
    ]).notNull(),
    identifier: varchar('identifier', { length: 255 }).notNull(),
    tokenHash: varchar('token_hash', { length: 128 }).notNull(),
    expiresAt: datetime('expires_at').notNull(),
    consumedAt: datetime('consumed_at'),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_mr_verif_token_hash').on(t.tokenHash),
    index('idx_mr_verif_identifier').on(t.type, t.identifier),
  ],
);

export const mrSettings = mysqlTable('mr_settings', {
  key: varchar('key', { length: 128 }).primaryKey(),
  valueJson: json('value_json').$type<unknown>().notNull(),
  updatedAt: datetime('updated_at').notNull(),
});

export const mrPluginKv = mysqlTable(
  'mr_plugin_kv',
  {
    pluginId: varchar('plugin_id', { length: 128 }).notNull(),
    key: varchar('key', { length: 191 }).notNull(),
    valueJson: json('value_json').$type<unknown>().notNull(),
    expiresAt: datetime('expires_at'),
    updatedAt: datetime('updated_at').notNull(),
  },
  (t) => [uniqueIndex('uq_mr_plugin_kv').on(t.pluginId, t.key)],
);

export const mrAuditLog = mysqlTable(
  'mr_audit_log',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    actorUserId: int('actor_user_id', { unsigned: true }),
    action: varchar('action', { length: 128 }).notNull(),
    targetType: varchar('target_type', { length: 64 }).notNull(),
    targetId: varchar('target_id', { length: 128 }).notNull(),
    ip: varchar('ip', { length: 45 }).notNull().default(''),
    metadataJson: json('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [
    index('idx_mr_audit_actor').on(t.actorUserId),
    index('idx_mr_audit_target').on(t.targetType, t.targetId),
    index('idx_mr_audit_created').on(t.createdAt),
  ],
);

export const mrDailyPageviews = mysqlTable('mr_daily_pageviews', {
  statDate: varchar('stat_date', { length: 10 }).primaryKey(),
  loggedInViews: int('logged_in_views', { unsigned: true }).notNull().default(0),
  anonymousViews: int('anonymous_views', { unsigned: true }).notNull().default(0),
  crawlerViews: int('crawler_views', { unsigned: true }).notNull().default(0),
  updatedAt: datetime('updated_at').notNull(),
});
