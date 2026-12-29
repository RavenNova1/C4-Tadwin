import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bookmark,
  BookOpen,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Copy,
  CornerUpRight,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  Plus,
  Quote,
  Sparkles,
  Trash2,
  Type,
  ClipboardCopy,
  Link2,
} from 'lucide-react';
import {
  BlockTurnTarget,
  collectVisibleBlocks,
  copyBlockNodeToClipboard,
  deleteBlockAtPos,
  deleteBlockRangeAtPositions,
  duplicateBlockAtPos,
  getBlockArabicLabel,
  insertCitationInsideToggleBody,
  insertParagraphAfterBlockAtPos,
  isTextConvertibleBlock,
  liftBlockOutOfToggleAtPos,
  moveBlockIntoToggleAtPos,
  moveBlockToTopLevelSlot,
  moveBlockWithinContainerAtPos,
  resolveSelectedSiblingBlockRange,
  selectBlockAtPos,
  turnBlockIntoAtPos,
  wrapBlockInToggleAtPos,
  wrapBlockRangeInToggleAtPositions,
} from '../../utils/blockEditorHelpers';
import { useEditorWorkspace, masalaQuickPeekCache } from './EditorWorkspaceContext';
import { findCrossMasalaToggleMatches } from '../../utils/sectionTransclusionHelpers';
import { formatToggleClipboardText } from '../../utils/editorHelpers';
import { extractToggleBodyNodes } from '../../utils/toggleHelpers';

interface NotionBlockOverlayProps {
  editor: Editor | null;
  surfaceRef: React.RefObject<HTMLDivElement | null>;
  enabled: boolean;
  readOnly?: boolean;
  suppressed?: boolean;
  paperPadX: number;
  alwaysVisible?: boolean;
  onToggleEdgeBookmark?: (pos: number) => void;
}

interface BlockMetricItem {
  pos: number;
  end: number;
  depth: number;
  siblingIndex: number;
  siblingCount: number;
  parentTogglePos: number | null;
  topPx: number;
  bottomPx: number;
  heightPx: number;
  rightPx: number;
  clientTop: number;
  clientBottom: number;
  nodeType: string;
  attrs: Record<string, any>;
  previewText: string;
}

interface HoveredBlockState {
  pos: number;
  end: number;
  depth: number;
  siblingIndex: number;
  siblingCount: number;
  parentTogglePos: number | null;
  topPx: number;
  heightPx: number;
  rightPx: number;
  nodeType: string;
  attrs: Record<string, any>;
  previewText: string;
}

interface DropDestination {
  kind: 'doc' | 'toggleBody';
  togglePos: number | null;
  slotIndex: number;
  lineTopPx: number;
  lineRightPx: number;
}

interface DragState {
  fromPos: number;
  fromEnd: number;
  fromDepth: number;
  fromParentTogglePos: number | null;
  startX: number;
  startY: number;
  clientY: number;
  moved: boolean;
  previewLabel: string;
  drop: DropDestination;
}

export const NotionBlockOverlay: React.FC<NotionBlockOverlayProps> = ({
  editor,
  surfaceRef,
  enabled,
  readOnly = false,
  suppressed = false,
  paperPadX,
  alwaysVisible = false,
  onToggleEdgeBookmark,
}) => {
  const { currentMasalaId, masail } = useEditorWorkspace();
  const [hovered, setHovered] = useState<HoveredBlockState | null>(null);
  const [menuOpenPos, setMenuOpenPos] = useState<number | null>(null);
  const [multiSelectedPositions, setMultiSelectedPositions] = useState<number[]>([]);
  const [selectedBlockHighlight, setSelectedBlockHighlight] = useState<{
    pos: number;
    topPx: number;
    heightPx: number;
    rightPx: number;
  } | null>(null);
  const [turnMenuOpen, setTurnMenuOpen] = useState(false);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [copiedBlockNotice, setCopiedBlockNotice] = useState(false);

  const hoveredRef = useRef<HoveredBlockState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const dragLiveRef = useRef<DragState | null>(null);
  const typingSuppressedRef = useRef(false);
  const rafRef = useRef<number | null>(null);

  hoveredRef.current = hovered;

  const isMenuOpen = menuOpenPos !== null;
  const baseGutterRightPx = Math.max(8, Math.round(paperPadX - 48));

  // Close block action menu and clear visual block highlight on outside click, cursor click, or Escape
  useEffect(() => {
    if (!isMenuOpen && !selectedBlockHighlight) {
      setTurnMenuOpen(false);
      return;
    }
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (menuRef.current && target && menuRef.current.contains(target)) return;
      if (target?.closest?.('[data-notion-block-gutter="true"]')) return;
      setMenuOpenPos(null);
      setSelectedBlockHighlight(null);
      setMultiSelectedPositions([]);
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpenPos(null);
        setSelectedBlockHighlight(null);
        setMultiSelectedPositions([]);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [isMenuOpen, selectedBlockHighlight]);

  // Quietly hide margin controls while user is actively typing (re-appear on intentional mouse movement)
  useEffect(() => {
    if (!enabled || readOnly || !editor || editor.isDestroyed) return;
    const onTx = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (!transaction.docChanged || dragLiveRef.current) return;
      typingSuppressedRef.current = true;
      if (hoveredRef.current && menuOpenPos === null) {
        setHovered(null);
      }
    };
    editor.on('transaction', onTx);
    return () => {
      editor.off('transaction', onTx);
    };
  }, [editor, enabled, readOnly, menuOpenPos]);

  // Clear stale hover state when disabled, suppressed, or editor unmounts
  useEffect(() => {
    if (!enabled || readOnly || suppressed) {
      setHovered(null);
      setMenuOpenPos(null);
      setSelectedBlockHighlight(null);
      setMultiSelectedPositions([]);
      setDragState(null);
      dragLiveRef.current = null;
    }
  }, [enabled, readOnly, suppressed]);

  const measureBlockMetrics = useCallback((): BlockMetricItem[] => {
    if (!editor || editor.isDestroyed || !surfaceRef.current) return [];
    const surfaceRect = surfaceRef.current.getBoundingClientRect();
    const blocks = collectVisibleBlocks(editor.state.doc);
    const items: BlockMetricItem[] = [];

    for (const b of blocks) {
      let dom: HTMLElement | null = null;
      try {
        const raw = editor.view.nodeDOM(b.pos);
        if (raw && raw.nodeType === 1) {
          dom = raw as HTMLElement;
        }
      } catch {
        dom = null;
      }
      if (!dom || typeof dom.getBoundingClientRect !== 'function') continue;
      const rect = dom.getBoundingClientRect();
      if (rect.height <= 0 && rect.width <= 0) continue;

      const rightPx =
        b.depth === 0
          ? baseGutterRightPx
          : Math.max(8, Math.round(surfaceRect.right - rect.right) - 40);

      items.push({
        pos: b.pos,
        end: b.end,
        depth: b.depth,
        siblingIndex: b.siblingIndex,
        siblingCount: b.siblingCount,
        parentTogglePos: b.parentTogglePos,
        topPx: rect.top - surfaceRect.top,
        bottomPx: rect.bottom - surfaceRect.top,
        heightPx: rect.height,
        rightPx,
        clientTop: rect.top,
        clientBottom: rect.bottom,
        nodeType: b.node.type.name,
        attrs: (b.node.attrs || {}) as Record<string, any>,
        previewText: (b.node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 34),
      });
    }
    return items;
  }, [editor, surfaceRef, baseGutterRightPx]);

  // When alwaysVisible is enabled, show handles on the currently focused block even without hovering
  useEffect(() => {
    if (!alwaysVisible || !enabled || readOnly || suppressed || !editor || editor.isDestroyed) return;
    const syncFocusedBlock = () => {
      if (dragLiveRef.current || menuOpenPos !== null) return;
      if (hoveredRef.current) return;
      try {
        const { $from } = editor.state.selection;
        const metrics = measureBlockMetrics();
        let match: BlockMetricItem | null = null;
        for (const m of metrics) {
          if ($from.pos >= m.pos && $from.pos <= m.end) {
            if (!match || m.depth >= match.depth) {
              match = m;
            }
          }
        }
        if (match) {
          setHovered(match);
        }
      } catch {
        // Ignore transient selection errors
      }
    };
    syncFocusedBlock();
    editor.on('selectionUpdate', syncFocusedBlock);
    return () => {
      editor.off('selectionUpdate', syncFocusedBlock);
    };
  }, [alwaysVisible, editor, enabled, readOnly, suppressed, menuOpenPos, measureBlockMetrics]);

  // Lightweight rAF-throttled hover detection across .document-surface (top-level & nested inside toggles)
  useEffect(() => {
    const surfaceEl = surfaceRef.current;
    if (!enabled || readOnly || suppressed || !surfaceEl || !editor) return;

    const onMouseMove = (ev: MouseEvent) => {
      if (dragLiveRef.current || menuOpenPos !== null) return;
      // Never pop up margin handles while the user is actively dragging a text selection!
      if (ev.buttons !== 0) {
        if (hoveredRef.current) setHovered(null);
        return;
      }
      typingSuppressedRef.current = false;
      const clientY = ev.clientY;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        if (dragLiveRef.current || typingSuppressedRef.current || editor.isDestroyed) return;
        const metrics = measureBlockMetrics();
        if (metrics.length === 0) {
          if (hoveredRef.current) setHovered(null);
          return;
        }

        // Prefer deepest visible block (e.g. item inside toggleBody) when vertically matching
        let hit: BlockMetricItem | null = null;
        for (const m of metrics) {
          if (clientY >= m.clientTop - 4 && clientY <= m.clientBottom + 4) {
            if (!hit || m.depth >= hit.depth) {
              hit = m;
            }
          }
        }

        if (!hit) {
          const targetEl = ev.target as HTMLElement | null;
          if (targetEl?.closest?.('[data-notion-block-gutter="true"]')) return;
          if (hoveredRef.current) setHovered(null);
          return;
        }
        const prev = hoveredRef.current;
        if (
          prev &&
          prev.pos === hit.pos &&
          Math.abs(prev.topPx - hit.topPx) < 1.5 &&
          Math.abs(prev.rightPx - hit.rightPx) < 1.5 &&
          prev.nodeType === hit.nodeType
        ) {
          return;
        }
        setHovered({
          pos: hit.pos,
          end: hit.end,
          depth: hit.depth,
          siblingIndex: hit.siblingIndex,
          siblingCount: hit.siblingCount,
          parentTogglePos: hit.parentTogglePos,
          topPx: hit.topPx,
          heightPx: hit.heightPx,
          rightPx: hit.rightPx,
          nodeType: hit.nodeType,
          attrs: hit.attrs,
          previewText: hit.previewText,
        });
      });
    };

    const onMouseLeave = (ev: MouseEvent) => {
      if (dragLiveRef.current || menuOpenPos !== null) return;
      const related = ev.relatedTarget as HTMLElement | null;
      if (related && surfaceEl.contains(related)) return;
      setHovered(null);
    };

    surfaceEl.addEventListener('mousemove', onMouseMove, { passive: true });
    surfaceEl.addEventListener('mouseleave', onMouseLeave);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      surfaceEl.removeEventListener('mousemove', onMouseMove);
      surfaceEl.removeEventListener('mouseleave', onMouseLeave);
    };
  }, [enabled, readOnly, suppressed, surfaceRef, editor, measureBlockMetrics, menuOpenPos]);

  // Drag-and-drop pointer tracking on ⋮⋮ handle (top-level + inside open toggles)
  const handleGripPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!hovered || !editor || readOnly || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const startBlock = hovered;
    const typeLabel = getBlockArabicLabel(startBlock.nodeType, startBlock.attrs);
    const label = startBlock.previewText
      ? `${typeLabel}: ${startBlock.previewText}`
      : typeLabel;

    const initialDrag: DragState = {
      fromPos: startBlock.pos,
      fromEnd: startBlock.end,
      fromDepth: startBlock.depth,
      fromParentTogglePos: startBlock.parentTogglePos,
      startX: e.clientX,
      startY: e.clientY,
      clientY: e.clientY,
      moved: false,
      previewLabel: label,
      drop: {
        kind: startBlock.parentTogglePos !== null ? 'toggleBody' : 'doc',
        togglePos: startBlock.parentTogglePos,
        slotIndex: startBlock.siblingIndex,
        lineTopPx: startBlock.topPx,
        lineRightPx: startBlock.rightPx + 30,
      },
    };
    dragLiveRef.current = initialDrag;

    const onPointerMove = (moveEv: PointerEvent) => {
      const cur = dragLiveRef.current;
      if (!cur) return;
      const dy = moveEv.clientY - cur.startY;
      const dx = moveEv.clientX - cur.startX;
      if (!cur.moved && Math.hypot(dx, dy) > 5) {
        cur.moved = true;
        setMenuOpenPos(null);
      }
      if (!cur.moved) return;

      const surfaceRect = surfaceRef.current?.getBoundingClientRect();
      const metrics = measureBlockMetrics();

      // 1. Find deepest eligible open toggle whose toggleBody encloses pointer Y
      let chosenToggle: BlockMetricItem | null = null;
      if (surfaceRect) {
        for (const m of metrics) {
          if (m.nodeType !== 'toggle' || m.attrs?.open === false) continue;
          // Cannot drop inside self or descendants of dragged toggle
          if (m.pos >= cur.fromPos && m.pos < cur.fromEnd) continue;

          let dom: HTMLElement | null = null;
          try {
            dom = editor.view.nodeDOM(m.pos) as HTMLElement | null;
          } catch {
            dom = null;
          }
          const bodyWrap = dom?.querySelector?.('[data-toggle-body="true"]') as HTMLElement | null;
          const bodyRect = bodyWrap?.getBoundingClientRect();
          if (
            bodyRect &&
            bodyRect.height > 0 &&
            moveEv.clientY >= bodyRect.top - 2 &&
            moveEv.clientY <= bodyRect.bottom + 4
          ) {
            if (!chosenToggle || m.depth >= chosenToggle.depth) {
              chosenToggle = m;
            }
          }
        }
      }

      let nextDrop: DropDestination;
      if (chosenToggle && surfaceRect) {
        const bodyChildren = metrics
          .filter((m) => m.parentTogglePos === chosenToggle!.pos)
          .sort((a, b) => a.siblingIndex - b.siblingIndex);
        let childInsertIndex = bodyChildren.length;
        let lineTopPx = chosenToggle.topPx + 28;
        if (bodyChildren.length > 0) {
          lineTopPx = bodyChildren[bodyChildren.length - 1].bottomPx + 2;
          for (const child of bodyChildren) {
            const midY = (child.clientTop + child.clientBottom) / 2;
            if (moveEv.clientY < midY) {
              childInsertIndex = child.siblingIndex;
              lineTopPx = child.topPx - 2;
              break;
            }
          }
        }
        nextDrop = {
          kind: 'toggleBody',
          togglePos: chosenToggle.pos,
          slotIndex: childInsertIndex,
          lineTopPx,
          lineRightPx: Math.max(48, chosenToggle.rightPx + 36),
        };
      } else {
        // Snap to top-level sibling slot
        const topBlocks = metrics
          .filter((m) => m.depth === 0)
          .sort((a, b) => a.siblingIndex - b.siblingIndex);
        let topSlot = topBlocks.length;
        let lineTopPx = topBlocks.length > 0 ? topBlocks[topBlocks.length - 1].bottomPx + 4 : 8;
        for (const topItem of topBlocks) {
          const midY = (topItem.clientTop + topItem.clientBottom) / 2;
          if (moveEv.clientY < midY) {
            topSlot = topItem.siblingIndex;
            lineTopPx = topItem.topPx - 3;
            break;
          }
        }
        nextDrop = {
          kind: 'doc',
          togglePos: null,
          slotIndex: topSlot,
          lineTopPx,
          lineRightPx: 36,
        };
      }

      const nextDrag: DragState = {
        ...cur,
        clientY: moveEv.clientY,
        drop: nextDrop,
      };
      dragLiveRef.current = nextDrag;
      setDragState(nextDrag);
    };

    const onPointerUp = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);

      const finalDrag = dragLiveRef.current;
      dragLiveRef.current = null;
      setDragState(null);

      if (!finalDrag) return;
      if (finalDrag.moved) {
        if (surfaceRef.current) {
          surfaceRef.current.dataset.blockDragEndedAt = String(Date.now());
        }
        if (finalDrag.drop.kind === 'toggleBody' && finalDrag.drop.togglePos !== null) {
          moveBlockIntoToggleAtPos(
            editor,
            finalDrag.fromPos,
            finalDrag.drop.togglePos,
            finalDrag.drop.slotIndex
          );
        } else {
          moveBlockToTopLevelSlot(editor, finalDrag.fromPos, finalDrag.drop.slotIndex);
        }
        setHovered(null);
      } else {
        const opening = menuOpenPos !== startBlock.pos;
        if (opening) {
          const multiSel = resolveSelectedSiblingBlockRange(
            editor.state.doc,
            editor.state.selection,
            startBlock.pos
          );
          if (multiSel && multiSel.count > 1) {
            const metrics = measureBlockMetrics();
            const matched = metrics.filter((m) => multiSel.blockPositions.includes(m.pos));
            const firstM = matched[0] || startBlock;
            const lastM = matched[matched.length - 1] || startBlock;
            setMultiSelectedPositions(multiSel.blockPositions);
            setSelectedBlockHighlight({
              pos: firstM.pos,
              topPx: firstM.topPx,
              heightPx: Math.max(startBlock.heightPx, lastM.bottomPx - firstM.topPx),
              rightPx: startBlock.rightPx,
            });
            setMenuOpenPos(startBlock.pos);
          } else {
            setMultiSelectedPositions([]);
            selectBlockAtPos(editor, startBlock.pos);
            setSelectedBlockHighlight({
              pos: startBlock.pos,
              topPx: startBlock.topPx,
              heightPx: startBlock.heightPx,
              rightPx: startBlock.rightPx,
            });
            setMenuOpenPos(startBlock.pos);
          }
        } else {
          setMenuOpenPos(null);
          setSelectedBlockHighlight(null);
          setMultiSelectedPositions([]);
        }
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  if (!enabled || readOnly || suppressed || !editor || editor.isDestroyed) {
    return null;
  }

  const activeBlock = hovered;
  const menuToggleMatches =
    menuOpenPos !== null && activeBlock && activeBlock.nodeType === 'toggle'
      ? (() => {
          const togglePmNode = editor.state.doc.nodeAt(activeBlock.pos);
          if (!togglePmNode) return [];
          const tTitle =
            togglePmNode.firstChild?.type?.name === 'toggleTitle'
              ? togglePmNode.firstChild.textContent
              : String(togglePmNode.attrs?.title || '');
          const bText = togglePmNode.childCount > 1 ? togglePmNode.child(1).textContent : '';
          return findCrossMasalaToggleMatches({
            toggleId: String(togglePmNode.attrs?.toggleId || ''),
            toggleTitle: tTitle,
            toggleBodyText: bText,
            currentMasalaId,
            masail,
            getDoc: (id) => masalaQuickPeekCache.get(id)?.content,
          });
        })()
      : [];

  const turnTargets: Array<{
    id: BlockTurnTarget;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'paragraph', label: 'فقرة نصية', icon: <Type size={13} /> },
    { id: 'heading1', label: 'عنوان كبير H1', icon: <Heading1 size={13} /> },
    { id: 'heading2', label: 'عنوان أوسط H2', icon: <Heading2 size={13} /> },
    { id: 'heading3', label: 'عنوان فرعي H3', icon: <Heading3 size={13} /> },
    { id: 'bulletList', label: 'قائمة نقطية', icon: <List size={13} /> },
    { id: 'orderedList', label: 'قائمة مرقمة', icon: <ListOrdered size={13} /> },
    { id: 'taskList', label: 'قائمة مهام', icon: <CheckSquare size={13} /> },
    { id: 'blockquote', label: 'اقتباس بسيط', icon: <Quote size={13} /> },
    { id: 'scholarlyQuote', label: 'نقل علمي موثق', icon: <BookOpen size={13} /> },
    { id: 'callout_benefit', label: 'بطاقة فائدة', icon: <Sparkles size={13} /> },
    { id: 'callout_alert', label: 'بطاقة تنبيه', icon: <AlertTriangle size={13} /> },
    { id: 'toggle', label: 'قائمة مطوية', icon: <ChevronRight size={13} /> },
  ];

  const surfaceHeight = surfaceRef.current?.clientHeight || 720;
  const menuTopClamped = activeBlock
    ? Math.max(8, Math.min(activeBlock.topPx + 24, Math.max(24, surfaceHeight - 260)))
    : 12;

  return (
    <>
      {/* Subtle Light Highlight Overlay When User Clicks the 6-Dot Handle */}
      {selectedBlockHighlight && !dragState && (
        <div
          aria-hidden="true"
          data-testid="notion-block-selected-highlight"
          style={{
            top: `${Math.max(2, selectedBlockHighlight.topPx - 2)}px`,
            height: `${Math.max(24, selectedBlockHighlight.heightPx + 4)}px`,
            left: '28px',
            right: `${Math.max(16, selectedBlockHighlight.rightPx + 22)}px`,
          }}
          className="pointer-events-none absolute z-[5] rounded-lg bg-amber-500/[0.055] ring-1 ring-amber-600/20 transition-all duration-150"
        />
      )}

      {/* Blended Ghost Margin Controls (+ and ⋮⋮) — works for top-level AND blocks inside toggles */}
      {activeBlock && !dragState && (
        <div
          data-notion-block-gutter="true"
          data-testid="notion-block-gutter"
          data-block-depth={activeBlock.depth}
          style={{
            top: `${Math.max(4, activeBlock.topPx + 3)}px`,
            right: `${activeBlock.rightPx}px`,
          }}
          className={`absolute z-20 flex items-center gap-0.5 select-none transition-opacity duration-150 ${
            alwaysVisible ? 'opacity-80 hover:opacity-100' : 'opacity-35 hover:opacity-95'
          }`}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <button
            type="button"
            data-testid="notion-block-add-btn"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpenPos(null);
              insertParagraphAfterBlockAtPos(editor, activeBlock.pos, { openSlash: !e.shiftKey });
            }}
            aria-label="إدراج كتلة جديدة بالأسفل"
            title="إضافة سطر / كتلة جديدة بالأسفل"
            className="w-[18px] h-[18px] flex items-center justify-center rounded text-stone-400 hover:text-stone-700 hover:bg-stone-900/[0.06] transition-colors cursor-pointer"
          >
            <Plus size={12} strokeWidth={2} />
          </button>

          <button
            type="button"
            data-testid="notion-block-drag-handle"
            onPointerDown={handleGripPointerDown}
            aria-label="تحريك أو خيارات الكتلة"
            className="w-[16px] h-[18px] flex items-center justify-center rounded text-stone-400 hover:text-stone-700 hover:bg-stone-900/[0.06] transition-colors cursor-grab active:cursor-grabbing"
          >
            <GripVertical size={12} />
          </button>
        </div>
      )}

      {/* Clean Minimal Drag Drop-Line */}
      {dragState && dragState.moved && (
        <div
          aria-hidden="true"
          data-testid="notion-block-drop-line"
          data-drop-into-toggle={dragState.drop.kind === 'toggleBody' ? 'true' : 'false'}
          style={{
            top: `${Math.max(4, dragState.drop.lineTopPx)}px`,
            left: '36px',
            right: `${dragState.drop.lineRightPx}px`,
          }}
          className="pointer-events-none absolute z-30 flex items-center"
        >
          <span className="w-2 h-2 rounded-full bg-amber-600/80 shrink-0" />
          {dragState.drop.kind === 'toggleBody' && (
            <span className="mx-1.5 px-1.5 py-0.5 rounded-full bg-amber-50 border border-amber-300/80 text-[9.5px] font-semibold text-amber-800 whitespace-nowrap">
              داخل المطوية
            </span>
          )}
          <span className="flex-1 h-[2px] bg-amber-600/75 rounded-full" />
        </div>
      )}

      {/* Sleek Compact Blended Block Menu */}
      {menuOpenPos !== null && activeBlock && activeBlock.pos === menuOpenPos && (
        <div
          ref={menuRef}
          dir="rtl"
          data-testid="notion-block-menu"
          style={{
            top: `${menuTopClamped}px`,
            right: `${activeBlock.rightPx + 36}px`,
          }}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          className="absolute z-40 w-44 rounded-xl bg-[#FFFEFC]/95 backdrop-blur-md border border-stone-200/80 shadow-[0_10px_28px_rgba(28,25,23,0.10)] p-1 text-right select-none"
        >
          {/* Subtle Header + Quick Reorder Arrows */}
          <div className="flex items-center justify-between px-2 py-1 border-b border-stone-100/90 mb-0.5">
            <span className="text-[10.5px] font-semibold text-stone-400 truncate">
              {multiSelectedPositions.length > 1
                ? `تحديد متعدد (${multiSelectedPositions.length} كتل)`
                : getBlockArabicLabel(activeBlock.nodeType, activeBlock.attrs)}
            </span>
            {multiSelectedPositions.length <= 1 && (
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                disabled={activeBlock.siblingIndex === 0}
                onClick={() => {
                  moveBlockWithinContainerAtPos(
                    editor,
                    activeBlock.pos,
                    activeBlock.siblingIndex - 1
                  );
                  setMenuOpenPos(null);
                  setHovered(null);
                }}
                title="تحريك للأعلى"
                className="p-1 rounded text-stone-500 hover:text-stone-800 hover:bg-stone-100 disabled:opacity-30 cursor-pointer disabled:cursor-default"
              >
                <ArrowUp size={12} />
              </button>
              <button
                type="button"
                disabled={activeBlock.siblingIndex >= activeBlock.siblingCount - 1}
                onClick={() => {
                  moveBlockWithinContainerAtPos(
                    editor,
                    activeBlock.pos,
                    activeBlock.siblingIndex + 2
                  );
                  setMenuOpenPos(null);
                  setHovered(null);
                }}
                title="تحريك للأسفل"
                className="p-1 rounded text-stone-500 hover:text-stone-800 hover:bg-stone-100 disabled:opacity-30 cursor-pointer disabled:cursor-default"
              >
                <ArrowDown size={12} />
              </button>
            </div>
            )}
          </div>

          {/* Slim Action Rows */}
          {multiSelectedPositions.length <= 1 && isTextConvertibleBlock(activeBlock.nodeType) && (
            <div
              className="relative"
              onMouseEnter={() => setTurnMenuOpen(true)}
              onMouseLeave={() => setTurnMenuOpen(false)}
            >
              <button
                type="button"
                onClick={() => setTurnMenuOpen((prev) => !prev)}
                className="w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-xs font-medium text-stone-700 hover:bg-stone-100/85 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Sparkles size={13} className="text-amber-600/85" />
                  <span>تحويل إلى</span>
                </span>
                <ChevronLeft size={12} className="text-stone-400" />
              </button>

              {turnMenuOpen && (
                <div
                  data-testid="notion-block-turn-submenu"
                  className="absolute top-0 right-full mr-1 w-44 max-h-64 overflow-y-auto custom-scrollbar rounded-xl bg-[#FFFEFC]/98 backdrop-blur-md border border-stone-200/85 shadow-[0_12px_32px_rgba(28,25,23,0.12)] p-1 space-y-0.5 z-50"
                >
                  {turnTargets.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`notion-turn-${item.id}`}
                      onClick={() => {
                        turnBlockIntoAtPos(editor, activeBlock.pos, item.id);
                        setMenuOpenPos(null);
                        setHovered(null);
                      }}
                      className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[11.5px] font-medium text-stone-700 hover:bg-stone-100/90 hover:text-stone-900 transition-colors cursor-pointer text-right"
                    >
                      <span className="text-stone-500 shrink-0">{item.icon}</span>
                      <span className="truncate">{item.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {(multiSelectedPositions.length > 1 || activeBlock.nodeType !== 'toggle') && (
            <button
              type="button"
              data-testid="notion-block-wrap-toggle-btn"
              onClick={() => {
                if (multiSelectedPositions.length > 1) {
                  wrapBlockRangeInToggleAtPositions(editor, multiSelectedPositions);
                } else {
                  wrapBlockInToggleAtPos(editor, activeBlock.pos);
                }
                setMenuOpenPos(null);
                setSelectedBlockHighlight(null);
                setMultiSelectedPositions([]);
                setHovered(null);
              }}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs font-medium text-stone-700 hover:bg-stone-100/85 transition-colors cursor-pointer"
            >
              <ChevronRight size={13} className="text-amber-600/85" />
              <span>
                {multiSelectedPositions.length > 1
                  ? `وضع الكل داخل مطوية (${multiSelectedPositions.length})`
                  : 'وضع داخل قائمة مطوية'}
              </span>
            </button>
          )}

          {multiSelectedPositions.length <= 1 && activeBlock.depth > 0 && (
            <button
              type="button"
              data-testid="notion-block-lift-toggle-btn"
              onClick={() => {
                liftBlockOutOfToggleAtPos(editor, activeBlock.pos);
                setMenuOpenPos(null);
                setHovered(null);
              }}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs font-medium text-stone-700 hover:bg-stone-100/85 transition-colors cursor-pointer"
            >
              <CornerUpRight size={13} className="text-teal-700/85" />
              <span>إخراج من المطوية</span>
            </button>
          )}

          {multiSelectedPositions.length <= 1 && (
          <>
          <button
            type="button"
            data-testid="notion-block-copy-btn"
            onClick={() => {
              const node = editor.state.doc.nodeAt(activeBlock.pos);
              if (node) {
                const plain =
                  node.type.name === 'toggle'
                    ? formatToggleClipboardText(
                        node.firstChild?.textContent || '',
                        extractToggleBodyNodes(node.toJSON())
                      )
                    : node.textContent || '';
                void copyBlockNodeToClipboard(editor, node, plain).then((ok) => {
                  if (ok) {
                    setCopiedBlockNotice(true);
                    setTimeout(() => setCopiedBlockNotice(false), 1200);
                  }
                });
              }
              setMenuOpenPos(null);
            }}
            className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs font-medium text-stone-700 hover:bg-stone-100/85 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <ClipboardCopy size={13} className="text-teal-700" />
              <span>{copiedBlockNotice ? 'تم النسخ!' : 'نسخ الكتلة'}</span>
            </span>
            <kbd dir="ltr" className="text-[9.5px] font-mono text-stone-400">
              Ctrl+C
            </kbd>
          </button>

          {menuToggleMatches.length > 0 && (
            <button
              type="button"
              data-testid="notion-block-cite-match-btn"
              onClick={() => {
                insertCitationInsideToggleBody(editor, activeBlock.pos, menuToggleMatches[0], 'link');
                setMenuOpenPos(null);
                setSelectedBlockHighlight(null);
              }}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs font-medium text-teal-800 bg-teal-50/70 hover:bg-teal-100/80 transition-colors cursor-pointer"
            >
              <Link2 size={13} className="text-teal-700 shrink-0" />
              <span className="truncate">إحالة للنظير ({menuToggleMatches[0].masalaTitle})</span>
            </button>
          )}

          {onToggleEdgeBookmark && (
            <button
              type="button"
              data-testid="notion-block-edge-bookmark-btn"
              onClick={() => {
                onToggleEdgeBookmark(activeBlock.pos);
                setMenuOpenPos(null);
                setSelectedBlockHighlight(null);
              }}
              className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs font-medium text-stone-700 hover:bg-amber-50/80 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Bookmark
                  size={13}
                  style={
                    activeBlock.attrs?.edgeBookmark?.color
                      ? { color: activeBlock.attrs.edgeBookmark.color, fill: activeBlock.attrs.edgeBookmark.color }
                      : undefined
                  }
                  className={activeBlock.attrs?.edgeBookmark?.color ? '' : 'text-[#C94A4A]'}
                />
                <span>
                  {activeBlock.attrs?.edgeBookmark
                    ? 'تعديل العلامة الورقية'
                    : 'علامة ورقية جانبية'}
                </span>
              </span>
              {activeBlock.attrs?.edgeBookmark?.color && (
                <span
                  className="w-2.5 h-2.5 rounded-sm border border-black/15 shrink-0"
                  style={{ backgroundColor: activeBlock.attrs.edgeBookmark.color }}
                />
              )}
            </button>
          )}

          <button
            type="button"
            data-testid="notion-block-duplicate-btn"
            onClick={() => {
              duplicateBlockAtPos(editor, activeBlock.pos);
              setMenuOpenPos(null);
              setHovered(null);
            }}
            className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs font-medium text-stone-700 hover:bg-stone-100/85 transition-colors cursor-pointer"
          >
            <Copy size={13} className="text-stone-500" />
            <span>تكرار</span>
          </button>
          </>
          )}

          <button
            type="button"
            data-testid="notion-block-delete-btn"
            onClick={() => {
              if (multiSelectedPositions.length > 1) {
                deleteBlockRangeAtPositions(editor, multiSelectedPositions);
              } else {
                deleteBlockAtPos(editor, activeBlock.pos);
              }
              setMenuOpenPos(null);
              setSelectedBlockHighlight(null);
              setMultiSelectedPositions([]);
              setHovered(null);
            }}
            className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs font-medium text-rose-600 hover:bg-rose-50/90 transition-colors cursor-pointer"
          >
            <Trash2 size={13} />
            <span>
              {multiSelectedPositions.length > 1
                ? `حذف المحدد (${multiSelectedPositions.length})`
                : 'حذف'}
            </span>
          </button>
        </div>
      )}
    </>
  );
};
