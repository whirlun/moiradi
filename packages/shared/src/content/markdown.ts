import type {
  Definition,
  ListItem,
  Nodes,
  Paragraph,
  PhrasingContent,
  Root,
  TableRow,
} from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import type { ContentNode, ListItemNode, TableAlignment } from './ast.js';

const ATTACH_OR_INLINE_HIDE_PATTERN =
  '\\[attach\\](\\d+)\\[/attach\\]|\\[hide(?:=([^\\]]+))?\\]([\\s\\S]*?)\\[/hide\\]';
const HIDE_OPEN_ONLY_RE = /^\[hide(?:=([^\]]+))?\]$/i;
const HIDE_CLOSE_ONLY_RE = /^\[\/hide\]$/i;
const HIDE_PREFIX_RE = /^\[hide(?:=([^\]]+))?\](?:\r?\n)?/i;
const HIDE_SUFFIX_RE = /(?:\r?\n)?\[\/hide\]$/i;
const MAX_AST_DEPTH = 32;

function extractMdastTextIterative(root: Nodes): string {
  const stack: Nodes[] = [root];
  let out = '';
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) continue;
    if ('value' in cur && typeof cur.value === 'string') {
      out += cur.value;
    } else if ('children' in cur && Array.isArray(cur.children)) {
      for (let i = cur.children.length - 1; i >= 0; i -= 1) {
        const child = cur.children[i];
        if (child) {
          stack.push(child as Nodes);
        }
      }
    }
  }
  return out;
}

function collectDefinitions(root: Root): ReadonlyMap<string, Definition> {
  const defs = new Map<string, Definition>();
  const walk = (node: Nodes): void => {
    if (node.type === 'definition') {
      const key = node.identifier.toLowerCase();
      if (!defs.has(key)) {
        defs.set(key, node);
      }
      return;
    }
    if ('children' in node && Array.isArray(node.children)) {
      for (const child of node.children) {
        walk(child as Nodes);
      }
    }
  };
  walk(root);
  return defs;
}

function convertTextWithDirectives(value: string): ContentNode[] {
  const regex = new RegExp(ATTACH_OR_INLINE_HIDE_PATTERN, 'gi');
  const out: ContentNode[] = [];
  let lastIndex = 0;

  for (;;) {
    const match = regex.exec(value);
    if (!match) {
      break;
    }
    if (match.index > lastIndex) {
      out.push({ type: 'text', value: value.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      out.push({ type: 'attach', attachmentId: Number.parseInt(match[1], 10) });
    } else if (match[3] !== undefined) {
      const requirement = match[2]?.trim();
      const children = convertTextWithDirectives(match[3]);
      out.push(requirement ? { type: 'hide', requirement, children } : { type: 'hide', children });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < value.length) {
    out.push({ type: 'text', value: value.slice(lastIndex) });
  }
  return out;
}

function convertPhrasing(
  nodes: readonly PhrasingContent[],
  defs: ReadonlyMap<string, Definition>,
  depth: number,
): ContentNode[] {
  const out: ContentNode[] = [];
  if (depth >= MAX_AST_DEPTH) {
    for (const node of nodes) {
      const text = extractMdastTextIterative(node);
      if (text) {
        out.push({ type: 'text', value: text });
      }
    }
    return out;
  }
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        out.push(...convertTextWithDirectives(node.value));
        break;
      case 'break':
        out.push({ type: 'lineBreak' });
        break;
      case 'strong':
        out.push({ type: 'bold', children: convertPhrasing(node.children, defs, depth + 1) });
        break;
      case 'emphasis':
        out.push({ type: 'italic', children: convertPhrasing(node.children, defs, depth + 1) });
        break;
      case 'delete':
        out.push({
          type: 'strikethrough',
          children: convertPhrasing(node.children, defs, depth + 1),
        });
        break;
      case 'inlineCode':
        out.push({ type: 'inlineCode', code: node.value });
        break;
      case 'link':
        out.push({
          type: 'link',
          url: node.url,
          children: convertPhrasing(node.children, defs, depth + 1),
        });
        break;
      case 'linkReference': {
        const def = defs.get(node.identifier.toLowerCase());
        const children = convertPhrasing(node.children, defs, depth + 1);
        if (def) {
          out.push({ type: 'link', url: def.url, children });
        } else {
          out.push(...children);
        }
        break;
      }
      case 'image':
        out.push({ type: 'image', url: node.url, alt: node.alt ?? '' });
        break;
      case 'imageReference': {
        const def = defs.get(node.identifier.toLowerCase());
        if (def) {
          out.push({ type: 'image', url: def.url, alt: node.alt ?? '' });
        } else if (node.alt) {
          out.push({ type: 'text', value: node.alt });
        }
        break;
      }
      case 'html':
        // Raw HTML is intentionally converted to escaped text for XSS safety.
        out.push({ type: 'text', value: node.value });
        break;
      case 'footnoteReference':
        out.push({ type: 'text', value: `[^${node.label ?? node.identifier}]` });
        break;
    }
  }
  return out;
}

function getSingleTextValue(paragraph: Paragraph): string | null {
  if (paragraph.children.length === 1) {
    const first = paragraph.children[0];
    if (first && first.type === 'text') {
      return first.value.trim();
    }
  }
  return null;
}

function stripParagraphHidePrefix(
  paragraph: Paragraph,
): { readonly requirement?: string; readonly rest: Paragraph | null } | null {
  const first = paragraph.children[0];
  if (!first || first.type !== 'text') {
    return null;
  }
  const match = HIDE_PREFIX_RE.exec(first.value);
  if (!match) {
    return null;
  }
  const requirement = match[1]?.trim();
  const remainingText = first.value.slice(match[0].length);
  const nextChildren: PhrasingContent[] = [];
  if (remainingText.length > 0) {
    nextChildren.push({ ...first, value: remainingText });
  }
  for (let i = 1; i < paragraph.children.length; i += 1) {
    const child = paragraph.children[i];
    if (child) {
      nextChildren.push(child);
    }
  }
  const rest: Paragraph | null =
    nextChildren.length > 0 ? { type: 'paragraph', children: nextChildren } : null;
  return requirement ? { requirement, rest } : { rest };
}

function stripParagraphHideSuffix(paragraph: Paragraph): {
  readonly matched: boolean;
  readonly rest: Paragraph | null;
} {
  const last = paragraph.children[paragraph.children.length - 1];
  if (!last || last.type !== 'text') {
    return { matched: false, rest: paragraph };
  }
  const match = HIDE_SUFFIX_RE.exec(last.value);
  if (!match) {
    return { matched: false, rest: paragraph };
  }
  const remainingText = last.value.slice(0, match.index);
  const nextChildren: PhrasingContent[] = [];
  for (let i = 0; i < paragraph.children.length - 1; i += 1) {
    const child = paragraph.children[i];
    if (child) {
      nextChildren.push(child);
    }
  }
  if (remainingText.length > 0) {
    nextChildren.push({ ...last, value: remainingText });
  }
  const rest: Paragraph | null =
    nextChildren.length > 0 ? { type: 'paragraph', children: nextChildren } : null;
  return { matched: true, rest };
}

function convertListItem(
  item: ListItem,
  defs: ReadonlyMap<string, Definition>,
  depth: number,
): ListItemNode {
  const blocks = convertBlocks(item.children, defs, depth + 1);
  let children: ContentNode[];

  // For tight list items, unwrap a leading paragraph so task checkboxes and
  // simple bullet items render inline while preserving nested lists/blocks.
  const firstBlock = blocks[0];
  if (!item.spread && firstBlock && firstBlock.type === 'paragraph') {
    children = [...firstBlock.children, ...blocks.slice(1)];
  } else {
    children = blocks;
  }

  if (item.checked === true || item.checked === false) {
    return { checked: item.checked, children };
  }
  return { children };
}

function convertTableRow(
  row: TableRow,
  defs: ReadonlyMap<string, Definition>,
  depth: number,
): readonly (readonly ContentNode[])[] {
  return row.children.map((cell) => convertPhrasing(cell.children, defs, depth + 1));
}

function convertSingleBlock(
  node: Nodes,
  defs: ReadonlyMap<string, Definition>,
  depth: number,
): ContentNode | null {
  if (depth >= MAX_AST_DEPTH) {
    const text = extractMdastTextIterative(node);
    return text ? { type: 'paragraph', children: [{ type: 'text', value: text }] } : null;
  }
  switch (node.type) {
    case 'paragraph':
      return { type: 'paragraph', children: convertPhrasing(node.children, defs, depth + 1) };
    case 'heading':
      return {
        type: 'heading',
        level: node.depth,
        children: convertPhrasing(node.children, defs, depth + 1),
      };
    case 'blockquote':
      return { type: 'blockquote', children: convertBlocks(node.children, defs, depth + 1) };
    case 'code':
      return { type: 'codeBlock', language: node.lang ?? '', code: node.value };
    case 'thematicBreak':
      return { type: 'thematicBreak' };
    case 'list':
      return {
        type: 'list',
        ordered: Boolean(node.ordered),
        items: node.children.map((item) => convertListItem(item, defs, depth + 1)),
      };
    case 'table': {
      const alignments: TableAlignment[] = (node.align ?? []).map((a) => a ?? null);
      const headerRow = node.children[0];
      const headers = headerRow ? convertTableRow(headerRow, defs, depth + 1) : [];
      const rows = node.children.slice(1).map((r) => convertTableRow(r, defs, depth + 1));
      return { type: 'table', headers, alignments, rows };
    }
    case 'html':
      // Escape raw HTML blocks as plain text paragraphs to prevent XSS.
      return { type: 'paragraph', children: [{ type: 'text', value: node.value }] };
    case 'definition':
      return null;
    case 'footnoteDefinition':
      return { type: 'blockquote', children: convertBlocks(node.children, defs, depth + 1) };
    default:
      return null;
  }
}

function convertBlocks(
  nodes: readonly Nodes[],
  defs: ReadonlyMap<string, Definition>,
  depth: number,
): ContentNode[] {
  const out: ContentNode[] = [];
  if (depth >= MAX_AST_DEPTH) {
    for (const node of nodes) {
      const text = extractMdastTextIterative(node);
      if (text) {
        out.push({ type: 'paragraph', children: [{ type: 'text', value: text }] });
      }
    }
    return out;
  }
  let i = 0;

  while (i < nodes.length) {
    const node = nodes[i];
    if (!node) {
      i += 1;
      continue;
    }

    // Handle Moiradi [hide] / [hide=req] block containers across one or more blocks
    if (node.type === 'paragraph') {
      const soleText = getSingleTextValue(node);
      const openOnly = soleText !== null ? HIDE_OPEN_ONLY_RE.exec(soleText) : null;
      const prefixed = openOnly ? null : stripParagraphHidePrefix(node);

      if (openOnly || prefixed) {
        const requirement = openOnly ? openOnly[1]?.trim() : prefixed?.requirement;
        const innerMdast: Nodes[] = [];

        if (prefixed) {
          // Check if the same paragraph also ends with [/hide]
          if (prefixed.rest) {
            const sameParaClose = stripParagraphHideSuffix(prefixed.rest);
            if (sameParaClose.matched) {
              if (sameParaClose.rest) {
                innerMdast.push(sameParaClose.rest);
              }
              const children = convertBlocks(innerMdast, defs, depth + 1);
              out.push(
                requirement ? { type: 'hide', requirement, children } : { type: 'hide', children },
              );
              i += 1;
              continue;
            }
            innerMdast.push(prefixed.rest);
          }
        }

        i += 1;
        let hideDepth = 1;
        while (i < nodes.length && hideDepth > 0) {
          const cur = nodes[i];
          if (!cur) {
            i += 1;
            continue;
          }
          if (cur.type === 'paragraph') {
            const curSole = getSingleTextValue(cur);
            if (curSole !== null && HIDE_OPEN_ONLY_RE.test(curSole)) {
              hideDepth += 1;
              innerMdast.push(cur);
              i += 1;
              continue;
            }
            if (curSole !== null && HIDE_CLOSE_ONLY_RE.test(curSole)) {
              hideDepth -= 1;
              if (hideDepth > 0) {
                innerMdast.push(cur);
              }
              i += 1;
              continue;
            }
            if (hideDepth === 1) {
              const suffixed = stripParagraphHideSuffix(cur);
              if (suffixed.matched) {
                if (suffixed.rest) {
                  innerMdast.push(suffixed.rest);
                }
                hideDepth = 0;
                i += 1;
                continue;
              }
            }
          }
          innerMdast.push(cur);
          i += 1;
        }

        const children = convertBlocks(innerMdast, defs, depth + 1);
        out.push(
          requirement ? { type: 'hide', requirement, children } : { type: 'hide', children },
        );
        continue;
      }
    }

    const converted = convertSingleBlock(node, defs, depth);
    if (converted) {
      out.push(converted);
    }
    i += 1;
  }

  return out;
}

/**
 * Spec-compliant GitHub Flavored Markdown parser powered by micromark + mdast,
 * mapped into Moiradi's unified ContentNode AST with support for [hide] and [attach].
 */
export function parseMarkdownToAst(input: string): readonly ContentNode[] {
  const tree = fromMarkdown(input, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
  const defs = collectDefinitions(tree);
  return convertBlocks(tree.children, defs, 0);
}
