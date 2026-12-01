import { type DefaultTreeAdapterTypes, parseFragment, serialize } from 'parse5';
import { sanitizeUrl } from './ast.js';

const DROP_SUBTREE_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'applet',
  'svg',
  'math',
  'template',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'option',
  'link',
  'meta',
  'base',
  'noscript',
]);

const ALLOWED_TAGS = new Set([
  'a',
  'span',
  'div',
  'p',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'small',
  'code',
  'br',
  'hr',
  'ul',
  'ol',
  'li',
  'img',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
]);

const SAFE_CLASS_RE = /^[a-zA-Z0-9 _-]+$/;

function isElementNode(
  node: DefaultTreeAdapterTypes.ChildNode,
): node is DefaultTreeAdapterTypes.Element {
  return 'tagName' in node && 'attrs' in node;
}

function isTextNode(
  node: DefaultTreeAdapterTypes.ChildNode,
): node is DefaultTreeAdapterTypes.TextNode {
  return node.nodeName === '#text';
}

export interface SanitizeSlotHtmlOptions {
  /**
   * Optional pre-sanitization anchor transformer (e.g., for legacy compat plugins to
   * rewrite relative script URLs or popup links into standard paths before allowlist checks).
   * Returned `href` values are still validated by `sanitizeUrl()`.
   */
  readonly transformAnchor?: (
    rawAttrs: Readonly<Record<string, string>>,
  ) => { readonly href?: string; readonly target?: string } | null;
}

function sanitizeElementAttributes(
  tagName: string,
  attrs: readonly DefaultTreeAdapterTypes.Element['attrs'][number][],
  options?: SanitizeSlotHtmlOptions,
): DefaultTreeAdapterTypes.Element['attrs'] {
  let effectiveAttrs = attrs;
  if (tagName === 'a' && options?.transformAnchor) {
    const rawMap: Record<string, string> = {};
    for (const a of attrs) {
      rawMap[a.name.toLowerCase()] = a.value;
    }
    const transformed = options.transformAnchor(rawMap);
    if (transformed) {
      const next = attrs.filter((a) => {
        const lower = a.name.toLowerCase();
        if (transformed.href !== undefined && lower === 'href') return false;
        if (transformed.target !== undefined && lower === 'target') return false;
        return true;
      });
      if (transformed.href !== undefined) {
        next.push({ name: 'href', value: transformed.href });
      }
      if (transformed.target !== undefined) {
        next.push({ name: 'target', value: transformed.target });
      }
      effectiveAttrs = next;
    }
  }

  const out: DefaultTreeAdapterTypes.Element['attrs'] = [];
  let hasTargetBlank = false;

  for (const attr of effectiveAttrs) {
    const name = attr.name.toLowerCase();
    // Explicitly strip all inline event handlers and style attributes (prevents XSS & CSS overlay spoofing)
    if (name.startsWith('on') || name === 'style' || name === 'srcdoc') {
      continue;
    }

    if (name === 'href' && tagName === 'a') {
      const safe = sanitizeUrl(attr.value);
      if (safe) {
        out.push({ name: 'href', value: safe });
      }
      continue;
    }

    if (name === 'src' && tagName === 'img') {
      const safe = sanitizeUrl(attr.value);
      if (safe) {
        out.push({ name: 'src', value: safe });
      }
      continue;
    }

    if (name === 'target' && tagName === 'a' && attr.value === '_blank') {
      hasTargetBlank = true;
      out.push({ name: 'target', value: '_blank' });
      continue;
    }

    if (name === 'alt' && tagName === 'img') {
      out.push({ name: 'alt', value: attr.value.slice(0, 200) });
      continue;
    }

    if (name === 'title') {
      out.push({ name: 'title', value: attr.value.slice(0, 200) });
      continue;
    }

    if (name === 'class' && SAFE_CLASS_RE.test(attr.value)) {
      out.push({ name: 'class', value: attr.value.slice(0, 120) });
      continue;
    }

    if ((name === 'width' || name === 'height') && tagName === 'img') {
      const num = Number.parseInt(attr.value, 10);
      if (Number.isFinite(num) && num > 0 && num <= 2048) {
        out.push({ name, value: String(num) });
      }
    }
  }

  if (tagName === 'a') {
    out.push({
      name: 'rel',
      value: hasTargetBlank ? 'noopener noreferrer nofollow' : 'nofollow',
    });
  }
  if (tagName === 'img') {
    out.push({ name: 'loading', value: 'lazy' });
  }

  return out;
}

function sanitizeChildren(
  nodes: readonly DefaultTreeAdapterTypes.ChildNode[],
  parent: DefaultTreeAdapterTypes.ParentNode,
  options?: SanitizeSlotHtmlOptions,
): DefaultTreeAdapterTypes.ChildNode[] {
  const result: DefaultTreeAdapterTypes.ChildNode[] = [];

  for (const child of nodes) {
    if (isTextNode(child)) {
      child.parentNode = parent;
      result.push(child);
      continue;
    }

    if (!isElementNode(child)) {
      // Drop comments and non-element/non-text nodes
      continue;
    }

    const tagName = child.tagName.toLowerCase();
    if (DROP_SUBTREE_TAGS.has(tagName)) {
      continue;
    }

    if (!ALLOWED_TAGS.has(tagName)) {
      // Unwrap disallowed non-dangerous tags, keeping sanitized children
      if (child.childNodes && child.childNodes.length > 0) {
        result.push(...sanitizeChildren(child.childNodes, parent, options));
      }
      continue;
    }

    child.attrs = sanitizeElementAttributes(tagName, child.attrs, options);
    child.parentNode = parent;
    if (child.childNodes && child.childNodes.length > 0) {
      child.childNodes = sanitizeChildren(child.childNodes, child, options);
    }
    result.push(child);
  }

  return result;
}

/**
 * Sanitizes untrusted or legacy PHP HTML fragments using the WHATWG HTML5 `parse5`
 * AST parser with a strict tag & attribute allowlist. Strips `<script>`, `<style>`,
 * `<iframe>`, `on*=` handlers, `style=` attributes, and unsafe URL schemes.
 */
export function sanitizeSlotHtml(dirtyHtml: string, options?: SanitizeSlotHtmlOptions): string {
  if (!dirtyHtml || !dirtyHtml.trim()) {
    return '';
  }
  const fragment = parseFragment(dirtyHtml);
  fragment.childNodes = sanitizeChildren(fragment.childNodes, fragment, options);
  return serialize(fragment).trim();
}
