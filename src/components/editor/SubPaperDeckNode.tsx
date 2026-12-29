import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Node, mergeAttributes } from '@tiptap/core';
import {
  Editor,
  EditorContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TextStyle } from '@tiptap/extension-text-style';
import { Color } from '@tiptap/extension-color';
import { Highlight } from '@tiptap/extension-highlight';
import { Placeholder } from '@tiptap/extension-placeholder';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import {
  Bold,
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  GripVertical,
  Highlighter,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Plus,
  Quote,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Underline as UnderlineIcon,
  X,
} from 'lucide-react';
import {
  CalloutBlock,
  DividerBlock,
  FontSize,
  ScholarlyFootnote,
  ScholarlyLink,
  ScholarlyQuote,
  SuperBold,
  TextAlignDir,
  ToggleBlock,
  ToggleBody,
  ToggleTitle,
  WordLikeKeymap,
} from './extensions';
import { EditorWorkspaceContext, useEditorWorkspace } from './EditorWorkspaceContext';
import { useEditorSettings } from './EditorSettingsContext';
import { DateChip, SallallahuAutoExpand } from './DateChipNode';
import { QuranVerse } from './QuranVerseNode';
import { LinkMention } from './EmbedNodes';
import { MasalaLink } from './CrossLinkAndTimestampNodes';
import { SlashCommandMenu } from './SlashCommandMenu';
import { tryExpandDotToggleShortcut, useSimpleWikiLinkMenu } from './useSimpleWikiLinkMenu';
import { detectSlashTrigger, sanitizeTipTapContent } from '../../utils/editorHelpers';
import {
  DEFAULT_SUB_PAPER_DECK_CONFIG,
  EMPTY_SUB_PAPER_DOC,
  SUB_PAPER_ACCENT_SWATCHES,
  SubPaperDeckConfig,
  SubPaperItem,
  countSubPaperFootnotes,
  countSubPaperWords,
  createDefaultSubPaperItems,
  createSubPaperItem,
  getSubPaperPreviewText,
  normalizeSubPaperDeckConfig,
  normalizeSubPaperItems,
  reorderSubPaperItems,
} from '../../utils/subPaperDeckHelpers';

interface SubPaperFootnoteEntry {
  id: string;
  pos: number;
  number: number;
  note: string;
}

function collectEditorFootnotes(doc: any): SubPaperFootnoteEntry[] {
  const out: SubPaperFootnoteEntry[] = [];
  if (!doc || typeof doc.descendants !== 'function') return out;
  doc.descendants((node: any, pos: number) => {
    if (node.type?.name === 'footnote') {
      out.push({
        id: String(node.attrs?.id || `fn_${out.length + 1}`),
        pos,
        number: out.length + 1,
        note: String(node.attrs?.note || ''),
      });
    }
  });
  return out;
}

// =========================================================================
// Full Rich Floating Sub-Paper Modal Editor (completely generic — zero hardcoded labels!)
// =========================================================================

const INK_SWATCHES = [
  { hex: '#8E3535', title: 'عقيقي' },
  { hex: '#2E6247', title: 'زيتوني' },
  { hex: '#2F5977', title: 'نيلي' },
  { hex: '#5F4375', title: 'أرجواني' },
  { hex: '#9A5B13', title: 'ذهبي' },
] as const;

interface SubPaperModalProps {
  deckTitle: string;
  items: SubPaperItem[];
  activeId: string;
  readOnly: boolean;
  onSelectItem: (id: string) => void;
  onUpdateItems: (next: SubPaperItem[]) => void;
  onClose: () => void;
}

const SubPaperModalEditor: React.FC<SubPaperModalProps> = ({
  deckTitle,
  items,
  activeId,
  readOnly,
  onSelectItem,
  onUpdateItems,
  onClose,
}) => {
  const activeIdx = Math.max(
    0,
    items.findIndex((i) => i.id === activeId)
  );
  const activeItem = items[activeIdx];
  const editorRef = useRef<Editor | null>(null);
  const slashOpenRef = useRef(false);
  const slashKeyRef = useRef<((k: string) => boolean) | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const activeIdRef = useRef(activeItem?.id || '');
  activeIdRef.current = activeItem?.id || '';
  const onUpdateItemsRef = useRef(onUpdateItems);
  onUpdateItemsRef.current = onUpdateItems;
  const dirtyDocRef = useRef<any | null>(null);

  const [titleDraft, setTitleDraft] = useState(activeItem?.title || '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [wordCount, setWordCount] = useState(() =>
    countSubPaperWords(activeItem?.content)
  );
  const [slashState, setSlashState] = useState<{
    isOpen: boolean;
    query: string;
    triggerLength: number;
    triggerChar: '/' | '\\';
    position: { top: number; left: number };
  }>({
    isOpen: false,
    query: '',
    triggerLength: 1,
    triggerChar: '/',
    position: { top: 200, left: 200 },
  });
  slashOpenRef.current = slashState.isOpen;

  const parentWorkspace = useEditorWorkspace();
  const editorSettings = useEditorSettings();
  const scholarlyFontFamily = useMemo(
    () =>
      editorSettings.fontFamily
        ? `"${editorSettings.fontFamily}", "Amiri", "Traditional Arabic", serif`
        : `"Amiri", "Traditional Arabic", serif`,
    [editorSettings.fontFamily]
  );
  const modalPaneId = useMemo(
    () => `sub-paper-modal-${activeItem?.id || 'default'}`,
    [activeItem?.id]
  );
  const modalPaneIdRef = useRef(modalPaneId);
  modalPaneIdRef.current = modalPaneId;
  const modalWorkspaceValue = useMemo(
    () => ({ ...parentWorkspace, paneId: modalPaneId }),
    [parentWorkspace, modalPaneId]
  );

  const [footnotesOpen, setFootnotesOpen] = useState(false);
  const [footnotes, setFootnotes] = useState<SubPaperFootnoteEntry[]>([]);
  const [focusedFootnoteId, setFocusedFootnoteId] = useState<string | null>(null);
  const footnoteInputRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  const wiki = useSimpleWikiLinkMenu(editorRef, { enabled: !readOnly });

  const flushPendingDoc = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (dirtyDocRef.current && activeIdRef.current) {
      const nextDoc = dirtyDocRef.current;
      dirtyDocRef.current = null;
      const targetId = activeIdRef.current;
      onUpdateItemsRef.current(
        itemsRef.current.map((it) => (it.id === targetId ? { ...it, content: nextDoc } : it))
      );
    }
  }, []);

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4] },
        link: false,
      }),
      TextStyle,
      Color,
      FontSize,
      TextAlignDir,
      Highlight.configure({ multicolor: true }),
      SuperBold,
      ScholarlyLink,
      LinkMention,
      MasalaLink,
      DateChip,
      QuranVerse,
      SallallahuAutoExpand,
      TaskList,
      TaskItem.configure({ nested: true }),
      ScholarlyQuote,
      CalloutBlock,
      ToggleBlock,
      ToggleTitle,
      ToggleBody,
      DividerBlock,
      ScholarlyFootnote.configure({
        getPaneId: () => modalPaneIdRef.current,
      }),
      Placeholder.configure({
        placeholder: 'اكتب ما تشاء هنا... (.toggle للطيات، / للأوامر، [[ لربط مسألة)',
        includeChildren: false,
        showOnlyCurrent: false,
      }),
      WordLikeKeymap.configure({
        getSlashMenuOpen: () => slashOpenRef.current,
        getSlashKeyHandler: () => slashKeyRef.current,
        getWikiMenuOpen: () => wiki.wikiMenuOpenRef.current,
        getWikiKeyHandler: () => wiki.wikiKeyHandlerRef.current,
        onInsertTimestamp: () => false,
      }),
    ],
    []
  );

  const syncSlash = useCallback((ed: Editor) => {
    try {
      const { selection } = ed.state;
      if (!selection.empty || selection.$from.parent.type.name === 'toggleTitle') {
        if (slashOpenRef.current) setSlashState((s) => ({ ...s, isOpen: false }));
        return;
      }
      const textBefore = selection.$from.parent.textBetween(0, selection.$from.parentOffset, '\uFFFC');
      const detected = detectSlashTrigger(textBefore);
      if (detected.active) {
        let top = 200;
        let left = 200;
        try {
          const coords = ed.view.coordsAtPos(selection.from);
          top = Math.min(window.innerHeight - 280, Math.max(12, coords.bottom + 8));
          left = Math.min(window.innerWidth - 320, Math.max(12, coords.left - 140));
        } catch {}
        setSlashState({
          isOpen: true,
          query: detected.query,
          triggerLength: detected.triggerLength,
          triggerChar: detected.triggerChar || '/',
          position: { top, left },
        });
      } else if (slashOpenRef.current) {
        setSlashState((s) => ({ ...s, isOpen: false }));
      }
    } catch {
      if (slashOpenRef.current) setSlashState((s) => ({ ...s, isOpen: false }));
    }
  }, []);

  const editor = useEditor({
    extensions,
    editable: !readOnly,
    content: activeItem?.content || EMPTY_SUB_PAPER_DOC,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        dir: 'rtl',
        class:
          'focus:outline-none min-h-[380px] px-7 py-6 text-[19px] leading-[1.95] text-[#2B2118] max-w-none',
      },
    },
    onSelectionUpdate: ({ editor: ed }) => {
      wiki.syncWikiMenu(ed);
      if (!wiki.wikiMenuOpenRef.current) syncSlash(ed);
      else if (slashOpenRef.current) setSlashState((s) => ({ ...s, isOpen: false }));
    },
    onCreate: ({ editor: ed }) => {
      setFootnotes(collectEditorFootnotes(ed.state.doc));
    },
    onUpdate: ({ editor: ed }) => {
      if (!readOnly && tryExpandDotToggleShortcut(ed)) return;
      wiki.syncWikiMenu(ed);
      if (!wiki.wikiMenuOpenRef.current) syncSlash(ed);
      else if (slashOpenRef.current) setSlashState((s) => ({ ...s, isOpen: false }));
      setFootnotes(collectEditorFootnotes(ed.state.doc));
      if (readOnly) return;
      try {
        const cleanDoc = sanitizeTipTapContent(ed.getJSON());
        setWordCount(countSubPaperWords(cleanDoc));
        dirtyDocRef.current = cleanDoc;
        if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = window.setTimeout(() => {
          flushPendingDoc();
        }, 280);
      } catch {}
    },
  });

  editorRef.current = editor;

  // Switch active sub-paper cleanly (flushing previous edits first!)
  const prevIdRef = useRef(activeItem?.id);
  useEffect(() => {
    if (!activeItem || !editor || editor.isDestroyed) return;
    if (prevIdRef.current !== activeItem.id) {
      prevIdRef.current = activeItem.id;
      setTitleDraft(activeItem.title);
      setConfirmDelete(false);
      setWordCount(countSubPaperWords(activeItem.content));
      try {
        editor.commands.setContent(activeItem.content || EMPTY_SUB_PAPER_DOC, {
          emitUpdate: false,
        });
      } catch {
        editor.commands.setContent(EMPTY_SUB_PAPER_DOC, { emitUpdate: false });
      }
      setFootnotes(collectEditorFootnotes(editor.state.doc));
      setFocusedFootnoteId(null);
      setFootnotesOpen(false);
      wiki.closeWikiMenu();
      setSlashState((s) => ({ ...s, isOpen: false }));
    }
  }, [activeItem, editor, wiki]);

  // Listen strictly to footnote open/focus events scoped to THIS sub-paper modal
  useEffect(() => {
    const onOpenFn = (e: Event) => {
      const detail = (e as CustomEvent<{ focusId?: string; paneId?: string }>)?.detail;
      if (!detail || detail.paneId !== modalPaneId) return;
      if (editor && !editor.isDestroyed) {
        setFootnotes(collectEditorFootnotes(editor.state.doc));
      }
      setFootnotesOpen(true);
      if (detail.focusId) {
        setFocusedFootnoteId(detail.focusId);
        window.setTimeout(() => {
          footnoteInputRefs.current[detail.focusId!]?.focus();
        }, 50);
      }
    };
    const onFocusFn = (e: Event) => {
      const detail = (e as CustomEvent<{ id?: string; paneId?: string }>)?.detail;
      if (!detail || detail.paneId !== modalPaneId) return;
      if (editor && !editor.isDestroyed) {
        setFootnotes(collectEditorFootnotes(editor.state.doc));
      }
      setFootnotesOpen(true);
      if (detail.id) {
        setFocusedFootnoteId(detail.id);
        window.setTimeout(() => {
          const el = footnoteInputRefs.current[detail.id!];
          el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          el?.focus();
        }, 50);
      }
    };
    window.addEventListener('jami-open-footnotes', onOpenFn);
    window.addEventListener('jami-focus-footnote', onFocusFn);
    return () => {
      window.removeEventListener('jami-open-footnotes', onOpenFn);
      window.removeEventListener('jami-focus-footnote', onFocusFn);
    };
  }, [modalPaneId, editor]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !slashOpenRef.current && !wiki.wikiMenuOpenRef.current) {
        e.preventDefault();
        e.stopPropagation();
        flushPendingDoc();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      flushPendingDoc();
    };
  }, [flushPendingDoc, onClose, wiki]);

  if (!activeItem) return null;

  const accentColor = activeItem.color || '#8A4A1F';

  const switchTo = (id: string) => {
    if (id === activeItem.id) return;
    flushPendingDoc();
    onSelectItem(id);
  };

  const handleTitleChange = (val: string) => {
    setTitleDraft(val);
    onUpdateItems(
      items.map((it) => (it.id === activeItem.id ? { ...it, title: val || ' ' } : it))
    );
  };

  const handleColorChange = (hex: string) => {
    onUpdateItems(items.map((it) => (it.id === activeItem.id ? { ...it, color: hex } : it)));
  };

  const handleAddPage = () => {
    flushPendingDoc();
    const created = createSubPaperItem(items.length + 1, `${items.length + 1}`);
    onUpdateItems([...items, created]);
    onSelectItem(created.id);
  };

  const handleDuplicate = () => {
    flushPendingDoc();
    const copy: SubPaperItem = {
      id: `sp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      title: `${activeItem.title.trim()} (نسخة)`,
      color: activeItem.color,
      content: JSON.parse(JSON.stringify(activeItem.content || EMPTY_SUB_PAPER_DOC)),
    };
    const next = [...items];
    next.splice(activeIdx + 1, 0, copy);
    onUpdateItems(next);
    onSelectItem(copy.id);
  };

  const handleDelete = () => {
    dirtyDocRef.current = null;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (items.length <= 1) {
      const fresh = createSubPaperItem(1, '1');
      onUpdateItems([fresh]);
      onSelectItem(fresh.id);
      setConfirmDelete(false);
      return;
    }
    const next = items.filter((it) => it.id !== activeItem.id);
    onUpdateItems(next);
    onSelectItem(next[Math.min(activeIdx, next.length - 1)].id);
    setConfirmDelete(false);
  };

  const insertToggleNow = () => {
    if (!editor || editor.isDestroyed) return;
    const { from, to, empty } = editor.state.selection;
    const sel = !empty ? editor.state.doc.textBetween(from, to, ' ').trim() : '';
    editor
      .chain()
      .focus()
      .insertContent({
        type: 'toggle',
        attrs: { open: true },
        content: [
          { type: 'toggleTitle', content: sel ? [{ type: 'text', text: sel }] : [] },
          { type: 'toggleBody', content: [{ type: 'paragraph' }] },
        ],
      })
      .run();
  };

  const insertLinkQuick = () => {
    if (!editor || editor.isDestroyed) return;
    const raw = window.prompt('أدخل الرابط (مثال: https://...):');
    if (!raw || !raw.trim()) return;
    const url = raw.trim();
    const { from, to, empty } = editor.state.selection;
    if (!empty && to > from) {
      editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
    } else {
      editor
        .chain()
        .focus()
        .insertContent([
          { type: 'linkMention', attrs: { url, title: url.replace(/^https?:\/\//i, '').slice(0, 48) } },
          { type: 'text', text: ' ' },
        ])
        .run();
    }
  };

  const insertFootnoteNow = () => {
    if (!editor || editor.isDestroyed || readOnly) return;
    const id = `fn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    editor
      .chain()
      .focus()
      .insertContent({ type: 'footnote', attrs: { id, note: '' } })
      .run();
    setFootnotes(collectEditorFootnotes(editor.state.doc));
    setFootnotesOpen(true);
    setFocusedFootnoteId(id);
    window.setTimeout(() => {
      footnoteInputRefs.current[id]?.focus();
    }, 50);
  };

  const updateFootnoteNote = (fn: SubPaperFootnoteEntry, nextNote: string) => {
    if (!editor || editor.isDestroyed || readOnly) return;
    let foundPos: number | null = null;
    editor.state.doc.descendants((node: any, pos: number) => {
      if (node.type?.name === 'footnote' && String(node.attrs?.id || '') === fn.id) {
        foundPos = pos;
        return false;
      }
      return true;
    });
    const targetPos = foundPos ?? fn.pos;
    const targetNode = editor.state.doc.nodeAt(targetPos);
    if (!targetNode || targetNode.type.name !== 'footnote') return;
    const tr = editor.state.tr.setNodeMarkup(targetPos, undefined, {
      ...targetNode.attrs,
      note: nextNote,
    });
    editor.view.dispatch(tr);
  };

  const deleteFootnoteNode = (fn: SubPaperFootnoteEntry) => {
    if (!editor || editor.isDestroyed || readOnly) return;
    let foundPos: number | null = null;
    let foundSize = 1;
    editor.state.doc.descendants((node: any, pos: number) => {
      if (node.type?.name === 'footnote' && String(node.attrs?.id || '') === fn.id) {
        foundPos = pos;
        foundSize = node.nodeSize;
        return false;
      }
      return true;
    });
    if (foundPos === null) return;
    editor.view.dispatch(editor.state.tr.delete(foundPos, foundPos + foundSize));
  };

  const jumpToFootnoteInEditor = (fn: SubPaperFootnoteEntry) => {
    if (!editor || editor.isDestroyed) return;
    let foundPos: number | null = null;
    editor.state.doc.descendants((node: any, pos: number) => {
      if (node.type?.name === 'footnote' && String(node.attrs?.id || '') === fn.id) {
        foundPos = pos;
        return false;
      }
      return true;
    });
    if (foundPos === null) return;
    try {
      editor.chain().focus().setTextSelection(foundPos + 1).scrollIntoView().run();
    } catch {}
  };

  const btnCls =
    'h-7 w-7 rounded-md bg-[#EFE7D8]/85 hover:bg-[#E5D9C4] text-[#4E3D2D] inline-flex items-center justify-center cursor-pointer transition-colors';

  return createPortal(
    <EditorWorkspaceContext.Provider value={modalWorkspaceValue}>
    <div
      dir="rtl"
      data-testid="sub-paper-modal-backdrop"
      onMouseDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) {
          flushPendingDoc();
          onClose();
        }
      }}
      onKeyDown={(e) => e.stopPropagation()}
      className="fixed inset-0 z-[9990] bg-[#241B12]/45 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        data-testid="sub-paper-modal"
        style={{ borderTopColor: accentColor }}
        className="w-full max-w-[840px] h-[84vh] max-h-[820px] rounded-2xl border border-t-[4px] border-[#D8CBB4] bg-[#FAF4E8] shadow-[0_24px_60px_rgba(28,20,12,0.32)] flex flex-col overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-4 py-2.5 bg-[#F4ECE0] border-b border-[#DFD2BC] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span
              className="w-3 h-3 rounded-full shrink-0 border border-black/15"
              style={{ backgroundColor: accentColor }}
            />
            {deckTitle && (
              <span className="text-[11px] font-bold text-[#8A755E] shrink-0 max-w-[120px] truncate">
                {deckTitle} /
              </span>
            )}
            <input
              type="text"
              readOnly={readOnly}
              value={titleDraft}
              onChange={(e) => handleTitleChange(e.target.value)}
              placeholder="عنوان الصفحة الفرعية..."
              style={{ fontFamily: scholarlyFontFamily }}
              className="flex-1 min-w-[120px] h-8 px-2.5 rounded-lg bg-[#FFFDF8] border border-[#D8CBB4] focus:border-[#B47032] focus:outline-none text-sm font-extrabold text-[#2B2118]"
            />
            <span className="text-[11px] font-mono text-[#8A755E] shrink-0">
              {wordCount} كلمة
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* Prev / Next page buttons */}
            <button
              type="button"
              disabled={activeIdx <= 0}
              onClick={() => switchTo(items[activeIdx - 1].id)}
              title="الصفحة السابقة"
              className="h-7.5 w-7.5 rounded-lg border border-[#D8CBB4] bg-[#FFFDF8] hover:bg-[#EFE5D3] disabled:opacity-35 inline-flex items-center justify-center text-[#524234] cursor-pointer"
            >
              <ChevronRight size={14} />
            </button>
            <span className="text-[11px] font-mono font-bold text-[#6B5946] px-1">
              {activeIdx + 1}/{items.length}
            </span>
            <button
              type="button"
              disabled={activeIdx >= items.length - 1}
              onClick={() => switchTo(items[activeIdx + 1].id)}
              title="الصفحة التالية"
              className="h-7.5 w-7.5 rounded-lg border border-[#D8CBB4] bg-[#FFFDF8] hover:bg-[#EFE5D3] disabled:opacity-35 inline-flex items-center justify-center text-[#524234] cursor-pointer"
            >
              <ChevronLeft size={14} />
            </button>

            {!readOnly && (
              <>
                <span className="h-4 w-px bg-[#D8CBB4] mx-1" />
                <button
                  type="button"
                  onClick={handleDuplicate}
                  title="تكرار هذه الصفحة"
                  className="h-7.5 w-7.5 rounded-lg border border-[#D8CBB4] bg-[#FFFDF8] hover:bg-[#EFE5D3] inline-flex items-center justify-center text-[#524234] cursor-pointer"
                >
                  <Copy size={13} />
                </button>
                {confirmDelete ? (
                  <div className="inline-flex items-center gap-1 px-2 h-7.5 rounded-lg bg-[#8E3535] text-[#FFFBF4] text-[10.5px] font-bold">
                    <button type="button" onClick={handleDelete} className="cursor-pointer hover:underline">
                      حذف؟
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="cursor-pointer opacity-80"
                    >
                      لا
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    title="حذف هذه الصفحة"
                    className="h-7.5 w-7.5 rounded-lg border border-[#D8CBB4] bg-[#FFFDF8] hover:bg-[#F5E4E1] hover:text-[#8E3535] inline-flex items-center justify-center text-[#7A6854] cursor-pointer"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => {
                flushPendingDoc();
                onClose();
              }}
              title="إغلاق (Esc)"
              className="h-7.5 w-7.5 rounded-lg bg-[#E9DEC9] hover:bg-[#DFD0B5] inline-flex items-center justify-center text-[#3B2E22] cursor-pointer mr-1"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Quick Sub-Page Strip + Color Dots */}
        <div className="px-4 py-1.5 bg-[#FAF4E8] border-b border-[#E5D9C4] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1">
            {items.map((it) => {
              const selected = it.id === activeItem.id;
              return (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => switchTo(it.id)}
                  style={
                    selected
                      ? { backgroundColor: it.color || '#8A4A1F', color: '#FFFBF4' }
                      : undefined
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11.5px] font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5 border ${
                    selected
                      ? 'border-transparent shadow-2xs'
                      : 'bg-[#FFFDF8] border-[#DFD2BC] text-[#524234] hover:bg-[#EFE5D3]'
                  }`}
                >
                  {!selected && (
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: it.color || '#8A4A1F' }}
                    />
                  )}
                  <span className="max-w-[110px] truncate">{it.title.trim() || '•'}</span>
                </button>
              );
            })}
            {!readOnly && (
              <button
                type="button"
                onClick={handleAddPage}
                title="إضافة صفحة فرعية جديدة"
                className="px-2 py-1 rounded-lg border border-dashed border-[#CBB99B] hover:border-[#8A4A1F] text-[#7A634A] hover:text-[#6B3A14] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus size={12} />
              </button>
            )}
          </div>

          {!readOnly && (
            <div className="flex items-center gap-1">
              {SUB_PAPER_ACCENT_SWATCHES.map((sw) => (
                <button
                  key={sw.hex}
                  type="button"
                  title={sw.label}
                  onClick={() => handleColorChange(sw.hex)}
                  style={{ backgroundColor: sw.hex }}
                  className={`w-4 h-4 rounded-full cursor-pointer transition-transform hover:scale-125 ${
                    accentColor.toLowerCase() === sw.hex.toLowerCase()
                      ? 'ring-2 ring-offset-1 ring-[#6B4A2B]'
                      : 'opacity-70'
                  }`}
                />
              ))}
            </div>
          )}
        </div>

        {/* Compact Formatting Toolbar */}
        {!readOnly && editor && (
          <div className="px-4 py-1.5 bg-[#F5EFE4]/90 border-b border-[#DFD2BC] flex flex-wrap items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleBold().run()}
              title="عريض"
              className={btnCls}
            >
              <Bold size={12.5} />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleItalic().run()}
              title="مائل"
              className={btnCls}
            >
              <Italic size={12.5} />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleUnderline().run()}
              title="تسطير"
              className={btnCls}
            >
              <UnderlineIcon size={12.5} />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleHighlight({ color: '#f3e3bd' }).run()}
              title="تظليل"
              className="h-7 w-7 rounded-md bg-[#F2E2BC]/90 hover:bg-[#EAD49F] text-[#6B3F0E] inline-flex items-center justify-center cursor-pointer"
            >
              <Highlighter size={12.5} />
            </button>

            <span className="h-4 w-px bg-[#D8CBB4] mx-0.5" />

            {INK_SWATCHES.map((sw) => (
              <button
                key={sw.hex}
                type="button"
                onClick={() => editor.chain().focus().setColor(sw.hex).run()}
                title={sw.title}
                className="h-6.5 px-1.5 rounded-md bg-[#EFE7D8]/80 hover:bg-[#E5D9C4] inline-flex items-center justify-center cursor-pointer"
              >
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: sw.hex }} />
              </button>
            ))}

            <span className="h-4 w-px bg-[#D8CBB4] mx-0.5" />

            <button
              type="button"
              onClick={() => editor.chain().focus().toggleBlockquote().run()}
              title="اقتباس"
              className={btnCls}
            >
              <Quote size={12} />
            </button>
            <button
              type="button"
              onClick={() =>
                editor
                  .chain()
                  .focus()
                  .insertContent({
                    type: 'callout',
                    attrs: { type: 'benefit' },
                    content: [{ type: 'paragraph' }],
                  })
                  .run()
              }
              title="صندوق فائدة"
              className={btnCls}
            >
              <Sparkles size={12} />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleBulletList().run()}
              title="قائمة نقطية"
              className={btnCls}
            >
              <List size={12.5} />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleOrderedList().run()}
              title="قائمة مرقمة"
              className={btnCls}
            >
              <ListOrdered size={12.5} />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleTaskList().run()}
              title="قائمة مهام"
              className={btnCls}
            >
              <ListChecks size={12.5} />
            </button>
            <button
              type="button"
              onClick={insertToggleNow}
              title="إدراج طية (.toggle)"
              className="h-7 px-2 rounded-md bg-[#F3E5CA] hover:bg-[#EAD8B4] border border-[#D4B98A] text-[#6F3E13] inline-flex items-center gap-1 text-[11px] font-bold cursor-pointer"
            >
              <ChevronDown size={11} />
              <span>طية</span>
            </button>
            <button
              type="button"
              onClick={insertFootnoteNow}
              title="إدراج حاشية مستقلة داخل هذه الصفحة (/footnote · Ctrl+Alt+F)"
              data-testid="sub-paper-insert-footnote"
              className="h-7 px-2 rounded-md bg-[#FBF2DC] hover:bg-[#F3E4BF] border border-[#DEC084] text-[#7A4B11] inline-flex items-center gap-1 text-[11px] font-bold cursor-pointer"
            >
              <Bookmark size={11} />
              <span>حاشية</span>
              {footnotes.length > 0 && (
                <span className="font-mono text-[9.5px] bg-[#EBD39D] text-[#5C3608] px-1 rounded-full">
                  {footnotes.length}
                </span>
              )}
            </button>
            <button type="button" onClick={insertLinkQuick} title="رابط خارجي" className={btnCls}>
              <Link2 size={12} />
            </button>
            <button
              type="button"
              onClick={() => wiki.openWikiMenuManually(editor)}
              title="ربط مسألة ([[)"
              className="h-7 px-2 rounded-md bg-[#EFE7D8] hover:bg-[#E5D9C4] border border-[#D8CBB4] text-[#524234] font-mono text-[11px] font-bold cursor-pointer"
            >
              [[
            </button>
          </div>
        )}

        {/* Warm Parchment Writing Surface */}
        <div className="flex-1 overflow-y-auto scholarly-media-scroll p-4 sm:p-6">
          <div
            style={{ fontFamily: scholarlyFontFamily }}
            className="max-w-[740px] mx-auto min-h-full rounded-2xl border border-[#DFD2BC] bg-[#FFFDF8] shadow-[0_2px_10px_rgba(68,46,24,0.05)]"
          >
            <EditorContent editor={editor} />
          </div>
        </div>

        {/* Self-Contained Sub-Paper Footnotes Drawer */}
        <div className="border-t border-[#DFD2BC] bg-[#F5EFE4]/95 shrink-0">
          <button
            type="button"
            onClick={() => setFootnotesOpen((v) => !v)}
            data-testid="sub-paper-footnotes-toggle"
            className="w-full px-4 py-1.5 flex items-center justify-between text-[11.5px] font-bold text-[#6F3E13] hover:bg-[#EFE5D3]/70 cursor-pointer transition-colors"
          >
            <span className="inline-flex items-center gap-1.5">
              <Bookmark size={12} />
              <span>حواشي هذه الصفحة</span>
              <span className="font-mono text-[10px] px-1.5 py-0.2 rounded-full bg-[#EBD9B7] text-[#5C3608]">
                {footnotes.length}
              </span>
            </span>
            <span className="text-[10.5px] text-[#8A755E]">
              {footnotesOpen ? 'إخفاء ▾' : 'إظهار ▴'}
            </span>
          </button>

          {footnotesOpen && (
            <div
              data-testid="sub-paper-footnotes-drawer"
              className="max-h-[210px] overflow-y-auto px-4 pb-3 pt-1 space-y-2 border-t border-[#E5D9C4] bg-[#FAF4E8]"
            >
              {footnotes.length === 0 ? (
                <div className="py-3 text-center text-[11.5px] text-[#8A755E]">
                  لا توجد حواشٍ في هذه الصفحة بعد.
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={insertFootnoteNow}
                      className="mr-2 underline font-bold text-[#7A4B11] cursor-pointer"
                    >
                      إدراج حاشية الآن
                    </button>
                  )}
                </div>
              ) : (
                footnotes.map((fn) => {
                  const isFocused = focusedFootnoteId === fn.id;
                  return (
                    <div
                      key={fn.id}
                      className={`flex items-start gap-2 rounded-xl border p-2 transition-colors ${
                        isFocused
                          ? 'bg-[#FFFBF2] border-[#C99A4E] shadow-2xs'
                          : 'bg-[#FFFDF8] border-[#DFD2BC]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => jumpToFootnoteInEditor(fn)}
                        title="الانتقال إلى موضع الإحالة"
                        className="mt-0.5 px-1.5 py-0.5 rounded bg-[#F3E5CA] hover:bg-[#EBD39D] border border-[#D4B98A] text-[#6F3E13] font-mono text-[10.5px] font-bold shrink-0 cursor-pointer"
                      >
                        [{fn.number}]
                      </button>
                      <textarea
                        ref={(el) => {
                          footnoteInputRefs.current[fn.id] = el;
                        }}
                        readOnly={readOnly}
                        rows={2}
                        value={fn.note}
                        onFocus={() => setFocusedFootnoteId(fn.id)}
                        onChange={(e) => updateFootnoteNote(fn, e.target.value)}
                        placeholder="اكتب التخريج أو التوثيق أو الحاشية هنا..."
                        style={{ fontFamily: scholarlyFontFamily }}
                        className="flex-1 min-w-0 resize-y bg-transparent text-[14.5px] leading-relaxed text-[#2B2118] placeholder:text-[#A89680] focus:outline-none"
                      />
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => deleteFootnoteNode(fn)}
                          title="حذف هذه الحاشية"
                          className="h-6.5 w-6.5 rounded-lg hover:bg-[#F5E4E1] text-[#9A8872] hover:text-[#8E3535] inline-flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      {slashState.isOpen && editor && (
        <SlashCommandMenu
          editor={editor}
          isOpen={slashState.isOpen}
          filterQuery={slashState.query}
          triggerLength={slashState.triggerLength}
          triggerChar={slashState.triggerChar}
          position={slashState.position}
          onClose={() => setSlashState((s) => ({ ...s, isOpen: false }))}
          onTriggerImageUpload={() => {}}
          onTriggerLinkInsert={insertLinkQuick}
          keyHandlerRef={slashKeyRef}
          paneId={modalPaneId}
        />
      )}
      {wiki.popoverElement}
    </div>
    </EditorWorkspaceContext.Provider>,
    document.body
  );
};

// =========================================================================
// Inline NodeView: Big Square Preview Cards Grid
// =========================================================================

const SURFACE_STYLES: Record<
  SubPaperDeckConfig['surface'],
  { bg: string; hoverBg: string; border: string; fadeFrom: string }
> = {
  ivory: {
    bg: '#FFFEFA',
    hoverBg: '#FCF7EC',
    border: '#CEBB9C',
    fadeFrom: 'from-[#FFFEFA] group-hover/card:from-[#FCF7EC]',
  },
  parchment: {
    bg: '#F8F0E0',
    hoverBg: '#F3E7D2',
    border: '#C6B18F',
    fadeFrom: 'from-[#F8F0E0] group-hover/card:from-[#F3E7D2]',
  },
  soft: {
    bg: 'rgba(250, 244, 232, 0.55)',
    hoverBg: 'rgba(245, 236, 218, 0.85)',
    border: '#D2C0A4',
    fadeFrom: 'from-[#FAF4E8] group-hover/card:from-[#F5ECDA]',
  },
  outline: {
    bg: 'transparent',
    hoverBg: 'rgba(250, 244, 232, 0.45)',
    border: '#C5B08F',
    fadeFrom: 'from-transparent',
  },
};

const SHADOW_STYLES: Record<SubPaperDeckConfig['shadow'], string> = {
  none: 'none',
  subtle: '0 1px 2px rgba(68,46,24,0.06)',
  medium: '0 2px 5px rgba(68,46,24,0.06), 0 8px 20px -12px rgba(68,46,24,0.18)',
  strong: '0 4px 10px rgba(68,46,24,0.09), 0 14px 28px -12px rgba(68,46,24,0.24)',
};

const WIDTH_CLASSES: Record<SubPaperDeckConfig['width'], string> = {
  full: 'w-full',
  wide: 'w-full md:w-[92%] mx-auto',
  medium: 'w-full md:w-[78%] mx-auto',
  compact: 'w-full md:w-[62%] mx-auto',
};

const GAP_PX: Record<SubPaperDeckConfig['gap'], number> = {
  tight: 8,
  normal: 14,
  wide: 22,
};

const PADDING_CLASSES: Record<SubPaperDeckConfig['padding'], string> = {
  compact: 'px-3.5 py-3',
  comfortable: 'px-5 py-4',
  spacious: 'px-6 py-5',
};

const SubPaperDeckSettingsPopover: React.FC<{
  config: SubPaperDeckConfig;
  onChange: (next: SubPaperDeckConfig) => void;
  onClose: () => void;
}> = ({ config, onChange, onClose }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as globalThis.Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);

  const set = <K extends keyof SubPaperDeckConfig>(k: K, v: SubPaperDeckConfig[K]) =>
    onChange({ ...config, [k]: v });

  const pillCls = (active: boolean) =>
    `px-2 py-1 rounded-md text-[10.5px] font-bold border cursor-pointer transition-colors ${
      active
        ? 'bg-[#8A4A1F] text-[#FFFBF4] border-[#8A4A1F]'
        : 'bg-[#FFFDF8] text-[#524234] border-[#D8CBB4] hover:bg-[#EFE5D3]'
    }`;

  const rowCls = 'space-y-1.5';
  const lblCls = 'flex items-center justify-between text-[11px] font-bold text-[#4A3B2C]';
  const valCls = 'font-mono text-[10px] font-bold text-[#8A4A1F]';

  return (
    <div
      ref={ref}
      dir="rtl"
      data-testid="sub-paper-settings-popover"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="absolute left-0 top-full mt-1.5 z-50 w-[330px] max-h-[72vh] overflow-y-auto scholarly-media-scroll rounded-2xl border-[1.5px] border-[#CEBB9C] bg-[#FAF4E8] shadow-[0_18px_42px_rgba(28,20,12,0.22)] p-3.5 space-y-3.5 text-right font-sans"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#DFD2BC] pb-2">
        <div className="inline-flex items-center gap-1.5 text-[12px] font-extrabold text-[#2B2118]">
          <SlidersHorizontal size={13} className="text-[#8A4A1F]" />
          <span>إعدادات مظهر البطاقات</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="إعادة الضبط للافتراضي"
            onClick={() => onChange({ ...DEFAULT_SUB_PAPER_DECK_CONFIG })}
            className="h-6 px-2 rounded-md border border-[#D8CBB4] bg-[#FFFDF8] hover:bg-[#EFE5D3] text-[10px] font-bold text-[#6F3E13] inline-flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw size={10} />
            <span>افتراضي</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-6 w-6 rounded-md hover:bg-[#E7DAC3] text-[#6B5946] inline-flex items-center justify-center cursor-pointer"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Layout */}
      <div className="space-y-2.5">
        <div className={rowCls}>
          <div className={lblCls}>
            <span>عدد الأعمدة</span>
            <span className={valCls}>{config.columns}</span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {([1, 2, 3, 4] as const).map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => set('columns', n)}
                className={pillCls(config.columns === n)}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        <div className={rowCls}>
          <div className={lblCls}>
            <span>عرض المجموعة</span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {(
              [
                ['full', 'كامل'],
                ['wide', 'عريض'],
                ['medium', 'متوسط'],
                ['compact', 'مضغوط'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => set('width', val)}
                className={pillCls(config.width === val)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className={rowCls}>
          <div className={lblCls}>
            <span>المسافة بين البطاقات</span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                ['tight', 'ضيقة'],
                ['normal', 'متوسطة'],
                ['wide', 'واسعة'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => set('gap', val)}
                className={pillCls(config.gap === val)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Sizing */}
      <div className="pt-2.5 border-t border-[#E3D6C0] space-y-2.5">
        <div className={rowCls}>
          <div className={lblCls}>
            <span>الارتفاع الأدنى للبطاقة</span>
            <span className={valCls}>{config.minHeight}px</span>
          </div>
          <input
            type="range"
            min={100}
            max={360}
            step={5}
            value={config.minHeight}
            onChange={(e) => set('minHeight', Number(e.target.value))}
            className="w-full accent-[#8A4A1F] cursor-pointer"
          />
        </div>

        <div className={rowCls}>
          <div className={lblCls}>
            <span>الحشو الداخلي</span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                ['compact', 'مضغوط'],
                ['comfortable', 'متوسط'],
                ['spacious', 'رحب'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => set('padding', val)}
                className={pillCls(config.padding === val)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className={rowCls}>
          <div className={lblCls}>
            <span>استدارة الزوايا</span>
            <span className={valCls}>{config.radius}px</span>
          </div>
          <input
            type="range"
            min={4}
            max={24}
            step={1}
            value={config.radius}
            onChange={(e) => set('radius', Number(e.target.value))}
            className="w-full accent-[#8A4A1F] cursor-pointer"
          />
        </div>
      </div>

      {/* Borders, Accent & Surface */}
      <div className="pt-2.5 border-t border-[#E3D6C0] space-y-2.5">
        <div className={rowCls}>
          <div className={lblCls}>
            <span>سُمك الإطار</span>
            <span className={valCls}>{config.borderWidth}px</span>
          </div>
          <div className="grid grid-cols-5 gap-1">
            {([0, 1, 1.5, 2, 3] as const).map((bw) => (
              <button
                key={bw}
                type="button"
                onClick={() => set('borderWidth', bw)}
                className={pillCls(config.borderWidth === bw)}
              >
                {bw === 0 ? 'بلا' : `${bw}`}
              </button>
            ))}
          </div>
        </div>

        <div className={rowCls}>
          <div className={lblCls}>
            <span>موضع الشريط الملون</span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {(
              [
                ['right', 'يمين'],
                ['top', 'أعلى'],
                ['full', 'كامل'],
                ['none', 'بدون'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => set('accentStyle', val)}
                className={pillCls(config.accentStyle === val)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {(config.accentStyle === 'right' || config.accentStyle === 'top') && (
          <div className={rowCls}>
            <div className={lblCls}>
              <span>سُمك الشريط الملون</span>
              <span className={valCls}>{config.accentThickness}px</span>
            </div>
            <input
              type="range"
              min={2}
              max={8}
              step={1}
              value={config.accentThickness}
              onChange={(e) => set('accentThickness', Number(e.target.value))}
              className="w-full accent-[#8A4A1F] cursor-pointer"
            />
          </div>
        )}

        <div className={rowCls}>
          <div className={lblCls}>
            <span>لون خلفية البطاقة</span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {(
              [
                ['ivory', 'عاجي'],
                ['parchment', 'ورقي'],
                ['soft', 'ناعم'],
                ['outline', 'شفاف'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => set('surface', val)}
                className={pillCls(config.surface === val)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className={rowCls}>
          <div className={lblCls}>
            <span>الظل</span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {(
              [
                ['none', 'بلا'],
                ['subtle', 'خفيف'],
                ['medium', 'متوسط'],
                ['strong', 'بارز'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => set('shadow', val)}
                className={pillCls(config.shadow === val)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Typography & Preview */}
      <div className="pt-2.5 border-t border-[#E3D6C0] space-y-2.5">
        <div className={rowCls}>
          <div className={lblCls}>
            <span>حجم العنوان</span>
            <span className={valCls}>{config.titleSize}px</span>
          </div>
          <input
            type="range"
            min={14}
            max={28}
            step={1}
            value={config.titleSize}
            onChange={(e) => set('titleSize', Number(e.target.value))}
            className="w-full accent-[#8A4A1F] cursor-pointer"
          />
        </div>

        <div className={rowCls}>
          <div className={lblCls}>
            <span>حجم نص المعاينة</span>
            <span className={valCls}>{config.previewSize}px</span>
          </div>
          <input
            type="range"
            min={12}
            max={24}
            step={1}
            value={config.previewSize}
            onChange={(e) => set('previewSize', Number(e.target.value))}
            className="w-full accent-[#8A4A1F] cursor-pointer"
          />
        </div>

        <div className={rowCls}>
          <div className={lblCls}>
            <span>عدد أسطر المعاينة</span>
            <span className={valCls}>
              {config.previewLines === 0 ? 'الكل' : config.previewLines}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={12}
            step={1}
            value={config.previewLines}
            onChange={(e) => set('previewLines', Number(e.target.value))}
            className="w-full accent-[#8A4A1F] cursor-pointer"
          />
        </div>

        <div className={rowCls}>
          <div className={lblCls}>
            <span>تباعد الأسطر</span>
            <span className={valCls}>{config.lineHeight}</span>
          </div>
          <input
            type="range"
            min={1.4}
            max={2.3}
            step={0.05}
            value={config.lineHeight}
            onChange={(e) => set('lineHeight', Number(e.target.value))}
            className="w-full accent-[#8A4A1F] cursor-pointer"
          />
        </div>

        <div className={rowCls}>
          <div className={lblCls}>
            <span>محاذاة العنوان</span>
          </div>
          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => set('titleAlign', 'right')}
              className={pillCls(config.titleAlign === 'right')}
            >
              يمين
            </button>
            <button
              type="button"
              onClick={() => set('titleAlign', 'center')}
              className={pillCls(config.titleAlign === 'center')}
            >
              وسط
            </button>
          </div>
        </div>
      </div>

      {/* Visibility Toggles */}
      <div className="pt-2.5 border-t border-[#E3D6C0] space-y-1.5">
        {(
          [
            ['showHeaderDivider', 'خط فاصل تحت العنوان'],
            ['showFootnoteBadge', 'إظهار شارة عدد الحواشي'],
            ['alwaysShowWordCount', 'إظهار عدد الكلمات دائماً'],
            ['showFade', 'تلاشي ناعم لآخر النص الطويل'],
            ['showOpenHint', 'إظهار تلميح الفتح عند المرور'],
            ['showDeckHeader', 'إظهار رأس المجموعة'],
          ] as const
        ).map(([key, label]) => (
          <label
            key={key}
            className="flex items-center justify-between gap-2 px-1 py-0.5 text-[11px] font-medium text-[#3B2E22] cursor-pointer select-none hover:bg-[#F3E9D7] rounded-md"
          >
            <span>{label}</span>
            <input
              type="checkbox"
              checked={Boolean(config[key])}
              onChange={(e) => set(key, e.target.checked)}
              className="accent-[#8A4A1F] w-3.5 h-3.5 cursor-pointer"
            />
          </label>
        ))}
      </div>
    </div>
  );
};

const SubPaperDeckView: React.FC<any> = ({ node, updateAttributes, editor, deleteNode }) => {
  const editorSettings = useEditorSettings();
  const scholarlyFontFamily = useMemo(
    () =>
      editorSettings.fontFamily
        ? `"${editorSettings.fontFamily}", "Amiri", "Traditional Arabic", serif`
        : `"Amiri", "Traditional Arabic", serif`,
    [editorSettings.fontFamily]
  );
  const isEditable = editor?.isEditable !== false;
  const deckTitle: string = node.attrs?.title || '';
  const items: SubPaperItem[] = useMemo(() => {
    const normalized = normalizeSubPaperItems(node.attrs?.items);
    return normalized.length > 0 ? normalized : createDefaultSubPaperItems(4);
  }, [node.attrs?.items]);
  const config: SubPaperDeckConfig = useMemo(
    () => normalizeSubPaperDeckConfig(node.attrs?.config),
    [node.attrs?.config]
  );

  const [openItemId, setOpenItemId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const handleUpdateItems = useCallback(
    (next: SubPaperItem[]) => {
      updateAttributes({ items: next });
    },
    [updateAttributes]
  );

  const handleUpdateConfig = useCallback(
    (next: SubPaperDeckConfig) => {
      updateAttributes({ config: next });
    },
    [updateAttributes]
  );

  const handleAddButton = () => {
    const created = createSubPaperItem(items.length + 1, `${items.length + 1}`);
    handleUpdateItems([...items, created]);
    setOpenItemId(created.id);
  };

  const gridColsClass =
    items.length === 1 || config.columns === 1
      ? 'grid-cols-1'
      : config.columns === 2
        ? 'grid-cols-1 sm:grid-cols-2'
        : config.columns === 3
          ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
          : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';

  const surfaceMeta = SURFACE_STYLES[config.surface];
  const maxPreviewChars = config.previewLines === 0 ? 1200 : Math.max(160, config.previewLines * 75);

  return (
    <NodeViewWrapper
      as="div"
      data-testid="sub-paper-deck-block"
      data-embed-interactive="true"
      contentEditable={false}
      dir="rtl"
      className={`scholarly-media-block group/deck my-5 select-none space-y-2.5 ${WIDTH_CLASSES[config.width]}`}
    >
      {/* Quiet, Non-Obtrusive Optional Deck Header + Settings Button */}
      <div className="relative flex items-center justify-between gap-2 px-0.5 min-h-[26px]">
        <div className="flex items-center gap-1.5 flex-1 min-w-0">
          {config.showDeckHeader &&
            (isEditable ? (
              <input
                type="text"
                value={deckTitle}
                onChange={(e) => updateAttributes({ title: e.target.value })}
                placeholder="عنوان اختياري للمجموعة..."
                style={{ fontFamily: scholarlyFontFamily }}
                className={`flex-1 min-w-0 bg-transparent text-[14.5px] font-bold text-[#6B5946] placeholder:text-[#B9A791] placeholder:font-normal focus:outline-none transition-opacity ${
                  deckTitle
                    ? 'opacity-100'
                    : 'opacity-45 focus:opacity-100 group-hover/deck:opacity-90'
                }`}
              />
            ) : deckTitle ? (
              <span
                style={{ fontFamily: scholarlyFontFamily }}
                className="text-[14.5px] font-bold text-[#6B5946] truncate"
              >
                {deckTitle}
              </span>
            ) : null)}
        </div>

        {isEditable && (
          <div
            className={`flex items-center gap-1 shrink-0 transition-opacity ${
              settingsOpen
                ? 'opacity-100'
                : config.showDeckHeader
                  ? 'opacity-60 group-hover/deck:opacity-100'
                  : 'opacity-0 group-hover/deck:opacity-100'
            }`}
          >
            <button
              type="button"
              data-testid="sub-paper-settings-btn"
              onClick={(e) => {
                e.stopPropagation();
                setSettingsOpen((v) => !v);
              }}
              title="إعدادات حجم ومظهر البطاقات"
              className={`h-6.5 w-6.5 rounded-lg border inline-flex items-center justify-center cursor-pointer transition-colors ${
                settingsOpen
                  ? 'bg-[#8A4A1F] text-[#FFFBF4] border-[#8A4A1F]'
                  : 'bg-[#F5ECDA]/90 hover:bg-[#ECE0C6] border-[#DFD1B5] text-[#6F3E13]'
              }`}
            >
              <SlidersHorizontal size={11.5} />
            </button>
            <button
              type="button"
              onClick={handleAddButton}
              className="h-6.5 px-2.5 rounded-lg bg-[#F5ECDA]/90 hover:bg-[#ECE0C6] border border-[#DFD1B5] text-[#6F3E13] text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <Plus size={11} />
              <span>إضافة بطاقة</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                deleteNode();
              }}
              title="حذف المجموعة"
              className="h-6.5 w-6.5 rounded-lg hover:bg-[#F5E4E1] text-[#9A8872] hover:text-[#8E3535] inline-flex items-center justify-center cursor-pointer transition-colors"
            >
              <Trash2 size={11} />
            </button>
          </div>
        )}

        {settingsOpen && (
          <SubPaperDeckSettingsPopover
            config={config}
            onChange={handleUpdateConfig}
            onClose={() => setSettingsOpen(false)}
          />
        )}
      </div>

      {/* Customizable Scholarly Index Cards Grid */}
      <div className={`grid ${gridColsClass}`} style={{ gap: `${GAP_PX[config.gap]}px` }}>
        {items.map((item) => {
          const wc = countSubPaperWords(item.content);
          const fnCount = countSubPaperFootnotes(item.content);
          const preview = getSubPaperPreviewText(item.content, maxPreviewChars);
          const color = item.color || '#8A4A1F';

          const baseBorderColor =
            config.accentStyle === 'full' ? color : surfaceMeta.border;
          const cardStyle: React.CSSProperties = {
            minHeight: `${config.minHeight}px`,
            borderRadius: `${config.radius}px`,
            backgroundColor: surfaceMeta.bg,
            borderStyle: config.borderWidth > 0 ? 'solid' : 'none',
            borderColor: baseBorderColor,
            borderWidth: `${config.borderWidth}px`,
            boxShadow: SHADOW_STYLES[config.shadow],
          };
          if (config.accentStyle === 'right') {
            cardStyle.borderRightWidth = `${config.accentThickness}px`;
            cardStyle.borderRightColor = color;
          } else if (config.accentStyle === 'top') {
            cardStyle.borderTopWidth = `${config.accentThickness}px`;
            cardStyle.borderTopColor = color;
          }

          return (
            <div
              key={item.id}
              draggable={isEditable}
              onDragStart={(e) => {
                e.stopPropagation();
                setDragId(item.id);
              }}
              onDragOver={(e) => {
                if (!dragId || dragId === item.id) return;
                e.preventDefault();
                e.stopPropagation();
              }}
              onDrop={(e) => {
                if (!dragId || dragId === item.id) return;
                e.preventDefault();
                e.stopPropagation();
                handleUpdateItems(reorderSubPaperItems(items, dragId, item.id));
                setDragId(null);
              }}
              onDragEnd={() => setDragId(null)}
              style={cardStyle}
              className={`group/card relative flex flex-col transition-all duration-150 hover:-translate-y-0.5 overflow-hidden ${
                dragId === item.id ? 'opacity-45' : ''
              }`}
            >
              <button
                type="button"
                data-testid={`sub-paper-btn-${item.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenItemId(item.id);
                }}
                className={`flex-1 flex flex-col text-right cursor-pointer w-full h-full ${PADDING_CLASSES[config.padding]}`}
              >
                {/* Clean Editorial Card Header */}
                <div
                  className={`flex items-start justify-between gap-2 w-full ${
                    config.showHeaderDivider
                      ? 'pb-2 mb-2.5 border-b border-[#E2D4BD]'
                      : 'mb-2'
                  }`}
                >
                  <div
                    className={`flex items-center gap-1.5 min-w-0 flex-1 ${
                      config.titleAlign === 'center' ? 'justify-center' : ''
                    }`}
                  >
                    {isEditable && (
                      <span
                        title="اسحب لإعادة الترتيب"
                        className="text-[#C3B29B] opacity-0 group-hover/card:opacity-100 cursor-grab active:cursor-grabbing transition-opacity shrink-0 -mr-1.5"
                      >
                        <GripVertical size={13} />
                      </span>
                    )}
                    <span
                      style={{
                        fontFamily: scholarlyFontFamily,
                        color,
                        fontSize: `${config.titleSize}px`,
                      }}
                      className="font-bold leading-snug truncate"
                    >
                      {item.title.trim() || '•'}
                    </span>
                  </div>

                  {(config.showFootnoteBadge && fnCount > 0) || wc > 0 ? (
                    <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                      {config.showFootnoteBadge && fnCount > 0 && (
                        <span
                          title={`${fnCount} حاشية`}
                          className="px-1.5 py-0.5 rounded-md bg-[#FAF1DA] border border-[#E7D3A3] text-[#7D4F15] font-mono text-[10px] font-bold inline-flex items-center gap-0.5"
                        >
                          <Bookmark size={9} />
                          {fnCount}
                        </span>
                      )}
                      {wc > 0 && (
                        <span
                          className={`font-mono text-[10px] text-[#9A8872] transition-opacity ${
                            config.alwaysShowWordCount
                              ? 'opacity-85'
                              : 'opacity-0 group-hover/card:opacity-100'
                          }`}
                        >
                          {wc}
                        </span>
                      )}
                    </div>
                  ) : null}
                </div>

                {/* Live Text Preview with Optional Soft Fade + Ellipsis */}
                <div className="relative flex-1 w-full overflow-hidden">
                  {preview.text ? (
                    <>
                      <p
                        className="text-[#3B2F24] whitespace-pre-line break-words overflow-hidden"
                        style={{
                          fontFamily: scholarlyFontFamily,
                          fontSize: `${config.previewSize}px`,
                          lineHeight: config.lineHeight,
                          ...(config.previewLines > 0
                            ? {
                                display: '-webkit-box',
                                WebkitLineClamp: config.previewLines,
                                WebkitBoxOrient: 'vertical' as const,
                              }
                            : {}),
                        }}
                      >
                        {preview.text}
                      </p>
                      {config.showFade && config.previewLines > 0 && preview.truncated && (
                        <div
                          className={`pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t ${surfaceMeta.fadeFrom} to-transparent transition-colors`}
                        />
                      )}
                    </>
                  ) : (
                    <p
                      style={{
                        fontFamily: scholarlyFontFamily,
                        fontSize: `${Math.max(13, config.previewSize - 1)}px`,
                      }}
                      className="italic text-[#B3A28C] leading-relaxed"
                    >
                      انقر للكتابة داخل هذه البطاقة...
                    </p>
                  )}
                </div>

                {/* Whisper-Quiet Footer Cue */}
                {config.showOpenHint && (
                  <div className="mt-2.5 flex items-center justify-between text-[11px] w-full min-h-[15px]">
                    <span className="text-[#9E8C75] opacity-0 group-hover/card:opacity-100 transition-opacity font-medium">
                      {preview.truncated
                        ? 'متابعة القراءة...'
                        : preview.text
                          ? 'فتح للتعديل'
                          : ''}
                    </span>
                    <span
                      className="opacity-0 group-hover/card:opacity-100 transition-opacity inline-flex items-center gap-0.5 font-bold"
                      style={{ color }}
                    >
                      <ChevronLeft size={13} />
                    </span>
                  </div>
                )}
              </button>
            </div>
          );
        })}
      </div>

      {/* Floating Sub-Paper Modal */}
      {openItemId && (
        <SubPaperModalEditor
          deckTitle={deckTitle}
          items={items}
          activeId={openItemId}
          readOnly={!isEditable}
          onSelectItem={setOpenItemId}
          onUpdateItems={handleUpdateItems}
          onClose={() => setOpenItemId(null)}
        />
      )}
    </NodeViewWrapper>
  );
};

// =========================================================================
// TipTap Node Extension Definition
// =========================================================================

export const SubPaperDeck = Node.create({
  name: 'subPaperDeck',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      title: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-deck-title') || '',
        renderHTML: (attrs) => (attrs.title ? { 'data-deck-title': attrs.title } : {}),
      },
      items: {
        default: null,
        parseHTML: (el) => {
          const raw = el.getAttribute('data-deck-items');
          if (!raw) return null;
          try {
            return normalizeSubPaperItems(JSON.parse(raw));
          } catch {
            return null;
          }
        },
        renderHTML: (attrs) =>
          Array.isArray(attrs.items) ? { 'data-deck-items': JSON.stringify(attrs.items) } : {},
      },
      config: {
        default: null,
        parseHTML: (el) => {
          const raw = el.getAttribute('data-deck-config');
          if (!raw) return null;
          try {
            return normalizeSubPaperDeckConfig(JSON.parse(raw));
          } catch {
            return null;
          }
        },
        renderHTML: (attrs) =>
          attrs.config ? { 'data-deck-config': JSON.stringify(attrs.config) } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-sub-paper-deck="true"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-sub-paper-deck': 'true' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(SubPaperDeckView, {
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null;
        if (!target) return false;
        return Boolean(
          target.closest('button, input, textarea, [data-embed-interactive="true"], [role="dialog"]')
        );
      },
    });
  },
});
