import type {
  PluginUiSlotDescriptor,
  ResolvedSlotItem,
  SlotActionNode,
  SlotFormField,
  SlotFormNode,
  SlotTone,
} from '@moiradi/shared';
import type { ClientSlotRegistration, ThemeSlotName } from '@moiradi/theme-sdk';
import DOMPurify, { type Config, type WindowLike } from 'dompurify';
import { Component, type ErrorInfo, type ReactNode, useState } from 'react';
import { DynamicPluginSlot } from './plugin-ui-loader.js';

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

export interface PluginSlotBoundaryProps {
  readonly pluginId: string;
  readonly children: ReactNode;
  readonly fallback?: ReactNode;
  readonly onError?: (error: Error, pluginId: string) => void;
}

export class PluginSlotErrorBoundary extends Component<
  PluginSlotBoundaryProps,
  ThemeErrorBoundaryState
> {
  override state: ThemeErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ThemeErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error): void {
    this.props.onError?.(error, this.props.pluginId);
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return this.props.fallback ?? null;
    }
    return this.props.children;
  }
}

export interface SlotOutletProps {
  readonly name: ThemeSlotName;
  readonly slots: readonly ClientSlotRegistration[];
  readonly resolvedItems?: readonly ResolvedSlotItem[];
  readonly uiSlots?: readonly PluginUiSlotDescriptor[];
  readonly renderNativeSlot?: (slot: ClientSlotRegistration) => ReactNode;
  readonly onNavigate?: (path: string) => void;
  readonly onAction?: (item: SlotActionNode) => Promise<void> | void;
  readonly onPluginError?: (error: Error, pluginId: string) => void;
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

function buildInitialFormValues(fields: readonly SlotFormField[]): Record<string, unknown> {
  const initial: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.defaultValue !== undefined) {
      initial[field.name] = field.defaultValue;
    } else if (field.kind === 'checkbox') {
      initial[field.name] = false;
    } else if (field.kind === 'checkbox_group') {
      initial[field.name] = [];
    } else if (field.kind === 'number') {
      initial[field.name] = field.min ?? 1;
    } else if (field.kind === 'select') {
      initial[field.name] = field.options?.[0]?.value ?? '';
    } else {
      initial[field.name] = '';
    }
  }
  return initial;
}

function SlotFormWidget({
  item,
  onAction,
}: {
  readonly item: SlotFormNode;
  readonly onAction?: ((action: SlotActionNode) => Promise<void> | void) | undefined;
}) {
  const [open, setOpen] = useState(!item.collapsible);
  const [values, setValues] = useState<Record<string, unknown>>(() =>
    buildInitialFormValues(item.fields),
  );
  const [submitting, setSubmitting] = useState(false);

  if (item.collapsible && !open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`btn btn-xs ${toneBtnClass(item.tone)}`}
      >
        {item.toggleLabel ?? item.title}
      </button>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAction || submitting) return;
    const payload: Record<string, unknown> = {};
    for (const field of item.fields) {
      const raw = values[field.name];
      if (field.kind === 'textarea' && field.splitLines) {
        payload[field.name] = String(raw ?? '')
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
      } else if (field.kind === 'number') {
        const parsed = typeof raw === 'number' ? raw : Number(raw);
        payload[field.name] = Number.isFinite(parsed) ? parsed : (field.min ?? 0);
      } else if (field.kind === 'checkbox') {
        payload[field.name] = Boolean(raw);
      } else if (field.kind === 'checkbox_group') {
        payload[field.name] = Array.isArray(raw) ? raw : [];
      } else {
        payload[field.name] = String(raw ?? '');
      }
    }
    setSubmitting(true);
    try {
      await onAction({
        kind: 'action',
        label: item.submitLabel,
        actionEndpoint: item.actionEndpoint,
        method: 'POST',
        payload,
      });
      if (item.collapsible) {
        setOpen(false);
        setValues(buildInitialFormValues(item.fields));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="card bg-base-100 border border-base-300 p-4 w-full space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold text-sm">{item.title}</h3>
          {item.description && <p className="text-xs text-base-content/70">{item.description}</p>}
        </div>
        {item.collapsible && (
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => setOpen(false)}>
            ✕
          </button>
        )}
      </div>

      <div className="space-y-2.5">
        {item.fields.map((field) => {
          const val = values[field.name];
          if (field.kind === 'checkbox') {
            return (
              <label key={field.name} className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  className="checkbox checkbox-xs checkbox-primary"
                  checked={Boolean(val)}
                  onChange={(e) =>
                    setValues((prev) => ({ ...prev, [field.name]: e.target.checked }))
                  }
                />
                <span>{field.label}</span>
              </label>
            );
          }

          if (field.kind === 'checkbox_group') {
            const selected = Array.isArray(val) ? (val as string[]) : [];
            const maxSelect = field.maxSelect;
            return (
              <div key={field.name} className="space-y-1.5">
                <div className="text-xs font-medium">{field.label}</div>
                <div className="space-y-1">
                  {(field.options ?? []).map((opt) => {
                    const checked = selected.includes(opt.value);
                    const disabled =
                      !checked && maxSelect !== undefined && selected.length >= maxSelect;
                    return (
                      <label
                        key={opt.value}
                        className="flex items-center gap-2 text-xs cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          className="checkbox checkbox-xs checkbox-primary"
                          checked={checked}
                          disabled={disabled}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...selected, opt.value]
                              : selected.filter((v) => v !== opt.value);
                            setValues((prev) => ({ ...prev, [field.name]: next }));
                          }}
                        />
                        <span>{opt.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          }

          if (field.kind === 'textarea') {
            return (
              <label key={field.name} className="block space-y-1">
                <span className="text-xs font-medium">{field.label}</span>
                <textarea
                  className="textarea textarea-bordered textarea-sm w-full"
                  rows={field.rows ?? 4}
                  required={field.required}
                  placeholder={field.placeholder}
                  value={String(val ?? '')}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                />
              </label>
            );
          }

          if (field.kind === 'select') {
            return (
              <label key={field.name} className="block space-y-1">
                <span className="text-xs font-medium">{field.label}</span>
                <select
                  className="select select-bordered select-sm w-full"
                  value={String(val ?? '')}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                >
                  {(field.options ?? []).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            );
          }

          return (
            <label key={field.name} className="block space-y-1">
              <span className="text-xs font-medium">{field.label}</span>
              <input
                type={field.kind === 'number' ? 'number' : 'text'}
                className="input input-bordered input-sm w-full"
                required={field.required}
                placeholder={field.placeholder}
                min={field.min}
                max={field.max}
                maxLength={field.maxLength}
                value={String(val ?? '')}
                onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
              />
            </label>
          );
        })}
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={submitting}
          className={`btn btn-sm ${toneBtnClass(item.tone ?? 'primary')}`}
        >
          {submitting ? '...' : item.submitLabel}
        </button>
      </div>
    </form>
  );
}

function renderResolvedSlotItem(
  item: ResolvedSlotItem,
  onNavigate?: (path: string) => void,
  onAction?: (item: SlotActionNode) => Promise<void> | void,
): ReactNode {
  const handleInternalHref = (href: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!onNavigate || !href.startsWith('/') || href.startsWith('/api/')) return;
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
    case 'form':
      return <SlotFormWidget item={item} onAction={onAction} />;
    case 'progress':
      return (
        <div className="card bg-base-100 border border-base-300 p-4 w-full space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                {item.badge && (
                  <span className={`badge badge-xs ${toneBadgeClass(item.tone)}`}>
                    {item.badge}
                  </span>
                )}
                <span className="font-semibold text-sm">{item.title}</span>
              </div>
              {item.description && (
                <p className="text-xs text-base-content/70 mt-0.5">{item.description}</p>
              )}
            </div>
          </div>
          <div className="space-y-2">
            {item.items.map((row, i) => {
              const pct = row.max > 0 ? Math.min(100, Math.round((row.value / row.max) * 100)) : 0;
              return (
                <div key={row.id ?? `${row.label}-${i}`} className="space-y-1">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className={row.highlight ? 'font-semibold text-primary' : ''}>
                      {row.label}
                    </span>
                    <span className="text-base-content/70 tabular-nums">
                      {row.caption ?? `${pct}%`}
                    </span>
                  </div>
                  <progress
                    className={`progress w-full h-2 ${row.highlight ? 'progress-primary' : 'progress-neutral'}`}
                    value={row.value}
                    max={row.max}
                  />
                </div>
              );
            })}
          </div>
        </div>
      );
    case 'list':
      return (
        <div className="card bg-base-100 border border-base-300 p-4 w-full space-y-2">
          <div className="flex items-center gap-2">
            {item.badge && (
              <span className="badge badge-xs badge-primary badge-soft">{item.badge}</span>
            )}
            <h3 className="font-semibold text-sm">{item.title}</h3>
          </div>
          {item.items.length === 0 ? (
            <p className="text-xs text-base-content/60">{item.emptyLabel ?? 'No entries yet.'}</p>
          ) : (
            <ul className="divide-y divide-base-200">
              {item.items.map((row, i) => (
                <li
                  key={row.id ?? `${row.primary}-${i}`}
                  className="py-2 flex items-center justify-between gap-3 text-sm"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {row.rank !== undefined && (
                      <span className="badge badge-xs badge-ghost tabular-nums">#{row.rank}</span>
                    )}
                    <div className="min-w-0">
                      {row.href ? (
                        <a
                          href={row.href}
                          onClick={handleInternalHref(row.href)}
                          className="font-medium hover:underline truncate block"
                        >
                          {row.primary}
                        </a>
                      ) : (
                        <div className="font-medium truncate">{row.primary}</div>
                      )}
                      {row.secondary && (
                        <div className="text-xs text-base-content/60 truncate">{row.secondary}</div>
                      )}
                    </div>
                  </div>
                  {row.metric && (
                    <span className="badge badge-sm badge-ghost shrink-0 tabular-nums">
                      {row.metric}
                    </span>
                  )}
                </li>
              ))}
            </ul>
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
  uiSlots = [],
  renderNativeSlot,
  onNavigate,
  onAction,
  onPluginError,
}: SlotOutletProps) {
  const matching = slots.filter((s) => s.slotName === name);
  if (matching.length === 0 && resolvedItems.length === 0 && uiSlots.length === 0) {
    return null;
  }

  return (
    <div className="mr-slot-outlet flex flex-wrap items-center gap-2" data-slot={name}>
      {matching.map((slot, idx) => (
        <PluginSlotErrorBoundary
          key={`static:${slot.pluginId}:${idx}`}
          pluginId={slot.pluginId}
          {...(onPluginError !== undefined ? { onError: onPluginError } : {})}
        >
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
          {...(onPluginError !== undefined ? { onError: onPluginError } : {})}
        >
          {renderResolvedSlotItem(item, onNavigate, onAction)}
        </PluginSlotErrorBoundary>
      ))}
      {uiSlots.map((descriptor) => (
        <DynamicPluginSlot
          key={`ui:${descriptor.pluginId}:${descriptor.exportName}`}
          descriptor={descriptor}
          {...(onNavigate !== undefined ? { onNavigate } : {})}
          {...(onPluginError !== undefined ? { onError: onPluginError } : {})}
        />
      ))}
    </div>
  );
}
