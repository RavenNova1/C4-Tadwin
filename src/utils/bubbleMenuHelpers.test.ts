import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBubbleMenuPosition,
  shouldShowSelectionBubble,
} from './bubbleMenuHelpers';

describe('computeBubbleMenuPosition', () => {
  const menuSize = { width: 380, height: 42 };
  const viewport = { width: 1440, height: 900, padding: 12, topSafeMargin: 116, gap: 10 };

  it('places the bar centered above a normal mid-page selection', () => {
    const pos = computeBubbleMenuPosition(
      { top: 360, bottom: 386, left: 600, right: 800, width: 200, height: 26 },
      menuSize,
      viewport
    );
    assert.equal(pos.placement, 'top');
    assert.equal(pos.top, 360 - 42 - 10);
    assert.equal(pos.left, 700 - 190);
    assert.equal(pos.caretOffsetX, 190);
  });

  it('flips below the selection when above placement would collide with top sticky toolbar', () => {
    const pos = computeBubbleMenuPosition(
      { top: 130, bottom: 154, left: 600, right: 760, width: 160, height: 24 },
      menuSize,
      viewport
    );
    assert.equal(pos.placement, 'bottom');
    assert.equal(pos.top, 154 + 10);
  });

  it('clamps horizontally near the left edge and keeps the caret aimed at the selection', () => {
    const pos = computeBubbleMenuPosition(
      { top: 400, bottom: 424, left: 20, right: 100, width: 80, height: 24 },
      menuSize,
      viewport
    );
    assert.equal(pos.left, 12);
    // Selection center is 60; bubble starts at 12 => caretOffsetX = 48
    assert.equal(pos.caretOffsetX, 48);
  });

  it('clamps horizontally near the right edge and keeps the caret within safe bounds', () => {
    const pos = computeBubbleMenuPosition(
      { top: 400, bottom: 424, left: 1390, right: 1430, width: 40, height: 24 },
      menuSize,
      viewport
    );
    assert.equal(pos.left, 1440 - 380 - 12);
    assert.ok(pos.caretOffsetX <= 380 - 20);
    assert.ok(pos.caretOffsetX >= 300);
  });
});

describe('shouldShowSelectionBubble', () => {
  const valid = {
    hasEditor: true,
    isEditable: true,
    isSuppressed: false,
    isDragging: false,
    isEmpty: false,
    isNodeSelection: false,
    isActiveInFormInput: false,
    selectedTextLength: 8,
  };

  it('returns true for a valid editable non-empty text selection', () => {
    assert.equal(shouldShowSelectionBubble(valid), true);
  });

  it('suppresses when dragging, empty, node selection, suppressed, or inside form input', () => {
    assert.equal(shouldShowSelectionBubble({ ...valid, isDragging: true }), false);
    assert.equal(shouldShowSelectionBubble({ ...valid, isEmpty: true }), false);
    assert.equal(shouldShowSelectionBubble({ ...valid, isNodeSelection: true }), false);
    assert.equal(shouldShowSelectionBubble({ ...valid, isSuppressed: true }), false);
    assert.equal(shouldShowSelectionBubble({ ...valid, isActiveInFormInput: true }), false);
    assert.equal(shouldShowSelectionBubble({ ...valid, selectedTextLength: 0 }), false);
  });
});
