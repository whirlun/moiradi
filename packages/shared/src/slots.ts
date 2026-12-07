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

export interface SlotFormFieldOption {
  readonly value: string;
  readonly label: string;
}

export interface SlotFormField {
  readonly name: string;
  readonly kind: 'text' | 'textarea' | 'number' | 'checkbox' | 'select' | 'checkbox_group';
  readonly label: string;
  readonly placeholder?: string;
  readonly required?: boolean;
  readonly defaultValue?: string | number | boolean | readonly string[];
  readonly min?: number;
  readonly max?: number;
  readonly maxLength?: number;
  readonly rows?: number;
  /** For `textarea`: splits non-empty trimmed lines into a `string[]` payload field. */
  readonly splitLines?: boolean;
  /** For `select` and `checkbox_group`. */
  readonly options?: readonly SlotFormFieldOption[];
  /** For `checkbox_group`: maximum selectable items. */
  readonly maxSelect?: number;
}

export interface SlotFormNode {
  readonly kind: 'form';
  readonly id?: string;
  readonly title: string;
  readonly description?: string;
  readonly collapsible?: boolean;
  readonly toggleLabel?: string;
  readonly submitLabel: string;
  readonly actionEndpoint: string;
  readonly method?: 'POST';
  readonly tone?: SlotTone;
  readonly fields: readonly SlotFormField[];
}

export interface SlotProgressItem {
  readonly id?: string;
  readonly label: string;
  readonly value: number;
  readonly max: number;
  readonly caption?: string;
  readonly highlight?: boolean;
}

export interface SlotProgressNode {
  readonly kind: 'progress';
  readonly id?: string;
  readonly title: string;
  readonly badge?: string;
  readonly description?: string;
  readonly tone?: SlotTone;
  readonly items: readonly SlotProgressItem[];
}

export interface SlotListItem {
  readonly id?: string;
  readonly rank?: number;
  readonly primary: string;
  readonly secondary?: string;
  readonly metric?: string;
  readonly href?: string;
}

export interface SlotListNode {
  readonly kind: 'list';
  readonly id?: string;
  readonly title: string;
  readonly badge?: string;
  readonly emptyLabel?: string;
  readonly items: readonly SlotListItem[];
}

export interface SlotHtmlNode {
  readonly kind: 'html';
  readonly id?: string;
  readonly html: string;
}

export type SlotNode =
  | SlotBadgeNode
  | SlotLinkNode
  | SlotActionNode
  | SlotCardNode
  | SlotFormNode
  | SlotProgressNode
  | SlotListNode
  | SlotHtmlNode;

export type ResolvedSlotItem = SlotNode & {
  readonly pluginId: string;
};

export interface ResolvedNavItem {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  readonly pluginId: string;
}

export interface PluginUiSlotDescriptor {
  readonly pluginId: string;
  readonly pluginSlug: string;
  readonly slotName: string;
  readonly entryUrl: string;
  readonly exportName: string;
  readonly priority: number;
}

export interface PluginUiPageDescriptor {
  readonly pluginId: string;
  readonly pluginSlug: string;
  readonly path: string;
  readonly entryUrl: string;
  readonly exportName: string;
  readonly title?: string;
}

export interface SlotsApiResponse {
  readonly slots: Readonly<Record<string, readonly ResolvedSlotItem[]>>;
  readonly navItems?: readonly ResolvedNavItem[];
  readonly uiSlots?: Readonly<Record<string, readonly PluginUiSlotDescriptor[]>>;
  readonly uiPages?: readonly PluginUiPageDescriptor[];
}

export interface PluginPageApiResponse {
  readonly slug: string;
  readonly pluginId: string;
  readonly title: string;
  readonly description?: string;
  readonly nodes: readonly ResolvedSlotItem[];
}

export interface PluginSettingFieldDescriptor {
  readonly key: string;
  readonly kind: 'string' | 'number' | 'boolean' | 'enum';
  readonly label: string;
  readonly required: boolean;
  readonly secret?: boolean;
  readonly defaultValue?: unknown;
  readonly min?: number;
  readonly max?: number;
  readonly options?: readonly string[];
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
    case 'form': {
      const title = node.title.trim();
      const submitLabel = node.submitLabel.trim();
      const safeEndpoint = sanitizeSafeActionEndpoint(node.actionEndpoint);
      if (!title || !submitLabel || !safeEndpoint || node.fields.length === 0) return null;
      const safeFields: SlotFormField[] = [];
      for (const field of node.fields) {
        const name = field.name.trim();
        const label = field.label.trim();
        if (!name || !label || !/^[a-zA-Z0-9_.-]+$/.test(name)) continue;
        safeFields.push({
          ...field,
          name,
          label,
        });
      }
      if (safeFields.length === 0) return null;
      return {
        kind: 'form',
        ...(node.id ? { id: node.id } : {}),
        title,
        ...(node.description ? { description: node.description } : {}),
        ...(node.collapsible !== undefined ? { collapsible: node.collapsible } : {}),
        ...(node.toggleLabel ? { toggleLabel: node.toggleLabel } : {}),
        submitLabel,
        actionEndpoint: safeEndpoint,
        method: 'POST',
        ...(node.tone ? { tone: node.tone } : {}),
        fields: safeFields,
      };
    }
    case 'progress': {
      const title = node.title.trim();
      if (!title) return null;
      const safeItems = node.items
        .map((item) => ({
          ...item,
          label: item.label.trim(),
          value: Number.isFinite(item.value) ? Math.max(0, item.value) : 0,
          max: Number.isFinite(item.max) && item.max > 0 ? item.max : 100,
        }))
        .filter((item) => item.label.length > 0);
      return {
        kind: 'progress',
        ...(node.id ? { id: node.id } : {}),
        title,
        ...(node.badge ? { badge: node.badge } : {}),
        ...(node.description ? { description: node.description } : {}),
        ...(node.tone ? { tone: node.tone } : {}),
        items: safeItems,
      };
    }
    case 'list': {
      const title = node.title.trim();
      if (!title) return null;
      const safeItems: SlotListItem[] = [];
      for (const item of node.items) {
        const primary = item.primary.trim();
        if (!primary) continue;
        const safeHref = item.href ? (sanitizeUrl(item.href) ?? undefined) : undefined;
        safeItems.push({
          ...(item.id ? { id: item.id } : {}),
          ...(item.rank !== undefined ? { rank: item.rank } : {}),
          primary,
          ...(item.secondary ? { secondary: item.secondary } : {}),
          ...(item.metric ? { metric: item.metric } : {}),
          ...(safeHref ? { href: safeHref } : {}),
        });
      }
      return {
        kind: 'list',
        ...(node.id ? { id: node.id } : {}),
        title,
        ...(node.badge ? { badge: node.badge } : {}),
        ...(node.emptyLabel ? { emptyLabel: node.emptyLabel } : {}),
        items: safeItems,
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
    case 'form':
      return `<div class="mr-slot-form"><strong>${escapeHtml(safe.title)}</strong></div>`;
    case 'progress': {
      const rows = safe.items
        .map(
          (i) => `<li>${escapeHtml(i.label)}${i.caption ? ` (${escapeHtml(i.caption)})` : ''}</li>`,
        )
        .join('');
      return `<div class="mr-slot-progress"><strong>${escapeHtml(safe.title)}</strong><ul>${rows}</ul></div>`;
    }
    case 'list': {
      const rows = safe.items
        .map(
          (i) => `<li>${escapeHtml(i.primary)}${i.metric ? ` — ${escapeHtml(i.metric)}` : ''}</li>`,
        )
        .join('');
      return `<div class="mr-slot-list"><strong>${escapeHtml(safe.title)}</strong><ul>${rows}</ul></div>`;
    }
    case 'html':
      return safe.html;
  }
}
