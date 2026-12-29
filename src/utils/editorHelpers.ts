import { EditorState } from '@tiptap/pm/state';
import {
  extractToggleBodyNodes,
  extractToggleTitleText,
  normalizeToggleNodeForSchema,
} from './toggleHelpers';

export interface SlashTriggerMatch {
  active: boolean;
  query: string;
  triggerLength: number; // number of characters before cursor including '/' or '\'
  triggerChar?: '/' | '\\';
}

export interface FloatingSize {
  width: number;
  height: number;
}

export interface ViewportBounds {
  width: number;
  height: number;
  padding?: number;
}

export interface TextMatchRange {
  from: number;
  to: number;
  text: string;
}

/**
 * Detects whether the text directly before the caret is a slash command trigger
 * using either `/` or `\` (e.g. `/verse`, `\آية`, `/date`, `\تاريخ`, `\فائدة`).
 * Ignores mid-word slashes like `20/1445`, URLs like `https://example.com/`,
 * and Windows file paths like `C:\Users\name`.
 */
export function detectSlashTrigger(textBeforeCursor: string): SlashTriggerMatch {
  if (!textBeforeCursor) {
    return { active: false, query: '', triggerLength: 0 };
  }

  // Match '/' or '\' at start of line or immediately after whitespace, followed by 0..32 non-whitespace/non-slash chars
  const match = textBeforeCursor.match(/(?:^|\s)([/\\][^\s/\\]{0,32})$/);
  if (!match) {
    return { active: false, query: '', triggerLength: 0 };
  }

  const token = match[1]; // starts with '/' or '\'
  const triggerChar = token[0] === '\\' ? '\\' : '/';
  const query = token.slice(1);
  return {
    active: true,
    query,
    triggerLength: token.length,
    triggerChar,
  };
}

export interface SlashCommandSearchItem {
  id: string;
  title: string;
  description: string;
  keywords: string;
  aliases?: string[];
}

export function normalizeSlashQuery(input: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Filters and ranks slash commands using Arabic-normalized matching so both English
 * commands (`/verse`, `/date`) and Arabic aliases (`\آية`, `\اية`, `\تاريخ`, `\قائمة`,
 * `\مطوية`, `\نقل`, `\فائدة`, `\تنبيه`, `\حاشية`, `\زمن`) resolve accurately to #1.
 */
export function filterSlashCommands<T extends SlashCommandSearchItem>(
  commands: readonly T[],
  rawQuery: string
): T[] {
  const normQ = normalizeSlashQuery(rawQuery);
  if (!normQ) return [...commands];

  const scored: Array<{ item: T; score: number; index: number }> = [];

  commands.forEach((cmd, index) => {
    const normId = normalizeSlashQuery(cmd.id);
    const normAliases = (cmd.aliases || []).map((a) => normalizeSlashQuery(a)).filter(Boolean);
    const normTitle = normalizeSlashQuery(cmd.title);
    const normKeywords = normalizeSlashQuery(cmd.keywords);
    const normDesc = normalizeSlashQuery(cmd.description);

    let score = 0;

    if (normId === normQ || normAliases.some((a) => a === normQ)) {
      score = 1000;
    } else if (normAliases.some((a) => a.startsWith(normQ)) || normId.startsWith(normQ)) {
      score = 800;
    } else if (normKeywords.split(' ').some((kw) => kw === normQ)) {
      score = 600;
    } else if (normKeywords.split(' ').some((kw) => kw.startsWith(normQ))) {
      score = 450;
    } else if (normTitle.includes(normQ)) {
      score = 350;
    } else if (normKeywords.includes(normQ) || normDesc.includes(normQ)) {
      score = 200;
    }

    if (score > 0) {
      scored.push({ item: cmd, score, index });
    }
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.item);
}

/**
 * Clamps floating menu / popover coordinates so it never overflows outside the viewport.
 */
export function clampFloatingPosition(
  coords: { top: number; left: number },
  menu: FloatingSize,
  viewport: ViewportBounds
): { top: number; left: number } {
  const pad = viewport.padding ?? 12;
  const maxLeft = Math.max(pad, viewport.width - menu.width - pad);
  const maxTop = Math.max(pad, viewport.height - menu.height - pad);

  const clampedLeft = Math.min(Math.max(pad, coords.left), maxLeft);
  const clampedTop = Math.min(Math.max(pad, coords.top), maxTop);

  return {
    top: Math.round(clampedTop),
    left: Math.round(clampedLeft),
  };
}

/**
 * Normalizes and validates URLs entered by users in link popovers.
 * Rejects dangerous protocols like `javascript:`, `data:`, `vbscript:`.
 */
export function sanitizeLinkUrl(rawUrl: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;

  // Strip invisible control chars & leading whitespace before protocol inspection
  const cleaned = trimmed.replace(/[\u0000-\u001F\u007F]/g, '');
  const lower = cleaned.toLowerCase();

  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:')
  ) {
    return null;
  }

  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('mailto:') ||
    lower.startsWith('#') ||
    lower.startsWith('/')
  ) {
    return cleaned;
  }

  // Bare domain like example.com or www.islamweb.net -> prefix https://
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(cleaned)) {
    return `https://${cleaned}`;
  }

  return null;
}

/**
 * Cleans Microsoft Word, Shamela, and arbitrary web HTML pasted into the editor.
 * Preserves semantic structure & highlights while removing junk Mso* classes, comments,
 * <style>/<script>/<meta>, and foreign white backgrounds / fixed dark fonts.
 */
export function cleanPastedHtml(html: string): string {
  if (!html || typeof html !== 'string') return '';

  let cleaned = html;

  // 1. Remove HTML conditional comments (Word <!--[if gte mso ...]>...<![endif]-->) and standard comments
  cleaned = cleaned.replace(/<!--[\s\S]*?-->/g, '');
  cleaned = cleaned.replace(/<!\[if[\s\S]*?<!\[endif\]>/gi, '');

  // 2. Drop non-content tags completely
  cleaned = cleaned.replace(/<(script|style|meta|link|title|xml|o:p)[^>]*>[\s\S]*?<\/\1>/gi, '');
  cleaned = cleaned.replace(/<\/?o:p[^>]*>/gi, '');

  // 3. Convert legacy <font> tags to plain spans preserving color if helpful, strip size/face
  cleaned = cleaned.replace(/<font([^>]*)>/gi, '<span$1>');
  cleaned = cleaned.replace(/<\/font>/gi, '</span>');

  // 4. Strip Mso* classes and bloated Word inline styles (font-family, background-color, mso-*, line-height, margin)
  cleaned = cleaned.replace(/\sclass\s*=\s*"([^"]*)"/gi, (_m, cls: string) => {
    const kept = cls
      .split(/\s+/)
      .filter((c) => c && !/^mso/i.test(c) && !/^Apple-/i.test(c));
    return kept.length > 0 ? ` class="${kept.join(' ')}"` : '';
  });

  cleaned = cleaned.replace(/\sstyle\s*=\s*"([^"]*)"/gi, (_m, styleStr: string) => {
    const declarations = styleStr
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);

    const kept: string[] = [];
    for (const decl of declarations) {
      const colonIdx = decl.indexOf(':');
      if (colonIdx === -1) continue;
      const prop = decl.slice(0, colonIdx).trim().toLowerCase();
      const val = decl.slice(colonIdx + 1).trim();

      // Keep intentional text alignment & direction or explicit non-white background on <mark>
      if (prop === 'text-align' && /^(right|left|center|justify)$/i.test(val)) {
        kept.push(`text-align: ${val.toLowerCase()}`);
      } else if (prop === 'font-weight' && /^(bold|[6-9]00)$/i.test(val)) {
        kept.push(`font-weight: ${val}`);
      } else if (prop === 'font-style' && val.toLowerCase() === 'italic') {
        kept.push(`font-style: italic`);
      } else if (prop === 'text-decoration' && /underline|line-through/i.test(val)) {
        kept.push(`text-decoration: ${val}`);
      } else if (
        prop === 'color' &&
        !/^(#000|#000000|black|rgb\(0,\s*0,\s*0\)|windowtext|inherit|initial)$/i.test(val)
      ) {
        // Keep deliberate colored ink (red/green/blue scholarly emphasis), drop generic black
        kept.push(`color: ${val}`);
      }
      // Deliberately drop font-family, background-color, background, mso-*, margin, padding, font-size
    }

    return kept.length > 0 ? ` style="${kept.join('; ')}"` : '';
  });

  return cleaned.trim();
}

/**
 * Scans a ProseMirror-like document node tree and returns exact [from, to] ranges
 * matching `query`. Uses ProseMirror position accounting so replacements are exact.
 */
export function findTextMatchesInProseMirrorDoc(
  doc: {
    descendants: (
      callback: (node: { isText: boolean; text?: string }, pos: number) => boolean | void
    ) => void;
  },
  query: string,
  options: { caseSensitive?: boolean } = {}
): TextMatchRange[] {
  const needle = options.caseSensitive ? query : query.toLowerCase();
  if (!needle) return [];

  const matches: TextMatchRange[] = [];

  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;

    const rawText = node.text;
    const haystack = options.caseSensitive ? rawText : rawText.toLowerCase();

    let searchStart = 0;
    while (searchStart <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, searchStart);
      if (idx === -1) break;
      matches.push({
        from: pos + idx,
        to: pos + idx + query.length,
        text: rawText.slice(idx, idx + query.length),
      });
      searchStart = idx + Math.max(1, query.length);
    }
  });

  return matches;
}

/**
 * Safely merges a partial patch into an existing record map/object without losing fields
 * when multiple updates arrive concurrently.
 */
export function mergeRecordPatch<T extends Record<string, any>>(
  current: T,
  patch: Partial<T>
): T {
  const next: T = {
    ...current,
    ...patch,
    tags: patch.tags !== undefined ? [...patch.tags] : current.tags,
  };
  if (patch.content !== undefined && patch.isSummary !== true) {
    (next as Record<string, any>).isSummary = false;
  }
  return next;
}

/**
 * Determines the exact payload to persist to SQLite for a Masala update.
 * Guarantees that any patch containing full `content` is NEVER sent with `isSummary: true`
 * (which would cause `saveMasalaToDb` to strip `content` and `plainText`), even if the Masala
 * was just evicted from the active cache by an archive or trash transition.
 */
export function resolveMasalaSavePayload<T extends Record<string, any>>(params: {
  id: string;
  patch: Partial<T>;
  merged: T;
  latestFull?: T | null;
  preserveUpdatedAt: boolean;
}): Record<string, any> {
  const { id, patch, merged, latestFull, preserveUpdatedAt } = params;
  const patchHasContent = patch.content !== undefined;

  if (latestFull && !latestFull.isSummary) {
    if (patchHasContent) {
      return {
        ...latestFull,
        ...merged,
        id,
        isSummary: false,
        preserveUpdatedAt,
      };
    }
    return {
      ...latestFull,
      preserveUpdatedAt,
    };
  }

  if (patchHasContent || (!merged.isSummary && merged.content !== undefined)) {
    return {
      ...merged,
      id,
      isSummary: false,
      preserveUpdatedAt,
    };
  }

  return {
    id,
    ...patch,
    isSummary: true,
    preserveUpdatedAt,
  };
}

/**
 * Recursively strips invalid empty text nodes (`{ type: 'text', text: '' }`) from TipTap/ProseMirror JSON
 * so ProseMirror never throws `RangeError: Empty text nodes are not allowed` when initializing content.
 */
export function sanitizeTipTapContent(node: any): any {
  if (!node || typeof node !== 'object') {
    return node;
  }

  if (Array.isArray(node)) {
    const cleanedItems = node
      .map((item) => sanitizeTipTapContent(item))
      .filter((item) => item !== null && item !== undefined);
    return cleanedItems;
  }

  // Drop empty ProseMirror text nodes
  if (node.type === 'text') {
    if (typeof node.text !== 'string' || node.text.length === 0) {
      return null;
    }
    return node;
  }

  if (Array.isArray(node.content)) {
    const cleanedChildren = node.content
      .map((child: any) => sanitizeTipTapContent(child))
      .filter((child: any) => child !== null && child !== undefined);

    if (node.type === 'doc') {
      return {
        ...node,
        content: cleanedChildren.length > 0 ? cleanedChildren : [{ type: 'paragraph' }],
      };
    }

    if (node.type === 'toggle' || node.type === 'toggleBlock') {
      return normalizeToggleNodeForSchema({
        ...node,
        content: cleanedChildren,
      });
    }

    if (cleanedChildren.length === 0) {
      const { content: _omitted, ...rest } = node;
      return rest;
    }

    return {
      ...node,
      content: cleanedChildren,
    };
  }

  if (node.type === 'toggle' || node.type === 'toggleBlock') {
    return normalizeToggleNodeForSchema(node);
  }

  if (node.type === 'doc') {
    return { ...node, content: [{ type: 'paragraph' }] };
  }

  return node;
}

export interface BlockRectEntry {
  index: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface PaperClickResolution {
  zone: 'above-first' | 'below-last' | 'line-match';
  targetBlockIndex: number;
  probeX: number;
  probeY: number;
  edge: 'right' | 'left' | 'inside';
}

export interface CaretBox {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * Given a click (x, y) on the document paper surface or container margins
 * and the bounding boxes of the ProseMirror textblocks, resolves which block and
 * clamped (probeX, probeY) coordinates should receive the caret.
 *
 * Prevents clicking in the right/left margin (or vertical gap between paragraphs)
 * from jumping the caret to the bottom of the document.
 */
export function resolvePaperClickTarget(
  click: { x: number; y: number },
  blocks: BlockRectEntry[],
  horizontalInset = 8
): PaperClickResolution | null {
  if (!blocks || blocks.length === 0) {
    return null;
  }

  const clampXInBlock = (x: number, block: BlockRectEntry) => {
    const minX = Math.min(block.right - 2, block.left + horizontalInset);
    const maxX = Math.max(block.left + 2, block.right - horizontalInset);
    if (minX > maxX) {
      return (block.left + block.right) / 2;
    }
    return Math.min(Math.max(x, minX), maxX);
  };

  const detectEdge = (x: number, block: BlockRectEntry): 'right' | 'left' | 'inside' => {
    if (x >= block.right - horizontalInset) return 'right';
    if (x <= block.left + horizontalInset) return 'left';
    return 'inside';
  };

  const first = blocks[0];
  const last = blocks[blocks.length - 1];

  // 1. Strictly above the first block (top padding area)
  if (click.y < first.top - 8) {
    const edge = detectEdge(click.x, first);
    const firstMidY = Math.min(
      first.bottom - 2,
      first.top + Math.max(4, Math.min(16, (first.bottom - first.top) / 2))
    );
    return {
      zone: 'above-first',
      targetBlockIndex: 0,
      probeX: clampXInBlock(click.x, first),
      probeY: firstMidY,
      edge,
    };
  }

  // 2. Strictly below the last block (bottom blank paper area)
  if (click.y > last.bottom + 24) {
    const edge = detectEdge(click.x, last);
    const lastMidY = Math.max(
      last.top + 2,
      last.bottom - Math.max(4, Math.min(16, (last.bottom - last.top) / 2))
    );
    return {
      zone: 'below-last',
      targetBlockIndex: blocks.length - 1,
      probeX: clampXInBlock(click.x, last),
      probeY: lastMidY,
      edge,
    };
  }

  // 3. Alongside or between existing blocks — find the block containing click.y or closest vertically
  let bestBlock = first;
  let bestDistance = Infinity;

  for (const block of blocks) {
    if (click.y >= block.top && click.y <= block.bottom) {
      bestBlock = block;
      bestDistance = 0;
      break;
    }
    const dist = click.y < block.top ? block.top - click.y : click.y - block.bottom;
    if (dist < bestDistance) {
      bestDistance = dist;
      bestBlock = block;
    }
  }

  const blockHeight = Math.max(1, bestBlock.bottom - bestBlock.top);
  const vInset = Math.min(6, Math.max(2, blockHeight * 0.15));
  const probeY = Math.min(
    Math.max(click.y, bestBlock.top + vInset),
    bestBlock.bottom - vInset
  );

  const edge = detectEdge(click.x, bestBlock);
  const probeX = clampXInBlock(click.x, bestBlock);

  return {
    zone: 'line-match',
    targetBlockIndex: bestBlock.index,
    probeX,
    probeY,
    edge,
  };
}

/**
 * Pure algorithm that resolves the exact ProseMirror character position on the visual line
 * matching `(clickX, probeY)` within `[blockStartPos, blockEndPos]` using a `getCoords(pos)` callback.
 *
 * Works reliably for RTL (Arabic) and LTR lines of any font size (e.g. 28pt spans inside 18px paragraphs)
 * without relying on browser `caretRangeFromPoint` parent-container hit quirks.
 */
export function findBestLinePosFromCoords(
  blockStartPos: number,
  blockEndPos: number,
  clickX: number,
  probeY: number,
  getCoords: (pos: number) => CaretBox | null,
  direction: 'rtl' | 'ltr' = 'rtl'
): number {
  if (blockEndPos <= blockStartPos) {
    return blockStartPos;
  }

  const totalSpan = blockEndPos - blockStartPos;
  const sampleCount = Math.min(totalSpan + 1, 36);
  const step = Math.max(1, Math.floor(totalSpan / Math.max(1, sampleCount - 1)));

  let bestPos = blockStartPos;
  let bestVerticalDist = Infinity;
  let bestBox: CaretBox | null = null;

  const evalVerticalDist = (box: CaretBox, y: number): number => {
    if (y >= box.top && y <= box.bottom) return 0;
    return y < box.top ? box.top - y : y - box.bottom;
  };

  for (let p = blockStartPos; p <= blockEndPos; p += step) {
    const box = getCoords(p);
    if (!box) continue;
    const vDist = evalVerticalDist(box, probeY);
    if (vDist < bestVerticalDist) {
      bestVerticalDist = vDist;
      bestPos = p;
      bestBox = box;
      if (vDist === 0) break;
    }
  }

  const endBox = getCoords(blockEndPos);
  if (endBox) {
    const endDist = evalVerticalDist(endBox, probeY);
    if (endDist < bestVerticalDist) {
      bestVerticalDist = endDist;
      bestPos = blockEndPos;
      bestBox = endBox;
    }
  }

  if (!bestBox) {
    return blockStartPos;
  }

  // Refine vertically around bestPos in case `step` stepped over the closest visual line
  const searchRadius = Math.min(step, 40);
  const refineStart = Math.max(blockStartPos, bestPos - searchRadius);
  const refineEnd = Math.min(blockEndPos, bestPos + searchRadius);
  for (let p = refineStart; p <= refineEnd; p++) {
    const box = getCoords(p);
    if (!box) continue;
    const vDist = evalVerticalDist(box, probeY);
    if (vDist < bestVerticalDist) {
      bestVerticalDist = vDist;
      bestPos = p;
      bestBox = box;
      if (vDist === 0) break;
    }
  }

  const lineMidY = (bestBox.top + bestBox.bottom) / 2;
  const lineHeight = Math.max(12, bestBox.bottom - bestBox.top);
  const sameLineThreshold = Math.max(10, lineHeight * 0.65);

  const isSameVisualLine = (box: CaretBox): boolean => {
    const mid = (box.top + box.bottom) / 2;
    return Math.abs(mid - lineMidY) <= sameLineThreshold;
  };

  // Walk backward to find lineStartPos (start of this visual line)
  let lineStartPos = bestPos;
  let maxBackSteps = 220;
  while (lineStartPos > blockStartPos && maxBackSteps-- > 0) {
    const prevBox = getCoords(lineStartPos - 1);
    if (!prevBox || !isSameVisualLine(prevBox)) break;
    lineStartPos--;
  }

  // Walk forward to find lineEndPos (end of this visual line)
  let lineEndPos = bestPos;
  let maxFwdSteps = 220;
  while (lineEndPos < blockEndPos && maxFwdSteps-- > 0) {
    const nextBox = getCoords(lineEndPos + 1);
    if (!nextBox || !isSameVisualLine(nextBox)) break;
    lineEndPos++;
  }

  const startBox = getCoords(lineStartPos) || bestBox;
  const endBoxOnLine = getCoords(lineEndPos) || bestBox;

  if (direction === 'rtl') {
    const rightmostX = Math.max(startBox.right, endBoxOnLine.right);
    const leftmostX = Math.min(startBox.left, endBoxOnLine.left);

    // Clicked at or to the right of the first character on this RTL line -> start of line
    if (clickX >= rightmostX - 4) {
      return lineStartPos;
    }
    // Clicked at or to the left of the last character on this RTL line -> end of line
    if (clickX <= leftmostX + 4) {
      return lineEndPos;
    }
  } else {
    const leftmostX = Math.min(startBox.left, endBoxOnLine.left);
    const rightmostX = Math.max(startBox.right, endBoxOnLine.right);

    if (clickX <= leftmostX + 4) {
      return lineStartPos;
    }
    if (clickX >= rightmostX - 4) {
      return lineEndPos;
    }
  }

  // Clicked horizontally within the line: pick position on this line closest horizontally to clickX
  let closestHorizPos = lineStartPos;
  let closestHorizDist = Infinity;
  for (let p = lineStartPos; p <= lineEndPos; p++) {
    const box = getCoords(p);
    if (!box || !isSameVisualLine(box)) continue;
    const xCenter = (box.left + box.right) / 2;
    const hDist = Math.abs(xCenter - clickX);
    if (hDist < closestHorizDist) {
      closestHorizDist = hDist;
      closestHorizPos = p;
    }
  }

  return closestHorizPos;
}

/**
 * Serializes a ProseMirror JSON node or slice/fragment into clean plain text,
 * preserving `/toggle` titles (`▸ العنوان`) and `/quote` sources so copying (`Ctrl+C`)
 * or clicking the toggle copy button never drops toggle headers.
 */
export function serializeProseMirrorNodeToText(node: any): string {
  if (!node || typeof node !== 'object') return '';

  if (Array.isArray(node)) {
    return node
      .map((child) => serializeProseMirrorNodeToText(child))
      .filter((s) => s.length > 0)
      .join('\n');
  }

  if (node.type === 'text') {
    return typeof node.text === 'string' ? node.text : '';
  }

  if (node.type === 'hardBreak') {
    return '\n';
  }

  if (node.type === 'footnote') {
    const note = (node.attrs?.note || '').trim();
    return note ? `[حاشية: ${note}]` : '[حاشية]';
  }

  if (node.type === 'quranVerse') {
    const verseText = String(node.attrs?.text || '').trim();
    const surahName = String(node.attrs?.surahName || '').replace(/^سورة\s+/, '').trim();
    const ayahStart = Number(node.attrs?.ayahStart || 1);
    const ayahEnd = Number(node.attrs?.ayahEnd || ayahStart);
    const toIndic = (n: number) =>
      String(n).replace(/\d/g, (d) => ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'][Number(d)] || d);
    const numPart =
      ayahEnd > ayahStart ? `${toIndic(ayahStart)}-${toIndic(ayahEnd)}` : toIndic(ayahStart);
    const citation = surahName ? `[سورة ${surahName}: ${numPart}]` : '';
    if (!verseText) return citation;
    return citation ? `﴿ ${verseText} ﴾ ${citation}` : `﴿ ${verseText} ﴾`;
  }

  if (node.type === 'horizontalRule' || node.type === 'divider') {
    return '---';
  }

  if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'toggleTitle') {
    if (!Array.isArray(node.content)) return '';
    return node.content.map((child: any) => serializeProseMirrorNodeToText(child)).join('');
  }

  if (node.type === 'toggleBody') {
    if (!Array.isArray(node.content)) return '';
    return node.content
      .map((child: any) => serializeProseMirrorNodeToText(child))
      .filter((s: string) => s.trim().length > 0)
      .join('\n');
  }

  if (node.type === 'toggle' || node.type === 'toggleBlock') {
    const title = extractToggleTitleText(node).trim();
    const bodyNodes = extractToggleBodyNodes(node);
    const body = bodyNodes
      .map((child: any) => serializeProseMirrorNodeToText(child))
      .filter((s: string) => s.trim().length > 0)
      .join('\n');
    if (title && body) {
      return `▸ ${title}\n${body}`;
    }
    if (title) {
      return `▸ ${title}`;
    }
    return body;
  }

  if (node.type === 'scholarlyQuote') {
    const body = Array.isArray(node.content)
      ? node.content
          .map((child: any) => serializeProseMirrorNodeToText(child))
          .filter((s: string) => s.trim().length > 0)
          .join('\n')
      : '';
    const source = (node.attrs?.source || '').trim();
    if (body && source) {
      return `«${body}»\n— المصدر: ${source}`;
    }
    return body || (source ? `المصدر: ${source}` : '');
  }

  if (node.type === 'bulletList' || node.type === 'orderedList') {
    if (!Array.isArray(node.content)) return '';
    return node.content
      .map((item: any, idx: number) => {
        const itemText = serializeProseMirrorNodeToText(item).trim();
        if (!itemText) return '';
        const prefix = node.type === 'orderedList' ? `${idx + 1}. ` : '• ';
        return `${prefix}${itemText}`;
      })
      .filter(Boolean)
      .join('\n');
  }

  if (node.type === 'taskList') {
    if (!Array.isArray(node.content)) return '';
    return node.content
      .map((item: any) => {
        const itemText = serializeProseMirrorNodeToText(item).trim();
        if (!itemText) return '';
        const prefix = item?.attrs?.checked ? '[✓] ' : '[ ] ';
        return `${prefix}${itemText}`;
      })
      .filter(Boolean)
      .join('\n');
  }

  if (node.type === 'table') {
    if (!Array.isArray(node.content)) return '';
    return node.content
      .map((row: any) => {
        if (!Array.isArray(row?.content)) return '';
        const cells = row.content.map((cell: any) =>
          serializeProseMirrorNodeToText(cell).replace(/\n+/g, ' ').trim()
        );
        return `| ${cells.join(' | ')} |`;
      })
      .filter(Boolean)
      .join('\n');
  }

  if (node.type === 'externalFile') {
    const title = String(node.attrs?.displayName || node.attrs?.fileName || 'ملف خارجي').trim();
    const targetPage = node.attrs?.targetPage;
    const pathStr = String(node.attrs?.filePath || '').trim();
    const pagePart = targetPage ? ` (ص ${targetPage})` : '';
    return pathStr ? `📎 ${title}${pagePart} — [${pathStr}]` : `📎 ${title}${pagePart}`;
  }

  if (node.type === 'subPaperDeck') {
    const deckTitle = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
    const items = Array.isArray(node.attrs?.items) ? node.attrs.items : [];
    const lines: string[] = [];
    if (deckTitle) lines.push(`[${deckTitle}]`);
    for (const it of items) {
      if (!it || typeof it !== 'object') continue;
      const t = String(it.title || '').trim();
      const body = it.content ? serializeProseMirrorNodeToText(it.content).trim() : '';
      if (t && body) lines.push(`— ${t}:\n${body}`);
      else if (t) lines.push(`— ${t}`);
      else if (body) lines.push(body);
    }
    return lines.join('\n\n');
  }

  if (Array.isArray(node.content)) {
    return node.content
      .map((child: any) => serializeProseMirrorNodeToText(child))
      .filter((s: string) => s.length > 0)
      .join('\n');
  }

  return '';
}

/**
 * Formats a single Toggle block's title and body content for one-click copying.
 */
export function formatToggleClipboardText(title: string, bodyJson: any): string {
  const cleanTitle = (title || '').trim();
  const bodyText = serializeProseMirrorNodeToText(bodyJson).trim();
  if (cleanTitle && bodyText) {
    return `${cleanTitle}\n${bodyText}`;
  }
  return cleanTitle || bodyText;
}

export interface HardBreakSwapResult {
  swappedContent: any[];
  newParentOffset: number;
}

function getInlineJsonNodeSize(node: any): number {
  if (!node || typeof node !== 'object') return 0;
  if (node.type === 'text') {
    return typeof node.text === 'string' ? node.text.length : 0;
  }
  return 1;
}

/**
 * Given a paragraph's inline JSON content array and the current cursor `parentOffset`
 * (0..parent.content.size), swaps the current `hardBreak`-delimited line segment with
 * the previous (`up`) or next (`down`) segment inside the same paragraph.
 *
 * Returns `null` if the paragraph has no `hardBreak` or if the cursor is already on the
 * first segment (when moving `up`) or last segment (when moving `down`), signaling that
 * the caller should move the whole paragraph block instead.
 */
export function swapHardBreakLineInParagraphJson(
  inlineContent: any[] | undefined,
  parentOffset: number,
  direction: 'up' | 'down'
): HardBreakSwapResult | null {
  if (!Array.isArray(inlineContent) || inlineContent.length === 0) {
    return null;
  }

  const hasHardBreak = inlineContent.some((n) => n && n.type === 'hardBreak');
  if (!hasHardBreak) {
    return null;
  }

  // Split inlineContent into segments separated by hardBreak nodes
  const segments: { nodes: any[]; startOffset: number; endOffset: number }[] = [];
  const breaks: any[] = [];

  let currentNodes: any[] = [];
  let segStart = 0;
  let runningOffset = 0;

  for (const child of inlineContent) {
    const size = getInlineJsonNodeSize(child);
    if (child && child.type === 'hardBreak') {
      segments.push({
        nodes: currentNodes,
        startOffset: segStart,
        endOffset: runningOffset,
      });
      breaks.push(child);
      runningOffset += size; // +1 for hardBreak
      segStart = runningOffset;
      currentNodes = [];
    } else {
      currentNodes.push(child);
      runningOffset += size;
    }
  }

  segments.push({
    nodes: currentNodes,
    startOffset: segStart,
    endOffset: runningOffset,
  });

  if (segments.length <= 1) {
    return null;
  }

  // Find which segment contains parentOffset
  const clampedOffset = Math.max(0, Math.min(parentOffset, runningOffset));
  let activeSegIndex = segments.length - 1;
  for (let i = 0; i < segments.length; i++) {
    if (clampedOffset >= segments[i].startOffset && clampedOffset <= segments[i].endOffset) {
      activeSegIndex = i;
      break;
    }
  }

  const targetSegIndex = direction === 'up' ? activeSegIndex - 1 : activeSegIndex + 1;
  if (targetSegIndex < 0 || targetSegIndex >= segments.length) {
    return null;
  }

  const offsetWithinActiveSeg = clampedOffset - segments[activeSegIndex].startOffset;

  // Swap the two segments
  const nextSegments = segments.map((s) => s.nodes);
  const temp = nextSegments[activeSegIndex];
  nextSegments[activeSegIndex] = nextSegments[targetSegIndex];
  nextSegments[targetSegIndex] = temp;

  // Reconstruct inlineContent and calculate the new startOffset of targetSegIndex
  const swappedContent: any[] = [];
  let newRunningOffset = 0;
  let newTargetSegStart = 0;

  for (let i = 0; i < nextSegments.length; i++) {
    if (i === targetSegIndex) {
      newTargetSegStart = newRunningOffset;
    }
    for (const n of nextSegments[i]) {
      swappedContent.push(n);
      newRunningOffset += getInlineJsonNodeSize(n);
    }
    if (i < breaks.length) {
      const brk = breaks[i] || { type: 'hardBreak' };
      swappedContent.push(brk);
      newRunningOffset += 1;
    }
  }

  return {
    swappedContent,
    newParentOffset: newTargetSegStart + offsetWithinActiveSeg,
  };
}

/**
 * Recursively returns a copy of a TipTap JSON document with every `toggle` node closed.
 * Used when the opt-in `togglesStartCollapsedOnLoad` setting is enabled.
 */
export function collapseToggleNodesInDoc<T>(doc: T): T {
  if (!doc || typeof doc !== 'object') return doc;
  if (Array.isArray(doc)) {
    return doc.map((item) => collapseToggleNodesInDoc(item)) as unknown as T;
  }
  const node = doc as Record<string, any>;
  let next: Record<string, any> | null = null;
  if (node.type === 'toggle' && node.attrs?.open !== false) {
    next = { ...node, attrs: { ...(node.attrs || {}), open: false } };
  }

  if (Array.isArray(node.content)) {
    const nextContent = node.content.map((child: any) => collapseToggleNodesInDoc(child));
    next = { ...(next || node), content: nextContent };
  }
  return (next || doc) as T;
}

function hasSuperBoldMarkOnNode(marks: any): boolean {
  if (!marks) return false;
  if (Array.isArray(marks)) {
    return marks.some((m) => m && (m.type === 'superBold' || m.type?.name === 'superBold'));
  }
  return false;
}

/**
 * Returns true if a paragraph (TipTap JSON or ProseMirror Node) has at least one non-whitespace
 * text run and every non-whitespace text run carries the `superBold` mark.
 */
export function isSuperBoldParagraph(node: any): boolean {
  if (!node) return false;
  const typeName = typeof node.type === 'string' ? node.type : node.type?.name;
  if (typeName !== 'paragraph') return false;

  let childCount = 0;
  let getChild: (idx: number) => any;

  if (Array.isArray(node.content)) {
    childCount = node.content.length;
    getChild = (i) => node.content[i];
  } else if (typeof node.childCount === 'number' && typeof node.child === 'function') {
    childCount = node.childCount;
    getChild = (i) => node.child(i);
  } else {
    return false;
  }

  let hasSubstantiveText = false;
  for (let i = 0; i < childCount; i++) {
    const child = getChild(i);
    if (!child) continue;
    const childType = typeof child.type === 'string' ? child.type : child.type?.name;
    const isText = childType === 'text' || Boolean(child.isText);
    if (isText) {
      const txt = typeof child.text === 'string' ? child.text : '';
      if (txt.trim().length === 0) continue;
      hasSubstantiveText = true;
      if (!hasSuperBoldMarkOnNode(child.marks)) {
        return false;
      }
    }
  }
  return hasSubstantiveText;
}

export const DEFAULT_QUICK_INK_COLOR = '#841313';
export const DEFAULT_QUICK_INK_SHORTCUT = 'Alt+C';

export interface ShortcutKeyEventLike {
  key?: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

/**
 * Validates and normalizes `#RGB` or `#RRGGBB` hex colors to uppercase `#RRGGBB`.
 */
export function sanitizeHexColor(raw: unknown, fallback = DEFAULT_QUICK_INK_COLOR): string {
  const safeFallback = /^#[0-9a-fA-F]{6}$/.test(fallback) ? fallback.toUpperCase() : '#841313';
  if (typeof raw !== 'string') return safeFallback;
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  const shortMatch = trimmed.match(/^#([0-9a-fA-F]{3})$/);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return safeFallback;
}

const IGNORED_SHORTCUT_KEYS = new Set([
  'CONTROL',
  'SHIFT',
  'ALT',
  'META',
  'OS',
  'CAPSLOCK',
  'NUMLOCK',
  'SCROLLLOCK',
  'ESCAPE',
  'ESC',
  'TAB',
  'ENTER',
  'RETURN',
  'BACKSPACE',
  'DELETE',
  'INSERT',
  'CONTEXTMENU',
]);

function normalizePrimaryShortcutKey(rawKey: string): string | null {
  if (!rawKey) return null;
  const upper = rawKey.trim().toUpperCase();
  if (!upper || IGNORED_SHORTCUT_KEYS.has(upper)) return null;

  if (/^KEY([A-Z])$/.test(upper)) return upper.slice(3);
  if (/^DIGIT([0-9])$/.test(upper)) return upper.slice(5);
  if (/^NUMPAD([0-9])$/.test(upper)) return upper.slice(6);
  if (/^F([1-9]|1[0-2])$/.test(upper)) return upper;
  if (/^[A-Z0-9]$/.test(upper)) return upper;

  const aliases: Record<string, string> = {
    ' ': 'Space',
    SPACE: 'Space',
    BACKQUOTE: '`',
    MINUS: '-',
    EQUAL: '=',
    BRACKETLEFT: '[',
    BRACKETRIGHT: ']',
    BACKSLASH: '\\',
    SEMICOLON: ';',
    QUOTE: "'",
    COMMA: ',',
    PERIOD: '.',
    SLASH: '/',
    '`': '`',
    '-': '-',
    '=': '=',
    '[': '[',
    ']': ']',
    '\\': '\\',
    ';': ';',
    "'": "'",
    ',': ',',
    '.': '.',
    '/': '/',
  };
  return aliases[upper] ?? null;
}

/**
 * Normalizes a shortcut spec like `'ctrl + shift + c'` or `'alt+c'` into canonical form
 * (`Ctrl+Alt+Shift+Key`). Bare printable keys without Ctrl/Alt (other than F1..F12) are rejected.
 */
export function normalizeShortcutSpec(
  raw: unknown,
  fallback = DEFAULT_QUICK_INK_SHORTCUT
): string {
  if (typeof raw !== 'string') return fallback;
  const parts = raw
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return fallback;

  let ctrl = false;
  let alt = false;
  let shift = false;
  let key: string | null = null;

  for (const part of parts) {
    const low = part.toLowerCase();
    if (low === 'ctrl' || low === 'control' || low === 'mod' || low === 'cmd' || low === 'meta') {
      ctrl = true;
    } else if (low === 'alt' || low === 'option') {
      alt = true;
    } else if (low === 'shift') {
      shift = true;
    } else {
      const normalized = normalizePrimaryShortcutKey(part);
      if (!normalized) return fallback;
      key = normalized;
    }
  }

  if (!key) return fallback;
  const isFunctionKey = /^F([1-9]|1[0-2])$/.test(key);
  if (!ctrl && !alt && !isFunctionKey) {
    return fallback;
  }

  const tokens: string[] = [];
  if (ctrl) tokens.push('Ctrl');
  if (alt) tokens.push('Alt');
  if (shift) tokens.push('Shift');
  tokens.push(key);
  return tokens.join('+');
}

function extractPrimaryKeyFromEvent(e: ShortcutKeyEventLike): string | null {
  if (typeof e.code === 'string' && e.code.length > 0) {
    const fromCode = normalizePrimaryShortcutKey(e.code);
    if (fromCode) return fromCode;
  }
  if (typeof e.key === 'string' && e.key.length > 0) {
    return normalizePrimaryShortcutKey(e.key);
  }
  return null;
}

/**
 * Captures a user-pressed KeyboardEvent into a canonical shortcut string, or returns `null`
 * if the keypress is incomplete (modifier alone) or unsafe (unmodified typing key).
 */
export function shortcutFromKeyboardEvent(e: ShortcutKeyEventLike): string | null {
  const key = extractPrimaryKeyFromEvent(e);
  if (!key) return null;

  const ctrl = Boolean(e.ctrlKey || e.metaKey);
  const alt = Boolean(e.altKey);
  const shift = Boolean(e.shiftKey);
  const isFunctionKey = /^F([1-9]|1[0-2])$/.test(key);
  if (!ctrl && !alt && !isFunctionKey) {
    return null;
  }

  const tokens: string[] = [];
  if (ctrl) tokens.push('Ctrl');
  if (alt) tokens.push('Alt');
  if (shift) tokens.push('Shift');
  tokens.push(key);
  return tokens.join('+');
}

/**
 * Matches a KeyboardEvent against a normalized shortcut string regardless of Arabic/English
 * keyboard layout (using physical `e.code` first, then `e.key` fallback).
 */
export function matchesKeyboardShortcut(
  e: ShortcutKeyEventLike,
  shortcutSpec: string
): boolean {
  const canonical = normalizeShortcutSpec(shortcutSpec, '');
  if (!canonical) return false;
  const parts = canonical.split('+');
  const expectedKey = parts[parts.length - 1];
  const expectCtrl = parts.includes('Ctrl');
  const expectAlt = parts.includes('Alt');
  const expectShift = parts.includes('Shift');

  const actualCtrl = Boolean(e.ctrlKey || e.metaKey);
  const actualAlt = Boolean(e.altKey);
  const actualShift = Boolean(e.shiftKey);

  if (actualCtrl !== expectCtrl || actualAlt !== expectAlt || actualShift !== expectShift) {
    return false;
  }

  const actualKey = extractPrimaryKeyFromEvent(e);
  if (!actualKey) return false;
  return actualKey.toUpperCase() === expectedKey.toUpperCase();
}

/**
 * Checks whether every non-whitespace text run inside `from..to` already carries `targetColor`.
 */
export function areAllSelectedTextRunsColored(
  doc: any,
  from: number,
  to: number,
  targetColor: string
): boolean {
  if (!doc || typeof doc.nodesBetween !== 'function' || to <= from) return false;
  const expected = sanitizeHexColor(targetColor).toLowerCase();
  let hasSubstantiveText = false;
  let allMatch = true;

  doc.nodesBetween(from, to, (node: any, pos: number) => {
    if (!allMatch) return false;
    const isText = Boolean(node?.isText) || node?.type === 'text' || node?.type?.name === 'text';
    if (!isText) return true;

    const text = typeof node.text === 'string' ? node.text : '';
    const sliceStart = Math.max(0, from - pos);
    const sliceEnd = Math.min(text.length, to - pos);
    const slice = text.slice(sliceStart, sliceEnd);
    if (slice.trim().length === 0) return true;

    hasSubstantiveText = true;
    const marks = Array.isArray(node.marks) ? node.marks : [];
    const textStyle = marks.find(
      (m: any) => m && (m.type === 'textStyle' || m.type?.name === 'textStyle')
    );
    const actual =
      typeof textStyle?.attrs?.color === 'string'
        ? textStyle.attrs.color.trim().toLowerCase()
        : '';
    if (actual !== expected) {
      allMatch = false;
      return false;
    }
    return true;
  });

  return hasSubstantiveText && allMatch;
}

/**
 * Applies `targetColor` to the current editor selection (or typing cursor), toggling it back
 * to default ink only when the entire selection already carries that exact color.
 */
export function applyOrToggleQuickInkColor(editor: any, targetColor: string): boolean {
  if (!editor || editor.isDestroyed || !editor.isEditable) return false;
  const safeColor = sanitizeHexColor(targetColor);
  const { selection, doc } = editor.state || {};
  if (!selection) return false;

  if (selection.empty) {
    const active =
      typeof editor.getAttributes === 'function'
        ? String(editor.getAttributes('textStyle')?.color || '').trim().toLowerCase()
        : '';
    if (active === safeColor.toLowerCase()) {
      return Boolean(editor.chain().focus().unsetColor().run());
    }
    return Boolean(editor.chain().focus().setColor(safeColor).run());
  }

  if (areAllSelectedTextRunsColored(doc, selection.from, selection.to, safeColor)) {
    return Boolean(editor.chain().focus().unsetColor().run());
  }
  return Boolean(editor.chain().focus().setColor(safeColor).run());
}

const SCOPED_SELECT_ALL_CONTAINERS = new Set([
  'codeBlock',
  'tableCell',
  'tableHeader',
  'toggleTitle',
  'toggleBody',
  'callout',
  'scholarlyQuote',
  'blockquote',
  'table',
]);

/**
 * Resolves progressive container-scoped Select All (`Ctrl+A`) for nested containers:
 * walks from the innermost enclosing container (`toggleTitle`, `toggleBody`, `callout`,
 * `scholarlyQuote`, `blockquote`, `codeBlock`, `tableCell`, `tableHeader`, `table`) outward.
 *
 * - First press selects only everything inside that innermost container.
 * - Subsequent presses expand to enclosing outer containers, and finally returns `null` so
 *   ProseMirror's native `selectAll` selects the full document.
 */
export function resolveScopedSelectAllSelection(state: any, createTextSelectionBetween?: (a: any, b: any) => any): any | null {
  const doc = state?.doc;
  const selection = state?.selection;
  if (!doc || !selection?.$from) return null;

  const { $from } = selection;
  const between =
    createTextSelectionBetween ||
    ((startRes: any, endRes: any) => selection.constructor.between(startRes, endRes, 1));

  for (let d = $from.depth; d >= 1; d--) {
    const node = $from.node(d);
    if (!SCOPED_SELECT_ALL_CONTAINERS.has(node.type.name)) continue;

    const startPos = $from.start(d);
    const endPos = $from.end(d);
    if (endPos <= startPos) continue;

    // If selection wasn't confined inside this container yet, only scope when non-empty content exists
    if (node.textContent.length === 0 && node.childCount <= 1 && node.firstChild?.type?.name === 'paragraph') {
      continue;
    }

    let candidate: any = null;
    try {
      candidate = between(doc.resolve(startPos), doc.resolve(endPos));
    } catch {
      candidate = null;
    }
    if (!candidate || candidate.from === candidate.to) continue;

    // Ensure candidate actually spans inside or up to container bounds; if already matching, walk outward
    const alreadyCoversScope =
      selection.from <= candidate.from && selection.to >= candidate.to;
    if (alreadyCoversScope) {
      continue;
    }
    return candidate;
  }

  return null;
}

/**
 * Hydrates or replaces editor document content without leaving the previous (or empty)
 * document on the ProseMirror Undo stack, preventing Ctrl+Z from wiping a freshly loaded draft.
 */
export function setEditorContentCleanly(
  editor: any,
  content: any,
  options?: { resetHistory?: boolean }
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const resetHistory = options?.resetHistory !== false;
  editor.commands.setContent(content, { emitUpdate: false });
  if (resetHistory && editor.view && editor.state) {
    try {
      const freshState = EditorState.create({
        doc: editor.state.doc,
        plugins: editor.state.plugins,
      });
      editor.view.updateState(freshState);
    } catch {
      // ignore if ProseMirror view is torn down
    }
  }
  return true;
}



