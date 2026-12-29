/**
 * Pure helper utilities for Notion-style Toggle blocks:
 * - Markdown shortcut detection (`> ` / `>> `)
 * - Rich-text toggle schema normalization (legacy `attrs.title` <-> native `toggleTitle` + `toggleBody`)
 * - Proportional toggle icon & spacing metrics scaled to the title's active font size & heading level
 * - Meaningful-body checks and lossless unwrapping preserving inline marks
 */

export interface ToggleMarkdownMatch {
  matched: boolean;
  title: string;
}

export interface ToggleTitleMetrics {
  effectivePx: number;
  chevronPx: number;
  buttonBoxPx: number;
  lineHeightPx: number;
  indentMarginPx: number;
  headerPadY: number;
  actionBtnPx: number;
  dominantColor: string | null;
}

export const TOGGLE_HEADING_BASE_PX: Record<number, number> = {
  1: 32,
  2: 26,
  3: 22,
  4: 19,
  5: 17,
  6: 15,
};

function clampNumber(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function parseCssFontSizeToPx(raw: unknown, basePx = 18): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  const pxMatch = trimmed.match(/^(\d+(?:\.\d+)?)px$/);
  if (pxMatch) {
    return parseFloat(pxMatch[1]);
  }
  const remMatch = trimmed.match(/^(\d+(?:\.\d+)?)rem$/);
  if (remMatch) {
    return parseFloat(remMatch[1]) * 16;
  }
  const emMatch = trimmed.match(/^(\d+(?:\.\d+)?)em$/);
  if (emMatch) {
    return parseFloat(emMatch[1]) * basePx;
  }
  const ptMatch = trimmed.match(/^(\d+(?:\.\d+)?)pt$/);
  if (ptMatch) {
    return parseFloat(ptMatch[1]) * (96 / 72);
  }
  return null;
}

/**
 * Computes proportional triangle icon, hit box, line alignment box, and indent rail geometry
 * for a rich-text `toggleTitle` node so larger/smaller toggle titles always look balanced.
 */
export function computeToggleTitleMetrics(
  titleNode: any,
  baseFontSizePx = 18
): ToggleTitleMetrics {
  const safeBase = Number.isFinite(baseFontSizePx) && baseFontSizePx > 0 ? baseFontSizePx : 18;
  const level =
    typeof titleNode?.attrs?.level === 'number' &&
    titleNode.attrs.level >= 1 &&
    titleNode.attrs.level <= 6
      ? titleNode.attrs.level
      : 0;
  const headingBasePx = level > 0 ? TOGGLE_HEADING_BASE_PX[level] : safeBase;

  let maxExplicitPx: number | null = null;
  const seenColors = new Set<string>();
  let hasUncoloredText = false;

  const inspectInline = (items: any[]) => {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'text' && typeof item.text === 'string') {
        const marks = Array.isArray(item.marks) ? item.marks : [];
        let segColor: string | null = null;
        for (const mark of marks) {
          if (!mark || typeof mark !== 'object') continue;
          if (mark.type === 'textStyle') {
            const parsedPx = parseCssFontSizeToPx(mark.attrs?.fontSize, headingBasePx);
            if (parsedPx !== null) {
              maxExplicitPx = maxExplicitPx === null ? parsedPx : Math.max(maxExplicitPx, parsedPx);
            }
            if (typeof mark.attrs?.color === 'string' && mark.attrs.color.trim()) {
              segColor = mark.attrs.color.trim();
            }
          }
        }
        if (item.text.trim().length > 0) {
          if (segColor) {
            seenColors.add(segColor);
          } else {
            hasUncoloredText = true;
          }
        }
      } else if (Array.isArray(item.content)) {
        inspectInline(item.content);
      }
    }
  };

  if (Array.isArray(titleNode?.content)) {
    inspectInline(titleNode.content);
  }

  const effectivePx = clampNumber(
    maxExplicitPx !== null ? Math.max(maxExplicitPx, level > 0 ? headingBasePx : 0) : headingBasePx,
    12,
    64
  );
  const chevronPx = Math.round(clampNumber(effectivePx * 0.56, 10, 30));
  const buttonBoxPx = Math.round(clampNumber(effectivePx * 1.32, 24, 54));
  const lineHeightPx = Math.round(clampNumber(effectivePx * 1.52, 24, 96));
  const indentMarginPx = Math.round(buttonBoxPx / 2 + 2);
  const headerPadY = effectivePx >= 30 ? 4 : effectivePx >= 22 ? 2 : 1;
  const actionBtnPx = Math.round(clampNumber(effectivePx * 1.05, 20, 30));
  const dominantColor = !hasUncoloredText && seenColors.size === 1 ? Array.from(seenColors)[0] : null;

  return {
    effectivePx,
    chevronPx,
    buttonBoxPx,
    lineHeightPx,
    indentMarginPx,
    headerPadY,
    actionBtnPx,
    dominantColor,
  };
}

/**
 * Extracts plain text from either a `toggleTitle` node or a `toggle` node (supports both
 * native `[toggleTitle, toggleBody]` schema and legacy `{ attrs: { title } }` format).
 */
export function extractToggleTitleText(node: any): string {
  if (!node || typeof node !== 'object') return '';

  const readInlineText = (n: any): string => {
    if (!n || typeof n !== 'object') return '';
    if (n.type === 'text') return typeof n.text === 'string' ? n.text : '';
    if (n.type === 'hardBreak') return '\n';
    if (n.type === 'linkMention') return String(n.attrs?.title || n.attrs?.url || '');
    if (Array.isArray(n.content)) {
      return n.content.map(readInlineText).join('');
    }
    return '';
  };

  if (node.type === 'toggleTitle') {
    return readInlineText(node);
  }

  if (Array.isArray(node.content)) {
    const titleChild = node.content.find((c: any) => c && c.type === 'toggleTitle');
    if (titleChild) {
      const text = readInlineText(titleChild);
      if (text.trim().length > 0) return text;
    }
  }

  return typeof node.attrs?.title === 'string' ? node.attrs.title : '';
}

/**
 * Returns the array of body block nodes for a `toggle` node, transparently handling
 * both native `[toggleTitle, toggleBody]` and legacy `{ content: [block+] }` shapes.
 */
export function extractToggleBodyNodes(node: any): any[] {
  if (!node || typeof node !== 'object') return [];
  if (node.type === 'toggleBody') {
    return Array.isArray(node.content) ? node.content : [];
  }
  if (!Array.isArray(node.content)) return [];
  const bodyChild = node.content.find((c: any) => c && c.type === 'toggleBody');
  if (bodyChild) {
    return Array.isArray(bodyChild.content) ? bodyChild.content : [];
  }
  return node.content.filter((c: any) => c && c.type !== 'toggleTitle');
}

/**
 * Idempotently upgrades legacy `toggle` JSON nodes (`attrs.title` + direct block children)
 * to the native rich-text schema (`content: [toggleTitle, toggleBody]`) while preserving
 * all attributes, inline marks, and nested toggles.
 */
export function normalizeToggleNodeForSchema(node: any): any {
  if (!node || typeof node !== 'object') return node;
  if (node.type !== 'toggle' && node.type !== 'toggleBlock') return node;

  const rawChildren = Array.isArray(node.content)
    ? node.content.filter((c: any) => c && typeof c === 'object')
    : [];

  const existingTitle = rawChildren.find((c: any) => c.type === 'toggleTitle');
  const existingBody = rawChildren.find((c: any) => c.type === 'toggleBody');

  let titleNode: any;
  if (existingTitle) {
    const cleanInline = Array.isArray(existingTitle.content)
      ? existingTitle.content.filter(
          (item: any) =>
            item &&
            typeof item === 'object' &&
            (item.type !== 'text' || (typeof item.text === 'string' && item.text.length > 0))
        )
      : [];
    titleNode = {
      type: 'toggleTitle',
      attrs: {
        level:
          typeof existingTitle.attrs?.level === 'number' &&
          existingTitle.attrs.level >= 0 &&
          existingTitle.attrs.level <= 6
            ? existingTitle.attrs.level
            : 0,
        ...(existingTitle.attrs?.textAlign ? { textAlign: existingTitle.attrs.textAlign } : {}),
        ...(existingTitle.attrs?.dir ? { dir: existingTitle.attrs.dir } : {}),
      },
      ...(cleanInline.length > 0 ? { content: cleanInline } : {}),
    };
  } else {
    const legacyTitle = typeof node.attrs?.title === 'string' ? node.attrs.title : '';
    const inlineContent: any[] = [];
    if (legacyTitle.length > 0) {
      const lines = legacyTitle.split(/\r?\n/);
      lines.forEach((seg: string, idx: number) => {
        if (seg.length > 0) {
          inlineContent.push({ type: 'text', text: seg });
        }
        if (idx < lines.length - 1) {
          inlineContent.push({ type: 'hardBreak' });
        }
      });
    }
    titleNode = {
      type: 'toggleTitle',
      attrs: { level: 0 },
      ...(inlineContent.length > 0 ? { content: inlineContent } : {}),
    };
  }

  let bodyBlocks: any[];
  if (existingBody) {
    bodyBlocks = Array.isArray(existingBody.content)
      ? existingBody.content.filter((c: any) => c && typeof c === 'object')
      : [];
  } else {
    bodyBlocks = rawChildren.filter((c: any) => c.type !== 'toggleTitle' && c.type !== 'toggleBody');
  }

  const normalizedBodyBlocks =
    bodyBlocks.length > 0
      ? bodyBlocks.map((child: any) =>
          child.type === 'toggle' || child.type === 'toggleBlock'
            ? normalizeToggleNodeForSchema(child)
            : child
        )
      : [{ type: 'paragraph' }];

  const plainTitle = extractToggleTitleText(titleNode);

  return {
    ...node,
    type: 'toggle',
    attrs: {
      ...(node.attrs || {}),
      title: plainTitle,
      open: node.attrs?.open !== false,
    },
    content: [
      titleNode,
      {
        type: 'toggleBody',
        content: normalizedBodyBlocks,
      },
    ],
  };
}

/**
 * Checks whether a paragraph text line starts with a Notion toggle shortcut (`> ` or `>> `),
 * optionally followed by an initial title (e.g., `> مسألة فرعية`).
 * Does not match mathematical comparisons like `5 > 3`.
 */
export function parseToggleMarkdownShortcut(line: string): ToggleMarkdownMatch {
  if (!line || typeof line !== 'string') {
    return { matched: false, title: '' };
  }
  const match = line.match(/^>{1,2}\s(.*)$/);
  if (!match) {
    return { matched: false, title: '' };
  }
  return {
    matched: true,
    title: match[1] || '',
  };
}

/**
 * Checks whether a toggle's ProseMirror child content has any meaningful text or media/custom blocks.
 * Works on direct body block arrays as well as `[toggleTitle, toggleBody]` arrays.
 */
export function hasMeaningfulToggleBody(content: any[] | null | undefined): boolean {
  if (!Array.isArray(content) || content.length === 0) return false;

  const bodyChild = content.find((c: any) => c && c.type === 'toggleBody');
  const nodesToInspect = bodyChild
    ? Array.isArray(bodyChild.content)
      ? bodyChild.content
      : []
    : content.filter((c: any) => c && c.type !== 'toggleTitle');

  const inspectNode = (node: any): boolean => {
    if (!node || typeof node !== 'object') return false;
    if (node.type === 'text') {
      return typeof node.text === 'string' && node.text.trim().length > 0;
    }
    if (
      node.type === 'image' ||
      node.type === 'audioBlock' ||
      node.type === 'videoBlock' ||
      node.type === 'embedBlock' ||
      node.type === 'bookmarkBlock' ||
      node.type === 'subPaperDeck' ||
      node.type === 'linkMention' ||
      node.type === 'divider' ||
      node.type === 'horizontalRule' ||
      node.type === 'footnote' ||
      node.type === 'scholarlyQuote' ||
      node.type === 'callout' ||
      node.type === 'toggle'
    ) {
      return true;
    }
    if (Array.isArray(node.content)) {
      return node.content.some(inspectNode);
    }
    return false;
  };

  return nodesToInspect.some(inspectNode);
}

/**
 * Checks whether a toggle is completely empty (blank title and no meaningful body nodes),
 * so Enter / Backspace can cleanly convert it back into a normal paragraph.
 */
export function isToggleCompletelyEmpty(title: string, bodyContent: any[] | null | undefined): boolean {
  if ((title || '').trim().length > 0) return false;
  return !hasMeaningfulToggleBody(bodyContent);
}

/**
 * Builds clean TipTap JSON blocks when unwrapping a Toggle back into the main document
 * (e.g. pressing Backspace at the beginning of a Toggle title).
 * Accepts either a plain title string (legacy) or rich ProseMirror inline nodes (from `toggleTitle`)
 * so color, underline, size, highlight, and heading level are preserved seamlessly.
 * Always returns at least one valid block node.
 */
export function buildUnwrappedToggleContent(
  title: string | any[],
  innerNodes: any[] | null | undefined,
  titleHeadingLevel = 0
): any[] {
  const rawChildren = Array.isArray(innerNodes)
    ? innerNodes.filter((n) => n && typeof n === 'object')
    : [];
  const bodyWrapper = rawChildren.find((n) => n.type === 'toggleBody');
  const validChildren = bodyWrapper
    ? Array.isArray(bodyWrapper.content)
      ? bodyWrapper.content.filter((n: any) => n && typeof n === 'object')
      : []
    : rawChildren.filter((n) => n.type !== 'toggleTitle');

  const bodyHasContent = hasMeaningfulToggleBody(validChildren);
  const blocks: any[] = [];

  if (Array.isArray(title)) {
    const validInline = title.filter(
      (n) =>
        n &&
        typeof n === 'object' &&
        (n.type !== 'text' || (typeof n.text === 'string' && n.text.length > 0))
    );
    const hasNonWhitespaceInline = validInline.some(
      (n) => (n.type === 'text' ? n.text.trim().length > 0 : true)
    );
    if (hasNonWhitespaceInline) {
      if (titleHeadingLevel >= 1 && titleHeadingLevel <= 6) {
        blocks.push({
          type: 'heading',
          attrs: { level: titleHeadingLevel },
          content: validInline,
        });
      } else {
        blocks.push({
          type: 'paragraph',
          content: validInline,
        });
      }
    }
  } else {
    const cleanTitle = (title || '').replace(/\r?\n/g, ' ').trim();
    if (cleanTitle.length > 0) {
      if (titleHeadingLevel >= 1 && titleHeadingLevel <= 6) {
        blocks.push({
          type: 'heading',
          attrs: { level: titleHeadingLevel },
          content: [{ type: 'text', text: cleanTitle }],
        });
      } else {
        blocks.push({
          type: 'paragraph',
          content: [{ type: 'text', text: cleanTitle }],
        });
      }
    }
  }

  if (bodyHasContent) {
    // Skip leading empty placeholder paragraph if title was promoted and followed by real content
    for (let i = 0; i < validChildren.length; i++) {
      const child = validChildren[i];
      const isSingleEmptyPara =
        child.type === 'paragraph' && (!Array.isArray(child.content) || child.content.length === 0);
      if (isSingleEmptyPara && blocks.length > 0 && i === 0 && validChildren.length > 1) {
        continue;
      }
      blocks.push(child);
    }
  } else if (blocks.length === 0) {
    blocks.push({ type: 'paragraph' });
  }

  return blocks;
}

export interface ToggleOpenSummary {
  total: number;
  openCount: number;
  closedCount: number;
  /** True when clicking the toggle-all button should expand all; false when it should collapse all. */
  nextOpen: boolean;
}

/**
 * Counts all toggle nodes (including nested toggles) in either a live ProseMirror doc
 * or a serialized TipTap JSON doc and determines whether the next toggle-all action
 * should expand all (`true`) or collapse all (`false`).
 */
export function summarizeToggleOpenStates(doc: any): ToggleOpenSummary {
  let total = 0;
  let openCount = 0;
  let closedCount = 0;

  if (!doc || typeof doc !== 'object') {
    return { total: 0, openCount: 0, closedCount: 0, nextOpen: true };
  }

  const recordToggle = (isOpen: boolean) => {
    total += 1;
    if (isOpen) openCount += 1;
    else closedCount += 1;
  };

  // Live ProseMirror Node path
  if (typeof doc.descendants === 'function') {
    doc.descendants((node: any) => {
      if (node?.type?.name === 'toggle' || node?.type?.name === 'toggleBlock') {
        recordToggle(node.attrs?.open !== false);
      }
      return true;
    });
  } else {
    // Plain TipTap JSON AST path
    const walk = (node: any) => {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'toggle' || node.type === 'toggleBlock') {
        recordToggle(node.attrs?.open !== false);
      }
      if (Array.isArray(node.content)) {
        for (const child of node.content) {
          walk(child);
        }
      }
    };
    walk(doc);
  }

  return {
    total,
    openCount,
    closedCount,
    nextOpen: total === 0 || closedCount > 0,
  };
}

