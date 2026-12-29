import type { HadithTreeEdge, HadithTreeNode } from '../shared/apiContract';

export type TreeOrientation = 'rtl' | 'vertical';

export interface PositionedTreeNode extends HadithTreeNode {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PositionedTreeEdge extends HadithTreeEdge {
  pathD: string;
  strokeWidth: number;
  midX: number;
  midY: number;
}

export interface ComputedTreeLayout {
  width: number;
  height: number;
  nodes: PositionedTreeNode[];
  edges: PositionedTreeEdge[];
}

const MIN_NODE_W_RTL = 228;
const MAX_NODE_W_RTL = 340;
const NODE_H_RTL = 66;
const EDGE_GAP_RTL = 82;
const ROW_GAP_RTL = 86;

const NODE_W_VERT = 236;
const NODE_H_VERT = 68;
const LAYER_GAP_VERT = 140;
const COL_GAP_VERT = 260;

const PADDING = 48;

function estimateRtlNodeWidth(shortName: string): number {
  const len = shortName.trim().length;
  // Arabic bold text (~13px) + generous side padding + tier accent strip
  const estimated = Math.ceil(len * 7.6) + 52;
  return Math.max(MIN_NODE_W_RTL, Math.min(MAX_NODE_W_RTL, estimated));
}

/**
 * Arranges a merged multi-chain Isnad DAG using layered barycenter crossing minimization
 * in either RTL flow (Companions right -> Compilers left) or top-down vertical flow.
 */
export function computeIsnadTreeLayout(
  rawNodes: HadithTreeNode[],
  rawEdges: HadithTreeEdge[],
  orientation: TreeOrientation = 'rtl'
): ComputedTreeLayout {
  if (rawNodes.length === 0) {
    return { width: 400, height: 240, nodes: [], edges: [] };
  }

  const maxLayer = rawNodes.reduce((m, n) => Math.max(m, n.layer), 0);
  const buckets: HadithTreeNode[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (const n of rawNodes) {
    buckets[n.layer].push(n);
  }
  for (const b of buckets) {
    b.sort((a, c) => c.hadithCount - a.hadithCount || a.id - c.id);
  }

  // Build incoming / outgoing neighbor maps for barycenter ordering
  const incoming = new Map<number, number[]>();
  const outgoing = new Map<number, number[]>();
  for (const e of rawEdges) {
    if (!outgoing.has(e.source)) outgoing.set(e.source, []);
    outgoing.get(e.source)!.push(e.target);
    if (!incoming.has(e.target)) incoming.set(e.target, []);
    incoming.get(e.target)!.push(e.source);
  }

  const indexById = new Map<number, number>();
  const refreshIndices = () => {
    for (const b of buckets) {
      b.forEach((n, idx) => indexById.set(n.id, idx));
    }
  };
  refreshIndices();

  const sortBucketByNeighbors = (layerIdx: number, neighbors: Map<number, number[]>) => {
    const b = buckets[layerIdx];
    const scored = b.map((n, origIdx) => {
      const list = neighbors.get(n.id);
      if (!list || list.length === 0) return { n, score: origIdx };
      let sum = 0;
      let count = 0;
      for (const nb of list) {
        const idx = indexById.get(nb);
        if (idx !== undefined) {
          sum += idx;
          count++;
        }
      }
      return { n, score: count > 0 ? sum / count : origIdx };
    });
    scored.sort((a, b) => a.score - b.score || b.n.hadithCount - a.n.hadithCount);
    buckets[layerIdx] = scored.map((s) => s.n);
    scored.forEach((s, idx) => indexById.set(s.n.id, idx));
  };

  for (let sweep = 0; sweep < 4; sweep++) {
    for (let l = 1; l <= maxLayer; l++) {
      sortBucketByNeighbors(l, incoming);
    }
    for (let l = maxLayer - 1; l >= 0; l--) {
      sortBucketByNeighbors(l, outgoing);
    }
  }

  const maxBucketLen = buckets.reduce((m, b) => Math.max(m, b.length), 1);

  if (orientation === 'rtl') {
    const layerWidths = buckets.map((b) =>
      b.reduce((mx, n) => Math.max(mx, estimateRtlNodeWidth(n.shortName)), MIN_NODE_W_RTL)
    );
    const totalColsWidth =
      layerWidths.reduce((sum, w) => sum + w, 0) + Math.max(0, maxLayer) * EDGE_GAP_RTL;
    const width = PADDING * 2 + totalColsWidth;
    const height = PADDING * 2 + Math.max(1, maxBucketLen - 1) * ROW_GAP_RTL + NODE_H_RTL;

    const posMap = new Map<number, PositionedTreeNode>();
    const nodes: PositionedTreeNode[] = [];

    // In RTL, layer 0 (Sahabah) sits on the far right, advancing leftward
    let rightCursor = width - PADDING;
    for (let l = 0; l <= maxLayer; l++) {
      const b = buckets[l];
      const colW = layerWidths[l];
      const bucketHeight = (b.length - 1) * ROW_GAP_RTL + NODE_H_RTL;
      const startY = (height - bucketHeight) / 2;
      const x = rightCursor - colW;
      b.forEach((n, i) => {
        const y = startY + i * ROW_GAP_RTL;
        const placed: PositionedTreeNode = { ...n, x, y, width: colW, height: NODE_H_RTL };
        posMap.set(n.id, placed);
        nodes.push(placed);
      });
      rightCursor = x - EDGE_GAP_RTL;
    }

    const edges: PositionedTreeEdge[] = [];
    for (const e of rawEdges) {
      const src = posMap.get(e.source);
      const tgt = posMap.get(e.target);
      if (!src || !tgt) continue;
      // Source sits right of target normally -> exit left edge of src, enter right edge of tgt
      const sx = src.x >= tgt.x ? src.x : src.x + src.width;
      const sy = src.y + src.height / 2;
      const tx = src.x >= tgt.x ? tgt.x + tgt.width : tgt.x;
      const ty = tgt.y + tgt.height / 2;
      const dx = Math.max(48, Math.abs(tx - sx) * 0.45);
      const c1x = src.x >= tgt.x ? sx - dx : sx + dx;
      const c2x = src.x >= tgt.x ? tx + dx : tx - dx;
      const pathD = `M ${sx} ${sy} C ${c1x} ${sy}, ${c2x} ${ty}, ${tx} ${ty}`;
      edges.push({
        ...e,
        pathD,
        strokeWidth: Math.min(7, Math.max(1.6, 1.4 + Math.log2(e.weight + 1) * 1.45)),
        midX: (sx + tx) / 2,
        midY: (sy + ty) / 2,
      });
    }

    return { width, height, nodes, edges };
  }

  // Vertical layout: layer 0 at top, flowing downward
  const width = PADDING * 2 + Math.max(1, maxBucketLen - 1) * COL_GAP_VERT + NODE_W_VERT;
  const height = PADDING * 2 + maxLayer * LAYER_GAP_VERT + NODE_H_VERT;

  const posMap = new Map<number, PositionedTreeNode>();
  const nodes: PositionedTreeNode[] = [];
  for (let l = 0; l <= maxLayer; l++) {
    const b = buckets[l];
    const bucketWidth = (b.length - 1) * COL_GAP_VERT + NODE_W_VERT;
    // RTL ordering inside row: first node on the right
    const startX = (width + bucketWidth) / 2 - NODE_W_VERT;
    const y = PADDING + l * LAYER_GAP_VERT;
    b.forEach((n, i) => {
      const x = startX - i * COL_GAP_VERT;
      const placed: PositionedTreeNode = { ...n, x, y, width: NODE_W_VERT, height: NODE_H_VERT };
      posMap.set(n.id, placed);
      nodes.push(placed);
    });
  }

  const edges: PositionedTreeEdge[] = [];
  for (const e of rawEdges) {
    const src = posMap.get(e.source);
    const tgt = posMap.get(e.target);
    if (!src || !tgt) continue;
    const sx = src.x + src.width / 2;
    const sy = src.y + src.height;
    const tx = tgt.x + tgt.width / 2;
    const ty = tgt.y;
    const dy = Math.max(32, Math.abs(ty - sy) * 0.48);
    const pathD = `M ${sx} ${sy} C ${sx} ${sy + dy}, ${tx} ${ty - dy}, ${tx} ${ty}`;
    edges.push({
      ...e,
      pathD,
      strokeWidth: Math.min(7, Math.max(1.6, 1.4 + Math.log2(e.weight + 1) * 1.45)),
      midX: (sx + tx) / 2,
      midY: (sy + ty) / 2,
    });
  }

  return { width, height, nodes, edges };
}

/**
 * Traverses ancestor + descendant edges connected to `focusNodeId` for lineage highlighting.
 */
export function collectLineageReach(
  focusNodeId: number,
  edges: Pick<HadithTreeEdge, 'source' | 'target'>[]
): { nodeIds: Set<number>; edgeKeys: Set<string> } {
  const nodeIds = new Set<number>([focusNodeId]);
  const edgeKeys = new Set<string>();

  const outMap = new Map<number, number[]>();
  const inMap = new Map<number, number[]>();
  for (const e of edges) {
    if (!outMap.has(e.source)) outMap.set(e.source, []);
    outMap.get(e.source)!.push(e.target);
    if (!inMap.has(e.target)) inMap.set(e.target, []);
    inMap.get(e.target)!.push(e.source);
  }

  const walk = (adj: Map<number, number[]>, forward: boolean) => {
    const visited = new Set<number>([focusNodeId]);
    const queue = [focusNodeId];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const next of adj.get(cur) || []) {
        nodeIds.add(next);
        edgeKeys.add(forward ? `${cur}->${next}` : `${next}->${cur}`);
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
  };

  walk(outMap, true);
  walk(inMap, false);
  return { nodeIds, edgeKeys };
}
