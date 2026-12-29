import type { Editor } from '@tiptap/react';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { DOMSerializer, Fragment, type Node as PmNode, type Schema } from '@tiptap/pm/model';

export interface TopLevelBlockRange {
  index: number;
  pos: number;
  end: number;
  node: PmNode;
}

export interface VisibleEditorBlock {
  pos: number;
  end: number;
  depth: number;
  siblingIndex: number;
  siblingCount: number;
  parentType: 'doc' | 'toggleBody';
  parentTogglePos: number | null;
  containerContentStart: number;
  node: PmNode;
}

export function collectVisibleBlocks(doc: PmNode): VisibleEditorBlock[] {
  const out: VisibleEditorBlock[] = [];
  const visitContainer = (
    container: PmNode,
    contentStart: number,
    depth: number,
    parentType: 'doc' | 'toggleBody',
    parentTogglePos: number | null
  ) => {
    let offset = contentStart;
    for (let i = 0; i < container.childCount; i += 1) {
      const child = container.child(i);
      const pos = offset;
      const end = pos + child.nodeSize;
      out.push({
        pos,
        end,
        depth,
        siblingIndex: i,
        siblingCount: container.childCount,
        parentType,
        parentTogglePos,
        containerContentStart: contentStart,
        node: child,
      });
      if (
        child.type.name === 'toggle' &&
        child.attrs?.open !== false &&
        child.childCount > 1 &&
        child.firstChild &&
        child.child(1).type.name === 'toggleBody'
      ) {
        const bodyStart = pos + 1 + child.firstChild.nodeSize;
        const bodyContentStart = bodyStart + 1;
        visitContainer(child.child(1), bodyContentStart, depth + 1, 'toggleBody', pos);
      }
      offset = end;
    }
  };
  visitContainer(doc, 0, 0, 'doc', null);
  return out;
}

function getContainerChildRanges(container: PmNode, contentStart: number): TopLevelBlockRange[] {
  const ranges: TopLevelBlockRange[] = [];
  let offset = contentStart;
  for (let i = 0; i < container.childCount; i += 1) {
    const child = container.child(i);
    ranges.push({
      index: i,
      pos: offset,
      end: offset + child.nodeSize,
      node: child,
    });
    offset += child.nodeSize;
  }
  return ranges;
}

function resolveBlockContext(doc: PmNode, blockPos: number) {
  if (blockPos < 0 || blockPos >= doc.content.size) return null;
  const $pos = doc.resolve(blockPos);
  const node = $pos.nodeAfter;
  if (!node) return null;
  const depth = $pos.depth;
  const parent = $pos.node(depth);
  const contentStart = $pos.start(depth);
  const siblingIndex = $pos.index(depth);
  const ranges = getContainerChildRanges(parent, contentStart);
  const target = ranges[siblingIndex];
  if (!target || target.pos !== blockPos) return null;
  return {
    parent,
    depth,
    contentStart,
    siblingIndex,
    ranges,
    target,
    parentTogglePos: depth >= 2 && $pos.node(depth - 1).type.name === 'toggle' ? $pos.before(depth - 1) : null,
  };
}

export type BlockTurnTarget =
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'bulletList'
  | 'orderedList'
  | 'taskList'
  | 'blockquote'
  | 'scholarlyQuote'
  | 'callout_benefit'
  | 'callout_alert'
  | 'callout_quote'
  | 'toggle';

export function getTopLevelBlockRanges(doc: PmNode): TopLevelBlockRange[] {
  const ranges: TopLevelBlockRange[] = [];
  let offset = 0;
  for (let i = 0; i < doc.childCount; i += 1) {
    const child = doc.child(i);
    ranges.push({
      index: i,
      pos: offset,
      end: offset + child.nodeSize,
      node: child,
    });
    offset += child.nodeSize;
  }
  return ranges;
}

export function getBlockArabicLabel(nodeTypeName: string, attrs?: Record<string, any>): string {
  switch (nodeTypeName) {
    case 'paragraph':
      return 'فقرة';
    case 'heading':
      return `عنوان ${attrs?.level || 1}`;
    case 'bulletList':
      return 'قائمة نقطية';
    case 'orderedList':
      return 'قائمة مرقمة';
    case 'taskList':
      return 'قائمة مهام';
    case 'blockquote':
      return 'اقتباس';
    case 'scholarlyQuote':
      return 'نقل علمي';
    case 'callout':
      return attrs?.type === 'alert' ? 'تنبيه' : attrs?.type === 'quote' ? 'نقل' : 'فائدة';
    case 'toggle':
      return 'قائمة مطوية';
    case 'table':
      return 'جدول';
    case 'quranVerse':
      return 'آية قرآنية';
    case 'image':
      return 'صورة';
    case 'audioBlock':
      return 'ملف صوتي';
    case 'videoBlock':
      return 'فيديو';
    case 'externalFile':
      return 'ملف خارجي';
    case 'embedBlock':
    case 'bookmarkBlock':
      return 'تضمين / رابط';
    case 'subPaperDeck':
      return 'بطاقات صفحات فرعية';
    case 'dividerBlock':
      return 'فاصل';
    default:
      return 'كتلة';
  }
}

export function isTextConvertibleBlock(nodeTypeName: string): boolean {
  return [
    'paragraph',
    'heading',
    'blockquote',
    'scholarlyQuote',
    'callout',
    'bulletList',
    'orderedList',
    'taskList',
    'toggle',
  ].includes(nodeTypeName);
}

/**
 * Computes the destination block index after removing `fromIndex` when dropping at `dropSlotIndex`.
 * Returns `null` when dropping right back into the same position.
 */
export function computeReorderedIndex(
  childCount: number,
  fromIndex: number,
  dropSlotIndex: number
): number | null {
  if (fromIndex < 0 || fromIndex >= childCount) return null;
  const clampedSlot = Math.max(0, Math.min(childCount, dropSlotIndex));
  if (clampedSlot === fromIndex || clampedSlot === fromIndex + 1) return null;
  return clampedSlot > fromIndex ? clampedSlot - 1 : clampedSlot;
}

/**
 * Atomically moves a block at `fromPos` to `dropSlotIndex` inside its own enclosing container (`doc` or `toggleBody`).
 */
export function moveBlockWithinContainerAtPos(
  editor: Editor | null,
  fromPos: number,
  dropSlotIndex: number
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const ctx = resolveBlockContext(state.doc, fromPos);
  if (!ctx) return false;

  const targetIdx = computeReorderedIndex(ctx.parent.childCount, ctx.siblingIndex, dropSlotIndex);
  if (targetIdx === null) return false;

  const items = ctx.ranges.map((r) => r.node);
  const [moved] = items.splice(ctx.siblingIndex, 1);
  items.splice(targetIdx, 0, moved);

  const minAffected = Math.min(ctx.siblingIndex, targetIdx);
  const maxAffected = Math.max(ctx.siblingIndex, targetIdx);
  const sliceFrom = ctx.ranges[minAffected].pos;
  const sliceTo = ctx.ranges[maxAffected].end;
  const replacementNodes = items.slice(minAffected, maxAffected + 1);

  const tr = state.tr.replaceWith(sliceFrom, sliceTo, replacementNodes);
  let newPos = sliceFrom;
  for (let i = minAffected; i < targetIdx; i += 1) {
    newPos += items[i].nodeSize;
  }
  try {
    const resolved = TextSelection.near(tr.doc.resolve(Math.min(newPos + 1, tr.doc.content.size)));
    tr.setSelection(resolved);
  } catch {
    // Non-text atom block fallback
  }
  view.dispatch(tr.scrollIntoView());
  return true;
}

/**
 * Atomically moves top-level block `fromIndex` to `dropSlotIndex` inside the ProseMirror document.
 */
export function moveTopLevelBlock(
  editor: Editor | null,
  fromIndex: number,
  dropSlotIndex: number
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const ranges = getTopLevelBlockRanges(editor.state.doc);
  const src = ranges[fromIndex];
  if (!src) return false;
  return moveBlockWithinContainerAtPos(editor, src.pos, dropSlotIndex);
}

/**
 * Moves ANY block at `fromPos` (top-level or nested) into an existing `toggle` at `targetTogglePos`
 * (expanding the target toggle, replacing an empty placeholder paragraph, and keeping `block+` valid in the source container).
 */
export function moveBlockIntoToggleAtPos(
  editor: Editor | null,
  fromPos: number,
  targetTogglePos: number,
  childInsertIndex?: number
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const srcCtx = resolveBlockContext(state.doc, fromPos);
  if (!srcCtx) return false;
  const fromRange = srcCtx.target;
  // Prevent dropping a toggle into itself or one of its own descendants
  if (targetTogglePos >= fromRange.pos && targetTogglePos < fromRange.end) {
    return false;
  }

  const toggleNode = state.doc.nodeAt(targetTogglePos);
  if (!toggleNode || toggleNode.type.name !== 'toggle') return false;
  const titleNode = toggleNode.firstChild;
  const bodyNode = toggleNode.childCount > 1 ? toggleNode.child(1) : null;
  if (!titleNode || !bodyNode || bodyNode.type.name !== 'toggleBody') {
    return false;
  }

  const bodyStart = targetTogglePos + 1 + titleNode.nodeSize;
  const bodyContentStart = bodyStart + 1;

  // Same toggle container -> reorder siblings directly
  if (srcCtx.contentStart === bodyContentStart) {
    const destSlot = childInsertIndex ?? bodyNode.childCount;
    return moveBlockWithinContainerAtPos(editor, fromPos, destSlot);
  }

  const cloned = state.schema.nodeFromJSON(fromRange.node.toJSON());
  const tr = state.tr;

  if (toggleNode.attrs.open === false) {
    tr.setNodeMarkup(targetTogglePos, undefined, { ...toggleNode.attrs, open: true });
  }

  const bodyContentEnd = bodyStart + bodyNode.nodeSize - 1;
  const onlyEmptyPara =
    bodyNode.childCount === 1 &&
    bodyNode.firstChild?.type.name === 'paragraph' &&
    bodyNode.firstChild.content.size === 0;

  let insertedPos = bodyContentStart;
  if (onlyEmptyPara) {
    tr.replaceWith(bodyContentStart, bodyContentEnd, cloned);
  } else {
    const clampedIdx = Math.max(
      0,
      Math.min(bodyNode.childCount, childInsertIndex ?? bodyNode.childCount)
    );
    let offset = bodyContentStart;
    for (let i = 0; i < clampedIdx; i += 1) {
      offset += bodyNode.child(i).nodeSize;
    }
    insertedPos = offset;
    tr.insert(offset, cloned);
  }

  const mappedFrom = tr.mapping.map(fromRange.pos, 1);
  const mappedTo = tr.mapping.map(fromRange.end, -1);
  if (mappedTo > mappedFrom) {
    if (srcCtx.ranges.length === 1) {
      const emptyPara = state.schema.nodes.paragraph?.createAndFill();
      if (emptyPara) {
        tr.replaceWith(mappedFrom, mappedTo, emptyPara);
      } else {
        tr.delete(mappedFrom, mappedTo);
      }
    } else {
      tr.delete(mappedFrom, mappedTo);
    }
  }

  try {
    const finalInserted = Math.min(tr.mapping.map(insertedPos), tr.doc.content.size);
    const resolved = TextSelection.near(tr.doc.resolve(finalInserted));
    tr.setSelection(resolved);
  } catch {
    // Non-text atom block fallback
  }

  view.dispatch(tr.scrollIntoView());
  editor.commands.focus();
  return true;
}

/**
 * Moves top-level block `fromIndex` inside an existing `toggle` block's `toggleBody`
 * at `childInsertIndex`, expanding the target toggle and replacing an empty placeholder paragraph.
 */
export function moveTopLevelBlockIntoToggle(
  editor: Editor | null,
  fromIndex: number,
  targetToggleIndex: number,
  childInsertIndex?: number
): boolean {
  if (!editor || editor.isDestroyed) return false;
  if (fromIndex === targetToggleIndex) return false;
  const ranges = getTopLevelBlockRanges(editor.state.doc);
  const fromRange = ranges[fromIndex];
  const toggleRange = ranges[targetToggleIndex];
  if (!fromRange || !toggleRange) return false;
  return moveBlockIntoToggleAtPos(editor, fromRange.pos, toggleRange.pos, childInsertIndex);
}

/**
 * Moves a block at `fromPos` (typically inside a `toggleBody`) out to top-level `doc` slot `dropSlotIndex`.
 */
export function moveBlockToTopLevelSlot(
  editor: Editor | null,
  fromPos: number,
  dropSlotIndex: number
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const srcCtx = resolveBlockContext(state.doc, fromPos);
  if (!srcCtx) return false;

  if (srcCtx.depth === 0) {
    return moveBlockWithinContainerAtPos(editor, fromPos, dropSlotIndex);
  }

  const topRanges = getTopLevelBlockRanges(state.doc);
  const clampedSlot = Math.max(0, Math.min(topRanges.length, dropSlotIndex));
  const insertOffset =
    clampedSlot < topRanges.length ? topRanges[clampedSlot].pos : state.doc.content.size;

  const cloned = state.schema.nodeFromJSON(srcCtx.target.node.toJSON());
  const tr = state.tr;
  tr.insert(insertOffset, cloned);

  const mappedFrom = tr.mapping.map(srcCtx.target.pos, 1);
  const mappedTo = tr.mapping.map(srcCtx.target.end, -1);
  if (mappedTo > mappedFrom) {
    if (srcCtx.ranges.length === 1) {
      const emptyPara = state.schema.nodes.paragraph?.createAndFill();
      if (emptyPara) {
        tr.replaceWith(mappedFrom, mappedTo, emptyPara);
      } else {
        tr.delete(mappedFrom, mappedTo);
      }
    } else {
      tr.delete(mappedFrom, mappedTo);
    }
  }

  try {
    const finalPos = Math.min(tr.mapping.map(insertOffset) + 1, tr.doc.content.size);
    const resolved = TextSelection.near(tr.doc.resolve(finalPos));
    tr.setSelection(resolved);
  } catch {
    // fallback
  }

  view.dispatch(tr.scrollIntoView());
  editor.commands.focus();
  return true;
}

/**
 * Lifts a nested block inside `toggleBody` out to immediately after its enclosing `toggle`.
 */
export function liftBlockOutOfToggleAtPos(editor: Editor | null, blockPos: number): boolean {
  if (!editor || editor.isDestroyed) return false;
  const ctx = resolveBlockContext(editor.state.doc, blockPos);
  if (!ctx || ctx.parentTogglePos === null) return false;
  const toggleCtx = resolveBlockContext(editor.state.doc, ctx.parentTogglePos);
  if (!toggleCtx) return false;

  if (toggleCtx.parentTogglePos !== null) {
    return moveBlockIntoToggleAtPos(
      editor,
      blockPos,
      toggleCtx.parentTogglePos,
      toggleCtx.siblingIndex + 1
    );
  }
  return moveBlockToTopLevelSlot(editor, blockPos, toggleCtx.siblingIndex + 1);
}

/**
 * Wraps any block at `blockPos` (top-level or inside a toggle) inside a new open `toggle`.
 */
export function wrapBlockInToggleAtPos(
  editor: Editor | null,
  blockPos: number,
  title: string = ''
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const { schema } = state;
  const ctx = resolveBlockContext(state.doc, blockPos);
  if (!ctx || ctx.target.node.type.name === 'toggle') return false;

  const toggleType = schema.nodes.toggle;
  const titleType = schema.nodes.toggleTitle;
  const bodyType = schema.nodes.toggleBody;
  if (!toggleType || !titleType || !bodyType) return false;

  const cloned = schema.nodeFromJSON(ctx.target.node.toJSON());
  const titleNode = title.trim()
    ? titleType.create(null, schema.text(title.trim()))
    : titleType.create();
  const bodyNode = bodyType.create(null, [cloned]);
  const toggleNode = toggleType.create({ open: true, title: title.trim() }, [titleNode, bodyNode]);

  const tr = state.tr.replaceWith(ctx.target.pos, ctx.target.end, toggleNode);
  try {
    tr.setSelection(TextSelection.create(tr.doc, Math.min(ctx.target.pos + 2, tr.doc.content.size)));
  } catch {
    // fallback
  }
  view.dispatch(tr.scrollIntoView());
  editor.commands.focus();
  return true;
}

export interface SelectedSiblingBlockRange {
  blockPositions: number[];
  firstPos: number;
  lastPos: number;
  count: number;
  hasToggle: boolean;
}

/**
 * Resolves contiguous sibling blocks overlapped by the user's current non-empty selection
 * when `anchorBlockPos` falls within the selection range. Returns `null` for single-block selections.
 */
export function resolveSelectedSiblingBlockRange(
  doc: PmNode,
  selection: { from: number; to: number; empty?: boolean } | null | undefined,
  anchorBlockPos: number
): SelectedSiblingBlockRange | null {
  if (!selection || selection.empty || selection.to <= selection.from) return null;
  const anchorCtx = resolveBlockContext(doc, anchorBlockPos);
  if (!anchorCtx) return null;

  const { from, to } = selection;
  const overlapped = anchorCtx.ranges.filter((r) => {
    if (!(to > r.pos && from < r.end)) return false;
    // Exclude trailing textblock if selection ends right at offset 0 of that block (0 chars highlighted)
    if (r.node.isTextblock && r.node.content.size > 0 && to === r.pos + 1 && from < r.pos) {
      return false;
    }
    // Exclude leading textblock if selection starts right after its last character (0 chars highlighted)
    if (r.node.isTextblock && r.node.content.size > 0 && from === r.end - 1 && to > r.end) {
      return false;
    }
    return true;
  });

  if (overlapped.length <= 1) return null;
  const includesAnchor = overlapped.some((r) => r.pos === anchorCtx.target.pos);
  if (!includesAnchor) return null;

  const firstIdx = overlapped[0].index;
  const lastIdx = overlapped[overlapped.length - 1].index;
  const contiguous = anchorCtx.ranges.slice(firstIdx, lastIdx + 1);
  if (contiguous.length <= 1) return null;

  return {
    blockPositions: contiguous.map((r) => r.pos),
    firstPos: contiguous[0].pos,
    lastPos: contiguous[contiguous.length - 1].pos,
    count: contiguous.length,
    hasToggle: contiguous.some((r) => r.node.type.name === 'toggle'),
  };
}

/**
 * Resolves contiguous sibling blocks overlapped by the user's current non-empty selection
 * inside their deepest shared container (`doc` or `toggleBody`). Works for both single- and multi-block selections.
 */
export function resolveSelectedSiblingBlockPositions(
  doc: PmNode,
  selection: { from: number; to: number; empty?: boolean } | null | undefined
): number[] {
  if (!selection || selection.empty || selection.to <= selection.from) return [];
  const { from, to } = selection;

  let $from;
  let $to;
  try {
    $from = doc.resolve(from);
    $to = doc.resolve(to);
  } catch {
    return [];
  }

  let containerNode: PmNode = doc;
  let contentStart = 0;
  const maxSharedDepth = Math.min($from.depth, $to.depth);
  for (let d = maxSharedDepth; d >= 0; d--) {
    const ancestor = $from.node(d);
    if ($to.node(d) === ancestor && (ancestor.type.name === 'doc' || ancestor.type.name === 'toggleBody')) {
      containerNode = ancestor;
      contentStart = d === 0 ? 0 : $from.start(d);
      break;
    }
  }

  const ranges: TopLevelBlockRange[] = [];
  let offset = 0;
  for (let i = 0; i < containerNode.childCount; i++) {
    const child = containerNode.child(i);
    const pos = contentStart + offset;
    const end = pos + child.nodeSize;
    ranges.push({ index: i, pos, end, node: child });
    offset += child.nodeSize;
  }

  const overlapped = ranges.filter((r) => {
    if (!(to > r.pos && from < r.end)) return false;
    if (r.node.isTextblock && r.node.content.size > 0 && to === r.pos + 1 && from < r.pos) {
      return false;
    }
    if (r.node.isTextblock && r.node.content.size > 0 && from === r.end - 1 && to > r.end) {
      return false;
    }
    return true;
  });

  if (overlapped.length === 0) return [];
  const firstIdx = overlapped[0].index;
  const lastIdx = overlapped[overlapped.length - 1].index;
  return ranges.slice(firstIdx, lastIdx + 1).map((r) => r.pos);
}

/**
 * Wraps a contiguous list of sibling blocks (selected together) into a single new open `toggle`.
 */
export function wrapBlockRangeInToggleAtPositions(
  editor: Editor | null,
  blockPositions: number[],
  title: string = ''
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const uniqueSorted = Array.from(new Set(blockPositions)).sort((a, b) => a - b);
  if (uniqueSorted.length === 0) return false;
  if (uniqueSorted.length === 1) {
    return wrapBlockInToggleAtPos(editor, uniqueSorted[0], title);
  }

  const { state, view } = editor;
  const { schema } = state;
  const firstCtx = resolveBlockContext(state.doc, uniqueSorted[0]);
  const lastCtx = resolveBlockContext(state.doc, uniqueSorted[uniqueSorted.length - 1]);
  if (!firstCtx || !lastCtx) return false;
  if (
    firstCtx.contentStart !== lastCtx.contentStart ||
    firstCtx.siblingIndex > lastCtx.siblingIndex
  ) {
    return false;
  }

  const toggleType = schema.nodes.toggle;
  const titleType = schema.nodes.toggleTitle;
  const bodyType = schema.nodes.toggleBody;
  if (!toggleType || !titleType || !bodyType) return false;

  const selectedRanges = firstCtx.ranges.slice(firstCtx.siblingIndex, lastCtx.siblingIndex + 1);
  if (selectedRanges.length === 0) return false;

  const clonedChildren = selectedRanges.map((r) => schema.nodeFromJSON(r.node.toJSON()));
  const trimmedTitle = title.trim();
  const titleNode = trimmedTitle
    ? titleType.create(null, schema.text(trimmedTitle))
    : titleType.create();
  const bodyNode = bodyType.create(null, clonedChildren);
  const toggleNode = toggleType.create({ open: true, title: trimmedTitle }, [titleNode, bodyNode]);

  const tr = state.tr.replaceWith(firstCtx.target.pos, lastCtx.target.end, toggleNode);
  try {
    tr.setSelection(
      TextSelection.create(tr.doc, Math.min(firstCtx.target.pos + 2, tr.doc.content.size))
    );
  } catch {
    // fallback
  }
  view.dispatch(tr.scrollIntoView());
  editor.commands.focus();
  return true;
}

function splitFirstInlineAtHardBreak(
  node: PmNode,
  schema: Schema
): { titleContent: Fragment; titleText: string; remainderParagraph: PmNode | null } {
  const before: PmNode[] = [];
  const after: PmNode[] = [];
  let seenBreak = false;

  node.content.forEach((child) => {
    if (!seenBreak && child.type.name === 'hardBreak') {
      seenBreak = true;
      return;
    }
    if (seenBreak) {
      after.push(child);
    } else {
      before.push(child);
    }
  });

  const titleContent = Fragment.fromArray(before);
  const titleText = titleContent.textBetween(0, titleContent.size, ' ').trim();
  if (!seenBreak) {
    return { titleContent, titleText, remainderParagraph: null };
  }
  const paraType = schema.nodes.paragraph;
  const hasRemainder =
    after.some((n) => n.type.name !== 'hardBreak' && (n.text?.trim() || !n.isText)) ||
    after.length > 0;
  const remainderParagraph =
    paraType && hasRemainder ? paraType.create(null, Fragment.fromArray(after)) : null;
  return { titleContent, titleText, remainderParagraph };
}

/**
 * Wraps the selected sibling block(s) into a new open `toggle`, turning the first highlighted
 * line (first block, or text before the first `hardBreak` in a single multi-line paragraph)
 * into the toggle title and preserving inline marks (bold, colors, highlights, links, etc.).
 */
export function wrapBlockRangeInToggleFirstLineAsTitle(
  editor: Editor | null,
  blockPositions: number[]
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const uniqueSorted = Array.from(new Set(blockPositions)).sort((a, b) => a - b);
  if (uniqueSorted.length === 0) return false;

  const { state, view } = editor;
  const { schema } = state;
  const firstCtx = resolveBlockContext(state.doc, uniqueSorted[0]);
  const lastCtx = resolveBlockContext(state.doc, uniqueSorted[uniqueSorted.length - 1]);
  if (!firstCtx || !lastCtx) return false;
  if (
    firstCtx.contentStart !== lastCtx.contentStart ||
    firstCtx.siblingIndex > lastCtx.siblingIndex
  ) {
    return false;
  }

  const toggleType = schema.nodes.toggle;
  const titleType = schema.nodes.toggleTitle;
  const bodyType = schema.nodes.toggleBody;
  if (!toggleType || !titleType || !bodyType) return false;

  const selectedRanges = firstCtx.ranges.slice(firstCtx.siblingIndex, lastCtx.siblingIndex + 1);
  if (selectedRanges.length === 0) return false;

  const firstNode = selectedRanges[0].node;
  if (selectedRanges.length === 1 && firstNode.type.name === 'toggle') {
    return false;
  }

  let titleContent: Fragment = Fragment.empty;
  let titleText = '';
  const bodyChildren: PmNode[] = [];

  if (firstNode.type.name === 'paragraph' || firstNode.type.name === 'heading') {
    const split = splitFirstInlineAtHardBreak(firstNode, schema);
    titleContent = split.titleContent;
    titleText = split.titleText;
    if (split.remainderParagraph) {
      bodyChildren.push(split.remainderParagraph);
    }
  } else {
    const extracted = extractPrimaryInlineOrBlocks(firstNode, schema);
    titleContent = extracted.inlineContent;
    titleText = extracted.inlineContent.textBetween(0, extracted.inlineContent.size, ' ').trim();
    if (extracted.bodyBlocks.length > 1) {
      for (const b of extracted.bodyBlocks.slice(1)) {
        bodyChildren.push(schema.nodeFromJSON(b.toJSON()));
      }
    }
  }

  for (const r of selectedRanges.slice(1)) {
    bodyChildren.push(schema.nodeFromJSON(r.node.toJSON()));
  }

  if (bodyChildren.length === 0) {
    const emptyPara = schema.nodes.paragraph?.create();
    if (!emptyPara) return false;
    bodyChildren.push(emptyPara);
  }

  let titleNode: PmNode;
  try {
    titleNode = titleType.create(null, titleContent);
  } catch {
    titleNode = titleText
      ? titleType.create(null, schema.text(titleText))
      : titleType.create();
  }

  const bodyNode = bodyType.create(null, bodyChildren);
  const toggleNode = toggleType.create({ open: true, title: titleText }, [titleNode, bodyNode]);

  const tr = state.tr.replaceWith(firstCtx.target.pos, lastCtx.target.end, toggleNode);
  try {
    const bodyCursorPos = Math.min(
      firstCtx.target.pos + 1 + titleNode.nodeSize + 1,
      tr.doc.content.size
    );
    tr.setSelection(TextSelection.near(tr.doc.resolve(bodyCursorPos)));
  } catch {
    // fallback
  }
  view.dispatch(tr.scrollIntoView());
  editor.commands.focus();
  return true;
}

export function wrapTopLevelBlockInToggle(
  editor: Editor | null,
  blockIndex: number,
  title: string = ''
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const target = getTopLevelBlockRanges(editor.state.doc)[blockIndex];
  if (!target) return false;
  return wrapBlockInToggleAtPos(editor, target.pos, title);
}

export function duplicateBlockAtPos(editor: Editor | null, blockPos: number): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const ctx = resolveBlockContext(state.doc, blockPos);
  if (!ctx) return false;

  const cloned = state.schema.nodeFromJSON(ctx.target.node.toJSON());
  const tr = state.tr.insert(ctx.target.end, cloned);
  try {
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(ctx.target.end + 1, tr.doc.content.size))));
  } catch {
    // ignore
  }
  view.dispatch(tr.scrollIntoView());
  return true;
}

export function duplicateTopLevelBlock(editor: Editor | null, blockIndex: number): boolean {
  if (!editor || editor.isDestroyed) return false;
  const target = getTopLevelBlockRanges(editor.state.doc)[blockIndex];
  if (!target) return false;
  return duplicateBlockAtPos(editor, target.pos);
}

export function deleteBlockAtPos(editor: Editor | null, blockPos: number): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const ctx = resolveBlockContext(state.doc, blockPos);
  if (!ctx) return false;

  const tr = state.tr;
  if (ctx.ranges.length === 1) {
    const emptyPara = state.schema.nodes.paragraph?.createAndFill();
    if (!emptyPara) return false;
    tr.replaceWith(ctx.target.pos, ctx.target.end, emptyPara);
  } else {
    tr.delete(ctx.target.pos, ctx.target.end);
  }
  view.dispatch(tr);
  editor.commands.focus();
  return true;
}

export function deleteBlockRangeAtPositions(
  editor: Editor | null,
  blockPositions: number[]
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const uniqueSorted = Array.from(new Set(blockPositions)).sort((a, b) => a - b);
  if (uniqueSorted.length === 0) return false;
  if (uniqueSorted.length === 1) {
    return deleteBlockAtPos(editor, uniqueSorted[0]);
  }

  const { state, view } = editor;
  const firstCtx = resolveBlockContext(state.doc, uniqueSorted[0]);
  const lastCtx = resolveBlockContext(state.doc, uniqueSorted[uniqueSorted.length - 1]);
  if (!firstCtx || !lastCtx) return false;
  if (
    firstCtx.contentStart !== lastCtx.contentStart ||
    firstCtx.siblingIndex > lastCtx.siblingIndex
  ) {
    return false;
  }

  const removesEntireContainer =
    firstCtx.siblingIndex === 0 && lastCtx.siblingIndex === firstCtx.ranges.length - 1;
  const tr = state.tr;
  if (removesEntireContainer) {
    const emptyPara = state.schema.nodes.paragraph?.createAndFill();
    if (!emptyPara) return false;
    tr.replaceWith(firstCtx.target.pos, lastCtx.target.end, emptyPara);
  } else {
    tr.delete(firstCtx.target.pos, lastCtx.target.end);
  }
  view.dispatch(tr);
  editor.commands.focus();
  return true;
}

export function deleteTopLevelBlock(editor: Editor | null, blockIndex: number): boolean {
  if (!editor || editor.isDestroyed) return false;
  const target = getTopLevelBlockRanges(editor.state.doc)[blockIndex];
  if (!target) return false;
  return deleteBlockAtPos(editor, target.pos);
}

export function insertParagraphAfterBlockAtPos(
  editor: Editor | null,
  blockPos: number,
  options?: { openSlash?: boolean }
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const ctx = resolveBlockContext(state.doc, blockPos);
  const paraType = state.schema.nodes.paragraph;
  if (!paraType) return false;

  // If inserting after a collapsed toggle's child wouldn't happen since it's hidden;
  // for an open or closed toggle itself, target.end inserts right after the toggle.
  // For any child inside toggleBody, target.end inserts a new sibling line right inside toggleBody!
  const insertPos = ctx ? ctx.target.end : state.doc.content.size;
  const newPara = paraType.createAndFill();
  if (!newPara) return false;

  const tr = state.tr.insert(insertPos, newPara);
  const cursorPos = Math.min(insertPos + 1, tr.doc.content.size);
  tr.setSelection(TextSelection.create(tr.doc, cursorPos));
  view.dispatch(tr.scrollIntoView());
  editor.commands.focus();

  if (options?.openSlash) {
    setTimeout(() => {
      if (!editor.isDestroyed) {
        editor.chain().focus().insertContent('/').run();
      }
    }, 10);
  }
  return true;
}

export function insertParagraphAfterBlock(
  editor: Editor | null,
  blockIndex: number,
  options?: { openSlash?: boolean }
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const target = getTopLevelBlockRanges(editor.state.doc)[blockIndex];
  return insertParagraphAfterBlockAtPos(editor, target ? target.pos : editor.state.doc.content.size, options);
}

function extractPrimaryInlineOrBlocks(
  node: PmNode,
  schema: Schema
): { inlineContent: Fragment; bodyBlocks: PmNode[] } {
  const emptyPara = schema.nodes.paragraph.create();
  if (node.type.name === 'paragraph' || node.type.name === 'heading') {
    return { inlineContent: node.content, bodyBlocks: [schema.nodes.paragraph.create(null, node.content)] };
  }
  if (node.type.name === 'toggle') {
    const titleNode = node.firstChild;
    const bodyNode = node.childCount > 1 ? node.child(1) : null;
    const blocks: PmNode[] = [];
    if (bodyNode) {
      bodyNode.forEach((b) => blocks.push(b));
    }
    const inline = titleNode ? titleNode.content : emptyPara.content;
    return {
      inlineContent: inline,
      bodyBlocks: blocks.length > 0 ? blocks : [schema.nodes.paragraph.create(null, inline)],
    };
  }
  if (node.type.name === 'bulletList' || node.type.name === 'orderedList' || node.type.name === 'taskList') {
    const firstItem = node.firstChild;
    const firstPara = firstItem?.firstChild;
    const inline = firstPara?.isTextblock ? firstPara.content : emptyPara.content;
    const blocks: PmNode[] = [];
    node.forEach((li) => {
      li.forEach((child) => {
        if (child.isBlock && child.type.name !== node.type.name) blocks.push(child);
      });
    });
    return { inlineContent: inline, bodyBlocks: blocks.length > 0 ? blocks : [emptyPara] };
  }
  // Container blocks: blockquote, scholarlyQuote, callout
  const firstChild = node.firstChild;
  const fallbackTxt = node.textContent
    ? schema.nodes.paragraph.create(null, schema.text(node.textContent)).content
    : emptyPara.content;
  const inline = firstChild?.isTextblock ? firstChild.content : fallbackTxt;
  const blocks: PmNode[] = [];
  node.forEach((c) => blocks.push(c));
  return {
    inlineContent: inline,
    bodyBlocks: blocks.length > 0 ? blocks : [schema.nodes.paragraph.create(null, inline)],
  };
}

/**
 * Converts ANY block at `blockPos` (top-level or nested inside `toggleBody`) cleanly between
 * standard & scholarly Notion-like block types while preserving text & inline marks.
 */
export function turnBlockIntoAtPos(
  editor: Editor | null,
  blockPos: number,
  target: BlockTurnTarget
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const { schema } = state;
  const ctx = resolveBlockContext(state.doc, blockPos);
  if (!ctx || !isTextConvertibleBlock(ctx.target.node.type.name)) return false;
  const src = ctx.target;

  const { inlineContent, bodyBlocks } = extractPrimaryInlineOrBlocks(src.node, schema);
  let replacement: PmNode | null = null;

  switch (target) {
    case 'paragraph':
      replacement = schema.nodes.paragraph?.create(null, inlineContent) || null;
      break;
    case 'heading1':
      replacement = schema.nodes.heading?.create({ level: 1 }, inlineContent) || null;
      break;
    case 'heading2':
      replacement = schema.nodes.heading?.create({ level: 2 }, inlineContent) || null;
      break;
    case 'heading3':
      replacement = schema.nodes.heading?.create({ level: 3 }, inlineContent) || null;
      break;
    case 'blockquote':
      replacement =
        schema.nodes.blockquote?.createAndFill(
          null,
          bodyBlocks[0]?.type.name === 'paragraph'
            ? bodyBlocks
            : schema.nodes.paragraph.create(null, inlineContent)
        ) || null;
      break;
    case 'scholarlyQuote':
      replacement =
        schema.nodes.scholarlyQuote?.createAndFill(
          { source: '' },
          schema.nodes.paragraph.create(null, inlineContent)
        ) || null;
      break;
    case 'callout_benefit':
    case 'callout_alert':
    case 'callout_quote': {
      const cType =
        target === 'callout_alert' ? 'alert' : target === 'callout_quote' ? 'quote' : 'benefit';
      replacement =
        schema.nodes.callout?.createAndFill(
          { type: cType },
          bodyBlocks.length > 0 ? bodyBlocks : schema.nodes.paragraph.create(null, inlineContent)
        ) || null;
      break;
    }
    case 'bulletList': {
      const item = schema.nodes.listItem?.createAndFill(
        null,
        schema.nodes.paragraph.create(null, inlineContent)
      );
      replacement = item ? schema.nodes.bulletList?.createAndFill(null, item) || null : null;
      break;
    }
    case 'orderedList': {
      const item = schema.nodes.listItem?.createAndFill(
        null,
        schema.nodes.paragraph.create(null, inlineContent)
      );
      replacement = item ? schema.nodes.orderedList?.createAndFill(null, item) || null : null;
      break;
    }
    case 'taskList': {
      const item = schema.nodes.taskItem?.createAndFill(
        { checked: false },
        schema.nodes.paragraph.create(null, inlineContent)
      );
      replacement = item ? schema.nodes.taskList?.createAndFill(null, item) || null : null;
      break;
    }
    case 'toggle': {
      const titleNode = schema.nodes.toggleTitle?.create(null, inlineContent);
      const bodyNode = schema.nodes.toggleBody?.createAndFill(null, schema.nodes.paragraph.create());
      if (titleNode && bodyNode) {
        replacement =
          schema.nodes.toggle?.create(
            { open: true, title: src.node.textContent || '' },
            [titleNode, bodyNode]
          ) || null;
      }
      break;
    }
  }

  if (!replacement) return false;

  const tr = state.tr.replaceWith(src.pos, src.end, replacement);
  try {
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(src.pos + 2, tr.doc.content.size))));
  } catch {
    // ignore
  }
  view.dispatch(tr.scrollIntoView());
  editor.commands.focus();
  return true;
}

export function turnTopLevelBlockInto(
  editor: Editor | null,
  blockIndex: number,
  target: BlockTurnTarget
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const targetRange = getTopLevelBlockRanges(editor.state.doc)[blockIndex];
  if (!targetRange) return false;
  return turnBlockIntoAtPos(editor, targetRange.pos, target);
}

/**
 * Selects a ProseMirror block cleanly (via NodeSelection when selectable, otherwise TextSelection
 * across the block's inline range) so Ctrl+C immediately copies the entire toggle/block cleanly.
 */
export function selectBlockAtPos(editor: Editor | null, blockPos: number): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const node = state.doc.nodeAt(blockPos);
  if (!node) return false;

  try {
    if (NodeSelection.isSelectable(node)) {
      const tr = state.tr.setSelection(NodeSelection.create(state.doc, blockPos));
      view.dispatch(tr);
      view.focus();
      return true;
    }
  } catch {
    // Fall back to full text selection across block boundaries
  }

  try {
    const from = Math.min(state.doc.content.size, blockPos + 1);
    const to = Math.max(from, Math.min(state.doc.content.size, blockPos + node.nodeSize - 1));
    const tr = state.tr.setSelection(TextSelection.create(state.doc, from, to));
    view.dispatch(tr);
    view.focus();
    return true;
  } catch {
    return false;
  }
}

/**
 * Serializes a ProseMirror node (e.g. a full `toggle` with its nested `toggleBody`) into both
 * rich ProseMirror HTML (preserving attributes like `data-toggle-id`) and plain text on the clipboard.
 */
export async function copyBlockNodeToClipboard(
  editor: Editor | null,
  node: PmNode | null | undefined,
  fallbackPlainText: string
): Promise<boolean> {
  if (!editor || editor.isDestroyed || !node) return false;
  const plain = (fallbackPlainText || node.textContent || '').trim();
  let html = '';

  try {
    if (typeof document !== 'undefined') {
      const container = document.createElement('div');
      const domNode = DOMSerializer.fromSchema(editor.schema).serializeNode(node);
      container.appendChild(domNode);
      html = container.innerHTML;
    }
  } catch {
    html = '';
  }

  try {
    if (
      html &&
      typeof ClipboardItem !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      navigator.clipboard?.write
    ) {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain || node.textContent || ''], { type: 'text/plain' }),
        }),
      ]);
      return true;
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(plain || node.textContent || '');
      return true;
    }
  } catch {
    // Fallback below
  }

  if (typeof document !== 'undefined') {
    const ta = document.createElement('textarea');
    ta.value = plain || node.textContent || '';
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      return document.execCommand('copy');
    } finally {
      document.body.removeChild(ta);
    }
  }
  return false;
}

/**
 * Inserts a citation (`masalaLink` chip or live `sectionTransclusion`) inside a toggle's `toggleBody`
 * referencing its matched toggle in another Masala (`targetToggleId` survives edits in either toggle).
 */
export function insertCitationInsideToggleBody(
  editor: Editor | null,
  togglePos: number,
  match: {
    masalaId: string;
    masalaTitle: string;
    toggleId?: string;
    toggleTitle: string;
  },
  mode: 'link' | 'transclusion' = 'link'
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const toggleNode = editor.state.doc.nodeAt(togglePos);
  if (!toggleNode || toggleNode.type.name !== 'toggle' || toggleNode.childCount < 2) {
    return false;
  }

  const titleNode = toggleNode.firstChild;
  const bodyNode = toggleNode.child(1);
  if (!titleNode || !bodyNode || bodyNode.type.name !== 'toggleBody') {
    return false;
  }

  const bodyStart = togglePos + 1 + titleNode.nodeSize;
  const bodyEndContentPos = bodyStart + bodyNode.nodeSize - 1;

  if (mode === 'transclusion') {
    return editor
      .chain()
      .focus()
      .insertContentAt(bodyEndContentPos, {
        type: 'sectionTransclusion',
        attrs: {
          masalaId: match.masalaId,
          masalaTitle: match.masalaTitle,
          sectionTitle: match.toggleTitle,
          targetToggleId: match.toggleId || '',
          collapsed: false,
        },
      })
      .run();
  }

  return editor
    .chain()
    .focus()
    .insertContentAt(bodyEndContentPos, {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'انظر نظيره في: ' },
        {
          type: 'masalaLink',
          attrs: {
            masalaId: match.masalaId,
            title: match.masalaTitle,
            targetKind: 'section',
            targetLabel: match.toggleTitle,
            targetBlockText: match.toggleTitle,
            targetToggleId: match.toggleId || '',
          },
        },
        { type: 'text', text: ' ' },
      ],
    })
    .run();
}
