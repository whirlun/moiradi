const VALID_PREFIX_RE = /^[a-zA-Z0-9_]+$/;
const ATTACHMENT_SHARD_COUNT = 10;
const LEGACY_EXTCREDIT_SLOTS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

function assertValidPrefix(prefix: string): void {
  if (!VALID_PREFIX_RE.test(prefix)) {
    throw new Error(`Invalid legacy table prefix: "${prefix}"`);
  }
}

function buildExtcreditProjectionSql(): string {
  return LEGACY_EXTCREDIT_SLOTS.map(
    (slot) =>
      `  COALESCE((SELECT b.balance FROM \`mr_user_balances\` b INNER JOIN \`mr_currencies\` c ON c.id = b.currency_id WHERE b.user_id = s.user_id AND c.legacy_slot = ${slot} AND c.is_enabled = 1 LIMIT 1), 0) AS extcredits${slot}`,
  ).join(',\n');
}

export interface CompatViewDefinition {
  readonly viewName: string;
  readonly sql: string;
}

/**
 * Generates SQL SECURITY INVOKER views in the same single database so @moiradi/plugin-php-compat
 * can run legacy Discuz! SQL JOINs against clean, modernized mr_* tables.
 *
 * All Discuz! legacy quirks (extcredits1..8, negative displayorder/invisible, denormalized author
 * strings, attachment 0..9 sharding) live EXCLUSIVELY in these views and never leak into mr_*.
 */
export function generateCompatViewsSql(legacyPrefix = 'pre_'): readonly CompatViewDefinition[] {
  assertValidPrefix(legacyPrefix);

  const coreViews: CompatViewDefinition[] = [
    {
      viewName: `${legacyPrefix}common_member`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}common_member\` AS
SELECT
  u.id AS uid,
  COALESCE(u.email, '') AS email,
  LEFT(u.username, 15) AS username,
  '' AS password,
  '' AS secmobicc,
  '' AS secmobile,
  CASE WHEN u.status = 'active' THEN 0 ELSE -1 END AS status,
  CASE WHEN u.email_verified_at IS NOT NULL THEN 1 ELSE 0 END AS emailstatus,
  CASE WHEN u.avatar_url IS NOT NULL AND u.avatar_url != '' THEN 1 ELSE 0 END AS avatarstatus,
  0 AS secmobilestatus,
  CASE
    WHEN EXISTS (SELECT 1 FROM \`mr_role_assignments\` ra INNER JOIN \`mr_roles\` r ON r.id = ra.role_id WHERE ra.user_id = u.id AND r.slug = 'admin') THEN 1
    WHEN EXISTS (SELECT 1 FROM \`mr_role_assignments\` ra INNER JOIN \`mr_roles\` r ON r.id = ra.role_id WHERE ra.user_id = u.id AND r.slug = 'super_moderator') THEN 2
    WHEN EXISTS (SELECT 1 FROM \`mr_role_assignments\` ra INNER JOIN \`mr_roles\` r ON r.id = ra.role_id WHERE ra.user_id = u.id AND r.slug = 'moderator') THEN 3
    ELSE 0
  END AS adminid,
  COALESCE((SELECT ra.role_id FROM \`mr_role_assignments\` ra WHERE ra.user_id = u.id AND ra.is_primary = 1 LIMIT 1), 10) AS groupid,
  0 AS groupexpiry,
  '' AS extgroupids,
  UNIX_TIMESTAMP(u.created_at) AS regdate,
  0 AS credits,
  0 AS notifysound,
  '' AS timeoffset,
  0 AS newpm,
  0 AS newprompt,
  0 AS accessmasks,
  CASE WHEN EXISTS (SELECT 1 FROM \`mr_role_assignments\` ra INNER JOIN \`mr_roles\` r ON r.id = ra.role_id WHERE ra.user_id = u.id AND r.slug = 'admin') THEN 1 ELSE 0 END AS allowadmincp,
  0 AS onlyacceptfriendpm,
  0 AS conisbind,
  CASE WHEN u.status = 'suspended' THEN 1 ELSE 0 END AS freeze
FROM \`mr_users\` u;`,
    },
    {
      viewName: `${legacyPrefix}common_member_count`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}common_member_count\` AS
SELECT
  s.user_id AS uid,
${buildExtcreditProjectionSql()},
  0 AS friends,
  s.posts_count AS posts,
  s.threads_count AS threads,
  s.featured_posts_count AS digestposts,
  0 AS doings,
  0 AS blogs,
  0 AS albums,
  0 AS sharings,
  0 AS attachsize,
  s.profile_views AS views,
  s.online_minutes AS oltime,
  0 AS todayattachs,
  0 AS todayattachsize,
  0 AS feeds,
  s.followers_count AS follower,
  s.following_count AS following,
  0 AS newfollower,
  0 AS blacklist
FROM \`mr_user_stats\` s;`,
    },
    {
      viewName: `${legacyPrefix}common_usergroup`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}common_usergroup\` AS
SELECT
  r.id AS groupid,
  CASE
    WHEN r.slug = 'admin' THEN 1
    WHEN r.slug = 'super_moderator' THEN 2
    WHEN r.slug = 'moderator' THEN 3
    ELSE 0
  END AS radminid,
  CASE WHEN r.is_system = 1 THEN 'system' ELSE 'member' END AS type,
  r.name AS grouptitle,
  0 AS creditshigher,
  0 AS creditslower,
  0 AS stars,
  r.color,
  r.icon,
  r.priority AS readaccess
FROM \`mr_roles\` r;`,
    },
    {
      viewName: `${legacyPrefix}forum_forum`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}forum_forum\` AS
SELECT
  f.id AS fid,
  COALESCE(f.parent_id, 0) AS fup,
  CASE
    WHEN f.is_category = 1 THEN 'group'
    WHEN f.parent_id IS NOT NULL THEN 'forum'
    ELSE 'forum'
  END AS type,
  f.name,
  CASE
    WHEN f.visibility = 'public' THEN 1
    WHEN f.visibility = 'unlisted' THEN 1
    ELSE 0
  END AS status,
  f.display_order AS displayorder,
  0 AS styleid,
  f.threads_count AS threads,
  f.posts_count AS posts,
  f.today_posts_count AS todayposts
FROM \`mr_forums\` f;`,
    },
    {
      viewName: `${legacyPrefix}forum_thread`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}forum_thread\` AS
SELECT
  t.id AS tid,
  t.forum_id AS fid,
  0 AS posttableid,
  0 AS typeid,
  0 AS readperm,
  0 AS price,
  COALESCE((SELECT u.username FROM \`mr_users\` u WHERE u.id = t.author_id LIMIT 1), '') AS author,
  COALESCE(t.author_id, 0) AS authorid,
  t.subject,
  UNIX_TIMESTAMP(t.created_at) AS dateline,
  UNIX_TIMESTAMP(t.last_post_at) AS lastpost,
  COALESCE((SELECT u.username FROM \`mr_users\` u WHERE u.id = t.last_poster_id LIMIT 1), '') AS lastposter,
  t.views_count AS views,
  t.replies_count AS replies,
  CASE
    WHEN t.status = 'deleted' THEN -1
    WHEN t.status = 'pending_review' THEN -2
    WHEN t.status = 'draft' THEN -4
    WHEN t.status = 'hidden' THEN -3
    WHEN t.pin_scope = 'global' THEN 3
    WHEN t.pin_scope = 'category' THEN 2
    WHEN t.pin_scope = 'forum' THEN 1
    ELSE 0
  END AS displayorder,
  CASE WHEN t.is_featured = 1 THEN 1 ELSE 0 END AS digest,
  CASE WHEN t.is_locked = 1 THEN 1 ELSE 0 END AS closed,
  0 AS attachment
FROM \`mr_threads\` t;`,
    },
    {
      viewName: `${legacyPrefix}forum_post`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}forum_post\` AS
SELECT
  p.id AS pid,
  p.forum_id AS fid,
  p.thread_id AS tid,
  CASE WHEN p.is_first = 1 THEN 1 ELSE 0 END AS first,
  COALESCE((SELECT u.username FROM \`mr_users\` u WHERE u.id = p.author_id LIMIT 1), '') AS author,
  COALESCE(p.author_id, 0) AS authorid,
  p.subject,
  UNIX_TIMESTAMP(p.created_at) AS dateline,
  p.content_raw AS message,
  p.author_ip AS useip,
  CASE
    WHEN p.status = 'deleted' THEN -1
    WHEN p.status = 'pending_review' THEN -2
    WHEN p.status = 'hidden' THEN -3
    ELSE 0
  END AS invisible,
  CASE WHEN p.is_anonymous = 1 THEN 1 ELSE 0 END AS anonymous,
  CASE WHEN p.show_signature = 1 THEN 1 ELSE 0 END AS usesig,
  p.position
FROM \`mr_posts\` p;`,
    },
    {
      viewName: `${legacyPrefix}forum_attachment`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}forum_attachment\` AS
SELECT
  a.id AS aid,
  COALESCE((SELECT p.thread_id FROM \`mr_posts\` p WHERE p.id = a.entity_id AND a.entity_type = 'post' LIMIT 1), 0) AS tid,
  CASE WHEN a.entity_type = 'post' THEN a.entity_id ELSE 0 END AS pid,
  a.owner_user_id AS uid,
  (a.entity_id % ${ATTACHMENT_SHARD_COUNT}) AS tableid,
  a.downloads_count AS downloads
FROM \`mr_attachments\` a
WHERE a.entity_type = 'post';`,
    },
  ];

  const attachmentShardViews: CompatViewDefinition[] = Array.from(
    { length: ATTACHMENT_SHARD_COUNT },
    (_, shard) => ({
      viewName: `${legacyPrefix}forum_attachment_${shard}`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}forum_attachment_${shard}\` AS
SELECT
  a.id AS aid,
  COALESCE((SELECT p.thread_id FROM \`mr_posts\` p WHERE p.id = a.entity_id LIMIT 1), 0) AS tid,
  a.entity_id AS pid,
  a.owner_user_id AS uid,
  UNIX_TIMESTAMP(a.created_at) AS dateline,
  a.filename,
  a.file_size AS filesize,
  a.storage_key AS attachment,
  CASE WHEN a.storage_driver = 's3' THEN 1 ELSE 0 END AS remote,
  0 AS readperm,
  0 AS price,
  CASE WHEN a.is_image = 1 THEN 1 ELSE 0 END AS isimage,
  0 AS width
FROM \`mr_attachments\` a
WHERE a.entity_type = 'post' AND (a.entity_id % ${ATTACHMENT_SHARD_COUNT}) = ${shard};`,
    }),
  );

  return [...coreViews, ...attachmentShardViews];
}

export function generateCompatTeardownSql(legacyPrefix = 'pre_'): readonly string[] {
  return generateCompatViewsSql(legacyPrefix).map((v) => `DROP VIEW IF EXISTS \`${v.viewName}\`;`);
}
