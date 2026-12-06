import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectLineageReach, computeIsnadTreeLayout } from './isnadTreeLayout';
import type { HadithTreeEdge, HadithTreeNode } from '../shared/apiContract';

const makeNode = (id: number, layer: number, hadithCount = 1): HadithTreeNode => ({
  id,
  shortName: `N${id}`,
  fullName: `Narrator ${id}`,
  tier: 3,
  tierLabel: 'ثقة',
  gradeText: 'ثقة',
  tabaqah: 'الثالثة',
  dateDeath: '',
  birthNum: null,
  deathNum: null,
  layer,
  hadithCount,
  inDegree: 0,
  outDegree: 0,
  isCommonLink: false,
});

const makeEdge = (source: number, target: number, weight = 1): HadithTreeEdge => ({
  source,
  target,
  weight,
  hadithIds: [1],
  takhreejIds: [5],
  connection: { status: 'connected', timeOverlap: '100–140 هـ', timeOk: true, commonPlaces: [] },
});

test('computeIsnadTreeLayout positions Sahabah layer 0 right of compilers in RTL mode', () => {
  const nodes = [makeNode(1, 0, 5), makeNode(2, 1, 5), makeNode(3, 2, 3), makeNode(4, 2, 2)];
  const edges = [makeEdge(1, 2, 5), makeEdge(2, 3, 3), makeEdge(2, 4, 2)];

  const rtl = computeIsnadTreeLayout(nodes, edges, 'rtl');
  const n1 = rtl.nodes.find((n) => n.id === 1)!;
  const n2 = rtl.nodes.find((n) => n.id === 2)!;
  const n3 = rtl.nodes.find((n) => n.id === 3)!;
  assert.ok(n1.x > n2.x && n2.x > n3.x, 'Expected RTL right-to-left layer flow');
  assert.equal(rtl.edges.length, 3);

  const vert = computeIsnadTreeLayout(nodes, edges, 'vertical');
  const v1 = vert.nodes.find((n) => n.id === 1)!;
  const v3 = vert.nodes.find((n) => n.id === 3)!;
  assert.ok(v1.y < v3.y, 'Expected vertical top-to-bottom layer flow');
});

test('collectLineageReach traces full upstream and downstream lineage without unrelated branches', () => {
  const edges = [
    { source: 1, target: 2 },
    { source: 2, target: 3 },
    { source: 2, target: 4 },
    { source: 10, target: 11 },
  ];
  const reach = collectLineageReach(3, edges);
  assert.equal(reach.nodeIds.has(1), true);
  assert.equal(reach.nodeIds.has(2), true);
  assert.equal(reach.nodeIds.has(3), true);
  assert.equal(reach.nodeIds.has(4), false); // sibling branch shouldn't pollute direct focus ancestor/descendant lineage
  assert.equal(reach.nodeIds.has(10), false);
});
