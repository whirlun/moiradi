import { describe, expect, it } from 'vitest';
import { generateCompatTeardownSql, generateCompatViewsSql } from './compat-views.js';

describe('compat SQL views', () => {
  it('generates ALGORITHM=MERGE SQL SECURITY INVOKER views for core entities and 10 attachment shards', () => {
    const views = generateCompatViewsSql('pre_');

    // 7 core views + 10 attachment shard views
    expect(views).toHaveLength(17);

    const names = views.map((v) => v.viewName);
    expect(names).toContain('pre_common_member');
    expect(names).toContain('pre_common_member_count');
    expect(names).toContain('pre_common_usergroup');
    expect(names).toContain('pre_forum_forum');
    expect(names).toContain('pre_forum_thread');
    expect(names).toContain('pre_forum_post');
    expect(names).toContain('pre_forum_attachment');
    expect(names).toContain('pre_forum_attachment_0');
    expect(names).toContain('pre_forum_attachment_9');

    for (const view of views) {
      expect(view.sql).toContain('ALGORITHM=MERGE SQL SECURITY INVOKER');
      expect(view.sql).toContain(`VIEW \`${view.viewName}\``);
    }

    // Verify dynamic currency projection from mr_currencies/mr_user_balances into extcredits1..8
    const memberCountView = views.find((v) => v.viewName === 'pre_common_member_count');
    expect(memberCountView?.sql).toContain('mr_user_balances');
    expect(memberCountView?.sql).toContain('mr_currencies');
    expect(memberCountView?.sql).toContain('AS extcredits1');
    expect(memberCountView?.sql).toContain('AS extcredits8');
  });

  it('supports custom legacy prefixes and generates matching teardown DROP VIEW statements', () => {
    const teardown = generateCompatTeardownSql('cdb_');
    expect(teardown).toHaveLength(17);
    expect(teardown[0]).toBe('DROP VIEW IF EXISTS `cdb_common_member`;');
    expect(teardown[teardown.length - 1]).toBe('DROP VIEW IF EXISTS `cdb_forum_attachment_9`;');
  });

  it('rejects unsafe SQL prefixes', () => {
    expect(() => generateCompatViewsSql('pre_; DROP TABLE mr_users;--')).toThrow(
      /Invalid legacy table prefix/,
    );
    expect(() => generateCompatViewsSql('')).toThrow(/Invalid legacy table prefix/);
  });
});
