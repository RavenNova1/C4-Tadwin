import type {
  SahabahTree,
  SahabahTreeEdge,
  SahabahTreeNode,
  SahabahTreeRelation,
  SahabahTreeRole,
} from '../../shared/apiContract';

const DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

/**
 * Normalizes Arabic text for forgiving quiz comparison (unifies hamza, yaa, taa marbuta, strips tashkeel).
 */
export function normalizeArabicAnswer(raw: string): string {
  return (raw || '')
    .trim()
    .replace(DIACRITICS_RE, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[.,،؛:!؟?\-_/\\()[\]{}"'«»ﷺ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks whether a user's answer matches a tree node's primary name or any accepted alias.
 */
function candNameOrAliasBen(norm: string): string {
  return norm.replace(/(^|\s)ابن(?=\s|$)/g, '$1بن');
}

export function matchesNodeName(input: string, node: SahabahTreeNode): boolean {
  const normInput = normalizeArabicAnswer(input);
  if (!normInput) return false;

  const candidates = [node.name, ...(node.aliases || [])].filter(Boolean);
  for (const cand of candidates) {
    const normCand = normalizeArabicAnswer(cand);
    if (!normCand) continue;
    if (normInput === normCand) return true;
    // Allow minor "بن" vs "ابن" discrepancy (using whitespace boundaries for Arabic)
    const inputBen = normInput.replace(/(^|\s)ابن(?=\s|$)/g, '$1بن');
    const candBen = candNameOrAliasBen(normCand);
    if (inputBen === candBen) return true;
  }
  return false;
}

export function createTreeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function getRoleLabelArabic(role: SahabahTreeRole): string {
  switch (role) {
    case 'sahabi':
      return 'صحابي';
    case 'sahabiyah':
      return 'صحابية';
    case 'tabii':
      return 'تابعي';
    default:
      return 'قريب / آخر';
  }
}

export function getRelationDefaultLabel(
  relation: SahabahTreeRelation,
  fromRole?: SahabahTreeRole
): string {
  if (relation === 'spouse') return 'زوج / زوجة';
  if (relation === 'sibling') return 'أخ / أخت';
  if (relation === 'custom') return 'صلة قرابة';
  if (fromRole === 'sahabiyah') return 'أم ← ابن/ابنة';
  return 'أب ← ابن/ابنة';
}

export const TREE_CARD_W = 196;
export const TREE_CARD_H = 82;

/**
 * Splits a quick-add name string on Arabic/Latin commas or newlines so users can add multiple children/siblings at once.
 */
export function splitQuickNamesInput(raw: string): string[] {
  return (raw || '')
    .split(/[،,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Computes a clean top-down hierarchical layout from `parent_child` edges while keeping spouses tightly paired
 * and preventing horizontal card collisions across branches.
 */
export function autoLayoutTree(
  nodes: SahabahTreeNode[],
  edges: SahabahTreeEdge[]
): SahabahTreeNode[] {
  if (nodes.length === 0) return nodes;

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const parentsOf = new Map<string, string[]>();
  const childrenOf = new Map<string, string[]>();
  const spousesOf = new Map<string, string[]>();
  const siblingsOf = new Map<string, string[]>();

  for (const n of nodes) {
    parentsOf.set(n.id, []);
    childrenOf.set(n.id, []);
    spousesOf.set(n.id, []);
    siblingsOf.set(n.id, []);
  }

  for (const e of edges) {
    if (!nodeMap.has(e.fromId) || !nodeMap.has(e.toId) || e.fromId === e.toId) continue;
    if (e.relation === 'parent_child') {
      parentsOf.get(e.toId)?.push(e.fromId);
      childrenOf.get(e.fromId)?.push(e.toId);
    } else if (e.relation === 'spouse') {
      spousesOf.get(e.fromId)?.push(e.toId);
      spousesOf.get(e.toId)?.push(e.fromId);
    } else if (e.relation === 'sibling') {
      siblingsOf.get(e.fromId)?.push(e.toId);
      siblingsOf.get(e.toId)?.push(e.fromId);
    }
  }

  const level = new Map<string, number>();
  const roots = nodes.filter((n) => (parentsOf.get(n.id)?.length || 0) === 0);
  const queue: string[] = roots.length > 0 ? roots.map((r) => r.id) : [nodes[0].id];
  for (const r of queue) level.set(r, 0);

  let guard = 0;
  while (queue.length > 0 && guard < nodes.length * 10) {
    guard++;
    const cur = queue.shift()!;
    const curLv = level.get(cur) ?? 0;

    for (const peer of [...(spousesOf.get(cur) || []), ...(siblingsOf.get(cur) || [])]) {
      const prev = level.get(peer);
      if (prev === undefined || prev < curLv) {
        level.set(peer, curLv);
        queue.push(peer);
      }
    }
    for (const child of childrenOf.get(cur) || []) {
      const nextLv = curLv + 1;
      const prev = level.get(child);
      if (nextLv <= nodes.length && (prev === undefined || prev < nextLv)) {
        level.set(child, nextLv);
        queue.push(child);
      }
    }
  }

  for (const n of nodes) {
    if (!level.has(n.id)) level.set(n.id, 0);
  }

  const buckets = new Map<number, SahabahTreeNode[]>();
  for (const n of nodes) {
    const lv = level.get(n.id) ?? 0;
    const list = buckets.get(lv) || [];
    list.push(n);
    buckets.set(lv, list);
  }

  const sortedLevels = Array.from(buckets.keys()).sort((a, b) => a - b);
  const posMap = new Map<string, { x: number; y: number }>();

  // Assign positions top-down, grouping spouses beside each other and ordering by parent X centroid
  const ROW_STEP_Y = 178;
  const CARD_GAP = 46;
  const SPOUSE_GAP = 26;

  const rowClusters = new Map<number, SahabahTreeNode[][]>();
  let maxRowPixelWidth = 760;

  for (const lv of sortedLevels) {
    const row = [...(buckets.get(lv) || [])];
    // Sort nodes by average X of already-placed parents (or original X as stable tiebreaker)
    row.sort((a, b) => {
      const avgParentX = (n: SahabahTreeNode): number => {
        const ps = (parentsOf.get(n.id) || [])
          .map((pid) => posMap.get(pid)?.x)
          .filter((x): x is number => typeof x === 'number');
        if (ps.length > 0) return ps.reduce((s, v) => s + v, 0) / ps.length;
        return n.x;
      };
      const pa = avgParentX(a);
      const pb = avgParentX(b);
      if (Math.abs(pa - pb) > 1) return pa - pb;
      return a.id.localeCompare(b.id);
    });

    // Cluster directly connected spouses on the same level
    const seen = new Set<string>();
    const clusters: SahabahTreeNode[][] = [];
    for (const n of row) {
      if (seen.has(n.id)) continue;
      const cluster: SahabahTreeNode[] = [n];
      seen.add(n.id);
      for (const sid of spousesOf.get(n.id) || []) {
        if (!seen.has(sid) && (level.get(sid) ?? 0) === lv) {
          const sn = nodeMap.get(sid);
          if (sn) {
            cluster.push(sn);
            seen.add(sid);
          }
        }
      }
      clusters.push(cluster);
    }

    rowClusters.set(lv, clusters);
    let width = 0;
    clusters.forEach((cl, ci) => {
      width += cl.length * TREE_CARD_W + Math.max(0, cl.length - 1) * SPOUSE_GAP;
      if (ci > 0) width += CARD_GAP;
    });
    if (width > maxRowPixelWidth) maxRowPixelWidth = width;

    const totalCanvasW = Math.max(920, maxRowPixelWidth + 160);
    let cursorX = Math.round((totalCanvasW - width) / 2);
    const y = 70 + lv * ROW_STEP_Y;

    clusters.forEach((cl) => {
      cl.forEach((member, mi) => {
        posMap.set(member.id, { x: cursorX, y });
        cursorX += TREE_CARD_W + (mi < cl.length - 1 ? SPOUSE_GAP : CARD_GAP);
      });
    });
  }

  // Re-center narrower rows cleanly relative to the widest row
  const finalCanvasW = Math.max(920, maxRowPixelWidth + 160);
  for (const lv of sortedLevels) {
    const clusters = rowClusters.get(lv) || [];
    let rowW = 0;
    clusters.forEach((cl, ci) => {
      rowW += cl.length * TREE_CARD_W + Math.max(0, cl.length - 1) * SPOUSE_GAP;
      if (ci > 0) rowW += CARD_GAP;
    });
    let cursorX = Math.round((finalCanvasW - rowW) / 2);
    const y = 70 + lv * ROW_STEP_Y;
    clusters.forEach((cl) => {
      cl.forEach((member, mi) => {
        posMap.set(member.id, { x: cursorX, y });
        cursorX += TREE_CARD_W + (mi < cl.length - 1 ? SPOUSE_GAP : CARD_GAP);
      });
    });
  }

  return nodes.map((n) => {
    const p = posMap.get(n.id);
    return p ? { ...n, x: p.x, y: p.y } : n;
  });
}

export interface TreeRelationQuestion {
  id: string;
  treeId: string;
  treeTitle: string;
  prompt: string;
  hint?: string;
  acceptedNodes: SahabahTreeNode[];
  /** Multiple choice options (if mode === 'mcq') */
  options: string[];
  correctLabel: string;
  /** Used when asking to identify the relationship label instead of a person */
  kind: 'person' | 'relation_label';
}

function shuffleArr<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Derives relationship & family quiz questions directly from tree edges and nodes.
 */
export function generateRelationQuestions(trees: SahabahTree[]): TreeRelationQuestion[] {
  const allNamesPool = Array.from(
    new Set(trees.flatMap((t) => t.nodes.map((n) => n.name).filter(Boolean)))
  );
  const questions: TreeRelationQuestion[] = [];

  for (const tree of trees) {
    const nodeMap = new Map(tree.nodes.map((n) => [n.id, n]));
    const parentsOf = new Map<string, SahabahTreeNode[]>();
    const childrenOf = new Map<string, SahabahTreeNode[]>();
    const spousesOf = new Map<string, SahabahTreeNode[]>();
    const siblingsOf = new Map<string, SahabahTreeNode[]>();

    const pushList = (m: Map<string, SahabahTreeNode[]>, key: string, val: SahabahTreeNode) => {
      let arr = m.get(key);
      if (!arr) {
        arr = [];
        m.set(key, arr);
      }
      arr.push(val);
    };

    for (const e of tree.edges) {
      const from = nodeMap.get(e.fromId);
      const to = nodeMap.get(e.toId);
      if (!from || !to) continue;

      if (e.relation === 'parent_child') {
        pushList(parentsOf, to.id, from);
        pushList(childrenOf, from.id, to);
      } else if (e.relation === 'spouse') {
        pushList(spousesOf, from.id, to);
        pushList(spousesOf, to.id, from);
      } else if (e.relation === 'sibling') {
        pushList(siblingsOf, from.id, to);
        pushList(siblingsOf, to.id, from);
      }
    }

    const buildPersonMcq = (correct: SahabahTreeNode, excludeIds: Set<string>): string[] => {
      const distractors = shuffleArr(
        allNamesPool.filter((name) => {
          const sameAsCorrect = matchesNodeName(name, correct);
          const inExcluded = Array.from(excludeIds).some((id) => {
            const n = nodeMap.get(id);
            return n ? n.name === name : false;
          });
          return !sameAsCorrect && !inExcluded;
        })
      ).slice(0, 3);
      return shuffleArr([correct.name, ...distractors]);
    };

    for (const node of tree.nodes) {
      const parents = parentsOf.get(node.id) || [];
      if (parents.length > 0) {
        const fathers = parents.filter((p) => p.role !== 'sahabiyah');
        const mothers = parents.filter((p) => p.role === 'sahabiyah');
        if (fathers.length > 0) {
          const target = fathers[0];
          questions.push({
            id: `${tree.id}_father_${node.id}`,
            treeId: tree.id,
            treeTitle: tree.title,
            prompt: `من هو والد «${node.name}»؟`,
            hint: target.note,
            acceptedNodes: fathers,
            options: buildPersonMcq(target, new Set([node.id, ...fathers.map((x) => x.id)])),
            correctLabel: fathers.map((f) => f.name).join(' أو '),
            kind: 'person',
          });
        }
        if (mothers.length > 0) {
          const target = mothers[0];
          questions.push({
            id: `${tree.id}_mother_${node.id}`,
            treeId: tree.id,
            treeTitle: tree.title,
            prompt: `من هي والدة «${node.name}»؟`,
            hint: target.note,
            acceptedNodes: mothers,
            options: buildPersonMcq(target, new Set([node.id, ...mothers.map((x) => x.id)])),
            correctLabel: mothers.map((m) => m.name).join(' أو '),
            kind: 'person',
          });
        }
        if (fathers.length === 0 && mothers.length === 0) {
          const target = parents[0];
          questions.push({
            id: `${tree.id}_parent_${node.id}`,
            treeId: tree.id,
            treeTitle: tree.title,
            prompt: `اذكر أحد الوالدين لـ «${node.name}»:`,
            acceptedNodes: parents,
            options: buildPersonMcq(target, new Set([node.id, ...parents.map((x) => x.id)])),
            correctLabel: parents.map((p) => p.name).join(' / '),
            kind: 'person',
          });
        }
      }

      const children = childrenOf.get(node.id) || [];
      if (children.length > 0) {
        const target = children[0];
        questions.push({
          id: `${tree.id}_child_${node.id}`,
          treeId: tree.id,
          treeTitle: tree.title,
          prompt:
            children.length > 1
              ? `اذكر أحد أبناء أو بنات «${node.name}» (${children.length} في الشجرة):`
              : `من هو ابن أو ابنة «${node.name}»؟`,
          hint: children.length > 1 ? `مثلاً: ${children.map((c) => c.name[0]).join('، ')}...` : target.note,
          acceptedNodes: children,
          options: buildPersonMcq(target, new Set([node.id, ...children.map((x) => x.id)])),
          correctLabel: children.map((c) => c.name).join('، '),
          kind: 'person',
        });
      }

      const spouses = spousesOf.get(node.id) || [];
      if (spouses.length > 0) {
        const target = spouses[0];
        questions.push({
          id: `${tree.id}_spouse_${node.id}`,
          treeId: tree.id,
          treeTitle: tree.title,
          prompt:
            node.role === 'sahabiyah'
              ? `من هو زوج «${node.name}»؟`
              : `من هي زوجة «${node.name}»؟`,
          hint: target.note,
          acceptedNodes: spouses,
          options: buildPersonMcq(target, new Set([node.id, ...spouses.map((x) => x.id)])),
          correctLabel: spouses.map((s) => s.name).join(' أو '),
          kind: 'person',
        });
      }

      const siblings = siblingsOf.get(node.id) || [];
      if (siblings.length > 0) {
        const target = siblings[0];
        questions.push({
          id: `${tree.id}_sibling_${node.id}`,
          treeId: tree.id,
          treeTitle: tree.title,
          prompt: `من هو أخو / أخت «${node.name}» في الشجرة؟`,
          acceptedNodes: siblings,
          options: buildPersonMcq(target, new Set([node.id, ...siblings.map((x) => x.id)])),
          correctLabel: siblings.map((s) => s.name).join('، '),
          kind: 'person',
        });
      }
    }

    // Add direct edge relation identification MCQs
    for (const e of tree.edges) {
      const from = nodeMap.get(e.fromId);
      const to = nodeMap.get(e.toId);
      if (!from || !to) continue;
      const correctRel =
        e.relation === 'spouse'
          ? 'زوج / زوجة'
          : e.relation === 'sibling'
          ? 'أخ / أخت'
          : e.relation === 'parent_child'
          ? from.role === 'sahabiyah'
            ? 'والدة ← ابن/ابنة'
            : 'والد ← ابن/ابنة'
          : e.label || 'صلة قرابة';
      const relPool = ['والد ← ابن/ابنة', 'والدة ← ابن/ابنة', 'زوج / زوجة', 'أخ / أخت'];
      const distractors = relPool.filter((r) => r !== correctRel).slice(0, 3);
      questions.push({
        id: `${tree.id}_rel_${e.id}`,
        treeId: tree.id,
        treeTitle: tree.title,
        prompt: `ما صلة القرابة المباشرة من «${from.name}» إلى «${to.name}»؟`,
        acceptedNodes: [],
        options: shuffleArr([correctRel, ...distractors]),
        correctLabel: correctRel,
        kind: 'relation_label',
      });
    }
  }

  return shuffleArr(questions);
}

export function createEmptyTree(title: string, description = ''): SahabahTree {
  const now = new Date().toISOString();
  return {
    id: createTreeId('tree'),
    title: title.trim() || 'شجرة جديدة',
    description: description.trim(),
    nodes: [],
    edges: [],
    stats: {
      quizzesCompleted: 0,
      bestScore: 0,
      totalAnswered: 0,
      correctAnswers: 0,
    },
    createdAt: now,
    updatedAt: now,
  };
}

function escapeSvgXml(raw: string): string {
  return (raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Generates a standalone printable/shareable SVG diagram for the given family tree.
 */
export function buildTreeSvgMarkup(tree: SahabahTree): string {
  const nodes = tree.nodes || [];
  const edges = tree.edges || [];
  const pad = 60;
  const maxX = Math.max(760, ...nodes.map((n) => n.x + TREE_CARD_W + pad));
  const maxY = Math.max(460, ...nodes.map((n) => n.y + TREE_CARD_H + pad));

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const edgeSvg = edges
    .map((e) => {
      const from = nodeById.get(e.fromId);
      const to = nodeById.get(e.toId);
      if (!from || !to) return '';
      const isParent = e.relation === 'parent_child';
      const isSpouse = e.relation === 'spouse';
      const stroke = isSpouse ? '#b4892f' : e.relation === 'sibling' ? '#2f7d5a' : '#123832';
      const dash = e.relation === 'sibling' ? ' stroke-dasharray="6 5"' : '';

      let x1 = from.x + TREE_CARD_W / 2;
      let y1 = from.y + (isParent ? TREE_CARD_H : TREE_CARD_H / 2);
      let x2 = to.x + TREE_CARD_W / 2;
      let y2 = to.y + (isParent ? -4 : TREE_CARD_H / 2);
      let d = '';
      if (isParent) {
        const midY = (y1 + y2) / 2;
        d = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
      } else {
        const fromLeft = from.x <= to.x;
        x1 = fromLeft ? from.x + TREE_CARD_W : from.x;
        x2 = fromLeft ? to.x : to.x + TREE_CARD_W;
        y1 = from.y + TREE_CARD_H / 2;
        y2 = to.y + TREE_CARD_H / 2;
        const arcY = Math.min(y1, y2) - (isSpouse ? 16 : 30);
        d = `M ${x1} ${y1} Q ${(x1 + x2) / 2} ${arcY}, ${x2} ${y2}`;
      }
      const marker = isParent ? ' marker-end="url(#arrow-parent)"' : '';
      const mx = (x1 + x2) / 2;
      const my = isParent ? (y1 + y2) / 2 : Math.min(y1, y2) - (isSpouse ? 10 : 18);
      const labelTxt = e.label ? `<text x="${mx}" y="${my - 4}" text-anchor="middle" font-size="11" font-weight="700" fill="${stroke}">${escapeSvgXml(e.label)}</text>` : '';
      return `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${isSpouse ? 2.8 : 2.2}"${dash}${marker} />${labelTxt}`;
    })
    .join('\n');

  const nodeSvg = nodes
    .map((n) => {
      const border = n.role === 'sahabiyah' ? '#b4892f' : n.role === 'tabii' ? '#0f766e' : '#123832';
      const fill = n.role === 'sahabiyah' ? '#fdf8ec' : '#fbf8f0';
      const sub = escapeSvgXml(n.note || getRoleLabelArabic(n.role));
      return `<g transform="translate(${n.x}, ${n.y})">
        <rect width="${TREE_CARD_W}" height="${TREE_CARD_H}" rx="16" fill="${fill}" stroke="${border}" stroke-width="2" />
        <text x="${TREE_CARD_W / 2}" y="38" text-anchor="middle" font-size="15" font-weight="700" fill="#123832">${escapeSvgXml(n.name)}</text>
        <text x="${TREE_CARD_W / 2}" y="60" text-anchor="middle" font-size="11" fill="#52685f">${sub}</text>
      </g>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${maxX}" height="${maxY}" viewBox="0 0 ${maxX} ${maxY}" direction="rtl" style="font-family: 'Amiri', 'Cairo', Tahoma, sans-serif;">
  <rect width="100%" height="100%" fill="#f5efe2" />
  <defs>
    <marker id="arrow-parent" markerWidth="10" markerHeight="8" refX="8" refY="4" orient="auto">
      <polygon points="0 0, 10 4, 0 8" fill="#123832" />
    </marker>
  </defs>
  <text x="${maxX / 2}" y="34" text-anchor="middle" font-size="18" font-weight="800" fill="#123832">${escapeSvgXml(tree.title)}</text>
  ${edgeSvg}
  ${nodeSvg}
</svg>`;
}

/**
 * Translates all nodes uniformly so the bounding box of the tree sits dead-center inside the virtual canvas
 * while preserving relative coordinates and keeping safe margins.
 */
export function centerNodesInCanvas(
  nodes: SahabahTreeNode[],
  minCanvasW = 920,
  minCanvasH = 560,
  padding = 72
): SahabahTreeNode[] {
  if (!nodes || nodes.length === 0) return nodes;
  const minX = Math.min(...nodes.map((n) => n.x));
  const maxX = Math.max(...nodes.map((n) => n.x + TREE_CARD_W));
  const minY = Math.min(...nodes.map((n) => n.y));
  const maxY = Math.max(...nodes.map((n) => n.y + TREE_CARD_H));

  const boxW = Math.max(TREE_CARD_W, maxX - minX);
  const boxH = Math.max(TREE_CARD_H, maxY - minY);
  const targetCanvasW = Math.max(minCanvasW, boxW + padding * 2);
  const targetCanvasH = Math.max(minCanvasH, boxH + padding * 2);

  const desiredMinX = Math.round((targetCanvasW - boxW) / 2);
  const desiredMinY = Math.round((targetCanvasH - boxH) / 2);
  const dx = desiredMinX - minX;
  const dy = desiredMinY - minY;

  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return nodes;
  return nodes.map((n) => ({
    ...n,
    x: Math.max(20, Math.round(n.x + dx)),
    y: Math.max(20, Math.round(n.y + dy)),
  }));
}
