export interface SelectionRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

export interface BubbleMenuSize {
  width: number;
  height: number;
}

export interface BubbleViewport {
  width: number;
  height: number;
  padding?: number;
  topSafeMargin?: number;
  gap?: number;
}

export interface BubbleMenuPosition {
  top: number;
  left: number;
  placement: 'top' | 'bottom';
  caretOffsetX: number;
}

/**
 * Pure geometry calculator for the floating text-selection formatting bar.
 * Centers horizontally over the selection, clamps cleanly inside the viewport,
 * flips below the selection if placing above would collide with the sticky top bar,
 * and computes an accurate caret offset pointing directly at the selection center.
 */
export function computeBubbleMenuPosition(
  selectionRect: SelectionRect,
  menuSize: BubbleMenuSize,
  viewport: BubbleViewport
): BubbleMenuPosition {
  const padding = viewport.padding ?? 12;
  const topSafeMargin = viewport.topSafeMargin ?? 116;
  const gap = viewport.gap ?? 10;

  const selectionCenterX =
    selectionRect.left + Math.max(0, selectionRect.width) / 2;

  const maxLeft = Math.max(padding, viewport.width - menuSize.width - padding);
  const rawLeft = selectionCenterX - menuSize.width / 2;
  const left = Math.round(Math.max(padding, Math.min(rawLeft, maxLeft)));

  const caretInset = Math.min(20, Math.floor(menuSize.width / 4));
  const rawCaretX = selectionCenterX - left;
  const caretOffsetX = Math.round(
    Math.max(caretInset, Math.min(rawCaretX, menuSize.width - caretInset))
  );

  const aboveTop = selectionRect.top - menuSize.height - gap;
  const belowTop = selectionRect.bottom + gap;
  const maxTop = Math.max(padding, viewport.height - menuSize.height - padding);

  let placement: 'top' | 'bottom' = 'top';
  let top = aboveTop;

  if (aboveTop < topSafeMargin) {
    // Flip below selection when near the sticky header/toolbar
    if (belowTop + menuSize.height + padding <= viewport.height || belowTop > aboveTop) {
      placement = 'bottom';
      top = Math.min(belowTop, maxTop);
    } else {
      placement = 'top';
      top = Math.max(padding, aboveTop);
    }
  } else {
    top = Math.min(aboveTop, maxTop);
  }

  return {
    top: Math.round(top),
    left,
    placement,
    caretOffsetX,
  };
}

export interface BubbleVisibilityInput {
  hasEditor: boolean;
  isEditable: boolean;
  isSuppressed: boolean;
  isDragging: boolean;
  isEmpty: boolean;
  isNodeSelection: boolean;
  isActiveInFormInput: boolean;
  selectedTextLength: number;
}

/**
 * Pure guard deciding whether the floating selection bar should be rendered.
 */
export function shouldShowSelectionBubble(input: BubbleVisibilityInput): boolean {
  if (!input.hasEditor) return false;
  if (!input.isEditable) return false;
  if (input.isSuppressed) return false;
  if (input.isDragging) return false;
  if (input.isEmpty) return false;
  if (input.isNodeSelection) return false;
  if (input.isActiveInFormInput) return false;
  if (input.selectedTextLength <= 0) return false;
  return true;
}
