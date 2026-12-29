import React, { useState, useEffect, useRef } from 'react';
import { Editor } from '@tiptap/react';
import {
  Bookmark,
  Plus,
  Trash2,
  Navigation,
  Pin,
  PinOff,
  X,
  Search,
  Info,
  Maximize2,
  Minimize2,
} from 'lucide-react';

export interface FootnoteItem {
  id: string;
  number: number;
  note: string;
  pos: number;
}

interface FootnotesPanelProps {
  editor: Editor | null;
  isOpen: boolean;
  onToggleOpen: () => void;
  onOpen?: () => void;
  isPinned?: boolean;
  onTogglePinned?: () => void;
  paneId?: string;
}

export const FootnotesPanel: React.FC<FootnotesPanelProps> = ({
  editor,
  isOpen,
  onToggleOpen,
  onOpen,
  isPinned = false,
  onTogglePinned,
  paneId = 'primary',
}) => {
  const [footnotes, setFootnotes] = useState<FootnoteItem[]>([]);
  const [activeFootnoteId, setActiveFootnoteId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isExpandedWide, setIsExpandedWide] = useState(false);
  const noteTextareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  // Scan document for all footnote nodes
  const scanFootnotes = () => {
    if (!editor) {
      setFootnotes([]);
      return;
    }

    const items: FootnoteItem[] = [];
    let count = 0;

    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'footnote') {
        count++;
        items.push({
          id: node.attrs.id || `fn_${pos}`,
          number: count,
          note: node.attrs.note || '',
          pos,
        });
      }
    });

    setFootnotes(items);
  };

  useEffect(() => {
    if (!isOpen) return;

    scanFootnotes();
    if (!editor) return;

    // Refresh when doc mutates (debounced during rapid typing; immediate for programmatic resets)
    let timer: number | null = null;
    const handleTransaction = ({ transaction }: { transaction: { docChanged?: boolean } }) => {
      if (!transaction.docChanged) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        scanFootnotes();
      }, 130);
    };

    editor.on('transaction', handleTransaction);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      editor.off('transaction', handleTransaction);
    };
  }, [editor, isOpen]);

  const focusTextareaEventually = (id: string, attempts = 0) => {
    const textarea = noteTextareaRefs.current[id];
    if (textarea) {
      textarea.focus();
      textarea.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    if (attempts < 10) {
      setTimeout(() => focusTextareaEventually(id, attempts + 1), 35);
    }
  };

  // Listen for custom focus-footnote event dispatched from inline footnote badge or shortcut
  useEffect(() => {
    const openIdempotently = () => {
      if (onOpen) onOpen();
      else if (!isOpen) onToggleOpen();
    };

    const handleCustomFocus = (e: any) => {
      const { id, paneId: eventPaneId } = e.detail || {};
      if (eventPaneId && eventPaneId !== paneId) return;
      if (id) {
        openIdempotently();
        setActiveFootnoteId(id);
        focusTextareaEventually(id);
      }
    };

    const handleOpenFootnotes = (e: any) => {
      const { focusId, paneId: eventPaneId } = e.detail || {};
      if (eventPaneId && eventPaneId !== paneId) return;
      openIdempotently();
      if (focusId) {
        setActiveFootnoteId(focusId);
        focusTextareaEventually(focusId);
      }
    };

    window.addEventListener('jami-focus-footnote', handleCustomFocus);
    window.addEventListener('jami-open-footnotes', handleOpenFootnotes);
    return () => {
      window.removeEventListener('jami-focus-footnote', handleCustomFocus);
      window.removeEventListener('jami-open-footnotes', handleOpenFootnotes);
    };
  }, [isOpen, onToggleOpen, onOpen, paneId]);

  // Update footnote text in TipTap document
  const handleUpdateNoteText = (fnId: string, text: string) => {
    if (!editor || editor.isDestroyed || !editor.isEditable) return;

    let found = false;
    editor.state.doc.descendants((node, pos) => {
      if (!found && node.type.name === 'footnote' && node.attrs.id === fnId) {
        found = true;
        editor.commands.command(({ tr }) => {
          tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            note: text,
          });
          return true;
        });
      }
    });

    // Update local state immediately for snappy typing
    setFootnotes((prev) =>
      prev.map((fn) => (fn.id === fnId ? { ...fn, note: text } : fn))
    );
  };

  // Jump to location in editor text and flash highlight
  const handleJumpToFootnoteInText = (fn: FootnoteItem) => {
    if (!editor) return;

    setActiveFootnoteId(fn.id);

    let targetPos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (targetPos === -1 && node.type.name === 'footnote' && node.attrs.id === fn.id) {
        targetPos = pos;
      }
    });

    if (targetPos !== -1) {
      editor.commands.setTextSelection(targetPos + 1);

      try {
        const domNode = editor.view.nodeDOM(targetPos) as HTMLElement;
        if (domNode) {
          domNode.scrollIntoView({ behavior: 'smooth', block: 'center' });
          domNode.classList.add('ring-4', 'ring-amber-500', 'ring-offset-2', 'bg-amber-300');
          setTimeout(() => {
            domNode.classList.remove('ring-4', 'ring-amber-500', 'ring-offset-2', 'bg-amber-300');
          }, 1800);
        }
      } catch {
        // Fallback smooth scroll
      }
    }
  };

  // Delete footnote
  const handleDeleteFootnote = (fn: FootnoteItem) => {
    if (!editor || editor.isDestroyed || !editor.isEditable) return;

    let targetPos = -1;
    let nodeSize = 1;
    editor.state.doc.descendants((node, pos) => {
      if (targetPos === -1 && node.type.name === 'footnote' && node.attrs.id === fn.id) {
        targetPos = pos;
        nodeSize = node.nodeSize;
      }
    });

    if (targetPos !== -1) {
      editor.commands.deleteRange({ from: targetPos, to: targetPos + nodeSize });
      scanFootnotes();
    }
  };

  // Add new footnote at current cursor
  const handleAddNewFootnoteAtCursor = () => {
    if (!editor || editor.isDestroyed || !editor.isEditable) return;

    const newId = `fn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    editor
      .chain()
      .focus()
      .insertContent({
        type: 'footnote',
        attrs: { id: newId, note: '' },
      })
      .run();

    setActiveFootnoteId(newId);
    focusTextareaEventually(newId);
  };

  if (!isOpen) return null;

  const filteredFootnotes = footnotes.filter((fn) =>
    searchQuery
      ? fn.note.toLowerCase().includes(searchQuery.toLowerCase()) ||
        String(fn.number).includes(searchQuery)
      : true
  );

  return (
    <>
      {/* Dimmed backdrop when floating on mobile/tablet */}
      {!isPinned && (
        <div
          className="fixed inset-0 bg-black/20 z-40 backdrop-enter md:hidden"
          onClick={onToggleOpen}
          aria-hidden="true"
        />
      )}

      <aside
        id="scholarly-footnotes-panel"
        className={
          isPinned
            ? `relative top-0 bottom-auto h-full border-l border-stone-200/90 bg-white shadow-none flex flex-col transition-[width] duration-150 z-10 panel-enter ${
                isExpandedWide ? 'w-96 md:w-[460px]' : 'w-80 md:w-96'
              }`
            : `absolute top-3 bottom-3 left-3 z-40 bg-white border border-stone-200/90 rounded-2xl overflow-hidden shadow-2xl shadow-stone-900/12 flex flex-col transition-[width] duration-150 modal-enter ${
                isExpandedWide ? 'w-96 md:w-[480px]' : 'w-80 md:w-[390px]'
              }`
        }
        style={{ direction: 'rtl' }}
      >
        {/* Panel Header */}
        <div className="px-3.5 py-2.5 border-b border-stone-200/80 bg-[#FAF9F6] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-white border border-stone-200/90 text-amber-700 flex items-center justify-center shrink-0">
              <Bookmark size={14.5} />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold font-serif text-stone-900 flex items-center gap-1.5 leading-tight">
                <span className="truncate">الهوامش والحواشي</span>
                <span className="text-[11px] font-mono font-medium text-stone-500 tabular-nums">
                  ({footnotes.length})
                </span>
              </h2>
              <div className="flex items-center gap-1.5 text-[10.5px] text-stone-500">
                <span className="truncate">توثيق المراجع</span>
                <span dir="ltr" className="font-mono text-[10px] text-stone-400">
                  Ctrl+Alt+F
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* Add Footnote at Cursor */}
            <button
              type="button"
              onClick={handleAddNewFootnoteAtCursor}
              title="إدراج حاشية جديدة عند موضع المؤشر الحالي (اختصار: Ctrl+Alt+F)"
              className="flex items-center gap-1 h-7 px-2.5 bg-stone-900 hover:bg-stone-800 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer active:scale-95"
            >
              <Plus size={12.5} />
              <span>إدراج</span>
            </button>

            {/* Expand/Compact Width */}
            <button
              type="button"
              onClick={() => setIsExpandedWide(!isExpandedWide)}
              title={isExpandedWide ? 'تضييق اللوحة' : 'توسيع اللوحة لمساحة كتابة أكبر'}
              className="p-1.5 text-stone-400 hover:text-stone-800 hover:bg-stone-200/60 rounded-lg transition-colors cursor-pointer"
            >
              {isExpandedWide ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>

            {/* Pin/Unpin */}
            {onTogglePinned && (
              <button
                type="button"
                onClick={onTogglePinned}
                title={isPinned ? 'إلغاء التثبيت كلوحة عائمة' : 'تثبيت اللوحة بجانب المتن'}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  isPinned
                    ? 'text-amber-900 bg-amber-50 ring-1 ring-inset ring-amber-200/80'
                    : 'text-stone-400 hover:text-stone-800 hover:bg-stone-200/60'
                }`}
              >
                {isPinned ? <Pin size={14} /> : <PinOff size={14} />}
              </button>
            )}

            {/* Close */}
            <button
              type="button"
              onClick={onToggleOpen}
              title="إغلاق لوحة الحواشي"
              className="p-1.5 text-stone-400 hover:text-stone-800 hover:bg-stone-200/60 rounded-lg transition-colors cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Search Filter (if > 2 footnotes) */}
        {footnotes.length > 2 && (
          <div className="p-2.5 border-b border-stone-200/75 bg-[#FAF9F6]/60 shrink-0">
            <div className="relative">
              <Search size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث برقم الحاشية أو نص المرجع..."
                className="w-full h-7 pr-8 pl-6 text-xs bg-white border border-stone-200/90 rounded-lg text-stone-800 placeholder:text-stone-400 focus:outline-none focus:border-stone-400"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute left-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Footnotes List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5 custom-scrollbar">
          {footnotes.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-3">
              <div className="w-11 h-11 mx-auto rounded-xl bg-[#FAF9F6] border border-stone-200/90 flex items-center justify-center text-amber-700">
                <Bookmark size={20} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-stone-900">لا توجد حواشٍ مسجلة</h3>
                <p className="text-xs text-stone-500 mt-1 max-w-[240px] mx-auto leading-relaxed">
                  ضع المؤشر في أي موضع بالمتن ثم انقر إدراج حاشية أو اكتب{' '}
                  <code className="bg-stone-100 px-1 py-0.5 rounded text-stone-800 font-mono text-[11px]">
                    /footnote
                  </code>
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddNewFootnoteAtCursor}
                className="inline-flex items-center gap-1.5 h-8 px-3 bg-stone-900 hover:bg-stone-800 text-white rounded-lg text-xs font-semibold transition-colors active:scale-[0.98] cursor-pointer"
              >
                <Plus size={13.5} />
                <span>إدراج حاشية عند المؤشر</span>
              </button>
            </div>
          ) : filteredFootnotes.length === 0 ? (
            <div className="py-8 text-center text-xs text-stone-500">
              لا توجد حواشٍ مطابقة لبحثك &quot;{searchQuery}&quot;
            </div>
          ) : (
            filteredFootnotes.map((fn) => {
              const isActive = activeFootnoteId === fn.id;
              return (
                <div
                  key={fn.id}
                  className={`p-3 rounded-xl border contain-card transition-colors duration-150 ${
                    isActive
                      ? 'border-amber-400/90 bg-amber-50/35 ring-1 ring-amber-200/60'
                      : 'border-stone-200/90 bg-white hover:border-stone-300'
                  }`}
                >
                  {/* Note Card Header */}
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-stone-100">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-[11px] bg-stone-100 text-stone-800 px-1.5 py-0.5 rounded-md border border-stone-200/80 tabular-nums">
                        [{fn.number}]
                      </span>
                      <span className="text-xs font-semibold text-stone-700">
                        حاشية رقم ({fn.number})
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      {/* Jump to reference in document text */}
                      <button
                        type="button"
                        onClick={() => handleJumpToFootnoteInText(fn)}
                        title="انتقال وتحديد موضع الحاشية في المتن"
                        className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-stone-600 hover:text-stone-950 hover:bg-stone-100 rounded-md transition-colors cursor-pointer"
                      >
                        <Navigation size={11.5} className="text-amber-700" />
                        <span className="text-[11px] font-medium">المتن</span>
                      </button>

                      {/* Delete Footnote */}
                      <button
                        type="button"
                        onClick={() => handleDeleteFootnote(fn)}
                        title="حذف هذه الحاشية من المسألة"
                        className="p-1 text-stone-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  {/* Note Content Textarea */}
                  <textarea
                    ref={(el) => {
                      noteTextareaRefs.current[fn.id] = el;
                    }}
                    value={fn.note}
                    onChange={(e) => handleUpdateNoteText(fn.id, e.target.value)}
                    onFocus={() => setActiveFootnoteId(fn.id)}
                    placeholder="اكتب التوثيق (مثال: فتح الباري لابن حجر 2/ 140، المسألة رقم 45)..."
                    rows={isExpandedWide ? 3 : 2}
                    className="w-full p-2 text-xs md:text-sm bg-white border border-stone-200/90 rounded-lg focus:outline-none focus:ring-2 focus:ring-stone-900/10 focus:border-stone-400 font-serif leading-relaxed resize-y text-stone-900 placeholder:text-stone-400"
                  />

                  {/* Footer status */}
                  <div className="flex items-center justify-between pt-1.5 text-[10.5px] text-stone-400">
                    <span className="truncate tabular-nums">
                      {fn.note.trim() ? `${fn.note.trim().split(/\s+/).length} كلمة` : 'بانتظار التوثيق'}
                    </span>
                    <span className="text-stone-500 font-medium">محفوظة تلقائياً</span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Panel Scholarly Footer Hint */}
        <div className="px-3.5 py-2.5 border-t border-stone-200/80 bg-[#FAF9F6] text-[11px] text-stone-500 flex items-start gap-2 shrink-0">
          <Info size={13.5} className="text-stone-400 shrink-0 mt-0.5" />
          <span className="leading-snug">
            تُصدَّر الحواشي تلقائياً أسفل وثيقة HTML المطبوعة وملفات Markdown مع روابط رجوع للمتن.
          </span>
        </div>
      </aside>
    </>
  );
};
