import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { ArrowLeft, ArrowRight, Bookmark, Check, Palette, Timer, Trash2, X } from 'lucide-react';
import { collectVisibleBlocks } from '../../utils/blockEditorHelpers';
import {
  DEFAULT_EDGE_BOOKMARK_COLOR,
  EDGE_BOOKMARK_PRESETS,
  EdgeBookmarkData,
  EdgeBookmarkSide,
  QUICK_EDGE_BOOKMARK_LABELS,
  getEdgeBookmarkContrast,
  getEdgeBookmarkDarkerBorder,
  normalizeEdgeBookmark,
  resolveEdgeBookmarkPositions,
} from '../../utils/edgeBookmarkHelpers';
import { normalizeMediaTimestampNotes } from '../../utils/mediaCommentHelpers';
import { formatMediaTimestamp } from '../../utils/timestampHelpers';

interface MeasuredRegularTab {
  kind: 'block';
  key: string;
  pos: number;
  blockTopPx: number;
  blockHeightPx: number;
  displayTopPx: number;
  data: EdgeBookmarkData;
}

interface MeasuredCommentRibbon {
  kind: 'comment';
  key: string;
  cardPos: number;
  commentId: string;
  timeSeconds: number;
  timeLabel: string;
  mediaTitle: string;
  commentTitle: string;
  blockTopPx: number;
  blockHeightPx: number;
  displayTopPx: number;
  data: EdgeBookmarkData;
}

interface FoldedCommentSummary {
  commentId: string;
  timeSeconds: number;
  timeLabel: string;
  commentTitle: string;
  data: EdgeBookmarkData;
}

interface MeasuredFoldedStack {
  kind: 'foldedStack';
  key: string;
  cardPos: number;
  mediaTitle: string;
  side: EdgeBookmarkSide;
  blockTopPx: number;
  blockHeightPx: number;
  displayTopPx: number;
  items: FoldedCommentSummary[];
}

type EditingTarget =
  | { kind: 'block'; pos: number }
  | { kind: 'comment'; cardPos: number; commentId: string };

export interface EdgeBookmarkLayerProps {
  editor: Editor | null;
  surfaceRef: React.RefObject<HTMLDivElement | null>;
  readOnly?: boolean;
  /** External request to open/create a sticking-out bookmark editor for a block position */
  activeEditRequest?: { pos: number; nonce: number } | null;
  onClearEditRequest?: () => void;
}

/**
 * Updates or removes `edgeBookmark` attribute on any TipTap block node at `pos`.
 * Fully undoable via Ctrl+Z and saved natively inside aljami.db & Snapshots (لقطات).
 */
export function setBlockEdgeBookmarkAtPos(
  editor: Editor | null,
  pos: number,
  next: EdgeBookmarkData | null
): boolean {
  if (!editor || editor.isDestroyed) return false;
  try {
    const { doc, tr } = editor.state;
    if (pos < 0 || pos >= doc.content.size) return false;
    const node = doc.nodeAt(pos);
    if (!node) return false;
    const normalized = next ? normalizeEdgeBookmark(next) : null;
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, edgeBookmark: normalized });
    editor.view.dispatch(tr);
    return true;
  } catch {
    return false;
  }
}

/**
 * Updates or removes `edgeBookmark` on a single timestamp comment inside a video/bookmark card's `bookmarks[]`.
 * Keeps 100% compatibility with FTS5 search, exports, [[ deep links, undo/redo & snapshots!
 */
export function setCommentEdgeBookmarkAtPos(
  editor: Editor | null,
  cardPos: number,
  commentId: string,
  next: EdgeBookmarkData | null
): boolean {
  if (!editor || editor.isDestroyed || !commentId) return false;
  try {
    const { doc, tr } = editor.state;
    if (cardPos < 0 || cardPos >= doc.content.size) return false;
    const node = doc.nodeAt(cardPos);
    if (!node || !Array.isArray(node.attrs?.bookmarks)) return false;
    const normalized = next ? normalizeEdgeBookmark(next) : null;
    let changed = false;
    const nextBookmarks = node.attrs.bookmarks.map((raw: any) => {
      if (!raw || typeof raw !== 'object' || raw.id !== commentId) return raw;
      changed = true;
      if (normalized) {
        return { ...raw, edgeBookmark: normalized };
      }
      const { edgeBookmark: _removed, ...rest } = raw;
      return rest;
    });
    if (!changed) return false;
    tr.setNodeMarkup(cardPos, undefined, { ...node.attrs, bookmarks: nextBookmarks });
    editor.view.dispatch(tr);
    return true;
  } catch {
    return false;
  }
}

function findCardAndComment(
  editor: Editor,
  commentId: string
): { cardPos: number; comment: ReturnType<typeof normalizeMediaTimestampNotes>[number] } | null {
  let found: { cardPos: number; comment: ReturnType<typeof normalizeMediaTimestampNotes>[number] } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === 'bookmarkBlock' || node.type.name === 'embedBlock') {
      const notes = normalizeMediaTimestampNotes(node.attrs?.bookmarks);
      const hit = notes.find((n) => n.id === commentId);
      if (hit) {
        found = { cardPos: pos, comment: hit };
        return false;
      }
    }
  });
  return found;
}

export const EdgeBookmarkLayer: React.FC<EdgeBookmarkLayerProps> = ({
  editor,
  surfaceRef,
  readOnly = false,
  activeEditRequest = null,
  onClearEditRequest,
}) => {
  const [regularTabs, setRegularTabs] = useState<MeasuredRegularTab[]>([]);
  const [commentRibbons, setCommentRibbons] = useState<MeasuredCommentRibbon[]>([]);
  const [foldedStacks, setFoldedStacks] = useState<MeasuredFoldedStack[]>([]);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [hoveredFoldKey, setHoveredFoldKey] = useState<string | null>(null);
  const [editingTarget, setEditingTarget] = useState<EditingTarget | null>(null);

  const [draftColor, setDraftColor] = useState<string>(DEFAULT_EDGE_BOOKMARK_COLOR);
  const [draftLabel, setDraftLabel] = useState<string>('');
  const [draftSide, setDraftSide] = useState<EdgeBookmarkSide>('left');

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastNonceRef = useRef<number>(0);

  const measureAll = useCallback(() => {
    if (!editor || editor.isDestroyed || !surfaceRef.current) {
      setRegularTabs([]);
      setCommentRibbons([]);
      setFoldedStacks([]);
      return;
    }
    try {
      const surfaceEl = surfaceRef.current;
      const surfaceRect = surfaceEl.getBoundingClientRect();
      if (surfaceRect.width <= 0) return;

      const blocks = collectVisibleBlocks(editor.state.doc);
      const rawBlocks: Array<{
        pos: number;
        blockTopPx: number;
        blockHeightPx: number;
        data: EdgeBookmarkData;
      }> = [];
      const rawCommentRibbons: Array<{
        cardPos: number;
        commentId: string;
        timeSeconds: number;
        timeLabel: string;
        mediaTitle: string;
        commentTitle: string;
        blockTopPx: number;
        blockHeightPx: number;
        data: EdgeBookmarkData;
      }> = [];
      const rawStacks: Array<{
        cardPos: number;
        mediaTitle: string;
        side: EdgeBookmarkSide;
        blockTopPx: number;
        blockHeightPx: number;
        items: FoldedCommentSummary[];
      }> = [];

      for (const b of blocks) {
        let dom: HTMLElement | null = null;
        try {
          const raw = editor.view.nodeDOM(b.pos);
          if (raw && raw.nodeType === 1) dom = raw as HTMLElement;
        } catch {
          dom = null;
        }
        if (!dom || typeof dom.getBoundingClientRect !== 'function') continue;
        const cardRect = dom.getBoundingClientRect();
        if (cardRect.height <= 0 && cardRect.width <= 0) continue;

        // 1. Regular block-level sticking-out paper tab
        const bm = normalizeEdgeBookmark(b.node.attrs?.edgeBookmark);
        if (bm) {
          rawBlocks.push({
            pos: b.pos,
            blockTopPx: Math.round(cardRect.top - surfaceRect.top),
            blockHeightPx: Math.round(cardRect.height),
            data: bm,
          });
        }

        // 2. Bookmarked comments inside video / bookmark cards
        if (b.node.type.name === 'bookmarkBlock' || b.node.type.name === 'embedBlock') {
          const mediaTitle = String(b.node.attrs?.title || 'فيديو');
          const notes = normalizeMediaTimestampNotes(b.node.attrs?.bookmarks);
          const bookmarkedNotes = notes.filter((n) => n.edgeBookmark);
          if (bookmarkedNotes.length === 0) continue;

          const hiddenBySide: Record<EdgeBookmarkSide, FoldedCommentSummary[]> = {
            left: [],
            right: [],
          };

          for (const n of bookmarkedNotes) {
            const cBm = n.edgeBookmark!;
            const timeLabel = formatMediaTimestamp(n.time);
            const commentTitle =
              (n.title || '').trim() ||
              (n.label || '').split('\n')[0].replace(/^(>>|<<|>|-|•)\s*/, '').trim().slice(0, 32);

            const commentEl = dom.querySelector<HTMLElement>(`[data-comment-id="${n.id}"]`);
            if (commentEl) {
              const cRect = commentEl.getBoundingClientRect();
              if (cRect.height > 0) {
                rawCommentRibbons.push({
                  cardPos: b.pos,
                  commentId: n.id,
                  timeSeconds: n.time,
                  timeLabel,
                  mediaTitle,
                  commentTitle,
                  blockTopPx: Math.round(cRect.top - surfaceRect.top),
                  blockHeightPx: Math.round(cRect.height),
                  data: cBm,
                });
                continue;
              }
            }

            // Tray is folded (مطوي) or comment is filtered out → group into peeking stacked mini-fan!
            const side: EdgeBookmarkSide = cBm.side || 'left';
            hiddenBySide[side].push({
              commentId: n.id,
              timeSeconds: n.time,
              timeLabel,
              commentTitle,
              data: cBm,
            });
          }

          for (const side of ['left', 'right'] as const) {
            if (hiddenBySide[side].length > 0) {
              rawStacks.push({
                cardPos: b.pos,
                mediaTitle,
                side,
                blockTopPx: Math.round(cardRect.top - surfaceRect.top),
                blockHeightPx: Math.round(cardRect.height),
                items: hiddenBySide[side],
              });
            }
          }
        }
      }

      // Unified collision-avoidance pass so regular tabs, open comment ribbons, and folded stacks NEVER overlap!
      const slots: Array<{ key: string; side: EdgeBookmarkSide; desiredTopPx: number; height: number; syntheticPos: number }> = [];
      let nextSyn = 1;

      rawBlocks.forEach((f) => {
        slots.push({
          key: `b_${f.pos}`,
          side: f.data.side || 'left',
          desiredTopPx: Math.max(8, f.blockTopPx + Math.min(8, Math.max(0, Math.round((f.blockHeightPx - 28) / 2)))),
          height: 28,
          syntheticPos: nextSyn++,
        });
      });

      rawCommentRibbons.forEach((c) => {
        slots.push({
          key: `c_${c.cardPos}_${c.commentId}`,
          side: c.data.side || 'left',
          desiredTopPx: Math.max(8, c.blockTopPx + 10),
          height: 24,
          syntheticPos: nextSyn++,
        });
      });

      rawStacks.forEach((s) => {
        slots.push({
          key: `s_${s.cardPos}_${s.side}`,
          side: s.side,
          desiredTopPx: Math.max(8, s.blockTopPx + Math.min(10, Math.max(0, Math.round((s.blockHeightPx - 26) / 2)))),
          height: 26,
          syntheticPos: nextSyn++,
        });
      });

      const resolved = resolveEdgeBookmarkPositions(
        slots.map((s) => ({
          pos: s.syntheticPos,
          side: s.side,
          desiredTopPx: s.desiredTopPx,
          tabHeightPx: s.height,
        })),
        5,
        26
      );
      const topByKey = new Map<string, number>();
      slots.forEach((s) => topByKey.set(s.key, resolved.get(s.syntheticPos) ?? s.desiredTopPx));

      setRegularTabs(
        rawBlocks.map((f) => ({
          kind: 'block',
          key: `b_${f.pos}`,
          ...f,
          displayTopPx: topByKey.get(`b_${f.pos}`) ?? f.blockTopPx,
        }))
      );
      setCommentRibbons(
        rawCommentRibbons.map((c) => ({
          kind: 'comment',
          key: `c_${c.cardPos}_${c.commentId}`,
          ...c,
          displayTopPx: topByKey.get(`c_${c.cardPos}_${c.commentId}`) ?? c.blockTopPx,
        }))
      );
      setFoldedStacks(
        rawStacks.map((s) => ({
          kind: 'foldedStack',
          key: `s_${s.cardPos}_${s.side}`,
          ...s,
          displayTopPx: topByKey.get(`s_${s.cardPos}_${s.side}`) ?? s.blockTopPx,
        }))
      );
    } catch {
      // Never crash overlay measurement during rapid editor mutations
    }
  }, [editor, surfaceRef]);

  const scheduleMeasure = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      measureAll();
    });
  }, [measureAll]);

  useEffect(() => {
    scheduleMeasure();
    if (!editor || editor.isDestroyed) return;
    editor.on('transaction', scheduleMeasure);
    editor.on('update', scheduleMeasure);
    window.addEventListener('resize', scheduleMeasure);

    // Re-measure when user clicks toggles or opens/closes video comments trays
    const surface = surfaceRef.current;
    let mo: MutationObserver | null = null;
    let ro: ResizeObserver | null = null;
    if (surface && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(scheduleMeasure);
      ro.observe(surface);
    }
    if (surface && typeof MutationObserver !== 'undefined') {
      mo = new MutationObserver(scheduleMeasure);
      mo.observe(surface, { childList: true, subtree: true });
    }

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      editor.off('transaction', scheduleMeasure);
      editor.off('update', scheduleMeasure);
      window.removeEventListener('resize', scheduleMeasure);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [editor, surfaceRef, scheduleMeasure]);

  // Handle external request from the 6-dot block menu ("علامة ورقية جانبية")
  useEffect(() => {
    if (!activeEditRequest || !editor || editor.isDestroyed || readOnly) return;
    if (lastNonceRef.current === activeEditRequest.nonce) return;
    lastNonceRef.current = activeEditRequest.nonce;

    const { pos } = activeEditRequest;
    const node = editor.state.doc.nodeAt(pos);
    if (!node) return;
    const existing = normalizeEdgeBookmark(node.attrs?.edgeBookmark);
    if (existing) {
      setDraftColor(existing.color);
      setDraftLabel(existing.label || '');
      setDraftSide(existing.side || 'left');
    } else {
      const fresh: EdgeBookmarkData = {
        color: DEFAULT_EDGE_BOOKMARK_COLOR,
        label: '',
        side: 'left',
      };
      setBlockEdgeBookmarkAtPos(editor, pos, fresh);
      setDraftColor(fresh.color);
      setDraftLabel('');
      setDraftSide('left');
    }
    setEditingTarget({ kind: 'block', pos });
    scheduleMeasure();
    window.setTimeout(() => inputRef.current?.focus(), 30);
  }, [activeEditRequest, editor, readOnly, scheduleMeasure]);

  // Handle external request from a video comment card's Bookmark icon button
  useEffect(() => {
    if (!editor || editor.isDestroyed || readOnly) return;
    const onEditCommentBm = (ev: Event) => {
      const detail = (ev as CustomEvent<{ commentId?: string; nonce?: number }>).detail;
      if (!detail?.commentId) return;
      const found = findCardAndComment(editor, detail.commentId);
      if (!found) return;
      const existing = normalizeEdgeBookmark(found.comment.edgeBookmark);
      if (existing) {
        setDraftColor(existing.color);
        setDraftLabel(existing.label || '');
        setDraftSide(existing.side || 'left');
      } else {
        const fresh: EdgeBookmarkData = {
          color: DEFAULT_EDGE_BOOKMARK_COLOR,
          label: '',
          side: 'left',
        };
        setCommentEdgeBookmarkAtPos(editor, found.cardPos, found.comment.id, fresh);
        setDraftColor(fresh.color);
        setDraftLabel('');
        setDraftSide('left');
      }
      setEditingTarget({ kind: 'comment', cardPos: found.cardPos, commentId: found.comment.id });
      scheduleMeasure();
      window.setTimeout(() => inputRef.current?.focus(), 40);
    };
    window.addEventListener('aljami:edit-comment-bookmark', onEditCommentBm);
    return () => window.removeEventListener('aljami:edit-comment-bookmark', onEditCommentBm);
  }, [editor, readOnly, scheduleMeasure]);

  // Outside click / Escape closes popover
  useEffect(() => {
    if (!editingTarget) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (popoverRef.current && target && popoverRef.current.contains(target)) return;
      if (target?.closest?.('[data-edge-bookmark-tab="true"]')) return;
      if (target?.closest?.('[data-notion-block-menu="true"]')) return;
      setEditingTarget(null);
      onClearEditRequest?.();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEditingTarget(null);
        onClearEditRequest?.();
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [editingTarget, onClearEditRequest]);

  const applyDraftLive = useCallback(
    (target: EditingTarget, patch: Partial<EdgeBookmarkData>) => {
      if (!editor || editor.isDestroyed || readOnly) return;
      const nextColor = patch.color ?? draftColor;
      const nextLabel = patch.label !== undefined ? patch.label : draftLabel;
      const nextSide = patch.side ?? draftSide;
      setDraftColor(nextColor);
      setDraftLabel(nextLabel);
      setDraftSide(nextSide);
      const data: EdgeBookmarkData = { color: nextColor, label: nextLabel, side: nextSide };
      if (target.kind === 'block') {
        setBlockEdgeBookmarkAtPos(editor, target.pos, data);
      } else {
        setCommentEdgeBookmarkAtPos(editor, target.cardPos, target.commentId, data);
      }
    },
    [editor, readOnly, draftColor, draftLabel, draftSide]
  );

  const handleSaveAndClose = () => {
    if (editingTarget && editor && !editor.isDestroyed) {
      const data: EdgeBookmarkData = { color: draftColor, label: draftLabel, side: draftSide };
      if (editingTarget.kind === 'block') {
        setBlockEdgeBookmarkAtPos(editor, editingTarget.pos, data);
      } else {
        setCommentEdgeBookmarkAtPos(editor, editingTarget.cardPos, editingTarget.commentId, data);
      }
    }
    setEditingTarget(null);
    onClearEditRequest?.();
  };

  const handleDelete = (target: EditingTarget) => {
    if (target.kind === 'block') {
      setBlockEdgeBookmarkAtPos(editor, target.pos, null);
    } else {
      setCommentEdgeBookmarkAtPos(editor, target.cardPos, target.commentId, null);
    }
    setEditingTarget(null);
    onClearEditRequest?.();
  };

  const triggerRevealComment = (commentId: string) => {
    setHoveredFoldKey(null);
    window.dispatchEvent(
      new CustomEvent('aljami:reveal-media-comment', {
        detail: { commentId, nonce: Date.now() },
      })
    );
  };

  const editingAnchor = useMemo<{ top: number; height: number; color: string; side: EdgeBookmarkSide; isComment: boolean } | null>(() => {
    if (!editingTarget) return null;
    if (editingTarget.kind === 'block') {
      const hit = regularTabs.find((t) => t.pos === editingTarget.pos);
      if (hit) {
        return { top: hit.displayTopPx, height: hit.blockHeightPx, color: hit.data.color, side: draftSide, isComment: false };
      }
      return { top: 40, height: 28, color: draftColor, side: draftSide, isComment: false };
    }
    const cHit = commentRibbons.find(
      (c) => c.cardPos === editingTarget.cardPos && c.commentId === editingTarget.commentId
    );
    if (cHit) {
      return { top: cHit.displayTopPx, height: cHit.blockHeightPx, color: cHit.data.color, side: draftSide, isComment: true };
    }
    return { top: 60, height: 28, color: draftColor, side: draftSide, isComment: true };
  }, [editingTarget, regularTabs, commentRibbons, draftColor, draftSide]);

  const hoveredHighlight = useMemo<{ top: number; height: number; color: string } | null>(() => {
    if (!hoveredKey) return null;
    const bt = regularTabs.find((t) => t.key === hoveredKey);
    if (bt) return { top: bt.blockTopPx, height: bt.blockHeightPx, color: bt.data.color };
    const ct = commentRibbons.find((c) => c.key === hoveredKey);
    if (ct) return { top: ct.blockTopPx, height: ct.blockHeightPx, color: ct.data.color };
    const st = foldedStacks.find((s) => s.key === hoveredKey);
    if (st) return { top: st.blockTopPx, height: st.blockHeightPx, color: st.items[0]?.data.color || DEFAULT_EDGE_BOOKMARK_COLOR };
    return null;
  }, [hoveredKey, regularTabs, commentRibbons, foldedStacks]);

  if (
    regularTabs.length === 0 &&
    commentRibbons.length === 0 &&
    foldedStacks.length === 0 &&
    !editingTarget
  ) {
    return null;
  }

  return (
    <div
      data-testid="edge-bookmark-layer"
      aria-label="العلامات الورقية الجانبية"
      className="pointer-events-none absolute inset-0 z-[25] overflow-visible"
    >
      {/* Subtle dashed line indicator linking hovered ribbon/tab to its exact line or comment */}
      {hoveredHighlight && (
        <div
          aria-hidden="true"
          style={{
            top: `${Math.max(2, hoveredHighlight.top - 2)}px`,
            height: `${Math.max(24, hoveredHighlight.height + 4)}px`,
            borderColor: `${hoveredHighlight.color}66`,
            backgroundColor: `${hoveredHighlight.color}0E`,
          }}
          className="pointer-events-none absolute inset-x-3 rounded-lg border border-dashed transition-all duration-150"
        />
      )}

      {/* 1. Regular Page Line Sticky Paper Tabs (Rectangular) */}
      {regularTabs.map((item) => {
        const isLeft = (item.data.side || 'left') === 'left';
        const fg = getEdgeBookmarkContrast(item.data.color);
        const edgeBorder = getEdgeBookmarkDarkerBorder(item.data.color, 0.78);
        const isActive =
          (editingTarget?.kind === 'block' && editingTarget.pos === item.pos) ||
          hoveredKey === item.key;
        const hasLabel = Boolean(item.data.label && item.data.label.trim());

        const posStyle: React.CSSProperties = isLeft
          ? {
              top: `${item.displayTopPx}px`,
              right: 'calc(100% - 10px)',
              backgroundColor: item.data.color,
              color: fg,
              borderColor: edgeBorder,
              boxShadow: isActive
                ? '-4px 4px 12px rgba(42, 33, 24, 0.24), inset -10px 0 0 rgba(0, 0, 0, 0.11)'
                : '-2px 2px 6px rgba(42, 33, 24, 0.16), inset -10px 0 0 rgba(0, 0, 0, 0.09)',
            }
          : {
              top: `${item.displayTopPx}px`,
              left: 'calc(100% - 10px)',
              backgroundColor: item.data.color,
              color: fg,
              borderColor: edgeBorder,
              boxShadow: isActive
                ? '4px 4px 12px rgba(42, 33, 24, 0.24), inset 10px 0 0 rgba(0, 0, 0, 0.11)'
                : '2px 2px 6px rgba(42, 33, 24, 0.16), inset 10px 0 0 rgba(0, 0, 0, 0.09)',
            };

        return (
          <button
            key={item.key}
            type="button"
            data-edge-bookmark-tab="true"
            data-testid={`edge-bookmark-tab-${item.pos}`}
            title={
              readOnly
                ? item.data.label || 'علامة ورقية'
                : item.data.label
                  ? `${item.data.label} — انقر للتعديل أو تغيير اللون`
                  : 'علامة ورقية — انقر للكتابة أو تغيير اللون'
            }
            onMouseEnter={() => setHoveredKey(item.key)}
            onMouseLeave={() => setHoveredKey((p) => (p === item.key ? null : p))}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (readOnly) return;
              setDraftColor(item.data.color);
              setDraftLabel(item.data.label || '');
              setDraftSide(item.data.side || 'left');
              setEditingTarget({ kind: 'block', pos: item.pos });
              window.setTimeout(() => inputRef.current?.focus(), 30);
            }}
            style={posStyle}
            className={`pointer-events-auto absolute h-[28px] border flex items-center whitespace-nowrap select-none transition-[transform,box-shadow] duration-150 ${
              readOnly ? 'cursor-default' : 'cursor-pointer'
            } ${
              isLeft
                ? `rounded-l-md rounded-r-[3px] pl-2.5 pr-4 ${isActive ? '-translate-x-1' : 'hover:-translate-x-1'}`
                : `rounded-r-md rounded-l-[3px] pr-2.5 pl-4 ${isActive ? 'translate-x-1' : 'hover:translate-x-1'}`
            }`}
          >
            <span
              aria-hidden="true"
              className={`absolute top-1 bottom-1 w-[1.5px] opacity-25 ${
                isLeft ? 'right-[9px] bg-black' : 'left-[9px] bg-black'
              }`}
            />
            <span
              dir="auto"
              className={`text-[11.5px] font-bold tracking-tight leading-none ${
                hasLabel ? 'max-w-[138px] truncate' : 'w-3 text-center opacity-85'
              }`}
            >
              {hasLabel ? item.data.label : '•'}
            </span>
          </button>
        );
      })}

      {/* 2. Open Video-Comment Notched Ribbon Pennants (visually distinct: swallow-tail cut + ⏱ micro-icon!) */}
      {commentRibbons.map((item) => {
        const isLeft = (item.data.side || 'left') === 'left';
        const fg = getEdgeBookmarkContrast(item.data.color);
        const isActive =
          (editingTarget?.kind === 'comment' &&
            editingTarget.cardPos === item.cardPos &&
            editingTarget.commentId === item.commentId) ||
          hoveredKey === item.key;
        const label = (item.data.label || '').trim();
        const clipPath = isLeft
          ? 'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%, 8px 50%)'
          : 'polygon(0% 0%, 100% 0%, calc(100% - 8px) 50%, 100% 100%, 0% 100%)';

        const posStyle: React.CSSProperties = isLeft
          ? {
              top: `${item.displayTopPx}px`,
              right: 'calc(100% - 8px)',
              backgroundColor: item.data.color,
              color: fg,
              clipPath,
              filter: isActive
                ? 'drop-shadow(-3px 3px 6px rgba(42,33,24,0.28))'
                : 'drop-shadow(-2px 2px 3px rgba(42,33,24,0.18))',
            }
          : {
              top: `${item.displayTopPx}px`,
              left: 'calc(100% - 8px)',
              backgroundColor: item.data.color,
              color: fg,
              clipPath,
              filter: isActive
                ? 'drop-shadow(3px 3px 6px rgba(42,33,24,0.28))'
                : 'drop-shadow(2px 2px 3px rgba(42,33,24,0.18))',
            };

        return (
          <button
            key={item.key}
            type="button"
            data-edge-bookmark-tab="true"
            data-testid={`edge-comment-ribbon-${item.commentId}`}
            title={`تعليق فيديو (${item.timeLabel}) — ${item.mediaTitle}${label ? `: ${label}` : ''}`}
            onMouseEnter={() => setHoveredKey(item.key)}
            onMouseLeave={() => setHoveredKey((p) => (p === item.key ? null : p))}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (readOnly) {
                triggerRevealComment(item.commentId);
                return;
              }
              setDraftColor(item.data.color);
              setDraftLabel(item.data.label || '');
              setDraftSide(item.data.side || 'left');
              setEditingTarget({
                kind: 'comment',
                cardPos: item.cardPos,
                commentId: item.commentId,
              });
              window.setTimeout(() => inputRef.current?.focus(), 30);
            }}
            style={posStyle}
            className={`pointer-events-auto absolute h-[24px] flex items-center gap-1 whitespace-nowrap select-none transition-transform duration-150 cursor-pointer ${
              isLeft
                ? `pl-3.5 pr-3 ${isActive ? '-translate-x-1' : 'hover:-translate-x-1'}`
                : `pr-3.5 pl-3 ${isActive ? 'translate-x-1' : 'hover:translate-x-1'}`
            }`}
          >
            <Timer size={10} className="opacity-90 shrink-0" />
            <span dir="ltr" className="font-mono text-[10px] font-bold leading-none opacity-95">
              {item.timeLabel}
            </span>
            {label && (
              <span dir="auto" className="text-[10.5px] font-bold leading-none max-w-[96px] truncate">
                {label}
              </span>
            )}
          </button>
        );
      })}

      {/* 3. Folded (مطوي) Video Stacked Peeking Ribbon Fan — click jumps & opens ONLY comments tray! */}
      {foldedStacks.map((stack) => {
        const isLeft = stack.side === 'left';
        const isSingle = stack.items.length === 1;
        const primary = stack.items[0];
        const showPopover = hoveredFoldKey === stack.key;
        const posStyle: React.CSSProperties = isLeft
          ? { top: `${stack.displayTopPx}px`, right: 'calc(100% - 8px)' }
          : { top: `${stack.displayTopPx}px`, left: 'calc(100% - 8px)' };

        return (
          <div
            key={stack.key}
            style={posStyle}
            onMouseEnter={() => {
              setHoveredKey(stack.key);
              setHoveredFoldKey(stack.key);
            }}
            onMouseLeave={() => {
              setHoveredKey((p) => (p === stack.key ? null : p));
              setHoveredFoldKey((p) => (p === stack.key ? null : p));
            }}
            className="pointer-events-auto absolute z-30"
          >
            <button
              type="button"
              data-edge-bookmark-tab="true"
              data-testid={`edge-folded-stack-${stack.cardPos}`}
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.stopPropagation();
                triggerRevealComment(primary.commentId);
              }}
              title={
                isSingle
                  ? `فتح تعليق (${primary.timeLabel}): ${primary.data.label || primary.commentTitle}`
                  : `${stack.items.length} تعليقات معلّمة داخل «${stack.mediaTitle}» — انقر للفتح`
              }
              className={`relative h-[26px] flex items-center cursor-pointer transition-transform duration-150 ${
                isLeft ? 'hover:-translate-x-1' : 'hover:translate-x-1'
              }`}
            >
              {/* Layered peeking color strips behind the front ribbon */}
              {stack.items
                .slice(0, 3)
                .reverse()
                .map((it, revIdx, arr) => {
                  const depth = arr.length - 1 - revIdx;
                  const clipPath = isLeft
                    ? 'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%, 7px 50%)'
                    : 'polygon(0% 0%, 100% 0%, calc(100% - 7px) 50%, 100% 100%, 0% 100%)';
                  const fg = getEdgeBookmarkContrast(it.data.color);
                  return (
                    <span
                      key={it.commentId}
                      style={{
                        backgroundColor: it.data.color,
                        color: fg,
                        clipPath,
                        transform: isLeft
                          ? `translate(${depth * -5}px, ${depth * 3}px)`
                          : `translate(${depth * 5}px, ${depth * 3}px)`,
                        zIndex: 10 - depth,
                        filter: 'drop-shadow(0 2px 3px rgba(42,33,24,0.22))',
                      }}
                      className={`h-[24px] flex items-center gap-1 whitespace-nowrap ${
                        depth === 0 ? 'relative' : 'absolute inset-0 pointer-events-none'
                      } ${isLeft ? 'pl-3 pr-2.5' : 'pr-3 pl-2.5'}`}
                    >
                      {depth === 0 && (
                        <>
                          <Timer size={10} className="opacity-90 shrink-0" />
                          <span className="font-mono text-[10px] font-extrabold leading-none">
                            {isSingle ? primary.timeLabel : stack.items.length}
                          </span>
                          {isSingle && primary.data.label && (
                            <span
                              dir="auto"
                              className="text-[10.5px] font-bold leading-none max-w-[78px] truncate"
                            >
                              {primary.data.label}
                            </span>
                          )}
                        </>
                      )}
                    </span>
                  );
                })}
            </button>

            {/* Hover Mini Index Popup for Folded Video Stacks */}
            {showPopover && (
              <div
                dir="rtl"
                onMouseDown={(e) => e.stopPropagation()}
                className={`absolute top-full mt-1.5 w-[228px] rounded-xl bg-[#FDF9F1]/98 backdrop-blur-md border border-[#D4C3A6] shadow-[0_12px_28px_rgba(42,33,24,0.18)] p-2 space-y-1 z-50 ${
                  isLeft ? 'left-0' : 'right-0'
                }`}
              >
                <div className="px-1 pb-1 border-b border-[#E5D9C4] text-[10.5px] font-bold text-[#6B4A2B] truncate">
                  {stack.mediaTitle}
                </div>
                {stack.items.map((it) => (
                  <button
                    key={it.commentId}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerRevealComment(it.commentId);
                    }}
                    className="w-full px-1.5 py-1.5 rounded-lg hover:bg-[#EFE5D3] flex items-center gap-1.5 text-right cursor-pointer transition-colors"
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0 border border-black/15"
                      style={{ backgroundColor: it.data.color }}
                    />
                    <span
                      dir="ltr"
                      className="font-mono text-[10px] font-bold text-[#7B4911] bg-[#F6EBD3] px-1 rounded shrink-0"
                    >
                      {it.timeLabel}
                    </span>
                    <span dir="auto" className="text-[11px] font-bold text-[#2E241B] truncate">
                      {it.data.label || it.commentTitle || 'تعليق معلّم'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}

      {/* Shared Warm Parchment Bookmark Editor Popover (works for BOTH page lines & video comments!) */}
      {editingTarget && !readOnly && editingAnchor && (
        <div
          ref={popoverRef}
          dir="rtl"
          data-testid="edge-bookmark-popover"
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          style={{
            top: `${Math.max(8, editingAnchor.top + 32)}px`,
            ...(editingAnchor.side === 'left' ? { left: '8px' } : { right: '8px' }),
          }}
          className="pointer-events-auto absolute z-50 w-[262px] rounded-xl bg-[#FDF9F1]/98 backdrop-blur-md border border-[#D4C3A6] shadow-[0_14px_34px_rgba(42,33,24,0.18)] p-3 space-y-2.5 font-sans"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#3B2E22]">
              <span
                className="w-3 h-3 rounded-sm border shrink-0"
                style={{
                  backgroundColor: draftColor,
                  borderColor: getEdgeBookmarkDarkerBorder(draftColor),
                }}
              />
              <span>
                {editingAnchor.isComment ? 'شريط علامة لتعليق الفيديو' : 'علامة ورقية جانبية'}
              </span>
            </div>
            <button
              type="button"
              onClick={handleSaveAndClose}
              className="p-1 rounded-md text-[#8A755E] hover:text-[#2E241B] hover:bg-[#EFE5D3] cursor-pointer"
            >
              <X size={13} />
            </button>
          </div>

          <div className="space-y-1.5">
            <input
              ref={inputRef}
              type="text"
              dir="auto"
              maxLength={42}
              value={draftLabel}
              onChange={(e) => applyDraftLive(editingTarget, { label: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleSaveAndClose();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setEditingTarget(null);
                  onClearEditRequest?.();
                }
              }}
              placeholder="اكتب نصاً (مثل: مهم أو important)..."
              className="w-full h-8 px-2.5 rounded-lg bg-[#FFFEFA] border border-[#D8CBB4] focus:border-[#B47032] focus:outline-none text-xs font-bold text-[#2E241B] placeholder:font-normal placeholder:text-[#9C8972]"
            />

            <div className="flex flex-wrap gap-1">
              {QUICK_EDGE_BOOKMARK_LABELS.map((ql) => (
                <button
                  key={ql}
                  type="button"
                  onClick={() => applyDraftLive(editingTarget, { label: ql })}
                  className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold cursor-pointer transition-colors ${
                    draftLabel === ql
                      ? 'bg-[#8A4A1F] border-[#763E18] text-[#FFFBF4]'
                      : 'bg-[#F3ECE0] hover:bg-[#E7DAC3] border-[#D8CBB4] text-[#574534]'
                  }`}
                >
                  {ql}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10.5px] font-bold text-[#6B5946]">
              <span className="inline-flex items-center gap-1">
                <Palette size={11} />
                <span>لون الشريط</span>
              </span>
              <span dir="ltr" className="font-mono text-[10px] text-[#8A755E]">
                {draftColor}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {EDGE_BOOKMARK_PRESETS.map((p) => {
                const selected = draftColor.toUpperCase() === p.color.toUpperCase();
                return (
                  <button
                    key={p.id}
                    type="button"
                    title={p.label}
                    onClick={() => applyDraftLive(editingTarget, { color: p.color })}
                    style={{
                      backgroundColor: p.color,
                      borderColor: getEdgeBookmarkDarkerBorder(p.color),
                    }}
                    className={`w-6 h-6 rounded-md border cursor-pointer transition-transform hover:scale-110 flex items-center justify-center ${
                      selected ? 'ring-2 ring-offset-1 ring-[#6B4A2B] scale-105' : ''
                    }`}
                  >
                    {selected && (
                      <Check
                        size={11}
                        strokeWidth={3}
                        style={{ color: getEdgeBookmarkContrast(p.color) }}
                      />
                    )}
                  </button>
                );
              })}

              <label
                title="اختيار أي لون مخصص"
                className="w-6 h-6 rounded-md border border-dashed border-[#A68E6C] bg-gradient-to-br from-rose-300 via-amber-200 to-sky-300 cursor-pointer flex items-center justify-center overflow-hidden hover:scale-110 transition-transform"
              >
                <input
                  type="color"
                  value={draftColor}
                  onChange={(e) => applyDraftLive(editingTarget, { color: e.target.value })}
                  className="opacity-0 w-0 h-0"
                />
                <Bookmark size={10} className="text-[#2E241B]/80" />
              </label>
            </div>
          </div>

          <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-[#E4D8C4]">
            <div className="inline-flex items-center rounded-lg border border-[#D8CBB4] bg-[#F3ECE0] p-0.5">
              <button
                type="button"
                onClick={() => applyDraftLive(editingTarget, { side: 'left' })}
                className={`px-2 py-1 rounded-md text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  draftSide === 'left'
                    ? 'bg-[#FFFEFA] text-[#3B2E22] shadow-2xs'
                    : 'text-[#7A6854] hover:text-[#3B2E22]'
                }`}
              >
                <ArrowLeft size={10} />
                <span>يسار</span>
              </button>
              <button
                type="button"
                onClick={() => applyDraftLive(editingTarget, { side: 'right' })}
                className={`px-2 py-1 rounded-md text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  draftSide === 'right'
                    ? 'bg-[#FFFEFA] text-[#3B2E22] shadow-2xs'
                    : 'text-[#7A6854] hover:text-[#3B2E22]'
                }`}
              >
                <span>يمين</span>
                <ArrowRight size={10} />
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleDelete(editingTarget)}
                title="إزالة العلامة الورقية"
                className="h-7 px-2 rounded-lg bg-[#F5E4E1] hover:bg-[#EDD5D1] border border-[#D5AAA4] text-[#7C2D2D] text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 size={11} />
                <span>إزالة</span>
              </button>
              <button
                type="button"
                onClick={handleSaveAndClose}
                className="h-7 px-2.5 rounded-lg bg-[#8A4A1F] hover:bg-[#703B17] text-[#FFFBF4] text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Check size={11} />
                <span>تم</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
