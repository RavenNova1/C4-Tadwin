import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getEdgeBookmarkContrast,
  getEdgeBookmarkDarkerBorder,
  normalizeEdgeBookmark,
  normalizeEdgeBookmarkColor,
  resolveEdgeBookmarkPositions,
} from './edgeBookmarkHelpers';

test('normalizeEdgeBookmarkColor expands 3-digit hex and rejects invalid inputs', () => {
  assert.equal(normalizeEdgeBookmarkColor('#f0a'), '#FF00AA');
  assert.equal(normalizeEdgeBookmarkColor(' #c94a4a '), '#C94A4A');
  assert.equal(normalizeEdgeBookmarkColor('red'), null);
  assert.equal(normalizeEdgeBookmarkColor('javascript:alert(1)'), null);
});

test('normalizeEdgeBookmark trims label, defaults side to left, and preserves right side', () => {
  const b1 = normalizeEdgeBookmark({ color: '#C94A4A', label: '  important \n now  ' });
  assert.deepEqual(b1, { color: '#C94A4A', label: 'important now', side: 'left' });

  const b2 = normalizeEdgeBookmark({ color: '#46769b', side: 'right' });
  assert.deepEqual(b2, { color: '#46769B', side: 'right' });

  assert.equal(normalizeEdgeBookmark({ label: 'no color' }), null);
});

test('getEdgeBookmarkContrast and darker border pick readable foreground inks', () => {
  assert.equal(getEdgeBookmarkContrast('#C94A4A'), '#FFFBF4');
  assert.equal(getEdgeBookmarkContrast('#202020'), '#FFFBF4');
  assert.equal(getEdgeBookmarkContrast('#FFF2A6'), '#2A2118');
  assert.match(getEdgeBookmarkDarkerBorder('#C94A4A'), /^#[0-9A-F]{6}$/);
});

test('resolveEdgeBookmarkPositions separates overlapping tabs on the same side only', () => {
  const resolved = resolveEdgeBookmarkPositions(
    [
      { pos: 10, side: 'left', desiredTopPx: 100 },
      { pos: 20, side: 'left', desiredTopPx: 110 },
      { pos: 30, side: 'right', desiredTopPx: 105 },
    ],
    4,
    28
  );

  assert.equal(resolved.get(10), 100);
  assert.equal(resolved.get(20), 132); // pushed cleanly below tab 10 (100 + 28 + 4)
  assert.equal(resolved.get(30), 105); // opposite side untouched
});
