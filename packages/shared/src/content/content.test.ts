import { describe, expect, it } from 'vitest';
import { sanitizeColor, sanitizeUrl } from './ast.js';
import { bbcodeToMarkdown, parseBbcodeToAst } from './bbcode.js';
import { type ContentFilterRule, applyContentFilters } from './filter.js';
import { parseMarkdownToAst } from './markdown.js';
import { renderContent } from './renderer.js';

describe('GFM Markdown parser (micromark + mdast) & XSS-safe renderer', () => {
  it('renders GFM headings, tables with alignment, task lists, strikethrough, autolinks, and code blocks', () => {
    const md = [
      '# Welcome to Moiradi',
      '',
      'Visit https://example.com and ~~old text~~ with **bold** and *italic* and `inline()`.',
      '',
      '| Feature | Status | Score |',
      '| :--- | :---: | ---: |',
      '| GFM | Ready | 100 |',
      '',
      '- [x] Phase 0',
      '- [ ] Phase 2',
      '',
      '```ts',
      'const x = 1 < 2;',
      '```',
      '',
      '> Quoted text',
    ].join('\n');

    const { html } = renderContent({ raw: md, format: 'markdown' });
    expect(html).toContain('<h1>Welcome to Moiradi</h1>');
    expect(html).toContain(
      '<a href="https://example.com/" rel="noopener noreferrer nofollow">https://example.com</a>',
    );
    expect(html).toContain('<del>old text</del>');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>italic</em>');
    expect(html).toContain('<code>inline()</code>');
    expect(html).toContain('<th style="text-align:left">Feature</th>');
    expect(html).toContain('<th style="text-align:center">Status</th>');
    expect(html).toContain('<th style="text-align:right">Score</th>');
    expect(html).toContain('<input type="checkbox" disabled checked /> Phase 0');
    expect(html).toContain('<input type="checkbox" disabled /> Phase 2');
    expect(html).toContain('<pre><code class="language-ts">const x = 1 &lt; 2;</code></pre>');
    expect(html).toContain('<blockquote><p>Quoted text</p></blockquote>');
  });

  it('handles CommonMark edge cases: strict code fences, nested lists, reference links, and literal directives in code', () => {
    const md = [
      '```typescript',
      '```javascript',
      'const stillInsideFence = true;',
      '```',
      '',
      '- Parent A',
      '  - Child A1',
      '    - Grandchild A1a',
      '  - Child A2',
      '- Parent B',
      '',
      'Read [Moiradi Docs][docs] and keep `[hide]literal[/hide]` and `[attach]9[/attach]` untouched.',
      '',
      '[docs]: https://moiradi.dev/docs',
    ].join('\n');

    const ast = parseMarkdownToAst(md);
    const codeNode = ast.find((n) => n.type === 'codeBlock');
    expect(codeNode).toEqual({
      type: 'codeBlock',
      language: 'typescript',
      code: '```javascript\nconst stillInsideFence = true;',
    });

    const { html } = renderContent({ raw: md, format: 'markdown' });
    // Nested <ul> inside <li>
    expect(html).toContain(
      '<ul><li>Parent A<ul><li>Child A1<ul><li>Grandchild A1a</li></ul></li><li>Child A2</li></ul></li><li>Parent B</li></ul>',
    );
    // Reference link resolved
    expect(html).toContain(
      '<a href="https://moiradi.dev/docs" rel="noopener noreferrer nofollow">Moiradi Docs</a>',
    );
    // Directives inside inline code must remain literal
    expect(html).toContain('<code>[hide]literal[/hide]</code>');
    expect(html).toContain('<code>[attach]9[/attach]</code>');
    expect(html).not.toContain('mr-hidden-locked');
  });

  it('supports Moiradi [hide] (single-block and multi-block) and [attach] directives inside GFM Markdown', () => {
    const md = [
      'Check [attach]42[/attach]',
      '',
      '[hide=reply]',
      '',
      'Secret **payload**',
      '',
      '- nested item',
      '',
      '[/hide]',
    ].join('\n');

    const locked = renderContent({
      raw: md,
      format: 'markdown',
      canViewHidden: () => false,
      resolveAttachment: (aid) => ({
        url: `/api/v1/attachments/${aid}`,
        filename: 'guide.pdf',
        isImage: false,
      }),
    });
    expect(locked.html).toContain('class="mr-attachment"');
    expect(locked.html).toContain('guide.pdf');
    expect(locked.html).toContain('mr-hidden-locked');
    expect(locked.html).not.toContain('Secret');

    const unlocked = renderContent({
      raw: md,
      format: 'markdown',
      canViewHidden: (req) => req === 'reply',
    });
    expect(unlocked.html).toContain('mr-hidden-unlocked');
    expect(unlocked.html).toContain('<strong>payload</strong>');
    expect(unlocked.html).toContain('<ul><li>nested item</li></ul>');
  });
});

describe('Discuz! BBCode parser, XSS protection & opt-in bbcodeToMarkdown', () => {
  it('parses nested BBCode, preserves literal [code], and closes unclosed tags gracefully', () => {
    const bb =
      '[b]Hello [color=#ff0000]World[/color][/b]\n[code=js][b]not bold[/b] <script>[/code]\n[list=1][*]One[*]Two[/list]\n[i]unclosed';
    const ast = parseBbcodeToAst(bb);
    expect(ast.length).toBeGreaterThan(0);

    const { html } = renderContent({ raw: bb, format: 'bbcode' });
    expect(html).toContain('<strong>Hello <span style="color:#ff0000">World</span></strong>');
    expect(html).toContain(
      '<pre><code class="language-js">[b]not bold[/b] &lt;script&gt;</code></pre>',
    );
    expect(html).toContain('<ol><li>One</li><li>Two</li></ol>');
    expect(html).toContain('<em>unclosed</em>');
  });

  it('supports Discuz! X3.5 dialect tags: [align], [p], [backcolor], [rgb], [img=W,H], [email], [hr], [table], [attachimg], and unclosed inline inside [*]', () => {
    const bb = [
      '[align=center][backcolor=rgb(255, 240, 200)][size=12pt]Banner[/size][/backcolor][/align]',
      '[p=30, 2, right][font=Arial]Indented paragraph[/font][/p]',
      '[hr]',
      '[img=600,400]https://example.com/pic.png[/img]',
      '[email=admin@moiradi.dev]Contact[/email] and [url="www.moiradi.dev"]Home[/url]',
      '[attachimg]99[/attachimg]',
      '[list][*][b]Unclosed bold[*]Second item[list][*]Nested bullet[/list][/list]',
      '[table=98%][tr][td]A[/td][td]B[/td][/tr][tr][td]1[/td][td]2[/td][/tr][/table]',
    ].join('\n');

    const { html } = renderContent({
      raw: bb,
      format: 'bbcode',
      resolveAttachment: (aid) => ({
        url: `/api/v1/attachments/${aid}`,
        filename: 'shot.png',
        isImage: true,
      }),
    });

    expect(html).toContain(
      '<div style="text-align:center"><span style="background-color:rgb(255,240,200)"><span data-size="12pt">Banner</span></span></div>',
    );
    expect(html).toContain('<div style="text-align:right">Indented paragraph</div>');
    expect(html).toContain('<hr />');
    expect(html).toContain(
      '<img src="https://example.com/pic.png" alt="" width="600" height="400" loading="lazy" />',
    );
    expect(html).toContain(
      '<a href="mailto:admin@moiradi.dev" rel="noopener noreferrer nofollow">Contact</a>',
    );
    expect(html).toContain(
      '<a href="https://www.moiradi.dev/" rel="noopener noreferrer nofollow">Home</a>',
    );
    expect(html).toContain('<img src="/api/v1/attachments/99" alt="shot.png" loading="lazy" />');
    // Unclosed [b] in first [*] auto-closes cleanly before second [*], with nested <ul> preserved
    expect(html).toContain(
      '<ul><li><strong>Unclosed bold</strong></li><li>Second item<ul><li>Nested bullet</li></ul></li></ul>',
    );
    expect(html).toContain(
      '<table><tbody><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></tbody></table>',
    );
  });

  it('caps deeply nested BBCode to prevent stack-overflow DoS', () => {
    const deep = `${'[b]'.repeat(100)}safe${'[/b]'.repeat(100)}`;
    const { html } = renderContent({ raw: deep, format: 'bbcode' });
    expect(html).toContain('safe');
    // At most 32 nested <strong> elements
    const opens = html.match(/<strong>/g)?.length ?? 0;
    expect(opens).toBeLessThanOrEqual(32);
  });

  it('blocks XSS in URLs, images, CSS colors, and raw HTML tags', () => {
    expect(sanitizeUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeUrl('vbscript:msgbox(1)')).toBeNull();
    expect(sanitizeUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeUrl('java\tscript:alert(1)')).toBeNull();
    expect(sanitizeUrl('//evil.com/phish')).toBeNull();
    expect(sanitizeUrl('/\\evil.com/phish')).toBeNull();
    expect(sanitizeUrl('https://moiradi.dev/t/1')).toBe('https://moiradi.dev/t/1');
    expect(sanitizeUrl('/f/2')).toBe('/f/2');

    expect(sanitizeColor('red; background:url(javascript:alert(1))')).toBeNull();
    expect(sanitizeColor('#0f172a')).toBe('#0f172a');

    const maliciousBb =
      '<script>alert(1)</script>[url=javascript:alert(2)]click[/url][img]javascript:alert(3)[/img][color=red;expression(1)]hi[/color]';
    const { html } = renderContent({ raw: maliciousBb, format: 'bbcode' });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('expression(');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');

    const maliciousMd =
      '[click](javascript:alert(1)) ![x](data:text/html,evil) <img onerror=alert(1)>';
    const mdRes = renderContent({ raw: maliciousMd, format: 'markdown' });
    expect(mdRes.html).not.toContain('javascript:');
    expect(mdRes.html).not.toContain('onerror=alert(1)>');
  });

  it('converts standard BBCode to GFM Markdown while preserving [hide] and [attach] and stripping unsafe URLs', () => {
    const bb =
      '[b]Title[/b] [u]Under[/u] [url=https://moiradi.dev]Site[/url] [url=javascript:alert(1)]Bad[/url] [attach]7[/attach]\n[quote]Quoted[/quote]\n[hide=50]Secret[/hide]';
    const md = bbcodeToMarkdown(bb);
    expect(md).toContain('**Title**');
    expect(md).toContain('Under');
    expect(md).not.toContain('<u>');
    expect(md).toContain('[Site](https://moiradi.dev/)');
    expect(md).not.toContain('javascript:');
    expect(md).toContain('Bad');
    expect(md).toContain('[attach]7[/attach]');
    expect(md).toContain('> Quoted');
    expect(md).toContain('[hide=50]');
  });

  it('supports literal [icode]...[/icode] inline code in BBCode rendering and Markdown conversion', () => {
    const bb = 'Use [icode]const x = [b]1[/b];[/icode] and [icode]`tick`[/icode] inline.';
    const { html } = renderContent({ raw: bb, format: 'bbcode' });
    expect(html).toBe('Use <code>const x = [b]1[/b];</code> and <code>`tick`</code> inline.');

    const md = bbcodeToMarkdown(bb);
    expect(md).toBe('Use `const x = [b]1[/b];` and `` `tick` `` inline.');
  });
});

describe('applyContentFilters', () => {
  const rules: readonly ContentFilterRule[] = [
    {
      id: 1,
      pattern: 'badword',
      matchType: 'literal',
      action: 'replace',
      replacement: '***',
      isEnabled: true,
    },
    {
      id: 2,
      pattern: 'spam\\d+',
      matchType: 'regex',
      action: 'moderate',
      replacement: '',
      isEnabled: true,
    },
    {
      id: 3,
      pattern: 'forbidden_site',
      matchType: 'literal',
      action: 'block',
      replacement: '',
      isEnabled: true,
    },
    {
      id: 4,
      pattern: '[unclosed-regex',
      matchType: 'regex',
      action: 'block',
      replacement: '',
      isEnabled: true,
    },
    {
      id: 5,
      pattern: 'disabled_word',
      matchType: 'literal',
      action: 'block',
      replacement: '',
      isEnabled: false,
    },
  ];

  it('enforces block > moderate > replace > allow precedence and skips invalid/disabled rules', () => {
    expect(applyContentFilters('clean disabled_word text', rules)).toEqual({
      action: 'allow',
      output: 'clean disabled_word text',
      matchedRuleIds: [],
    });

    expect(applyContentFilters('hello BADWORD world', rules)).toEqual({
      action: 'replace',
      output: 'hello *** world',
      matchedRuleIds: [1],
    });

    expect(applyContentFilters('badword with spam999', rules)).toEqual({
      action: 'moderate',
      output: '*** with spam999',
      matchedRuleIds: [1, 2],
    });

    expect(applyContentFilters('spam123 and forbidden_site', rules)).toEqual({
      action: 'block',
      output: 'spam123 and forbidden_site',
      matchedRuleIds: [2, 3],
    });

    // Earlier replace rule must not mask a later block rule, and literal '$' replacement must not expand
    const maskingRules: readonly ContentFilterRule[] = [
      {
        id: 10,
        pattern: 'bad',
        matchType: 'literal',
        action: 'replace',
        replacement: '$$$',
        isEnabled: true,
      },
      {
        id: 11,
        pattern: 'badsite',
        matchType: 'literal',
        action: 'block',
        replacement: '',
        isEnabled: true,
      },
    ];
    expect(applyContentFilters('visit badsite now', maskingRules)).toEqual({
      action: 'block',
      output: 'visit $$$site now',
      matchedRuleIds: [10, 11],
    });
  });
});
