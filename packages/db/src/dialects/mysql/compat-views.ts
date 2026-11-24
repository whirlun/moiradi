const VALID_PREFIX_RE = /^[a-zA-Z0-9_]+$/;
const ATTACHMENT_SHARD_COUNT = 10;

function assertValidPrefix(prefix: string): void {
  if (!VALID_PREFIX_RE.test(prefix)) {
    throw new Error(`Invalid legacy table prefix: "${prefix}"`);
  }
}

export interface CompatViewDefinition {
  readonly viewName: string;
  readonly sql: string;
}

/**
 * Generates ALGORITHM=MERGE SQL SECURITY INVOKER views in the same single database
 * so @moiradi/plugin-php-compat can run legacy Discuz! SQL JOINs against mr_* tables
 * without requiring CREATE DATABASE privileges or a brittle PHP SQL SELECT rewriter.
 */
export function generateCompatViewsSql(legacyPrefix = 'pre_'): readonly CompatViewDefinition[] {
  assertValidPrefix(legacyPrefix);

  const coreViews: CompatViewDefinition[] = [
    {
      viewName: `${legacyPrefix}common_member`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}common_member\` AS
SELECT
  id AS uid,
  COALESCE(email, '') AS email,
  LEFT(username, 15) AS username,
  '' AS password,
  '' AS secmobicc,
  '' AS secmobile,
  CASE WHEN status = 'active' THEN 0 ELSE -1 END AS status,
  CASE WHEN email_verified_at IS NOT NULL THEN 1 ELSE 0 END AS emailstatus,
  CASE WHEN avatar_url IS NOT NULL AND avatar_url != '' THEN 1 ELSE 0 END AS avatarstatus,
  0 AS secmobilestatus,
  admin_role AS adminid,
  primary_group_id AS groupid,
  COALESCE(UNIX_TIMESTAMP(group_expires_at), 0) AS groupexpiry,
  '' AS extgroupids,
  UNIX_TIMESTAMP(created_at) AS regdate,
  credits AS credits,
  0 AS notifysound,
  '' AS timeoffset,
  0 AS newpm,
  0 AS newprompt,
  0 AS accessmasks,
  CASE WHEN admin_role = 1 THEN 1 ELSE 0 END AS allowadmincp,
  0 AS onlyacceptfriendpm,
  0 AS conisbind,
  CASE WHEN status = 'suspended' THEN 1 ELSE 0 END AS freeze
FROM \`mr_users\`;`,
    },
    {
      viewName: `${legacyPrefix}common_member_count`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}common_member_count\` AS
SELECT
  user_id AS uid,
  extcredits1,
  extcredits2,
  extcredits3,
  extcredits4,
  extcredits5,
  extcredits6,
  extcredits7,
  extcredits8,
  friends,
  posts,
  threads,
  digest_posts AS digestposts,
  0 AS doings,
  0 AS blogs,
  0 AS albums,
  0 AS sharings,
  0 AS attachsize,
  views,
  online_minutes AS oltime,
  0 AS todayattachs,
  0 AS todayattachsize,
  0 AS feeds,
  followers AS follower,
  following,
  0 AS newfollower,
  0 AS blacklist
FROM \`mr_user_stats\`;`,
    },
    {
      viewName: `${legacyPrefix}common_usergroup`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}common_usergroup\` AS
SELECT
  id AS groupid,
  admin_role AS radminid,
  type,
  title AS grouptitle,
  credit_higher AS creditshigher,
  credit_lower AS creditslower,
  stars,
  color,
  icon,
  read_access AS readaccess
FROM \`mr_user_groups\`;`,
    },
    {
      viewName: `${legacyPrefix}forum_forum`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}forum_forum\` AS
SELECT
  id AS fid,
  parent_id AS fup,
  type,
  name,
  status,
  display_order AS displayorder,
  0 AS styleid,
  threads_count AS threads,
  posts_count AS posts,
  today_posts_count AS todayposts
FROM \`mr_forums\`;`,
    },
    {
      viewName: `${legacyPrefix}forum_thread`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}forum_thread\` AS
SELECT
  id AS tid,
  forum_id AS fid,
  0 AS posttableid,
  type_id AS typeid,
  read_perm AS readperm,
  price,
  author_name AS author,
  author_id AS authorid,
  subject,
  UNIX_TIMESTAMP(created_at) AS dateline,
  UNIX_TIMESTAMP(last_post_at) AS lastpost,
  last_poster_name AS lastposter,
  views,
  replies,
  display_order AS displayorder,
  digest,
  CASE WHEN is_closed THEN 1 ELSE 0 END AS closed,
  has_attachment AS attachment
FROM \`mr_threads\`;`,
    },
    {
      viewName: `${legacyPrefix}forum_post`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}forum_post\` AS
SELECT
  id AS pid,
  forum_id AS fid,
  thread_id AS tid,
  CASE WHEN is_first THEN 1 ELSE 0 END AS first,
  author_name AS author,
  author_id AS authorid,
  subject,
  UNIX_TIMESTAMP(created_at) AS dateline,
  content_raw AS message,
  author_ip AS useip,
  invisible,
  CASE WHEN anonymous THEN 1 ELSE 0 END AS anonymous,
  CASE WHEN usesig THEN 1 ELSE 0 END AS usesig,
  position
FROM \`mr_posts\`;`,
    },
    {
      viewName: `${legacyPrefix}forum_attachment`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}forum_attachment\` AS
SELECT
  id AS aid,
  thread_id AS tid,
  post_id AS pid,
  user_id AS uid,
  (thread_id % ${ATTACHMENT_SHARD_COUNT}) AS tableid,
  downloads
FROM \`mr_attachments\`;`,
    },
  ];

  const attachmentShardViews: CompatViewDefinition[] = Array.from(
    { length: ATTACHMENT_SHARD_COUNT },
    (_, shard) => ({
      viewName: `${legacyPrefix}forum_attachment_${shard}`,
      sql: `CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER VIEW \`${legacyPrefix}forum_attachment_${shard}\` AS
SELECT
  id AS aid,
  thread_id AS tid,
  post_id AS pid,
  user_id AS uid,
  UNIX_TIMESTAMP(created_at) AS dateline,
  filename,
  file_size AS filesize,
  storage_path AS attachment,
  CASE WHEN is_remote THEN 1 ELSE 0 END AS remote,
  read_perm AS readperm,
  price,
  CASE WHEN is_image THEN 1 ELSE 0 END AS isimage,
  width
FROM \`mr_attachments\`
WHERE (thread_id % ${ATTACHMENT_SHARD_COUNT}) = ${shard};`,
    }),
  );

  return [...coreViews, ...attachmentShardViews];
}

export function generateCompatTeardownSql(legacyPrefix = 'pre_'): readonly string[] {
  return generateCompatViewsSql(legacyPrefix).map((v) => `DROP VIEW IF EXISTS \`${v.viewName}\`;`);
}
