import test from 'node:test';
import assert from 'node:assert/strict';
import {
  openOrFocusTab,
  closeTab,
  closeOtherTabs,
  togglePinTab,
  pruneInvalidTabs,
  serializeOpenTabs,
  deserializeOpenTabs,
  clampSplitRatio,
  resolveSecondaryMasalaId,
  swapSplitPanes,
  moveTabByDelta,
  reorderOpenTab,
  pushClosedTab,
  popValidClosedTab,
  recordMasalaNavigation,
  stepMasalaNavigation,
} from './tabsSplitHelpers';

test('openOrFocusTab adds new tabs without duplicates', () => {
  let tabs = openOrFocusTab([], 'm1');
  tabs = openOrFocusTab(tabs, 'm2');
  tabs = openOrFocusTab(tabs, 'm1');
  assert.deepEqual(tabs, [
    { masalaId: 'm1', pinned: false },
    { masalaId: 'm2', pinned: false },
  ]);
});

test('togglePinTab pins and moves tab to start, and closeOtherTabs preserves pinned tabs', () => {
  let tabs = [
    { masalaId: 'm1', pinned: false },
    { masalaId: 'm2', pinned: false },
    { masalaId: 'm3', pinned: false },
  ];
  tabs = togglePinTab(tabs, 'm2');
  assert.equal(tabs[0].masalaId, 'm2');
  assert.equal(tabs[0].pinned, true);

  const kept = closeOtherTabs(tabs, 'm3');
  assert.deepEqual(
    kept.map((t) => t.masalaId),
    ['m2', 'm3']
  );
});

test('closeTab selects adjacent tab when closing active tab', () => {
  const tabs = [
    { masalaId: 'm1', pinned: false },
    { masalaId: 'm2', pinned: false },
    { masalaId: 'm3', pinned: false },
  ];
  const res = closeTab(tabs, 'm2', 'm2');
  assert.deepEqual(
    res.tabs.map((t) => t.masalaId),
    ['m1', 'm3']
  );
  assert.equal(res.nextActiveId, 'm3');
});

test('pruneInvalidTabs removes deleted or archived IDs and serialization round-trips safely', () => {
  const raw = serializeOpenTabs([
    { masalaId: 'm1', pinned: true },
    { masalaId: 'm-archived', pinned: false },
  ]);
  const parsed = deserializeOpenTabs(raw);
  const pruned = pruneInvalidTabs(parsed, new Set(['m1']));
  assert.deepEqual(pruned, [{ masalaId: 'm1', pinned: true }]);
  assert.deepEqual(deserializeOpenTabs('invalid json'), []);
});

test('split view helpers clamp ratio, pick distinct secondary ID, and swap panes cleanly', () => {
  assert.equal(clampSplitRatio(10), 25);
  assert.equal(clampSplitRatio(90), 75);
  assert.equal(clampSplitRatio(52.44), 52.4);

  assert.equal(resolveSecondaryMasalaId(['m1', 'm2', 'm3'], 'm1', 'm1'), 'm2');
  assert.equal(resolveSecondaryMasalaId(['m1', 'm2', 'm3'], 'm1', 'm3'), 'm3');
  assert.deepEqual(swapSplitPanes('m1', 'm2'), { primaryId: 'm2', secondaryId: 'm1' });
});

test('moveTabByDelta and reorderOpenTab reorder left/right while protecting pinned tabs', () => {
  const initial = [
    { masalaId: 'p1', pinned: true },
    { masalaId: 'u1', pinned: false },
    { masalaId: 'u2', pinned: false },
    { masalaId: 'u3', pinned: false },
  ];

  // Unpinned tab cannot move left past pinned boundary
  assert.deepEqual(
    moveTabByDelta(initial, 'u1', -1).map((t) => t.masalaId),
    ['p1', 'u1', 'u2', 'u3']
  );

  // Move u1 right -> ['p1', 'u2', 'u1', 'u3']
  const movedRight = moveTabByDelta(initial, 'u1', 1);
  assert.deepEqual(
    movedRight.map((t) => t.masalaId),
    ['p1', 'u2', 'u1', 'u3']
  );

  // Drag u3 before u1
  const reordered = reorderOpenTab(movedRight, 'u3', 'u1', 'before');
  assert.deepEqual(
    reordered.map((t) => t.masalaId),
    ['p1', 'u2', 'u3', 'u1']
  );
});

test('pushClosedTab and popValidClosedTab reopen closed tabs at original slot skipping deleted IDs', () => {
  const valid = new Set(['m1', 'm2', 'm3']);
  let stack = pushClosedTab([], { masalaId: 'm2', index: 1, pinned: false, closedAt: 100 });
  stack = pushClosedTab(stack, { masalaId: 'deleted_m', index: 2, pinned: false, closedAt: 200 });

  const open = [
    { masalaId: 'm1', pinned: false },
    { masalaId: 'm3', pinned: false },
  ];
  const res = popValidClosedTab(stack, open, valid);
  assert.equal(res.reopened?.masalaId, 'm2');
  assert.deepEqual(
    res.tabs.map((t) => t.masalaId),
    ['m1', 'm2', 'm3']
  );
  assert.equal(res.restStack.length, 0);
});

test('recordMasalaNavigation and stepMasalaNavigation support Esc/Mouse Back and Forward history', () => {
  const valid = new Set(['m1', 'm2', 'm3']);
  let hist = { backStack: [] as string[], forwardStack: [] as string[] };
  hist = recordMasalaNavigation(hist, 'm1', 'm2');
  hist = recordMasalaNavigation(hist, 'm2', 'm3');

  const back1 = stepMasalaNavigation(hist, 'm3', 'back', valid);
  assert.equal(back1.targetId, 'm2');

  const back2 = stepMasalaNavigation(back1.history, 'm2', 'back', valid);
  assert.equal(back2.targetId, 'm1');

  const fwd1 = stepMasalaNavigation(back2.history, 'm1', 'forward', valid);
  assert.equal(fwd1.targetId, 'm2');
});
