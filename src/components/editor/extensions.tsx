import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Node, Mark, Extension, InputRule, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import {
  NodeViewWrapper,
  NodeViewContent,
  ReactNodeViewRenderer,
} from '@tiptap/react';
import { useEditorSettings } from './EditorSettingsContext';
import { useEditorWorkspace, masalaQuickPeekCache } from './EditorWorkspaceContext';
import { normalizeEdgeBookmark } from '../../utils/edgeBookmarkHelpers';
import {
  Quote,
  BookOpen,
  Lightbulb,
  AlertCircle,
  Trash2,
  ArrowDown,
  CornerDownLeft,
  X,
  Copy,
  Check,
  Link2,
  Layers,
} from 'lucide-react';
import {
  sanitizeLinkUrl,
  formatToggleClipboardText,
  swapHardBreakLineInParagraphJson,
  isSuperBoldParagraph,
  resolveScopedSelectAllSelection,
} from '../../utils/editorHelpers';
import {
  buildUnwrappedToggleContent,
  computeToggleTitleMetrics,
  extractToggleBodyNodes,
} from '../../utils/toggleHelpers';
import {
  createToggleId,
  findCrossMasalaToggleMatches,
} from '../../utils/sectionTransclusionHelpers';
import {
  copyBlockNodeToClipboard,
  insertCitationInsideToggleBody,
} from '../../utils/blockEditorHelpers';

/**
 * Custom `stopEvent` for NodeViews (`ToggleBlock`, `ScholarlyQuote`, `CalloutBlock`).
 *
 * Why this is essential:
 * TipTap's default `NodeView.stopEvent` returns `true` for ANY event whose target is inside
 * `this.dom` (`<NodeViewWrapper>`) and outside `this.contentDOM` (`[data-node-view-content-react]`).
 * That blocked ProseMirror from handling `mousedown`, `mousemove`, `mouseup`, and `selectstart`
 * whenever the user started or dragged a selection touching `.toggle-indent-rail`, `.toggle-body-wrap`,
 * `.toggle-content`, or `.toggle-block`!
 *
 * By stopping ONLY events originating on actual form controls (`button`, `input`, `textarea`, `select`),
 * native ProseMirror text selection and copying inside and across `/toggle` blocks works 100% smoothly.
 */
function interactiveControlStopEvent({ event }: { event: Event }): boolean {
  const target = event.target as HTMLElement | null;
  if (!target || typeof target.closest !== 'function') return false;
  const control = target.closest('button, input, textarea, select');
  if (!control) return false;
  if (event.type === 'mousemove' || event.type === 'mouseup') {
    return document.activeElement === control;
  }
  return true;
}

function preserveEditorScroll(view: any, fn: () => void) {
  const scrollEl = view?.dom?.closest?.('.reading-layout-root') as HTMLElement | null;
  const savedTop = scrollEl ? scrollEl.scrollTop : null;
  fn();
  if (scrollEl && savedTop !== null) {
    scrollEl.scrollTop = savedTop;
    requestAnimationFrame(() => {
      if (scrollEl) scrollEl.scrollTop = savedTop;
    });
  }
}

/**
 * Moves the active line (`hardBreak`-delimited segment inside a multi-line paragraph)
 * or block (`paragraph`, `heading`, `listItem`, `toggle`, `scholarlyQuote`, `callout`, `divider`)
 * up or down while preserving cursor focus, selection offset, and exact viewport scroll position.
 */
export function moveActiveBlockOrLine(editor: any, direction: 'up' | 'down'): boolean {
  if (!editor || editor.isDestroyed || !editor.isEditable) return false;
  const { state, view } = editor;

  // 1. Check if focus is currently inside a `/toggle` title (`data-toggle-title-editable` or legacy `<textarea>`)
  const activeEl = (typeof document !== 'undefined' ? document.activeElement : null) as HTMLElement | null;
  const activeToggleTitle = activeEl?.closest?.(
    '[data-toggle-title-editable="true"], textarea[data-toggle-title-input="true"]'
  ) as HTMLElement | null;
  if (activeToggleTitle) {
    let togglePos: number | null = null;
    const rawPos = activeToggleTitle.getAttribute('data-toggle-pos');
    if (rawPos !== null && rawPos !== '' && !Number.isNaN(Number(rawPos))) {
      const parsed = Number(rawPos);
      const nodeAtPos = state.doc.nodeAt(parsed);
      if (nodeAtPos && nodeAtPos.type.name === 'toggle') {
        togglePos = parsed;
      }
    }
    if (togglePos === null) {
      state.doc.descendants((n: any, p: number) => {
        if (togglePos !== null) return false;
        if (n.type.name === 'toggle') {
          const dom = view.nodeDOM(p) as HTMLElement | null;
          if (dom && dom.contains(activeToggleTitle)) {
            togglePos = p;
            return false;
          }
        }
        return true;
      });
    }

    if (togglePos !== null) {
      const $pos = state.doc.resolve(togglePos);
      const parentDepth = $pos.depth;
      const parent = $pos.node(parentDepth);
      const index = $pos.index(parentDepth);
      const toggleNode = state.doc.nodeAt(togglePos);
      if (!toggleNode) return false;

      const blockStart = togglePos;
      const blockEnd = togglePos + toggleNode.nodeSize;

      let newTogglePos: number | null = null;
      const tr = state.tr;

      if (direction === 'up' && index > 0) {
        const prevNode = parent.child(index - 1);
        const prevStart = blockStart - prevNode.nodeSize;
        tr.replaceWith(prevStart, blockEnd, [toggleNode, prevNode]);
        newTogglePos = prevStart;
      } else if (direction === 'down' && index + 1 < parent.childCount) {
        const nextNode = parent.child(index + 1);
        const nextEnd = blockEnd + nextNode.nodeSize;
        tr.replaceWith(blockStart, nextEnd, [nextNode, toggleNode]);
        newTogglePos = blockStart + nextNode.nodeSize;
      }

      if (newTogglePos !== null) {
        const targetPos = newTogglePos;
        preserveEditorScroll(view, () => {
          view.dispatch(tr);
          requestAnimationFrame(() => {
            const movedToggle = view.state.doc.nodeAt(targetPos);
            if (movedToggle && movedToggle.type.name === 'toggle') {
              const titleNode = movedToggle.firstChild;
              if (titleNode) {
                const titleEndPos = targetPos + 1 + Math.max(0, titleNode.nodeSize - 1);
                editor.chain().focus().setTextSelection(titleEndPos).run();
              }
            }
          });
        });
        return true;
      }
      return false;
    }
  }

  const { selection } = state;
  const { $from, $to } = selection;

  // 2. If cursor is inside a paragraph/heading that uses <br> (`hardBreak`) lines, swap the line segment first!
  if (
    $from.depth >= 1 &&
    $from.sameParent($to) &&
    ($from.parent.type.name === 'paragraph' || $from.parent.type.name === 'heading')
  ) {
    const parentJson = $from.parent.toJSON();
    const swapped = swapHardBreakLineInParagraphJson(
      parentJson.content,
      $from.parentOffset,
      direction
    );
    if (swapped) {
      const blockStart = $from.before($from.depth);
      const blockEnd = $from.after($from.depth);
      const updatedNode = state.schema.nodeFromJSON({
        ...parentJson,
        content: swapped.swappedContent,
      });
      const tr = state.tr.replaceWith(blockStart, blockEnd, updatedNode);
      const newCursorPos = Math.min(
        tr.doc.content.size,
        Math.max(1, blockStart + 1 + swapped.newParentOffset)
      );
      const SelectionCtor = selection.constructor as any;
      if (typeof SelectionCtor.near === 'function') {
        tr.setSelection(SelectionCtor.near(tr.doc.resolve(newCursorPos)));
      }
      preserveEditorScroll(view, () => {
        view.dispatch(tr);
        view.dom.focus?.({ preventScroll: true });
      });
      return true;
    }
  }

  // 3. Block-level swap: climb from innermost movable block up to root until we find a block that can move in `direction`
  const MOVABLE_CONTAINER_NAMES = new Set([
    'doc',
    'toggleBody',
    'scholarlyQuote',
    'callout',
    'blockquote',
    'bulletList',
    'orderedList',
  ]);

  // Handle NodeSelection (e.g. selected horizontalRule / divider / image)
  if ((selection as any).node) {
    const parentDepth = $from.depth;
    const parent = $from.node(parentDepth);
    const index = $from.index(parentDepth);
    const selectedNode = (selection as any).node;
    const blockStart = selection.from;
    const blockEnd = selection.to;

    if (direction === 'up' && index > 0) {
      const prevNode = parent.child(index - 1);
      const prevStart = blockStart - prevNode.nodeSize;
      preserveEditorScroll(view, () => {
        editor
          .chain()
          .insertContentAt({ from: prevStart, to: blockEnd }, [
            selectedNode.toJSON(),
            prevNode.toJSON(),
          ])
          .setNodeSelection(prevStart)
          .run();
        view.dom.focus?.({ preventScroll: true });
      });
      return true;
    }
    if (direction === 'down' && index + 1 < parent.childCount) {
      const nextNode = parent.child(index + 1);
      const nextEnd = blockEnd + nextNode.nodeSize;
      preserveEditorScroll(view, () => {
        editor
          .chain()
          .insertContentAt({ from: blockStart, to: nextEnd }, [
            nextNode.toJSON(),
            selectedNode.toJSON(),
          ])
          .setNodeSelection(blockStart + nextNode.nodeSize)
          .run();
        view.dom.focus?.({ preventScroll: true });
      });
      return true;
    }
    return false;
  }

  for (let d = $from.depth; d >= 1; d--) {
    const parentDepth = d - 1;
    const parent = $from.node(parentDepth);
    if (!MOVABLE_CONTAINER_NAMES.has(parent.type.name)) {
      continue;
    }

    const index = $from.index(parentDepth);
    const currentBlock = $from.node(d);
    const blockStart = $from.before(d);
    const blockEnd = $from.after(d);

    const canMoveUp = direction === 'up' && index > 0;
    const canMoveDown = direction === 'down' && index + 1 < parent.childCount;

    if (!canMoveUp && !canMoveDown) {
      continue;
    }

    const relFrom = Math.max(1, Math.min(currentBlock.nodeSize - 1, selection.from - blockStart));
    const relTo = Math.max(
      relFrom,
      Math.min(currentBlock.nodeSize - 1, selection.to - blockStart)
    );

    const tr = state.tr;
    let newBlockStart = blockStart;

    if (canMoveUp) {
      const prevNode = parent.child(index - 1);
      const prevStart = blockStart - prevNode.nodeSize;
      tr.replaceWith(prevStart, blockEnd, [currentBlock, prevNode]);
      newBlockStart = prevStart;
    } else if (canMoveDown) {
      const nextNode = parent.child(index + 1);
      const nextEnd = blockEnd + nextNode.nodeSize;
      tr.replaceWith(blockStart, nextEnd, [nextNode, currentBlock]);
      newBlockStart = blockStart + nextNode.nodeSize;
    }

    const nextFrom = Math.min(tr.doc.content.size, Math.max(1, newBlockStart + relFrom));
    const nextTo = Math.min(tr.doc.content.size, Math.max(nextFrom, newBlockStart + relTo));

    const SelectionCtor = selection.constructor as any;
    if (typeof SelectionCtor.create === 'function') {
      try {
        tr.setSelection(SelectionCtor.create(tr.doc, nextFrom, nextTo));
      } catch {
        if (typeof SelectionCtor.near === 'function') {
          tr.setSelection(SelectionCtor.near(tr.doc.resolve(nextFrom)));
        }
      }
    }

    preserveEditorScroll(view, () => {
      view.dispatch(tr);
      view.dom.focus?.({ preventScroll: true });
    });
    return true;
  }

  return false;
}

// Helper: find nearest ancestor block matching any node type name
function findAncestorDepth(docSelection: any, names: string[]): number {
  const { $from } = docSelection;
  for (let d = $from.depth; d > 0; d--) {
    if (names.includes($from.node(d).type.name)) {
      return d;
    }
  }
  return -1;
}

// Helper: safely insert a clean paragraph directly after a NodeView's exact boundary
function insertParagraphAfterNodeView(editor: any, getPos: any, node: any) {
  if (!editor) return;
  if (typeof getPos === 'function') {
    try {
      const pos = getPos();
      if (typeof pos === 'number' && pos >= 0) {
        const endPos = pos + node.nodeSize;
        editor
          .chain()
          .focus()
          .insertContentAt(endPos, { type: 'paragraph' })
          .setTextSelection(endPos + 1)
          .run();
        return;
      }
    } catch {
      // fallback below
    }
  }
  editor
    .chain()
    .focus()
    .insertContentAt(editor.state.selection.to, { type: 'paragraph' })
    .run();
}

// ==========================================
// 1. Scholarly Quote Node (نص مقتبس مع المصدر)
// ==========================================
export const ScholarlyQuoteView: React.FC<any> = ({
  node,
  updateAttributes,
  deleteNode,
  editor,
  getPos,
}) => {
  const [source, setSource] = useState(node.attrs.source || '');

  // Keep local state in sync on external changes (Undo / Redo / document reload)
  useEffect(() => {
    setSource(node.attrs.source || '');
  }, [node.attrs.source]);

  const editorSettings = useEditorSettings();
  const isReadingMode = Boolean(editorSettings?.__isReadingMode) || !editor?.isEditable;

  const handleSourceChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setSource(val);
    updateAttributes({ source: val });
  };

  const handleInsertParagraphAfter = () => {
    insertParagraphAfterNodeView(editor, getPos, node);
  };

  return (
    <NodeViewWrapper
      data-testid="scholarly-quote-box"
      className="scholarly-quote-box my-4 px-5 py-3.5 bg-[#FCFBF8]/65 border border-stone-200/45 border-r-[2.5px] border-r-amber-700/40 rounded-xl relative group transition-colors hover:border-stone-300/60"
    >
      {/* Top Banner / Actions — hidden completely in Reading Mode, quiet until hover in Edit Mode */}
      {!isReadingMode && (
        <div
          contentEditable={false}
          className="flex items-center justify-between pb-1 mb-1 text-[11px] font-semibold text-stone-400 select-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
        >
          <div className="flex items-center gap-1.5">
            <Quote size={12} className="text-amber-700/70" />
            <span className="text-stone-500">نص مقتبس</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleInsertParagraphAfter}
              title="إدراج فقرة عادية بعد هذا الاقتباس (Ctrl+Enter)"
              className="flex items-center gap-1 px-2 py-0.5 text-[11px] text-stone-500 hover:text-stone-900 hover:bg-stone-200/60 rounded-md transition-colors cursor-pointer"
            >
              <ArrowDown size={11} />
              <span>خروج</span>
            </button>
            <button
              type="button"
              onClick={deleteNode}
              title="حذف كتلة الاقتباس"
              className="p-1 text-stone-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>
      )}

      {/* Editable Content */}
      <NodeViewContent
        className="scholarly-quote-content text-stone-800 leading-relaxed text-[1.03em] focus:outline-none min-h-[30px]"
        data-placeholder="«اكتب أو الصق النص المنقول هنا...»"
      />

      {/* Citation / Source Attribution */}
      {isReadingMode ? (
        source.trim().length > 0 ? (
          <div
            contentEditable={false}
            className="mt-2.5 flex items-center justify-end gap-1.5 text-xs font-semibold text-stone-500 select-text"
          >
            <span>— {source}</span>
          </div>
        ) : null
      ) : (
        <div
          contentEditable={false}
          className={`mt-2 pt-1.5 flex items-center gap-1.5 select-none transition-opacity ${
            source.trim().length > 0
              ? 'opacity-90'
              : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
          }`}
        >
          <BookOpen size={12.5} className="text-amber-700/65 shrink-0" />
          <input
            type="text"
            value={source}
            onChange={handleSourceChange}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                handleInsertParagraphAfter();
                return;
              }
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                handleInsertParagraphAfter();
                return;
              }
              e.stopPropagation();
            }}
            onMouseDown={(e) => e.stopPropagation()}
            placeholder="إضافة المصدر (مثال: مجموع الفتاوى، ج ٢٨، ص ٤١)..."
            className="flex-1 text-xs bg-transparent hover:bg-white/70 focus:bg-white border border-transparent focus:border-stone-200 rounded-lg px-2 py-0.5 text-stone-600 placeholder:text-stone-400 focus:outline-none transition-all"
          />
        </div>
      )}
    </NodeViewWrapper>
  );
};

export const ScholarlyQuote = Node.create({
  name: 'scholarlyQuote',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      source: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-source') || '',
        renderHTML: (attributes) => ({
          'data-source': attributes.source,
        }),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="scholarly-quote"]',
        contentElement: (element) =>
          (element.querySelector('.scholarly-quote-content') as HTMLElement) ||
          (element as HTMLElement),
      },
      { tag: 'blockquote[data-type="scholarly-quote"]' },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      {
        ...HTMLAttributes,
        'data-type': 'scholarly-quote',
        class: 'scholarly-quote-box my-4 px-5 py-4 rounded-xl bg-[#FAF9F6] border border-stone-200/90',
      },
      [
        'div',
        { class: 'scholarly-quote-content text-stone-900 italic leading-relaxed text-lg' },
        0,
      ],
      [
        'div',
        {
          class: 'scholarly-quote-source mt-2.5 pt-2 border-t border-stone-200/75 text-xs font-semibold text-stone-600',
          contenteditable: 'false',
        },
        node.attrs.source ? `المصدر: ${node.attrs.source}` : 'المصدر والتوثيق',
      ],
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ScholarlyQuoteView, {
      stopEvent: interactiveControlStopEvent,
    });
  },
});

function hasMeaningfulProseMirrorNodeBody(node: any): boolean {
  if (!node) return false;
  if (typeof node.textContent === 'string' && node.textContent.trim().length > 0) {
    return true;
  }
  let foundNonEmptyChild = false;
  node.forEach?.((child: any) => {
    if (
      child.type?.name !== 'paragraph' ||
      (child.content && child.content.size > 0)
    ) {
      foundNonEmptyChild = true;
    }
  });
  return foundNonEmptyChild;
}

// ==========================================
// 2. Toggle Block (قائمة مطوية Notion-style مع عنوان نصي منسّق بالكامل)
// ==========================================

function findEnclosingToggleFromTitle(editor: any, getPos: any): {
  toggleNode: any;
  togglePos: number;
  titleNode: any;
  titlePos: number;
  bodyNode: any | null;
} | null {
  if (!editor || editor.isDestroyed || typeof getPos !== 'function') return null;
  try {
    const titlePos = getPos();
    if (typeof titlePos !== 'number') return null;
    const $pos = editor.state.doc.resolve(titlePos);
    if ($pos.depth < 1) return null;
    const toggleNode = $pos.parent;
    if (!toggleNode || toggleNode.type.name !== 'toggle') return null;
    const togglePos = $pos.before($pos.depth);
    const titleNode = toggleNode.firstChild;
    const bodyNode = toggleNode.childCount > 1 ? toggleNode.child(1) : null;
    return { toggleNode, togglePos, titleNode, titlePos, bodyNode };
  } catch {
    return null;
  }
}

function unwrapToggleAtPos(editor: any, togglePos: number, toggleNode: any): boolean {
  if (!editor || !toggleNode) return false;
  const titleNode = toggleNode.firstChild?.type?.name === 'toggleTitle' ? toggleNode.firstChild : null;
  const titleJson = titleNode ? titleNode.toJSON() : null;
  const titleInline = Array.isArray(titleJson?.content) ? titleJson.content : toggleNode.attrs?.title || '';
  const titleLevel = typeof titleNode?.attrs?.level === 'number' ? titleNode.attrs.level : 0;
  const bodyJson = toggleNode.content ? toggleNode.content.toJSON() : [];
  const unwrapped = buildUnwrappedToggleContent(titleInline, bodyJson, titleLevel);

  return editor
    .chain()
    .focus()
    .insertContentAt({ from: togglePos, to: togglePos + toggleNode.nodeSize }, unwrapped)
    .setTextSelection(Math.min(editor.state.doc.content.size, togglePos + 1))
    .run();
}

export const ToggleTitleView: React.FC<any> = ({ node, editor, getPos }) => {
  const editorSettings = useEditorSettings();
  const isReadingMode = Boolean(editorSettings?.__isReadingMode) || !editor?.isEditable;
  const { currentMasalaId, masail } = useEditorWorkspace();
  const baseFontSize = typeof editorSettings?.fontSize === 'number' ? editorSettings.fontSize : 18;

  const initialParent = findEnclosingToggleFromTitle(editor, getPos);
  const [isOpen, setIsOpen] = useState<boolean>(initialParent ? initialParent.toggleNode.attrs.open !== false : true);
  const [hasBody, setHasBody] = useState<boolean>(
    initialParent?.bodyNode ? hasMeaningfulProseMirrorNodeBody(initialParent.bodyNode) : false
  );
  const [copied, setCopied] = useState(false);
  const [matchMenuOpen, setMatchMenuOpen] = useState(false);
  const matchMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!matchMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (matchMenuRef.current && !matchMenuRef.current.contains(e.target as globalThis.Node)) {
        setMatchMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [matchMenuOpen]);

  // Sync open & hasBody smoothly whenever parent toggle changes
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const sync = (evt?: { transaction?: { docChanged?: boolean } }) => {
      if (evt?.transaction && !evt.transaction.docChanged) return;
      const ctx = findEnclosingToggleFromTitle(editor, getPos);
      if (!ctx) return;
      const nextOpen = ctx.toggleNode.attrs.open !== false;
      const nextHasBody = ctx.bodyNode ? hasMeaningfulProseMirrorNodeBody(ctx.bodyNode) : false;
      setIsOpen((prev) => (prev === nextOpen ? prev : nextOpen));
      setHasBody((prev) => (prev === nextHasBody ? prev : nextHasBody));
    };
    sync();
    editor.on('transaction', sync);
    return () => {
      editor.off('transaction', sync);
    };
  }, [editor, getPos]);

  const titleJson = useMemo(() => node.toJSON(), [node]);
  const metrics = useMemo(
    () => computeToggleTitleMetrics(titleJson, baseFontSize),
    [titleJson, baseFontSize]
  );

  const isTitleEmpty = node.content.size === 0;
  const headingLevel = typeof node.attrs?.level === 'number' ? node.attrs.level : 0;

  const toggleCtx = findEnclosingToggleFromTitle(editor, getPos);
  const toggleId = String(toggleCtx?.toggleNode?.attrs?.toggleId || '');
  const toggleBodyText = toggleCtx?.bodyNode?.textContent || '';
  const liveTitleText = node.textContent || '';

  const crossMatches = useMemo(() => {
    if (isReadingMode || (!toggleId && liveTitleText.trim().length < 3)) return [];
    return findCrossMasalaToggleMatches({
      toggleId,
      toggleTitle: liveTitleText,
      toggleBodyText,
      currentMasalaId,
      masail,
      getDoc: (id) => masalaQuickPeekCache.get(id)?.content,
    });
  }, [isReadingMode, toggleId, liveTitleText, toggleBodyText, currentMasalaId, masail]);

  const handleToggleOpen = () => {
    const ctx = findEnclosingToggleFromTitle(editor, getPos);
    if (!ctx) return;
    const next = !(ctx.toggleNode.attrs.open !== false);
    setIsOpen(next);
    preserveEditorScroll(editor.view, () => {
      const tr = editor.state.tr
        .setNodeMarkup(ctx.togglePos, undefined, { ...ctx.toggleNode.attrs, open: next })
        .setMeta('preserveUpdatedAt', true);
      editor.view.dispatch(tr);
    });
  };

  const handleCopyToggle = async () => {
    const ctx = findEnclosingToggleFromTitle(editor, getPos);
    if (!ctx) return;
    const titleText = node.textContent || '';
    const bodyNodes = extractToggleBodyNodes(ctx.toggleNode.toJSON());
    const textToCopy = formatToggleClipboardText(titleText, bodyNodes);
    const ok = await copyBlockNodeToClipboard(editor, ctx.toggleNode, textToCopy);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const handleInsertParagraphAfter = () => {
    const ctx = findEnclosingToggleFromTitle(editor, getPos);
    if (!ctx) return;
    insertParagraphAfterNodeView(editor, () => ctx.togglePos, ctx.toggleNode);
  };

  const handleDeleteToggle = () => {
    const ctx = findEnclosingToggleFromTitle(editor, getPos);
    if (!ctx) return;
    editor
      .chain()
      .focus()
      .deleteRange({ from: ctx.togglePos, to: ctx.togglePos + ctx.toggleNode.nodeSize })
      .run();
  };

  const iconSize = Math.max(12, Math.min(16, Math.round(metrics.actionBtnPx * 0.56)));

  return (
    <NodeViewWrapper
      className="toggle-header-row flex items-start rounded-md hover:bg-stone-900/[0.03] transition-colors"
      data-toggle-header="true"
      data-empty={isTitleEmpty ? 'true' : 'false'}
      data-level={headingLevel}
      style={{
        gap: `${Math.max(4, Math.round(metrics.chevronPx * 0.35))}px`,
        paddingBlock: `${metrics.headerPadY}px`,
        paddingInline: '2px',
      }}
    >
      <button
        type="button"
        contentEditable={false}
        onClick={handleToggleOpen}
        onMouseDown={(e) => e.preventDefault()}
        className="toggle-triangle-btn flex items-center justify-center rounded-[5px] hover:bg-stone-900/[0.07] active:scale-90 transition-[width,height,background-color] duration-150 cursor-pointer shrink-0 select-none"
        style={{
          width: `${metrics.buttonBoxPx}px`,
          height: `${metrics.lineHeightPx}px`,
        }}
        title={isOpen ? 'طي القسم' : 'فتح القسم'}
        aria-label={isOpen ? 'طي القائمة المطوية' : 'فتح القائمة المطوية'}
        aria-expanded={isOpen}
      >
        <svg
          width={metrics.chevronPx}
          height={metrics.chevronPx}
          viewBox="0 0 12 12"
          fill="currentColor"
          aria-hidden="true"
          style={metrics.dominantColor ? { color: metrics.dominantColor, opacity: hasBody ? 0.9 : 0.65 } : undefined}
          className={`toggle-triangle-icon transition-[transform,width,height,color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            !metrics.dominantColor ? (hasBody ? 'text-stone-700' : 'text-stone-400') : ''
          } ${isOpen ? 'toggle-triangle-open' : 'toggle-triangle-closed'}`}
        >
          <polygon points="1.2,2.2 10.8,2.2 6,10.2" />
        </svg>
      </button>

      <NodeViewContent
        as="div"
        data-toggle-title-editable="true"
        data-level={headingLevel}
        data-placeholder="قائمة مطوية..."
        style={{
          textAlign: node.attrs?.textAlign || undefined,
        }}
        dir={node.attrs?.dir || undefined}
        className="toggle-title-editable flex-1 min-w-0 font-semibold text-gray-900 py-0 px-0.5 m-0 outline-none focus:outline-none break-words"
      />

      {/* Unobtrusive Cross-Masala Match Option + Whisper-Quiet Hover Actions */}
      <div
        contentEditable={false}
        className="toggle-header-actions flex items-center gap-0.5 shrink-0 select-none relative"
        style={{ height: `${metrics.lineHeightPx}px` }}
      >
        {!isReadingMode && crossMatches.length > 0 && (
          <div ref={matchMenuRef} className="relative flex items-center">
            <button
              type="button"
              data-testid="toggle-cross-match-btn"
              onClick={() => setMatchMenuOpen((p) => !p)}
              onMouseDown={(e) => e.preventDefault()}
              title={`نظير موجود في ${crossMatches.map((m) => m.masalaTitle).join('، ')} — انقر للربط`}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-bold text-teal-700/85 bg-teal-50/75 border border-teal-200/70 hover:bg-teal-100/80 hover:text-teal-900 transition-colors cursor-pointer ml-0.5"
            >
              <Link2 size={10.5} />
              <span>نظير ({crossMatches.length})</span>
            </button>

            {matchMenuOpen && (
              <div
                data-testid="toggle-cross-match-menu"
                dir="rtl"
                className="absolute top-full left-0 mt-1 w-64 rounded-xl bg-white border border-stone-200 shadow-xl p-1.5 z-40 space-y-1 text-right"
              >
                <div className="px-2 py-1 text-[10.5px] font-bold text-stone-400 border-b border-stone-100">
                  توجد نفس المطوية في:
                </div>
                {crossMatches.map((m) => (
                  <div
                    key={m.masalaId}
                    className="p-1.5 rounded-lg bg-stone-50/70 border border-stone-200/60 space-y-1"
                  >
                    <div className="text-[11.5px] font-bold text-stone-800 truncate">
                      {m.masalaTitle}
                    </div>
                    <div className="text-[10px] text-stone-500 truncate">{m.toggleTitle}</div>
                    <div className="flex items-center gap-1 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          const ctx = findEnclosingToggleFromTitle(editor, getPos);
                          if (ctx) {
                            insertCitationInsideToggleBody(editor, ctx.togglePos, m, 'link');
                          }
                          setMatchMenuOpen(false);
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-md bg-teal-700 hover:bg-teal-800 text-white text-[10px] font-bold cursor-pointer"
                      >
                        <Link2 size={10} />
                        <span>إحالة داخل المطوية</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const ctx = findEnclosingToggleFromTitle(editor, getPos);
                          if (ctx) {
                            insertCitationInsideToggleBody(
                              editor,
                              ctx.togglePos,
                              m,
                              'transclusion'
                            );
                          }
                          setMatchMenuOpen(false);
                        }}
                        className="inline-flex items-center justify-center gap-1 px-2 py-1 rounded-md bg-white border border-stone-200 hover:border-teal-400 text-stone-700 text-[10px] font-bold cursor-pointer"
                      >
                        <Layers size={10} />
                        <span>تضمين حي</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <button
          type="button"
          onClick={handleCopyToggle}
          onMouseDown={(e) => e.preventDefault()}
          title="نسخ عنوان ومحتوى القائمة المطوية"
          aria-label="نسخ محتوى القائمة المطوية"
          style={{ width: `${metrics.actionBtnPx}px`, height: `${metrics.actionBtnPx}px` }}
          className="flex items-center justify-center text-stone-400 hover:text-emerald-700 hover:bg-emerald-50 rounded transition-colors cursor-pointer"
        >
          {copied ? <Check size={iconSize} className="text-emerald-600" /> : <Copy size={iconSize} />}
        </button>
        <button
          type="button"
          onClick={handleInsertParagraphAfter}
          onMouseDown={(e) => e.preventDefault()}
          title="إدراج سطر جديد بعد الكتلة (Ctrl+Enter)"
          aria-label="إدراج سطر جديد بعد القائمة المطوية"
          style={{ width: `${metrics.actionBtnPx}px`, height: `${metrics.actionBtnPx}px` }}
          className="flex items-center justify-center text-stone-400 hover:text-amber-800 hover:bg-stone-200/70 rounded transition-colors cursor-pointer"
        >
          <CornerDownLeft size={iconSize} />
        </button>
        <button
          type="button"
          onClick={handleDeleteToggle}
          onMouseDown={(e) => e.preventDefault()}
          title="حذف القائمة المطوية"
          aria-label="حذف القائمة المطوية"
          style={{ width: `${metrics.actionBtnPx}px`, height: `${metrics.actionBtnPx}px` }}
          className="flex items-center justify-center text-stone-400 hover:text-rose-600 hover:bg-rose-50 rounded transition-colors cursor-pointer"
        >
          <X size={iconSize} />
        </button>
      </div>
    </NodeViewWrapper>
  );
};

export const ToggleTitle = Node.create({
  name: 'toggleTitle',
  content: 'inline*',
  marks: '_',
  defining: true,

  addAttributes() {
    return {
      level: {
        default: 0,
        parseHTML: (element) => {
          const raw = Number(element.getAttribute('data-level') || 0);
          return Number.isInteger(raw) && raw >= 0 && raw <= 6 ? raw : 0;
        },
        renderHTML: (attributes) =>
          attributes.level && attributes.level > 0 ? { 'data-level': attributes.level } : {},
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'summary[data-type="toggle-title"]' },
      { tag: 'div[data-type="toggle-title"]' },
      { tag: 'details[data-type="toggle"] > summary' },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'summary',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'toggle-title',
        class: 'cursor-pointer font-semibold text-gray-900 py-0.5 flex items-center gap-1.5',
      }),
      0,
    ];
  },

  addCommands() {
    return {
      setToggleTitleLevel:
        (level: 0 | 1 | 2 | 3 | 4 | 5 | 6) =>
        ({ commands }) => {
          return commands.updateAttributes('toggleTitle', { level });
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { state } = editor;
        const { selection } = state;
        const { $from } = selection;
        if ($from.parent.type.name !== 'toggleTitle') return false;

        const toggleDepth = $from.depth - 1;
        if (toggleDepth < 0) return false;
        const toggleNode = $from.node(toggleDepth);
        if (!toggleNode || toggleNode.type.name !== 'toggle') return false;

        const togglePos = $from.before(toggleDepth);
        const titleText = $from.parent.textContent || '';
        const bodyNode = toggleNode.childCount > 1 ? toggleNode.child(1) : null;
        const bodyHasContent = bodyNode ? hasMeaningfulProseMirrorNodeBody(bodyNode) : false;

        if (!titleText.trim() && !bodyHasContent) {
          return unwrapToggleAtPos(editor, togglePos, toggleNode);
        }

        const isOpen = toggleNode.attrs.open !== false;
        if (!isOpen) {
          insertParagraphAfterNodeView(editor, () => togglePos, toggleNode);
          return true;
        }

        // Move cleanly into the first block of toggleBody
        const titleNodeSize = toggleNode.firstChild?.nodeSize ?? 2;
        const bodyStartPos = togglePos + 1 + titleNodeSize; // start of toggleBody node
        const firstBodyBlockPos = bodyStartPos + 1; // start of first block inside toggleBody
        const targetPos = Math.min(state.doc.content.size, firstBodyBlockPos + 1);
        return editor.chain().focus().setTextSelection(targetPos).run();
      },

      'Shift-Enter': ({ editor }) => {
        const { $from } = editor.state.selection;
        if ($from.parent.type.name !== 'toggleTitle') return false;
        return editor.commands.setHardBreak();
      },

      'Mod-Enter': ({ editor }) => {
        const { $from } = editor.state.selection;
        if ($from.parent.type.name !== 'toggleTitle') return false;
        const toggleDepth = $from.depth - 1;
        if (toggleDepth < 0) return false;
        const toggleNode = $from.node(toggleDepth);
        if (!toggleNode || toggleNode.type.name !== 'toggle') return false;
        const togglePos = $from.before(toggleDepth);
        insertParagraphAfterNodeView(editor, () => togglePos, toggleNode);
        return true;
      },

      'Mod-.': ({ editor }) => {
        const { $from } = editor.state.selection;
        for (let d = $from.depth; d >= 1; d--) {
          const n = $from.node(d);
          if (n.type.name === 'toggle') {
            const togglePos = $from.before(d);
            const nextOpen = !(n.attrs.open !== false);
            preserveEditorScroll(editor.view, () => {
              const tr = editor.state.tr
                .setNodeMarkup(togglePos, undefined, { ...n.attrs, open: nextOpen })
                .setMeta('preserveUpdatedAt', true);
              editor.view.dispatch(tr);
            });
            return true;
          }
        }
        return false;
      },

      Backspace: ({ editor }) => {
        const { selection } = editor.state;
        if (!selection.empty) return false;
        const { $from } = selection;
        if ($from.parent.type.name !== 'toggleTitle') return false;
        if ($from.parentOffset !== 0) return false;

        const toggleDepth = $from.depth - 1;
        if (toggleDepth < 0) return false;
        const toggleNode = $from.node(toggleDepth);
        if (!toggleNode || toggleNode.type.name !== 'toggle') return false;
        const togglePos = $from.before(toggleDepth);
        return unwrapToggleAtPos(editor, togglePos, toggleNode);
      },

      ArrowDown: ({ editor }) => {
        const { selection } = editor.state;
        const { $from } = selection;
        if ($from.parent.type.name !== 'toggleTitle') return false;
        const toggleDepth = $from.depth - 1;
        if (toggleDepth < 0) return false;
        const toggleNode = $from.node(toggleDepth);
        if (!toggleNode || toggleNode.type.name !== 'toggle') return false;
        if (toggleNode.attrs.open !== false) return false;

        // When collapsed, jump cleanly over hidden toggleBody to the block after the toggle
        const togglePos = $from.before(toggleDepth);
        const afterPos = togglePos + toggleNode.nodeSize;
        if (afterPos < editor.state.doc.content.size) {
          return editor.chain().focus().setTextSelection(afterPos + 1).run();
        }
        insertParagraphAfterNodeView(editor, () => togglePos, toggleNode);
        return true;
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(ToggleTitleView, {
      stopEvent: interactiveControlStopEvent,
    });
  },
});

export const ToggleBody = Node.create({
  name: 'toggleBody',
  content: 'block+',
  defining: true,

  parseHTML() {
    return [
      {
        tag: 'div[data-type="toggle-body"]',
        // renderHTML wraps children inside .toggle-body-wrap > .toggle-body-inner > .toggle-indent-rail > .toggle-content.
        // Without pointing DOMParser directly at .toggle-content (and without matching bare div.toggle-content),
        // pasting a copied toggle re-matches div.toggle-content as a second toggleBody and spills its content outside.
        contentElement: (element) =>
          (element.querySelector(
            ':scope > .toggle-body-inner > .toggle-indent-rail > .toggle-content'
          ) as HTMLElement) ||
          (element.querySelector(':scope > .toggle-content') as HTMLElement) ||
          element,
      },
      { tag: 'details[data-type="toggle"] > .toggle-content' },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'toggle-body',
        'data-toggle-body': 'true',
        class: 'toggle-body-wrap',
      }),
      [
        'div',
        { class: 'toggle-body-inner' },
        [
          'div',
          { class: 'toggle-indent-rail' },
          [
            'div',
            {
              class: 'toggle-content text-gray-800 focus:outline-none',
              'data-placeholder': 'كتلة مطوية فارغة...',
            },
            0,
          ],
        ],
      ],
    ];
  },
});

export const ToggleBlockView: React.FC<any> = ({ node }) => {
  const editorSettings = useEditorSettings();
  const baseFontSize = typeof editorSettings?.fontSize === 'number' ? editorSettings.fontSize : 18;
  const isOpen = node.attrs.open !== false;
  const titleNode = node.firstChild?.type?.name === 'toggleTitle' ? node.firstChild : null;
  const bodyNode = node.childCount > 1 ? node.child(1) : null;
  const hasBody = bodyNode ? hasMeaningfulProseMirrorNodeBody(bodyNode) : false;

  const titleJson = useMemo(() => (titleNode ? titleNode.toJSON() : null), [titleNode]);
  const metrics = useMemo(
    () => computeToggleTitleMetrics(titleJson, baseFontSize),
    [titleJson, baseFontSize]
  );

  return (
    <NodeViewWrapper
      className="toggle-block my-[2px]"
      data-open={isOpen ? 'true' : 'false'}
      data-has-body={hasBody ? 'true' : 'false'}
      style={{ '--toggle-indent-margin': `${metrics.indentMarginPx}px` } as React.CSSProperties}
    >
      <NodeViewContent className="toggle-node-children" />
    </NodeViewWrapper>
  );
};

const toggleTitleSyncPluginKey = new PluginKey('toggleTitleAttrSync');

export const ToggleBlock = Node.create({
  name: 'toggle',
  priority: 200,
  group: 'block',
  content: 'toggleTitle toggleBody',
  defining: true,
  selectable: true,

  addAttributes() {
    return {
      toggleId: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-toggle-id') || '',
        renderHTML: (attributes) =>
          attributes.toggleId ? { 'data-toggle-id': attributes.toggleId } : {},
      },
      title: {
        default: '',
        parseHTML: (element) =>
          element.getAttribute('data-toggle-title') ||
          element.querySelector(':scope > summary')?.textContent?.trim() ||
          '',
        renderHTML: (attributes) => ({
          'data-toggle-title': attributes.title || '',
        }),
      },
      open: {
        default: true,
        parseHTML: (element) => element.getAttribute('data-open') !== 'false',
        renderHTML: (attributes) => ({
          'data-open': attributes.open,
        }),
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'details[data-type="toggle"]' },
      { tag: 'div[data-type="toggle"]' },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'details',
      {
        ...HTMLAttributes,
        'data-type': 'toggle',
        class: 'toggle-block my-1',
        open: node.attrs.open ? '' : undefined,
      },
      0,
    ];
  },

  addCommands() {
    return {
      insertToggleBlock:
        (attrs?: { title?: string; open?: boolean }) =>
        ({ state, tr, dispatch }) => {
          const { selection, schema } = state;
          const { $from } = selection;

          // Collect inline title content from explicit attrs.title OR currently selected rich text
          let titleFragment: any[] = [];
          if (attrs?.title && attrs.title.length > 0) {
            titleFragment = [schema.text(attrs.title)];
          } else if (!selection.empty) {
            const slice = selection.content();
            const collected: any[] = [];
            slice.content.descendants((n: any) => {
              if (n.isInline) {
                collected.push(n);
                return false;
              }
              return true;
            });
            if (collected.length > 0) {
              titleFragment = collected;
            }
          }

          const titleNode = schema.nodes.toggleTitle.create({ level: 0 }, titleFragment);
          const bodyNode = schema.nodes.toggleBody.create(null, [schema.nodes.paragraph.create()]);
          const toggleNode = this.type.create(
            {
              title: titleNode.textContent,
              open: attrs?.open ?? true,
            },
            [titleNode, bodyNode]
          );

          let insertPos: number;
          const isEmptyPara =
            selection.empty &&
            $from.parent.type.name === 'paragraph' &&
            $from.parent.content.size === 0;

          if (isEmptyPara) {
            const paraStart = $from.before($from.depth);
            const paraEnd = paraStart + $from.parent.nodeSize;
            tr.replaceWith(paraStart, paraEnd, toggleNode);
            insertPos = paraStart;
          } else {
            tr.replaceSelectionWith(toggleNode);
            // Locate the inserted toggle node right before/around current selection
            insertPos = Math.max(0, tr.selection.from - toggleNode.nodeSize);
            if (tr.doc.nodeAt(insertPos)?.type.name !== 'toggle') {
              let foundPos: number | null = null;
              tr.doc.nodesBetween(
                Math.max(0, tr.selection.from - toggleNode.nodeSize - 4),
                Math.min(tr.doc.content.size, tr.selection.from + 4),
                (n: any, pos: number) => {
                  if (n.type.name === 'toggle') {
                    foundPos = pos;
                  }
                }
              );
              if (foundPos !== null) insertPos = foundPos;
            }
          }

          // Place caret directly at the end of toggleTitle so user can type/format immediately
          const caretPos = Math.min(
            tr.doc.content.size,
            insertPos + 2 + titleNode.content.size
          );
          tr.setSelection(TextSelection.near(tr.doc.resolve(caretPos)));
          tr.scrollIntoView();

          if (dispatch) {
            dispatch(tr);
          }
          return true;
        },
    };
  },

  addInputRules() {
    return [
      new InputRule({
        find: /^>{1,2}\s$/,
        handler: ({ state }) => {
          const { $from } = state.selection;
          if ($from.parent.type.name !== 'paragraph') return null;

          const paragraphStart = $from.before($from.depth);
          const paragraphEnd = paragraphStart + $from.parent.nodeSize;
          // Preserve any rich inline content after `> ` directly into toggleTitle!
          const remainingSlice = $from.parent.content.cut($from.parentOffset);
          const titleNode = state.schema.nodes.toggleTitle.create({ level: 0 }, remainingSlice);
          const bodyNode = state.schema.nodes.toggleBody.create(null, [
            state.schema.nodes.paragraph.create(),
          ]);
          const toggleNode = this.type.create(
            { title: titleNode.textContent, open: true },
            [titleNode, bodyNode]
          );

          state.tr.replaceWith(paragraphStart, paragraphEnd, toggleNode);
          const caretPos = Math.min(state.tr.doc.content.size, paragraphStart + 2);
          state.tr.setSelection(TextSelection.near(state.tr.doc.resolve(caretPos)));
        },
      }),
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: toggleTitleSyncPluginKey,
        appendTransaction(transactions, _oldState, newState) {
          const docChangingTxs = transactions.filter((tr) => tr.docChanged);
          if (docChangingTxs.length === 0) return null;
          const seenToggleIds = new Set<string>();
          let tr: any = null;
          newState.doc.descendants((node, pos) => {
            if (node.type.name === 'toggle') {
              const liveTitle =
                node.firstChild?.type.name === 'toggleTitle'
                  ? node.firstChild.textContent
                  : node.attrs.title;
              let curToggleId =
                typeof node.attrs.toggleId === 'string' ? node.attrs.toggleId.trim() : '';
              let nextToggleId = curToggleId;
              if (!nextToggleId || seenToggleIds.has(nextToggleId)) {
                nextToggleId = createToggleId();
              }
              seenToggleIds.add(nextToggleId);

              if (node.attrs.title !== liveTitle || curToggleId !== nextToggleId) {
                if (!tr) tr = newState.tr;
                tr.setNodeMarkup(pos, undefined, {
                  ...node.attrs,
                  title: liveTitle,
                  toggleId: nextToggleId,
                });
              }
            }
          });
          if (tr) {
            tr.setMeta('addToHistory', false);
            const allPassive = docChangingTxs.every(
              (tx) => Boolean(tx.getMeta('preserveUpdatedAt')) || tx.getMeta('addToHistory') === false
            );
            if (allPassive) {
              tr.setMeta('preserveUpdatedAt', true);
            }
          }
          return tr;
        },
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ToggleBlockView, {
      stopEvent: interactiveControlStopEvent,
    });
  },
});

// ==========================================
// 3. Callout Block (فائدة، تنبيه، نقل)
// ==========================================
export const CalloutBlockView: React.FC<any> = ({
  node,
  updateAttributes,
  deleteNode,
  editor,
  getPos,
}) => {
  const editorSettings = useEditorSettings();
  const isReadingMode = Boolean(editorSettings?.__isReadingMode) || !editor?.isEditable;
  const currentType = (node.attrs.type || 'benefit') as 'benefit' | 'alert' | 'quote';
  const [switcherOpen, setSwitcherOpen] = useState(false);

  const setType = (type: 'benefit' | 'alert' | 'quote') => {
    if (isReadingMode) return;
    updateAttributes({ type });
    setSwitcherOpen(false);
  };

  const handleInsertParagraphAfter = () => {
    insertParagraphAfterNodeView(editor, getPos, node);
  };

  const CALLOUT_META = {
    benefit: {
      label: 'فائدة نفيسة',
      icon: <Lightbulb size={12.5} />,
      box: 'bg-[#F8FCF9]/60 border-emerald-200/45 border-r-[2.5px] border-r-emerald-600/45 text-stone-800',
      badge: 'text-emerald-800/90 bg-emerald-100/50',
      activeTab: 'bg-emerald-700/90 text-white',
    },
    alert: {
      label: 'تنبيه محقق',
      icon: <AlertCircle size={12.5} />,
      box: 'bg-[#FCF8F8]/60 border-rose-200/45 border-r-[2.5px] border-r-rose-500/45 text-stone-800',
      badge: 'text-rose-800/90 bg-rose-100/50',
      activeTab: 'bg-rose-700/90 text-white',
    },
    quote: {
      label: 'نقل وتحقيق',
      icon: <BookOpen size={12.5} />,
      box: 'bg-[#F7FAFC]/60 border-sky-200/45 border-r-[2.5px] border-r-sky-600/45 text-stone-800',
      badge: 'text-sky-800/90 bg-sky-100/50',
      activeTab: 'bg-sky-700/90 text-white',
    },
  };

  const config = CALLOUT_META[currentType] || CALLOUT_META.benefit;

  return (
    <NodeViewWrapper
      data-testid="callout-box"
      data-callout-type={currentType}
      onMouseLeave={() => setSwitcherOpen(false)}
      className={`callout-box my-4 px-4 py-3 rounded-xl border ${config.box} relative group transition-colors`}
    >
      {/* Minimal Header: single active badge at rest; inline switcher strictly on explicit click in Edit Mode only */}
      <div
        contentEditable={false}
        className="flex items-center justify-between pb-1.5 mb-1 select-none gap-2 flex-wrap"
      >
        <div className="flex items-center gap-1 flex-wrap">
          {isReadingMode ? (
            <span
              data-testid="callout-readonly-badge"
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11.5px] font-bold ${config.badge}`}
            >
              {config.icon}
              <span>{config.label}</span>
            </span>
          ) : switcherOpen ? (
            (['benefit', 'alert', 'quote'] as const).map((tp) => {
              const meta = CALLOUT_META[tp];
              const isSelected = currentType === tp;
              return (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setType(tp)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                    isSelected
                      ? meta.activeTab
                      : 'text-stone-500 hover:text-stone-900 hover:bg-black/[0.04]'
                  }`}
                >
                  {meta.icon}
                  <span>{meta.label}</span>
                </button>
              );
            })
          ) : (
            <button
              type="button"
              data-testid="callout-type-trigger"
              onClick={() => setSwitcherOpen(true)}
              title="انقر لتغيير نوع البطاقة"
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11.5px] font-bold transition-colors cursor-pointer hover:brightness-95 ${config.badge}`}
            >
              {config.icon}
              <span>{config.label}</span>
            </button>
          )}
        </div>

        {!isReadingMode && (
          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={handleInsertParagraphAfter}
              title="خروج لفقرة عادية (Ctrl+Enter)"
              className="flex items-center gap-1 px-2 py-0.5 text-[11px] text-stone-500 hover:text-stone-900 hover:bg-black/[0.04] rounded-md transition-colors cursor-pointer"
            >
              <ArrowDown size={11} />
              <span>خروج</span>
            </button>
            <button
              type="button"
              onClick={deleteNode}
              title="حذف الصندوق"
              className="p-1 text-stone-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
            >
              <Trash2 size={12} />
            </button>
          </div>
        )}
      </div>

      {/* Editable Content */}
      <NodeViewContent
        className="callout-content text-base leading-relaxed focus:outline-none min-h-[30px]"
        data-placeholder="اكتب أو الصق نص الفائدة أو التنبيه أو النقل المحرر هنا..."
      />
    </NodeViewWrapper>
  );
};

export const CalloutBlock = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      type: {
        default: 'benefit',
        parseHTML: (element) => element.getAttribute('data-callout-type') || 'benefit',
        renderHTML: (attributes) => ({
          'data-callout-type': attributes.type,
        }),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="callout"]',
        contentElement: (element) =>
          (element.querySelector('.callout-content') as HTMLElement) || (element as HTMLElement),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const type = node.attrs.type || 'benefit';
    let boxClass = 'border-emerald-200/80 bg-emerald-50/45 text-stone-900';
    let title = 'فائدة نفيسة';

    if (type === 'alert') {
      boxClass = 'border-rose-200/80 bg-rose-50/45 text-stone-900';
      title = 'تنبيه محقق';
    } else if (type === 'quote') {
      boxClass = 'border-sky-200/80 bg-sky-50/45 text-stone-900';
      title = 'نقل وتحقيق';
    }

    return [
      'div',
      {
        ...HTMLAttributes,
        'data-type': 'callout',
        class: `callout-box my-4 px-4 py-3.5 rounded-xl border ${boxClass}`,
      },
      [
        'div',
        {
          class: 'callout-header font-semibold text-xs mb-2 select-none flex items-center gap-2 text-stone-700',
          contenteditable: 'false',
        },
        title,
      ],
      ['div', { class: 'callout-content text-base leading-relaxed' }, 0],
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutBlockView, {
      stopEvent: interactiveControlStopEvent,
    });
  },
});

// ==========================================
// 4. Divider Block (فاصل مباحث تراثي)
// ==========================================
export const DividerBlock = Node.create({
  name: 'divider',
  group: 'block',
  selectable: true,

  parseHTML() {
    return [{ tag: 'hr[data-type="scholarly-divider"]' }, { tag: 'hr' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'hr',
      {
        ...HTMLAttributes,
        'data-type': 'scholarly-divider',
        class: 'my-8 border-0 border-t-2 border-amber-300/60 relative',
      },
    ];
  },

  addInputRules() {
    return [
      new InputRule({
        find: /^(?:---|___|\*\*\*)\s$/,
        handler: ({ state, range, chain }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.parent.type.name !== 'paragraph') return;
          chain()
            .deleteRange(range)
            .insertContent([{ type: this.name }, { type: 'paragraph' }])
            .run();
        },
      }),
    ];
  },
});

// ==========================================
// 5. FontSize Extension (تخصيص حجم الخط)
// ==========================================
declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    fontSize: {
      setFontSize: (fontSize: string) => ReturnType;
      unsetFontSize: () => ReturnType;
    };
    textAlignDir: {
      setTextAlign: (align: 'right' | 'center' | 'left' | 'justify' | null) => ReturnType;
      setTextDir: (dir: 'rtl' | 'ltr' | null) => ReturnType;
    };
    scholarlyLink: {
      setScholarlyLink: (href: string) => ReturnType;
      unsetScholarlyLink: () => ReturnType;
    };
    toggleBlock: {
      insertToggleBlock: (attrs?: { title?: string; open?: boolean }) => ReturnType;
    };
    toggleTitle: {
      setToggleTitleLevel: (level: 0 | 1 | 2 | 3 | 4 | 5 | 6) => ReturnType;
    };
    superBold: {
      setSuperBold: () => ReturnType;
      toggleSuperBold: () => ReturnType;
      unsetSuperBold: () => ReturnType;
    };
  }
}

export const FontSize = Extension.create({
  name: 'fontSize',

  addOptions() {
    return {
      types: ['textStyle'],
    };
  },

  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          fontSize: {
            default: null,
            parseHTML: (element) => element.style.fontSize?.replace(/['"]+/g, '') || null,
            renderHTML: (attributes) => {
              if (!attributes.fontSize) {
                return {};
              }
              return {
                style: `font-size: ${attributes.fontSize}`,
              };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setFontSize:
        (fontSize: string) =>
        ({ chain }) => {
          return chain().setMark('textStyle', { fontSize }).run();
        },
      unsetFontSize:
        () =>
        ({ chain }) => {
          return chain().setMark('textStyle', { fontSize: null }).removeEmptyTextStyle().run();
        },
    };
  },
});

// ==========================================
// 6. TextAlign & TextDirection Extension (Word-like محاذاة واتجاه الفقرة)
// ==========================================
export const TextAlignDir = Extension.create({
  name: 'textAlignDir',

  addOptions() {
    return {
      types: ['heading', 'paragraph', 'toggleTitle'],
    };
  },

  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          textAlign: {
            default: null,
            parseHTML: (element) => {
              const align = element.style.textAlign || element.getAttribute('data-align');
              return align && /^(right|center|left|justify)$/.test(align) ? align : null;
            },
            renderHTML: (attributes) => {
              if (!attributes.textAlign) return {};
              return { style: `text-align: ${attributes.textAlign}` };
            },
          },
          dir: {
            default: null,
            parseHTML: (element) => {
              const dir = element.getAttribute('dir');
              return dir === 'ltr' || dir === 'rtl' ? dir : null;
            },
            renderHTML: (attributes) => {
              if (!attributes.dir) return {};
              return { dir: attributes.dir };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setTextAlign:
        (align: 'right' | 'center' | 'left' | 'justify' | null) =>
        ({ commands }) => {
          const targets = ['paragraph', 'heading', 'toggleTitle'];
          return targets.some((t) => commands.updateAttributes(t, { textAlign: align }));
        },
      setTextDir:
        (dir: 'rtl' | 'ltr' | null) =>
        ({ commands }) => {
          const targets = ['paragraph', 'heading', 'toggleTitle'];
          return targets.some((t) => commands.updateAttributes(t, { dir }));
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      'Mod-Shift-l': () => this.editor.commands.setTextAlign('left'),
      'Mod-Shift-e': () => this.editor.commands.setTextAlign('center'),
      'Mod-Shift-r': () => this.editor.commands.setTextAlign('right'),
      'Mod-Shift-j': () => this.editor.commands.setTextAlign('justify'),
    };
  },
});

// ==========================================
// 6b. EdgeBookmarkAttr (علامة ورقية لاصقة بارزة على حافة الصفحة لأي سطر أو كتلة)
// ==========================================
export const EdgeBookmarkAttr = Extension.create({
  name: 'edgeBookmarkAttr',

  addOptions() {
    return {
      types: [
        'paragraph',
        'heading',
        'toggle',
        'scholarlyQuote',
        'callout',
        'bulletList',
        'orderedList',
        'taskList',
        'embedBlock',
        'bookmarkBlock',
        'videoBlock',
        'audioBlock',
        'image',
        'externalFile',
        'quranVerse',
        'sectionTransclusion',
        'subPaperDeck',
        'table',
      ],
    };
  },

  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          edgeBookmark: {
            default: null,
            parseHTML: (element) => {
              const color = element.getAttribute('data-edge-bookmark-color');
              if (!color) return null;
              return normalizeEdgeBookmark({
                color,
                label: element.getAttribute('data-edge-bookmark-label') || undefined,
                side: element.getAttribute('data-edge-bookmark-side') || 'left',
              });
            },
            renderHTML: (attributes) => {
              const bm = normalizeEdgeBookmark(attributes.edgeBookmark);
              if (!bm) return {};
              const out: Record<string, string> = {
                'data-edge-bookmark-color': bm.color,
                'data-edge-bookmark-side': bm.side || 'left',
              };
              if (bm.label) out['data-edge-bookmark-label'] = bm.label;
              return out;
            },
          },
        },
      },
    ];
  },
});

// ==========================================
// 7. ScholarlyLink Mark (روابط تشعبية آمنة بدون قفز عشوائي)
// ==========================================
export const ScholarlyLink = Mark.create({
  name: 'link',
  priority: 1000,
  inclusive: false,

  addAttributes() {
    return {
      href: {
        default: null,
      },
      target: {
        default: '_blank',
      },
      rel: {
        default: 'noopener noreferrer nofollow',
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'a[href]',
        getAttrs: (dom) => {
          const el = dom as HTMLElement;
          const href = sanitizeLinkUrl(el.getAttribute('href') || '');
          return href ? { href } : false;
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'a',
      mergeAttributes(HTMLAttributes, {
        class: 'scholarly-link text-amber-800 underline decoration-amber-400 underline-offset-4 hover:text-amber-950 cursor-pointer',
      }),
      0,
    ];
  },

  addCommands() {
    return {
      setScholarlyLink:
        (href: string) =>
        ({ chain }) => {
          const safe = sanitizeLinkUrl(href);
          if (!safe) return false;
          return chain().setMark(this.name, { href: safe }).run();
        },
      unsetScholarlyLink:
        () =>
        ({ chain }) => {
          return chain().unsetMark(this.name).run();
        },
    };
  },
});

// ==========================================
// 7b. SuperBold Mark (عريض بارز متصل في طبقة رقيقة مرتفعة)
// ==========================================
const SUPER_BOLD_CONNECT_KEY = new PluginKey('superBoldBlockConnector');

function buildSuperBoldBlockDecorations(doc: any): DecorationSet {
  const decos: Decoration[] = [];

  const scanContainer = (container: any, containerStartPos: number) => {
    const count = container.childCount;
    if (count === 0) return;

    const childPositions: number[] = [];
    const childIsSb: boolean[] = [];
    let offset = 0;
    for (let i = 0; i < count; i++) {
      const child = container.child(i);
      const pos = containerStartPos + offset;
      childPositions.push(pos);
      childIsSb.push(isSuperBoldParagraph(child));
      offset += child.nodeSize;
    }

    for (let i = 0; i < count; i++) {
      const child = container.child(i);
      if (childIsSb[i]) {
        const prevSame = i > 0 && childIsSb[i - 1];
        const nextSame = i + 1 < count && childIsSb[i + 1];
        const classes = ['sb-block'];
        if (prevSame) classes.push('sb-connect-prev');
        if (nextSame) classes.push('sb-connect-next');
        decos.push(
          Decoration.node(childPositions[i], childPositions[i] + child.nodeSize, {
            class: classes.join(' '),
          })
        );
      } else if (child.childCount > 0 && !child.isText) {
        // Recurse into block containers (toggle -> toggleBody, blockquote, callout, listItem)
        scanContainer(child, childPositions[i] + 1);
      }
    }
  };

  scanContainer(doc, 0);
  return DecorationSet.create(doc, decos);
}

export const SuperBold = Mark.create({
  name: 'superBold',
  priority: 1001,

  parseHTML() {
    return [
      { tag: 'span[data-super-bold]' },
      { tag: 'strong[data-super-bold]' },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-super-bold': 'true',
        class: 'super-bold-mark',
      }),
      0,
    ];
  },

  addCommands() {
    return {
      setSuperBold:
        () =>
        ({ commands }) =>
          commands.setMark(this.name),
      toggleSuperBold:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
      unsetSuperBold:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },

  addKeyboardShortcuts() {
    return {
      'Mod-Shift-b': () => this.editor.commands.toggleSuperBold(),
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: SUPER_BOLD_CONNECT_KEY,
        state: {
          init(_config, instance) {
            return buildSuperBoldBlockDecorations(instance.doc);
          },
          apply(tr, value) {
            if (!tr.docChanged) return value;
            return buildSuperBoldBlockDecorations(tr.doc);
          },
        },
        props: {
          decorations(state) {
            return SUPER_BOLD_CONNECT_KEY.getState(state);
          },
        },
      }),
    ];
  },
});

// ==========================================
// 8. Scholarly Footnote Node (الحواشي والهوامش العلمية)
// ==========================================
const footnoteOrderCache = new WeakMap<object, Map<number, number>>();

function getFootnoteOrderMap(doc: any): Map<number, number> {
  const cached = footnoteOrderCache.get(doc);
  if (cached) return cached;
  const map = new Map<number, number>();
  let count = 0;
  doc.descendants((n: any, p: number) => {
    if (n.type.name === 'footnote') {
      count++;
      map.set(p, count);
    }
  });
  footnoteOrderCache.set(doc, map);
  return map;
}

export const ScholarlyFootnoteView: React.FC<any> = ({
  node,
  editor,
  getPos,
}) => {
  const computeNumber = (): number => {
    if (!editor || typeof getPos !== 'function') return 1;
    try {
      const pos = getPos();
      const map = getFootnoteOrderMap(editor.state.doc);
      return map.get(pos) ?? 1;
    } catch {
      return 1;
    }
  };

  const [number, setNumber] = useState<number>(() => computeNumber());
  const [hoverOpen, setHoverOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    placement: 'top' | 'bottom';
    arrowLeft: number;
  } | null>(null);

  const btnRef = useRef<HTMLButtonElement | null>(null);
  const showTimerRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  const clearTimers = () => {
    if (showTimerRef.current !== null) {
      window.clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };

  // Automatically renumber inline badges when preceding footnotes are inserted/deleted/moved
  useEffect(() => {
    setNumber(computeNumber());
    if (!editor) return;
    const onTx = (evt?: { transaction?: { docChanged?: boolean } }) => {
      if (evt?.transaction && !evt.transaction.docChanged) return;
      setNumber(computeNumber());
    };
    editor.on('transaction', onTx);
    return () => {
      editor.off('transaction', onTx);
    };
  }, [editor, node.attrs.id]);

  useEffect(() => {
    return () => clearTimers();
  }, []);

  // Dismiss hover card immediately if user scrolls or types so it never obstructs reading/writing
  useEffect(() => {
    if (!hoverOpen) return;
    const dismiss = () => {
      clearTimers();
      setHoverOpen(false);
    };
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('keydown', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('keydown', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [hoverOpen]);

  const computeFloatingCoords = () => {
    const el = btnRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const noteLen = (node.attrs.note || '').trim().length;
    const estWidth = noteLen > 0 ? Math.max(185, Math.min(280, noteLen * 5.5 + 44)) : 235;
    const viewportW = window.innerWidth;
    const centerX = rect.left + rect.width / 2;

    const clampedLeft = Math.max(
      14,
      Math.min(viewportW - estWidth - 14, centerX - estWidth / 2)
    );
    const arrowLeft = Math.max(16, Math.min(estWidth - 16, centerX - clampedLeft));
    const placement: 'top' | 'bottom' = rect.top > 140 ? 'top' : 'bottom';
    const top = placement === 'top' ? rect.top - 9 : rect.bottom + 9;

    return { top, left: clampedLeft, placement, arrowLeft };
  };

  const editorSettings = useEditorSettings();
  const { paneId } = useEditorWorkspace();
  const hoverPreviewEnabled = editorSettings.enableFootnoteHoverPreview !== false;

  const handleMouseEnter = () => {
    if (!hoverPreviewEnabled) return;
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (hoverOpen) return;
    showTimerRef.current = window.setTimeout(() => {
      const nextCoords = computeFloatingCoords();
      if (nextCoords) {
        setCoords(nextCoords);
        setHoverOpen(true);
      }
    }, 85);
  };

  const handleMouseLeave = () => {
    if (showTimerRef.current !== null) {
      window.clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
    hideTimerRef.current = window.setTimeout(() => {
      setHoverOpen(false);
      setCopied(false);
    }, 130);
  };

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    clearTimers();
    setHoverOpen(false);
    const inBookFocus = Boolean(btnRef.current?.closest?.('[data-reading-focus="true"]'));
    if (inBookFocus) {
      const fnId = String(node.attrs.id || number);
      const bottomEl = document.getElementById(`book-footnote-${paneId}-${fnId}`);
      if (bottomEl) {
        bottomEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        bottomEl.classList.add('search-jump-flash');
        window.setTimeout(() => bottomEl.classList.remove('search-jump-flash'), 1400);
        return;
      }
    }
    window.dispatchEvent(
      new CustomEvent('jami-focus-footnote', {
        detail: { id: node.attrs.id, number, note: node.attrs.note, paneId },
      })
    );
  };

  const handleCopyNote = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const textToCopy = (node.attrs.note || '').trim();
    if (!textToCopy) return;
    navigator.clipboard?.writeText(textToCopy).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  const preview = (node.attrs.note || '').trim();

  return (
    <NodeViewWrapper as="span" className="inline-block mx-0.5 align-super select-none">
      <button
        ref={btnRef}
        type="button"
        data-footnote-ref-id={`${paneId}-${String(node.attrs.id || number)}`}
        onClick={handleClick}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        aria-label={`حاشية علمية رقم ${number}`}
        className="inline-flex items-center justify-center font-mono font-bold text-[11px] min-w-[20px] h-[19px] px-1 rounded-md bg-amber-100/95 text-amber-900 hover:bg-amber-200 border border-amber-300 shadow-2xs transition-all cursor-pointer group hover:scale-105 active:scale-95 ring-1 ring-amber-400/30"
      >
        <span>[{number}]</span>
      </button>

      {hoverOpen &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              ...(coords.placement === 'top'
                ? { bottom: `${window.innerHeight - coords.top}px` }
                : { top: `${coords.top}px` }),
              left: `${coords.left}px`,
              zIndex: 9990,
            }}
          >
            <div
              role="tooltip"
              dir="rtl"
              className="relative w-max max-w-[280px] min-w-[185px] rounded-xl bg-[#FFFDF8]/98 backdrop-blur-xs border border-amber-300/90 shadow-[0_10px_28px_-6px_rgba(120,53,15,0.2),0_2px_6px_-1px_rgba(120,53,15,0.08)] px-3 py-2 text-right select-text panel-enter"
            >
              {/* Header micro-bar */}
              <div className="flex items-center justify-between gap-3 pb-1 mb-1 border-b border-amber-200/70">
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex items-center justify-center font-mono font-bold text-[10.5px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300/80 leading-none">
                    [{number}]
                  </span>
                  <span className="text-[11px] font-bold text-amber-900/90 font-sans">
                    حاشية توثيقية
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  {preview && (
                    <button
                      type="button"
                      onClick={handleCopyNote}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-sans font-medium text-amber-800 hover:bg-amber-100/80 transition-colors cursor-pointer"
                      title="نسخ نص الحاشية"
                    >
                      {copied ? (
                        <>
                          <Check className="w-2.5 h-2.5 text-emerald-600" />
                          <span className="text-emerald-700">تم</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-2.5 h-2.5" />
                          <span>نسخ</span>
                        </>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleClick}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-sans font-medium text-amber-900 bg-amber-100/70 hover:bg-amber-200/80 transition-colors cursor-pointer"
                    title="فتح وتحرير في لوحة الحواشي"
                  >
                    <span>تحرير</span>
                  </button>
                </div>
              </div>

              {/* Compact note body */}
              {preview ? (
                <div className="text-[14px] leading-[1.6] text-stone-800 font-['Amiri',serif] max-h-[115px] overflow-y-auto custom-scrollbar pr-0.5 whitespace-pre-wrap break-words">
                  {preview}
                </div>
              ) : (
                <div
                  onClick={handleClick}
                  className="text-[12px] leading-relaxed text-amber-800/75 italic cursor-pointer hover:text-amber-950 py-0.5 font-sans"
                >
                  لا يوجد نص للحاشية بعد — انقر لإضافة التوثيق
                </div>
              )}

              {/* Subtle pointer diamond aligned with the badge */}
              <div
                style={{
                  left: `${coords.arrowLeft - 5}px`,
                  ...(coords.placement === 'top' ? { bottom: '-5px' } : { top: '-5px' }),
                }}
                className={`absolute w-2.5 h-2.5 rotate-45 bg-[#FFFDF8] border-amber-300/90 ${
                  coords.placement === 'top' ? 'border-b border-r' : 'border-t border-l'
                }`}
              />
            </div>
          </div>,
          document.body
        )}
    </NodeViewWrapper>
  );
};

export interface ScholarlyFootnoteOptions {
  getPaneId?: () => string;
}

export const ScholarlyFootnote = Node.create<ScholarlyFootnoteOptions>({
  name: 'footnote',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addOptions() {
    return {
      getPaneId: () => 'primary',
    };
  },

  addAttributes() {
    return {
      id: {
        default: () => `fn_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      },
      note: {
        default: '',
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-type="scholarly-footnote"]',
        getAttrs: (dom) => {
          const el = dom as HTMLElement;
          return {
            id: el.getAttribute('data-id') || `fn_${Date.now()}`,
            note: el.getAttribute('data-note') || '',
          };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      {
        ...HTMLAttributes,
        'data-type': 'scholarly-footnote',
        'data-id': HTMLAttributes.id,
        'data-note': HTMLAttributes.note,
        class: 'scholarly-footnote-ref font-mono font-bold text-amber-900 bg-amber-100 border border-amber-300 rounded px-1 text-xs mx-0.5',
      },
      `[${HTMLAttributes.note ? HTMLAttributes.id : 'حاشية'}]`,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ScholarlyFootnoteView);
  },

  addCommands() {
    return {
      insertFootnote:
        (attrs?: { id?: string; note?: string }) =>
        ({ chain }: any) => {
          const id = attrs?.id || `fn_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
          return chain()
            .insertContent({
              type: this.name,
              attrs: { id, note: attrs?.note || '' },
            })
            .run();
        },
    } as any;
  },

  addKeyboardShortcuts() {
    const triggerFootnote = () => {
      if (!this.editor.isEditable) return true;
      const id = `fn_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const paneId = this.options.getPaneId?.() || 'primary';
      this.editor
        .chain()
        .insertContent({
          type: this.name,
          attrs: { id, note: '' },
        })
        .run();
      window.dispatchEvent(
        new CustomEvent('jami-open-footnotes', { detail: { focusId: id, paneId } })
      );
      return true;
    };

    return {
      'Mod-Alt-f': triggerFootnote,
      'Mod-Alt-F': triggerFootnote,
      'Ctrl-Alt-f': triggerFootnote,
      'Ctrl-Alt-F': triggerFootnote,
    };
  },
});

// ==========================================
// 9. WordLikeKeymap (Word / Notion Smooth Keyboard Ergonomics)
//    Replaces global Enter trap cleanly: respects IME, Slash Menu,
//    Lists, Headings -> Paragraph on Enter at end, Tab indentation,
//    Mod-Enter container exit, and Backspace empty-container unwrap.
// ==========================================
export interface WordLikeKeymapOptions {
  getSlashMenuOpen: () => boolean;
  getSlashKeyHandler: () => ((key: string) => boolean) | null;
  getWikiMenuOpen?: () => boolean;
  getWikiKeyHandler?: () => ((key: string) => boolean) | null;
  onInsertTimestamp?: () => boolean;
}

export const WordLikeKeymap = Extension.create<WordLikeKeymapOptions>({
  name: 'wordLikeKeymap',
  priority: 1000,

  addOptions() {
    return {
      getSlashMenuOpen: () => false,
      getSlashKeyHandler: () => null,
      getWikiMenuOpen: () => false,
      getWikiKeyHandler: () => null,
      onInsertTimestamp: () => false,
    };
  },

  addKeyboardShortcuts() {
    const handlePopoverKey = (key: string) => {
      if (this.options.getWikiMenuOpen?.()) {
        const wikiHandler = this.options.getWikiKeyHandler?.();
        if (wikiHandler) return wikiHandler(key);
      }
      if (this.options.getSlashMenuOpen()) {
        const handler = this.options.getSlashKeyHandler();
        if (handler) return handler(key);
      }
      return false;
    };

    const handleScopedSelectAll = ({ editor }: { editor: any }) => {
      const scoped = resolveScopedSelectAllSelection(editor.state, ($a, $b) =>
        TextSelection.between($a, $b, 1)
      );
      if (!scoped) return false;
      editor.view.dispatch(editor.state.tr.setSelection(scoped));
      return true;
    };

    const handleInsertToggleShortcut = ({ editor }: { editor: any }) => {
      if (!editor?.isEditable) return false;
      if (typeof editor.commands?.insertToggleBlock === 'function') {
        return editor.chain().focus().insertToggleBlock({ open: true }).run();
      }
      return false;
    };

    return {
      'Mod-a': handleScopedSelectAll,
      'Mod-A': handleScopedSelectAll,
      'Mod-ش': handleScopedSelectAll,
      'Mod-Alt-t': handleInsertToggleShortcut,
      'Mod-Alt-T': handleInsertToggleShortcut,
      'Mod-Alt-ف': handleInsertToggleShortcut,
      'Alt-ArrowUp': ({ editor }) => moveActiveBlockOrLine(editor, 'up'),
      'Alt-ArrowDown': ({ editor }) => moveActiveBlockOrLine(editor, 'down'),
      'Mod-m': () => Boolean(this.options.onInsertTimestamp?.()),
      ArrowDown: () => handlePopoverKey('ArrowDown'),
      ArrowUp: ({ editor }) => {
        if (handlePopoverKey('ArrowUp')) return true;
        const { selection } = editor.state;
        if (!selection.empty) return false;
        const { $from } = selection;
        const toggleDepth = findAncestorDepth(selection, ['toggle']);
        if (toggleDepth !== -1 && $from.index(toggleDepth) === 1 && $from.parentOffset === 0) {
          const togglePos = $from.before(toggleDepth);
          const toggleNode = editor.state.doc.nodeAt(togglePos);
          if (toggleNode && toggleNode.firstChild?.type.name === 'toggleTitle') {
            const titleEndPos = togglePos + 1 + Math.max(0, toggleNode.firstChild.nodeSize - 1);
            editor.chain().focus().setTextSelection(titleEndPos).run();
            return true;
          }
        }
        return false;
      },
      Escape: () => handlePopoverKey('Escape'),

      Enter: ({ editor }) => {
        const { state, view } = editor;
        if (view.composing) return false;

        // If [[ Masala Link popover or Slash Command palette is open, confirm selection
        if (handlePopoverKey('Enter')) {
          return true;
        }

        const { selection } = state;
        const { $from } = selection;

        // Let lists, task lists, code blocks, and native blockquotes handle Enter naturally
        if (findAncestorDepth(selection, ['listItem', 'taskItem', 'codeBlock', 'blockquote']) !== -1) {
          return false;
        }

        // Heading at end of non-empty text -> create normal paragraph on next line (Word/Notion standard)
        if ($from.parent.type.name === 'heading') {
          const atEnd = $from.parentOffset === $from.parent.content.size;
          if (atEnd && $from.parent.textContent.trim().length > 0) {
            return editor.chain().splitBlock({ keepMarks: false }).setParagraph().run();
          }
          return false;
        }

        // Double-Enter at empty trailing paragraph inside ScholarlyQuote / Callout cleanly exits the box
        if (
          selection.empty &&
          $from.parent.type.name === 'paragraph' &&
          $from.parent.content.size === 0 &&
          $from.depth >= 2
        ) {
          const containerDepth = $from.depth - 1;
          const containerNode = $from.node(containerDepth);
          const idxInContainer = $from.index(containerDepth);
          if (
            (containerNode.type.name === 'scholarlyQuote' ||
              containerNode.type.name === 'callout') &&
            containerNode.childCount >= 2 &&
            idxInContainer === containerNode.childCount - 1
          ) {
            const emptyParaStart = $from.before($from.depth);
            const emptyParaEnd = $from.after($from.depth);
            const containerEnd = $from.before(containerDepth) + containerNode.nodeSize;
            const tr = state.tr
              .delete(emptyParaStart, emptyParaEnd)
              .insert(containerEnd - (emptyParaEnd - emptyParaStart), state.schema.nodes.paragraph.create());
            const nextCaret = containerEnd - (emptyParaEnd - emptyParaStart) + 1;
            tr.setSelection(TextSelection.create(tr.doc, Math.min(tr.doc.content.size, nextCaret)));
            view.dispatch(tr.scrollIntoView());
            return true;
          }
        }

        // Normal paragraph: split while preserving active marks (font size, color, bold, etc.)
        if ($from.parent.type.name === 'paragraph') {
          const marks = state.storedMarks || $from.marks();
          const handled = editor.commands.splitBlock({ keepMarks: true });
          if (marks && marks.length > 0) {
            view.dispatch(view.state.tr.setStoredMarks(marks));
          }
          return handled;
        }

        return false;
      },

      'Mod-Enter': ({ editor }) => {
        const { state } = editor;
        const depth = findAncestorDepth(state.selection, [
          'scholarlyQuote',
          'callout',
          'toggle',
          'blockquote',
        ]);
        if (depth === -1) return false;

        const containerPos = state.selection.$from.before(depth);
        const containerNode = state.selection.$from.node(depth);
        const afterPos = containerPos + containerNode.nodeSize;

        return editor
          .chain()
          .focus()
          .insertContentAt(afterPos, { type: 'paragraph' })
          .setTextSelection(afterPos + 1)
          .run();
      },

      Backspace: ({ editor }) => {
        const { state } = editor;
        const { selection } = state;

        // 1. If user highlighted a range of text/blocks or a NodeSelection (like an <hr>), ensure deletion always succeeds
        if (!selection.empty) {
          const fromPos = selection.from;
          const toPos = selection.to;
          const deleted = editor.commands.deleteSelection();
          if (deleted) return true;
          return editor
            .chain()
            .focus()
            .deleteRange({ from: fromPos, to: toPos })
            .run();
        }

        const { $from } = selection;
        const isCurrentEmptyParagraph =
          $from.parent.type.name === 'paragraph' && $from.parent.content.size === 0;

        // Backspace at position 0 of any Heading turns it smoothly into a normal paragraph (Word/Notion style)
        if ($from.parent.type.name === 'heading' && $from.parentOffset === 0) {
          return editor.chain().focus().setParagraph().run();
        }

        // 2. At start of any block ($from.parentOffset === 0) at ANY depth (root doc or inside toggle/quote/callout)
        if ($from.depth >= 1 && $from.parentOffset === 0) {
          const parentDepth = $from.depth - 1;
          const parentContainer = $from.node(parentDepth);
          const indexInParent = $from.index(parentDepth);
          const blockStart = $from.before($from.depth);
          const blockEnd = $from.after($from.depth);

          // 2a. There is a preceding sibling block inside the same parent (doc or toggle/quote/callout)
          if (indexInParent > 0) {
            const prevBlock = parentContainer.child(indexInParent - 1);
            const prevStart = blockStart - prevBlock.nodeSize;
            const prevEnd = blockStart;

            // Preceding block is a horizontalRule (<hr>) or divider -> delete it immediately!
            if (prevBlock.type.name === 'horizontalRule' || prevBlock.type.name === 'divider') {
              return editor
                .chain()
                .focus()
                .deleteRange({ from: prevStart, to: prevEnd })
                .run();
            }

            // Preceding block is an empty paragraph -> delete the empty paragraph above so current line moves up!
            if (prevBlock.type.name === 'paragraph' && prevBlock.content.size === 0) {
              return editor
                .chain()
                .focus()
                .deleteRange({ from: prevStart, to: prevEnd })
                .run();
            }

            // Current block itself is an empty paragraph -> delete this empty paragraph and move into prevBlock!
            if (isCurrentEmptyParagraph) {
              if (prevBlock.type.name === 'toggle' && prevBlock.attrs.open === false) {
                const titleEndPos = prevStart + 1 + Math.max(0, (prevBlock.firstChild?.nodeSize || 2) - 1);
                return editor
                  .chain()
                  .focus()
                  .deleteRange({ from: blockStart, to: blockEnd })
                  .setTextSelection(titleEndPos)
                  .run();
              }
              return editor
                .chain()
                .focus()
                .deleteRange({ from: blockStart, to: blockEnd })
                .setTextSelection(Math.max(1, blockStart - 1))
                .run();
            }

            // Preceding block is a completely empty toggle -> delete the empty toggle above!
            if (prevBlock.type.name === 'toggle') {
              const prevTitle = (prevBlock.attrs.title || '').trim();
              const prevHasBody = hasMeaningfulProseMirrorNodeBody(prevBlock);
              if (!prevTitle && !prevHasBody) {
                return editor
                  .chain()
                  .focus()
                  .deleteRange({ from: prevStart, to: prevEnd })
                  .run();
              }
            }
          }

          // 2b. First block (indexInParent === 0) at root of document
          if (indexInParent === 0 && parentDepth === 0) {
            if (isCurrentEmptyParagraph && parentContainer.childCount > 1) {
              return editor
                .chain()
                .focus()
                .deleteRange({ from: blockStart, to: blockEnd })
                .setTextSelection(1)
                .run();
            }
          }

          // 2b-cell/task: Preserve table cell and task item boundaries at first block start
          if (
            indexInParent === 0 &&
            parentDepth >= 1 &&
            ['taskItem', 'tableCell', 'tableHeader'].includes(parentContainer.type.name)
          ) {
            return false;
          }

          // 2c. First block (indexInParent === 0) inside a custom container (toggle, scholarlyQuote, callout)
          if (
            indexInParent === 0 &&
            parentDepth >= 1 &&
            ['scholarlyQuote', 'callout', 'toggle', 'toggleBody'].includes(parentContainer.type.name)
          ) {
            const containerStart = $from.before(parentDepth);
            const containerEnd = containerStart + parentContainer.nodeSize;

            // If this first paragraph is empty and there are other blocks after it inside the container, just delete this empty line
            if (isCurrentEmptyParagraph && parentContainer.childCount > 1) {
              return editor
                .chain()
                .focus()
                .deleteRange({ from: blockStart, to: blockEnd })
                .setTextSelection(Math.min(editor.state.doc.content.size, containerStart + 2))
                .run();
            }

            if (parentContainer.type.name === 'toggleBody' && parentDepth >= 2) {
              const toggleDepth = parentDepth - 1;
              const toggleNode = $from.node(toggleDepth);
              if (toggleNode && toggleNode.type.name === 'toggle') {
                const toggleStart = $from.before(toggleDepth);
                const titleNode = toggleNode.firstChild;
                const existingTitle = (titleNode?.textContent || '').trim();
                if (existingTitle.length > 0 && titleNode) {
                  const titleEndPos = Math.min(
                    editor.state.doc.content.size,
                    toggleStart + 2 + titleNode.content.size
                  );
                  return editor.chain().focus().setTextSelection(titleEndPos).run();
                }
                return unwrapToggleAtPos(editor, toggleStart, toggleNode);
              }
            }

            if (isCurrentEmptyParagraph && parentContainer.childCount === 1) {
              return editor
                .chain()
                .focus()
                .insertContentAt({ from: containerStart, to: containerEnd }, { type: 'paragraph' })
                .setTextSelection(Math.max(1, containerStart + 1))
                .run();
            }
          }
        }

        return false;
      },

      Delete: ({ editor }) => {
        const { state } = editor;
        const { selection } = state;

        if (!selection.empty) {
          const fromPos = selection.from;
          const toPos = selection.to;
          const deleted = editor.commands.deleteSelection();
          if (deleted) return true;
          return editor
            .chain()
            .focus()
            .deleteRange({ from: fromPos, to: toPos })
            .run();
        }

        const { $from } = selection;
        const isCurrentEmptyParagraph =
          $from.parent.type.name === 'paragraph' && $from.parent.content.size === 0;

        // Backspace at position 0 of any Heading turns it smoothly into a normal paragraph (Word/Notion style)
        if ($from.parent.type.name === 'heading' && $from.parentOffset === 0) {
          return editor.chain().focus().setParagraph().run();
        }

        if ($from.depth >= 1) {
          const parentDepth = $from.depth - 1;
          const parentContainer = $from.node(parentDepth);
          const indexInParent = $from.index(parentDepth);
          const blockStart = $from.before($from.depth);
          const blockEnd = $from.after($from.depth);

          if (isCurrentEmptyParagraph && parentContainer.childCount > 1) {
            return editor
              .chain()
              .focus()
              .deleteRange({ from: blockStart, to: blockEnd })
              .run();
          }

          // At end of line: if next block is a horizontalRule, divider, or empty paragraph, delete it immediately
          if (
            $from.parentOffset === $from.parent.content.size &&
            indexInParent + 1 < parentContainer.childCount
          ) {
            const nextBlock = parentContainer.child(indexInParent + 1);
            const nextStart = blockEnd;
            const nextEnd = nextStart + nextBlock.nodeSize;
            if (
              nextBlock.type.name === 'horizontalRule' ||
              nextBlock.type.name === 'divider' ||
              (nextBlock.type.name === 'paragraph' && nextBlock.content.size === 0)
            ) {
              return editor
                .chain()
                .focus()
                .deleteRange({ from: nextStart, to: nextEnd })
                .run();
            }
          }
        }

        return false;
      },

      Tab: ({ editor }) => {
        if (handlePopoverKey('Enter')) {
          return true;
        }
        const { state } = editor;
        if (findAncestorDepth(state.selection, ['taskItem']) !== -1) {
          editor.commands.sinkListItem('taskItem');
          return true;
        }
        if (findAncestorDepth(state.selection, ['listItem']) !== -1) {
          editor.commands.sinkListItem('listItem');
          return true; // Always keep Tab inside editor lists
        }
        if (findAncestorDepth(state.selection, ['tableCell', 'tableHeader']) !== -1) {
          return false; // Let TipTap Table navigate to next cell
        }
        // Insert scholarly em-space indentation in prose without stealing focus out of paper
        editor.commands.insertContent('\u2003\u2003');
        return true;
      },

      'Shift-Tab': ({ editor }) => {
        const { state } = editor;
        if (findAncestorDepth(state.selection, ['taskItem']) !== -1) {
          editor.commands.liftListItem('taskItem');
          return true;
        }
        if (findAncestorDepth(state.selection, ['listItem']) !== -1) {
          editor.commands.liftListItem('listItem');
          return true;
        }
        if (findAncestorDepth(state.selection, ['tableCell', 'tableHeader']) !== -1) {
          return false; // Let TipTap Table navigate to previous cell
        }
        // Remove leading em-spaces/spaces immediately before caret if present
        const { $from } = state.selection;
        if (state.selection.empty && $from.parentOffset > 0) {
          const beforeText = $from.parent.textBetween(0, $from.parentOffset, '\uFFFC');
          const match = beforeText.match(/(\u2003{1,2}|\t| {2,4})$/);
          if (match) {
            const len = match[1].length;
            editor
              .chain()
              .deleteRange({ from: $from.pos - len, to: $from.pos })
              .run();
          }
        }
        return true;
      },
    };
  },
});

export const SEARCH_JUMP_FLASH_KEY = new PluginKey('searchJumpFlash');

/**
 * ProseMirror-managed block flash highlight for Spotlight jump-to-match.
 * Uses Decoration.node so ProseMirror DOMObserver preserves the flash class.
 */
export const SearchJumpFlashExtension = Extension.create({
  name: 'searchJumpFlash',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: SEARCH_JUMP_FLASH_KEY,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, set) => {
            const meta = tr.getMeta(SEARCH_JUMP_FLASH_KEY);
            if (meta === null) return DecorationSet.empty;
            if (meta && typeof meta.from === 'number' && typeof meta.to === 'number') {
              if (meta.from >= 0 && meta.to <= tr.doc.content.size && meta.to > meta.from) {
                return DecorationSet.create(tr.doc, [
                  Decoration.node(meta.from, meta.to, { class: 'search-jump-flash' }),
                ]);
              }
              return DecorationSet.empty;
            }
            return tr.docChanged ? set.map(tr.mapping, tr.doc) : set;
          },
        },
        props: {
          decorations(state) {
            return this.getState(state);
          },
        },
      }),
    ];
  },
});
