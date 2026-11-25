export type ContentFormat = 'markdown' | 'bbcode' | 'html';

export type TableAlignment = 'left' | 'center' | 'right' | null;

export interface ListItemNode {
  readonly checked?: boolean;
  readonly children: readonly ContentNode[];
}

export type ContentNode =
  | { readonly type: 'text'; readonly value: string }
  | { readonly type: 'lineBreak' }
  | { readonly type: 'thematicBreak' }
  | { readonly type: 'bold'; readonly children: readonly ContentNode[] }
  | { readonly type: 'italic'; readonly children: readonly ContentNode[] }
  | { readonly type: 'underline'; readonly children: readonly ContentNode[] }
  | { readonly type: 'strikethrough'; readonly children: readonly ContentNode[] }
  | { readonly type: 'inlineCode'; readonly code: string }
  | { readonly type: 'color'; readonly color: string; readonly children: readonly ContentNode[] }
  | {
      readonly type: 'backcolor';
      readonly color: string;
      readonly children: readonly ContentNode[];
    }
  | { readonly type: 'size'; readonly size: string; readonly children: readonly ContentNode[] }
  | {
      readonly type: 'align';
      readonly align: 'left' | 'center' | 'right';
      readonly children: readonly ContentNode[];
    }
  | { readonly type: 'link'; readonly url: string; readonly children: readonly ContentNode[] }
  | {
      readonly type: 'image';
      readonly url: string;
      readonly alt: string;
      readonly width?: number;
      readonly height?: number;
    }
  | { readonly type: 'attach'; readonly attachmentId: number }
  | { readonly type: 'paragraph'; readonly children: readonly ContentNode[] }
  | {
      readonly type: 'heading';
      readonly level: 1 | 2 | 3 | 4 | 5 | 6;
      readonly children: readonly ContentNode[];
    }
  | { readonly type: 'blockquote'; readonly children: readonly ContentNode[] }
  | { readonly type: 'codeBlock'; readonly language: string; readonly code: string }
  | { readonly type: 'list'; readonly ordered: boolean; readonly items: readonly ListItemNode[] }
  | {
      readonly type: 'table';
      readonly headers: readonly (readonly ContentNode[])[];
      readonly alignments: readonly TableAlignment[];
      readonly rows: readonly (readonly (readonly ContentNode[])[])[];
    }
  | {
      readonly type: 'hide';
      readonly requirement?: string;
      readonly children: readonly ContentNode[];
    };

const SAFE_COLOR_HEX_OR_NAME_RE = /^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|[a-zA-Z]{3,20})$/;
const SAFE_COLOR_RGB_RE = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i;
const SAFE_COLOR_RGBA_RE =
  /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(0|1|0?\.\d{1,3})\s*\)$/i;
const SAFE_SIZE_LEGACY_RE = /^[1-7]$/;
const SAFE_SIZE_UNIT_RE = /^(\d{1,2}(?:\.\d{1,2})?)(px|pt)$/i;

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Allows only http:, https:, mailto:, and relative paths (`/`, `#`).
 * Rejects javascript:, vbscript:, data:, and control characters.
 */
export function sanitizeUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }
  // Reject ASCII control characters / whitespace smuggling inside schemes
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return null;
    }
  }

  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\')) {
    return trimmed;
  }
  if (trimmed.startsWith('#')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function sanitizeColor(rawColor: string): string | null {
  const trimmed = rawColor.trim();
  if (SAFE_COLOR_HEX_OR_NAME_RE.test(trimmed)) {
    return trimmed;
  }
  const rgbMatch = SAFE_COLOR_RGB_RE.exec(trimmed);
  if (rgbMatch) {
    const r = Number.parseInt(rgbMatch[1] ?? '', 10);
    const g = Number.parseInt(rgbMatch[2] ?? '', 10);
    const b = Number.parseInt(rgbMatch[3] ?? '', 10);
    if (r <= 255 && g <= 255 && b <= 255) {
      return `rgb(${r},${g},${b})`;
    }
    return null;
  }
  const rgbaMatch = SAFE_COLOR_RGBA_RE.exec(trimmed);
  if (rgbaMatch) {
    const r = Number.parseInt(rgbaMatch[1] ?? '', 10);
    const g = Number.parseInt(rgbaMatch[2] ?? '', 10);
    const b = Number.parseInt(rgbaMatch[3] ?? '', 10);
    const a = Number.parseFloat(rgbaMatch[4] ?? '');
    if (r <= 255 && g <= 255 && b <= 255 && a >= 0 && a <= 1) {
      return `rgba(${r},${g},${b},${a})`;
    }
    return null;
  }
  return null;
}

export function sanitizeSize(rawSize: string): string | null {
  const trimmed = rawSize.trim();
  if (SAFE_SIZE_LEGACY_RE.test(trimmed)) {
    return trimmed;
  }
  const unitMatch = SAFE_SIZE_UNIT_RE.exec(trimmed);
  if (unitMatch) {
    const num = Number.parseFloat(unitMatch[1] ?? '');
    const unit = (unitMatch[2] ?? '').toLowerCase();
    if (unit === 'px' && num >= 8 && num <= 72) {
      return `${num}px`;
    }
    if (unit === 'pt' && num >= 6 && num <= 48) {
      return `${num}pt`;
    }
  }
  return null;
}
