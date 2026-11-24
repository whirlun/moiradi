import { describe, expect, it } from 'vitest';
import { buildDiscuzImportPlan } from './discuz-importer.js';
import { runCli } from './index.js';

describe('buildDiscuzImportPlan', () => {
  it('generates all 19 deterministic migration steps covering Discuz X3.5 (+archive) and UCenter', () => {
    const plan = buildDiscuzImportPlan({ discuzPrefix: 'pre_', ucenterPrefix: 'pre_ucenter_' });
    expect(plan.map((s) => s.id)).toEqual([
      'roles',
      'users',
      'credentials',
      'user-profiles',
      'role-assignments',
      'user-stats',
      'currencies-and-balances',
      'forums',
      'threads',
      'posts',
      'tags',
      'attachments',
      'bookmarks',
      'user-relations',
      'notifications',
      'announcements',
      'reports',
      'content-filters',
      'direct-messages',
    ]);

    // Users imports both active and archived member tables cleanly
    const usersStep = plan.find((s) => s.id === 'users');
    expect(usersStep?.statements).toHaveLength(2);
    expect(usersStep?.statements[0]).toContain('`pre_common_member`');
    expect(usersStep?.statements[1]).toContain('`pre_common_member_archive`');

    // Roles use collision-safe groupid slugs
    const rolesStep = plan.find((s) => s.id === 'roles');
    expect(rolesStep?.statements[0]).toContain("WHEN g.groupid = 1 THEN 'admin'");
    expect(rolesStep?.statements[0]).toContain('legacyRadminId');

    // Credentials step imports UCenter password, salt, and security question
    const credsStep = plan.find((s) => s.id === 'credentials');
    expect(credsStep?.statements[0]).toContain('legacy_uc_hash');
    expect(credsStep?.statements[0]).toContain('legacy_uc_salt');
    expect(credsStep?.statements[0]).toContain('legacy_uc_secques');

    // Posts preserve htmlon and guest authorid=0 -> NULL
    const postsStep = plan.find((s) => s.id === 'posts');
    expect(postsStep?.statements[0]).toContain("WHEN p.htmlon = 1 THEN 'html'");
    expect(postsStep?.statements[0]).toContain('LEFT JOIN `mr_users`');

    // Attachments step unifies all 10 shards (0..9)
    const attachStep = plan.find((s) => s.id === 'attachments');
    expect(attachStep?.statements).toHaveLength(10);
    expect(attachStep?.statements[0]).toContain('`pre_forum_attachment_0`');
    expect(attachStep?.statements[9]).toContain('`pre_forum_attachment_9`');

    // Direct messages step uses pm_members.lastdateline and unifies 10 PM shards
    const dmStep = plan.find((s) => s.id === 'direct-messages');
    expect(dmStep?.statements).toHaveLength(12);
    expect(dmStep?.statements[1]).toContain('pm.lastdateline');
    expect(dmStep?.statements[2]).toContain('`pre_ucenter_pm_messages_0`');
    expect(dmStep?.statements[11]).toContain('`pre_ucenter_pm_messages_9`');
  });

  it('supports numbered forum_thread_{N} and forum_post_{N} split/archive tables', () => {
    const plan = buildDiscuzImportPlan({
      discuzPrefix: 'pre_',
      ucenterPrefix: 'pre_ucenter_',
      includeArchiveTables: false,
      threadArchiveTableIds: [1, 2],
      postSplitTableIds: [1, 3],
    });

    const usersStep = plan.find((s) => s.id === 'users');
    expect(usersStep?.statements).toHaveLength(1);

    const threadsStep = plan.find((s) => s.id === 'threads');
    expect(threadsStep?.statements).toHaveLength(3);
    expect(threadsStep?.statements[1]).toContain('`pre_forum_thread_1`');
    expect(threadsStep?.statements[2]).toContain('`pre_forum_thread_2`');

    const postsStep = plan.find((s) => s.id === 'posts');
    expect(postsStep?.statements).toHaveLength(3);
    expect(postsStep?.statements[1]).toContain('`pre_forum_post_1`');
    expect(postsStep?.statements[2]).toContain('`pre_forum_post_3`');
  });

  it('rejects unsafe SQL prefixes and source schema names', () => {
    expect(() => buildDiscuzImportPlan({ discuzPrefix: 'pre_; DROP TABLE x' })).toThrow(
      /Invalid Discuz table prefix/,
    );
    expect(() => buildDiscuzImportPlan({ ucenterPrefix: 'uc_--' })).toThrow(
      /Invalid UCenter table prefix/,
    );
    expect(() => buildDiscuzImportPlan({ sourceSchema: 'mddmm; DROP DATABASE x' })).toThrow(
      /Invalid source schema/,
    );
  });
});

describe('Moiradi CLI dry-run commands', () => {
  it('prints SQL cleanly for compat:apply-views, compat:teardown, and db:import-discuz in --dry-run mode', async () => {
    const applyOut: string[] = [];
    expect(
      await runCli({
        argv: ['compat:apply-views', '--prefix', 'pre_', '--dry-run'],
        log: (l) => applyOut.push(l),
      }),
    ).toBe(0);
    expect(applyOut.join('\n')).toContain('17 MySQL compatibility views');

    const teardownOut: string[] = [];
    expect(
      await runCli({
        argv: ['compat:teardown', '--prefix', 'pre_', '--dry-run'],
        log: (l) => teardownOut.push(l),
      }),
    ).toBe(0);
    expect(teardownOut.join('\n')).toContain('DROP VIEW IF EXISTS `pre_common_member`;');

    const importOut: string[] = [];
    expect(
      await runCli({
        argv: ['db:import-discuz', '--discuz-prefix', 'pre_', '--uc-prefix', 'uc_', '--dry-run'],
        log: (l) => importOut.push(l),
      }),
    ).toBe(0);
    expect(importOut.join('\n')).toContain('19 steps');

    const helpOut: string[] = [];
    expect(await runCli({ argv: ['help'], log: (l) => helpOut.push(l) })).toBe(0);
    expect(helpOut.join('\n')).toContain('Moiradi CLI');

    const unknownOut: string[] = [];
    expect(await runCli({ argv: ['nope'], log: (l) => unknownOut.push(l) })).toBe(1);
  });
});
