import type { Pool } from 'mysql2/promise';
import { generateCompatViewsSql } from './compat-views.js';

export const MYSQL_SCHEMA_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS mr_users (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(64) NOT NULL,
    display_name VARCHAR(64) NOT NULL DEFAULT '',
    email VARCHAR(255) NULL,
    email_verified_at DATETIME NULL,
    phone VARCHAR(32) NULL,
    avatar_url VARCHAR(512) NULL,
    status ENUM('active','pending','suspended','banned','deleted') NOT NULL DEFAULT 'active',
    timezone VARCHAR(64) NOT NULL DEFAULT 'UTC',
    locale VARCHAR(16) NOT NULL DEFAULT 'zh-CN',
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    deleted_at DATETIME NULL,
    UNIQUE KEY uq_mr_users_username (username),
    UNIQUE KEY uq_mr_users_email (email),
    KEY idx_mr_users_status (status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_user_credentials (
    user_id INT UNSIGNED PRIMARY KEY,
    password_hash VARCHAR(255) NULL,
    legacy_uc_hash VARCHAR(255) NULL,
    legacy_uc_salt VARCHAR(32) NULL,
    legacy_uc_secques VARCHAR(16) NULL,
    password_updated_at DATETIME NOT NULL,
    CONSTRAINT fk_cred_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_user_oauth_accounts (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    provider VARCHAR(64) NOT NULL,
    provider_account_id VARCHAR(191) NOT NULL,
    email VARCHAR(255) NULL,
    profile_json JSON NULL,
    access_token_enc TEXT NULL,
    refresh_token_enc TEXT NULL,
    expires_at DATETIME NULL,
    linked_at DATETIME NOT NULL,
    UNIQUE KEY uq_mr_oauth_provider_account (provider, provider_account_id),
    KEY idx_mr_oauth_user (user_id),
    CONSTRAINT fk_oauth_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_user_passkeys (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    credential_id VARCHAR(255) NOT NULL,
    public_key TEXT NOT NULL,
    counter INT UNSIGNED NOT NULL DEFAULT 0,
    transports JSON NOT NULL DEFAULT (JSON_ARRAY()),
    device_name VARCHAR(128) NOT NULL DEFAULT 'Passkey',
    created_at DATETIME NOT NULL,
    last_used_at DATETIME NULL,
    UNIQUE KEY uq_mr_passkeys_credential (credential_id),
    KEY idx_mr_passkeys_user (user_id),
    CONSTRAINT fk_passkey_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_user_mfa (
    user_id INT UNSIGNED PRIMARY KEY,
    totp_secret_enc TEXT NOT NULL,
    backup_codes_hash JSON NOT NULL DEFAULT (JSON_ARRAY()),
    enabled_at DATETIME NOT NULL,
    CONSTRAINT fk_mfa_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_user_sessions (
    id VARCHAR(64) PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    token_hash VARCHAR(128) NOT NULL,
    ip VARCHAR(45) NOT NULL DEFAULT '',
    user_agent VARCHAR(512) NOT NULL DEFAULT '',
    device_label VARCHAR(128) NOT NULL DEFAULT '',
    expires_at DATETIME NOT NULL,
    last_active_at DATETIME NOT NULL,
    revoked_at DATETIME NULL,
    UNIQUE KEY uq_mr_sessions_token (token_hash),
    KEY idx_mr_sessions_user (user_id),
    CONSTRAINT fk_sess_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_user_profiles (
    user_id INT UNSIGNED PRIMARY KEY,
    bio TEXT NULL,
    location VARCHAR(128) NULL,
    website VARCHAR(255) NULL,
    signature_raw TEXT NULL,
    signature_html TEXT NULL,
    custom_fields JSON NOT NULL DEFAULT (JSON_OBJECT()),
    CONSTRAINT fk_prof_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_user_preferences (
    user_id INT UNSIGNED PRIMARY KEY,
    desktop_theme_id VARCHAR(128) NULL,
    mobile_theme_id VARCHAR(128) NULL,
    color_scheme VARCHAR(64) NULL,
    render_mode ENUM('site-default','all-native','all-classic','hybrid') NOT NULL DEFAULT 'site-default',
    notification_prefs JSON NOT NULL DEFAULT (JSON_OBJECT()),
    privacy_prefs JSON NOT NULL DEFAULT (JSON_OBJECT()),
    CONSTRAINT fk_pref_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_roles (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(64) NOT NULL,
    name VARCHAR(128) NOT NULL,
    description TEXT NULL,
    color VARCHAR(32) NOT NULL DEFAULT '',
    icon VARCHAR(255) NOT NULL DEFAULT '',
    priority INT NOT NULL DEFAULT 0,
    is_system BOOLEAN NOT NULL DEFAULT FALSE,
    metadata_json JSON NOT NULL DEFAULT (JSON_OBJECT()),
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    UNIQUE KEY uq_mr_roles_slug (slug)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_role_assignments (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    role_id INT UNSIGNED NOT NULL,
    scope_type ENUM('global','forum','plugin') NOT NULL DEFAULT 'global',
    scope_id VARCHAR(128) NULL,
    is_primary BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at DATETIME NULL,
    created_at DATETIME NOT NULL,
    KEY idx_mr_role_assign_user (user_id),
    KEY idx_mr_role_assign_scope (scope_type, scope_id),
    CONSTRAINT fk_ra_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE,
    CONSTRAINT fk_ra_role FOREIGN KEY (role_id) REFERENCES mr_roles(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_auth_policies (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(128) NOT NULL,
    effect ENUM('allow','deny') NOT NULL DEFAULT 'allow',
    subject_type ENUM('role','user','everyone') NOT NULL,
    subject_id VARCHAR(128) NULL,
    action VARCHAR(128) NOT NULL,
    resource_type VARCHAR(64) NOT NULL DEFAULT 'global',
    resource_id VARCHAR(128) NULL,
    conditions_json JSON NOT NULL DEFAULT (JSON_OBJECT()),
    priority INT NOT NULL DEFAULT 0,
    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    KEY idx_mr_policy_subject (subject_type, subject_id),
    KEY idx_mr_policy_resource (resource_type, resource_id, action)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_themes (
    id VARCHAR(128) PRIMARY KEY,
    engine ENUM('discuz-php','native-ts') NOT NULL,
    status ENUM('staged','active','disabled') NOT NULL DEFAULT 'staged',
    name VARCHAR(128) NOT NULL,
    version VARCHAR(32) NOT NULL,
    content_hash VARCHAR(64) NULL,
    author VARCHAR(128) NOT NULL DEFAULT '',
    supports_desktop BOOLEAN NOT NULL DEFAULT TRUE,
    supports_mobile BOOLEAN NOT NULL DEFAULT TRUE,
    color_schemes JSON NOT NULL DEFAULT (JSON_ARRAY()),
    metadata_json JSON NOT NULL DEFAULT (JSON_OBJECT()),
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_plugins (
    id VARCHAR(128) PRIMARY KEY,
    name VARCHAR(128) NOT NULL,
    version VARCHAR(32) NOT NULL,
    ring INT UNSIGNED NOT NULL DEFAULT 2,
    state ENUM('installed','staged','active','disabled','failed','rolled_back') NOT NULL DEFAULT 'installed',
    settings_json JSON NOT NULL DEFAULT (JSON_OBJECT()),
    installed_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_checkpoints (
    id VARCHAR(64) PRIMARY KEY,
    reason VARCHAR(255) NOT NULL,
    actor_user_id INT UNSIGNED NULL,
    snapshot_json JSON NOT NULL,
    created_at DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_verification_tokens (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NULL,
    type ENUM('email_verify','password_reset','magic_login','email_change','invite') NOT NULL,
    identifier VARCHAR(255) NOT NULL,
    token_hash VARCHAR(128) NOT NULL,
    expires_at DATETIME NOT NULL,
    consumed_at DATETIME NULL,
    created_at DATETIME NOT NULL,
    UNIQUE KEY uq_mr_verif_token_hash (token_hash),
    KEY idx_mr_verif_identifier (type, identifier),
    CONSTRAINT fk_verif_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_settings (
    \`key\` VARCHAR(128) PRIMARY KEY,
    value_json JSON NOT NULL,
    updated_at DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_plugin_kv (
    plugin_id VARCHAR(128) NOT NULL,
    \`key\` VARCHAR(191) NOT NULL,
    value_json JSON NOT NULL,
    expires_at DATETIME NULL,
    updated_at DATETIME NOT NULL,
    UNIQUE KEY uq_mr_plugin_kv (plugin_id, \`key\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_audit_log (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    actor_user_id INT UNSIGNED NULL,
    action VARCHAR(128) NOT NULL,
    target_type VARCHAR(64) NOT NULL,
    target_id VARCHAR(128) NOT NULL,
    ip VARCHAR(45) NOT NULL DEFAULT '',
    metadata_json JSON NOT NULL DEFAULT (JSON_OBJECT()),
    created_at DATETIME NOT NULL,
    KEY idx_mr_audit_actor (actor_user_id),
    KEY idx_mr_audit_target (target_type, target_id),
    KEY idx_mr_audit_created (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_daily_pageviews (
    stat_date VARCHAR(10) PRIMARY KEY,
    logged_in_views INT UNSIGNED NOT NULL DEFAULT 0,
    anonymous_views INT UNSIGNED NOT NULL DEFAULT 0,
    crawler_views INT UNSIGNED NOT NULL DEFAULT 0,
    updated_at DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_user_stats (
    user_id INT UNSIGNED PRIMARY KEY,
    posts_count INT UNSIGNED NOT NULL DEFAULT 0,
    threads_count INT UNSIGNED NOT NULL DEFAULT 0,
    featured_posts_count INT UNSIGNED NOT NULL DEFAULT 0,
    followers_count INT UNSIGNED NOT NULL DEFAULT 0,
    following_count INT UNSIGNED NOT NULL DEFAULT 0,
    online_minutes INT UNSIGNED NOT NULL DEFAULT 0,
    profile_views INT UNSIGNED NOT NULL DEFAULT 0,
    CONSTRAINT fk_stats_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_forums (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    parent_id INT UNSIGNED NULL,
    is_category BOOLEAN NOT NULL DEFAULT FALSE,
    name VARCHAR(128) NOT NULL,
    slug VARCHAR(128) NOT NULL DEFAULT '',
    description TEXT NULL,
    rules TEXT NULL,
    icon_url VARCHAR(512) NULL,
    display_order INT NOT NULL DEFAULT 0,
    visibility ENUM('public','private','unlisted','archived') NOT NULL DEFAULT 'public',
    theme_override_id VARCHAR(128) NULL,
    threads_count INT UNSIGNED NOT NULL DEFAULT 0,
    posts_count INT UNSIGNED NOT NULL DEFAULT 0,
    today_posts_count INT UNSIGNED NOT NULL DEFAULT 0,
    last_post_id INT UNSIGNED NULL,
    metadata_json JSON NOT NULL DEFAULT (JSON_OBJECT()),
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    KEY idx_mr_forums_parent (parent_id, display_order),
    KEY idx_mr_forums_visibility (visibility)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_threads (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    forum_id INT UNSIGNED NOT NULL,
    author_id INT UNSIGNED NULL,
    subject VARCHAR(255) NOT NULL,
    thread_kind VARCHAR(64) NOT NULL DEFAULT 'discussion',
    status ENUM('published','pending_review','draft','hidden','deleted') NOT NULL DEFAULT 'published',
    pin_scope ENUM('none','forum','category','global') NOT NULL DEFAULT 'none',
    is_featured BOOLEAN NOT NULL DEFAULT FALSE,
    is_locked BOOLEAN NOT NULL DEFAULT FALSE,
    views_count INT UNSIGNED NOT NULL DEFAULT 0,
    replies_count INT UNSIGNED NOT NULL DEFAULT 0,
    last_poster_id INT UNSIGNED NULL,
    last_post_at DATETIME NOT NULL,
    metadata_json JSON NOT NULL DEFAULT (JSON_OBJECT()),
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    deleted_at DATETIME NULL,
    KEY idx_mr_threads_forum_listing (forum_id, status, pin_scope, last_post_at),
    KEY idx_mr_threads_author (author_id, created_at),
    CONSTRAINT fk_thread_forum FOREIGN KEY (forum_id) REFERENCES mr_forums(id) ON DELETE CASCADE,
    CONSTRAINT fk_thread_author FOREIGN KEY (author_id) REFERENCES mr_users(id) ON DELETE SET NULL,
    CONSTRAINT fk_thread_lastposter FOREIGN KEY (last_poster_id) REFERENCES mr_users(id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_posts (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    thread_id INT UNSIGNED NOT NULL,
    forum_id INT UNSIGNED NOT NULL,
    author_id INT UNSIGNED NULL,
    is_first BOOLEAN NOT NULL DEFAULT FALSE,
    position INT UNSIGNED NOT NULL DEFAULT 1,
    subject VARCHAR(255) NOT NULL DEFAULT '',
    content_raw MEDIUMTEXT NOT NULL,
    content_format ENUM('markdown','bbcode','html') NOT NULL DEFAULT 'markdown',
    status ENUM('published','pending_review','hidden','deleted') NOT NULL DEFAULT 'published',
    author_ip VARCHAR(45) NOT NULL DEFAULT '',
    is_anonymous BOOLEAN NOT NULL DEFAULT FALSE,
    show_signature BOOLEAN NOT NULL DEFAULT TRUE,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    deleted_at DATETIME NULL,
    KEY idx_mr_posts_thread_pos (thread_id, position),
    KEY idx_mr_posts_author (author_id, created_at),
    CONSTRAINT fk_post_thread FOREIGN KEY (thread_id) REFERENCES mr_threads(id) ON DELETE CASCADE,
    CONSTRAINT fk_post_author FOREIGN KEY (author_id) REFERENCES mr_users(id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_attachments (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    owner_user_id INT UNSIGNED NOT NULL,
    entity_type VARCHAR(32) NOT NULL DEFAULT 'post',
    entity_id INT UNSIGNED NOT NULL DEFAULT 0,
    filename VARCHAR(255) NOT NULL,
    storage_driver ENUM('local','s3','memory') NOT NULL DEFAULT 'local',
    storage_key VARCHAR(512) NOT NULL,
    mime_type VARCHAR(128) NOT NULL DEFAULT 'application/octet-stream',
    file_size BIGINT UNSIGNED NOT NULL DEFAULT 0,
    is_image BOOLEAN NOT NULL DEFAULT FALSE,
    downloads_count INT UNSIGNED NOT NULL DEFAULT 0,
    metadata_json JSON NOT NULL DEFAULT (JSON_OBJECT()),
    created_at DATETIME NOT NULL,
    KEY idx_mr_attach_entity (entity_type, entity_id),
    KEY idx_mr_attach_owner (owner_user_id),
    CONSTRAINT fk_attach_owner FOREIGN KEY (owner_user_id) REFERENCES mr_users(id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_notifications (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    type VARCHAR(64) NOT NULL,
    category VARCHAR(32) NOT NULL DEFAULT 'system',
    actor_user_id INT UNSIGNED NULL,
    title VARCHAR(255) NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    payload_json JSON NOT NULL DEFAULT (JSON_OBJECT()),
    read_at DATETIME NULL,
    created_at DATETIME NOT NULL,
    KEY idx_mr_notif_user_unread (user_id, read_at, created_at),
    CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_tags (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(64) NOT NULL,
    name VARCHAR(64) NOT NULL,
    forum_id INT UNSIGNED NULL,
    color VARCHAR(32) NOT NULL DEFAULT '',
    display_order INT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL,
    UNIQUE KEY uq_mr_tags_scope_slug (forum_id, slug),
    KEY idx_mr_tags_forum (forum_id),
    CONSTRAINT fk_tag_forum FOREIGN KEY (forum_id) REFERENCES mr_forums(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_entity_tags (
    tag_id INT UNSIGNED NOT NULL,
    entity_type VARCHAR(32) NOT NULL,
    entity_id INT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL,
    UNIQUE KEY uq_mr_entity_tag (tag_id, entity_type, entity_id),
    KEY idx_mr_entity_tags_lookup (entity_type, entity_id),
    CONSTRAINT fk_et_tag FOREIGN KEY (tag_id) REFERENCES mr_tags(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_bookmarks (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    target_type VARCHAR(32) NOT NULL,
    target_id INT UNSIGNED NOT NULL,
    note VARCHAR(255) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL,
    UNIQUE KEY uq_mr_bookmark_user_target (user_id, target_type, target_id),
    KEY idx_mr_bookmark_user_time (user_id, created_at),
    CONSTRAINT fk_bm_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_user_relations (
    user_id INT UNSIGNED NOT NULL,
    target_user_id INT UNSIGNED NOT NULL,
    relation_type ENUM('follow','block') NOT NULL,
    created_at DATETIME NOT NULL,
    UNIQUE KEY uq_mr_user_relation (user_id, target_user_id, relation_type),
    KEY idx_mr_user_relation_target (target_user_id, relation_type),
    CONSTRAINT fk_rel_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE,
    CONSTRAINT fk_rel_target FOREIGN KEY (target_user_id) REFERENCES mr_users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_reactions (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    entity_type VARCHAR(32) NOT NULL,
    entity_id INT UNSIGNED NOT NULL,
    reaction VARCHAR(32) NOT NULL,
    weight INT NOT NULL DEFAULT 1,
    reason VARCHAR(255) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL,
    UNIQUE KEY uq_mr_reaction_unique (user_id, entity_type, entity_id, reaction),
    KEY idx_mr_reaction_entity (entity_type, entity_id),
    CONSTRAINT fk_react_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_announcements (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    author_id INT UNSIGNED NOT NULL,
    title VARCHAR(255) NOT NULL,
    content TEXT NOT NULL,
    scope_forum_ids JSON NOT NULL DEFAULT (JSON_ARRAY()),
    display_order INT NOT NULL DEFAULT 0,
    starts_at DATETIME NOT NULL,
    ends_at DATETIME NULL,
    created_at DATETIME NOT NULL,
    KEY idx_mr_announcements_window (starts_at, ends_at),
    CONSTRAINT fk_ann_author FOREIGN KEY (author_id) REFERENCES mr_users(id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_reports (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    reporter_id INT UNSIGNED NOT NULL,
    target_type VARCHAR(32) NOT NULL,
    target_id INT UNSIGNED NOT NULL,
    reason TEXT NOT NULL,
    status ENUM('open','resolved','dismissed') NOT NULL DEFAULT 'open',
    resolved_by INT UNSIGNED NULL,
    resolution_note VARCHAR(255) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL,
    resolved_at DATETIME NULL,
    KEY idx_mr_reports_status (status, created_at),
    KEY idx_mr_reports_target (target_type, target_id),
    CONSTRAINT fk_rep_reporter FOREIGN KEY (reporter_id) REFERENCES mr_users(id) ON DELETE CASCADE,
    CONSTRAINT fk_rep_resolver FOREIGN KEY (resolved_by) REFERENCES mr_users(id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_content_filters (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    pattern VARCHAR(255) NOT NULL,
    match_type ENUM('literal','regex') NOT NULL DEFAULT 'literal',
    action ENUM('replace','moderate','block') NOT NULL DEFAULT 'replace',
    replacement VARCHAR(255) NOT NULL DEFAULT '***',
    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at DATETIME NOT NULL,
    KEY idx_mr_filters_enabled (is_enabled)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_search_logs (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    query_normalized VARCHAR(128) NOT NULL,
    user_id INT UNSIGNED NULL,
    visitor_key VARCHAR(64) NOT NULL,
    results_count INT UNSIGNED NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL,
    KEY idx_mr_search_logs_created_query (created_at, query_normalized)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_currencies (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(32) NOT NULL,
    name VARCHAR(64) NOT NULL,
    unit VARCHAR(32) NOT NULL DEFAULT '',
    icon_url VARCHAR(512) NULL,
    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    legacy_slot INT UNSIGNED NULL,
    metadata_json JSON NOT NULL DEFAULT (JSON_OBJECT()),
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    UNIQUE KEY uq_mr_currencies_code (code),
    UNIQUE KEY uq_mr_currencies_legacy_slot (legacy_slot)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_user_balances (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    currency_id INT UNSIGNED NOT NULL,
    balance BIGINT NOT NULL DEFAULT 0,
    updated_at DATETIME NOT NULL,
    UNIQUE KEY uq_mr_user_balance (user_id, currency_id),
    KEY idx_mr_user_balance_currency (currency_id),
    CONSTRAINT fk_bal_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE,
    CONSTRAINT fk_bal_curr FOREIGN KEY (currency_id) REFERENCES mr_currencies(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_credit_ledger (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    currency_id INT UNSIGNED NOT NULL,
    delta BIGINT NOT NULL,
    balance_after BIGINT NOT NULL,
    operation VARCHAR(64) NOT NULL,
    reference_type VARCHAR(64) NULL,
    reference_id VARCHAR(128) NULL,
    reason VARCHAR(255) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL,
    KEY idx_mr_credit_ledger_user (user_id, currency_id, created_at),
    CONSTRAINT fk_led_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE,
    CONSTRAINT fk_led_curr FOREIGN KEY (currency_id) REFERENCES mr_currencies(id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_dm_conversations (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    type ENUM('direct','group') NOT NULL DEFAULT 'direct',
    subject VARCHAR(255) NOT NULL DEFAULT '',
    creator_id INT UNSIGNED NOT NULL,
    last_message_at DATETIME NOT NULL,
    created_at DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_dm_participants (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    conversation_id INT UNSIGNED NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    last_read_message_id INT UNSIGNED NOT NULL DEFAULT 0,
    unread_count INT UNSIGNED NOT NULL DEFAULT 0,
    is_muted BOOLEAN NOT NULL DEFAULT FALSE,
    joined_at DATETIME NOT NULL,
    UNIQUE KEY uq_mr_dm_participant (conversation_id, user_id),
    KEY idx_mr_dm_user (user_id),
    CONSTRAINT fk_dmp_conv FOREIGN KEY (conversation_id) REFERENCES mr_dm_conversations(id) ON DELETE CASCADE,
    CONSTRAINT fk_dmp_user FOREIGN KEY (user_id) REFERENCES mr_users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS mr_dm_messages (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    conversation_id INT UNSIGNED NOT NULL,
    sender_id INT UNSIGNED NOT NULL,
    body TEXT NOT NULL,
    created_at DATETIME NOT NULL,
    deleted_at DATETIME NULL,
    KEY idx_mr_dm_msg_conv_time (conversation_id, created_at),
    CONSTRAINT fk_dmm_conv FOREIGN KEY (conversation_id) REFERENCES mr_dm_conversations(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

export interface EnsureMysqlSchemaOptions {
  readonly installCompatViews?: boolean;
  readonly legacyTablePrefix?: string;
  readonly seedSystemRoles?: boolean;
}

/**
 * Idempotently creates all Moiradi MySQL tables (`mr_*`), Discuz! read-only
 * compatibility views (`pre_*`), and default RBAC system roles (`admin`,
 * `super_moderator`, `moderator`, `member`, `guest`).
 */
export async function ensureMysqlSchema(
  pool: Pool,
  options: EnsureMysqlSchemaOptions = {},
): Promise<void> {
  const conn = await pool.getConnection();
  try {
    for (const ddl of MYSQL_SCHEMA_DDL) {
      await conn.execute(ddl);
    }

    if (options.installCompatViews !== false) {
      const views = generateCompatViewsSql(options.legacyTablePrefix ?? 'pre_');
      for (const viewSql of views) {
        await conn.query(viewSql);
      }
    }

    if (options.seedSystemRoles !== false) {
      const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
      const defaultRoles: ReadonlyArray<readonly [number, string, string, string, number]> = [
        [1, 'admin', 'Administrator', '#e53e3e', 100],
        [2, 'super_moderator', 'Super Moderator', '#dd6b20', 80],
        [3, 'moderator', 'Moderator', '#3182ce', 60],
        [4, 'member', 'Member', '#38a169', 10],
        [7, 'guest', 'Guest', '#718096', 0],
      ];
      for (const [id, slug, name, color, priority] of defaultRoles) {
        await conn.execute(
          `INSERT IGNORE INTO mr_roles (id, slug, name, color, priority, is_system, metadata_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, '{}', ?, ?)`,
          [id, slug, name, color, priority, now, now],
        );
      }
    }
  } finally {
    conn.release();
  }
}
