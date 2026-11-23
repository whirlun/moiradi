const VALID_PREFIX_RE = /^[a-zA-Z0-9_]+$/;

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

  return [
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
  ];
}

export function generateCompatTeardownSql(legacyPrefix = 'pre_'): readonly string[] {
  return generateCompatViewsSql(legacyPrefix).map((v) => `DROP VIEW IF EXISTS \`${v.viewName}\`;`);
}
