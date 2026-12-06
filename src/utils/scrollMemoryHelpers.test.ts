import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SCROLL_MEMORY_ENTRIES,
  getRememberedScrollTop,
  sanitizeScrollMemoryMap,
  updateScrollMemoryEntry,
} from './scrollMemoryHelpers';

describe('Persisted Per-Masala Scroll Memory Helpers', () => {
  it('stores positive scroll positions, removes near-top (<=2px), and clamps bounds', () => {
    let map = sanitizeScrollMemoryMap(null);
    map = updateScrollMemoryEntry(map, 'm1', 420.6, 1000);
    assert.equal(getRememberedScrollTop(map, 'm1'), 421);

    map = updateScrollMemoryEntry(map, 'm2', 85, 2000);
    assert.equal(getRememberedScrollTop(map, 'm2'), 85);

    // Returning to top cleans up stale entry cleanly
    map = updateScrollMemoryEntry(map, 'm1', 1, 3000);
    assert.equal(getRememberedScrollTop(map, 'm1'), 0);
    assert.equal('m1' in map, false);
  });

  it('evicts oldest entries beyond MAX_SCROLL_MEMORY_ENTRIES deterministically', () => {
    let map = {};
    for (let i = 0; i < MAX_SCROLL_MEMORY_ENTRIES + 15; i += 1) {
      map = updateScrollMemoryEntry(map, `m_${i}`, 100 + i, 1000 + i);
    }
    assert.equal(Object.keys(map).length, MAX_SCROLL_MEMORY_ENTRIES);
    assert.equal(getRememberedScrollTop(map, 'm_0'), 0);
    assert.equal(getRememberedScrollTop(map, `m_${MAX_SCROLL_MEMORY_ENTRIES + 14}`), 100 + MAX_SCROLL_MEMORY_ENTRIES + 14);
  });
});
