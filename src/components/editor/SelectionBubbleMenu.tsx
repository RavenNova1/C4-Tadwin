import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Editor } from '@tiptap/react';
import { NodeSelection } from '@tiptap/pm/state';
import {
  Bold,
  Italic,
  Underline as UnderlineIcon,
  Strikethrough,
  Code,
  Highlighter,
  Link2,
  Unlink,
  Bookmark,
  RemoveFormatting,
  Check,
  X,
  RotateCcw,
  Pin,
  ChevronDown,
} from 'lucide-react';
import {
  DEFAULT_QUICK_INK_COLOR,
  DEFAULT_QUICK_INK_SHORTCUT,
  applyOrToggleQuickInkColor,
  normalizeShortcutSpec,
  sanitizeHexColor,
  sanitizeLinkUrl,
} from '../../utils/editorHelpers';
import {
  computeBubbleMenuPosition,
  shouldShowSelectionBubble,
  BubbleMenuPosition,
} from '../../utils/bubbleMenuHelpers';
import { buildLinkMentionAttrs } from '../../utils/embedHelpers';
import {
  SCHOLARLY_HIGHLIGHT_COLORS,
  SCHOLARLY_BUBBLE_INK_COLORS,
  SuperBoldIcon,
} from './EditorToolbar';
import {
  resolveSelectedSiblingBlockPositions,
  wrapBlockRangeInToggleAtPositions,
  wrapBlockRangeInToggleFirstLineAsTitle,
} from '../../utils/blockEditorHelpers';

const ToggleWrapAllIcon: React.FC = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
    className="shrink-0"
  >
    <path
      d="M12.8 3.6L9.4 3.6L11.1 6.1L12.8 3.6Z"
      fill="currentColor"
      className="text-amber-700"
    />
    <path
      d="M8.2 4.8H3"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
    />
    <path
      d="M11.1 8.5V12.2"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      className="text-stone-400"
    />
    <path
      d="M9.1 9.2H3.2M9.1 12.1H4.8"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
    />
  </svg>
);

const ToggleWrapFirstLineIcon: React.FC = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
    className="shrink-0"
  >
    <rect
      x="2.2"
      y="2.5"
      width="11.6"
      height="4"
      rx="1.2"
      fill="currentColor"
      fillOpacity="0.16"
      className="text-amber-700"
    />
    <path
      d="M12.6 3.7L9.8 3.7L11.2 5.6L12.6 3.7Z"
      fill="currentColor"
      className="text-amber-700"
    />
    <path
      d="M8.6 4.5H3.5"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      className="text-amber-800"
    />
    <path
      d="M11.2 8.2V12.4"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      className="text-stone-400"
    />
    <path
      d="M9.2 9.3H3.4M9.2 12.2H5"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      className="text-stone-700"
    />
  </svg>
);

interface SelectionBubbleMenuProps {
  editor: Editor | null;
  isSuppressed?: boolean;
  quickInkColor?: string;
  quickInkShortcut?: string;
  onUpdateQuickInkColor?: (color: string) => void;
}

type SubTray = 'none' | 'color' | 'highlight' | 'link';

function getSafeEditorDom(editor: Editor | null): HTMLElement | null {
  if (!editor || editor.isDestroyed) return null;
  try {
    return (editor.view?.dom as HTMLElement | null) || null;
  } catch {
    return null;
  }
}

export const SelectionBubbleMenu: React.FC<SelectionBubbleMenuProps> = ({
  editor,
  isSuppressed = false,
  quickInkColor = DEFAULT_QUICK_INK_COLOR,
  quickInkShortcut = DEFAULT_QUICK_INK_SHORTCUT,
  onUpdateQuickInkColor,
}) => {
  const safeQuickInkColor = sanitizeHexColor(quickInkColor, DEFAULT_QUICK_INK_COLOR);
  const safeQuickInkShortcut = normalizeShortcutSpec(
    quickInkShortcut,
    DEFAULT_QUICK_INK_SHORTCUT
  );
  const [visible, setVisible] = useState(false);
  const [pos, setPos] = useState<BubbleMenuPosition>({
    top: 0,
    left: 0,
    placement: 'top',
    caretOffsetX: 180,
  });
  const [activeTray, setActiveTray] = useState<SubTray>('none');
  const [hoveredInkName, setHoveredInkName] = useState<string | null>(null);
  const [isPinningQuickInk, setIsPinningQuickInk] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [, setTick] = useState(0);
  const [lastTextColor, setLastTextColor] = useState<string>(() => {
    try {
      return localStorage.getItem('aljami_last_text_color') || '#C00000';
    } catch {
      return '#C00000';
    }
  });
  const [lastHighlightColor, setLastHighlightColor] = useState<string>(() => {
    try {
      return localStorage.getItem('aljami_last_highlight_color') || '#FEF08A';
    } catch {
      return '#FEF08A';
    }
  });
  const rememberTextColor = (color: string) => {
    setLastTextColor(color);
    try {
      localStorage.setItem('aljami_last_text_color', color);
    } catch {
      // ignore
    }
  };
  const rememberHighlightColor = (color: string) => {
    setLastHighlightColor(color);
    try {
      localStorage.setItem('aljami_last_highlight_color', color);
    } catch {
      // ignore
    }
  };

  const menuRef = useRef<HTMLDivElement>(null);
  const linkInputRef = useRef<HTMLInputElement>(null);
  const isDraggingRef = useRef(false);
  const visibleRef = useRef(false);
  visibleRef.current = visible;
  const activeTrayRef = useRef<SubTray>('none');
  activeTrayRef.current = activeTray;

  const hideMenu = useCallback(() => {
    setVisible(false);
    setActiveTray('none');
  }, []);

  const updateMenuPosition = useCallback(() => {
    if (!editor || editor.isDestroyed) {
      hideMenu();
      return;
    }

    const { selection, doc } = editor.state;
    const activeEl = document.activeElement as HTMLElement | null;
    const isInsideBubble = Boolean(menuRef.current && activeEl && menuRef.current.contains(activeEl));
    const isActiveInFormInput = Boolean(
      activeEl &&
        !isInsideBubble &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT')
    );

    const selectedText = selection.empty
      ? ''
      : doc.textBetween(selection.from, selection.to, ' ').trim();

    const canShow = shouldShowSelectionBubble({
      hasEditor: Boolean(editor),
      isEditable: editor.isEditable,
      isSuppressed,
      isDragging: isDraggingRef.current,
      isEmpty: selection.empty,
      isNodeSelection: selection instanceof NodeSelection,
      isActiveInFormInput,
      selectedTextLength: selectedText.length,
    });

    if (!canShow) {
      if (!isInsideBubble) {
        hideMenu();
      }
      return;
    }

    // Measure accurate DOM range bounding rect (fallback to ProseMirror coordsAtPos)
    let rect: { top: number; bottom: number; left: number; right: number; width: number; height: number } | null =
      null;

    try {
      const domSel = window.getSelection();
      if (domSel && domSel.rangeCount > 0 && !domSel.isCollapsed) {
        const range = domSel.getRangeAt(0);
        const domRect = range.getBoundingClientRect();
        if (domRect.width > 0 || domRect.height > 0) {
          rect = {
            top: domRect.top,
            bottom: domRect.bottom,
            left: domRect.left,
            right: domRect.right,
            width: domRect.width,
            height: domRect.height,
          };
        }
      }
    } catch {
      // Fallback below
    }

    if (!rect) {
      try {
        const start = editor.view.coordsAtPos(selection.from);
        const end = editor.view.coordsAtPos(selection.to);
        const top = Math.min(start.top, end.top);
        const bottom = Math.max(start.bottom, end.bottom);
        const left = Math.min(start.left, end.left);
        const right = Math.max(start.right, end.right);
        rect = {
          top,
          bottom,
          left,
          right,
          width: Math.max(1, right - left),
          height: Math.max(1, bottom - top),
        };
      } catch {
        hideMenu();
        return;
      }
    }

    // Hide if selection scrolled completely outside the visible editor pane
    const editorDom = getSafeEditorDom(editor);
    if (!editorDom) {
      hideMenu();
      return;
    }
    const editorDomRect = editorDom.getBoundingClientRect();
    const scrollParent = editorDom.closest('.overflow-y-auto') as HTMLElement | null;
    const clipRect = scrollParent ? scrollParent.getBoundingClientRect() : editorDomRect;
    if (rect.bottom < clipRect.top + 8 || rect.top > clipRect.bottom - 8) {
      hideMenu();
      return;
    }

    const measuredWidth = menuRef.current?.offsetWidth || 464;
    const measuredHeight = menuRef.current?.offsetHeight || 42;
    const topSafeMargin = Math.max(112, Math.round(clipRect.top) + 12);

    const nextPos = computeBubbleMenuPosition(
      rect,
      { width: measuredWidth, height: measuredHeight },
      {
        width: window.innerWidth,
        height: window.innerHeight,
        padding: 12,
        topSafeMargin,
        gap: 10,
      }
    );

    setPos(nextPos);
    setVisible(true);
    setTick((n) => n + 1);
  }, [editor, isSuppressed, hideMenu]);

  // Re-evaluate when suppression state toggles
  useEffect(() => {
    if (isSuppressed) {
      hideMenu();
    }
  }, [isSuppressed, hideMenu]);

  // Subscribe to TipTap selection/transaction events + smooth drag suppression
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;

    const handleSelectionUpdate = () => {
      if (isDraggingRef.current) return;
      requestAnimationFrame(updateMenuPosition);
    };

    const handleTransaction = () => {
      if (isDraggingRef.current || editor.isDestroyed) return;
      if (editor.state.selection.empty && activeTrayRef.current !== 'link') {
        hideMenu();
      } else {
        setTick((n) => n + 1);
      }
    };

    const handleBlur = ({ event }: { event: FocusEvent }) => {
      const nextTarget = event.relatedTarget as Node | null;
      if (nextTarget && menuRef.current?.contains(nextTarget)) {
        return;
      }
      if (activeTrayRef.current === 'link') {
        return;
      }
      hideMenu();
    };

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && menuRef.current?.contains(target)) {
        return;
      }
      const editorDom = getSafeEditorDom(editor);
      if (target && editorDom && editorDom.contains(target)) {
        isDraggingRef.current = true;
        setActiveTray('none');
        setVisible(false);
      } else {
        hideMenu();
      }
    };

    const handlePointerUp = () => {
      if (!isDraggingRef.current) return;
      isDraggingRef.current = false;
      requestAnimationFrame(updateMenuPosition);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeTrayRef.current !== 'none') {
          e.preventDefault();
          setActiveTray('none');
          if (!editor.isDestroyed) editor.commands.focus();
        } else if (visibleRef.current) {
          e.preventDefault();
          hideMenu();
        }
      }
    };

    const handleViewportMove = () => {
      if (!isDraggingRef.current) {
        updateMenuPosition();
      }
    };

    const scrollParent = getSafeEditorDom(editor)?.closest('.overflow-y-auto') || null;

    editor.on('selectionUpdate', handleSelectionUpdate);
    editor.on('transaction', handleTransaction);
    editor.on('blur', handleBlur);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('mouseup', handlePointerUp);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleViewportMove);
    scrollParent?.addEventListener('scroll', handleViewportMove, { passive: true });

    return () => {
      editor.off('selectionUpdate', handleSelectionUpdate);
      editor.off('transaction', handleTransaction);
      editor.off('blur', handleBlur);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('mouseup', handlePointerUp);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportMove);
      scrollParent?.removeEventListener('scroll', handleViewportMove);
    };
  }, [editor, updateMenuPosition, hideMenu]);

  // Re-measure once mounted/visible so exact width centers with pixel precision
  useEffect(() => {
    if (visible) {
      const id = requestAnimationFrame(updateMenuPosition);
      return () => cancelAnimationFrame(id);
    }
  }, [visible, activeTray, updateMenuPosition]);

  useEffect(() => {
    if (activeTray === 'link') {
      setTimeout(() => {
        linkInputRef.current?.focus();
        linkInputRef.current?.select();
      }, 20);
    }
  }, [activeTray]);

  if (!editor || !visible || isSuppressed) return null;

  const activeTextColor = (editor.getAttributes('textStyle')?.color as string) || '';
  const activeHighlightColor = (editor.getAttributes('highlight')?.color as string) || '';
  const isLinkActive = editor.isActive('link');

  const handleOpenLinkTray = () => {
    if (activeTray === 'link') {
      setActiveTray('none');
      return;
    }
    const existingHref = (editor.getAttributes('link')?.href as string) || '';
    setLinkUrl(existingHref);
    setActiveTray('link');
  };

  const handleApplyLink = (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = sanitizeLinkUrl(linkUrl);
    if (!cleaned) {
      editor.chain().focus().unsetScholarlyLink().run();
    } else {
      editor.chain().focus().setScholarlyLink(cleaned).run();
    }
    setActiveTray('none');
  };

  const handleApplyLinkAsButton = () => {
    const cleaned = sanitizeLinkUrl(linkUrl);
    if (!cleaned) return;
    const { from, to } = editor.state.selection;
    const selectedText = editor.state.doc.textBetween(from, to, ' ').trim();
    const mentionAttrs = buildLinkMentionAttrs(cleaned, selectedText);
    if (!mentionAttrs) return;
    editor
      .chain()
      .focus()
      .deleteRange({ from, to })
      .insertContent([
        { type: 'linkMention', attrs: mentionAttrs },
        { type: 'text', text: ' ' },
      ])
      .run();
    setActiveTray('none');
    hideMenu();
  };

  const supportsToggle = Boolean(
    editor.schema?.nodes?.toggle &&
      editor.schema?.nodes?.toggleTitle &&
      editor.schema?.nodes?.toggleBody
  );

  const handleWrapSelectionInToggle = () => {
    const positions = resolveSelectedSiblingBlockPositions(editor.state.doc, editor.state.selection);
    if (positions.length === 0) return;
    if (wrapBlockRangeInToggleAtPositions(editor, positions)) {
      hideMenu();
    }
  };

  const handleWrapSelectionFirstLineAsTitle = () => {
    const positions = resolveSelectedSiblingBlockPositions(editor.state.doc, editor.state.selection);
    if (positions.length === 0) return;
    if (wrapBlockRangeInToggleFirstLineAsTitle(editor, positions)) {
      hideMenu();
    }
  };

  const handleInsertFootnote = () => {
    const id = `fn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const { to } = editor.state.selection;
    editor
      .chain()
      .focus()
      .setTextSelection(to)
      .insertContent({
        type: 'footnote',
        attrs: { id, note: '' },
      })
      .run();
    window.dispatchEvent(new CustomEvent('jami-open-footnotes', { detail: { focusId: id } }));
    hideMenu();
  };

  const btnBase =
    'h-7 w-7 rounded-md flex items-center justify-center transition-colors duration-100 cursor-pointer shrink-0';
  const btnIdle = 'text-stone-700 hover:text-stone-950 hover:bg-stone-100';
  const btnActive = 'bg-stone-200/85 text-stone-950 ring-1 ring-inset ring-stone-300/90';

  const content = (
    <div
      ref={menuRef}
      id="selection-bubble-menu"
      data-testid="selection-bubble-menu"
      dir="rtl"
      style={{
        top: `${pos.top}px`,
        left: `${pos.left}px`,
      }}
      className="fixed z-[60] select-none modal-enter"
      onMouseDown={(e) => {
        // Keep TipTap text selection intact unless interacting with the inline link URL input
        if ((e.target as HTMLElement)?.tagName !== 'INPUT') {
          e.preventDefault();
        }
      }}
    >
      {/* Main MS Word-style White Floating Mini Toolbar */}
      <div className="relative bg-white/98 backdrop-blur-md text-stone-800 border border-stone-300/90 rounded-lg shadow-[0_6px_20px_-4px_rgba(0,0,0,0.14),0_2px_6px_-1px_rgba(0,0,0,0.08)] px-1.5 py-1 flex items-center gap-0.5 whitespace-nowrap">
        {activeTray === 'link' ? (
          <form onSubmit={handleApplyLink} className="flex items-center gap-1 px-1 py-0.5">
            <Link2 size={13.5} className="text-stone-600 shrink-0" />
            <input
              ref={linkInputRef}
              type="text"
              dir="ltr"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setActiveTray('none');
                  editor.commands.focus();
                }
              }}
              placeholder="https://example.com"
              className="w-48 sm:w-56 h-7 px-2 text-xs bg-stone-50 border border-stone-300 rounded-md text-stone-900 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:border-stone-500"
            />
            <button
              type="submit"
              title="حفظ كرابط نصي"
              className="h-7 px-2 rounded-md bg-stone-900 hover:bg-stone-800 text-white font-semibold text-[11px] flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Check size={13} />
              <span>حفظ</span>
            </button>
            <button
              type="button"
              data-testid="bubble-link-chip-btn"
              onClick={handleApplyLinkAsButton}
              title="تحويل المحدد إلى زر رابط صغير مدمج"
              className="h-7 px-2 rounded-md bg-amber-700 hover:bg-amber-800 text-white font-semibold text-[11px] flex items-center gap-1 transition-colors cursor-pointer shrink-0"
            >
              <span>زر صغير</span>
            </button>
            {isLinkActive && (
              <button
                type="button"
                onClick={() => {
                  editor.chain().focus().unsetScholarlyLink().run();
                  setActiveTray('none');
                }}
                title="إزالة الرابط"
                className="h-7 w-7 rounded-md text-rose-600 hover:bg-rose-50 flex items-center justify-center transition-colors cursor-pointer"
              >
                <Unlink size={13.5} />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setActiveTray('none');
                editor.commands.focus();
              }}
              title="إلغاء"
              className="h-7 w-7 rounded-md text-stone-500 hover:text-stone-900 hover:bg-stone-100 flex items-center justify-center transition-colors cursor-pointer"
            >
              <X size={13.5} />
            </button>
          </form>
        ) : (
          <>
            {/* Group 0 (Right side in RTL): Quick Toggle Wrap Actions */}
            {supportsToggle && (
              <>
                <button
                  type="button"
                  data-testid="bubble-wrap-toggle-btn"
                  onClick={handleWrapSelectionInToggle}
                  title="وضع الكل داخل قائمة مطوية"
                  aria-label="وضع الكل داخل قائمة مطوية"
                  className={`${btnBase} ${btnIdle}`}
                >
                  <ToggleWrapAllIcon />
                </button>

                <button
                  type="button"
                  data-testid="bubble-wrap-toggle-title-btn"
                  onClick={handleWrapSelectionFirstLineAsTitle}
                  title="تحويل إلى قائمة مطوية (السطر الأول عنواناً)"
                  aria-label="تحويل إلى قائمة مطوية (السطر الأول عنواناً)"
                  className={`${btnBase} ${btnIdle}`}
                >
                  <ToggleWrapFirstLineIcon />
                </button>

                <div className="w-px h-4 bg-stone-200 mx-1 shrink-0" />
              </>
            )}

            {/* Group 1: Core Text Formatting Marks */}
            <button
              type="button"
              data-testid="bubble-super-bold-btn"
              onClick={() => editor.chain().focus().toggleSuperBold().run()}
              title="عريض بارز — طبقة مرتفعة (Ctrl+Shift+B)"
              className={`${btnBase} ${editor.isActive('superBold') ? btnActive : btnIdle}`}
            >
              <SuperBoldIcon size={14} strokeWidth={2.3} />
            </button>

            <button
              type="button"
              data-testid="bubble-bold-btn"
              onClick={() => editor.chain().focus().toggleBold().run()}
              title="عريض (Ctrl+B)"
              className={`${btnBase} ${editor.isActive('bold') ? btnActive : btnIdle}`}
            >
              <Bold size={14} strokeWidth={2.4} />
            </button>

            <button
              type="button"
              data-testid="bubble-italic-btn"
              onClick={() => editor.chain().focus().toggleItalic().run()}
              title="مائل (Ctrl+I)"
              className={`${btnBase} ${editor.isActive('italic') ? btnActive : btnIdle}`}
            >
              <Italic size={14} />
            </button>

            <button
              type="button"
              data-testid="bubble-underline-btn"
              onClick={() => editor.chain().focus().toggleUnderline().run()}
              title="تسطير (Ctrl+U)"
              className={`${btnBase} ${editor.isActive('underline') ? btnActive : btnIdle}`}
            >
              <UnderlineIcon size={14} />
            </button>

            <button
              type="button"
              data-testid="bubble-strike-btn"
              onClick={() => editor.chain().focus().toggleStrike().run()}
              title="يتوسطه خط"
              className={`${btnBase} ${editor.isActive('strike') ? btnActive : btnIdle}`}
            >
              <Strikethrough size={14} />
            </button>

            <button
              type="button"
              data-testid="bubble-code-btn"
              onClick={() => editor.chain().focus().toggleCode().run()}
              title="نص برمجي أو اصطلاحي"
              className={`${btnBase} ${editor.isActive('code') ? btnActive : btnIdle}`}
            >
              <Code size={14} />
            </button>

            <div className="w-px h-4 bg-white/12 mx-1 shrink-0" />

            {/* Group 2: Quick Ink Action, Ink Color & Highlighter Triggers (MS Word Split Buttons, arrow on right) */}
            <button
              type="button"
              data-testid="bubble-quick-color-btn"
              onClick={() => {
                applyOrToggleQuickInkColor(editor, safeQuickInkColor);
                setActiveTray('none');
              }}
              title={`تلوين سريع باللون المختار (${safeQuickInkShortcut}) — انقر للتلوين`}
              aria-label={`تلوين سريع (${safeQuickInkShortcut})`}
              className={`h-7 w-7 rounded-md flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                activeTextColor.toLowerCase() === safeQuickInkColor.toLowerCase()
                  ? btnActive
                  : btnIdle
              }`}
            >
              <span
                className="w-3.5 h-3.5 rounded-full ring-1 ring-black/20 shadow-2xs"
                style={{ backgroundColor: safeQuickInkColor }}
              />
            </button>

            <div dir="ltr" className="inline-flex items-center shrink-0">
              <button
                type="button"
                data-testid="bubble-color-btn"
                onClick={() => {
                  setIsPinningQuickInk(false);
                  setActiveTray('none');
                  editor.chain().focus().setColor(lastTextColor).run();
                }}
                title={`تطبيق لون الخط (${lastTextColor})`}
                className={`h-7 px-1.5 rounded-l-md flex flex-col items-center justify-center gap-[2px] transition-colors cursor-pointer shrink-0 ${
                  activeTextColor.toLowerCase() === lastTextColor.toLowerCase() ? btnActive : btnIdle
                }`}
              >
                <span className="text-[12px] font-sans font-extrabold leading-none text-stone-800">A</span>
                <span
                  className="w-3.5 h-[2.5px] rounded-full"
                  style={{ backgroundColor: lastTextColor }}
                />
              </button>
              <button
                type="button"
                data-testid="bubble-color-dropdown-btn"
                onClick={() => {
                  setIsPinningQuickInk(false);
                  setActiveTray((prev) => (prev === 'color' ? 'none' : 'color'));
                }}
                title="اختر لون الخط"
                aria-label="قائمة ألوان الخط"
                className={`h-7 px-0.5 rounded-r-md flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                  activeTray === 'color' ? btnActive : btnIdle
                }`}
              >
                <ChevronDown size={10} />
              </button>
            </div>

            <div dir="ltr" className="inline-flex items-center shrink-0">
              <button
                type="button"
                data-testid="bubble-highlight-btn"
                onClick={() => {
                  setActiveTray('none');
                  editor.chain().focus().toggleHighlight({ color: lastHighlightColor }).run();
                }}
                title="تظليل سريع باللون المحدد"
                className={`h-7 px-1.5 rounded-l-md flex flex-col items-center justify-center gap-[2px] transition-colors cursor-pointer shrink-0 ${
                  editor.isActive('highlight') ? btnActive : btnIdle
                }`}
              >
                <Highlighter size={12.5} />
                <span
                  className="w-3.5 h-[2.5px] rounded-full border border-black/10"
                  style={{ backgroundColor: lastHighlightColor }}
                />
              </button>
              <button
                type="button"
                data-testid="bubble-highlight-dropdown-btn"
                onClick={() => setActiveTray((prev) => (prev === 'highlight' ? 'none' : 'highlight'))}
                title="اختر لون التظليل"
                aria-label="قائمة ألوان التظليل"
                className={`h-7 px-0.5 rounded-r-md flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                  activeTray === 'highlight' ? btnActive : btnIdle
                }`}
              >
                <ChevronDown size={10} />
              </button>
            </div>

            <div className="w-px h-4 bg-stone-200 mx-1 shrink-0" />

            {/* Group 3: Link, Footnote, Clear Formatting */}
            <button
              type="button"
              data-testid="bubble-link-btn"
              onClick={handleOpenLinkTray}
              title="إضافة أو تعديل رابط"
              className={`${btnBase} ${isLinkActive ? btnActive : btnIdle}`}
            >
              <Link2 size={14} />
            </button>

            <button
              type="button"
              data-testid="bubble-footnote-btn"
              onClick={handleInsertFootnote}
              title="إدراج حاشية بعد النص المحدد"
              className={`${btnBase} ${btnIdle}`}
            >
              <Bookmark size={13.5} />
            </button>

            <button
              type="button"
              data-testid="bubble-clear-btn"
              onClick={() => {
                editor.chain().focus().unsetAllMarks().run();
                setActiveTray('none');
              }}
              title="مسح التنسيق عن النص المحدد"
              className={`${btnBase} ${btnIdle}`}
            >
              <RemoveFormatting size={13.5} />
            </button>
          </>
        )}

        {/* Directional Pointer Caret aligned directly to selection center */}
        <span
          aria-hidden="true"
          style={{ left: `${pos.caretOffsetX}px` }}
          className={`pointer-events-none absolute -translate-x-1/2 w-2.5 h-2.5 rotate-45 bg-white ${
            pos.placement === 'top'
              ? '-bottom-[5px] border-r border-b border-stone-300/90'
              : '-top-[5px] border-l border-t border-stone-300/90'
          }`}
        />
      </div>

      {/* Compact Attached Swatch Sub-Tray (Ink Color or Highlighter) */}
      {(activeTray === 'color' || activeTray === 'highlight') && (
        <div
          data-testid={`bubble-${activeTray}-tray`}
          className={`absolute left-1/2 -translate-x-1/2 bg-white/98 backdrop-blur-md border border-stone-300/90 rounded-lg shadow-xl p-2.5 w-[236px] modal-enter ${
            pos.placement === 'top' && pos.top >= 230
              ? 'bottom-[calc(100%+8px)]'
              : 'top-[calc(100%+8px)]'
          }`}
        >
          {activeTray === 'color' ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] text-stone-700">
                <span className="font-semibold truncate">
                  {isPinningQuickInk
                    ? `اختر لوناً للاختصار (${safeQuickInkShortcut})`
                    : hoveredInkName ||
                      SCHOLARLY_BUBBLE_INK_COLORS.find(
                        (s) => s.color.toLowerCase() === activeTextColor.toLowerCase()
                      )?.name ||
                      'لون الحبر'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    editor.chain().focus().unsetColor().run();
                    setHoveredInkName(null);
                    setIsPinningQuickInk(false);
                    setActiveTray('none');
                  }}
                  className="inline-flex items-center gap-1 text-[10.5px] text-stone-500 hover:text-stone-900 transition-colors cursor-pointer shrink-0"
                >
                  <RotateCcw size={10.5} />
                  <span>افتراضي</span>
                </button>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {SCHOLARLY_BUBBLE_INK_COLORS.map((swatch) => {
                  const isSelected = activeTextColor.toLowerCase() === swatch.color.toLowerCase();
                  const isQuickPinned =
                    safeQuickInkColor.toLowerCase() === swatch.color.toLowerCase();
                  return (
                    <button
                      key={swatch.color}
                      type="button"
                      title={
                        isPinningQuickInk
                          ? `تعيين «${swatch.name}» للاختصار (${safeQuickInkShortcut})`
                          : swatch.name
                      }
                      aria-label={swatch.name}
                      onMouseEnter={() => setHoveredInkName(swatch.name)}
                      onMouseLeave={() => setHoveredInkName(null)}
                      onClick={() => {
                        if (isPinningQuickInk && onUpdateQuickInkColor) {
                          onUpdateQuickInkColor(swatch.color);
                        }
                        rememberTextColor(swatch.color);
                        editor.chain().focus().setColor(swatch.color).run();
                        setHoveredInkName(null);
                        setIsPinningQuickInk(false);
                        setActiveTray('none');
                      }}
                      className={`relative h-7 rounded-md flex items-center justify-center transition-transform hover:scale-105 cursor-pointer ${
                        isSelected
                          ? 'ring-2 ring-stone-900 ring-offset-1 ring-offset-white'
                          : 'ring-1 ring-black/15 hover:ring-black/35'
                      }`}
                      style={{ backgroundColor: swatch.color }}
                    >
                      {isSelected && <Check size={12} className="text-white drop-shadow" />}
                      {isQuickPinned && (
                        <span
                          aria-hidden="true"
                          className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-500 border border-white"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
              {onUpdateQuickInkColor && (
                <div className="pt-1.5 border-t border-stone-200 flex items-center justify-between gap-2 text-[10.5px]">
                  <div className="flex items-center gap-1.5 text-stone-700 min-w-0">
                    <span
                      className="w-3 h-3 rounded-full ring-1 ring-black/20 shrink-0"
                      style={{ backgroundColor: safeQuickInkColor }}
                    />
                    <span className="truncate text-stone-500">الاختصار:</span>
                    <kbd
                      dir="ltr"
                      className="px-1.5 py-0.5 rounded bg-stone-100 border border-stone-200 text-stone-800 font-mono text-[10px] shrink-0"
                    >
                      {safeQuickInkShortcut}
                    </kbd>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsPinningQuickInk((p) => !p)}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium transition-colors cursor-pointer shrink-0 ${
                      isPinningQuickInk
                        ? 'bg-stone-900 text-white'
                        : 'bg-stone-100 text-stone-700 hover:bg-stone-200 hover:text-stone-950'
                    }`}
                  >
                    <Pin size={10} />
                    <span>{isPinningQuickInk ? 'اختر لوناً...' : 'تعيين لون'}</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-stone-700">
                <span className="font-semibold">تمييز وتظليل</span>
                <button
                  type="button"
                  onClick={() => {
                    editor.chain().focus().unsetHighlight().run();
                    setActiveTray('none');
                  }}
                  className="inline-flex items-center gap-1 text-[10.5px] text-stone-500 hover:text-stone-900 transition-colors cursor-pointer"
                >
                  <X size={11} />
                  <span>إزالة</span>
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {SCHOLARLY_HIGHLIGHT_COLORS.map((hl) => {
                  const isSelected = activeHighlightColor.toLowerCase() === hl.color.toLowerCase();
                  return (
                    <button
                      key={hl.color}
                      type="button"
                      title={hl.name}
                      onClick={() => {
                        rememberHighlightColor(hl.color);
                        editor.chain().focus().toggleHighlight({ color: hl.color }).run();
                        setActiveTray('none');
                      }}
                      className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] transition-colors cursor-pointer border ${
                        isSelected
                          ? 'bg-stone-100 text-stone-950 border-stone-800 font-semibold'
                          : 'bg-stone-50 text-stone-700 border-stone-200/80 hover:bg-stone-100'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-sm shrink-0 ring-1 ring-black/20"
                        style={{ backgroundColor: hl.color }}
                      />
                      <span className="truncate">{hl.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );

  return createPortal(content, document.body);
};
