import type { ResolvedSlotItem, SlotActionNode, SlotTone } from '@moiradi/shared';
import type { ClientSlotRegistration, ThemeSlotName } from '@moiradi/theme-sdk';
import DOMPurify, { type Config, type WindowLike } from 'dompurify';
import { Component, type ErrorInfo, type ReactNode } from 'react';

function escapeHtmlFallback(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface ThemeErrorBoundaryProps {
  readonly fallback: ReactNode;
  readonly onError?: (error: Error, info: ErrorInfo) => void;
  readonly children: ReactNode;
}

interface ThemeErrorBoundaryState {
  readonly hasError: boolean;
}

/**
 * Catches runtime render errors inside a third-party Theme Pack and renders
 * the built-in `default-native` fallback so the forum never white-screens.
 */
export class ThemeErrorBoundary extends Component<
  ThemeErrorBoundaryProps,
  ThemeErrorBoundaryState
> {
  override state: ThemeErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ThemeErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

interface PluginSlotBoundaryProps {
  readonly pluginId: string;
  readonly children: ReactNode;
}

class PluginSlotErrorBoundary extends Component<PluginSlotBoundaryProps, ThemeErrorBoundaryState> {
  override state: ThemeErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ThemeErrorBoundaryState {
    return { hasError: true };
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

export interface SlotOutletProps {
  readonly name: ThemeSlotName;
  readonly slots: readonly ClientSlotRegistration[];
  readonly resolvedItems?: readonly ResolvedSlotItem[];
  readonly renderNativeSlot?: (slot: ClientSlotRegistration) => ReactNode;
  readonly onNavigate?: (path: string) => void;
  readonly onAction?: (item: SlotActionNode) => Promise<void> | void;
}

const SLOT_PURIFY_CONFIG: Config = {
  ALLOWED_TAGS: [
    'div',
    'span',
    'p',
    'br',
    'hr',
    'a',
    'img',
    'strong',
    'b',
    'em',
    'i',
    'u',
    'del',
    'small',
    'ul',
    'ol',
    'li',
    'code',
    'pre',
    'blockquote',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
  ],
  ALLOWED_ATTR: ['href', 'title', 'src', 'alt', 'width', 'height', 'class', 'rel', 'target'],
  ALLOW_DATA_ATTR: false,
  FORBID_ATTR: ['style'],
  FORBID_TAGS: [
    'script',
    'style',
    'iframe',
    'object',
    'embed',
    'svg',
    'math',
    'form',
    'link',
    'meta',
    'base',
  ],
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|\/(?!\/|\\)|#)/i,
};

/**
 * Sanitizes legacy PHP plugin slot HTML fragments using DOMPurify (real HTML5 DOM parser),
 * defeating entity-encoded schemes (`java&#x09;script:`), mXSS, and CSS injection.
 * Fails closed to full HTML escaping if called in a DOM-less environment.
 */
export function sanitizeSlotHtml(rawHtml: string, win?: WindowLike): string {
  const purifier = win ? DOMPurify(win) : DOMPurify;
  if (!purifier.isSupported) {
    return escapeHtmlFallback(rawHtml);
  }
  return String(purifier.sanitize(rawHtml, SLOT_PURIFY_CONFIG));
}

function toneBadgeClass(tone?: SlotTone): string {
  switch (tone) {
    case 'primary':
      return 'badge-primary badge-soft';
    case 'success':
      return 'badge-success badge-soft';
    case 'warning':
      return 'badge-warning badge-soft';
    case 'info':
      return 'badge-info badge-soft';
    case 'error':
      return 'badge-error badge-soft';
    default:
      return 'badge-ghost';
  }
}

function toneBtnClass(tone?: SlotTone): string {
  switch (tone) {
    case 'primary':
      return 'btn-primary';
    case 'success':
      return 'btn-success';
    case 'warning':
      return 'btn-warning';
    case 'info':
      return 'btn-info';
    case 'error':
      return 'btn-error';
    default:
      return 'btn-ghost border border-base-300';
  }
}

function renderResolvedSlotItem(
  item: ResolvedSlotItem,
  onNavigate?: (path: string) => void,
  onAction?: (item: SlotActionNode) => Promise<void> | void,
): ReactNode {
  const handleInternalHref = (href: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!onNavigate || !href.startsWith('/')) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(href);
  };

  switch (item.kind) {
    case 'badge':
      return item.href ? (
        <a
          href={item.href}
          onClick={handleInternalHref(item.href)}
          className={`badge badge-sm ${toneBadgeClass(item.tone)}`}
        >
          {item.label}
        </a>
      ) : (
        <span className={`badge badge-sm ${toneBadgeClass(item.tone)}`}>{item.label}</span>
      );
    case 'link':
      return (
        <a
          href={item.href}
          onClick={handleInternalHref(item.href)}
          className={`btn btn-xs ${toneBtnClass(item.tone)}`}
        >
          {item.label}
        </a>
      );
    case 'action':
      return (
        <button
          type="button"
          disabled={item.disabled}
          onClick={() => void onAction?.(item)}
          className={`btn btn-xs ${toneBtnClass(item.tone)}`}
        >
          {item.label}
        </button>
      );
    case 'card':
      return (
        <div className="card bg-base-100 border border-base-300 px-4 py-3 flex flex-row flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2">
              {item.badge && (
                <span className={`badge badge-xs ${toneBadgeClass(item.tone)}`}>{item.badge}</span>
              )}
              <span className="font-semibold text-sm">{item.title}</span>
            </div>
            {item.body && <p className="text-xs text-base-content/70">{item.body}</p>}
          </div>
          {item.ctaLabel && item.ctaHref && (
            <a
              href={item.ctaHref}
              onClick={handleInternalHref(item.ctaHref)}
              className={`btn btn-xs shrink-0 ${toneBtnClass(item.tone)}`}
            >
              {item.ctaLabel}
            </a>
          )}
        </div>
      );
    case 'html':
      return (
        <div
          className="mr-slot-legacy overflow-hidden"
          data-plugin={item.pluginId}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: server-sanitized via parse5 + client-sanitized via DOMPurify
          dangerouslySetInnerHTML={{ __html: sanitizeSlotHtml(item.html) }}
        />
      );
  }
}

/**
 * Renders all registered plugin UI extensions for a named slot, isolating each
 * plugin inside its own error boundary.
 */
export function SlotOutlet({
  name,
  slots,
  resolvedItems = [],
  renderNativeSlot,
  onNavigate,
  onAction,
}: SlotOutletProps) {
  const matching = slots.filter((s) => s.slotName === name);
  if (matching.length === 0 && resolvedItems.length === 0) {
    return null;
  }

  return (
    <div className="mr-slot-outlet flex flex-wrap items-center gap-2" data-slot={name}>
      {matching.map((slot, idx) => (
        <PluginSlotErrorBoundary key={`static:${slot.pluginId}:${idx}`} pluginId={slot.pluginId}>
          {slot.kind === 'native-esm' && renderNativeSlot ? (
            renderNativeSlot(slot)
          ) : slot.kind === 'legacy-html' && slot.html ? (
            <div
              className="mr-slot-legacy overflow-hidden"
              data-plugin={slot.pluginId}
              // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized via DOMPurify
              dangerouslySetInnerHTML={{ __html: sanitizeSlotHtml(slot.html) }}
            />
          ) : null}
        </PluginSlotErrorBoundary>
      ))}
      {resolvedItems.map((item, idx) => (
        <PluginSlotErrorBoundary
          key={`resolved:${item.pluginId}:${item.id ?? idx}`}
          pluginId={item.pluginId}
        >
          {renderResolvedSlotItem(item, onNavigate, onAction)}
        </PluginSlotErrorBoundary>
      ))}
    </div>
  );
}
