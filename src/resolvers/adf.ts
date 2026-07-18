// Atlassian Document Format (ADF) <-> plain text. Pure module.
//
// Jira REST v3 returns worklog comments as ADF documents and expects ADF when
// writing them. The app shows and edits comments as plain text.

export interface AdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  marks?: unknown[];
}

export interface AdfDoc {
  type: 'doc';
  version: 1;
  content: AdfNode[];
}

/** Node types whose children are laid out on separate lines. */
const BLOCK_TYPES = new Set([
  'doc',
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'listItem',
  'blockquote',
  'codeBlock',
  'panel',
  'rule',
  'table',
  'tableRow',
  'tableHeader',
  'tableCell',
  'mediaSingle',
  'mediaGroup',
  'expand',
  'nestedExpand',
  'taskList',
  'taskItem',
  'decisionList',
  'decisionItem',
  'blockCard',
  'embedCard',
]);

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function render(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const n = node as AdfNode;
  const attrs = n.attrs ?? {};
  switch (n.type) {
    case 'text':
      return str(n.text);
    case 'hardBreak':
      return '\n';
    case 'mention':
      return str(attrs.text) || str(n.text);
    case 'emoji':
      return str(attrs.shortName) || str(attrs.text) || str(n.text);
    case 'inlineCard':
      return str(attrs.url);
    case 'status':
      return str(attrs.text);
    case 'date': {
      // new Date(1e20) is an Invalid Date whose toISOString() throws, which would
      // fail the whole getWorklogs call; out-of-range timestamps render as ''.
      if (attrs.timestamp === undefined || attrs.timestamp === null || attrs.timestamp === '') return '';
      const date = new Date(Number(attrs.timestamp));
      return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
    }
    default:
      break;
  }
  const children = Array.isArray(n.content) ? n.content : [];
  const parts = children.map(render);
  const blockChildren = children.some((c) => c && typeof c === 'object' && BLOCK_TYPES.has((c as AdfNode).type));
  return blockChildren ? parts.join('\n') : parts.join('');
}

/**
 * Plain text of an ADF document: paragraphs, headings and list items on
 * separate lines, hardBreak as a newline, mentions as their text, emoji as
 * their short name, inline cards as their URL. The result is trimmed.
 * A plain string (REST v2 style) is returned trimmed; anything else gives "".
 */
export function adfToText(doc: unknown): string {
  if (doc === null || doc === undefined) return '';
  if (typeof doc === 'string') return doc.trim();
  return render(doc).trim();
}

/**
 * ADF document for plain text: one paragraph per line (empty lines become
 * empty paragraphs). Empty or whitespace-only input gives undefined, meaning
 * "no comment".
 */
export function textToAdf(text: string | null | undefined): AdfDoc | undefined {
  if (typeof text !== 'string') return undefined;
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return undefined;
  return {
    type: 'doc',
    version: 1,
    content: normalized.split('\n').map((line) =>
      // ADF forbids empty text nodes, so an empty line is a paragraph without content.
      line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph', content: [] },
    ),
  };
}

/**
 * A document that clears an existing comment on update. Omitting `comment`
 * in a PUT keeps the old comment, so clearing needs an explicit empty doc.
 */
export function emptyAdfDoc(): AdfDoc {
  return { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [] }] };
}
