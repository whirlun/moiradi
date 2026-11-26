import { type ContentNode, type ListItemNode, sanitizeUrl } from './ast.js';

interface BbcodeOpenFrame {
  readonly tag: string;
  readonly attr?: string;
  readonly children: ContentNode[];
  /** Used by `[list]` frames to accumulate explicit list items without magic sentinels. */
  readonly listItems?: ListItemNode[];
  /** Used by `[table]` frames to accumulate rows of cells. */
  readonly tableRows?: (readonly (readonly ContentNode[])[])[];
  /** Used by `[tr]` frames to accumulate cell node arrays. */
  readonly trCells?: (readonly ContentNode[])[];
}

const BB_TAG_PATTERN = '\\[(\\/)?([a-zA-Z*]+)(?:=([^\\]]*))?\\]';
const MAX_NESTING_DEPTH = 32;
const IMG_DIMS_RE = /^(\d{1,4})\s*[,xX]\s*(\d{1,4})$/;
const EMAIL_RE = /^[A-Za-z0-9\-_.+]+@[A-Za-z0-9\-_]+(?:\.[A-Za-z0-9\-_.]+)+$/;
const P_ATTR_RE = /^(?:\d{1,2}|null)\s*,\s*(?:\d{1,2}|null)\s*,\s*(left|center|right)$/i;

const SUPPORTED_BBCODE_TAGS = new Set([
  'b',
  'i',
  'u',
  's',
  'color',
  'backcolor',
  'size',
  'font',
  'align',
  'p',
  'float',
  'url',
  'email',
  'img',
  'quote',
  'indent',
  'free',
  'code',
  'icode',
  'list',
  'table',
  'tr',
  'td',
  'attach',
  'attachimg',
  'hide',
  'hr',
]);

const SELF_CLOSING_TAGS = new Set(['hr']);

function stripOuterQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function normalizeDiscuzUrl(raw: string): string {
  const cleaned = stripOuterQuotes(raw);
  if (/^www\./i.test(cleaned)) {
    return `https://${cleaned}`;
  }
  return cleaned;
}

function pushText(target: ContentNode[], text: string): void {
  if (!text) return;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line.length > 0) {
      target.push({ type: 'text', value: line });
    }
    if (i < lines.length - 1) {
      target.push({ type: 'lineBreak' });
    }
  }
}

function trimEdgeLineBreaks(nodes: readonly ContentNode[]): ContentNode[] {
  let start = 0;
  let end = nodes.length;
  while (start < end && nodes[start]?.type === 'lineBreak') {
    start += 1;
  }
  while (end > start && nodes[end - 1]?.type === 'lineBreak') {
    end -= 1;
  }
  return nodes.slice(start, end);
}

function extractPlainText(nodes: readonly ContentNode[]): string {
  let out = '';
  for (const n of nodes) {
    if (n.type === 'text') out += n.value;
    else if (n.type === 'lineBreak') out += '\n';
    else if ('children' in n) out += extractPlainText(n.children);
    else if (n.type === 'codeBlock' || n.type === 'inlineCode') out += n.code;
  }
  return out;
}

function buildNodeFromFrame(frame: BbcodeOpenFrame): ContentNode | readonly ContentNode[] {
  const tag = frame.tag;
  const attr = frame.attr !== undefined ? stripOuterQuotes(frame.attr) : undefined;

  switch (tag) {
    case 'b':
      return { type: 'bold', children: frame.children };
    case 'i':
      return { type: 'italic', children: frame.children };
    case 'u':
      return { type: 'underline', children: frame.children };
    case 's':
      return { type: 'strikethrough', children: frame.children };
    case 'color':
      return { type: 'color', color: attr ?? '', children: frame.children };
    case 'backcolor':
      return { type: 'backcolor', color: attr ?? '', children: frame.children };
    case 'size':
      return { type: 'size', size: attr ?? '', children: frame.children };
    case 'font':
    case 'float':
      // Unwrap safely without emitting arbitrary CSS font-family/float injection
      return frame.children;
    case 'align': {
      const lower = attr?.toLowerCase();
      if (lower === 'left' || lower === 'center' || lower === 'right') {
        return { type: 'align', align: lower, children: trimEdgeLineBreaks(frame.children) };
      }
      return { type: 'paragraph', children: trimEdgeLineBreaks(frame.children) };
    }
    case 'p': {
      const pMatch = attr ? P_ATTR_RE.exec(attr) : null;
      const align = pMatch?.[1]?.toLowerCase();
      const cleaned = trimEdgeLineBreaks(frame.children);
      if (align === 'left' || align === 'center' || align === 'right') {
        return { type: 'align', align, children: cleaned };
      }
      return { type: 'paragraph', children: cleaned };
    }
    case 'url': {
      const textUrl = extractPlainText(frame.children).trim();
      const url = normalizeDiscuzUrl(attr || textUrl);
      const children =
        frame.children.length > 0 ? frame.children : [{ type: 'text' as const, value: url }];
      return { type: 'link', url, children };
    }
    case 'email': {
      const textEmail = extractPlainText(frame.children).trim();
      const rawAddr = (attr || textEmail).trim();
      if (EMAIL_RE.test(rawAddr)) {
        const children =
          frame.children.length > 0 ? frame.children : [{ type: 'text' as const, value: rawAddr }];
        return { type: 'link', url: `mailto:${rawAddr}`, children };
      }
      return frame.children;
    }
    case 'img': {
      const url = normalizeDiscuzUrl(extractPlainText(frame.children));
      const dims = attr ? IMG_DIMS_RE.exec(attr) : null;
      if (dims) {
        const width = Number.parseInt(dims[1] ?? '0', 10);
        const height = Number.parseInt(dims[2] ?? '0', 10);
        return {
          type: 'image',
          url,
          alt: '',
          ...(width > 0 && width <= 4096 ? { width } : {}),
          ...(height > 0 && height <= 4096 ? { height } : {}),
        };
      }
      return { type: 'image', url, alt: '' };
    }
    case 'quote':
    case 'indent':
    case 'free':
      return { type: 'blockquote', children: trimEdgeLineBreaks(frame.children) };
    case 'hide':
      return {
        type: 'hide',
        ...(attr ? { requirement: attr } : {}),
        children: trimEdgeLineBreaks(frame.children),
      };
    case 'attach':
    case 'attachimg': {
      const id = Number.parseInt(extractPlainText(frame.children).trim(), 10);
      return Number.isInteger(id) && id > 0
        ? { type: 'attach', attachmentId: id }
        : { type: 'text', value: '' };
    }
    case 'list': {
      const items = [...(frame.listItems ?? [])];
      const trailing = trimEdgeLineBreaks(frame.children);
      if (trailing.length > 0) {
        items.push({ children: trailing });
      }
      const ordered = attr === '1' || attr === 'a' || attr === 'A';
      return { type: 'list', ordered, items };
    }
    case 'table': {
      const rows = frame.tableRows ?? [];
      return {
        type: 'table',
        headers: [],
        alignments: [],
        rows,
      };
    }
    default:
      return frame.children;
  }
}

function appendBuilt(target: ContentNode[], built: ContentNode | readonly ContentNode[]): void {
  if (Array.isArray(built)) {
    for (const node of built) {
      target.push(node);
    }
  } else {
    target.push(built as ContentNode);
  }
}

/**
 * Deterministic, linear-time Discuz! X3.5 BBCode AST parser.
 * - Faithful to Discuz! dialect: `[b]`, `[i]`, `[u]`, `[s]`, `[color]`, `[backcolor]`, `[size]`,
 *   `[font]`, `[align]`, `[p=lh,indent,align]`, `[url]`, `[email]`, `[img]` / `[img=W,H]`,
 *   `[quote]`, `[indent]`, `[free]`, `[code]`, `[list]` / `[*]`, `[table]` / `[tr]` / `[td]`,
 *   `[attach]` / `[attachimg]`, `[hide]` / `[hide=dN,credits]`, `[hr]`.
 * - Preserves literal contents inside `[code]...[/code]`.
 * - Caps nesting depth at 32 to prevent stack exhaustion DoS.
 * - Gracefully auto-closes unclosed tags and emits unmatched closing tags literally.
 */
export function parseBbcodeToAst(input: string): ContentNode[] {
  const root: ContentNode[] = [];
  const stack: BbcodeOpenFrame[] = [];
  const lowerInput = input.toLowerCase();
  let cursor = 0;

  const currentTarget = (): ContentNode[] => {
    const top = stack[stack.length - 1];
    return top ? top.children : root;
  };

  const closeTopFrame = (): void => {
    const popped = stack.pop();
    if (!popped) {
      return;
    }
    // Special container frames: [td] attaches to parent [tr], [tr] attaches to parent [table]
    if (popped.tag === 'td') {
      const parent = stack[stack.length - 1];
      if (parent && parent.tag === 'tr' && parent.trCells) {
        parent.trCells.push(trimEdgeLineBreaks(popped.children));
        return;
      }
      appendBuilt(currentTarget(), popped.children);
      return;
    }
    if (popped.tag === 'tr') {
      const parent = stack[stack.length - 1];
      if (parent && parent.tag === 'table' && parent.tableRows) {
        const cells = popped.trCells ?? [];
        if (cells.length > 0) {
          parent.tableRows.push(cells);
        }
        return;
      }
      appendBuilt(currentTarget(), popped.children);
      return;
    }
    if (popped.tag === 'li') {
      const parent = stack[stack.length - 1];
      if (parent && parent.tag === 'list' && parent.listItems) {
        const cleaned = trimEdgeLineBreaks(popped.children);
        if (cleaned.length > 0) {
          parent.listItems.push({ children: cleaned });
        }
        return;
      }
      appendBuilt(currentTarget(), popped.children);
      return;
    }
    appendBuilt(currentTarget(), buildNodeFromFrame(popped));
  };

  const findFrameIndex = (tagName: string): number => {
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (stack[i]?.tag === tagName) {
        return i;
      }
    }
    return -1;
  };

  const tagRe = new RegExp(BB_TAG_PATTERN, 'g');
  let match = tagRe.exec(input);

  while (match !== null) {
    const isClose = match[1] === '/';
    const rawTag = (match[2] ?? '').toLowerCase();
    const attr = match[3];
    const matchStart = match.index;
    const matchEnd = tagRe.lastIndex;

    // Handle [*] inside the nearest open [list]
    if (rawTag === '*' && !isClose) {
      const listIdx = findFrameIndex('list');
      if (listIdx !== -1) {
        pushText(currentTarget(), input.slice(cursor, matchStart));
        cursor = matchEnd;
        // Close any open inline tags / previous implicit `li` above this [list]
        while (stack.length > listIdx + 1) {
          closeTopFrame();
        }
        // If there was loose text directly in [list] before the first [*], flush it as an item
        const listFrame = stack[listIdx];
        if (listFrame?.listItems) {
          const loose = trimEdgeLineBreaks(listFrame.children);
          if (loose.length > 0) {
            listFrame.listItems.push({ children: loose });
            listFrame.children.length = 0;
          }
        }
        if (stack.length < MAX_NESTING_DEPTH) {
          stack.push({ tag: 'li', children: [] });
        }
        match = tagRe.exec(input);
        continue;
      }
    }

    if (!SUPPORTED_BBCODE_TAGS.has(rawTag)) {
      match = tagRe.exec(input);
      continue;
    }

    // Self-closing [hr]
    if (SELF_CLOSING_TAGS.has(rawTag) && !isClose) {
      pushText(currentTarget(), input.slice(cursor, matchStart));
      currentTarget().push({ type: 'thematicBreak' });
      cursor = matchEnd;
      match = tagRe.exec(input);
      continue;
    }

    // Special literal handling for [code]...[/code]
    if (rawTag === 'code' && !isClose) {
      pushText(currentTarget(), input.slice(cursor, matchStart));
      const closeIdx = lowerInput.indexOf('[/code]', matchEnd);
      const language = attr ? stripOuterQuotes(attr) : '';
      if (closeIdx === -1) {
        const code = input.slice(matchEnd).replace(/^\r?\n/, '');
        currentTarget().push({ type: 'codeBlock', language, code });
        cursor = input.length;
        break;
      }
      const code = input.slice(matchEnd, closeIdx).replace(/^\r?\n|\r?\n$/g, '');
      currentTarget().push({ type: 'codeBlock', language, code });
      cursor = closeIdx + '[/code]'.length;
      tagRe.lastIndex = cursor;
      match = tagRe.exec(input);
      continue;
    }

    // Special literal handling for [icode]...[/icode] (inline code)
    if (rawTag === 'icode' && !isClose) {
      pushText(currentTarget(), input.slice(cursor, matchStart));
      const closeIdx = lowerInput.indexOf('[/icode]', matchEnd);
      if (closeIdx === -1) {
        currentTarget().push({ type: 'inlineCode', code: input.slice(matchEnd) });
        cursor = input.length;
        break;
      }
      currentTarget().push({ type: 'inlineCode', code: input.slice(matchEnd, closeIdx) });
      cursor = closeIdx + '[/icode]'.length;
      tagRe.lastIndex = cursor;
      match = tagRe.exec(input);
      continue;
    }

    pushText(currentTarget(), input.slice(cursor, matchStart));
    cursor = matchEnd;

    if (!isClose) {
      if (stack.length >= MAX_NESTING_DEPTH) {
        // Depth cap reached: emit tag literally rather than risking deep recursion
        pushText(currentTarget(), match[0]);
      } else if (rawTag === 'list') {
        stack.push({
          tag: 'list',
          ...(attr !== undefined ? { attr } : {}),
          children: [],
          listItems: [],
        });
      } else if (rawTag === 'table') {
        stack.push({
          tag: 'table',
          ...(attr !== undefined ? { attr } : {}),
          children: [],
          tableRows: [],
        });
      } else if (rawTag === 'tr') {
        const tableIdx = findFrameIndex('table');
        if (tableIdx !== -1) {
          while (stack.length > tableIdx + 1) {
            closeTopFrame();
          }
          stack.push({
            tag: 'tr',
            ...(attr !== undefined ? { attr } : {}),
            children: [],
            trCells: [],
          });
        } else {
          pushText(currentTarget(), match[0]);
        }
      } else if (rawTag === 'td') {
        const trIdx = findFrameIndex('tr');
        if (trIdx !== -1) {
          while (stack.length > trIdx + 1) {
            closeTopFrame();
          }
          stack.push({
            tag: 'td',
            ...(attr !== undefined ? { attr } : {}),
            children: [],
          });
        } else {
          pushText(currentTarget(), match[0]);
        }
      } else {
        stack.push({
          tag: rawTag,
          ...(attr !== undefined ? { attr } : {}),
          children: [],
        });
      }
    } else {
      const foundIdx = findFrameIndex(rawTag);
      if (foundIdx !== -1) {
        while (stack.length > foundIdx) {
          closeTopFrame();
        }
      } else {
        // Unmatched closing tag -> emit literally
        pushText(currentTarget(), match[0]);
      }
    }

    match = tagRe.exec(input);
  }

  if (cursor < input.length) {
    pushText(currentTarget(), input.slice(cursor));
  }

  while (stack.length > 0) {
    closeTopFrame();
  }

  return root;
}

function astNodesToMarkdown(nodes: readonly ContentNode[], listDepth = 0): string {
  let out = '';
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        out += node.value;
        break;
      case 'lineBreak':
        out += '\n';
        break;
      case 'thematicBreak':
        out += '\n---\n';
        break;
      case 'bold':
        out += `**${astNodesToMarkdown(node.children, listDepth)}**`;
        break;
      case 'italic':
        out += `*${astNodesToMarkdown(node.children, listDepth)}*`;
        break;
      case 'underline':
        out += astNodesToMarkdown(node.children, listDepth);
        break;
      case 'strikethrough':
        out += `~~${astNodesToMarkdown(node.children, listDepth)}~~`;
        break;
      case 'link': {
        const safeUrl = sanitizeUrl(node.url);
        const label = astNodesToMarkdown(node.children, listDepth) || node.url;
        out += safeUrl ? `[${label}](${safeUrl})` : label;
        break;
      }
      case 'image': {
        const safeUrl = sanitizeUrl(node.url);
        if (safeUrl) {
          out += `![${node.alt}](${safeUrl})`;
        }
        break;
      }
      case 'inlineCode': {
        const backtickRuns = node.code.match(/`+/g);
        const maxTicks = backtickRuns ? Math.max(...backtickRuns.map((r) => r.length)) : 0;
        const fence = '`'.repeat(maxTicks + 1);
        const pad = node.code.startsWith('`') || node.code.endsWith('`') ? ' ' : '';
        out += `${fence}${pad}${node.code}${pad}${fence}`;
        break;
      }
      case 'codeBlock':
        out += `\n\`\`\`${node.language}\n${node.code}\n\`\`\`\n`;
        break;
      case 'blockquote': {
        const inner = astNodesToMarkdown(node.children, listDepth)
          .trim()
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n');
        out += `\n${inner}\n`;
        break;
      }
      case 'list': {
        const indent = '  '.repeat(listDepth);
        const lines = node.items.map((item, idx) => {
          const prefix = node.ordered ? `${idx + 1}. ` : '- ';
          return `${indent}${prefix}${astNodesToMarkdown(item.children, listDepth + 1).trim()}`;
        });
        out += `\n${lines.join('\n')}\n`;
        break;
      }
      case 'table': {
        const allRows = node.headers.length > 0 ? [node.headers, ...node.rows] : node.rows;
        if (allRows.length > 0) {
          const colCount = Math.max(...allRows.map((r) => r.length), 1);
          const formatRow = (row: readonly (readonly ContentNode[])[]): string => {
            const cells: string[] = [];
            for (let c = 0; c < colCount; c += 1) {
              const cell = row[c] ?? [];
              cells.push(
                astNodesToMarkdown(cell, listDepth)
                  .replace(/\r?\n/g, ' ')
                  .replace(/\|/g, '\\|')
                  .trim(),
              );
            }
            return `| ${cells.join(' | ')} |`;
          };
          const headerLine = formatRow(allRows[0] ?? []);
          const sepLine = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
          const bodyLines = allRows.slice(1).map(formatRow);
          out += `\n${[headerLine, sepLine, ...bodyLines].join('\n')}\n`;
        }
        break;
      }
      case 'attach':
        out += `[attach]${node.attachmentId}[/attach]`;
        break;
      case 'hide': {
        const open = node.requirement ? `[hide=${node.requirement}]` : '[hide]';
        out += `\n${open}\n${astNodesToMarkdown(node.children, listDepth).trim()}\n[/hide]\n`;
        break;
      }
      case 'color':
      case 'backcolor':
      case 'size':
      case 'align':
      case 'paragraph':
        out += astNodesToMarkdown(node.children, listDepth);
        break;
      default:
        break;
    }
  }
  return out;
}

/**
 * Best-effort opt-in converter for the Native UI editor's "Convert to Markdown" button.
 * Preserves Moiradi `[hide]` and `[attach]` directives while converting standard BBCode to GFM.
 */
export function bbcodeToMarkdown(input: string): string {
  return astNodesToMarkdown(parseBbcodeToAst(input))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
