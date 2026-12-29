import { formatMediaTimestamp } from './timestampHelpers';
import { EdgeBookmarkData, normalizeEdgeBookmark } from './edgeBookmarkHelpers';

export type MediaCommentColorKey =
  | 'amber'
  | 'emerald'
  | 'rose'
  | 'sky'
  | 'violet'
  | 'orange'
  | 'stone';

export interface MediaCommentColorStyle {
  key: MediaCommentColorKey;
  label: string;
  dot: string;
  cardBg: string;
  border: string;
  accentBar: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  highlightHex: string;
  textHex: string;
}

export const MEDIA_COMMENT_COLOR_KEYS: readonly MediaCommentColorKey[] = [
  'amber',
  'emerald',
  'rose',
  'sky',
  'violet',
  'orange',
  'stone',
];

export const MEDIA_COMMENT_COLORS: Record<MediaCommentColorKey, MediaCommentColorStyle> = {
  amber: {
    key: 'amber',
    label: 'فائدة عامة',
    dot: 'bg-[#B97724]',
    cardBg: 'bg-[#FDF9F0]/90',
    border: 'border-[#DCC69E]/85 hover:border-[#C29A58]',
    accentBar: 'border-r-[3px] border-r-[#B97724]',
    badgeBg: 'bg-[#F6EBD3] hover:bg-[#EFE0BE]',
    badgeText: 'text-[#7B4911]',
    badgeBorder: 'border-[#D5B883]/85',
    highlightHex: '#f5e4be',
    textHex: '#8a4f12',
  },
  emerald: {
    key: 'emerald',
    label: 'دليل / نص',
    dot: 'bg-[#3E7458]',
    cardBg: 'bg-[#F2F6F1]/90',
    border: 'border-[#BCD0C1]/85 hover:border-[#7EA48A]',
    accentBar: 'border-r-[3px] border-r-[#3E7458]',
    badgeBg: 'bg-[#E5EFE7] hover:bg-[#D7E7DA]',
    badgeText: 'text-[#27513B]',
    badgeBorder: 'border-[#AFC8B6]/90',
    highlightHex: '#dceade',
    textHex: '#27513B',
  },
  rose: {
    key: 'rose',
    label: 'مهم جداً',
    dot: 'bg-[#A64444]',
    cardBg: 'bg-[#FAF2F0]/90',
    border: 'border-[#DFBEB9]/85 hover:border-[#C48C86]',
    accentBar: 'border-r-[3px] border-r-[#A64444]',
    badgeBg: 'bg-[#F5E4E1] hover:bg-[#EDD5D1]',
    badgeText: 'text-[#7C2D2D]',
    badgeBorder: 'border-[#D5AAA4]/90',
    highlightHex: '#f4dcd8',
    textHex: '#7C2D2D',
  },
  sky: {
    key: 'sky',
    label: 'شرح / نقل',
    dot: 'bg-[#3D6A8A]',
    cardBg: 'bg-[#F1F5F8]/90',
    border: 'border-[#BDCEDB]/85 hover:border-[#7FA2BC]',
    accentBar: 'border-r-[3px] border-r-[#3D6A8A]',
    badgeBg: 'bg-[#E4EDF4] hover:bg-[#D5E3EE]',
    badgeText: 'text-[#284B66]',
    badgeBorder: 'border-[#AAC2D4]/90',
    highlightHex: '#d9e7f1',
    textHex: '#284B66',
  },
  violet: {
    key: 'violet',
    label: 'سؤال / إشكال',
    dot: 'bg-[#73538C]',
    cardBg: 'bg-[#F5F2F8]/90',
    border: 'border-[#CEC2D9]/85 hover:border-[#9E87B3]',
    accentBar: 'border-r-[3px] border-r-[#73538C]',
    badgeBg: 'bg-[#ECE5F3] hover:bg-[#E1D7EB]',
    badgeText: 'text-[#523968]',
    badgeBorder: 'border-[#C1B1CF]/90',
    highlightHex: '#e7def0',
    textHex: '#523968',
  },
  orange: {
    key: 'orange',
    label: 'قاعدة / ضابط',
    dot: 'bg-[#AF5E2C]',
    cardBg: 'bg-[#FAF3EC]/90',
    border: 'border-[#DFC2AB]/85 hover:border-[#C2906B]',
    accentBar: 'border-r-[3px] border-r-[#AF5E2C]',
    badgeBg: 'bg-[#F5E5D6] hover:bg-[#ECD5C0]',
    badgeText: 'text-[#7F3F19]',
    badgeBorder: 'border-[#D5B090]/90',
    highlightHex: '#f2dfd0',
    textHex: '#7F3F19',
  },
  stone: {
    key: 'stone',
    label: 'هامش / متابعة',
    dot: 'bg-[#7C6D5C]',
    cardBg: 'bg-[#F5F0E7]/90',
    border: 'border-[#D6CABA]/90 hover:border-[#B19F88]',
    accentBar: 'border-r-[3px] border-r-[#8A7966]',
    badgeBg: 'bg-[#EBE3D6] hover:bg-[#E2D7C5]',
    badgeText: 'text-[#4F4336]',
    badgeBorder: 'border-[#C9BA9F]/90',
    highlightHex: '#e8e0d2',
    textHex: '#4F4336',
  },
};

export interface MediaTimestampNoteItem {
  id: string;
  time: number;
  endTime?: number;
  title?: string;
  label: string;
  /** Optional full native TipTap doc (real toggles, [[ masala links, [url] buttons, colors, checklists) */
  doc?: any;
  color?: MediaCommentColorKey;
  pinned?: boolean;
  collapsed?: boolean;
  tags?: string[];
  createdAt?: number;
  /** Optional physical sticking-out edge bookmark ribbon attached to this comment */
  edgeBookmark?: EdgeBookmarkData;
  /** Optional manual drag-reorder index */
  order?: number;
}

export function getCommentColorStyle(key?: string): MediaCommentColorStyle {
  if (key && key in MEDIA_COMMENT_COLORS) {
    return MEDIA_COMMENT_COLORS[key as MediaCommentColorKey];
  }
  return MEDIA_COMMENT_COLORS.amber;
}

export function normalizeMediaTimestampNotes(raw: unknown): MediaTimestampNoteItem[] {
  if (!Array.isArray(raw)) return [];
  const out: MediaTimestampNoteItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const t = Number(obj.time);
    const label = typeof obj.label === 'string' ? obj.label : '';
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    const rawDoc =
      obj.doc && typeof obj.doc === 'object' ? (obj.doc as Record<string, unknown>) : null;
    const doc =
      rawDoc && rawDoc.type === 'doc' && Array.isArray(rawDoc.content) ? rawDoc : undefined;
    if (!Number.isFinite(t) || t < 0 || (!label.trim() && !title && !doc)) continue;
    const endRaw = obj.endTime !== undefined && obj.endTime !== null ? Number(obj.endTime) : NaN;
    const endTime = Number.isFinite(endRaw) && endRaw > t ? Math.floor(endRaw) : undefined;
    const color =
      typeof obj.color === 'string' && obj.color in MEDIA_COMMENT_COLORS
        ? (obj.color as MediaCommentColorKey)
        : undefined;
    const tags = Array.isArray(obj.tags)
      ? Array.from(
          new Set(
            obj.tags
              .filter((x): x is string => typeof x === 'string')
              .map((x) => x.trim().replace(/^#+/, ''))
              .filter(Boolean)
          )
        ).slice(0, 8)
      : undefined;

    const edgeBookmark = normalizeEdgeBookmark(obj.edgeBookmark);
    const orderRaw =
      typeof obj.order === 'number' && Number.isFinite(obj.order) ? Math.floor(obj.order) : undefined;

    out.push({
      id:
        typeof obj.id === 'string' && obj.id
          ? obj.id
          : `tn_${Math.random().toString(36).slice(2, 9)}`,
      time: Math.floor(t),
      ...(endTime !== undefined ? { endTime } : {}),
      ...(title ? { title } : {}),
      label,
      ...(doc ? { doc } : {}),
      ...(color ? { color } : {}),
      ...(obj.pinned === true ? { pinned: true } : {}),
      ...(obj.collapsed === true ? { collapsed: true } : {}),
      ...(tags && tags.length > 0 ? { tags } : {}),
      ...(typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
        ? { createdAt: obj.createdAt }
        : {}),
      ...(edgeBookmark ? { edgeBookmark } : {}),
      ...(orderRaw !== undefined ? { order: orderRaw } : {}),
    });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

/**
 * Reorders comments manually and stamps clean sequential `order` indices
 * so drag-reordering persists across saves, reloads, and exports without losing timestamps.
 */
export function reorderMediaCommentsManually(
  orderedList: MediaTimestampNoteItem[],
  fromId: string,
  targetId: string,
  position: 'before' | 'after'
): MediaTimestampNoteItem[] {
  if (!fromId || !targetId || fromId === targetId) return orderedList;
  const fromIdx = orderedList.findIndex((x) => x.id === fromId);
  const targetIdx = orderedList.findIndex((x) => x.id === targetId);
  if (fromIdx === -1 || targetIdx === -1) return orderedList;

  const copy = [...orderedList];
  const [moved] = copy.splice(fromIdx, 1);
  const insertAt = copy.findIndex((x) => x.id === targetId);
  const finalIdx = position === 'after' ? insertAt + 1 : insertAt;
  copy.splice(Math.max(0, finalIdx), 0, moved);
  return copy.map((item, idx) => ({ ...item, order: idx }));
}

export function normalizeArabicFilterText(raw: string): string {
  return (raw || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .trim();
}

export function formatTimeRangeBadge(time: number, endTime?: number): string {
  if (typeof endTime === 'number' && endTime > time) {
    return `${formatMediaTimestamp(time)} – ${formatMediaTimestamp(endTime)}`;
  }
  return formatMediaTimestamp(time);
}

// =========================================================================
// Structured Rich Comment Parser (Zero XSS — supports bold, italic,
// highlight, inline text colors [r:...]/[g:...]/[b:...]/[a:...], quotes,
// bullets, and nested toggles `>> title` ... `<<`)
// =========================================================================

export interface InlineToken {
  text: string;
  bold?: boolean;
  italic?: boolean;
  highlight?: boolean;
  color?: string; // hex
}

const INLINE_COLOR_MAP: Record<string, string> = {
  r: '#8E3535', // antique carnelian
  g: '#2E6247', // sage olive
  b: '#2F5977', // slate cerulean
  v: '#5F4375', // dusty plum
  a: '#9A5B13', // warm bronze gold
};

const INLINE_RICH_REGEX =
  /(\*\*[^*\n]+\*\*|==[^=\n]+==|\*[^*\n]+\*|\[([rgbva]):([^\]\n]+)\])/g;

export function parseInlineRichTokens(line: string): InlineToken[] {
  if (!line) return [];
  const tokens: InlineToken[] = [];
  let lastIndex = 0;
  INLINE_RICH_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = INLINE_RICH_REGEX.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ text: line.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push({ text: raw.slice(2, -2), bold: true });
    } else if (raw.startsWith('==') && raw.endsWith('==')) {
      tokens.push({ text: raw.slice(2, -2), highlight: true });
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push({ text: raw.slice(1, -1), italic: true });
    } else if (match[2] && match[3] !== undefined) {
      tokens.push({
        text: match[3],
        color: INLINE_COLOR_MAP[match[2]] || undefined,
        bold: true,
      });
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < line.length) {
    tokens.push({ text: line.slice(lastIndex) });
  }
  return tokens;
}

export type CommentBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'quote'; lines: string[] }
  | { type: 'bullets'; items: string[] }
  | { type: 'toggle'; id: string; title: string; blocks: CommentBlock[] };

export function parseCommentBlocks(raw: string): CommentBlock[] {
  const text = (raw || '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const root: CommentBlock[] = [];
  const stack: Array<{ target: CommentBlock[] }> = [{ target: root }];

  const curTarget = () => stack[stack.length - 1].target;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Open nested toggle: `>> عنوان الطية`
    if (trimmed.startsWith('>> ')) {
      const title = trimmed.slice(3).trim() || 'تفصيل';
      const inner: CommentBlock[] = [];
      curTarget().push({
        type: 'toggle',
        id: `it_${i}_${title.slice(0, 12)}`,
        title,
        blocks: inner,
      });
      stack.push({ target: inner });
      i++;
      continue;
    }

    // Close nested toggle: `<<`
    if (trimmed === '<<') {
      if (stack.length > 1) stack.pop();
      i++;
      continue;
    }

    // Blockquote: `> text`
    if (trimmed.startsWith('> ')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        qLines.push(lines[i].trim().slice(2));
        i++;
      }
      curTarget().push({ type: 'quote', lines: qLines });
      continue;
    }

    // Bullet list: `- item` or `• item`
    if (trimmed.startsWith('- ') || trimmed.startsWith('• ')) {
      const items: string[] = [];
      while (
        i < lines.length &&
        (lines[i].trim().startsWith('- ') || lines[i].trim().startsWith('• '))
      ) {
        items.push(lines[i].trim().slice(2));
        i++;
      }
      curTarget().push({ type: 'bullets', items });
      continue;
    }

    if (!trimmed) {
      i++;
      continue;
    }

    curTarget().push({ type: 'paragraph', text: line });
    i++;
  }

  return root;
}

function inlineTokensToTipTap(tokens: InlineToken[]): any[] {
  const out: any[] = [];
  for (const t of tokens) {
    if (!t.text) continue;
    const marks: any[] = [];
    if (t.bold) marks.push({ type: 'bold' });
    if (t.italic) marks.push({ type: 'italic' });
    if (t.highlight) marks.push({ type: 'highlight', attrs: { color: '#f3e3bd' } });
    if (t.color) marks.push({ type: 'textStyle', attrs: { color: t.color } });
    out.push(
      marks.length > 0
        ? { type: 'text', text: t.text, marks }
        : { type: 'text', text: t.text }
    );
  }
  return out;
}

function commentBlocksToTipTap(blocks: CommentBlock[]): any[] {
  const out: any[] = [];
  for (const b of blocks) {
    if (b.type === 'paragraph') {
      const nodes = inlineTokensToTipTap(parseInlineRichTokens(b.text));
      if (nodes.length > 0) out.push({ type: 'paragraph', content: nodes });
    } else if (b.type === 'quote') {
      const content = b.lines.map((l) => ({
        type: 'paragraph',
        content: inlineTokensToTipTap(parseInlineRichTokens(l)),
      }));
      out.push({ type: 'blockquote', content });
    } else if (b.type === 'bullets') {
      out.push({
        type: 'bulletList',
        content: b.items.map((item) => ({
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: inlineTokensToTipTap(parseInlineRichTokens(item)),
            },
          ],
        })),
      });
    } else if (b.type === 'toggle') {
      const bodyContent = commentBlocksToTipTap(b.blocks);
      out.push({
        type: 'toggle',
        attrs: { open: false },
        content: [
          {
            type: 'toggleTitle',
            content: inlineTokensToTipTap(parseInlineRichTokens(b.title)),
          },
          {
            type: 'toggleBody',
            content: bodyContent.length > 0 ? bodyContent : [{ type: 'paragraph' }],
          },
        ],
      });
    }
  }
  return out;
}

/**
 * Converts a legacy markdown comment string into a native TipTap JSON doc
 * so opening an old comment in CommentRichEditor preserves toggles, quotes, lists, bold, highlight, and colors.
 */
export function buildCommentTipTapDocFromLegacyLabel(label: string): any {
  const blocks = commentBlocksToTipTap(parseCommentBlocks(label || ''));
  return {
    type: 'doc',
    content: blocks.length > 0 ? blocks : [{ type: 'paragraph' }],
  };
}

export function buildTipTapNodesFromMediaComment(opts: {
  seconds: number;
  endTime?: number;
  label: string;
  mediaSrc?: string;
  mediaTitle?: string;
  commentTitle?: string;
  commentBody?: string;
  commentDoc?: any;
  colorKey?: MediaCommentColorKey;
  asToggle?: boolean;
}): any {
  const chipLabel = formatTimeRangeBadge(opts.seconds, opts.endTime);
  const chipNode = {
    type: 'mediaTimestamp',
    attrs: {
      seconds: Math.max(0, Math.floor(opts.seconds)),
      label: chipLabel,
      mediaSrc: opts.mediaSrc || '',
      mediaTitle: opts.mediaTitle || '',
    },
  };
  const colorStyle = getCommentColorStyle(opts.colorKey);
  const bodyBlocks =
    opts.commentDoc &&
    typeof opts.commentDoc === 'object' &&
    opts.commentDoc.type === 'doc' &&
    Array.isArray(opts.commentDoc.content) &&
    opts.commentDoc.content.length > 0
      ? opts.commentDoc.content.map((n: any) => JSON.parse(JSON.stringify(n)))
      : commentBlocksToTipTap(parseCommentBlocks(opts.commentBody || ''));
  const cleanTitle = (opts.commentTitle || '').trim();

  if (opts.asToggle) {
    const titleContent: any[] = [chipNode];
    if (cleanTitle) {
      titleContent.push({
        type: 'text',
        text: ` ${cleanTitle}`,
        marks:
          opts.colorKey && opts.colorKey !== 'amber'
            ? [{ type: 'bold' }, { type: 'textStyle', attrs: { color: colorStyle.textHex } }]
            : [{ type: 'bold' }],
      });
    } else if (opts.commentBody?.trim()) {
      const firstLine = opts.commentBody.trim().split('\n')[0].replace(/^(>>|<<|>|-|•)\s*/, '').slice(0, 72);
      titleContent.push({
        type: 'text',
        text: ` ${firstLine}${opts.commentBody.trim().length > 72 ? '...' : ''}`,
        marks: [{ type: 'bold' }],
      });
    }
    return {
      type: 'toggle',
      attrs: { open: true },
      content: [
        { type: 'toggleTitle', content: titleContent },
        {
          type: 'toggleBody',
          content: bodyBlocks.length > 0 ? bodyBlocks : [{ type: 'paragraph' }],
        },
      ],
    };
  }

  // Regular insertion (preserves formatting, colors, quotes, bullets, nested toggles!)
  if (bodyBlocks.length === 0) {
    const content: any[] = [chipNode];
    if (cleanTitle) {
      content.push({
        type: 'text',
        text: ` ${cleanTitle}`,
        marks: [{ type: 'bold' }, { type: 'textStyle', attrs: { color: colorStyle.textHex } }],
      });
    } else {
      content.push({ type: 'text', text: ' ' });
    }
    return { type: 'paragraph', content };
  }

  if (cleanTitle) {
    const headerPara = {
      type: 'paragraph',
      content: [
        chipNode,
        {
          type: 'text',
          text: ` ${cleanTitle}`,
          marks: [{ type: 'bold' }, { type: 'textStyle', attrs: { color: colorStyle.textHex } }],
        },
      ],
    };
    return [headerPara, ...bodyBlocks];
  }

  // Attach timestamp chip to the start of the first paragraph if first block is a paragraph
  if (bodyBlocks[0].type === 'paragraph') {
    const firstContent = Array.isArray(bodyBlocks[0].content) ? bodyBlocks[0].content : [];
    bodyBlocks[0] = {
      ...bodyBlocks[0],
      content: [chipNode, { type: 'text', text: ' ' }, ...firstContent],
    };
    return bodyBlocks;
  }

  return [{ type: 'paragraph', content: [chipNode] }, ...bodyBlocks];
}

export function formatCommentForClipboard(note: MediaTimestampNoteItem, mediaTitle?: string): string {
  const ts = formatTimeRangeBadge(note.time, note.endTime);
  const headParts = [`[${ts}]`];
  if (mediaTitle) headParts.push(`(${mediaTitle})`);
  if (note.title) headParts.push(note.title);
  if (note.tags && note.tags.length > 0) {
    headParts.push(note.tags.map((t) => `#${t}`).join(' '));
  }
  return `${headParts.join(' ')}\n${note.label.trim()}`.trim();
}
