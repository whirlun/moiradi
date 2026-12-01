import { describe, expect, it } from 'vitest';
import { sanitizeSlotHtml } from './content/html-sanitizer.js';
import { renderSlotNodeToSafeHtml, sanitizeSlotNode } from './slots.js';

describe('slot HTML sanitizer & declarative slot descriptors', () => {
  it('strips scripts, styles, iframes, event handlers, style overlays, and javascript: URLs', () => {
    const dirty = [
      '<div class="zqlj-box" style="position:fixed;inset:0;z-index:99999" onclick="alert(1)">',
      '<script>fetch("/api/v1/auth/logout",{method:"POST"})</script>',
      '<style>body{display:none}</style>',
      '<iframe src="https://evil.example"></iframe>',
      '<a href="javascript:alert(1)" target="_blank">Evil Link</a>',
      '<a href="/plugin.php?id=zqlj_sign" target="_blank">Daily Check-in</a>',
      '<img src="https://cdn.example/icon.png" onerror="alert(2)" width="24" height="24" />',
      '</div>',
    ].join('');

    const clean = sanitizeSlotHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<style');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('position:fixed');
    expect(clean).not.toContain('style=');
    expect(clean).not.toContain('javascript:');

    expect(clean).toContain('Daily Check-in');
    expect(clean).toContain('href="/plugin.php?id=zqlj_sign"');
    expect(clean).toContain('rel="noopener noreferrer nofollow"');
    expect(clean).toContain('loading="lazy"');
  });

  it('rejects external or protocol-relative action endpoints and unsafe link schemes', () => {
    expect(
      sanitizeSlotNode({
        kind: 'action',
        label: 'Steal',
        actionEndpoint: 'https://evil.example/api/v1/steal',
      }),
    ).toBeNull();

    expect(
      sanitizeSlotNode({
        kind: 'action',
        label: 'Steal',
        actionEndpoint: '//evil.example/api/v1/steal',
      }),
    ).toBeNull();

    expect(
      sanitizeSlotNode({
        kind: 'action',
        label: 'Check in',
        actionEndpoint: '/api/v1/plugins/checkin/claim',
        tone: 'primary',
      }),
    ).toMatchObject({
      kind: 'action',
      label: 'Check in',
      actionEndpoint: '/api/v1/plugins/checkin/claim',
      method: 'POST',
    });

    expect(
      sanitizeSlotNode({
        kind: 'link',
        label: 'XSS',
        href: 'javascript:alert(1)',
      }),
    ).toBeNull();
  });

  it('renders declarative SlotNodes to escaped HTML for classic PHP template injection', () => {
    const html = renderSlotNodeToSafeHtml({
      kind: 'card',
      title: 'Check-in <Bonus>',
      body: 'Claim +10 pts',
      ctaLabel: 'Go',
      ctaHref: '/checkin',
    });
    expect(html).toContain('Check-in &lt;Bonus&gt;');
    expect(html).toContain('href="/checkin"');
    expect(html).not.toContain('<Bonus>');
  });
});
