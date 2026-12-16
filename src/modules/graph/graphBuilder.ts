import { Folder, Masala } from '../../types';
import { extractChapters } from '../../utils/exporter';
import { getMasalaAllFolderIds } from '../../utils/sidebarStateHelpers';
import {
  GraphColorMode,
  GraphData,
  GraphEdge,
  GraphEdgeKind,
  GraphNode,
  GraphNodeKind,
  GraphSettings,
} from './graphTypes';

/**
 * Normalizes Arabic text for accent/Alef/Ta-Marbuta tolerant matching in search & cross-mentions.
 */
export function normalizeArabicGraphText(input: string): string {
  return (input || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // strip tashkeel & tatweel
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const FOLDER_PALETTE: Record<string, string> = {
  amber: '#F59E0B',
  emerald: '#22C55E',
  blue: '#38BDF8',
  indigo: '#818CF8',
  rose: '#FB7185',
  slate: '#94A3B8',
  violet: '#C084FC',
  teal: '#2DD4BF',
};

const OBSIDIAN_COLORS = {
  root: '#FFFFFF', // Matches '00 Home' white node in Obsidian reference
  masala: '#E836D6', // Vibrant magenta/pink primary knowledge nodes
  favorite: '#FACC15', // Warm luminous gold highlight hubs
  active: '#FDE047', // Bright active Mas'ala halo
  folder: '#38BDF8', // Crisp cyan-sky folder hubs
  tag: '#22E544', // Luminous emerald tag bridge nodes
  chapter: '#C084FC', // Soft violet sub-chapter/toggle nodes
};

export function resolveNodeColor(
  kind: GraphNodeKind,
  colorMode: GraphColorMode,
  opts: {
    folderColor?: string;
    isFavorite?: boolean;
    isActiveMasala?: boolean;
    folderIndex?: number;
  }
): string {
  if (kind === 'root') return OBSIDIAN_COLORS.root;
  if (opts.isActiveMasala) return OBSIDIAN_COLORS.active;

  if (colorMode === 'folder') {
    if (kind === 'tag') return OBSIDIAN_COLORS.tag;
    if (kind === 'chapter') return OBSIDIAN_COLORS.chapter;
    if (opts.folderColor && FOLDER_PALETTE[opts.folderColor]) {
      return FOLDER_PALETTE[opts.folderColor];
    }
    const fallbackColors = ['#E836D6', '#38BDF8', '#F59E0B', '#22E544', '#A78BFA', '#FB7185'];
    return fallbackColors[(opts.folderIndex ?? 0) % fallbackColors.length];
  }

  // Default: Authentic Obsidian vibrant semantic palette
  if (kind === 'tag') return OBSIDIAN_COLORS.tag;
  if (kind === 'folder') return OBSIDIAN_COLORS.folder;
  if (kind === 'chapter') return OBSIDIAN_COLORS.chapter;
  if (opts.isFavorite) return OBSIDIAN_COLORS.favorite;
  return OBSIDIAN_COLORS.masala;
}

/**
 * Extracts explicit [[WikiLink]] targets from text.
 */
export function extractWikiLinks(text: string): string[] {
  if (!text) return [];
  const matches: string[] = [];
  const regex = /\[\[([^\[\]]{2,90})\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const raw = (m[1] || '').split('|')[0]?.trim();
    if (raw) matches.push(raw);
  }
  return matches;
}

export interface BuildGraphInput {
  masail: Masala[];
  folders: Folder[];
  fullMasailMap?: Record<string, Masala>;
  settings: GraphSettings;
  currentMasalaId?: string | null;
}

/**
 * Deterministically builds a zero-mutation Knowledge Graph from the current vault state.
 * Pure function: does not touch React state, DOM, or disk storage.
 */
export function buildKnowledgeGraph(input: BuildGraphInput): GraphData {
  const { masail, folders, fullMasailMap = {}, settings, currentMasalaId } = input;

  const activeMasail = (masail || []).filter((m) => {
    if (!m || m.isDeleted || m.isArchived) return false;
    return true;
  });

  const folderById = new Map<string, Folder>();
  const folderIndexMap = new Map<string, number>();
  (folders || []).forEach((f, idx) => {
    folderById.set(f.id, f);
    folderIndexMap.set(f.id, idx);
  });

  const nodesMap = new Map<string, GraphNode>();
  const edgesList: GraphEdge[] = [];
  const edgeKeys = new Set<string>();

  const addEdge = (source: string, target: string, kind: GraphEdgeKind, weight = 1) => {
    if (source === target) return;
    const canonicalKey =
      source < target ? `${source}::${target}::${kind}` : `${target}::${source}::${kind}`;
    const pairKey = source < target ? `${source}::${target}` : `${target}::${source}`;
    if (edgeKeys.has(canonicalKey) || edgeKeys.has(pairKey)) return;
    edgeKeys.add(canonicalKey);
    edgeKeys.add(pairKey);
    edgesList.push({
      id: `e_${edgesList.length}_${source}_${target}`,
      source,
      target,
      kind,
      weight,
    });
  };

  // 1. Optional Home Root Hub ('جامع المسائل')
  const ROOT_ID = 'root:home';
  if (settings.showRootHub && (activeMasail.length > 0 || folders.length > 0)) {
    nodesMap.set(ROOT_ID, {
      id: ROOT_ID,
      kind: 'root',
      label: 'جامع المسائل',
      subtitle: 'مركز الخزانة العلمية',
      degree: 0,
      baseRadius: 10,
      color: resolveNodeColor('root', settings.colorMode, {}),
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
    });
  }

  // 2. Folder Nodes
  const visibleFolderIds = new Set<string>();
  if (settings.showFolders) {
    folders.forEach((folder, idx) => {
      const fNodeId = `folder:${folder.id}`;
      visibleFolderIds.add(folder.id);
      const angle = (idx / Math.max(1, folders.length)) * Math.PI * 2;
      const dist = folder.parentId ? 190 : 120;
      nodesMap.set(fNodeId, {
        id: fNodeId,
        kind: 'folder',
        label: folder.name,
        subtitle: folder.parentId && folderById.has(folder.parentId)
          ? `فرع من: ${folderById.get(folder.parentId)!.name}`
          : 'باب رئيسي',
        folderId: folder.id,
        folderColor: folder.color,
        degree: 0,
        baseRadius: 7.5,
        color: resolveNodeColor('folder', settings.colorMode, {
          folderColor: folder.color,
          folderIndex: idx,
        }),
        x: Math.cos(angle) * dist,
        y: Math.sin(angle) * dist,
        vx: 0,
        vy: 0,
      });
    });

    // Folder hierarchy links
    folders.forEach((folder) => {
      const fNodeId = `folder:${folder.id}`;
      if (folder.parentId && visibleFolderIds.has(folder.parentId)) {
        addEdge(`folder:${folder.parentId}`, fNodeId, 'hierarchy', 1.1);
      } else if (settings.showRootHub && nodesMap.has(ROOT_ID)) {
        addEdge(ROOT_ID, fNodeId, 'hierarchy', 0.9);
      }
    });
  }

  // 3. Masā'il Nodes
  const titleIndex: { id: string; nodeId: string; normTitle: string; rawTitle: string }[] = [];

  activeMasail.forEach((m, idx) => {
    const full = fullMasailMap[m.id] || m;
    const mNodeId = `masala:${m.id}`;
    const folder = m.folderId ? folderById.get(m.folderId) : undefined;
    const fIdx = m.folderId ? (folderIndexMap.get(m.folderId) ?? 0) : idx;
    const isActiveMasala = Boolean(currentMasalaId && m.id === currentMasalaId);

    // Place initially near its parent folder (or golden spiral around origin) for instant clean settling
    const parentFolderNode =
      settings.showFolders && m.folderId ? nodesMap.get(`folder:${m.folderId}`) : undefined;
    const goldenAngle = idx * 2.399963229728653;
    const initX = parentFolderNode
      ? parentFolderNode.x + Math.cos(goldenAngle) * (70 + (idx % 5) * 18)
      : Math.cos(goldenAngle) * (90 + Math.sqrt(idx + 1) * 34);
    const initY = parentFolderNode
      ? parentFolderNode.y + Math.sin(goldenAngle) * (70 + (idx % 5) * 18)
      : Math.sin(goldenAngle) * (90 + Math.sqrt(idx + 1) * 34);

    const snippetText = (full.snippet || full.plainText || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 150);

    const allFolderIds = getMasalaAllFolderIds(m);
    const sharedNames = allFolderIds
      .slice(1)
      .map((fid) => folderById.get(fid)?.name)
      .filter((name): name is string => Boolean(name));
    const subtitleText = folder
      ? sharedNames.length > 0
        ? `باب: ${folder.name} (+${sharedNames.join('، ')})`
        : `باب: ${folder.name}`
      : sharedNames.length > 0
        ? `مشتركة: ${sharedNames.join('، ')}`
        : 'مسألة عامة';

    nodesMap.set(mNodeId, {
      id: mNodeId,
      kind: 'masala',
      label: m.title || 'مسألة بدون عنوان',
      subtitle: subtitleText,
      snippet: snippetText,
      masalaId: m.id,
      folderId: m.folderId || null,
      folderColor: folder?.color,
      wordCount: full.wordCount,
      isFavorite: m.isFavorite,
      isActiveMasala,
      degree: 0,
      baseRadius: m.isFavorite ? 7.5 : 5.5,
      color: resolveNodeColor('masala', settings.colorMode, {
        folderColor: folder?.color,
        isFavorite: m.isFavorite,
        isActiveMasala,
        folderIndex: fIdx,
      }),
      x: initX,
      y: initY,
      vx: 0,
      vy: 0,
    });

    const normTitle = normalizeArabicGraphText(m.title || '');
    if (normTitle.length >= 4) {
      titleIndex.push({
        id: m.id,
        nodeId: mNodeId,
        normTitle,
        rawTitle: m.title || '',
      });
    }

    // Link Mas'ala -> All Assigned Folders (primary + shared secondary folders), or Root Hub if unfoldered
    if (settings.showFolders) {
      let linkedAnyVisibleFolder = false;
      for (const fid of allFolderIds) {
        if (visibleFolderIds.has(fid)) {
          addEdge(`folder:${fid}`, mNodeId, 'contains', fid === m.folderId ? 1.0 : 0.9);
          linkedAnyVisibleFolder = true;
        }
      }
      if (!linkedAnyVisibleFolder && settings.showRootHub && nodesMap.has(ROOT_ID) && allFolderIds.length === 0) {
        addEdge(ROOT_ID, mNodeId, 'contains', 0.8);
      }
    } else if (settings.showRootHub && nodesMap.has(ROOT_ID)) {
      addEdge(ROOT_ID, mNodeId, 'contains', 0.8);
    }

    // 4. Tags Nodes & Edges
    if (settings.showTags && Array.isArray(m.tags) && m.tags.length > 0) {
      m.tags.forEach((rawTag) => {
        const cleanTag = (rawTag || '').trim();
        if (!cleanTag) return;
        const tNodeId = `tag:${cleanTag}`;
        if (!nodesMap.has(tNodeId)) {
          const tAngle = (nodesMap.size * 1.618) % (Math.PI * 2);
          nodesMap.set(tNodeId, {
            id: tNodeId,
            kind: 'tag',
            label: `#${cleanTag}`,
            subtitle: 'وسم علمي',
            tagName: cleanTag,
            degree: 0,
            baseRadius: 6,
            color: resolveNodeColor('tag', settings.colorMode, {}),
            x: initX + Math.cos(tAngle) * 85,
            y: initY + Math.sin(tAngle) * 85,
            vx: 0,
            vy: 0,
          });
        }
        addEdge(mNodeId, tNodeId, 'tag', 0.85);
      });
    }

    // 5. Optional Chapters & Toggle Sub-Nodes (extracted from hydrated content)
    if (settings.showChapters && full.content) {
      const chapters = extractChapters(full.content).slice(0, 14);
      chapters.forEach((ch, cIdx) => {
        const chNodeId = `chapter:${m.id}:${ch.id}`;
        const cAngle = (cIdx / Math.max(1, chapters.length)) * Math.PI * 2;
        nodesMap.set(chNodeId, {
          id: chNodeId,
          kind: 'chapter',
          label: ch.title.length > 36 ? `${ch.title.slice(0, 36).trim()}…` : ch.title,
          subtitle: ch.kind === 'toggle' ? `قائمة مطوية في: ${m.title}` : `مبحث في: ${m.title}`,
          masalaId: m.id,
          folderId: m.folderId || null,
          degree: 0,
          baseRadius: 4.2,
          color: resolveNodeColor('chapter', settings.colorMode, {}),
          x: initX + Math.cos(cAngle) * 58,
          y: initY + Math.sin(cAngle) * 58,
          vx: 0,
          vy: 0,
        });
        addEdge(mNodeId, chNodeId, 'chapter', 1.25);
      });
    }
  });

  // 6. Cross-Links: [[WikiLinks]] + Automatic Scholarly Title Cross-Mentions
  if (settings.showCrossLinks && activeMasail.length > 1) {
    const titleLookupByNorm = new Map<string, string>();
    titleIndex.forEach((entry) => {
      if (!titleLookupByNorm.has(entry.normTitle)) {
        titleLookupByNorm.set(entry.normTitle, entry.nodeId);
      }
    });

    activeMasail.forEach((m) => {
      const full = fullMasailMap[m.id] || m;
      const sourceNodeId = `masala:${m.id}`;
      const rawBody = `${full.plainText || ''} ${full.snippet || ''}`;
      if (!rawBody.trim()) return;

      // 6a. Explicit [[Title]] wiki-links & structured masalaLink AST nodes
      if (full.content && typeof full.content === 'object') {
        const walkLinks = (node: any) => {
          if (!node || typeof node !== 'object') return;
          if (node.type === 'masalaLink') {
            const linkedId = node.attrs?.masalaId;
            const byIdNode = linkedId ? `masala:${linkedId}` : '';
            if (byIdNode && nodesMap.has(byIdNode) && byIdNode !== sourceNodeId) {
              addEdge(sourceNodeId, byIdNode, 'wikilink', 1.25);
            } else if (node.attrs?.title) {
              const norm = normalizeArabicGraphText(node.attrs.title);
              const matchNodeId = titleLookupByNorm.get(norm);
              if (matchNodeId && matchNodeId !== sourceNodeId) {
                addEdge(sourceNodeId, matchNodeId, 'wikilink', 1.2);
              }
            }
            return;
          }
          if (Array.isArray(node.content)) {
            node.content.forEach(walkLinks);
          }
        };
        walkLinks(full.content);
      }

      const wikiTargets = extractWikiLinks(rawBody);
      wikiTargets.forEach((targetTitle) => {
        const norm = normalizeArabicGraphText(targetTitle);
        const matchNodeId = titleLookupByNorm.get(norm);
        if (matchNodeId && matchNodeId !== sourceNodeId) {
          addEdge(sourceNodeId, matchNodeId, 'wikilink', 1.2);
        }
      });

      // 6b. Scholarly title mentions (avoid generic short default titles like "مسألة جديدة 1")
      const normBody = normalizeArabicGraphText(rawBody);
      if (normBody.length >= 12) {
        let mentionCount = 0;
        for (const candidate of titleIndex) {
          if (candidate.id === m.id) continue;
          if (candidate.normTitle.length < 5) continue;
          if (candidate.normTitle.startsWith('مساله جديده')) continue;
          if (normBody.includes(candidate.normTitle)) {
            addEdge(sourceNodeId, candidate.nodeId, 'mention', 0.75);
            mentionCount++;
            if (mentionCount >= 8) break;
          }
        }
      }
    });
  }

  // Build adjacency map for filtering (Local Graph Mode + Search + Orphans)
  const buildAdjacency = (edges: GraphEdge[]) => {
    const adj = new Map<string, Set<string>>();
    edges.forEach((e) => {
      if (!adj.has(e.source)) adj.set(e.source, new Set());
      if (!adj.has(e.target)) adj.set(e.target, new Set());
      adj.get(e.source)!.add(e.target);
      adj.get(e.target)!.add(e.source);
    });
    return adj;
  };

  let keptIds = new Set<string>(nodesMap.keys());

  // 7. Local Graph Mode (BFS up to localDepth hops from localFocusId)
  if (settings.localMode) {
    const fallbackFocus = currentMasalaId ? `masala:${currentMasalaId}` : ROOT_ID;
    const focusId =
      settings.localFocusId && nodesMap.has(settings.localFocusId)
        ? settings.localFocusId
        : nodesMap.has(fallbackFocus)
          ? fallbackFocus
          : Array.from(nodesMap.keys())[0];

    if (focusId && nodesMap.has(focusId)) {
      const adj = buildAdjacency(edgesList);
      const visited = new Set<string>([focusId]);
      let frontier = new Set<string>([focusId]);
      const depth = Math.max(1, Math.min(3, settings.localDepth || 1));
      for (let d = 0; d < depth; d++) {
        const nextFrontier = new Set<string>();
        frontier.forEach((nid) => {
          const neighbors = adj.get(nid);
          if (!neighbors) return;
          neighbors.forEach((nb) => {
            if (!visited.has(nb)) {
              visited.add(nb);
              nextFrontier.add(nb);
            }
          });
        });
        frontier = nextFrontier;
      }
      keptIds = visited;
    }
  }

  // 8. Search Filter (keeps matched nodes + their direct neighbors so connections stay visible)
  const normQuery = normalizeArabicGraphText(settings.searchQuery);
  if (normQuery.length > 0) {
    const adj = buildAdjacency(edgesList);
    const directHits = new Set<string>();
    keptIds.forEach((id) => {
      const node = nodesMap.get(id);
      if (!node) return;
      const haystack = normalizeArabicGraphText(
        `${node.label} ${node.subtitle || ''} ${node.snippet || ''}`
      );
      if (haystack.includes(normQuery)) {
        directHits.add(id);
      }
    });
    const expandedHits = new Set<string>(directHits);
    directHits.forEach((id) => {
      adj.get(id)?.forEach((nb) => {
        if (keptIds.has(nb)) expandedHits.add(nb);
      });
    });
    keptIds = expandedHits;
  }

  // Filter edges to kept nodes
  let filteredEdges = edgesList.filter((e) => keptIds.has(e.source) && keptIds.has(e.target));

  // Compute degree on filtered graph
  const degreeCounts = new Map<string, number>();
  filteredEdges.forEach((e) => {
    degreeCounts.set(e.source, (degreeCounts.get(e.source) || 0) + 1);
    degreeCounts.set(e.target, (degreeCounts.get(e.target) || 0) + 1);
  });

  // 9. Orphan Filter
  if (!settings.showOrphans) {
    keptIds.forEach((id) => {
      if ((degreeCounts.get(id) || 0) === 0) {
        keptIds.delete(id);
      }
    });
    filteredEdges = filteredEdges.filter((e) => keptIds.has(e.source) && keptIds.has(e.target));
  }

  // Finalize nodes with degree-scaled baseRadius (Obsidian style: hubs stand out organically)
  const finalNodes: GraphNode[] = [];
  let masailCount = 0;
  let foldersCount = 0;
  let tagsCount = 0;
  let chaptersCount = 0;

  keptIds.forEach((id) => {
    const n = nodesMap.get(id);
    if (!n) return;
    const deg = degreeCounts.get(id) || 0;
    const degreeBoost = Math.min(8.5, Math.sqrt(deg) * 2.15);
    const radius =
      n.kind === 'root'
        ? 9.5 + Math.min(5, Math.sqrt(deg) * 1.1)
        : n.kind === 'chapter'
          ? 4.2 + Math.min(2.5, deg * 0.5)
          : n.baseRadius + degreeBoost;

    finalNodes.push({
      ...n,
      degree: deg,
      baseRadius: Number(radius.toFixed(2)),
    });

    if (n.kind === 'masala') masailCount++;
    else if (n.kind === 'folder') foldersCount++;
    else if (n.kind === 'tag') tagsCount++;
    else if (n.kind === 'chapter') chaptersCount++;
  });

  return {
    nodes: finalNodes,
    edges: filteredEdges,
    stats: {
      masailCount,
      foldersCount,
      tagsCount,
      chaptersCount,
      linksCount: filteredEdges.length,
    },
  };
}
