import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import {
  ChevronDown,
  ChevronLeft,
  Columns2,
  ExternalLink,
  Layers,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import { useEditorWorkspace, masalaQuickPeekCache } from './EditorWorkspaceContext';
import { useEditorSettings } from './EditorSettingsContext';
import { vaultService } from '../../services/vaultService';
import { Masala } from '../../types';
import {
  canDescendTransclusion,
  makeTransclusionCycleKey,
  sliceSectionNodes,
} from '../../utils/sectionTransclusionHelpers';

const TransclusionStackContext = createContext<string[]>([]);

function renderInlineNodes(nodes: any[] | undefined, onOpenMasala?: (id: string) => void): React.ReactNode {
  if (!Array.isArray(nodes) || nodes.length === 0) return null;
  return nodes.map((n, idx) => {
    if (!n) return null;
    if (n.type === 'hardBreak') return <br key={idx} />;
    if (n.type === 'footnote') {
      return (
        <sup
          key={idx}
          title={String(n.attrs?.note || '')}
          className="px-1 py-0.2 mx-0.5 rounded bg-amber-100/90 text-amber-800 text-[0.75em] font-bold"
        >
          [{n.attrs?.note ? 'حاشية' : '*'}]
        </sup>
      );
    }
    if (n.type === 'masalaLink') {
      const mId = String(n.attrs?.masalaId || '');
      const ttl = String(n.attrs?.title || 'مسألة');
      return (
        <button
          key={idx}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (mId && onOpenMasala) onOpenMasala(mId);
          }}
          className="inline-flex items-center px-1.5 py-0.2 mx-0.5 rounded bg-teal-50 border border-teal-200 text-teal-800 font-semibold text-[0.9em] hover:bg-teal-100 cursor-pointer"
        >
          {ttl}
        </button>
      );
    }
    if (n.type === 'dateChip') {
      return (
        <span
          key={idx}
          className="inline-flex items-center px-1.5 py-0.2 mx-0.5 rounded bg-teal-50 text-teal-800 text-[0.86em] font-semibold"
        >
          📅 {String(n.attrs?.label || n.attrs?.isoDate || '')}
        </span>
      );
    }
    if (typeof n.text === 'string') {
      let el: React.ReactNode = n.text;
      if (Array.isArray(n.marks)) {
        for (const mk of n.marks) {
          if (!mk) continue;
          if (mk.type === 'bold') el = <strong>{el}</strong>;
          else if (mk.type === 'italic') el = <em>{el}</em>;
          else if (mk.type === 'underline') el = <u>{el}</u>;
          else if (mk.type === 'strike') el = <s>{el}</s>;
          else if (mk.type === 'code') el = <code className="px-1 bg-stone-100 rounded text-[0.9em]">{el}</code>;
          else if (mk.type === 'highlight') {
            el = (
              <mark
                style={{ backgroundColor: mk.attrs?.color || '#FEF08A' }}
                className="px-0.5 rounded-xs"
              >
                {el}
              </mark>
            );
          } else if (mk.type === 'textStyle' && mk.attrs?.color) {
            el = <span style={{ color: mk.attrs.color }}>{el}</span>;
          } else if (mk.type === 'link' && mk.attrs?.href) {
            const rawHref = String(mk.attrs.href).trim();
            const isSafe = /^(https?:|\/|#)/i.test(rawHref);
            el = isSafe ? (
              <a
                href={rawHref}
                target="_blank"
                rel="noopener noreferrer"
                className="text-amber-800 underline"
              >
                {el}
              </a>
            ) : (
              el
            );
          }
        }
      }
      return <React.Fragment key={idx}>{el}</React.Fragment>;
    }
    if (Array.isArray(n.content)) {
      return <React.Fragment key={idx}>{renderInlineNodes(n.content, onOpenMasala)}</React.Fragment>;
    }
    return null;
  });
}

const TranscludedBlockView: React.FC<{
  node: any;
  onOpenMasala?: (id: string) => void;
}> = ({ node, onOpenMasala }) => {
  if (!node) return null;
  switch (node.type) {
    case 'paragraph': {
      const txt = renderInlineNodes(node.content, onOpenMasala);
      return <p className="leading-relaxed text-stone-800 my-1.5 min-h-[1em]">{txt || '\u00A0'}</p>;
    }
    case 'heading': {
      const lv = Math.min(6, Math.max(1, Number(node.attrs?.level) || 2));
      const sizeCls =
        lv === 1 ? 'text-lg font-extrabold' : lv === 2 ? 'text-base font-bold' : 'text-[15px] font-bold';
      return (
        <div className={`${sizeCls} text-amber-950 mt-2.5 mb-1`}>
          {renderInlineNodes(node.content, onOpenMasala)}
        </div>
      );
    }
    case 'blockquote':
      return (
        <blockquote className="border-r-2 border-stone-300 pr-3 my-2 text-stone-700">
          {Array.isArray(node.content) &&
            node.content.map((c: any, i: number) => (
              <TranscludedBlockView key={i} node={c} onOpenMasala={onOpenMasala} />
            ))}
        </blockquote>
      );
    case 'scholarlyQuote':
      return (
        <div className="border-r-[3px] border-amber-600/80 bg-[#FBF9F2] pr-3 pl-2 py-2 my-2 rounded-lg text-stone-800">
          <div>
            {Array.isArray(node.content) &&
              node.content.map((c: any, i: number) => (
                <TranscludedBlockView key={i} node={c} onOpenMasala={onOpenMasala} />
              ))}
          </div>
          {node.attrs?.source && (
            <div className="text-[11px] font-semibold text-amber-800 mt-1 text-left">
              — {String(node.attrs.source)}
            </div>
          )}
        </div>
      );
    case 'callout': {
      const tp = node.attrs?.type;
      const cls =
        tp === 'alert'
          ? 'bg-rose-50/75 border-rose-500 text-rose-950'
          : tp === 'quote'
            ? 'bg-sky-50/75 border-sky-600 text-sky-950'
            : 'bg-emerald-50/75 border-emerald-600 text-emerald-950';
      return (
        <div className={`border-r-[3px] ${cls} pr-3 pl-2 py-2 my-2 rounded-lg`}>
          {Array.isArray(node.content) &&
            node.content.map((c: any, i: number) => (
              <TranscludedBlockView key={i} node={c} onOpenMasala={onOpenMasala} />
            ))}
        </div>
      );
    }
    case 'quranVerse':
      return (
        <div className="bg-[#FAF7F0] border border-amber-200/80 rounded-lg px-3 py-2 my-2 text-stone-900">
          <div className="font-bold leading-loose">﴿ {String(node.attrs?.text || '')} ﴾</div>
          {node.attrs?.surahName && (
            <div className="text-[11px] text-amber-800 mt-0.5 text-left">
              [{String(node.attrs.surahName)}]
            </div>
          )}
        </div>
      );
    case 'toggle':
    case 'toggleBlock': {
      const children = Array.isArray(node.content) ? node.content : [];
      const firstTitle =
        children[0]?.type === 'toggleTitle'
          ? renderInlineNodes(children[0].content, onOpenMasala)
          : String(node.attrs?.title || 'قائمة مطوية');
      const bodyChild = children.find((c: any) => c?.type === 'toggleBody');
      const bodyNodes = bodyChild?.content || (children[0]?.type === 'toggleTitle' ? children.slice(1) : children);
      return (
        <div className="my-2 border-r-2 border-amber-400/70 pr-3">
          <div className="font-bold text-stone-900 text-sm">▾ {firstTitle}</div>
          <div className="mt-1">
            {Array.isArray(bodyNodes) &&
              bodyNodes.map((c: any, i: number) => (
                <TranscludedBlockView key={i} node={c} onOpenMasala={onOpenMasala} />
              ))}
          </div>
        </div>
      );
    }
    case 'bulletList':
    case 'orderedList':
    case 'taskList': {
      const items = Array.isArray(node.content) ? node.content : [];
      const isOrdered = node.type === 'orderedList';
      const isTask = node.type === 'taskList';
      return (
        <ul className="my-1.5 space-y-1 pr-3">
          {items.map((item: any, idx: number) => (
            <li key={idx} className="flex items-start gap-1.5 text-stone-800">
              <span className="text-amber-700 font-bold shrink-0 mt-0.5">
                {isTask ? (item?.attrs?.checked ? '☑' : '☐') : isOrdered ? `${idx + 1}.` : '•'}
              </span>
              <div className="flex-1 min-w-0">
                {Array.isArray(item?.content) &&
                  item.content.map((c: any, ci: number) => (
                    <TranscludedBlockView key={ci} node={c} onOpenMasala={onOpenMasala} />
                  ))}
              </div>
            </li>
          ))}
        </ul>
      );
    }
    case 'table': {
      const rows = Array.isArray(node.content) ? node.content : [];
      return (
        <div className="overflow-x-auto my-2">
          <table className="w-full border-collapse text-xs">
            <tbody>
              {rows.map((r: any, ri: number) => (
                <tr key={ri} className={ri === 0 ? 'bg-amber-50/70 font-bold' : 'bg-white/80'}>
                  {(r?.content || []).map((cell: any, ci: number) => (
                    <td key={ci} className="border border-stone-200 px-2 py-1 text-right">
                      {Array.isArray(cell?.content) &&
                        cell.content.map((b: any, bi: number) => (
                          <TranscludedBlockView key={bi} node={b} onOpenMasala={onOpenMasala} />
                        ))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case 'divider':
    case 'horizontalRule':
      return <hr className="my-2 border-stone-200" />;
    case 'sectionTransclusion':
      return (
        <EmbeddedNestedTransclusion
          masalaId={String(node.attrs?.masalaId || '')}
          masalaTitle={String(node.attrs?.masalaTitle || '')}
          sectionTitle={String(node.attrs?.sectionTitle || '')}
          targetToggleId={String(node.attrs?.targetToggleId || '')}
        />
      );
    default:
      if (Array.isArray(node.content)) {
        return (
          <div>
            {node.content.map((c: any, i: number) => (
              <TranscludedBlockView key={i} node={c} onOpenMasala={onOpenMasala} />
            ))}
          </div>
        );
      }
      return null;
  }
};

const EmbeddedNestedTransclusion: React.FC<{
  masalaId: string;
  masalaTitle: string;
  sectionTitle: string;
  targetToggleId?: string;
}> = ({ masalaId, masalaTitle, sectionTitle, targetToggleId }) => {
  const stack = useContext(TransclusionStackContext);
  const { masail, onOpenMasala } = useEditorWorkspace();
  const canDescend = canDescendTransclusion(stack, masalaId, targetToggleId || sectionTitle);

  if (!canDescend) {
    return (
      <div className="my-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-1.5">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
        <span>تم إيقاف التضمين الدائري عند: {masalaTitle} ({sectionTitle})</span>
      </div>
    );
  }

  const target = masail.find((m) => m.id === masalaId) || masalaQuickPeekCache.get(masalaId);
  const sliced = target?.content ? sliceSectionNodes(target.content, sectionTitle, targetToggleId) : null;
  const nextStack = [...stack, makeTransclusionCycleKey(masalaId, targetToggleId || sectionTitle)];

  return (
    <TransclusionStackContext.Provider value={nextStack}>
      <div className="my-2 pr-3 border-r-2 border-teal-500/55 bg-[#FAF9F6]/70 rounded-lg p-2.5 text-xs">
        <div className="font-bold text-teal-800 mb-1">
          {masalaTitle} {sliced?.sectionTitle || sectionTitle ? `‹ ${sliced?.sectionTitle || sectionTitle}` : ''}
        </div>
        {sliced?.found ? (
          sliced.nodes.map((n, i) => (
            <TranscludedBlockView key={i} node={n} onOpenMasala={onOpenMasala} />
          ))
        ) : (
          <div className="text-stone-400">اضغط لفتح المصدر...</div>
        )}
      </div>
    </TransclusionStackContext.Provider>
  );
};

const SectionTransclusionView: React.FC<any> = ({ node, updateAttributes, selected }) => {
  const stack = useContext(TransclusionStackContext);
  const editorSettings = useEditorSettings();
  const isReadingMode = Boolean(editorSettings?.__isReadingMode);
  const { currentMasalaId, masail, onOpenMasala, onOpenInSplitView } = useEditorWorkspace();

  const masalaId: string = String(node.attrs?.masalaId || '');
  const fallbackTitle: string = String(node.attrs?.masalaTitle || 'مسألة');
  const sectionTitle: string = String(node.attrs?.sectionTitle || '');
  const targetToggleId: string = String(node.attrs?.targetToggleId || '');
  const collapsed: boolean = Boolean(node.attrs?.collapsed);

  const [fetchedDoc, setFetchedDoc] = useState<Masala | null>(null);
  const [loading, setLoading] = useState(false);

  const liveSummary = useMemo(
    () => masail.find((m) => m.id === masalaId),
    [masail, masalaId]
  );

  const loadIdRef = useRef(0);

  const loadSource = useCallback(
    async (force = false) => {
      if (!masalaId) return;
      const reqId = ++loadIdRef.current;
      if (!force) {
        if (liveSummary && !liveSummary.isSummary && liveSummary.content) {
          setFetchedDoc(liveSummary);
          return;
        }
        const cached = masalaQuickPeekCache.get(masalaId);
        if (cached && cached.content) {
          setFetchedDoc(cached);
          return;
        }
      }
      setLoading(true);
      try {
        const full = await vaultService.getMasala(masalaId);
        if (reqId !== loadIdRef.current) return;
        if (full) {
          masalaQuickPeekCache.set(masalaId, full);
          setFetchedDoc(full);
        }
      } catch {
        // Keep existing fallback
      } finally {
        if (reqId === loadIdRef.current) {
          setLoading(false);
        }
      }
    },
    [masalaId, liveSummary]
  );

  useEffect(() => {
    return () => {
      loadIdRef.current += 1;
    };
  }, []);

  useEffect(() => {
    void loadSource(false);
  }, [loadSource]);

  // Real-time live sync whenever source Masala is edited/saved in another pane or tab
  useEffect(() => {
    const onLiveSaved = (ev: Event) => {
      const saved = (ev as CustomEvent<{ masala?: Masala }>).detail?.masala;
      if (saved && saved.id === masalaId && saved.content) {
        masalaQuickPeekCache.set(masalaId, saved);
        setFetchedDoc(saved);
      }
    };
    window.addEventListener('jami-masala-saved', onLiveSaved);
    return () => window.removeEventListener('jami-masala-saved', onLiveSaved);
  }, [masalaId]);

  const effectiveSource =
    (liveSummary && !liveSummary.isSummary && liveSummary.content ? liveSummary : fetchedDoc) || liveSummary;
  const displayMasalaTitle = effectiveSource?.title || fallbackTitle;
  const isUnavailable = Boolean(liveSummary && (liveSummary.isDeleted || liveSummary.isArchived));

  // Cycle protection including the host document itself
  const rootStack = useMemo(
    () => (stack.length === 0 && currentMasalaId ? [makeTransclusionCycleKey(currentMasalaId, '')] : stack),
    [stack, currentMasalaId]
  );
  const cycleKeyTarget = targetToggleId || sectionTitle;
  const selfLoop =
    masalaId === currentMasalaId && normalizeTitleSafe(cycleKeyTarget) === '';
  const cycleAllowed = !selfLoop && canDescendTransclusion(rootStack, masalaId, cycleKeyTarget);

  const sliced = useMemo(() => {
    if (!effectiveSource?.content || !cycleAllowed) return null;
    return sliceSectionNodes(effectiveSource.content, sectionTitle, targetToggleId);
  }, [effectiveSource?.content, sectionTitle, targetToggleId, cycleAllowed]);

  const liveSectionDisplayTitle = sliced?.found && sliced.sectionTitle ? sliced.sectionTitle : sectionTitle;

  const handleOpenSource = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!masalaId || !onOpenMasala) return;
    if (liveSectionDisplayTitle) {
      (window as any).__aljamiPendingMatchJump = {
        masalaId,
        query: liveSectionDisplayTitle,
        ts: Date.now(),
      };
      window.dispatchEvent(
        new CustomEvent('jami-jump-to-match', { detail: { masalaId, query: liveSectionDisplayTitle } })
      );
    }
    onOpenMasala(masalaId);
  };

  const nextStack = useMemo(
    () => [...rootStack, makeTransclusionCycleKey(masalaId, cycleKeyTarget)],
    [rootStack, masalaId, cycleKeyTarget]
  );

  return (
    <NodeViewWrapper
      as="div"
      contentEditable={false}
      dir="rtl"
      data-testid="section-transclusion-card"
      data-masala-id={masalaId}
      data-section-title={liveSectionDisplayTitle}
      className={`group my-3 rounded-xl border border-stone-200/65 border-r-[2.5px] border-r-teal-700/50 bg-[#FAF9F6]/65 overflow-hidden select-text transition-colors ${
        selected ? 'ring-1 ring-teal-500/45 bg-[#F4F8F7]/80' : ''
      }`}
    >
      {/* Calm Lightweight Source Ribbon */}
      <div
        contentEditable={false}
        className="px-3.5 py-1.5 border-b border-stone-200/45 flex items-center justify-between gap-2 select-none"
      >
        <button
          type="button"
          onClick={() => updateAttributes({ collapsed: !collapsed })}
          className="flex items-center gap-1.5 min-w-0 text-right cursor-pointer"
        >
          {collapsed ? (
            <ChevronLeft className="w-3.5 h-3.5 text-stone-400 shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-stone-400 shrink-0" />
          )}
          <Layers className="w-3 h-3 text-teal-700/80 shrink-0" />
          <span className="text-[11.5px] font-bold text-teal-900 truncate">{displayMasalaTitle}</span>
          {liveSectionDisplayTitle && (
            <>
              <span className="text-stone-300 text-xs shrink-0">‹</span>
              <span className="text-[11.5px] font-semibold text-stone-600 truncate">
                {liveSectionDisplayTitle}
              </span>
            </>
          )}
        </button>

        <div
          className={`flex items-center gap-1 shrink-0 transition-opacity ${
            isReadingMode ? 'opacity-65 hover:opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {!isReadingMode && (
            <button
              type="button"
              onClick={() => void loadSource(true)}
              title="تحديث من المصدر"
              className="p-1 rounded hover:bg-stone-200/60 text-stone-400 hover:text-stone-700 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            </button>
          )}
          {onOpenInSplitView && masalaId && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenInSplitView(masalaId);
              }}
              title="فتح المصدر في عرض منقسم"
              className="p-1 rounded hover:bg-amber-100/70 text-stone-400 hover:text-amber-800 cursor-pointer"
            >
              <Columns2 className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            onClick={handleOpenSource}
            title="الانتقال إلى الموضع في المسألة المصدر"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/80 border border-stone-200/80 hover:border-teal-400 hover:text-teal-800 text-stone-600 text-[10.5px] font-bold cursor-pointer"
          >
            <span>فتح</span>
            <ExternalLink className="w-2.5 h-2.5" />
          </button>
        </div>
      </div>

      {/* Synced Body */}
      {!collapsed && (
        <div className="px-4 py-2.5 text-[0.94em]">
          {isUnavailable ? (
            <div className="text-xs text-stone-500 py-1">
              المسألة المصدر مؤرشفة أو محذوفة حالياً.
            </div>
          ) : !cycleAllowed ? (
            <div className="flex items-center gap-1.5 text-xs text-amber-800 bg-amber-50/80 border border-amber-200/80 rounded-lg px-3 py-2">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>تم إيقاف التضمين الدائري المتكرر لحماية المستند.</span>
            </div>
          ) : loading && !sliced ? (
            <div className="text-xs text-stone-400 py-1">جارٍ تحميل القسم المضمّن...</div>
          ) : sliced?.found ? (
            <TransclusionStackContext.Provider value={nextStack}>
              <div className="space-y-1">
                {sliced.nodes.map((n, idx) => (
                  <TranscludedBlockView key={idx} node={n} onOpenMasala={onOpenMasala} />
                ))}
              </div>
            </TransclusionStackContext.Provider>
          ) : (
            <div className="text-xs text-stone-500 py-1">
              {sectionTitle
                ? `تعذر العثور على القسم «${sectionTitle}» في «${displayMasalaTitle}».`
                : 'المسألة المصدر فارغة.'}
            </div>
          )}
        </div>
      )}
    </NodeViewWrapper>
  );
};

function normalizeTitleSafe(s: string): string {
  return (s || '').trim();
}

export const SectionTransclusion = Node.create({
  name: 'sectionTransclusion',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      masalaId: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-masala-id') || '',
        renderHTML: (attrs) => ({ 'data-masala-id': attrs.masalaId || '' }),
      },
      masalaTitle: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-masala-title') || '',
        renderHTML: (attrs) => ({ 'data-masala-title': attrs.masalaTitle || '' }),
      },
      sectionTitle: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-section-title') || '',
        renderHTML: (attrs) => ({ 'data-section-title': attrs.sectionTitle || '' }),
      },
      targetToggleId: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-target-toggle-id') || '',
        renderHTML: (attrs) =>
          attrs.targetToggleId ? { 'data-target-toggle-id': attrs.targetToggleId } : {},
      },
      collapsed: {
        default: false,
        parseHTML: (el) => el.getAttribute('data-collapsed') === 'true',
        renderHTML: (attrs) => (attrs.collapsed ? { 'data-collapsed': 'true' } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-section-transclusion]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const title = node.attrs.masalaTitle || 'مسألة';
    const sec = node.attrs.sectionTitle ? `#${node.attrs.sectionTitle}` : '';
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-section-transclusion': 'true' }),
      `![[${title}${sec}]]`,
    ];
  },

  renderText({ node }) {
    const title = node.attrs.masalaTitle || 'مسألة';
    const sec = node.attrs.sectionTitle ? `#${node.attrs.sectionTitle}` : '';
    return `![[${title}${sec}]]`;
  },

  addNodeView() {
    return ReactNodeViewRenderer(SectionTransclusionView);
  },
});
