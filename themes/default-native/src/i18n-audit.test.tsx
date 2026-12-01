import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { EN_US_MESSAGES, ZH_CN_MESSAGES } from '@moiradi/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { Composer } from './components/Composer.js';
import { I18nProvider } from './i18n.js';
import { AdminPage } from './pages/AdminPage.js';
import { ThreadPage } from './pages/ThreadPage.js';

function collectTsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTsxFiles(full));
    } else if (entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx')) {
      out.push(full);
    }
  }
  return out;
}

describe('default-native i18n coverage audit', () => {
  const pagesDir = path.resolve(import.meta.dirname, 'pages');
  const srcDir = path.resolve(import.meta.dirname);

  it('wires useI18n() into every page in themes/default-native/src/pages', () => {
    const pageFiles = collectTsxFiles(pagesDir);
    expect(pageFiles.length).toBeGreaterThanOrEqual(15);

    const missing: string[] = [];
    for (const file of pageFiles) {
      const content = readFileSync(file, 'utf8');
      if (!content.includes('useI18n')) {
        missing.push(path.basename(file));
      }
    }
    expect(missing).toEqual([]);
  });

  it('validates that every t("...") key referenced in default-native exists in en-US and zh-CN', () => {
    const allFiles = collectTsxFiles(srcDir);
    const keyRe = /\bt\(\s*'([a-z0-9_.]+)'/g;
    const missingEn: string[] = [];
    const missingZh: string[] = [];

    for (const file of allFiles) {
      const content = readFileSync(file, 'utf8');
      for (const match of content.matchAll(keyRe)) {
        const key = match[1];
        if (!key) continue;
        if (!(key in EN_US_MESSAGES)) missingEn.push(`${path.basename(file)}:${key}`);
        if (!(key in ZH_CN_MESSAGES)) missingZh.push(`${path.basename(file)}:${key}`);
      }
    }
    expect(missingEn).toEqual([]);
    expect(missingZh).toEqual([]);
  });

  it('has zero untranslated hardcoded JSX text or user-facing attributes across default-native', () => {
    const ALLOWED_LITERALS = new Set(['Markdown', 'BBCode', 'JSON', 'hook:', 'event:', 'slot:']);
    const allFiles = collectTsxFiles(srcDir);
    const violations: string[] = [];

    for (const file of allFiles) {
      const src = readFileSync(file, 'utf8');
      const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const visit = (node: ts.Node): void => {
        if (ts.isJsxText(node)) {
          const txt = node.getText(sf).replace(/\s+/g, ' ').trim();
          if (txt && /[A-Za-z]{2,}/.test(txt) && !ALLOWED_LITERALS.has(txt)) {
            const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
            violations.push(`${path.basename(file)}:L${line + 1} [text] ${txt}`);
          }
        } else if (ts.isJsxAttribute(node)) {
          const attr = node.name.getText(sf);
          if (
            ['placeholder', 'title', 'aria-label', 'label'].includes(attr) &&
            node.initializer &&
            ts.isStringLiteral(node.initializer)
          ) {
            const txt = node.initializer.text.trim();
            if (txt && /[A-Za-z]{2,}/.test(txt) && !ALLOWED_LITERALS.has(txt)) {
              const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
              violations.push(`${path.basename(file)}:L${line + 1} [${attr}] ${txt}`);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }

    expect(violations).toEqual([]);
  });

  it('renders ThreadPage mod tools, Composer toolbar, and AdminPage Settings in zh-CN', () => {
    const threadHtml = renderToStaticMarkup(
      <I18nProvider locale="zh-CN">
        <ThreadPage
          threadId={1}
          forum={null}
          tags={[]}
          thread={{
            id: 1,
            forumId: 2,
            authorId: 1,
            subject: '测试主题',
            pinScope: 'forum',
            isFeatured: true,
            isLocked: false,
            viewsCount: 10,
            repliesCount: 2,
            lastPostAt: new Date().toISOString(),
          }}
          posts={[]}
          pagination={{ page: 1, pageSize: 20, total: 0 }}
          loading={false}
          error={null}
          canInteract
          currentUserId={1}
          isModerator
          bookmarked={false}
          likedPostIds={new Set()}
          replySubmitting={false}
          replyError={null}
          onNavigate={() => {}}
          onPageChange={() => {}}
          onToggleBookmark={() => {}}
          onToggleReaction={() => {}}
          onModerateThread={() => {}}
          onDeleteThread={() => {}}
          onRetry={() => {}}
          renderSlot={() => null}
        />
      </I18nProvider>,
    );

    expect(threadHtml).toContain('取消置顶');
    expect(threadHtml).toContain('取消精华');
    expect(threadHtml).toContain('锁定');
    expect(threadHtml).toContain('收藏');

    const composerHtml = renderToStaticMarkup(
      <I18nProvider locale="zh-CN">
        <Composer
          mode="reply"
          submitting={false}
          error={null}
          onSubmit={() => {}}
          onPreview={async () => ''}
          renderSlot={() => null}
        />
      </I18nProvider>,
    );

    expect(composerHtml).toContain('编辑');
    expect(composerHtml).toContain('预览');
    expect(composerHtml).toContain('发表回复');

    const adminSettingsHtml = renderToStaticMarkup(
      <I18nProvider locale="zh-CN">
        <AdminPage
          isAdmin
          section="settings"
          loading={false}
          error={null}
          themes={[]}
          checkpoints={[]}
          plugins={[]}
          settings={[]}
          auditLogs={[]}
          onActivateTheme={() => {}}
          onCreateCheckpoint={() => {}}
          onRollbackCheckpoint={() => {}}
          onUpdateSetting={() => {}}
          onNavigate={() => {}}
        />
      </I18nProvider>,
    );

    expect(adminSettingsHtml).toContain('界面模式');
    expect(adminSettingsHtml).toContain('现代模式');
    expect(adminSettingsHtml).toContain('注册与功能');
    expect(adminSettingsHtml).toContain('统计与遥测');
  });
});
