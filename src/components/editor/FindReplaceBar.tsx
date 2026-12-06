import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Editor } from '@tiptap/react';
import { Search, ChevronUp, ChevronDown, X, Replace, Check } from 'lucide-react';
import { findTextMatchesInProseMirrorDoc, TextMatchRange } from '../../utils/editorHelpers';

interface FindReplaceBarProps {
  editor: Editor | null;
  isOpen: boolean;
  onClose: () => void;
  onGuardedBulkEdit?: (mutator: () => void, label: string) => Promise<void> | void;
}

export const FindReplaceBar: React.FC<FindReplaceBarProps> = ({
  editor,
  isOpen,
  onClose,
  onGuardedBulkEdit,
}) => {
  const [query, setQuery] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [showReplace, setShowReplace] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [matches, setMatches] = useState<TextMatchRange[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // Recompute matches whenever query, options, or document changes
  const refreshMatches = useCallback(() => {
    if (!editor || !query.trim()) {
      setMatches([]);
      setActiveIndex(0);
      return;
    }
    const found = findTextMatchesInProseMirrorDoc(editor.state.doc, query, { caseSensitive });
    setMatches(found);
    setActiveIndex((prev) => (found.length === 0 ? 0 : Math.min(prev, found.length - 1)));
  }, [editor, query, caseSensitive]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 30);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setMatches((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    refreshMatches();
    if (!editor) return;
    const onUpdate = () => refreshMatches();
    editor.on('update', onUpdate);
    return () => {
      editor.off('update', onUpdate);
    };
  }, [isOpen, editor, refreshMatches]);

  // Select and scroll a specific match inside the editor canvas
  const jumpToMatch = useCallback(
    (match: TextMatchRange | undefined) => {
      if (!editor || !match) return;
      try {
        editor.chain().setTextSelection({ from: match.from, to: match.to }).run();
        const coords = editor.view.coordsAtPos(match.from);
        const scrollContainer = editor.view.dom.closest('.overflow-y-auto') as HTMLElement | null;
        if (scrollContainer) {
          const containerRect = scrollContainer.getBoundingClientRect();
          const targetTop =
            coords.top - containerRect.top + scrollContainer.scrollTop - containerRect.height / 2;
          scrollContainer.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
        }
      } catch {
        // Ignore transient selection bounds
      }
    },
    [editor]
  );

  const handleNext = () => {
    if (matches.length === 0) return;
    const nextIdx = (activeIndex + 1) % matches.length;
    setActiveIndex(nextIdx);
    jumpToMatch(matches[nextIdx]);
  };

  const handlePrev = () => {
    if (matches.length === 0) return;
    const prevIdx = (activeIndex - 1 + matches.length) % matches.length;
    setActiveIndex(prevIdx);
    jumpToMatch(matches[prevIdx]);
  };

  // Replace current highlighted occurrence in one undoable step
  const handleReplaceCurrent = () => {
    if (!editor || matches.length === 0) return;
    const target = matches[activeIndex] || matches[0];
    if (!target) return;

    editor
      .chain()
      .focus()
      .insertContentAt({ from: target.from, to: target.to }, replaceText)
      .run();

    setTimeout(() => {
      const updated = findTextMatchesInProseMirrorDoc(editor.state.doc, query, { caseSensitive });
      setMatches(updated);
      if (updated.length > 0) {
        const nextIdx = activeIndex % updated.length;
        setActiveIndex(nextIdx);
        jumpToMatch(updated[nextIdx]);
      } else {
        setActiveIndex(0);
      }
    }, 10);
  };

  // Replace ALL occurrences in reverse order inside ONE atomic transaction (with auto-backup guardrail)
  const handleReplaceAll = () => {
    if (!editor || matches.length === 0) return;
    const count = matches.length;
    const executeReplace = () => {
      const freshMatches = findTextMatchesInProseMirrorDoc(editor.state.doc, query, { caseSensitive });
      if (freshMatches.length === 0) return;
      const tr = editor.state.tr;
      for (let i = freshMatches.length - 1; i >= 0; i--) {
        const m = freshMatches[i];
        tr.insertText(replaceText, m.from, m.to);
      }
      editor.view.dispatch(tr);
      setMatches([]);
      setActiveIndex(0);
    };

    if (onGuardedBulkEdit) {
      void onGuardedBulkEdit(executeReplace, `استبدال الكل (${count} موضع)`);
    } else {
      executeReplace();
    }
  };

  if (!isOpen) return null;

  return (
    <div
      id="editor-find-replace-bar"
      className="bg-[#FAF9F6] border-b border-stone-200/80 px-3.5 md:px-5 py-2 z-20 flex flex-col gap-2 text-xs select-none"
      dir="rtl"
    >
      <div className="flex items-center gap-2 flex-wrap">
        {/* Toggle Replace Drawer */}
        <button
          type="button"
          onClick={() => setShowReplace((p) => !p)}
          title={showReplace ? 'إخفاء الاستبدال' : 'إظهار الاستبدال'}
          className={`h-7 w-7 rounded-lg border flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
            showReplace
              ? 'bg-amber-50 border-amber-300/80 text-amber-950'
              : 'bg-white border-stone-200/90 text-stone-600 hover:bg-stone-100 hover:text-stone-950'
          }`}
        >
          <Replace size={13.5} />
        </button>

        {/* Search Query Input */}
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search size={13.5} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              const val = e.target.value;
              setQuery(val);
              if (editor && val.trim()) {
                const found = findTextMatchesInProseMirrorDoc(editor.state.doc, val, { caseSensitive });
                setMatches(found);
                setActiveIndex(0);
                if (found[0]) jumpToMatch(found[0]);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (e.shiftKey) handlePrev();
                else handleNext();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
                editor?.commands.focus();
              }
            }}
            placeholder="البحث داخل المسألة الحالية..."
            className="w-full h-7 pr-8 pl-3 bg-white border border-stone-200/90 rounded-lg text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-stone-400 focus:ring-2 focus:ring-stone-900/10"
          />
        </div>

        {/* Counter & Navigation */}
        <span className="font-mono text-[11px] font-medium text-stone-500 min-w-[48px] text-center tabular-nums">
          {matches.length > 0 ? `${activeIndex + 1} / ${matches.length}` : '0 / 0'}
        </span>

        <div className="flex items-center gap-0.5 bg-white border border-stone-200/90 rounded-lg p-0.5 h-7">
          <button
            type="button"
            onClick={handlePrev}
            disabled={matches.length === 0}
            title="النتيجة السابقة (Shift+Enter)"
            className="h-6 w-6 flex items-center justify-center text-stone-600 hover:text-stone-950 hover:bg-stone-100 rounded disabled:opacity-35 cursor-pointer"
          >
            <ChevronUp size={13.5} />
          </button>
          <button
            type="button"
            onClick={handleNext}
            disabled={matches.length === 0}
            title="النتيجة التالية (Enter)"
            className="h-6 w-6 flex items-center justify-center text-stone-600 hover:text-stone-950 hover:bg-stone-100 rounded disabled:opacity-35 cursor-pointer"
          >
            <ChevronDown size={13.5} />
          </button>
        </div>

        {/* Case sensitive toggle (helpful for Latin citations) */}
        <button
          type="button"
          onClick={() => setCaseSensitive((p) => !p)}
          title="مطابقة حالة الأحرف اللاتينية"
          className={`h-7 px-2 rounded-lg border font-mono text-[11px] font-semibold transition-colors cursor-pointer ${
            caseSensitive
              ? 'bg-amber-50 border-amber-300/80 text-amber-950'
              : 'bg-white border-stone-200/90 text-stone-500 hover:text-stone-900 hover:bg-stone-100'
          }`}
        >
          Aa
        </button>

        {/* Close */}
        <button
          type="button"
          onClick={() => {
            onClose();
            editor?.commands.focus();
          }}
          title="إغلاق شريط البحث (Esc)"
          className="h-7 w-7 flex items-center justify-center text-stone-400 hover:text-stone-800 hover:bg-stone-200/70 rounded-lg mr-auto cursor-pointer transition-colors"
        >
          <X size={14} />
        </button>
      </div>

      {/* Replace Row */}
      {showReplace && (
        <div className="flex items-center gap-2 flex-wrap pr-9">
          <input
            type="text"
            value={replaceText}
            onChange={(e) => setReplaceText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleReplaceCurrent();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
                editor?.commands.focus();
              }
            }}
            placeholder="استبدال بـ..."
            className="flex-1 min-w-[200px] max-w-sm h-7 px-3 bg-white border border-stone-200/90 rounded-lg text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-stone-400 focus:ring-2 focus:ring-stone-900/10"
          />
          <button
            type="button"
            onClick={handleReplaceCurrent}
            disabled={matches.length === 0}
            className="flex items-center gap-1 h-7 px-3 rounded-lg bg-stone-900 hover:bg-stone-800 text-white font-semibold disabled:opacity-40 transition-colors cursor-pointer"
          >
            <Check size={12.5} />
            <span>استبدال</span>
          </button>
          <button
            type="button"
            onClick={handleReplaceAll}
            disabled={matches.length === 0}
            className="h-7 px-3 rounded-lg bg-white hover:bg-stone-100 text-stone-700 hover:text-stone-950 border border-stone-200/90 font-semibold disabled:opacity-40 transition-colors cursor-pointer"
          >
            استبدال الكل ({matches.length})
          </button>
        </div>
      )}
    </div>
  );
};
