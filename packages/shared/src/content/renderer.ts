import {
  type ContentFormat,
  type ContentNode,
  escapeHtml,
  sanitizeColor,
  sanitizeSize,
  sanitizeUrl,
} from './ast.js';
import { parseBbcodeToAst } from './bbcode.js';
import { parseMarkdownToAst } from './markdown.js';

export interface ResolvedAttachment {
  readonly url: string;
  readonly filename: string;
  readonly isImage: boolean;
}

export interface RenderOptions {
  readonly canViewHidden?: (requirement?: string) => boolean;
  readonly resolveAttachment?: (attachmentId: number) => ResolvedAttachment | null;
}

function renderNode(node: ContentNode, options: RenderOptions): string {
  switch (node.type) {
    case 'text':
      return escapeHtml(node.value);
    case 'lineBreak':
      return '<br />';
    case 'thematicBreak':
      return '<hr />';
    case 'bold':
      return `<strong>${renderAstToSafeHtml(node.children, options)}</strong>`;
    case 'italic':
      return `<em>${renderAstToSafeHtml(node.children, options)}</em>`;
    case 'underline':
      return `<u>${renderAstToSafeHtml(node.children, options)}</u>`;
    case 'strikethrough':
      return `<del>${renderAstToSafeHtml(node.children, options)}</del>`;
    case 'inlineCode':
      return `<code>${escapeHtml(node.code)}</code>`;
    case 'color': {
      const safe = sanitizeColor(node.color);
      const inner = renderAstToSafeHtml(node.children, options);
      return safe ? `<span style="color:${safe}">${inner}</span>` : inner;
    }
    case 'backcolor': {
      const safe = sanitizeColor(node.color);
      const inner = renderAstToSafeHtml(node.children, options);
      return safe ? `<span style="background-color:${safe}">${inner}</span>` : inner;
    }
    case 'size': {
      const safe = sanitizeSize(node.size);
      const inner = renderAstToSafeHtml(node.children, options);
      return safe ? `<span data-size="${safe}">${inner}</span>` : inner;
    }
    case 'align': {
      const inner = renderAstToSafeHtml(node.children, options);
      return `<div style="text-align:${node.align}">${inner}</div>`;
    }
    case 'link': {
      const safeUrl = sanitizeUrl(node.url);
      const inner = renderAstToSafeHtml(node.children, options);
      if (!safeUrl) {
        return inner;
      }
      return `<a href="${escapeHtml(safeUrl)}" rel="noopener noreferrer nofollow">${inner}</a>`;
    }
    case 'image': {
      const safeUrl = sanitizeUrl(node.url);
      if (!safeUrl) {
        return '';
      }
      const wAttr =
        node.width !== undefined && node.width > 0 && node.width <= 4096
          ? ` width="${node.width}"`
          : '';
      const hAttr =
        node.height !== undefined && node.height > 0 && node.height <= 4096
          ? ` height="${node.height}"`
          : '';
      return `<img src="${escapeHtml(safeUrl)}" alt="${escapeHtml(node.alt)}"${wAttr}${hAttr} loading="lazy" />`;
    }
    case 'attach': {
      const resolved = options.resolveAttachment?.(node.attachmentId);
      if (!resolved) {
        return `<span class="mr-attachment-missing" data-aid="${node.attachmentId}">[Attachment #${node.attachmentId}]</span>`;
      }
      const safeUrl = sanitizeUrl(resolved.url);
      if (!safeUrl) {
        return '';
      }
      if (resolved.isImage) {
        return `<img src="${escapeHtml(safeUrl)}" alt="${escapeHtml(resolved.filename)}" loading="lazy" />`;
      }
      return `<a href="${escapeHtml(safeUrl)}" class="mr-attachment" download>${escapeHtml(resolved.filename)}</a>`;
    }
    case 'paragraph':
      return `<p>${renderAstToSafeHtml(node.children, options)}</p>`;
    case 'heading':
      return `<h${node.level}>${renderAstToSafeHtml(node.children, options)}</h${node.level}>`;
    case 'blockquote':
      return `<blockquote>${renderAstToSafeHtml(node.children, options)}</blockquote>`;
    case 'codeBlock': {
      const langClass =
        node.language && /^[a-zA-Z0-9_+-]+$/.test(node.language)
          ? ` class="language-${node.language}"`
          : '';
      return `<pre><code${langClass}>${escapeHtml(node.code)}</code></pre>`;
    }
    case 'list': {
      const tag = node.ordered ? 'ol' : 'ul';
      const itemsHtml = node.items
        .map((item) => {
          const inner = renderAstToSafeHtml(item.children, options);
          if (item.checked !== undefined) {
            const checkedAttr = item.checked ? ' checked' : '';
            return `<li class="mr-task-item"><input type="checkbox" disabled${checkedAttr} /> ${inner}</li>`;
          }
          return `<li>${inner}</li>`;
        })
        .join('');
      return `<${tag}>${itemsHtml}</${tag}>`;
    }
    case 'table': {
      const headHtml =
        node.headers.length > 0
          ? `<thead><tr>${node.headers
              .map((cell, idx) => {
                const align = node.alignments[idx];
                const attr = align ? ` style="text-align:${align}"` : '';
                return `<th${attr}>${renderAstToSafeHtml(cell, options)}</th>`;
              })
              .join('')}</tr></thead>`
          : '';
      const bodyRows = node.rows
        .map((row) => {
          const cells = row
            .map((cell, idx) => {
              const align = node.alignments[idx];
              const attr = align ? ` style="text-align:${align}"` : '';
              return `<td${attr}>${renderAstToSafeHtml(cell, options)}</td>`;
            })
            .join('');
          return `<tr>${cells}</tr>`;
        })
        .join('');
      return `<table>${headHtml}<tbody>${bodyRows}</tbody></table>`;
    }
    case 'hide': {
      const allowed = options.canViewHidden ? options.canViewHidden(node.requirement) : false;
      if (!allowed) {
        const reqAttr = node.requirement
          ? ` data-requirement="${escapeHtml(node.requirement)}"`
          : '';
        return `<div class="mr-hidden-locked"${reqAttr}>Hidden content requires unlock.</div>`;
      }
      return `<div class="mr-hidden-unlocked">${renderAstToSafeHtml(node.children, options)}</div>`;
    }
  }
}

export function renderAstToSafeHtml(
  nodes: readonly ContentNode[],
  options: RenderOptions = {},
): string {
  return nodes.map((n) => renderNode(n, options)).join('');
}

export interface RenderContentInput extends RenderOptions {
  readonly raw: string;
  readonly format: ContentFormat;
}

export function renderContent(input: RenderContentInput): {
  readonly ast: readonly ContentNode[];
  readonly html: string;
} {
  if (input.format === 'markdown') {
    const ast = parseMarkdownToAst(input.raw);
    return { ast, html: renderAstToSafeHtml(ast, input) };
  }
  if (input.format === 'bbcode') {
    const ast = parseBbcodeToAst(input.raw);
    return { ast, html: renderAstToSafeHtml(ast, input) };
  }
  // Plain escaped fallback for legacy raw HTML unless explicitly sanitized upstream
  const ast: readonly ContentNode[] = [{ type: 'text', value: input.raw }];
  return { ast, html: escapeHtml(input.raw) };
}
