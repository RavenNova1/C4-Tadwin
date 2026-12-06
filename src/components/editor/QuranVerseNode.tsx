import React, { useEffect, useState } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, NodeViewProps } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  CornerDownLeft,
  Loader2,
  Minus,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  QURAN_VERSE_SIZE_PRESETS,
  QuranVerseContextResult,
  QuranVerseSize,
  formatQuranVerseCitation,
  formatQuranVersePlainText,
  getCachedQuranDataset,
  getQuranVerseContext,
  loadQuranDataset,
  normalizeQuranVerseSize,
  stepQuranVerseSize,
  toArabicIndicDigits,
} from '../../utils/quranHelpers';

export interface QuranVerseAttrs {
  surah: number;
  surahName: string;
  ayahStart: number;
  ayahEnd: number;
  text: string;
  withTashkeel: boolean;
  size?: QuranVerseSize;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    quranVerse: {
      insertQuranVerse: (attrs: QuranVerseAttrs) => ReturnType;
    };
  }
}

const QuranVerseNodeView: React.FC<NodeViewProps> = ({
  node,
  selected,
  editor,
  getPos,
  updateAttributes,
  deleteNode,
}) => {
  const [copied, setCopied] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [contextLoading, setContextLoading] = useState(false);
  const [verseContext, setVerseContext] = useState<QuranVerseContextResult | null>(null);
  const [viewPreviewOverride, setViewPreviewOverride] = useState<{
    text: string;
    withTashkeel: boolean;
  } | null>(null);
  const [sizePreviewOverride, setSizePreviewOverride] = useState<QuranVerseSize | null>(null);

  const surah = Number(node.attrs.surah || 1);
  const surahName = String(node.attrs.surahName || '').trim();
  const ayahStart = Number(node.attrs.ayahStart || 1);
  const ayahEnd = Number(node.attrs.ayahEnd || ayahStart);
  const nodeWithTashkeel = node.attrs.withTashkeel !== false;
  const activeSize = sizePreviewOverride ?? normalizeQuranVerseSize(node.attrs.size);
  const sizePreset = QURAN_VERSE_SIZE_PRESETS[activeSize];
  const activeWithTashkeel = viewPreviewOverride
    ? viewPreviewOverride.withTashkeel
    : nodeWithTashkeel;
  const text = String(viewPreviewOverride ? viewPreviewOverride.text : node.attrs.text || '').trim();
  const citation = formatQuranVerseCitation(surahName, ayahStart, ayahEnd);
  const fullPlainText = formatQuranVersePlainText({
    surahName,
    ayahStart,
    ayahEnd,
    text,
  });

  useEffect(() => {
    setViewPreviewOverride(null);
    setSizePreviewOverride(null);
  }, [surah, ayahStart, ayahEnd, node.attrs.text, node.attrs.withTashkeel, node.attrs.size]);

  const loadContextForRange = async (
    sNum: number,
    start: number,
    end: number,
    tashkeel: boolean
  ): Promise<QuranVerseContextResult | null> => {
    const cached = getCachedQuranDataset();
    if (cached) {
      return getQuranVerseContext(cached, sNum, start, end, tashkeel);
    }
    setContextLoading(true);
    try {
      const ds = await loadQuranDataset();
      return getQuranVerseContext(ds, sNum, start, end, tashkeel);
    } catch {
      return null;
    } finally {
      setContextLoading(false);
    }
  };

  useEffect(() => {
    if (!contextOpen) return;
    let cancelled = false;
    void loadContextForRange(surah, ayahStart, ayahEnd, activeWithTashkeel).then((res) => {
      if (!cancelled) setVerseContext(res);
    });
    return () => {
      cancelled = true;
    };
  }, [contextOpen, surah, ayahStart, ayahEnd, activeWithTashkeel]);

  const handleToggleContext = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setContextOpen((prev) => !prev);
  };

  const handleToggleTashkeel = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const nextTashkeel = !activeWithTashkeel;
    const ctx = await loadContextForRange(surah, ayahStart, ayahEnd, nextTashkeel);
    const nextText = ctx?.currentText || text;
    if (editor.isEditable) {
      updateAttributes({
        text: nextText,
        withTashkeel: nextTashkeel,
      });
      setViewPreviewOverride(null);
    } else {
      setViewPreviewOverride({ text: nextText, withTashkeel: nextTashkeel });
    }
    if (contextOpen && ctx) {
      setVerseContext(ctx);
    }
  };

  const handleExpandRange = async (direction: 'prev' | 'next') => {
    if (!editor.isEditable) return;
    const nextStart = direction === 'prev' ? Math.max(1, ayahStart - 1) : ayahStart;
    const nextEnd = direction === 'next' ? ayahEnd + 1 : ayahEnd;
    const ctx = await loadContextForRange(surah, nextStart, nextEnd, activeWithTashkeel);
    if (!ctx) return;
    updateAttributes({
      ayahStart: ctx.ayahStart,
      ayahEnd: ctx.ayahEnd,
      text: ctx.currentText,
      withTashkeel: activeWithTashkeel,
    });
    setVerseContext(ctx);
  };

  const handleCopy = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(fullPlainText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleStepSize = (e: React.MouseEvent, delta: -1 | 1) => {
    e.preventDefault();
    e.stopPropagation();
    const nextSize = stepQuranVerseSize(activeSize, delta);
    if (nextSize === activeSize) return;
    if (editor.isEditable) {
      updateAttributes({ size: nextSize });
      setSizePreviewOverride(null);
    } else {
      setSizePreviewOverride(nextSize);
    }
  };

  const handleInsertParagraphBelow = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!editor.isEditable || typeof getPos !== 'function') return;
    const pos = getPos();
    if (typeof pos !== 'number') return;
    const afterPos = pos + node.nodeSize;
    editor
      .chain()
      .focus()
      .insertContentAt(afterPos, { type: 'paragraph' })
      .setTextSelection(afterPos + 1)
      .run();
  };

  return (
    <NodeViewWrapper
      as="div"
      dir="rtl"
      data-testid="quran-verse-node"
      data-surah={node.attrs.surah}
      data-ayah-start={ayahStart}
      data-ayah-end={ayahEnd}
      data-verse-size={activeSize}
      className={`group relative border transition-colors select-text ${sizePreset.wrapperClass} ${
        selected
          ? 'bg-[#FBF6EB] border-amber-400/90 ring-2 ring-amber-400/25'
          : 'bg-[#FAF7F0] border-amber-200/75 hover:border-amber-300/90'
      }`}
    >
      {/* Discreet floating top-edge hover/selected controls */}
      <div
        contentEditable={false}
        className={`absolute -top-3 left-2.5 z-10 flex items-center gap-0.5 rounded-lg bg-[#FFFEFC]/95 backdrop-blur-xs border border-stone-200/90 px-1 py-0.5 shadow-xs transition-opacity ${
          contextOpen || selected
            ? 'opacity-100'
            : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
        }`}
      >
        <button
          type="button"
          data-testid="quran-size-shrink-btn"
          disabled={activeSize === 'xs'}
          onClick={(e) => handleStepSize(e, -1)}
          title="تصغير بطاقة الآية"
          className="p-1 rounded-md text-stone-600 hover:text-stone-900 hover:bg-stone-100 disabled:opacity-30 cursor-pointer disabled:cursor-default transition-colors"
        >
          <Minus size={11} />
        </button>
        <span
          data-testid="quran-size-label"
          className="px-1 text-[10px] font-semibold text-stone-500 select-none"
          title="حجم عرض الآية"
        >
          {sizePreset.label}
        </span>
        <button
          type="button"
          data-testid="quran-size-expand-btn"
          disabled={activeSize === 'lg'}
          onClick={(e) => handleStepSize(e, 1)}
          title="توسيع وتكبير بطاقة الآية"
          className="p-1 rounded-md text-stone-600 hover:text-stone-900 hover:bg-stone-100 disabled:opacity-30 cursor-pointer disabled:cursor-default transition-colors"
        >
          <Plus size={11} />
        </button>

        <span className="w-px h-3.5 bg-stone-200/90 mx-0.5" />

        <button
          type="button"
          data-testid="quran-context-btn"
          onClick={handleToggleContext}
          title="عرض الآية السابقة والتالية (السياق القرآني)"
          className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10.5px] font-medium cursor-pointer transition-colors ${
            contextOpen
              ? 'bg-amber-100 text-amber-950'
              : 'text-stone-600 hover:text-stone-900 hover:bg-stone-100'
          }`}
        >
          {contextOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
          <span>السياق</span>
        </button>

        <button
          type="button"
          data-testid="quran-tashkeel-toggle"
          onClick={(e) => void handleToggleTashkeel(e)}
          title={activeWithTashkeel ? 'عرض النص بلا تشكيل' : 'عرض النص بالتشكيل العثماني'}
          className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10.5px] font-medium cursor-pointer transition-colors ${
            !activeWithTashkeel
              ? 'bg-teal-50 text-teal-800'
              : 'text-stone-600 hover:text-stone-900 hover:bg-stone-100'
          }`}
        >
          <Sparkles size={10.5} />
          <span>{activeWithTashkeel ? 'بلا تشكيل' : 'بالتشكيل'}</span>
        </button>

        <button
          type="button"
          onClick={handleCopy}
          title="نسخ الآية مع العزو"
          className="flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10.5px] font-medium text-stone-600 hover:text-stone-900 hover:bg-stone-100 cursor-pointer transition-colors"
        >
          {copied ? (
            <>
              <Check size={11} className="text-emerald-600" />
              <span className="text-emerald-700">نُسخت</span>
            </>
          ) : (
            <>
              <Copy size={11} />
              <span>نسخ</span>
            </>
          )}
        </button>

        {editor.isEditable && (
          <>
            <button
              type="button"
              onClick={handleInsertParagraphBelow}
              title="إضافة سطر جديد أسفل الآية"
              className="p-1 rounded-md text-stone-500 hover:text-stone-900 hover:bg-stone-100 cursor-pointer transition-colors"
            >
              <CornerDownLeft size={11.5} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                deleteNode();
              }}
              title="حذف الآية"
              className="p-1 rounded-md text-stone-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer transition-colors"
            >
              <Trash2 size={11.5} />
            </button>
          </>
        )}
      </div>

      {/* Optional Previous Ayah Context Strip */}
      {contextOpen && (
        <div
          contentEditable={false}
          data-testid="quran-context-panel-prev"
          className="mb-2.5 pb-2 border-b border-amber-200/60 text-right"
        >
          {contextLoading && !verseContext ? (
            <div className="flex items-center gap-1.5 text-[11px] text-stone-400 py-1">
              <Loader2 size={12} className="animate-spin" />
              <span>جارٍ تحميل السياق القرآني...</span>
            </div>
          ) : verseContext?.prevAyah ? (
            <div className="rounded-lg bg-[#F5EFE2]/75 px-3 py-2 flex items-start justify-between gap-2">
              <p
                className="text-stone-600 leading-[1.95] text-right m-0 flex-1"
                style={{
                  fontFamily: '"Amiri", "Scheherazade New", "Traditional Arabic", serif',
                  fontSize: '0.96em',
                }}
              >
                <span className="text-[11px] font-sans font-semibold text-amber-800/80 ml-1.5">
                  ﴿{toArabicIndicDigits(verseContext.prevAyah.ayah)}﴾
                </span>
                <span>{verseContext.prevAyah.text}</span>
              </p>
              {editor.isEditable && (
                <button
                  type="button"
                  data-testid="quran-expand-prev-btn"
                  onClick={() => void handleExpandRange('prev')}
                  className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white hover:bg-amber-50 border border-amber-200/80 text-[10.5px] font-semibold text-amber-800 cursor-pointer"
                >
                  <Plus size={10.5} />
                  <span>ضم السابقة</span>
                </button>
              )}
            </div>
          ) : (
            <span className="text-[11px] text-stone-400">بداية السورة الكريمة</span>
          )}
        </div>
      )}

      {/* Quranic Verse Body */}
      <p
        className="text-stone-900 text-right m-0"
        style={{
          fontFamily: '"Amiri", "Scheherazade New", "Traditional Arabic", serif',
          fontSize: sizePreset.fontSizeEm,
          lineHeight: sizePreset.lineHeight,
        }}
      >
        <span className="text-amber-700/90 font-normal select-none ml-1">﴿</span>
        <span>{text}</span>
        <span className="text-amber-700/90 font-normal select-none mr-1">﴾</span>
      </p>

      {/* Optional Next Ayah Context Strip */}
      {contextOpen && verseContext && (
        <div
          contentEditable={false}
          data-testid="quran-context-panel-next"
          className="mt-2 pt-2 border-t border-amber-200/60 text-right"
        >
          {verseContext.nextAyah ? (
            <div className="rounded-lg bg-[#F5EFE2]/75 px-3 py-2 flex items-start justify-between gap-2">
              <p
                className="text-stone-600 leading-[1.95] text-right m-0 flex-1"
                style={{
                  fontFamily: '"Amiri", "Scheherazade New", "Traditional Arabic", serif',
                  fontSize: '0.96em',
                }}
              >
                <span className="text-[11px] font-sans font-semibold text-amber-800/80 ml-1.5">
                  ﴿{toArabicIndicDigits(verseContext.nextAyah.ayah)}﴾
                </span>
                <span>{verseContext.nextAyah.text}</span>
              </p>
              {editor.isEditable && (
                <button
                  type="button"
                  data-testid="quran-expand-next-btn"
                  onClick={() => void handleExpandRange('next')}
                  className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white hover:bg-amber-50 border border-amber-200/80 text-[10.5px] font-semibold text-amber-800 cursor-pointer"
                >
                  <Plus size={10.5} />
                  <span>ضم التالية</span>
                </button>
              )}
            </div>
          ) : (
            <span className="text-[11px] text-stone-400">ختام السورة الكريمة</span>
          )}
        </div>
      )}

      {/* Subtle Surah & Ayah Citation */}
      <div
        contentEditable={false}
        className={`flex items-center justify-end gap-1.5 font-semibold text-amber-800/85 ${sizePreset.citationClass}`}
      >
        <BookOpen size={11} className="text-amber-700/75 shrink-0" />
        <span>{citation}</span>
      </div>
    </NodeViewWrapper>
  );
};

export const QuranVerse = Node.create({
  name: 'quranVerse',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      surah: {
        default: 1,
        parseHTML: (el) => Number(el.getAttribute('data-surah') || 1),
        renderHTML: (attrs) => ({ 'data-surah': String(attrs.surah || 1) }),
      },
      surahName: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-surah-name') || '',
        renderHTML: (attrs) => ({ 'data-surah-name': String(attrs.surahName || '') }),
      },
      ayahStart: {
        default: 1,
        parseHTML: (el) => Number(el.getAttribute('data-ayah-start') || 1),
        renderHTML: (attrs) => ({ 'data-ayah-start': String(attrs.ayahStart || 1) }),
      },
      ayahEnd: {
        default: 1,
        parseHTML: (el) => Number(el.getAttribute('data-ayah-end') || 1),
        renderHTML: (attrs) => ({ 'data-ayah-end': String(attrs.ayahEnd || attrs.ayahStart || 1) }),
      },
      text: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-verse-text') || el.textContent?.trim() || '',
        renderHTML: (attrs) => ({ 'data-verse-text': String(attrs.text || '') }),
      },
      withTashkeel: {
        default: true,
        parseHTML: (el) => el.getAttribute('data-with-tashkeel') !== 'false',
        renderHTML: (attrs) => ({ 'data-with-tashkeel': attrs.withTashkeel === false ? 'false' : 'true' }),
      },
      size: {
        default: 'sm',
        parseHTML: (el) => normalizeQuranVerseSize(el.getAttribute('data-verse-size')),
        renderHTML: (attrs) => ({ 'data-verse-size': normalizeQuranVerseSize(attrs.size) }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="quran-verse"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const fullText = formatQuranVersePlainText({
      surahName: String(node.attrs.surahName || ''),
      ayahStart: Number(node.attrs.ayahStart || 1),
      ayahEnd: Number(node.attrs.ayahEnd || node.attrs.ayahStart || 1),
      text: String(node.attrs.text || ''),
    });
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'quran-verse',
        class: 'quran-verse-block',
      }),
      fullText,
    ];
  },

  addCommands() {
    return {
      insertQuranVerse:
        (attrs: QuranVerseAttrs) =>
        ({ state, tr, dispatch, commands }) => {
          const verseType = state.schema.nodes[this.name];
          const paraType = state.schema.nodes.paragraph;
          if (!verseType) return false;

          const verseAttrs = {
            surah: attrs.surah,
            surahName: attrs.surahName,
            ayahStart: attrs.ayahStart,
            ayahEnd: attrs.ayahEnd || attrs.ayahStart,
            text: attrs.text,
            withTashkeel: attrs.withTashkeel !== false,
            size: normalizeQuranVerseSize(attrs.size),
          };
          const verseNode = verseType.create(verseAttrs);

          // If cursor is currently inside toggleTitle, expand that toggle and insert inside toggleBody
          const { $from } = state.selection;
          for (let d = $from.depth; d >= 1; d -= 1) {
            if ($from.node(d).type.name === 'toggleTitle') {
              const toggleDepth = d - 1;
              if (toggleDepth >= 0 && $from.node(toggleDepth).type.name === 'toggle') {
                const toggleNode = $from.node(toggleDepth);
                const togglePos = $from.before(toggleDepth);
                const titleNode = toggleNode.firstChild;
                const bodyNode = toggleNode.childCount > 1 ? toggleNode.child(1) : null;
                if (titleNode && bodyNode && bodyNode.type.name === 'toggleBody') {
                  if (dispatch) {
                    if (toggleNode.attrs.open === false) {
                      tr.setNodeMarkup(togglePos, undefined, { ...toggleNode.attrs, open: true });
                    }
                    const bodyStart = togglePos + 1 + titleNode.nodeSize;
                    const bodyContentStart = bodyStart + 1;
                    const bodyContentEnd = bodyStart + bodyNode.nodeSize - 1;
                    const onlyEmptyPara =
                      bodyNode.childCount === 1 &&
                      bodyNode.firstChild?.type.name === 'paragraph' &&
                      bodyNode.firstChild.content.size === 0;
                    const nodesToInsert = paraType ? [verseNode, paraType.create()] : [verseNode];
                    const insertPos = onlyEmptyPara ? bodyContentStart : bodyContentEnd;
                    if (onlyEmptyPara) {
                      tr.replaceWith(bodyContentStart, bodyContentEnd, nodesToInsert);
                    } else {
                      tr.insert(bodyContentEnd, nodesToInsert);
                    }
                    const trailingOffset = insertPos + verseNode.nodeSize + 1;
                    try {
                      tr.setSelection(
                        TextSelection.near(tr.doc.resolve(Math.min(trailingOffset, tr.doc.content.size)))
                      );
                    } catch {
                      // Ignore selection fallback
                    }
                    dispatch(tr.scrollIntoView());
                  }
                  return true;
                }
              }
              break;
            }
          }

          return commands.insertContent([
            {
              type: this.name,
              attrs: verseAttrs,
            },
            { type: 'paragraph' },
          ]);
        },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(QuranVerseNodeView);
  },
});
