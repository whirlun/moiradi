const VALID_IDENT_RE = /^[a-zA-Z0-9_]+$/;
const SHARD_COUNT = 10;
const EXTCREDIT_SLOTS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

export interface DiscuzImportOptions {
  readonly discuzPrefix?: string;
  readonly ucenterPrefix?: string;
  readonly sourceSchema?: string;
  readonly includeArchiveTables?: boolean;
  /** Numbered Discuz! thread-split archive table IDs (e.g. [1, 2] for pre_forum_thread_1, pre_forum_thread_2). */
  readonly threadArchiveTableIds?: readonly number[];
  /** Numbered Discuz! post-split table IDs (e.g. [1, 2] for pre_forum_post_1, pre_forum_post_2). */
  readonly postSplitTableIds?: readonly number[];
}

export interface ImportStep {
  readonly id: string;
  readonly description: string;
  readonly statements: readonly string[];
}

function assertValidIdent(label: string, value: string): void {
  if (!VALID_IDENT_RE.test(value)) {
    throw new Error(`Invalid ${label}: "${value}"`);
  }
}

/**
 * Builds a deterministic, idempotent 19-step SQL migration plan that imports
 * Discuz! X3.5 (`pre_*` + `*_archive`) and UCenter (`pre_ucenter_*`) data into
 * Moiradi's clean `mr_*` schema:
 *  - Preserves legacy IDs (uid, fid, tid, pid, aid) 1:1
 *  - Imports both active and archived member tables via separate statements (collation-safe)
 *  - Migrates UCenter password hashes (MD5 or X3.5 bcrypt), salts, and security questions
 *  - Preserves guest/deleted-author threads & posts (authorid=0 -> NULL)
 *  - Unifies 10-way attachment shards and 10-way UCenter PM shards into single indexed tables
 */
export function buildDiscuzImportPlan(options: DiscuzImportOptions = {}): readonly ImportStep[] {
  const dp = options.discuzPrefix ?? 'pre_';
  const up = options.ucenterPrefix ?? 'pre_ucenter_';
  const includeArchives = options.includeArchiveTables ?? true;
  const threadArchiveIds = options.threadArchiveTableIds ?? [];
  const postSplitIds = options.postSplitTableIds ?? [];
  assertValidIdent('Discuz table prefix', dp);
  assertValidIdent('UCenter table prefix', up);
  if (options.sourceSchema !== undefined) {
    assertValidIdent('source schema', options.sourceSchema);
  }
  for (const id of [...threadArchiveIds, ...postSplitIds]) {
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error(`Invalid split table ID: ${String(id)}`);
    }
  }

  const threadSources = [
    `${dp}forum_thread`,
    ...threadArchiveIds.map((id) => `${dp}forum_thread_${id}`),
  ];
  const postSources = [`${dp}forum_post`, ...postSplitIds.map((id) => `${dp}forum_post_${id}`)];

  const tbl = (name: string): string =>
    options.sourceSchema ? `\`${options.sourceSchema}\`.\`${name}\`` : `\`${name}\``;

  const memberSources = includeArchives
    ? [`${dp}common_member`, `${dp}common_member_archive`]
    : [`${dp}common_member`];
  const memberCountSources = includeArchives
    ? [`${dp}common_member_count`, `${dp}common_member_count_archive`]
    : [`${dp}common_member_count`];
  const memberProfilePairs = includeArchives
    ? [
        [`${dp}common_member_profile`, `${dp}common_member_field_forum`],
        [`${dp}common_member_profile_archive`, `${dp}common_member_field_forum_archive`],
      ]
    : [[`${dp}common_member_profile`, `${dp}common_member_field_forum`]];

  const attachmentShardInserts = Array.from({ length: SHARD_COUNT }, (_, shard) => {
    return `INSERT IGNORE INTO \`mr_attachments\`
  (id, owner_user_id, entity_type, entity_id, filename, storage_driver, storage_key, mime_type, file_size, is_image, downloads_count, metadata_json, created_at)
SELECT
  a.aid,
  a.uid,
  'post',
  a.pid,
  a.filename,
  CASE WHEN a.remote = 1 THEN 's3' ELSE 'local' END,
  a.attachment,
  'application/octet-stream',
  a.filesize,
  CASE WHEN a.isimage != 0 THEN 1 ELSE 0 END,
  COALESCE(idx.downloads, 0),
  JSON_OBJECT('width', a.width, 'legacyTid', a.tid),
  FROM_UNIXTIME(GREATEST(a.dateline, 1))
FROM ${tbl(`${dp}forum_attachment_${shard}`)} a
INNER JOIN \`mr_users\` u ON u.id = a.uid
LEFT JOIN ${tbl(`${dp}forum_attachment`)} idx ON idx.aid = a.aid;`;
  });

  const pmShardInserts = Array.from({ length: SHARD_COUNT }, (_, shard) => {
    return `INSERT IGNORE INTO \`mr_dm_messages\`
  (id, conversation_id, sender_id, body, created_at)
SELECT
  m.pmid,
  m.plid,
  m.authorid,
  m.message,
  FROM_UNIXTIME(GREATEST(m.dateline, 1))
FROM ${tbl(`${up}pm_messages_${shard}`)} m
INNER JOIN \`mr_dm_conversations\` c ON c.id = m.plid;`;
  });

  const balanceInserts = memberCountSources.flatMap((countTable) =>
    EXTCREDIT_SLOTS.map(
      (slot) => `INSERT IGNORE INTO \`mr_user_balances\`
  (user_id, currency_id, balance, updated_at)
SELECT
  c.uid,
  cur.id,
  c.extcredits${slot},
  NOW()
FROM ${tbl(countTable)} c
INNER JOIN \`mr_users\` u ON u.id = c.uid
INNER JOIN \`mr_currencies\` cur ON cur.legacy_slot = ${slot}
WHERE c.extcredits${slot} != 0;`,
    ),
  );

  return [
    {
      id: 'roles',
      description: 'Import Discuz usergroups into normalized mr_roles (collision-safe slugs)',
      statements: [
        `INSERT IGNORE INTO \`mr_roles\`
  (id, slug, name, color, icon, priority, is_system, metadata_json, created_at, updated_at)
SELECT
  g.groupid,
  CASE
    WHEN g.groupid = 1 THEN 'admin'
    WHEN g.groupid = 2 THEN 'super_moderator'
    WHEN g.groupid = 3 THEN 'moderator'
    ELSE CONCAT('group_', g.groupid)
  END,
  g.grouptitle,
  g.color,
  g.icon,
  COALESCE(gf.readaccess, 0),
  CASE WHEN g.type = 'system' THEN 1 ELSE 0 END,
  JSON_OBJECT('legacyType', g.type, 'legacyRadminId', g.radminid),
  NOW(),
  NOW()
FROM ${tbl(`${dp}common_usergroup`)} g
LEFT JOIN ${tbl(`${dp}common_usergroup_field`)} gf ON gf.groupid = g.groupid;`,
      ],
    },
    {
      id: 'users',
      description:
        'Import active and archived members merged with UCenter into mr_users (preserving uid 1:1)',
      statements: memberSources.map(
        (memberTable) => `INSERT IGNORE INTO \`mr_users\`
  (id, username, display_name, email, email_verified_at, status, timezone, locale, created_at, updated_at)
SELECT
  m.uid,
  m.username,
  m.username,
  COALESCE(NULLIF(m.email COLLATE utf8mb4_unicode_ci, ''), NULLIF(u.email COLLATE utf8mb4_unicode_ci, '')),
  CASE WHEN m.emailstatus = 1 THEN FROM_UNIXTIME(GREATEST(m.regdate, 1)) ELSE NULL END,
  CASE
    WHEN m.freeze > 0 THEN 'suspended'
    WHEN m.status < 0 THEN 'banned'
    ELSE 'active'
  END,
  'UTC',
  'zh-CN',
  FROM_UNIXTIME(GREATEST(m.regdate, 1)),
  NOW()
FROM ${tbl(memberTable)} m
LEFT JOIN ${tbl(`${up}members`)} u ON u.uid = m.uid;`,
      ),
    },
    {
      id: 'credentials',
      description:
        'Import UCenter password hashes (MD5 or X3.5 bcrypt), salts, and legacy security questions',
      statements: [
        `INSERT IGNORE INTO \`mr_user_credentials\`
  (user_id, password_hash, legacy_uc_hash, legacy_uc_salt, legacy_uc_secques, password_updated_at)
SELECT
  u.uid,
  NULL,
  NULLIF(u.password, ''),
  NULLIF(u.salt, ''),
  NULLIF(u.secques, ''),
  FROM_UNIXTIME(GREATEST(u.regdate, 1))
FROM ${tbl(`${up}members`)} u
INNER JOIN \`mr_users\` m ON m.id = u.uid;`,
      ],
    },
    {
      id: 'user-profiles',
      description: 'Import active & archived member profiles and signatures into mr_user_profiles',
      statements: memberProfilePairs.map(
        ([profileTable, fieldForumTable]) => `INSERT IGNORE INTO \`mr_user_profiles\`
  (user_id, bio, location, website, signature_raw, signature_html, custom_fields)
SELECT
  p.uid,
  NULLIF(p.bio, ''),
  NULLIF(TRIM(CONCAT_WS(' ', p.resideprovince, p.residecity)), ''),
  NULLIF(p.site, ''),
  NULLIF(ff.sightml, ''),
  NULLIF(ff.sightml, ''),
  JSON_OBJECT('legacyGender', COALESCE(p.gender, 0))
FROM ${tbl(profileTable ?? `${dp}common_member_profile`)} p
INNER JOIN \`mr_users\` u ON u.id = p.uid
LEFT JOIN ${tbl(fieldForumTable ?? `${dp}common_member_field_forum`)} ff ON ff.uid = p.uid;`,
      ),
    },
    {
      id: 'role-assignments',
      description: 'Assign primary roles from common_member(+archive) and forum_moderator scopes',
      statements: [
        ...memberSources.map(
          (memberTable) => `INSERT IGNORE INTO \`mr_role_assignments\`
  (user_id, role_id, scope_type, scope_id, is_primary, expires_at, created_at)
SELECT
  m.uid,
  m.groupid,
  'global',
  NULL,
  1,
  CASE WHEN m.groupexpiry > 0 THEN FROM_UNIXTIME(m.groupexpiry) ELSE NULL END,
  NOW()
FROM ${tbl(memberTable)} m
INNER JOIN \`mr_users\` u ON u.id = m.uid
INNER JOIN \`mr_roles\` r ON r.id = m.groupid;`,
        ),
        `INSERT IGNORE INTO \`mr_role_assignments\`
  (user_id, role_id, scope_type, scope_id, is_primary, expires_at, created_at)
SELECT
  fm.uid,
  r.id,
  'forum',
  CAST(fm.fid AS CHAR),
  0,
  NULL,
  NOW()
FROM ${tbl(`${dp}forum_moderator`)} fm
INNER JOIN \`mr_users\` u ON u.id = fm.uid
INNER JOIN \`mr_roles\` r ON r.slug = 'moderator';`,
      ],
    },
    {
      id: 'user-stats',
      description: 'Import active & archived activity counters into mr_user_stats',
      statements: memberCountSources.map(
        (countTable) => `INSERT IGNORE INTO \`mr_user_stats\`
  (user_id, posts_count, threads_count, featured_posts_count, followers_count, following_count, online_minutes, profile_views)
SELECT
  c.uid,
  c.posts,
  c.threads,
  c.digestposts,
  c.follower,
  c.following,
  c.oltime,
  c.views
FROM ${tbl(countTable)} c
INNER JOIN \`mr_users\` u ON u.id = c.uid;`,
      ),
    },
    {
      id: 'currencies-and-balances',
      description: 'Seed legacy extcredits1..8 currencies and normalize non-zero user balances',
      statements: [
        ...EXTCREDIT_SLOTS.map(
          (slot) => `INSERT IGNORE INTO \`mr_currencies\`
  (code, name, unit, is_enabled, legacy_slot, metadata_json, created_at, updated_at)
VALUES ('extcredits${slot}', 'Credit ${slot}', '', 1, ${slot}, JSON_OBJECT('importedFromDiscuz', true), NOW(), NOW());`,
        ),
        ...balanceInserts,
      ],
    },
    {
      id: 'forums',
      description: 'Import forums and categories into mr_forums',
      statements: [
        `INSERT IGNORE INTO \`mr_forums\`
  (id, parent_id, is_category, name, slug, description, rules, display_order, visibility, threads_count, posts_count, today_posts_count, metadata_json, created_at, updated_at)
SELECT
  f.fid,
  NULLIF(f.fup, 0),
  CASE WHEN f.type = 'group' THEN 1 ELSE 0 END,
  f.name,
  CONCAT('forum-', f.fid),
  ff.description,
  ff.rules,
  f.displayorder,
  CASE WHEN f.status = 1 THEN 'public' ELSE 'private' END,
  f.threads,
  f.posts,
  f.todayposts,
  JSON_OBJECT('legacyType', f.type),
  NOW(),
  NOW()
FROM ${tbl(`${dp}forum_forum`)} f
LEFT JOIN ${tbl(`${dp}forum_forumfield`)} ff ON ff.fid = f.fid;`,
      ],
    },
    {
      id: 'threads',
      description: 'Import forum_thread (and any forum_thread_{N} archive splits) into mr_threads',
      statements: threadSources.map(
        (threadTable) => `INSERT IGNORE INTO \`mr_threads\`
  (id, forum_id, author_id, subject, thread_kind, status, pin_scope, is_featured, is_locked, views_count, replies_count, last_post_at, metadata_json, created_at, updated_at, deleted_at)
SELECT
  t.tid,
  t.fid,
  u.id,
  t.subject,
  'discussion',
  CASE
    WHEN t.displayorder = -1 THEN 'deleted'
    WHEN t.displayorder = -2 THEN 'pending_review'
    WHEN t.displayorder = -4 THEN 'draft'
    WHEN t.displayorder < 0 THEN 'hidden'
    ELSE 'published'
  END,
  CASE
    WHEN t.displayorder >= 3 THEN 'global'
    WHEN t.displayorder = 2 THEN 'category'
    WHEN t.displayorder = 1 THEN 'forum'
    ELSE 'none'
  END,
  CASE WHEN t.digest > 0 THEN 1 ELSE 0 END,
  CASE WHEN t.closed != 0 THEN 1 ELSE 0 END,
  t.views,
  t.replies,
  FROM_UNIXTIME(GREATEST(t.lastpost, 1)),
  JSON_OBJECT('legacyTypeId', t.typeid, 'legacySpecial', t.special, 'legacyMovedTargetTid', CASE WHEN t.closed > 1 THEN t.closed ELSE NULL END),
  FROM_UNIXTIME(GREATEST(t.dateline, 1)),
  NOW(),
  CASE WHEN t.displayorder = -1 THEN NOW() ELSE NULL END
FROM ${tbl(threadTable)} t
INNER JOIN \`mr_forums\` f ON f.id = t.fid
LEFT JOIN \`mr_users\` u ON u.id = NULLIF(t.authorid, 0);`,
      ),
    },
    {
      id: 'posts',
      description: 'Import forum_post (and any forum_post_{N} split tables) into mr_posts',
      statements: postSources.map(
        (postTable) => `INSERT IGNORE INTO \`mr_posts\`
  (id, thread_id, forum_id, author_id, is_first, position, subject, content_raw, content_format, status, author_ip, is_anonymous, show_signature, created_at, updated_at, deleted_at)
SELECT
  p.pid,
  p.tid,
  p.fid,
  u.id,
  CASE WHEN p.first = 1 THEN 1 ELSE 0 END,
  p.position,
  p.subject,
  p.message,
  CASE WHEN p.htmlon = 1 THEN 'html' ELSE 'bbcode' END,
  CASE
    WHEN p.invisible = -1 OR p.invisible = -5 THEN 'deleted'
    WHEN p.invisible = -2 THEN 'pending_review'
    WHEN p.invisible < 0 THEN 'hidden'
    ELSE 'published'
  END,
  p.useip,
  CASE WHEN p.anonymous = 1 THEN 1 ELSE 0 END,
  CASE WHEN p.usesig = 1 THEN 1 ELSE 0 END,
  FROM_UNIXTIME(GREATEST(p.dateline, 1)),
  FROM_UNIXTIME(GREATEST(p.dateline, 1)),
  CASE WHEN p.invisible = -1 OR p.invisible = -5 THEN NOW() ELSE NULL END
FROM ${tbl(postTable)} p
INNER JOIN \`mr_threads\` t ON t.id = p.tid
LEFT JOIN \`mr_users\` u ON u.id = NULLIF(p.authorid, 0);`,
      ),
    },
    {
      id: 'tags',
      description:
        'Import forum_threadclass prefixes into mr_tags and link threads in mr_entity_tags',
      statements: [
        `INSERT IGNORE INTO \`mr_tags\`
  (id, slug, name, forum_id, color, display_order, created_at)
SELECT
  tc.typeid,
  CONCAT('type-', tc.typeid),
  LEFT(tc.name, 64),
  tc.fid,
  '',
  tc.displayorder,
  NOW()
FROM ${tbl(`${dp}forum_threadclass`)} tc
INNER JOIN \`mr_forums\` f ON f.id = tc.fid;`,
        `INSERT IGNORE INTO \`mr_entity_tags\`
  (tag_id, entity_type, entity_id, created_at)
SELECT
  t.typeid,
  'thread',
  t.tid,
  FROM_UNIXTIME(GREATEST(t.dateline, 1))
FROM ${tbl(`${dp}forum_thread`)} t
INNER JOIN \`mr_tags\` tag ON tag.id = t.typeid
INNER JOIN \`mr_threads\` mt ON mt.id = t.tid
WHERE t.typeid > 0;`,
      ],
    },
    {
      id: 'attachments',
      description: 'Unify 10-way forum_attachment_0..9 shards into mr_attachments',
      statements: attachmentShardInserts,
    },
    {
      id: 'bookmarks',
      description: 'Import home_favorite into mr_bookmarks',
      statements: [
        `INSERT IGNORE INTO \`mr_bookmarks\`
  (user_id, target_type, target_id, note, created_at)
SELECT
  fav.uid,
  CASE
    WHEN fav.idtype = 'tid' THEN 'thread'
    WHEN fav.idtype = 'fid' THEN 'forum'
    ELSE LEFT(fav.idtype, 32)
  END,
  fav.id,
  LEFT(fav.title, 255),
  FROM_UNIXTIME(GREATEST(fav.dateline, 1))
FROM ${tbl(`${dp}home_favorite`)} fav
INNER JOIN \`mr_users\` u ON u.id = fav.uid;`,
      ],
    },
    {
      id: 'user-relations',
      description: 'Import home_follow and home_blacklist into mr_user_relations',
      statements: [
        `INSERT IGNORE INTO \`mr_user_relations\`
  (user_id, target_user_id, relation_type, created_at)
SELECT
  fl.uid,
  fl.followuid,
  'follow',
  FROM_UNIXTIME(GREATEST(fl.dateline, 1))
FROM ${tbl(`${dp}home_follow`)} fl
INNER JOIN \`mr_users\` u1 ON u1.id = fl.uid
INNER JOIN \`mr_users\` u2 ON u2.id = fl.followuid;`,
        `INSERT IGNORE INTO \`mr_user_relations\`
  (user_id, target_user_id, relation_type, created_at)
SELECT
  bl.uid,
  bl.buid,
  'block',
  FROM_UNIXTIME(GREATEST(bl.dateline, 1))
FROM ${tbl(`${dp}home_blacklist`)} bl
INNER JOIN \`mr_users\` u1 ON u1.id = bl.uid
INNER JOIN \`mr_users\` u2 ON u2.id = bl.buid;`,
      ],
    },
    {
      id: 'notifications',
      description: 'Import home_notification into mr_notifications',
      statements: [
        `INSERT IGNORE INTO \`mr_notifications\`
  (id, user_id, type, category, actor_user_id, title, body, payload_json, read_at, created_at)
SELECT
  n.id,
  n.uid,
  n.type,
  CASE
    WHEN n.category = 1 THEN 'post'
    WHEN n.category = 2 THEN 'interactive'
    ELSE 'system'
  END,
  NULLIF(n.authorid, 0),
  '',
  n.note,
  JSON_OBJECT('fromId', n.from_id, 'fromIdType', n.from_idtype),
  CASE WHEN n.new = 0 THEN FROM_UNIXTIME(GREATEST(n.dateline, 1)) ELSE NULL END,
  FROM_UNIXTIME(GREATEST(n.dateline, 1))
FROM ${tbl(`${dp}home_notification`)} n
INNER JOIN \`mr_users\` u ON u.id = n.uid;`,
      ],
    },
    {
      id: 'announcements',
      description: 'Import forum_announcement into mr_announcements',
      statements: [
        `INSERT IGNORE INTO \`mr_announcements\`
  (id, author_id, title, content, scope_forum_ids, display_order, starts_at, ends_at, created_at)
SELECT
  a.id,
  COALESCE(u.id, 1),
  a.subject,
  a.message,
  JSON_ARRAY(),
  a.displayorder,
  FROM_UNIXTIME(GREATEST(a.starttime, 1)),
  CASE WHEN a.endtime > 0 THEN FROM_UNIXTIME(a.endtime) ELSE NULL END,
  FROM_UNIXTIME(GREATEST(a.starttime, 1))
FROM ${tbl(`${dp}forum_announcement`)} a
LEFT JOIN \`mr_users\` u ON u.username = a.author COLLATE utf8mb4_unicode_ci;`,
      ],
    },
    {
      id: 'reports',
      description: 'Import common_report into mr_reports',
      statements: [
        `INSERT IGNORE INTO \`mr_reports\`
  (id, reporter_id, target_type, target_id, reason, status, resolution_note, created_at, resolved_at)
SELECT
  r.id,
  r.uid,
  'url',
  r.fid,
  CONCAT(r.url, '\\n', r.message),
  CASE WHEN r.opuid > 0 THEN 'resolved' ELSE 'open' END,
  LEFT(r.opresult, 255),
  FROM_UNIXTIME(GREATEST(r.dateline, 1)),
  CASE WHEN r.optime > 0 THEN FROM_UNIXTIME(r.optime) ELSE NULL END
FROM ${tbl(`${dp}common_report`)} r
INNER JOIN \`mr_users\` u ON u.id = r.uid;`,
      ],
    },
    {
      id: 'content-filters',
      description: 'Import common_word into mr_content_filters',
      statements: [
        `INSERT IGNORE INTO \`mr_content_filters\`
  (id, pattern, match_type, action, replacement, is_enabled, created_at)
SELECT
  w.id,
  w.find,
  'literal',
  CASE
    WHEN w.replacement = '{BANNED}' THEN 'block'
    WHEN w.replacement = '{MOD}' THEN 'moderate'
    ELSE 'replace'
  END,
  CASE
    WHEN w.replacement IN ('{BANNED}', '{MOD}') THEN ''
    ELSE w.replacement
  END,
  1,
  NOW()
FROM ${tbl(`${dp}common_word`)} w;`,
      ],
    },
    {
      id: 'direct-messages',
      description: 'Unify UCenter pm_lists/pm_members/pm_messages_0..9 into mr_dm_*',
      statements: [
        `INSERT IGNORE INTO \`mr_dm_conversations\`
  (id, type, subject, creator_id, last_message_at, created_at)
SELECT
  l.plid,
  CASE WHEN l.pmtype = 2 THEN 'group' ELSE 'direct' END,
  l.subject,
  l.authorid,
  FROM_UNIXTIME(GREATEST(l.dateline, 1)),
  FROM_UNIXTIME(GREATEST(l.dateline, 1))
FROM ${tbl(`${up}pm_lists`)} l;`,
        `INSERT IGNORE INTO \`mr_dm_participants\`
  (conversation_id, user_id, unread_count, is_muted, joined_at)
SELECT
  pm.plid,
  pm.uid,
  pm.isnew,
  0,
  FROM_UNIXTIME(GREATEST(pm.lastdateline, 1))
FROM ${tbl(`${up}pm_members`)} pm
INNER JOIN \`mr_dm_conversations\` c ON c.id = pm.plid
INNER JOIN \`mr_users\` u ON u.id = pm.uid;`,
        ...pmShardInserts,
      ],
    },
  ];
}
