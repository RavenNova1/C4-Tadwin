import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TREE_CARD_H,
  TREE_CARD_W,
  autoLayoutTree,
  buildTreeSvgMarkup,
  centerNodesInCanvas,
  generateRelationQuestions,
  matchesNodeName,
  splitQuickNamesInput,
} from './sahabahTreeUtils.ts';
import type { SahabahTree } from '../../shared/apiContract.ts';

test('splitQuickNamesInput splits Arabic/Latin commas cleanly', () => {
  assert.deepEqual(splitQuickNamesInput('عائشة، أسماء, عبد الرحمن'), [
    'عائشة',
    'أسماء',
    'عبد الرحمن',
  ]);
  assert.deepEqual(splitQuickNamesInput('  '), []);
});

test('autoLayoutTree keeps spouses together and prevents card overlaps', () => {
  const nodes = [
    { id: 'f', name: 'أبو بكر الصديق', role: 'sahabi' as const, x: 0, y: 0 },
    { id: 'm', name: 'أم رومان', role: 'sahabiyah' as const, x: 0, y: 0 },
    { id: 'c1', name: 'عائشة', role: 'sahabiyah' as const, x: 0, y: 0 },
    { id: 'c2', name: 'عبد الرحمن', role: 'sahabi' as const, x: 0, y: 0 },
    { id: 'c3', name: 'أسماء', role: 'sahabiyah' as const, x: 0, y: 0 },
  ];
  const edges = [
    { id: 'e1', fromId: 'f', toId: 'm', relation: 'spouse' as const },
    { id: 'e2', fromId: 'f', toId: 'c1', relation: 'parent_child' as const },
    { id: 'e3', fromId: 'f', toId: 'c2', relation: 'parent_child' as const },
    { id: 'e4', fromId: 'f', toId: 'c3', relation: 'parent_child' as const },
  ];
  const laid = autoLayoutTree(nodes, edges);
  const f = laid.find((n) => n.id === 'f')!;
  const m = laid.find((n) => n.id === 'm')!;
  const c1 = laid.find((n) => n.id === 'c1')!;
  assert.equal(f.y, m.y);
  assert.ok(c1.y > f.y + TREE_CARD_H);

  // Verify no pair of cards overlaps horizontally when on same Y row
  for (let i = 0; i < laid.length; i++) {
    for (let j = i + 1; j < laid.length; j++) {
      if (laid[i].y === laid[j].y) {
        assert.ok(
          Math.abs(laid[i].x - laid[j].x) >= TREE_CARD_W,
          `Overlap detected between ${laid[i].id} and ${laid[j].id}`
        );
      }
    }
  }
});

test('matchesNodeName normalizes hamza, tashkeel, and ibn/bin variants', () => {
  const node = {
    id: 'n1',
    name: 'أسامة بن زيد',
    aliases: ['الحب بن الحب'],
    role: 'sahabi' as const,
    x: 100,
    y: 100,
  };
  assert.equal(matchesNodeName('اسامه ابن زيد', node), true);
  assert.equal(matchesNodeName('الحب بن الحب', node), true);
  assert.equal(matchesNodeName('خالد بن الوليد', node), false);
});

test('buildTreeSvgMarkup exports valid standalone RTL SVG diagram', () => {
  const tree: SahabahTree = {
    id: 't1',
    title: 'آل الصديق',
    description: '',
    nodes: [
      { id: 'n1', name: 'أبو بكر', role: 'sahabi', x: 200, y: 70 },
      { id: 'n2', name: 'عائشة', role: 'sahabiyah', x: 200, y: 248 },
    ],
    edges: [{ id: 'e1', fromId: 'n1', toId: 'n2', relation: 'parent_child', label: 'أب ← ابنة' }],
    createdAt: '',
    updatedAt: '',
  };
  const svg = buildTreeSvgMarkup(tree);
  assert.ok(svg.includes('<svg') && svg.includes('آل الصديق') && svg.includes('عائشة'));
  const qs = generateRelationQuestions([tree]);
  assert.ok(qs.length >= 2);
});

test('centerNodesInCanvas centralizes off-center nodes while preserving spacing', () => {
  const nodes = [
    { id: 'a', name: 'أ', role: 'sahabi' as const, x: 40, y: 30 },
    { id: 'b', name: 'ب', role: 'sahabi' as const, x: 240, y: 180 },
  ];
  const centered = centerNodesInCanvas(nodes, 920, 560);
  const a = centered.find((n) => n.id === 'a')!;
  const b = centered.find((n) => n.id === 'b')!;
  // Preserves exact delta
  assert.equal(b.x - a.x, 200);
  assert.equal(b.y - a.y, 150);
  // Bounding box center sits right around (460, 280)
  const midX = (a.x + b.x + TREE_CARD_W) / 2;
  const midY = (a.y + b.y + TREE_CARD_H) / 2;
  assert.ok(Math.abs(midX - 460) <= 2, `Expected midX ~ 460, got ${midX}`);
  assert.ok(Math.abs(midY - 280) <= 2, `Expected midY ~ 280, got ${midY}`);
});
