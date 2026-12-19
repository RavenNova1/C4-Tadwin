import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  GitBranch,
  HelpCircle,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  LocateFixed,
  Maximize2,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  Redo2,
  RotateCcw,
  Sparkles,
  Trash2,
  Trophy,
  Undo2,
  Upload,
  UserPlus,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { hubApi } from '../../services/hubApi';
import type {
  SahabahTree,
  SahabahTreeEdge,
  SahabahTreeNode,
  SahabahTreeRelation,
  SahabahTreeRole,
  SahabahTreesData,
} from '../../shared/apiContract';
import {
  TREE_CARD_H,
  TREE_CARD_W,
  autoLayoutTree,
  buildTreeSvgMarkup,
  centerNodesInCanvas,
  createEmptyTree,
  createTreeId,
  generateRelationQuestions,
  getRelationDefaultLabel,
  getRoleLabelArabic,
  matchesNodeName,
  splitQuickNamesInput,
  type TreeRelationQuestion,
} from './sahabahTreeUtils';

type StudioSubMode = 'builder' | 'tree-quiz' | 'relation-quiz';
type TreeQuizHideScope = 'single' | 'half' | 'all';
type AnswerInputMode = 'type' | 'mcq';

const CANVAS_MIN_W = 920;
const CANVAS_MIN_H = 560;
const MAX_HISTORY_STEPS = 40;
const MIN_TREE_ZOOM = 0.3;
const MAX_TREE_ZOOM = 2.0;

type QuickComposerState =
  | null
  | {
      mode: 'create_root' | 'create_standalone' | 'add_relative' | 'edit';
      nodeId?: string;
      anchorId?: string;
      anchorName?: string;
      relation?: SahabahTreeRelation;
      direction?: 'child' | 'parent' | 'peer';
      name: string;
      aliasesText: string;
      role: SahabahTreeRole;
      note: string;
      showExtra: boolean;
    };

function computeConnectorGeometry(from: SahabahTreeNode, to: SahabahTreeNode, relation: SahabahTreeRelation) {
  if (relation === 'parent_child') {
    const x1 = from.x + TREE_CARD_W / 2;
    const y1 = from.y + TREE_CARD_H;
    const x2 = to.x + TREE_CARD_W / 2;
    const y2 = to.y - 6;
    const dy = y2 - y1;
    // Handle reversed vertical order smoothly if user flipped manually
    if (dy < 16) {
      const altY1 = from.y;
      const altY2 = to.y + TREE_CARD_H + 6;
      const midY = (altY1 + altY2) / 2;
      return {
        d: `M ${x1} ${altY1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${altY2}`,
        mx: (x1 + x2) / 2,
        my: midY,
      };
    }
    const ctrlOffset = Math.max(36, Math.abs(dy) * 0.48);
    return {
      d: `M ${x1} ${y1} C ${x1} ${y1 + ctrlOffset}, ${x2} ${y2 - ctrlOffset}, ${x2} ${y2}`,
      mx: (x1 + x2) / 2,
      my: (y1 + y2) / 2,
    };
  }

  // Peers (spouse / sibling / custom): connect nearest horizontal edges with clean arc
  const fromLeft = from.x + TREE_CARD_W / 2 <= to.x + TREE_CARD_W / 2;
  const x1 = fromLeft ? from.x + TREE_CARD_W : from.x;
  const x2 = fromLeft ? to.x : to.x + TREE_CARD_W;
  const y1 = from.y + TREE_CARD_H / 2;
  const y2 = to.y + TREE_CARD_H / 2;
  const dist = Math.abs(x2 - x1);
  if (dist < 4) {
    const cx1 = from.x + TREE_CARD_W / 2;
    const cy1 = from.y + TREE_CARD_H / 2;
    const cy2 = to.y + TREE_CARD_H / 2;
    return {
      d: `M ${cx1} ${cy1} L ${cx1} ${cy2}`,
      mx: cx1,
      my: (cy1 + cy2) / 2,
    };
  }
  const archLift = relation === 'spouse' ? 14 : relation === 'sibling' ? 28 : 22;
  const ctrlY = Math.min(y1, y2) - archLift;
  return {
    d: `M ${x1} ${y1} Q ${(x1 + x2) / 2} ${ctrlY}, ${x2} ${y2}`,
    mx: (x1 + x2) / 2,
    my: 0.25 * y1 + 0.5 * ctrlY + 0.25 * y2,
  };
}

function getRoleAccentClasses(role: SahabahTreeRole) {
  switch (role) {
    case 'sahabiyah':
      return {
        topBar: 'bg-[#b4892f]',
        cardBorder: 'border-[#c59a45]',
        cardBg: 'bg-[#fdf8ec]',
        badgeBg: 'bg-[#f6ebd0] text-[#7a5812]',
      };
    case 'tabii':
      return {
        topBar: 'bg-[#0f766e]',
        cardBorder: 'border-[#1f7a6c]',
        cardBg: 'bg-[#f3fbf9]',
        badgeBg: 'bg-[#d8f1eb] text-[#0f5c50]',
      };
    case 'other':
      return {
        topBar: 'bg-[#64748b]',
        cardBorder: 'border-[#94a3b8]',
        cardBg: 'bg-[#f8fafc]',
        badgeBg: 'bg-[#e2e8f0] text-[#334155]',
      };
    case 'sahabi':
    default:
      return {
        topBar: 'bg-[#123832]',
        cardBorder: 'border-[#123832]',
        cardBg: 'bg-[#fbf8f0]',
        badgeBg: 'bg-[#e1f0e7] text-[#123832]',
      };
  }
}

export const SahabahTreeStudio: React.FC = () => {
  const [data, setData] = useState<SahabahTreesData>({ trees: [], stats: {} });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [treeSearch, setTreeSearch] = useState('');
  const [subMode, setSubMode] = useState<StudioSubMode>('builder');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [autoArrange, setAutoArrange] = useState(true);

  // Canvas builder state
  const [zoom, setZoom] = useState(1);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [connectMode, setConnectMode] = useState(false);
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [pendingConnectTargetId, setPendingConnectTargetId] = useState<string | null>(null);
  const [studyMaskAll, setStudyMaskAll] = useState(false);
  const [studyRevealedIds, setStudyRevealedIds] = useState<Set<string>>(new Set());

  // Undo / Redo per session
  const [undoStack, setUndoStack] = useState<SahabahTreesData[]>([]);
  const [redoStack, setRedoStack] = useState<SahabahTreesData[]>([]);

  // Quick inline composer (replaces blocking modal for adding/editing people!)
  const [quickComposer, setQuickComposer] = useState<QuickComposerState>(null);
  const [starterName, setStarterName] = useState('');
  const [starterRole, setStarterRole] = useState<SahabahTreeRole>('sahabi');
  const quickInputRef = useRef<HTMLInputElement>(null);

  // Edge inline edit draft
  const [edgeLabelEditDraft, setEdgeLabelEditDraft] = useState('');

  const canvasScrollRef = useRef<HTMLDivElement>(null);
  const canvasSurfaceRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const pendingScrollTargetRef = useRef<
    | { mode: 'wheel'; canvasX: number; canvasY: number; offsetX: number; offsetY: number }
    | { mode: 'center'; centerX: number; centerY: number }
    | null
  >(null);

  // Drag state ref for cards & background panning
  const dragRef = useRef<{
    nodeId: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
    snapshotBeforeMove?: SahabahTreesData;
  } | null>(null);

  const panRef = useRef<{
    startX: number;
    startY: number;
    origScrollLeft: number;
    origScrollTop: number;
    moved: boolean;
  } | null>(null);

  // Dialog refs (kept only for Create/Rename Tree, Connect Existing Choice, and Delete Confirm)
  const newTreeDialogRef = useRef<HTMLDialogElement>(null);
  const edgeDialogRef = useRef<HTMLDialogElement>(null);
  const deleteTreeDialogRef = useRef<HTMLDialogElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  const newTreeHeadingId = useId();
  const edgeDialogHeadingId = useId();
  const deleteTreeHeadingId = useId();

  const [treeTitleDraft, setTreeTitleDraft] = useState('');
  const [treeDescDraft, setTreeDescDraft] = useState('');
  const [editingTreeMeta, setEditingTreeMeta] = useState(false);

  const [edgeRelationDraft, setEdgeRelationDraft] = useState<SahabahTreeRelation>('parent_child');
  const [edgeFlipDraft, setEdgeFlipDraft] = useState(false);
  const [edgeLabelDraft, setEdgeLabelDraft] = useState('');

  // Visual Blanked-Tree Quiz state
  const [tqScope, setTqScope] = useState<'current' | 'all'>('current');
  const [tqHideScope, setTqHideScope] = useState<TreeQuizHideScope>('all');
  const [tqAnswerMode, setTqAnswerMode] = useState<AnswerInputMode>('type');
  const [tqActive, setTqActive] = useState(false);
  const [tqTargets, setTqTargets] = useState<Array<{ treeId: string; nodeId: string }>>([]);
  const [tqIndex, setTqIndex] = useState(0);
  const [tqSolvedKeys, setTqSolvedKeys] = useState<Set<string>>(new Set());
  const [tqWrongKeys, setTqWrongKeys] = useState<Set<string>>(new Set());
  const [tqInput, setTqInput] = useState('');
  const [tqFeedback, setTqFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [tqShowHint, setTqShowHint] = useState(false);

  // Relation Question Quiz state
  const [rqScope, setRqScope] = useState<'current' | 'all'>('current');
  const [rqAnswerMode, setRqAnswerMode] = useState<AnswerInputMode>('mcq');
  const [rqActive, setRqActive] = useState(false);
  const [rqQuestions, setRqQuestions] = useState<TreeRelationQuestion[]>([]);
  const [rqIndex, setRqIndex] = useState(0);
  const [rqCorrect, setRqCorrect] = useState(0);
  const [rqStreak, setRqStreak] = useState(0);
  const [rqInput, setRqInput] = useState('');
  const [rqFeedback, setRqFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [rqMissed, setRqMissed] = useState<Array<{ prompt: string; expected: string }>>([]);
  const [rqFinished, setRqFinished] = useState(false);

  const flashStatus = useCallback((msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => {
      setStatusMsg((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  const persistTrees = useCallback(
    async (next: SahabahTreesData, recordUndoFrom?: SahabahTreesData) => {
      if (recordUndoFrom) {
        setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY_STEPS - 1)), recordUndoFrom]);
        setRedoStack([]);
      }
      setData(next);
      setSaving(true);
      try {
        await hubApi.saveSahabahTrees(next);
      } catch {
        flashStatus('تعذر حفظ التغييرات إلى قاعدة البيانات');
      } finally {
        setSaving(false);
      }
    },
    [flashStatus]
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await hubApi.getSahabahTrees();
        if (!cancelled) {
          const trees = Array.isArray(res?.trees) ? res.trees : [];
          const activeId =
            res.activeTreeId && trees.some((t) => t.id === res.activeTreeId)
              ? res.activeTreeId
              : trees[0]?.id;
          setData({ trees, activeTreeId: activeId, stats: res.stats || {} });
        }
      } catch {
        if (!cancelled) {
          flashStatus('تعذر تحميل شجرات الأنساب');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [flashStatus]);

  const activeTree = useMemo(() => {
    return data.trees.find((t) => t.id === data.activeTreeId) || data.trees[0] || null;
  }, [data]);

  const filteredTrees = useMemo(() => {
    const q = treeSearch.trim().toLowerCase();
    if (!q) return data.trees;
    return data.trees.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        (t.description || '').toLowerCase().includes(q) ||
        t.nodes.some((n) => n.name.toLowerCase().includes(q))
    );
  }, [data.trees, treeSearch]);

  const updateActiveTree = useCallback(
    (updater: (tree: SahabahTree) => SahabahTree, withUndo = true) => {
      if (!activeTree) return;
      const now = new Date().toISOString();
      const nextTrees = data.trees.map((t) =>
        t.id === activeTree.id ? { ...updater(t), updatedAt: now } : t
      );
      void persistTrees(
        { ...data, activeTreeId: activeTree.id, trees: nextTrees },
        withUndo ? data : undefined
      );
    },
    [activeTree, data, persistTrees]
  );

  const selectedNode = useMemo(
    () => activeTree?.nodes.find((n) => n.id === selectedNodeId) || null,
    [activeTree, selectedNodeId]
  );

  const selectedEdge = useMemo(
    () => activeTree?.edges.find((e) => e.id === selectedEdgeId) || null,
    [activeTree, selectedEdgeId]
  );

  useEffect(() => {
    setEdgeLabelEditDraft(selectedEdge?.label || '');
  }, [selectedEdge?.id, selectedEdge?.label]);

  useEffect(() => {
    if (quickComposer) {
      setTimeout(() => quickInputRef.current?.focus(), 20);
    }
  }, [quickComposer?.mode, quickComposer?.anchorId, quickComposer?.nodeId, quickComposer?.direction]);

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prevSnapshot = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, data]);
    void persistTrees(prevSnapshot);
    flashStatus('تم التراجع');
  }, [undoStack, data, persistTrees, flashStatus]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const nextSnapshot = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, data]);
    void persistTrees(nextSnapshot);
    flashStatus('تمت الإعادة');
  }, [redoStack, data, persistTrees, flashStatus]);

  const canvasDims = useMemo(() => {
    const nodes = activeTree?.nodes || [];
    const maxX = nodes.reduce((acc, n) => Math.max(acc, n.x + TREE_CARD_W + 100), CANVAS_MIN_W);
    const maxY = nodes.reduce((acc, n) => Math.max(acc, n.y + TREE_CARD_H + 100), CANVAS_MIN_H);
    return { w: maxX, h: maxY };
  }, [activeTree]);

  const deleteNode = useCallback(
    (nodeId: string) => {
      updateActiveTree((tree) => {
        const nextNodes = tree.nodes.filter((n) => n.id !== nodeId);
        const nextEdges = tree.edges.filter((e) => e.fromId !== nodeId && e.toId !== nodeId);
        return {
          ...tree,
          nodes: autoArrange ? autoLayoutTree(nextNodes, nextEdges) : nextNodes,
          edges: nextEdges,
        };
      });
      if (selectedNodeId === nodeId) setSelectedNodeId(null);
      if (quickComposer?.anchorId === nodeId || quickComposer?.nodeId === nodeId) {
        setQuickComposer(null);
      }
      flashStatus('تم حذف الفرد وصلاته');
    },
    [updateActiveTree, autoArrange, selectedNodeId, quickComposer, flashStatus]
  );

  const deleteEdge = useCallback(
    (edgeId: string) => {
      updateActiveTree((tree) => {
        const nextEdges = tree.edges.filter((e) => e.id !== edgeId);
        return {
          ...tree,
          nodes: autoArrange ? autoLayoutTree(tree.nodes, nextEdges) : tree.nodes,
          edges: nextEdges,
        };
      });
      if (selectedEdgeId === edgeId) setSelectedEdgeId(null);
      flashStatus('تم حذف الصلة');
    },
    [updateActiveTree, autoArrange, selectedEdgeId, flashStatus]
  );

  // Global keyboard shortcuts inside builder (`Ctrl+Z`, `Ctrl+Y`, `Delete`/`Backspace`, `Escape`)
  useEffect(() => {
    if (subMode !== 'builder') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inInput) {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !inInput) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.key === 'Escape') {
        if (quickComposer) setQuickComposer(null);
        else if (connectMode) {
          setConnectMode(false);
          setConnectSourceId(null);
        } else {
          setSelectedNodeId(null);
          setSelectedEdgeId(null);
        }
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !inInput) {
        if (selectedNodeId) {
          e.preventDefault();
          deleteNode(selectedNodeId);
        } else if (selectedEdgeId) {
          e.preventDefault();
          deleteEdge(selectedEdgeId);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    subMode,
    handleUndo,
    handleRedo,
    quickComposer,
    connectMode,
    selectedNodeId,
    selectedEdgeId,
    deleteNode,
    deleteEdge,
  ]);

  // Tree management handlers
  const openCreateTreeModal = () => {
    setEditingTreeMeta(false);
    setTreeTitleDraft('');
    setTreeDescDraft('');
    newTreeDialogRef.current?.showModal();
  };

  const openEditTreeModal = () => {
    if (!activeTree) return;
    setEditingTreeMeta(true);
    setTreeTitleDraft(activeTree.title);
    setTreeDescDraft(activeTree.description || '');
    newTreeDialogRef.current?.showModal();
  };

  const handleTreeModalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const title = treeTitleDraft.trim();
    if (!title) return;

    if (editingTreeMeta && activeTree) {
      updateActiveTree((t) => ({
        ...t,
        title,
        description: treeDescDraft.trim(),
      }));
      flashStatus('تم تحديث بيانات الشجرة');
    } else {
      const created = createEmptyTree(title, treeDescDraft);
      const next: SahabahTreesData = {
        ...data,
        activeTreeId: created.id,
        trees: [created, ...data.trees],
      };
      void persistTrees(next, data);
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setQuickComposer(null);
      flashStatus(`تم إنشاء «${created.title}»`);
    }
    newTreeDialogRef.current?.close();
  };

  const handleDuplicateTree = () => {
    if (!activeTree) return;
    const now = new Date().toISOString();
    const idMap = new Map<string, string>();
    const newNodes = activeTree.nodes.map((n) => {
      const nid = createTreeId('n');
      idMap.set(n.id, nid);
      return { ...n, id: nid };
    });
    const newEdges = activeTree.edges
      .map((e) => {
        const nf = idMap.get(e.fromId);
        const nt = idMap.get(e.toId);
        if (!nf || !nt) return null;
        return { ...e, id: createTreeId('e'), fromId: nf, toId: nt };
      })
      .filter(Boolean) as SahabahTreeEdge[];

    const dup: SahabahTree = {
      ...activeTree,
      id: createTreeId('tree'),
      title: `${activeTree.title} (نسخة)`,
      nodes: newNodes,
      edges: newEdges,
      createdAt: now,
      updatedAt: now,
    };
    void persistTrees({ ...data, activeTreeId: dup.id, trees: [dup, ...data.trees] }, data);
    flashStatus('تم نسخ الشجرة');
  };

  const confirmDeleteActiveTree = () => {
    if (!activeTree) return;
    const remaining = data.trees.filter((t) => t.id !== activeTree.id);
    void persistTrees({ ...data, activeTreeId: remaining[0]?.id, trees: remaining }, data);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setQuickComposer(null);
    deleteTreeDialogRef.current?.close();
    flashStatus('تم حذف الشجرة');
  };

  // Inline Quick-Add & Edit Helpers
  const openQuickAddRelative = (
    anchor: SahabahTreeNode,
    relation: SahabahTreeRelation,
    direction: 'child' | 'parent' | 'peer'
  ) => {
    setSelectedNodeId(anchor.id);
    setSelectedEdgeId(null);
    setQuickComposer({
      mode: 'add_relative',
      anchorId: anchor.id,
      anchorName: anchor.name,
      relation,
      direction,
      name: '',
      aliasesText: '',
      role: relation === 'spouse' ? (anchor.role === 'sahabiyah' ? 'sahabi' : 'sahabiyah') : 'sahabi',
      note: '',
      showExtra: false,
    });
  };

  const openQuickEditNode = (node: SahabahTreeNode) => {
    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);
    setQuickComposer({
      mode: 'edit',
      nodeId: node.id,
      name: node.name,
      aliasesText: (node.aliases || []).join('، '),
      role: node.role,
      note: node.note || '',
      showExtra: Boolean(node.note || (node.aliases && node.aliases.length > 0)),
    });
  };

  const handleStarterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTree) return;
    const names = splitQuickNamesInput(starterName);
    if (names.length === 0) return;
    const createdNodes: SahabahTreeNode[] = names.map((nm, idx) => ({
      id: createTreeId('n'),
      name: nm,
      aliases: [],
      role: starterRole,
      note: '',
      x: 340 + idx * (TREE_CARD_W + 46),
      y: 70,
    }));
    updateActiveTree((tree) => ({
      ...tree,
      nodes: autoArrange ? autoLayoutTree([...tree.nodes, ...createdNodes], tree.edges) : [...tree.nodes, ...createdNodes],
    }));
    setSelectedNodeId(createdNodes[0].id);
    setStarterName('');
    flashStatus(`تمت إضافة «${names.join('، ')}»`);
  };

  const handleQuickComposerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickComposer || !activeTree) return;

    const aliases = quickComposer.aliasesText
      .split(/[،,]/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (quickComposer.mode === 'edit' && quickComposer.nodeId) {
      const cleanName = quickComposer.name.trim();
      if (!cleanName) return;
      updateActiveTree((tree) => ({
        ...tree,
        nodes: tree.nodes.map((n) =>
          n.id === quickComposer.nodeId
            ? { ...n, name: cleanName, aliases, role: quickComposer.role, note: quickComposer.note.trim() }
            : n
        ),
      }));
      setQuickComposer(null);
      flashStatus('تم حفظ التعديل');
      return;
    }

    const names = splitQuickNamesInput(quickComposer.name);
    if (names.length === 0) return;

    if (
      quickComposer.mode === 'add_relative' &&
      quickComposer.anchorId &&
      quickComposer.relation
    ) {
      const anchor = activeTree.nodes.find((n) => n.id === quickComposer.anchorId);
      const isParentDir = quickComposer.direction === 'parent';
      const newNodes: SahabahTreeNode[] = [];
      const newEdges: SahabahTreeEdge[] = [];

      names.forEach((cleanName, idx) => {
        let baseX = (anchor?.x ?? 360) + idx * (TREE_CARD_W + 32);
        let baseY = anchor?.y ?? 140;
        if (quickComposer.direction === 'child') baseY += 178;
        else if (isParentDir) baseY = Math.max(40, baseY - 178);
        else baseX += TREE_CARD_W + 36;

        const created: SahabahTreeNode = {
          id: createTreeId('n'),
          name: cleanName,
          aliases: names.length === 1 ? aliases : [],
          role: quickComposer.role,
          note: names.length === 1 ? quickComposer.note.trim() : '',
          x: Math.max(24, baseX),
          y: Math.max(24, baseY),
        };
        const fromId = isParentDir ? created.id : quickComposer.anchorId!;
        const toId = isParentDir ? quickComposer.anchorId! : created.id;
        const fromRole = isParentDir ? created.role : anchor?.role;

        newNodes.push(created);
        newEdges.push({
          id: createTreeId('e'),
          fromId,
          toId,
          relation: quickComposer.relation!,
          label: getRelationDefaultLabel(quickComposer.relation!, fromRole),
        });
      });

      updateActiveTree((tree) => {
        const mergedNodes = [...tree.nodes, ...newNodes];
        const mergedEdges = [...tree.edges, ...newEdges];
        return {
          ...tree,
          nodes: autoArrange ? autoLayoutTree(mergedNodes, mergedEdges) : mergedNodes,
          edges: mergedEdges,
        };
      });
      setSelectedNodeId(newNodes[newNodes.length - 1].id);
      setQuickComposer(null);
      flashStatus(
        names.length > 1
          ? `تمت إضافة ${names.length} أفراد وربطهم بالشجرة`
          : `تمت إضافة «${names[0]}» وربطه`
      );
      return;
    }

    // Standalone add (supports comma-separated bulk entry!)
    const createdNodes: SahabahTreeNode[] = names.map((cleanName, idx) => {
      const totalIdx = activeTree.nodes.length + idx;
      const col = totalIdx % 3;
      const row = Math.floor(totalIdx / 3);
      return {
        id: createTreeId('n'),
        name: cleanName,
        aliases: names.length === 1 ? aliases : [],
        role: quickComposer.role,
        note: names.length === 1 ? quickComposer.note.trim() : '',
        x: 160 + col * (TREE_CARD_W + 46),
        y: 80 + row * 170,
      };
    });

    updateActiveTree((tree) => {
      const mergedNodes = [...tree.nodes, ...createdNodes];
      return {
        ...tree,
        nodes: autoArrange ? autoLayoutTree(mergedNodes, tree.edges) : mergedNodes,
      };
    });
    setSelectedNodeId(createdNodes[0].id);
    setQuickComposer(null);
    flashStatus(names.length > 1 ? `تمت إضافة ${names.length} أفراد` : `تمت إضافة «${names[0]}»`);
  };

  // Edge authoring handlers
  const handleConnectSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTree || !connectSourceId || !pendingConnectTargetId) return;
    if (connectSourceId === pendingConnectTargetId) return;

    const fromId = edgeFlipDraft ? pendingConnectTargetId : connectSourceId;
    const toId = edgeFlipDraft ? connectSourceId : pendingConnectTargetId;
    const fromNode = activeTree.nodes.find((n) => n.id === fromId);
    const label =
      edgeLabelDraft.trim() || getRelationDefaultLabel(edgeRelationDraft, fromNode?.role);

    const nextEdge: SahabahTreeEdge = {
      id: createTreeId('e'),
      fromId,
      toId,
      relation: edgeRelationDraft,
      label,
    };

    updateActiveTree((tree) => {
      const nextEdges = [...tree.edges, nextEdge];
      return {
        ...tree,
        nodes: autoArrange ? autoLayoutTree(tree.nodes, nextEdges) : tree.nodes,
        edges: nextEdges,
      };
    });

    setConnectMode(false);
    setConnectSourceId(null);
    setPendingConnectTargetId(null);
    setEdgeFlipDraft(false);
    setEdgeLabelDraft('');
    edgeDialogRef.current?.close();
    flashStatus('تم الربط بنجاح');
  };

  const flipEdgeDirection = (edgeId: string) => {
    updateActiveTree((tree) => {
      const nextEdges = tree.edges.map((e) =>
        e.id === edgeId ? { ...e, fromId: e.toId, toId: e.fromId } : e
      );
      return {
        ...tree,
        nodes: autoArrange ? autoLayoutTree(tree.nodes, nextEdges) : tree.nodes,
        edges: nextEdges,
      };
    });
  };

  const saveEdgeLabelEdit = () => {
    if (!selectedEdge) return;
    updateActiveTree((tree) => ({
      ...tree,
      edges: tree.edges.map((e) =>
        e.id === selectedEdge.id ? { ...e, label: edgeLabelEditDraft.trim() || undefined } : e
      ),
    }));
    flashStatus('تم تحديث تسمية الصلة');
  };

  const handleAutoLayout = () => {
    if (!activeTree) return;
    updateActiveTree((tree) => ({
      ...tree,
      nodes: autoLayoutTree(tree.nodes, tree.edges),
    }));
    flashStatus('تم ترتيب الشجرة والأجيال');
  };

  const centerViewportOnNodes = useCallback((nodes: SahabahTreeNode[], targetZoom: number) => {
    const scroller = canvasScrollRef.current;
    if (!scroller || nodes.length === 0) return;
    const minX = Math.min(...nodes.map((n) => n.x));
    const maxX = Math.max(...nodes.map((n) => n.x + TREE_CARD_W));
    const minY = Math.min(...nodes.map((n) => n.y));
    const maxY = Math.max(...nodes.map((n) => n.y + TREE_CARD_H));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    if (Math.abs(zoomRef.current - targetZoom) < 0.005) {
      scroller.scrollLeft = Math.max(0, centerX * targetZoom - scroller.clientWidth / 2);
      scroller.scrollTop = Math.max(0, centerY * targetZoom - scroller.clientHeight / 2);
    } else {
      pendingScrollTargetRef.current = { mode: 'center', centerX, centerY };
      setZoom(targetZoom);
    }
  }, []);

  const handleFitToScreen = useCallback(() => {
    if (!activeTree || !canvasScrollRef.current || activeTree.nodes.length === 0) {
      setZoom(1);
      return;
    }
    const scroller = canvasScrollRef.current;
    const minX = Math.min(...activeTree.nodes.map((n) => n.x));
    const maxX = Math.max(...activeTree.nodes.map((n) => n.x + TREE_CARD_W));
    const minY = Math.min(...activeTree.nodes.map((n) => n.y));
    const maxY = Math.max(...activeTree.nodes.map((n) => n.y + TREE_CARD_H));
    const treeW = Math.max(240, maxX - minX + 100);
    const treeH = Math.max(200, maxY - minY + 100);
    const fitZ = Number(
      Math.min(
        1.25,
        Math.max(MIN_TREE_ZOOM, Math.min(scroller.clientWidth / treeW, scroller.clientHeight / treeH))
      ).toFixed(2)
    );
    centerViewportOnNodes(activeTree.nodes, fitZ);
  }, [activeTree, centerViewportOnNodes]);

  const handleCentralizeAll = useCallback(() => {
    if (!activeTree || activeTree.nodes.length === 0) {
      setZoom(1);
      return;
    }
    const arranged = autoArrange
      ? autoLayoutTree(activeTree.nodes, activeTree.edges)
      : activeTree.nodes;
    const centeredNodes = centerNodesInCanvas(arranged, CANVAS_MIN_W, CANVAS_MIN_H);

    updateActiveTree((tree) => ({
      ...tree,
      nodes: centeredNodes,
    }));

    const scroller = canvasScrollRef.current;
    if (scroller) {
      const minX = Math.min(...centeredNodes.map((n) => n.x));
      const maxX = Math.max(...centeredNodes.map((n) => n.x + TREE_CARD_W));
      const minY = Math.min(...centeredNodes.map((n) => n.y));
      const maxY = Math.max(...centeredNodes.map((n) => n.y + TREE_CARD_H));
      const treeW = Math.max(240, maxX - minX + 100);
      const treeH = Math.max(200, maxY - minY + 100);
      const fitZ = Number(
        Math.min(
          1.15,
          Math.max(MIN_TREE_ZOOM, Math.min(scroller.clientWidth / treeW, scroller.clientHeight / treeH))
        ).toFixed(2)
      );
      requestAnimationFrame(() => centerViewportOnNodes(centeredNodes, fitZ));
    }
    flashStatus('تم توسيط الشجرة وجميع البطاقات');
  }, [activeTree, autoArrange, updateActiveTree, centerViewportOnNodes, flashStatus]);

  // Apply cursor-anchored wheel zoom or center-fit scroll cleanly after zoom layout commit
  useLayoutEffect(() => {
    const pending = pendingScrollTargetRef.current;
    const scroller = canvasScrollRef.current;
    if (!pending || !scroller) return;
    pendingScrollTargetRef.current = null;

    if (pending.mode === 'wheel') {
      const surfaceEl = canvasSurfaceRef.current;
      if (surfaceEl) {
        const scrollerRect = scroller.getBoundingClientRect();
        const surfaceRect = surfaceEl.getBoundingClientRect();
        const relSurfaceLeft = surfaceRect.left - scrollerRect.left + scroller.scrollLeft;
        const relSurfaceTop = surfaceRect.top - scrollerRect.top + scroller.scrollTop;
        scroller.scrollLeft = Math.max(
          0,
          relSurfaceLeft + pending.canvasX * zoom - pending.offsetX
        );
        scroller.scrollTop = Math.max(
          0,
          relSurfaceTop + pending.canvasY * zoom - pending.offsetY
        );
      }
    } else if (pending.mode === 'center') {
      scroller.scrollLeft = Math.max(
        0,
        pending.centerX * zoom - scroller.clientWidth / 2
      );
      scroller.scrollTop = Math.max(
        0,
        pending.centerY * zoom - scroller.clientHeight / 2
      );
    }
  }, [zoom]);

  // Mouse scroll-wheel zoom (cursor-anchored, non-passive so wheel stops page scroll cleanly)
  useEffect(() => {
    const scroller = canvasScrollRef.current;
    if (!scroller || subMode === 'relation-quiz') return;

    const onWheel = (e: WheelEvent) => {
      const targetEl = e.target as HTMLElement | null;
      if (
        targetEl?.closest?.(
          'input, textarea, select, [data-no-wheel-zoom="true"]'
        )
      ) {
        return;
      }
      if (e.deltaY === 0) return;
      e.preventDefault();

      const oldZoom = zoomRef.current;
      const stepFactor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      const nextZoom = Number(
        Math.min(MAX_TREE_ZOOM, Math.max(MIN_TREE_ZOOM, oldZoom * stepFactor)).toFixed(3)
      );
      if (Math.abs(nextZoom - oldZoom) < 0.001) return;

      const surfaceEl = canvasSurfaceRef.current;
      const scrollerRect = scroller.getBoundingClientRect();
      if (surfaceEl) {
        const surfaceRect = surfaceEl.getBoundingClientRect();
        pendingScrollTargetRef.current = {
          mode: 'wheel',
          canvasX: (e.clientX - surfaceRect.left) / oldZoom,
          canvasY: (e.clientY - surfaceRect.top) / oldZoom,
          offsetX: e.clientX - scrollerRect.left,
          offsetY: e.clientY - scrollerRect.top,
        };
      }
      setZoom(nextZoom);
    };

    scroller.addEventListener('wheel', onWheel, { passive: false });
    return () => scroller.removeEventListener('wheel', onWheel);
  }, [loading, subMode, activeTree?.id]);

  // Drag-and-drop node movement
  const handleNodePointerDown = (e: React.PointerEvent, node: SahabahTreeNode) => {
    if (subMode !== 'builder') return;
    e.stopPropagation();

    if (connectMode) {
      if (!connectSourceId) {
        setConnectSourceId(node.id);
        setSelectedNodeId(node.id);
        return;
      }
      if (connectSourceId !== node.id) {
        setPendingConnectTargetId(node.id);
        setEdgeRelationDraft('parent_child');
        setEdgeFlipDraft(false);
        setEdgeLabelDraft('');
        edgeDialogRef.current?.showModal();
      } else {
        setConnectSourceId(null);
        setConnectMode(false);
      }
      return;
    }

    if (e.button !== 0) return;
    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);

    dragRef.current = {
      nodeId: node.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: node.x,
      origY: node.y,
      moved: false,
      snapshotBeforeMove: data,
    };
  };

  const handleNodePointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || !activeTree) return;
    const dx = (e.clientX - drag.startX) / zoom;
    const dy = (e.clientY - drag.startY) / zoom;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      if (!drag.moved) {
        drag.moved = true;
        try {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      }
    }
    if (!drag.moved) return;

    const nx = Math.max(16, Math.round(drag.origX + dx));
    const ny = Math.max(16, Math.round(drag.origY + dy));

    setData((prev) => ({
      ...prev,
      trees: prev.trees.map((t) =>
        t.id === activeTree.id
          ? {
              ...t,
              nodes: t.nodes.map((n) => (n.id === drag.nodeId ? { ...n, x: nx, y: ny } : n)),
            }
          : t
      ),
    }));
  };

  const handleNodePointerUp = (e: React.PointerEvent, node: SahabahTreeNode) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }

    if (drag.moved && activeTree) {
      setData((prev) => {
        const nextTrees = prev.trees.map((t) =>
          t.id === activeTree.id ? { ...t, updatedAt: new Date().toISOString() } : t
        );
        const nextData = { ...prev, trees: nextTrees };
        void persistTrees(nextData, drag.snapshotBeforeMove);
        return nextData;
      });
    } else if (studyMaskAll) {
      setStudyRevealedIds((prev) => {
        const next = new Set(prev);
        if (next.has(node.id)) next.delete(node.id);
        else next.add(node.id);
        return next;
      });
    }
  };

  // Background drag-to-pan
  const handleCanvasBgPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !canvasScrollRef.current) return;
    panRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origScrollLeft: canvasScrollRef.current.scrollLeft,
      origScrollTop: canvasScrollRef.current.scrollTop,
      moved: false,
    };
  };

  const handleCanvasBgPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || !canvasScrollRef.current) return;
    const dx = e.clientX - pan.startX;
    const dy = e.clientY - pan.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      pan.moved = true;
    }
    if (!pan.moved) return;
    canvasScrollRef.current.scrollLeft = pan.origScrollLeft - dx;
    canvasScrollRef.current.scrollTop = pan.origScrollTop - dy;
  };

  const handleCanvasBgPointerUp = () => {
    const pan = panRef.current;
    panRef.current = null;
    if (!pan || !pan.moved) {
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
    }
  };

  // Export / Import JSON + Export SVG
  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sahabah_trees_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportSvg = () => {
    if (!activeTree) return;
    const svg = buildTreeSvgMarkup(activeTree);
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safe = activeTree.title.replace(/[/\\?%*:|"<>]/g, '_').slice(0, 40) || 'tree';
    a.download = `${safe}.svg`;
    a.click();
    URL.revokeObjectURL(url);
    flashStatus('تم حفظ رسم الشجرة (SVG)');
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<SahabahTreesData>;
      if (!Array.isArray(parsed?.trees)) {
        flashStatus('صيغة ملف الشجرات غير صالحة');
        return;
      }
      const existingIds = new Set(data.trees.map((t) => t.id));
      const merged = [...data.trees];
      let added = 0;
      for (const t of parsed.trees) {
        if (!t || !t.title || !Array.isArray(t.nodes)) continue;
        const normalizedEdges = Array.isArray(t.edges) ? t.edges : [];
        const safeTree: SahabahTree = existingIds.has(t.id)
          ? { ...t, id: createTreeId('tree'), edges: normalizedEdges }
          : { ...t, edges: normalizedEdges };
        merged.push(safeTree);
        added++;
      }
      await persistTrees(
        { ...data, activeTreeId: data.activeTreeId || merged[0]?.id, trees: merged },
        data
      );
      flashStatus(`تم استيراد ${added} شجرة بنجاح`);
    } catch {
      flashStatus('تعذر قراءة ملف الاستيراد');
    } finally {
      e.target.value = '';
    }
  };

  // =========================================================================
  // Quiz 1: Visual Blanked-Tree Quiz Logic
  // =========================================================================
  const startTreeQuiz = () => {
    const poolTrees = tqScope === 'all' ? data.trees : activeTree ? [activeTree] : [];
    const pairs: Array<{ treeId: string; nodeId: string }> = [];
    for (const t of poolTrees) {
      for (const n of t.nodes) {
        pairs.push({ treeId: t.id, nodeId: n.id });
      }
    }
    if (pairs.length === 0) {
      flashStatus('أضف أفراداً للشجرة أولاً لبدء الاختبار');
      return;
    }
    const shuffled = [...pairs].sort(() => Math.random() - 0.5);
    const limited =
      tqHideScope === 'single'
        ? shuffled.slice(0, Math.min(shuffled.length, 10))
        : tqHideScope === 'half'
        ? shuffled.slice(0, Math.max(1, Math.ceil(shuffled.length / 2)))
        : shuffled;

    setTqTargets(limited);
    setTqIndex(0);
    setTqSolvedKeys(new Set());
    setTqWrongKeys(new Set());
    setTqInput('');
    setTqFeedback(null);
    setTqShowHint(false);
    setTqActive(true);
    if (limited[0] && limited[0].treeId !== activeTree?.id) {
      setData((prev) => ({ ...prev, activeTreeId: limited[0].treeId }));
    }
  };

  const currentTqTarget = useMemo(() => {
    if (!tqActive || tqIndex >= tqTargets.length) return null;
    const ref = tqTargets[tqIndex];
    const tree = data.trees.find((t) => t.id === ref.treeId);
    const node = tree?.nodes.find((n) => n.id === ref.nodeId);
    if (!tree || !node) return null;
    return { tree, node, key: `${tree.id}:${node.id}` };
  }, [tqActive, tqIndex, tqTargets, data.trees]);

  useEffect(() => {
    if (subMode === 'tree-quiz' && currentTqTarget && currentTqTarget.tree.id !== activeTree?.id) {
      setData((prev) => ({ ...prev, activeTreeId: currentTqTarget.tree.id }));
    }
  }, [subMode, currentTqTarget, activeTree?.id]);

  const currentTqMcqOptions = useMemo(() => {
    if (!currentTqTarget) return [];
    const allNames = Array.from(
      new Set(data.trees.flatMap((t) => t.nodes.map((n) => n.name)))
    ).filter((name) => !matchesNodeName(name, currentTqTarget.node));
    const distractors = [...allNames].sort(() => Math.random() - 0.5).slice(0, 3);
    return [currentTqTarget.node.name, ...distractors].sort(() => Math.random() - 0.5);
  }, [currentTqTarget, data.trees]);

  const hiddenQuizNodeIdsInActiveTree = useMemo(() => {
    if (subMode !== 'tree-quiz' || !tqActive || !activeTree) return new Set<string>();
    const set = new Set<string>();
    if (tqHideScope === 'single') {
      if (currentTqTarget && currentTqTarget.tree.id === activeTree.id) {
        set.add(currentTqTarget.node.id);
      }
      return set;
    }
    for (const t of tqTargets) {
      const k = `${t.treeId}:${t.nodeId}`;
      if (t.treeId === activeTree.id && !tqSolvedKeys.has(k)) {
        set.add(t.nodeId);
      }
    }
    return set;
  }, [subMode, tqActive, activeTree, tqHideScope, currentTqTarget, tqTargets, tqSolvedKeys]);

  const advanceTreeQuiz = useCallback(
    (nextIdx: number, nextSolved: Set<string>, nextWrong: Set<string>) => {
      if (nextIdx >= tqTargets.length) {
        const correctCount = nextSolved.size;
        const pct = tqTargets.length > 0 ? Math.round((correctCount / tqTargets.length) * 100) : 0;
        if (activeTree) {
          updateActiveTree((t) => ({
            ...t,
            stats: {
              quizzesCompleted: (t.stats?.quizzesCompleted || 0) + 1,
              bestScore: Math.max(t.stats?.bestScore || 0, pct),
              totalAnswered: (t.stats?.totalAnswered || 0) + tqTargets.length,
              correctAnswers: (t.stats?.correctAnswers || 0) + correctCount,
              lastTestedAt: new Date().toISOString(),
            },
          }), false);
        }
        setTqIndex(nextIdx);
        return;
      }
      setTqIndex(nextIdx);
      setTqInput('');
      setTqFeedback(null);
      setTqShowHint(false);
    },
    [tqTargets.length, activeTree, updateActiveTree]
  );

  const quizTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (quizTimeoutRef.current) clearTimeout(quizTimeoutRef.current);
    };
  }, []);

  const submitTreeQuizAnswer = (candidate: string) => {
    if (!currentTqTarget) return;
    if (matchesNodeName(candidate, currentTqTarget.node)) {
      const nextSolved = new Set(tqSolvedKeys);
      nextSolved.add(currentTqTarget.key);
      setTqSolvedKeys(nextSolved);
      setTqFeedback({ ok: true, msg: `أحسنت! الإجابة الصحيحة: ${currentTqTarget.node.name}` });
      if (quizTimeoutRef.current) clearTimeout(quizTimeoutRef.current);
      quizTimeoutRef.current = setTimeout(() => {
        advanceTreeQuiz(tqIndex + 1, nextSolved, tqWrongKeys);
      }, 750);
    } else {
      const nextWrong = new Set(tqWrongKeys);
      nextWrong.add(currentTqTarget.key);
      setTqWrongKeys(nextWrong);
      setTqFeedback({
        ok: false,
        msg: 'إجابة غير مطابقة — حاول مرة أخرى أو اضغط «تلميح» / «إظهار»',
      });
    }
  };

  const skipRevealTreeQuizItem = () => {
    if (!currentTqTarget) return;
    const nextWrong = new Set(tqWrongKeys);
    nextWrong.add(currentTqTarget.key);
    setTqWrongKeys(nextWrong);
    setTqFeedback({ ok: false, msg: `الاسم الصحيح: ${currentTqTarget.node.name}` });
    if (quizTimeoutRef.current) clearTimeout(quizTimeoutRef.current);
    quizTimeoutRef.current = setTimeout(() => {
      advanceTreeQuiz(tqIndex + 1, tqSolvedKeys, nextWrong);
    }, 950);
  };

  // =========================================================================
  // Quiz 2: Relationship Question Quiz Logic
  // =========================================================================
  const startRelationQuiz = () => {
    const poolTrees = rqScope === 'all' ? data.trees : activeTree ? [activeTree] : [];
    const qs = generateRelationQuestions(poolTrees);
    if (qs.length === 0) {
      flashStatus('أضف صلات قرابة بين الأفراد في الشجرة أولاً لإنشاء أسئلة');
      return;
    }
    setRqQuestions(qs);
    setRqIndex(0);
    setRqCorrect(0);
    setRqStreak(0);
    setRqInput('');
    setRqFeedback(null);
    setRqMissed([]);
    setRqFinished(false);
    setRqActive(true);
  };

  const currentRq = rqActive && rqIndex < rqQuestions.length ? rqQuestions[rqIndex] : null;

  const submitRelationQuizAnswer = (candidate: string) => {
    if (!currentRq || rqFeedback) return;
    const ok =
      currentRq.kind === 'relation_label'
        ? candidate.trim() === currentRq.correctLabel
        : currentRq.acceptedNodes.some((n) => matchesNodeName(candidate, n));

    const nextCorrect = ok ? rqCorrect + 1 : rqCorrect;
    const nextStreak = ok ? rqStreak + 1 : 0;
    const nextMissed = ok
      ? rqMissed
      : [...rqMissed, { prompt: currentRq.prompt, expected: currentRq.correctLabel }];

    setRqCorrect(nextCorrect);
    setRqStreak(nextStreak);
    setRqMissed(nextMissed);
    setRqFeedback({
      ok,
      msg: ok ? `ممتاز! (${currentRq.correctLabel})` : `الصواب: ${currentRq.correctLabel}`,
    });

    if (quizTimeoutRef.current) clearTimeout(quizTimeoutRef.current);
    quizTimeoutRef.current = setTimeout(() => {
      if (rqIndex + 1 >= rqQuestions.length) {
        setRqFinished(true);
        const pct = Math.round((nextCorrect / rqQuestions.length) * 100);
        if (activeTree && rqScope === 'current') {
          updateActiveTree((t) => ({
            ...t,
            stats: {
              quizzesCompleted: (t.stats?.quizzesCompleted || 0) + 1,
              bestScore: Math.max(t.stats?.bestScore || 0, pct),
              totalAnswered: (t.stats?.totalAnswered || 0) + rqQuestions.length,
              correctAnswers: (t.stats?.correctAnswers || 0) + nextCorrect,
              lastTestedAt: new Date().toISOString(),
            },
          }), false);
        }
      } else {
        setRqIndex(rqIndex + 1);
        setRqInput('');
        setRqFeedback(null);
      }
    }, ok ? 800 : 1200);
  };

  const handleSubTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    const order: StudioSubMode[] = ['builder', 'tree-quiz', 'relation-quiz'];
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setSubMode(order[(idx + 1) % order.length]);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setSubMode(order[(idx - 1 + order.length) % order.length]);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#efe7d8] text-[#17302b] font-bold">
        جاري تحميل شجرات الأنساب...
      </div>
    );
  }

  return (
    <div
      dir="rtl"
      className="flex-1 h-full w-full flex overflow-hidden bg-[#efe7d8] text-[#17302b] select-none"
    >
      {/* ==================== COLLAPSIBLE SIDEBAR ==================== */}
      {!sidebarCollapsed && (
        <aside className="w-68 shrink-0 bg-[#fbf8f0] border-l border-[#d9cba8] flex flex-col overflow-hidden">
          <div className="p-3 border-b border-[#d9cba8] bg-[#f3eddd] flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#123832] flex items-center gap-1.5">
                <GitBranch className="w-4 h-4 text-[#b4892f]" />
                شجرات الأنساب ({data.trees.length})
              </h2>
              <button
                type="button"
                id="sahabah-new-tree-btn"
                onClick={openCreateTreeModal}
                className="px-2.5 py-1 rounded-lg bg-[#123832] hover:bg-[#1e4c44] text-[#fbf8f0] text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                جديدة
              </button>
            </div>

            <search>
              <input
                type="search"
                value={treeSearch}
                onChange={(e) => setTreeSearch(e.target.value)}
                placeholder="ابحث عن شجرة أو صحابي..."
                aria-label="ابحث في شجرات الأنساب"
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#fbf8f0] border border-[#d9cba8] text-xs text-[#17302b] focus:outline-none focus:border-[#b4892f]"
              />
            </search>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1.5 custom-scrollbar">
            {filteredTrees.length === 0 ? (
              <div className="text-center py-8 px-3 text-xs text-[#52685f]">
                لا توجد شجرات مطابقة. اضغط «+ جديدة» لإنشاء شجرة.
              </div>
            ) : (
              filteredTrees.map((tree) => {
                const isSelected = activeTree?.id === tree.id;
                return (
                  <button
                    key={tree.id}
                    type="button"
                    onClick={() => {
                      const nextData = { ...data, activeTreeId: tree.id };
                      void persistTrees(nextData);
                      setSelectedNodeId(null);
                      setSelectedEdgeId(null);
                      setConnectSourceId(null);
                      setQuickComposer(null);
                      setStudyRevealedIds(new Set());
                    }}
                    className={`w-full text-right p-2.5 rounded-xl border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#123832] text-[#fbf8f0] border-[#b4892f] shadow-sm'
                        : 'bg-[#fbf8f0] hover:bg-[#f3eddd] text-[#17302b] border-[#d9cba8]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-bold leading-[1.65] py-0.5 line-clamp-2">{tree.title}</span>
                      {tree.stats && tree.stats.bestScore > 0 && (
                        <span
                          className={`shrink-0 px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                            isSelected
                              ? 'bg-[#b4892f] text-[#fbf8f0]'
                              : 'bg-[#e1f0e7] text-[#2f7d5a]'
                          }`}
                        >
                          {tree.stats.bestScore}%
                        </span>
                      )}
                    </div>
                    <div
                      className={`mt-1.5 flex items-center gap-3 text-[11px] ${
                        isSelected ? 'text-[#e2c98c]' : 'text-[#52685f]'
                      }`}
                    >
                      <span className="flex items-center gap-1">
                        <Users className="w-3 h-3" />
                        {tree.nodes.length} أفراد
                      </span>
                      <span className="flex items-center gap-1">
                        <Link2 className="w-3 h-3" />
                        {tree.edges.length} صلات
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="p-2 border-t border-[#d9cba8] bg-[#f3eddd] flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={handleExportJson}
              title="تصدير جميع الشجرات كـ JSON"
              className="flex-1 py-1.5 px-2 rounded-lg bg-[#fbf8f0] hover:bg-white border border-[#d9cba8] text-[11px] font-bold text-[#17302b] flex items-center justify-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#123832]" />
              تصدير
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              title="استيراد ملف JSON"
              className="flex-1 py-1.5 px-2 rounded-lg bg-[#fbf8f0] hover:bg-white border border-[#d9cba8] text-[11px] font-bold text-[#17302b] flex items-center justify-center gap-1 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-[#123832]" />
              استيراد
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportJson}
              className="hidden"
            />
          </div>
        </aside>
      )}

      {/* ==================== MAIN STUDIO AREA ==================== */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0 relative">
        {!activeTree ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
            <GitBranch className="w-12 h-12 text-[#b4892f]" />
            <h3 className="text-lg font-bold text-[#123832]">ابدأ بإنشاء أول شجرة أنساب</h3>
            <p className="text-xs text-[#52685f] max-w-md leading-relaxed">
              ارسم شجرات عائلات الصحابة والتابعين بسهولة: أضف الأفراد بنقرة واحدة من داخل كل بطاقة، واختبر حفظك فيها.
            </p>
            <button
              type="button"
              onClick={openCreateTreeModal}
              className="px-4 py-2 rounded-xl bg-[#123832] text-[#fbf8f0] text-sm font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              إنشاء شجرة جديدة
            </button>
          </div>
        ) : (
          <>
            {/* Top Bar: Collapse Toggle + Title + Sub-mode Tabs */}
            <header className="px-3.5 py-2 bg-[#fbf8f0] border-b border-[#d9cba8] flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => setSidebarCollapsed((c) => !c)}
                  title={sidebarCollapsed ? 'إظهار قائمة الشجرات' : 'طيّ قائمة الشجرات'}
                  className="p-1.5 rounded-lg bg-[#f3eddd] hover:bg-[#e6dcc6] text-[#123832] cursor-pointer"
                >
                  {sidebarCollapsed ? <PanelRightOpen className="w-4 h-4" /> : <PanelRightClose className="w-4 h-4" />}
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h2 className="text-sm sm:text-base font-bold text-[#123832] truncate leading-[1.65] py-0.5">{activeTree.title}</h2>
                    <button
                      type="button"
                      onClick={openEditTreeModal}
                      title="تعديل اسم الشجرة ووصفها"
                      className="p-1 rounded-md hover:bg-[#e6dcc6] text-[#52685f] cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleDuplicateTree}
                      title="نسخ الشجرة"
                      className="p-1 rounded-md hover:bg-[#e6dcc6] text-[#52685f] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleExportSvg}
                      title="حفظ رسم الشجرة كصورة SVG"
                      className="p-1 rounded-md hover:bg-[#e6dcc6] text-[#123832] cursor-pointer"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteTreeDialogRef.current?.showModal()}
                      title="حذف الشجرة"
                      className="p-1 rounded-md hover:bg-[#f6e7e3] text-[#b1503f] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                    {saving && <span className="text-[11px] text-[#8c6a22]">جاري الحفظ...</span>}
                    {statusMsg && (
                      <span
                        role="status"
                        aria-live="polite"
                        className="px-2 py-0.5 rounded-full bg-[#e1f0e7] text-[#2f7d5a] text-[11px] font-bold"
                      >
                        {statusMsg}
                      </span>
                    )}
                  </div>
                  {activeTree.description && (
                    <p className="text-[11px] text-[#52685f] truncate leading-[1.6] py-0.5 max-w-xl">
                      {activeTree.description}
                    </p>
                  )}
                </div>
              </div>

              <div
                role="tablist"
                aria-label="أوضاع شجرة الأنساب"
                className="flex items-center gap-1 bg-[#f3eddd] p-1 rounded-xl border border-[#d9cba8] overflow-x-auto"
              >
                {(
                  [
                    { id: 'builder', label: 'بناء ومراجعة', icon: LayoutGrid },
                    { id: 'tree-quiz', label: 'إكمال الشجرة', icon: Sparkles },
                    { id: 'relation-quiz', label: 'اختبار القرابة', icon: HelpCircle },
                  ] as const
                ).map((t, idx) => {
                  const Icon = t.icon;
                  const active = subMode === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSubMode(t.id)}
                      onKeyDown={(e) => handleSubTabKeyDown(e, idx)}
                      className={`relative px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#123832] text-[#fbf8f0] border-b-[3px] border-[#b4892f]'
                          : 'text-[#17302b] hover:bg-[#e6dcc6]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </header>

            {/* ==================== BUILDER TOOLBAR ==================== */}
            {subMode === 'builder' && (
              <>
                <div className="px-3.5 py-2 bg-[#f3eddd] border-b border-[#d9cba8] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      id="sahabah-add-person-btn"
                      onClick={() =>
                        setQuickComposer({
                          mode: 'create_standalone',
                          name: '',
                          aliasesText: '',
                          role: 'sahabi',
                          note: '',
                          showExtra: false,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-[#123832] hover:bg-[#1e4c44] text-[#fbf8f0] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5 text-[#e2c98c]" />
                      + إضافة شخص
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (connectMode) {
                          setConnectMode(false);
                          setConnectSourceId(null);
                        } else {
                          setConnectMode(true);
                          setConnectSourceId(selectedNode?.id || null);
                        }
                      }}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border flex items-center gap-1.5 cursor-pointer ${
                        connectMode
                          ? 'bg-[#b4892f] text-[#fbf8f0] border-[#8c6a22]'
                          : 'bg-[#fbf8f0] hover:bg-white text-[#17302b] border-[#d9cba8]'
                      }`}
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      {connectMode
                        ? connectSourceId
                          ? 'اختر الشخص الثاني (إلغاء)'
                          : 'اختر الأول ثم الثاني (إلغاء)'
                        : 'ربط بين اثنين'}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setAutoArrange((prev) => {
                          const next = !prev;
                          if (next && activeTree) {
                            updateActiveTree((t) => ({ ...t, nodes: autoLayoutTree(t.nodes, t.edges) }));
                          }
                          return next;
                        });
                      }}
                      title="يعيد ترتيب البطاقات تلقائياً بدون تداخل عند كل إضافة"
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1 cursor-pointer ${
                        autoArrange
                          ? 'bg-[#e1f0e7] text-[#123832] border-[#9fd0b4]'
                          : 'bg-[#fbf8f0] hover:bg-white text-[#52685f] border-[#d9cba8]'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                      {autoArrange ? 'ترتيب ذكي ✓' : 'ترتيب يدوي'}
                    </button>

                    {!autoArrange && (
                      <button
                        type="button"
                        onClick={handleAutoLayout}
                        className="px-2.5 py-1.5 rounded-lg bg-[#fbf8f0] hover:bg-white border border-[#d9cba8] text-xs font-bold text-[#17302b] cursor-pointer"
                      >
                        رتّب الآن
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setStudyMaskAll((prev) => !prev);
                        setStudyRevealedIds(new Set());
                      }}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1 cursor-pointer ${
                        studyMaskAll
                          ? 'bg-[#2f7d5a] text-white border-[#246146]'
                          : 'bg-[#fbf8f0] hover:bg-white text-[#17302b] border-[#d9cba8]'
                      }`}
                    >
                      {studyMaskAll ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      {studyMaskAll ? 'إظهار الكل' : 'إخفاء للمراجعة'}
                    </button>

                    {/* Undo / Redo */}
                    <div className="flex items-center gap-0.5 bg-[#fbf8f0] rounded-lg border border-[#d9cba8] p-0.5">
                      <button
                        type="button"
                        onClick={handleUndo}
                        disabled={undoStack.length === 0}
                        title="تراجع (Ctrl+Z)"
                        className="p-1.5 rounded hover:bg-[#e6dcc6] disabled:opacity-35 cursor-pointer disabled:cursor-default"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={handleRedo}
                        disabled={redoStack.length === 0}
                        title="إعادة (Ctrl+Y)"
                        className="p-1.5 rounded hover:bg-[#e6dcc6] disabled:opacity-35 cursor-pointer disabled:cursor-default"
                      >
                        <Redo2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Zoom, Centralize & Fit controls */}
                  <div className="flex items-center gap-1 bg-[#fbf8f0] px-1.5 py-1 rounded-lg border border-[#d9cba8]">
                    <button
                      type="button"
                      id="sahabah-zoom-out-btn"
                      onClick={() => setZoom((z) => Math.max(MIN_TREE_ZOOM, +(z - 0.1).toFixed(2)))}
                      aria-label="تصغير"
                      title="تصغير (أو عجلة الماوس للأسفل)"
                      className="p-1 hover:bg-[#e6dcc6] rounded cursor-pointer"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      id="sahabah-zoom-reset-btn"
                      onClick={() => setZoom(1)}
                      title="إعادة التكبير إلى 100%"
                      className="px-1.5 text-[11px] font-bold cursor-pointer tabular-nums"
                    >
                      {Math.round(zoom * 100)}%
                    </button>
                    <button
                      type="button"
                      id="sahabah-zoom-in-btn"
                      onClick={() => setZoom((z) => Math.min(MAX_TREE_ZOOM, +(z + 0.1).toFixed(2)))}
                      aria-label="تكبير"
                      title="تكبير (أو عجلة الماوس للأعلى)"
                      className="p-1 hover:bg-[#e6dcc6] rounded cursor-pointer"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-px h-4 bg-[#d9cba8] mx-0.5" />
                    <button
                      type="button"
                      id="sahabah-fit-screen-btn"
                      onClick={handleFitToScreen}
                      title="ملاءمة العرض وتوسيط الرؤية على الشجرة"
                      className="p-1 hover:bg-[#e6dcc6] rounded cursor-pointer text-[#123832]"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      id="sahabah-center-all-btn"
                      onClick={handleCentralizeAll}
                      title="توسيط وموازنة كافة بطاقات الشجرة في المنتصف"
                      className="px-2 py-0.5 hover:bg-[#e6dcc6] rounded cursor-pointer text-[#123832] flex items-center gap-1 text-[11px] font-bold"
                    >
                      <LocateFixed className="w-3.5 h-3.5 text-[#b4892f]" />
                      <span>توسيط الكل</span>
                    </button>
                  </div>
                </div>

                {/* Contextual Inline Bar (only when an edge is selected or connecting) */}
                {(connectMode || selectedEdge) && (
                  <div className="px-4 py-1.5 bg-[#fff9eb] border-b border-[#e2c98c] flex flex-wrap items-center justify-between gap-2 text-xs">
                    {connectMode ? (
                      <>
                        <span className="font-bold text-[#8c6a22]">
                          {connectSourceId
                            ? `اضغط على الشخص الثاني لربطه بـ «${
                                activeTree.nodes.find((n) => n.id === connectSourceId)?.name || ''
                              }»`
                            : 'اضغط على الشخص الأول ثم الشخص الثاني لربطهما'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setConnectMode(false);
                            setConnectSourceId(null);
                          }}
                          className="px-2.5 py-0.5 rounded-lg bg-[#f6e7e3] text-[#b1503f] font-bold cursor-pointer"
                        >
                          إلغاء الربط
                        </button>
                      </>
                    ) : (
                      selectedEdge && (
                        <>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-[#123832]">تعديل الصلة:</span>
                            <input
                              type="text"
                              value={edgeLabelEditDraft}
                              onChange={(e) => setEdgeLabelEditDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') saveEdgeLabelEdit();
                              }}
                              placeholder="تسمية الصلة..."
                              className="px-2 py-0.5 rounded bg-white border border-[#d9cba8] text-xs font-bold w-40"
                            />
                            <button
                              type="button"
                              onClick={saveEdgeLabelEdit}
                              className="px-2.5 py-0.5 rounded bg-[#123832] text-[#fbf8f0] font-bold cursor-pointer"
                            >
                              حفظ التسمية
                            </button>
                            {selectedEdge.relation === 'parent_child' && (
                              <button
                                type="button"
                                onClick={() => flipEdgeDirection(selectedEdge.id)}
                                className="px-2.5 py-0.5 rounded bg-[#f3eddd] hover:bg-[#e6dcc6] font-bold cursor-pointer"
                              >
                                عكس الاتجاه (أصل ↔ فرع)
                              </button>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => deleteEdge(selectedEdge.id)}
                            className="px-2.5 py-0.5 rounded bg-[#f6e7e3] text-[#b1503f] font-bold cursor-pointer"
                          >
                            حذف الصلة
                          </button>
                        </>
                      )
                    )}
                  </div>
                )}
              </>
            )}

            {/* ==================== SUB-MODE 2: VISUAL BLANKED-TREE QUIZ BAR ==================== */}
            {subMode === 'tree-quiz' && (
              <div className="px-4 py-3 bg-[#f3eddd] border-b border-[#d9cba8] flex flex-wrap items-center justify-between gap-3">
                {!tqActive ? (
                  <div className="flex flex-wrap items-center gap-3 text-xs w-full justify-between">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-1.5 font-bold">
                        النطاق:
                        <select
                          value={tqScope}
                          onChange={(e) => setTqScope(e.target.value as 'current' | 'all')}
                          className="px-2 py-1 rounded-lg bg-[#fbf8f0] border border-[#d9cba8]"
                        >
                          <option value="current">الشجرة الحالية فقط</option>
                          <option value="all">جميع الشجرات ({data.trees.length})</option>
                        </select>
                      </label>

                      <label className="flex items-center gap-1.5 font-bold">
                        نسبة الإخفاء:
                        <select
                          value={tqHideScope}
                          onChange={(e) => setTqHideScope(e.target.value as TreeQuizHideScope)}
                          className="px-2 py-1 rounded-lg bg-[#fbf8f0] border border-[#d9cba8]"
                        >
                          <option value="all">إخفاء كل الأسماء (أكمل الشجرة كاملة)</option>
                          <option value="half">إخفاء نصف الأسماء</option>
                          <option value="single">إخفاء فرد واحد في كل سؤال</option>
                        </select>
                      </label>

                      <label className="flex items-center gap-1.5 font-bold">
                        طريقة الإجابة:
                        <select
                          value={tqAnswerMode}
                          onChange={(e) => setTqAnswerMode(e.target.value as AnswerInputMode)}
                          className="px-2 py-1 rounded-lg bg-[#fbf8f0] border border-[#d9cba8]"
                        >
                          <option value="type">كتابة الاسم</option>
                          <option value="mcq">اختيار من متعدد</option>
                        </select>
                      </label>
                    </div>

                    <button
                      type="button"
                      onClick={startTreeQuiz}
                      className="px-4 py-2 rounded-xl bg-[#123832] hover:bg-[#1e4c44] text-[#fbf8f0] font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4 text-[#e2c98c]" />
                      بدء اختبار الشجرة
                    </button>
                  </div>
                ) : currentTqTarget ? (
                  <div className="w-full flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-1 rounded-full bg-[#123832] text-[#fbf8f0] font-bold">
                          السؤال {tqIndex + 1} / {tqTargets.length}
                        </span>
                        <span className="font-bold text-[#2f7d5a]">صحيح: {tqSolvedKeys.size}</span>
                        <span className="text-[#52685f]">
                          ما اسم الشخصية المظللة بالذهبي [ ؟ ] في شجرة «{currentTqTarget.tree.title}»؟
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTqActive(false)}
                        className="px-2.5 py-1 rounded-lg border border-[#d9cba8] bg-[#fbf8f0] text-xs font-bold cursor-pointer"
                      >
                        إنهاء الاختبار
                      </button>
                    </div>

                    {tqAnswerMode === 'type' ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          submitTreeQuizAnswer(tqInput);
                        }}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <input
                          type="text"
                          value={tqInput}
                          onChange={(e) => setTqInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing) return;
                          }}
                          placeholder="اكتب الاسم (مثلاً: أسامة بن زيد)..."
                          autoFocus
                          className="flex-1 min-w-[220px] px-3 py-2 rounded-xl bg-[#fbf8f0] border-2 border-[#b4892f] text-sm font-bold text-[#17302b] focus:outline-none"
                        />
                        <button
                          type="submit"
                          className="px-4 py-2 rounded-xl bg-[#123832] text-[#fbf8f0] text-xs font-bold cursor-pointer"
                        >
                          تحقق
                        </button>
                        <button
                          type="button"
                          onClick={() => setTqShowHint(true)}
                          className="px-3 py-2 rounded-xl bg-[#fbf8f0] border border-[#d9cba8] text-xs font-bold cursor-pointer"
                        >
                          تلميح
                        </button>
                        <button
                          type="button"
                          onClick={skipRevealTreeQuizItem}
                          className="px-3 py-2 rounded-xl bg-[#f6e7e3] text-[#b1503f] text-xs font-bold cursor-pointer"
                        >
                          إظهار وتجاوز
                        </button>
                      </form>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        {currentTqMcqOptions.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => submitTreeQuizAnswer(opt)}
                            className="px-4 py-2 rounded-xl bg-[#fbf8f0] hover:bg-[#e2c98c]/50 border border-[#b4892f] text-xs font-bold text-[#123832] cursor-pointer"
                          >
                            {opt}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={skipRevealTreeQuizItem}
                          className="px-3 py-2 rounded-xl bg-[#f6e7e3] text-[#b1503f] text-xs font-bold cursor-pointer"
                        >
                          تجاوز
                        </button>
                      </div>
                    )}

                    {tqShowHint && (
                      <div className="text-xs text-[#8c6a22] font-bold">
                        تلميح: يبدأ بـ «{currentTqTarget.node.name.slice(0, 2)}...» (
                        {getRoleLabelArabic(currentTqTarget.node.role)})
                        {currentTqTarget.node.note ? ` — ${currentTqTarget.node.note}` : ''}
                      </div>
                    )}
                    {tqFeedback && (
                      <div
                        role="status"
                        aria-live="polite"
                        className={`text-xs font-bold px-3 py-1.5 rounded-lg ${
                          tqFeedback.ok ? 'bg-[#e1f0e7] text-[#2f7d5a]' : 'bg-[#f6e7e3] text-[#b1503f]'
                        }`}
                      >
                        {tqFeedback.msg}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="w-full flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Trophy className="w-6 h-6 text-[#b4892f]" />
                      <div>
                        <div className="text-sm font-bold text-[#123832]">
                          اكتمل اختبار إكمال الشجرة! نتيجتك: {tqSolvedKeys.size} / {tqTargets.length} (
                          {tqTargets.length > 0 ? Math.round((tqSolvedKeys.size / tqTargets.length) * 100) : 0}
                          %)
                        </div>
                        <div className="text-xs text-[#52685f]">
                          يمكنك مراجعة الأسماء على الشجرة أدناه أو إعادة الاختبار.
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={startTreeQuiz}
                      className="px-4 py-2 rounded-xl bg-[#123832] text-[#fbf8f0] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      إعادة الاختبار
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* ==================== SUB-MODE 3: RELATIONSHIP QUESTIONS QUIZ ==================== */}
            {subMode === 'relation-quiz' ? (
              <div className="flex-1 overflow-y-auto p-6 flex flex-col items-center custom-scrollbar">
                {!rqActive ? (
                  <div className="max-w-lg w-full bg-[#fbf8f0] border border-[#d9cba8] rounded-2xl p-6 shadow-sm space-y-4">
                    <div className="flex items-center gap-2 text-[#123832]">
                      <HelpCircle className="w-6 h-6 text-[#b4892f]" />
                      <h3 className="text-base font-bold">اختبار القرابة والأنساب التلقائي</h3>
                    </div>
                    <p className="text-xs text-[#52685f] leading-relaxed">
                      يولّد أسئلة ذكية مباشرة من علاقات الشجرة (من والد فلان؟ من زوجته؟ من أبناؤه؟ ما الصلة بينهما؟).
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <label className="flex flex-col gap-1 font-bold">
                        نطاق الأسئلة
                        <select
                          value={rqScope}
                          onChange={(e) => setRqScope(e.target.value as 'current' | 'all')}
                          className="px-3 py-2 rounded-xl bg-[#f3eddd] border border-[#d9cba8]"
                        >
                          <option value="current">الشجرة الحالية ({activeTree.title})</option>
                          <option value="all">جميع الشجرات ({data.trees.length})</option>
                        </select>
                      </label>

                      <label className="flex flex-col gap-1 font-bold">
                        نوع الأسئلة
                        <select
                          value={rqAnswerMode}
                          onChange={(e) => setRqAnswerMode(e.target.value as AnswerInputMode)}
                          className="px-3 py-2 rounded-xl bg-[#f3eddd] border border-[#d9cba8]"
                        >
                          <option value="mcq">اختيار من متعدد</option>
                          <option value="type">كتابة الإجابة (مع قبول الصيغ)</option>
                        </select>
                      </label>
                    </div>

                    <button
                      type="button"
                      onClick={startRelationQuiz}
                      className="w-full py-2.5 rounded-xl bg-[#123832] hover:bg-[#1e4c44] text-[#fbf8f0] text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4 text-[#e2c98c]" />
                      توليد وبدء اختبار القرابة
                    </button>
                  </div>
                ) : rqFinished ? (
                  <div className="max-w-xl w-full bg-[#fbf8f0] border border-[#d9cba8] rounded-2xl p-6 shadow-sm space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <Trophy className="w-7 h-7 text-[#b4892f]" />
                        <div>
                          <h3 className="text-base font-bold text-[#123832]">نتيجة اختبار القرابة</h3>
                          <p className="text-xs text-[#52685f]">
                            الإجابات الصحيحة: {rqCorrect} من {rqQuestions.length} (
                            {Math.round((rqCorrect / Math.max(rqQuestions.length, 1)) * 100)}%)
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={startRelationQuiz}
                        className="px-4 py-2 rounded-xl bg-[#123832] text-[#fbf8f0] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        اختبار جديد
                      </button>
                    </div>

                    {rqMissed.length > 0 ? (
                      <div className="space-y-2 border-t border-[#d9cba8] pt-3">
                        <div className="text-xs font-bold text-[#b1503f]">
                          أسئلة تحتاج إلى مراجعة ({rqMissed.length}):
                        </div>
                        {rqMissed.map((m, idx) => (
                          <div
                            key={idx}
                            className="p-2.5 rounded-xl bg-[#f6e7e3]/70 border border-[#b1503f]/20 text-xs"
                          >
                            <div className="font-bold text-[#17302b]">{m.prompt}</div>
                            <div className="text-[#2f7d5a] mt-0.5 font-bold">الصواب: {m.expected}</div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="p-4 rounded-xl bg-[#e1f0e7] text-[#2f7d5a] text-sm font-bold flex items-center gap-2">
                        <CheckCircle2 className="w-5 h-5" />
                        بارك الله فيك! أتقنت جميع علاقات الشجرة دون أخطاء.
                      </div>
                    )}
                  </div>
                ) : (
                  currentRq && (
                    <div className="max-w-xl w-full bg-[#fbf8f0] border border-[#d9cba8] rounded-2xl p-6 shadow-sm space-y-4">
                      <div className="flex items-center justify-between text-xs">
                        <span className="px-2.5 py-1 rounded-full bg-[#123832] text-[#fbf8f0] font-bold">
                          {rqIndex + 1} / {rqQuestions.length}
                        </span>
                        <span className="text-[#8c6a22] font-bold">{currentRq.treeTitle}</span>
                        <span className="font-bold text-[#2f7d5a]">
                          النقاط: {rqCorrect} | التتابع: {rqStreak}
                        </span>
                      </div>

                      <div className="p-4 rounded-xl bg-[#f3eddd] border border-[#d9cba8]">
                        <div className="text-base font-bold text-[#123832]">{currentRq.prompt}</div>
                        {currentRq.hint && (
                          <div className="text-[11px] text-[#52685f] mt-1">فائدة: {currentRq.hint}</div>
                        )}
                      </div>

                      {rqAnswerMode === 'mcq' || currentRq.kind === 'relation_label' ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {currentRq.options.map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              disabled={Boolean(rqFeedback)}
                              onClick={() => submitRelationQuizAnswer(opt)}
                              className="p-3 rounded-xl bg-[#fbf8f0] hover:bg-[#e2c98c]/40 border border-[#d9cba8] hover:border-[#b4892f] text-sm font-bold text-[#123832] text-right transition-colors cursor-pointer disabled:opacity-70"
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            submitRelationQuizAnswer(rqInput);
                          }}
                          className="flex gap-2"
                        >
                          <input
                            type="text"
                            value={rqInput}
                            onChange={(e) => setRqInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing) return;
                            }}
                            placeholder="اكتب اسم الصحابي..."
                            autoFocus
                            className="flex-1 px-3 py-2.5 rounded-xl bg-white border-2 border-[#b4892f] text-sm font-bold focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="px-4 py-2 rounded-xl bg-[#123832] text-[#fbf8f0] text-xs font-bold cursor-pointer"
                          >
                            تحقق
                          </button>
                        </form>
                      )}

                      {rqFeedback && (
                        <div
                          role="status"
                          aria-live="polite"
                          className={`p-3 rounded-xl text-xs font-bold ${
                            rqFeedback.ok ? 'bg-[#e1f0e7] text-[#2f7d5a]' : 'bg-[#f6e7e3] text-[#b1503f]'
                          }`}
                        >
                          {rqFeedback.msg}
                        </div>
                      )}

                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => setRqActive(false)}
                          className="text-xs text-[#52685f] hover:text-[#17302b] underline cursor-pointer"
                        >
                          العودة لإعدادات الاختبار
                        </button>
                      </div>
                    </div>
                  )
                )}
              </div>
            ) : (
              /* ==================== INTERACTIVE CANVAS (SMOOTH CURVES + ON-CARD + HANDLES) ==================== */
              <div className="flex-1 relative flex flex-col overflow-hidden">
                <div
                  ref={canvasScrollRef}
                  dir="ltr"
                  className="flex-1 overflow-auto relative bg-[#efe7d8] custom-scrollbar cursor-grab active:cursor-grabbing"
                  onPointerDown={handleCanvasBgPointerDown}
                  onPointerMove={handleCanvasBgPointerMove}
                  onPointerUp={handleCanvasBgPointerUp}
                >
                  {/* Empty Tree Friendly Inline Starter Card */}
                  {activeTree.nodes.length === 0 && subMode === 'builder' && (
                    <div
                      dir="rtl"
                      onPointerDown={(e) => e.stopPropagation()}
                      className="absolute inset-0 z-20 flex items-center justify-center p-6 pointer-events-none"
                    >
                      <form
                        onSubmit={handleStarterSubmit}
                        className="pointer-events-auto max-w-md w-full bg-[#fbf8f0] border-2 border-[#b4892f] rounded-2xl shadow-xl p-5 space-y-3"
                      >
                        <div className="text-center space-y-1">
                          <div className="text-sm font-extrabold text-[#123832]">
                            ابدأ شجرة «{activeTree.title}» بخطوة واحدة
                          </div>
                          <p className="text-[11px] text-[#52685f]">
                            اكتب اسم الجدّ أو الصحابي الأول (أو عدة أسماء مفصولة بفاصلة «،») واضغط Enter
                          </p>
                        </div>

                        <input
                          id="sahabah-starter-input"
                          type="text"
                          value={starterName}
                          onChange={(e) => setStarterName(e.target.value)}
                          placeholder="مثال: أبو بكر الصديق"
                          autoFocus
                          className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#d9cba8] text-sm font-bold text-[#123832] focus:outline-none focus:border-[#b4892f]"
                        />

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1">
                            {(
                              [
                                { id: 'sahabi', label: 'صحابي' },
                                { id: 'sahabiyah', label: 'صحابية' },
                                { id: 'tabii', label: 'تابعي' },
                                { id: 'other', label: 'آخر' },
                              ] as const
                            ).map((r) => (
                              <button
                                key={r.id}
                                type="button"
                                onClick={() => setStarterRole(r.id)}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                                  starterRole === r.id
                                    ? 'bg-[#123832] text-[#fbf8f0] border-[#b4892f]'
                                    : 'bg-white text-[#17302b] border-[#d9cba8] hover:bg-[#f3eddd]'
                                }`}
                              >
                                {r.label}
                              </button>
                            ))}
                          </div>
                          <button
                            type="submit"
                            className="px-4 py-1.5 rounded-xl bg-[#123832] hover:bg-[#1e4c44] text-[#fbf8f0] text-xs font-bold cursor-pointer"
                          >
                            إنشاء البطاقة ↵
                          </button>
                        </div>
                      </form>
                    </div>
                  )}

                  <div
                    style={{
                      backgroundImage:
                        'radial-gradient(rgba(180, 137, 47, 0.25) 1.25px, transparent 1.25px)',
                      backgroundSize: `${24 * zoom}px ${24 * zoom}px`,
                    }}
                    className="relative min-w-full min-h-full w-fit h-fit flex p-4"
                  >
                    <div
                      ref={canvasSurfaceRef}
                      style={{
                        width: canvasDims.w * zoom,
                        height: canvasDims.h * zoom,
                        margin: 'auto',
                      }}
                      className="relative shrink-0"
                    >
                      <div
                        style={{
                          width: canvasDims.w,
                          height: canvasDims.h,
                          transform: `scale(${zoom})`,
                          transformOrigin: 'top left',
                        }}
                        className="relative"
                      >
                      {/* SVG Smooth Curved Connectors */}
                      <svg
                        width={canvasDims.w}
                        height={canvasDims.h}
                        className="absolute inset-0 pointer-events-auto"
                      >
                        <defs>
                          <marker
                            id="arrow-parent"
                            markerWidth="9"
                            markerHeight="7"
                            refX="8"
                            refY="3.5"
                            orient="auto"
                          >
                            <polygon points="0 0, 9 3.5, 0 7" fill="#123832" />
                          </marker>
                          <marker
                            id="arrow-parent-selected"
                            markerWidth="9"
                            markerHeight="7"
                            refX="8"
                            refY="3.5"
                            orient="auto"
                          >
                            <polygon points="0 0, 9 3.5, 0 7" fill="#b1503f" />
                          </marker>
                        </defs>

                        {(() => {
                          const nodeById = new Map(activeTree.nodes.map((n) => [n.id, n]));
                          return activeTree.edges.map((edge) => {
                            const from = nodeById.get(edge.fromId);
                            const to = nodeById.get(edge.toId);
                            if (!from || !to) return null;

                          const { d, mx, my } = computeConnectorGeometry(from, to, edge.relation);
                          const isSel = selectedEdgeId === edge.id;
                          const stroke =
                            edge.relation === 'spouse'
                              ? '#b4892f'
                              : edge.relation === 'sibling'
                              ? '#2f7d5a'
                              : '#123832';
                          const dash =
                            edge.relation === 'sibling'
                              ? '6 5'
                              : edge.relation === 'custom'
                              ? '3 4'
                              : undefined;
                          const labelW = edge.label
                            ? Math.max(58, Math.min(132, edge.label.length * 6.5 + 22))
                            : 0;

                          return (
                            <g
                              key={edge.id}
                              onPointerDown={(e) => {
                                if (subMode !== 'builder') return;
                                e.stopPropagation();
                                setSelectedEdgeId(edge.id);
                                setSelectedNodeId(null);
                              }}
                              onClick={(e) => e.stopPropagation()}
                              className={subMode === 'builder' ? 'cursor-pointer' : ''}
                            >
                              <path d={d} fill="none" stroke="transparent" strokeWidth="18" />
                              <path
                                d={d}
                                fill="none"
                                stroke={isSel ? '#b1503f' : stroke}
                                strokeWidth={isSel ? 3.5 : edge.relation === 'spouse' ? 2.8 : 2.3}
                                strokeDasharray={dash}
                                markerEnd={
                                  edge.relation === 'parent_child'
                                    ? isSel
                                      ? 'url(#arrow-parent-selected)'
                                      : 'url(#arrow-parent)'
                                    : undefined
                                }
                              />
                              {edge.label && (
                                <g transform={`translate(${mx}, ${my})`}>
                                  <rect
                                    x={-labelW / 2}
                                    y="-10"
                                    width={labelW}
                                    height="20"
                                    rx="10"
                                    fill="#fbf8f0"
                                    stroke={isSel ? '#b1503f' : '#d9cba8'}
                                    strokeWidth="1"
                                  />
                                  <text
                                    x="0"
                                    y="3.5"
                                    textAnchor="middle"
                                    fontSize="10"
                                    fontWeight="700"
                                    fill={isSel ? '#b1503f' : '#17302b'}
                                  >
                                    {edge.label}
                                  </text>
                                </g>
                              )}
                            </g>
                          );
                        });
                        })()}
                      </svg>

                      {/* Clean Manuscript Cards + Direct On-Card "+" Handles */}
                      {activeTree.nodes.map((node) => {
                        const nodeKey = `${activeTree.id}:${node.id}`;
                        const isQuizTarget =
                          subMode === 'tree-quiz' &&
                          tqActive &&
                          currentTqTarget?.tree.id === activeTree.id &&
                          currentTqTarget.node.id === node.id;
                        const isQuizSolved =
                          subMode === 'tree-quiz' && tqActive && tqSolvedKeys.has(nodeKey);
                        const isHiddenByQuiz =
                          subMode === 'tree-quiz' &&
                          tqActive &&
                          hiddenQuizNodeIdsInActiveTree.has(node.id);
                        const isHiddenByStudy =
                          subMode === 'builder' && studyMaskAll && !studyRevealedIds.has(node.id);
                        const isMasked = isHiddenByQuiz || isHiddenByStudy;

                        const isSelected =
                          selectedNodeId === node.id || connectSourceId === node.id;
                        const accent = getRoleAccentClasses(node.role);

                        return (
                          <div
                            key={node.id}
                            dir="rtl"
                            style={{
                              left: node.x,
                              top: node.y,
                              width: TREE_CARD_W,
                              height: TREE_CARD_H,
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (subMode === 'builder' && !connectMode) {
                                setSelectedNodeId(node.id);
                                setSelectedEdgeId(null);
                              }
                            }}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              if (subMode === 'builder' && !connectMode && !isMasked) {
                                openQuickEditNode(node);
                              }
                            }}
                            onPointerDown={(e) => handleNodePointerDown(e, node)}
                            onPointerMove={handleNodePointerMove}
                            onPointerUp={(e) => {
                              e.stopPropagation();
                              handleNodePointerUp(e, node);
                            }}
                            className={`group absolute rounded-2xl border-2 shadow-sm transition-shadow overflow-visible flex flex-col justify-center px-3 py-2 text-center ${
                              subMode === 'builder' ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
                            } ${
                              isQuizTarget
                                ? 'bg-[#fff7dc] border-[#b4892f] ring-4 ring-[#b4892f]/40 animate-pulse'
                                : isQuizSolved
                                ? 'bg-[#e1f0e7] border-[#2f7d5a]'
                                : isSelected
                                ? `bg-[#fffdf6] border-[#b4892f] ring-4 ring-[#b4892f]/25 shadow-md`
                                : `${accent.cardBg} ${accent.cardBorder} hover:shadow-md`
                            }`}
                          >
                            {/* Top Color Stripe */}
                            <div
                              className={`absolute top-0 inset-x-3 h-1 rounded-b-full ${
                                isSelected ? 'bg-[#b4892f]' : accent.topBar
                              }`}
                            />

                            {/* On-card quick action buttons (top-left edit / delete on hover/select) */}
                            {subMode === 'builder' && !connectMode && !isMasked && (
                              <div
                                onPointerDown={(e) => e.stopPropagation()}
                                className={`absolute -top-2.5 left-2 flex items-center gap-1 transition-opacity ${
                                  isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                                }`}
                              >
                                <button
                                  type="button"
                                  title="تعديل (أو انقر مرتين)"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openQuickEditNode(node);
                                  }}
                                  className="w-5 h-5 rounded-full bg-white border border-[#d9cba8] hover:border-[#b4892f] text-[#123832] flex items-center justify-center shadow-xs cursor-pointer"
                                >
                                  <Pencil className="w-2.5 h-2.5" />
                                </button>
                                <button
                                  type="button"
                                  title="حذف (Delete)"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    deleteNode(node.id);
                                  }}
                                  className="w-5 h-5 rounded-full bg-white border border-[#f0c7be] hover:bg-[#f6e7e3] text-[#b1503f] flex items-center justify-center shadow-xs cursor-pointer"
                                >
                                  <Trash2 className="w-2.5 h-2.5" />
                                </button>
                              </div>
                            )}

                            {/* On-Card Directional Quick "+" Handles (Child / Parent / Spouse / Sibling) */}
                            {subMode === 'builder' && !connectMode && (
                              <div
                                onPointerDown={(e) => e.stopPropagation()}
                                className={`transition-opacity ${
                                  isSelected ? 'opacity-100 pointer-events-auto' : 'opacity-0 group-hover:opacity-100 pointer-events-none group-hover:pointer-events-auto'
                                }`}
                              >
                                {/* Top: Parent */}
                                <button
                                  type="button"
                                  title="+ إضافة والد أو والدة"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openQuickAddRelative(node, 'parent_child', 'parent');
                                  }}
                                  className="absolute -top-3 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-[#123832] hover:bg-[#1e4c44] text-[#fbf8f0] text-[10px] font-bold shadow cursor-pointer whitespace-nowrap"
                                >
                                  + والد
                                </button>

                                {/* Bottom: Child */}
                                <button
                                  type="button"
                                  title="+ إضافة ابن أو ابنة (يمكن كتابة عدة أسماء مفصولة بفاصلة)"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openQuickAddRelative(node, 'parent_child', 'child');
                                  }}
                                  className="absolute -bottom-3 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-[#123832] hover:bg-[#1e4c44] text-[#fbf8f0] text-[10px] font-bold shadow cursor-pointer whitespace-nowrap"
                                >
                                  + ابن/ة
                                </button>

                                {/* Left: Spouse */}
                                <button
                                  type="button"
                                  title="+ إضافة زوج أو زوجة"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openQuickAddRelative(node, 'spouse', 'peer');
                                  }}
                                  className="absolute top-1/2 -translate-y-1/2 -left-3 px-1.5 py-0.5 rounded-full bg-[#b4892f] hover:bg-[#9c7424] text-white text-[10px] font-bold shadow cursor-pointer whitespace-nowrap"
                                >
                                  + زوج
                                </button>

                                {/* Right: Sibling */}
                                <button
                                  type="button"
                                  title="+ إضافة أخ أو أخت"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openQuickAddRelative(node, 'sibling', 'peer');
                                  }}
                                  className="absolute top-1/2 -translate-y-1/2 -right-3 px-1.5 py-0.5 rounded-full bg-[#2f7d5a] hover:bg-[#246146] text-white text-[10px] font-bold shadow cursor-pointer whitespace-nowrap"
                                >
                                  + أخ
                                </button>
                              </div>
                            )}

                            {/* Card Inner Body */}
                            {isMasked ? (
                              <div className="flex flex-col items-center">
                                <span className="text-lg font-black text-[#b4892f]">؟</span>
                                <span className="text-[10px] text-[#52685f]">
                                  {getRoleLabelArabic(node.role)}
                                </span>
                              </div>
                            ) : (
                              <>
                                <div className="text-[14px] font-bold text-[#123832] leading-[1.7] py-0.5">
                                  {node.name}
                                </div>
                                <div className="mt-0.5 flex items-center justify-center gap-1.5 min-w-0">
                                  <span
                                    className={`shrink-0 px-1.5 py-0.5 rounded-full text-[9.5px] font-bold leading-[1.4] ${accent.badgeBg}`}
                                  >
                                    {getRoleLabelArabic(node.role)}
                                  </span>
                                  {node.note && (
                                    <span className="text-[10.5px] text-[#52685f] truncate leading-[1.65] py-0.5">
                                      {node.note}
                                    </span>
                                  )}
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                      </div>
                    </div>
                  </div>
                </div>

                {/* ==================== FLOATING INLINE COMPOSER BAR (NO BLOCKING MODALS!) ==================== */}
                {subMode === 'builder' && quickComposer && (
                  <div
                    dir="rtl"
                    data-no-wheel-zoom="true"
                    onPointerDown={(e) => e.stopPropagation()}
                    className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 w-[94%] max-w-2xl bg-[#fbf8f0] border-2 border-[#b4892f] rounded-2xl shadow-2xl p-3.5"
                  >
                    <form onSubmit={handleQuickComposerSubmit} className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-[#123832]">
                          {quickComposer.mode === 'edit'
                            ? 'تعديل بيانات الفرد'
                            : quickComposer.mode === 'add_relative'
                            ? quickComposer.direction === 'child'
                              ? `إضافة ابن / ابنة لـ «${quickComposer.anchorName}»`
                              : quickComposer.direction === 'parent'
                              ? `إضافة والد / والدة لـ «${quickComposer.anchorName}»`
                              : quickComposer.relation === 'spouse'
                              ? `إضافة زوج / زوجة لـ «${quickComposer.anchorName}»`
                              : `إضافة أخ / أخت لـ «${quickComposer.anchorName}»`
                            : 'إضافة فرد جديد للشجرة'}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setQuickComposer((q) => (q ? { ...q, showExtra: !q.showExtra } : q))
                            }
                            className="text-[11px] font-bold text-[#8c6a22] hover:underline cursor-pointer"
                          >
                            {quickComposer.showExtra ? 'إخفاء التفاصيل' : '+ لقب / أسماء بديلة'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setQuickComposer(null)}
                            aria-label="إغلاق"
                            className="p-1 rounded-lg hover:bg-[#e6dcc6] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={quickInputRef}
                          id="sahabah-quick-name-input"
                          type="text"
                          required
                          value={quickComposer.name}
                          onChange={(e) =>
                            setQuickComposer((q) => (q ? { ...q, name: e.target.value } : q))
                          }
                          placeholder={
                            quickComposer.mode === 'edit'
                              ? 'الاسم...'
                              : 'الاسم (أو عدة أسماء مفصولة بفاصلة: عبد الله، عروة، عائشة)...'
                          }
                          className="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-white border border-[#d9cba8] text-sm font-bold text-[#123832] focus:outline-none focus:border-[#b4892f]"
                        />

                        <div className="flex items-center gap-1">
                          {(
                            [
                              { id: 'sahabi', label: 'صحابي' },
                              { id: 'sahabiyah', label: 'صحابية' },
                              { id: 'tabii', label: 'تابعي' },
                              { id: 'other', label: 'آخر' },
                            ] as const
                          ).map((r) => (
                            <button
                              key={r.id}
                              type="button"
                              onClick={() =>
                                setQuickComposer((q) => (q ? { ...q, role: r.id } : q))
                              }
                              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                                quickComposer.role === r.id
                                  ? 'bg-[#123832] text-[#fbf8f0] border-[#b4892f]'
                                  : 'bg-white text-[#17302b] border-[#d9cba8] hover:bg-[#f3eddd]'
                              }`}
                            >
                              {r.label}
                            </button>
                          ))}
                        </div>

                        <button
                          type="submit"
                          id="sahabah-quick-submit-btn"
                          className="px-4 py-2 rounded-xl bg-[#123832] hover:bg-[#1e4c44] text-[#fbf8f0] text-xs font-bold cursor-pointer"
                        >
                          {quickComposer.mode === 'edit' ? 'حفظ ↵' : 'إضافة ↵'}
                        </button>
                      </div>

                      {quickComposer.showExtra && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                          <input
                            type="text"
                            value={quickComposer.note}
                            onChange={(e) =>
                              setQuickComposer((q) => (q ? { ...q, note: e.target.value } : q))
                            }
                            placeholder="لقب أو ملاحظة قصيرة (مثل: الصديق، أم المؤمنين)..."
                            className="px-3 py-1.5 rounded-lg bg-white border border-[#d9cba8] text-xs focus:outline-none focus:border-[#b4892f]"
                          />
                          <input
                            type="text"
                            value={quickComposer.aliasesText}
                            onChange={(e) =>
                              setQuickComposer((q) =>
                                q ? { ...q, aliasesText: e.target.value } : q
                              )
                            }
                            placeholder="أسماء بديلة مقبولة في الاختبار (مفصولة بفاصلة)..."
                            className="px-3 py-1.5 rounded-lg bg-white border border-[#d9cba8] text-xs focus:outline-none focus:border-[#b4892f]"
                          />
                        </div>
                      )}
                    </form>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* ==================== DIALOGS (ONLY TREE META, EXISTING CONNECT CHOICE, DELETE CONFIRM) ==================== */}
      <dialog
        ref={newTreeDialogRef}
        aria-labelledby={newTreeHeadingId}
        closedby="any"
        className="m-auto rounded-2xl bg-[#fbf8f0] border border-[#d9cba8] text-[#17302b] p-0 shadow-2xl w-[92%] max-w-md"
      >
        <form onSubmit={handleTreeModalSubmit} className="p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[#d9cba8] pb-2.5">
            <h1 id={newTreeHeadingId} className="text-base font-bold text-[#123832]">
              {editingTreeMeta ? 'تعديل بيانات الشجرة' : 'إنشاء شجرة أنساب جديدة'}
            </h1>
            <button
              type="button"
              onClick={() => newTreeDialogRef.current?.close()}
              aria-label="إغلاق"
              className="p-1 rounded-lg hover:bg-[#e6dcc6] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="tree-title-input" className="block text-xs font-bold text-[#123832]">
              اسم الشجرة *
            </label>
            <input
              id="tree-title-input"
              type="text"
              required
              autoFocus
              value={treeTitleDraft}
              onChange={(e) => setTreeTitleDraft(e.target.value)}
              placeholder="مثال: آل أبي بكر الصديق، أو أسرة زيد بن حارثة"
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#d9cba8] text-sm focus:outline-none focus:border-[#b4892f]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="tree-desc-input" className="block text-xs font-bold text-[#123832]">
              وصف أو ملاحظة (اختياري)
            </label>
            <input
              id="tree-desc-input"
              type="text"
              value={treeDescDraft}
              onChange={(e) => setTreeDescDraft(e.target.value)}
              placeholder="ملاحظة مختصرة تساعد على تذكر السياق..."
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#d9cba8] text-sm focus:outline-none focus:border-[#b4892f]"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => newTreeDialogRef.current?.close()}
              className="px-3.5 py-2 rounded-xl border border-[#d9cba8] text-xs font-bold cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-[#123832] text-[#fbf8f0] text-xs font-bold cursor-pointer"
            >
              {editingTreeMeta ? 'حفظ التعديل' : 'إنشاء الشجرة'}
            </button>
          </div>
        </form>
      </dialog>

      <dialog
        ref={edgeDialogRef}
        aria-labelledby={edgeDialogHeadingId}
        closedby="any"
        onClose={() => {
          setConnectMode(false);
          setConnectSourceId(null);
          setPendingConnectTargetId(null);
        }}
        className="m-auto rounded-2xl bg-[#fbf8f0] border border-[#d9cba8] text-[#17302b] p-0 shadow-2xl w-[92%] max-w-md"
      >
        <form onSubmit={handleConnectSubmit} className="p-5 space-y-3.5">
          <div className="flex items-center justify-between border-b border-[#d9cba8] pb-2.5">
            <h1 id={edgeDialogHeadingId} className="text-base font-bold text-[#123832]">
              تحديد نوع الصلة
            </h1>
            <button
              type="button"
              onClick={() => {
                edgeDialogRef.current?.close();
                setConnectSourceId(null);
                setPendingConnectTargetId(null);
              }}
              aria-label="إغلاق"
              className="p-1 rounded-lg hover:bg-[#e6dcc6] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {(() => {
            const srcName = activeTree?.nodes.find((n) => n.id === connectSourceId)?.name || 'الأول';
            const dstName =
              activeTree?.nodes.find((n) => n.id === pendingConnectTargetId)?.name || 'الثاني';
            const opts: Array<{
              key: string;
              rel: SahabahTreeRelation;
              flip: boolean;
              label: string;
            }> = [
              { key: 'p_fwd', rel: 'parent_child', flip: false, label: `«${srcName}» والد/والدة ← «${dstName}»` },
              { key: 'p_rev', rel: 'parent_child', flip: true, label: `«${dstName}» والد/والدة ← «${srcName}»` },
              { key: 'spouse', rel: 'spouse', flip: false, label: `زوج ↔ زوجة` },
              { key: 'sibling', rel: 'sibling', flip: false, label: `أخ ↔ أخت` },
              { key: 'custom', rel: 'custom', flip: false, label: `قرابة مخصصة` },
            ];
            return (
              <fieldset className="space-y-1.5">
                <legend className="text-xs font-bold text-[#123832] mb-1">
                  اختر العلاقة بين «{srcName}» و«{dstName}»
                </legend>
                <div className="space-y-1.5">
                  {opts.map((o) => {
                    const checked = edgeRelationDraft === o.rel && edgeFlipDraft === o.flip;
                    return (
                      <label
                        key={o.key}
                        className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                          checked
                            ? 'bg-[#123832] text-[#fbf8f0] border-[#b4892f]'
                            : 'bg-white text-[#17302b] border-[#d9cba8] hover:bg-[#f3eddd]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="edge-rel-choice"
                          checked={checked}
                          onChange={() => {
                            setEdgeRelationDraft(o.rel);
                            setEdgeFlipDraft(o.flip);
                          }}
                          className="accent-[#b4892f]"
                        />
                        {o.label}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            );
          })()}

          <div className="space-y-1">
            <label htmlFor="edge-label-input" className="block text-xs font-bold text-[#123832]">
              تسمية الصلة على الخط (اختياري)
            </label>
            <input
              id="edge-label-input"
              type="text"
              value={edgeLabelDraft}
              onChange={(e) => setEdgeLabelDraft(e.target.value)}
              placeholder="يُترك فارغاً للتسمية التلقائية"
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#d9cba8] text-sm focus:outline-none focus:border-[#b4892f]"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                edgeDialogRef.current?.close();
                setConnectSourceId(null);
                setPendingConnectTargetId(null);
              }}
              className="px-3.5 py-2 rounded-xl border border-[#d9cba8] text-xs font-bold cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-[#123832] text-[#fbf8f0] text-xs font-bold cursor-pointer"
            >
              تأكيد الربط
            </button>
          </div>
        </form>
      </dialog>

      <dialog
        ref={deleteTreeDialogRef}
        aria-labelledby={deleteTreeHeadingId}
        closedby="any"
        className="m-auto rounded-2xl bg-[#fbf8f0] border border-[#d9cba8] text-[#17302b] p-0 shadow-2xl w-[90%] max-w-sm"
      >
        <div className="p-5 space-y-4">
          <h1 id={deleteTreeHeadingId} className="text-base font-bold text-[#b1503f]">
            حذف شجرة «{activeTree?.title}»؟
          </h1>
          <p className="text-xs text-[#52685f]">
            سيتم حذف هذه الشجرة وأفرادها فقط، ولن تتأثر مجموعات حافظ الصحابة الرئيسية إطلاقاً.
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => deleteTreeDialogRef.current?.close()}
              className="px-3.5 py-2 rounded-xl border border-[#d9cba8] text-xs font-bold cursor-pointer"
            >
              تراجع
            </button>
            <button
              type="button"
              onClick={confirmDeleteActiveTree}
              className="px-4 py-2 rounded-xl bg-[#b1503f] text-white text-xs font-bold cursor-pointer"
            >
              حذف نهائياً
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
};
