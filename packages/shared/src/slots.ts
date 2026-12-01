import { escapeHtml, sanitizeUrl } from './content/ast.js';
import { sanitizeSlotHtml } from './content/html-sanitizer.js';

export type SlotTone = 'neutral' | 'primary' | 'success' | 'warning' | 'info' | 'error';

export interface SlotViewerContext {
  readonly userId: number | null;
  readonly username: string | null;
  readonly roleSlugs: readonly string[];
  readonly locale: string;
  readonly path?: string;
  readonly forumId?: number;
  readonly threadId?: number;
  readonly postId?: number;
}

export interface SlotBadgeNode {
  readonly kind: 'badge';
  readonly id?: string;
  readonly label: string;
  readonly tone?: SlotTone;
  readonly href?: string;
}

export interface SlotLinkNode {
  readonly kind: 'link';
  readonly id?: string;
  readonly label: string;
  readonly href: string;
  readonly tone?: SlotTone;
}

export interface SlotActionNode {
  readonly kind: 'action';
  readonly id?: string;
  readonly label: string;
  readonly actionEndpoint: string;
  readonly method?: 'POST';
  readonly payload?: Readonly<Record<string, unknown>>;
  readonly tone?: SlotTone;
  readonly disabled?: boolean;
}

export interface SlotCardNode {
  readonly kind: 'card';
  readonly id?: string;
  readonly title: string;
  readonly body?: string;
  readonly badge?: string;
  readonly tone?: SlotTone;
  readonly ctaLabel?: string;
  readonly ctaHref?: string;
}

export interface SlotHtmlNode {
  readonly kind: 'html';
  readonly id?: string;
  readonly html: string;
}

export type SlotNode = SlotBadgeNode | SlotLinkNode | SlotActionNode | SlotCardNode | SlotHtmlNode;

export type ResolvedSlotItem = SlotNode & {
  readonly pluginId: string;
};

export interface SlotsApiResponse {
  readonly slots: Readonly<Record<string, readonly ResolvedSlotItem[]>>;
}

function sanitizeSafeActionEndpoint(endpoint: string): string | null {
  const trimmed = endpoint.trim();
  // Action endpoints MUST be same-origin /api/v1/ paths (never external URLs or protocol-relative)
  if (!trimmed.startsWith('/api/v1/') || trimmed.startsWith('//')) {
    return null;
  }
  return trimmed;
}

/**
 * Validates and sanitizes a SlotNode before returning it over `/api/v1/slots`.
 * Returns `null` if the node becomes empty or invalid after sanitization.
 */
export function sanitizeSlotNode(node: SlotNode): SlotNode | null {
  switch (node.kind) {
    case 'badge': {
      const label = node.label.trim();
      if (!label) return null;
      const safeHref = node.href ? (sanitizeUrl(node.href) ?? undefined) : undefined;
      return {
        kind: 'badge',
        ...(node.id ? { id: node.id } : {}),
        label,
        ...(node.tone ? { tone: node.tone } : {}),
        ...(safeHref ? { href: safeHref } : {}),
      };
    }
    case 'link': {
      const label = node.label.trim();
      const safeHref = sanitizeUrl(node.href);
      if (!label || !safeHref) return null;
      return {
        kind: 'link',
        ...(node.id ? { id: node.id } : {}),
        label,
        href: safeHref,
        ...(node.tone ? { tone: node.tone } : {}),
      };
    }
    case 'action': {
      const label = node.label.trim();
      const safeEndpoint = sanitizeSafeActionEndpoint(node.actionEndpoint);
      if (!label || !safeEndpoint) return null;
      return {
        kind: 'action',
        ...(node.id ? { id: node.id } : {}),
        label,
        actionEndpoint: safeEndpoint,
        method: 'POST',
        ...(node.payload ? { payload: node.payload } : {}),
        ...(node.tone ? { tone: node.tone } : {}),
        ...(node.disabled !== undefined ? { disabled: node.disabled } : {}),
      };
    }
    case 'card': {
      const title = node.title.trim();
      if (!title) return null;
      const safeHref = node.ctaHref ? (sanitizeUrl(node.ctaHref) ?? undefined) : undefined;
      return {
        kind: 'card',
        ...(node.id ? { id: node.id } : {}),
        title,
        ...(node.body ? { body: node.body } : {}),
        ...(node.badge ? { badge: node.badge } : {}),
        ...(node.tone ? { tone: node.tone } : {}),
        ...(node.ctaLabel && safeHref ? { ctaLabel: node.ctaLabel, ctaHref: safeHref } : {}),
      };
    }
    case 'html': {
      const safeHtml = sanitizeSlotHtml(node.html);
      if (!safeHtml) return null;
      return {
        kind: 'html',
        ...(node.id ? { id: node.id } : {}),
        html: safeHtml,
      };
    }
  }
}

/**
 * Renders a declarative `SlotNode` to safe HTML for Classic PHP template injection
 * (`TS Plugin -> Classic PHP Template` bridge).
 */
export function renderSlotNodeToSafeHtml(node: SlotNode): string {
  const safe = sanitizeSlotNode(node);
  if (!safe) return '';

  switch (safe.kind) {
    case 'badge': {
      const inner = `<span class="mr-slot-badge">${escapeHtml(safe.label)}</span>`;
      return safe.href ? `<a href="${escapeHtml(safe.href)}">${inner}</a>` : inner;
    }
    case 'link':
      return `<a class="mr-slot-link" href="${escapeHtml(safe.href)}">${escapeHtml(safe.label)}</a>`;
    case 'action':
      return `<span class="mr-slot-action">${escapeHtml(safe.label)}</span>`;
    case 'card': {
      const badgeHtml = safe.badge
        ? `<span class="mr-slot-badge">${escapeHtml(safe.badge)}</span> `
        : '';
      const bodyHtml = safe.body ? `<p>${escapeHtml(safe.body)}</p>` : '';
      const ctaHtml =
        safe.ctaLabel && safe.ctaHref
          ? ` <a href="${escapeHtml(safe.ctaHref)}">${escapeHtml(safe.ctaLabel)}</a>`
          : '';
      return `<div class="mr-slot-card"><strong>${badgeHtml}${escapeHtml(safe.title)}</strong>${bodyHtml}${ctaHtml}</div>`;
    }
    case 'html':
      return safe.html;
  }
}
