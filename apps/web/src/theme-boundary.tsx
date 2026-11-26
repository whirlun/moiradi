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
  readonly renderNativeSlot?: (slot: ClientSlotRegistration) => ReactNode;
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

/**
 * Renders all registered plugin UI extensions for a named slot, isolating each
 * plugin inside its own error boundary.
 */
export function SlotOutlet({ name, slots, renderNativeSlot }: SlotOutletProps) {
  const matching = slots.filter((s) => s.slotName === name);
  if (matching.length === 0) {
    return null;
  }

  return (
    <div className="mr-slot-outlet" data-slot={name}>
      {matching.map((slot, idx) => (
        <PluginSlotErrorBoundary key={`${slot.pluginId}:${idx}`} pluginId={slot.pluginId}>
          {slot.kind === 'native-esm' && renderNativeSlot ? (
            renderNativeSlot(slot)
          ) : slot.kind === 'legacy-html' && slot.html ? (
            <div
              className="mr-slot-legacy"
              data-plugin={slot.pluginId}
              // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized via DOMPurify
              dangerouslySetInnerHTML={{ __html: sanitizeSlotHtml(slot.html) }}
            />
          ) : null}
        </PluginSlotErrorBoundary>
      ))}
    </div>
  );
}
