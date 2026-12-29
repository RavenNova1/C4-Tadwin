import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Link2,
  Folder as FolderIcon,
  Search,
  Layers,
  ChevronRight,
  Heading2,
  ChevronDownSquare,
  Pilcrow,
  Quote,
  BookOpen,
  PlaySquare,
  MessageSquareText,
  Timer,
} from 'lucide-react';
import { MasalaLinkCandidate, normalizeArabicForLink } from '../../utils/crossLinkHelpers';
import {
  DocumentSectionSummary,
  DocMatchFingerprints,
  LinkableBlockItem,
} from '../../utils/sectionTransclusionHelpers';

export type WikiTargetPickerTab = 'all' | 'sections' | 'blocks' | 'media';

interface MasalaLinkPopoverProps {
  isOpen: boolean;
  position: { top: number; left: number };
  query: string;
  candidates: MasalaLinkCandidate[];
  selectedIndex: number;
  onSelect: (candidate: MasalaLinkCandidate) => void;
  onHoverIndex: (index: number) => void;
  onClose: () => void;
  isEmbedMode?: boolean;
  sectionQuery?: string;
  activeSectionMasala?: MasalaLinkCandidate | null;
  sections?: DocumentSectionSummary[];
  blocks?: LinkableBlockItem[];
  currentDocFingerprints?: DocMatchFingerprints;
  targetTab?: WikiTargetPickerTab;
  onChangeTargetTab?: (tab: WikiTargetPickerTab) => void;
  loadingSections?: boolean;
  sectionSelectedIndex?: number;
  onHoverSectionIndex?: (index: number) => void;
  onEnterSectionPicker?: (candidate: MasalaLinkCandidate) => void;
  onSelectSection?: (candidate: MasalaLinkCandidate, sectionTitle: string, toggleId?: string) => void;
  onSelectBlockLink?: (candidate: MasalaLinkCandidate, block: LinkableBlockItem) => void;
  onSelectFullLink?: (candidate: MasalaLinkCandidate) => void;
  onBackToMasalas?: () => void;
}

export const MasalaLinkPopover: React.FC<MasalaLinkPopoverProps> = ({
  isOpen,
  position,
  query,
  candidates,
  selectedIndex,
  onSelect,
  onHoverIndex,
  onClose,
  isEmbedMode = false,
  sectionQuery = '',
  activeSectionMasala = null,
  sections = [],
  blocks = [],
  currentDocFingerprints,
  targetTab = 'all',
  onChangeTargetTab,
  loadingSections = false,
  sectionSelectedIndex = 0,
  onHoverSectionIndex,
  onEnterSectionPicker,
  onSelectSection,
  onSelectBlockLink,
  onSelectFullLink,
  onBackToMasalas,
}) => {
  const listRef = useRef<HTMLDivElement>(null);

  const inSectionMode = Boolean(activeSectionMasala);
  const activeIdx = inSectionMode ? sectionSelectedIndex : selectedIndex;
  const mediaBlocksCount = blocks.filter(
    (b) => b.kind === 'mediaCard' || b.kind === 'mediaComment'
  ).length;
  const shownSections =
    !isEmbedMode && (targetTab === 'blocks' || targetTab === 'media') ? [] : sections;
  const shownBlocks =
    isEmbedMode || targetTab === 'sections'
      ? []
      : targetTab === 'media'
        ? blocks.filter((b) => b.kind === 'mediaCard' || b.kind === 'mediaComment')
        : blocks;
  const totalPickerCount = 1 + shownSections.length + shownBlocks.length;

  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(`[data-idx="${activeIdx}"]`);
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [isOpen, activeIdx, inSectionMode]);

  if (!isOpen || typeof document === 'undefined') return null;

  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
  const popoverW = inSectionMode ? 456 : 396;
  const popoverMaxH = inSectionMode ? 400 : 340;

  let left = position.left;
  if (left + popoverW > viewportW - 16) {
    left = Math.max(16, viewportW - popoverW - 16);
  }
  if (left < 16) left = 16;

  let top = position.top;
  if (top + popoverMaxH > viewportH - 16) {
    top = Math.max(16, position.top - popoverMaxH - 28);
  }

  return createPortal(
    <div
      dir="rtl"
      data-testid="masala-link-popover"
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{
        position: 'fixed',
        top: `${top}px`,
        left: `${left}px`,
        width: `${popoverW}px`,
        zIndex: 9999,
      }}
      className="bg-white border border-stone-200/90 rounded-xl shadow-[0_14px_40px_rgba(28,25,23,0.16)] overflow-hidden select-none"
    >
      {/* Compact Header */}
      <div className="px-3 py-2 bg-stone-50/90 border-b border-stone-200/70 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
              {inSectionMode ? (
                <>
                  <button
                    type="button"
                    onClick={onBackToMasalas}
                    className="p-0.5 rounded hover:bg-stone-200/70 text-stone-600 cursor-pointer shrink-0"
                    title="العودة لقائمة المسائل"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  {isEmbedMode ? (
                    <Layers className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                  )}
                  <span className="text-[11.5px] font-bold text-stone-700 truncate">
                    {isEmbedMode
                      ? `تضمين قسم من: ${activeSectionMasala?.title}`
                      : `ربط سطر/قسم من: ${activeSectionMasala?.title}`}
                  </span>
                </>
              ) : (
            <>
              {isEmbedMode ? (
                <Layers className="w-3.5 h-3.5 text-teal-600 shrink-0" />
              ) : (
                <Link2 className="w-3.5 h-3.5 text-teal-600 shrink-0" />
              )}
              <span className="text-[11.5px] font-bold text-stone-700 truncate">
                {isEmbedMode ? 'تضمين قسم حي (![[)' : 'إحالة لمسألة أو سطر ([[)'}
              </span>
            </>
          )}
          {(inSectionMode ? sectionQuery : query).trim() && (
            <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200/70 text-[10.5px] font-semibold truncate max-w-[120px]">
              {inSectionMode ? sectionQuery : query}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 text-[10px] text-stone-400 shrink-0">
          <span>
            {inSectionMode ? `${totalPickerCount} خيار` : `${candidates.length} نتيجة`}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-1 py-0.5 rounded hover:bg-stone-200/70 text-stone-500 font-mono text-[10px]"
            title="إغلاق (Esc)"
          >
            Esc
          </button>
        </div>
      </div>

      {/* Filter Pills for Link Target Mode (Sections vs Exact Lines vs Video Comments) */}
      {inSectionMode && !isEmbedMode && onChangeTargetTab && (
        <div className="px-3 py-1.5 bg-stone-50/60 border-b border-stone-200/60 flex flex-wrap items-center gap-1 text-[10.5px]">
          {(
            [
              { id: 'all', label: `الكل (${sections.length + blocks.length})` },
              ...(mediaBlocksCount > 0
                ? [{ id: 'media' as const, label: `تعليقات وفيديو (${mediaBlocksCount})` }]
                : []),
              { id: 'blocks', label: `الأسطر والفقرات (${blocks.length})` },
              { id: 'sections', label: `الأقسام والعناوين (${sections.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeTargetTab(tab.id)}
              className={`px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer ${
                targetTab === tab.id
                  ? 'bg-teal-700 text-white'
                  : 'text-stone-600 hover:bg-stone-200/70'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {/* Results List */}
      <div ref={listRef} className="max-h-[324px] overflow-y-auto py-1.5 px-1.5 space-y-1">
        {inSectionMode && activeSectionMasala ? (
          loadingSections ? (
            <div className="px-4 py-8 text-center text-xs text-stone-400">
              جارٍ قراءة عناوين وأسطر المسألة...
            </div>
          ) : (
            <>
              {/* Top option: Intro / whole document */}
              <button
                type="button"
                data-idx={0}
                data-testid="masala-section-option-intro"
                onMouseEnter={() => onHoverSectionIndex?.(0)}
                onClick={() => {
                  if (!isEmbedMode && onSelectFullLink) {
                    onSelectFullLink(activeSectionMasala);
                  } else {
                    onSelectSection?.(activeSectionMasala, '');
                  }
                }}
                className={`w-full text-right px-3 py-2 rounded-lg flex items-center justify-between gap-2 transition-colors border cursor-pointer ${
                  sectionSelectedIndex === 0
                    ? 'bg-teal-50/85 border-teal-400/80 text-teal-900'
                    : 'bg-stone-50/60 border-stone-200/70 hover:bg-stone-100/70 text-stone-800'
                }`}
              >
                <span className="text-xs font-bold flex items-center gap-1.5">
                  {isEmbedMode ? (
                    <Layers className="w-3.5 h-3.5 text-teal-600" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5 text-teal-600" />
                  )}
                  <span>
                    {isEmbedMode ? 'تضمين مقدمة المسألة (بداية البحث)' : 'ربط بالمسألة كاملة (أعلى الصفحة)'}
                  </span>
                </span>
                <span className="text-[10.5px] text-stone-500 shrink-0">
                  {isEmbedMode ? 'كامل البداية' : 'رابط عام'}
                </span>
              </button>

              {shownSections.map((sec, sIdx) => {
                const idx = sIdx + 1;
                const isSelected = sectionSelectedIndex === idx;
                const isExactDocMatch = Boolean(
                  currentDocFingerprints &&
                    ((sec.toggleId && currentDocFingerprints.toggleIds.has(sec.toggleId)) ||
                      currentDocFingerprints.normalizedTexts.has(normalizeArabicForLink(sec.title)))
                );
                return (
                  <button
                    key={`${sec.kind}-${sec.index}-${sec.title}`}
                    type="button"
                    data-idx={idx}
                    data-testid={`masala-section-option-${sIdx}`}
                    data-exact-match={isExactDocMatch ? 'true' : 'false'}
                    onMouseEnter={() => onHoverSectionIndex?.(idx)}
                    onClick={() => onSelectSection?.(activeSectionMasala, sec.title, sec.toggleId)}
                    className={`w-full text-right p-2.5 rounded-xl flex flex-col gap-1 transition-colors border cursor-pointer ${
                      isExactDocMatch
                        ? isSelected
                          ? 'bg-emerald-100/80 border-emerald-500 ring-1 ring-emerald-400/50'
                          : 'bg-emerald-50/85 border-emerald-300/85 hover:bg-emerald-100/70'
                        : isSelected
                          ? 'bg-teal-50/85 border-teal-400/85'
                          : 'bg-white border-stone-200/70 hover:bg-stone-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[12.5px] font-bold flex items-center gap-1.5 min-w-0 ${
                          isExactDocMatch
                            ? 'text-emerald-950'
                            : isSelected
                              ? 'text-teal-900'
                              : 'text-stone-900'
                        }`}
                      >
                        {sec.kind === 'toggle' ? (
                          <ChevronDownSquare
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isExactDocMatch ? 'text-emerald-700' : 'text-sky-600'
                            }`}
                          />
                        ) : (
                          <Heading2 className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        )}
                        <span className="truncate">{sec.title}</span>
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {isExactDocMatch && (
                          <span className="px-1.5 py-0.5 rounded-md bg-emerald-700 text-white text-[9.5px] font-bold">
                            مطابق هنا
                          </span>
                        )}
                        <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-stone-100 text-stone-600 font-semibold">
                          {sec.kind === 'toggle' ? 'مطوية' : `عنوان H${sec.level}`}
                        </span>
                      </div>
                    </div>
                    {sec.previewText && (
                      <p className="text-[11.5px] text-stone-600 line-clamp-2 leading-relaxed pr-5">
                        {sec.previewText}
                      </p>
                    )}
                  </button>
                );
              })}

              {shownBlocks.length > 0 && (
                <>
                  <div className="px-2 pt-2 pb-1 text-[11px] font-bold text-stone-500 flex items-center justify-between">
                    <span>الأسطر والفقرات ({shownBlocks.length})</span>
                    {currentDocFingerprints && (
                      <span className="text-[10px] font-medium text-emerald-700">
                        الأسطر المطابقة لمسألتك الحالية ملوّنة بالأخضر
                      </span>
                    )}
                  </div>
                  {shownBlocks.map((blk, bIdx) => {
                    const idx = 1 + shownSections.length + bIdx;
                    const isSelected = sectionSelectedIndex === idx;
                    const isExactDocMatch = Boolean(
                      currentDocFingerprints &&
                        ((blk.toggleId && currentDocFingerprints.toggleIds.has(blk.toggleId)) ||
                          currentDocFingerprints.normalizedTexts.has(
                            normalizeArabicForLink(blk.text)
                          ))
                    );
                    const isMediaComment = blk.kind === 'mediaComment';
                    const isMediaCard = blk.kind === 'mediaCard';
                    const KindIcon =
                      isMediaComment
                        ? MessageSquareText
                        : isMediaCard
                          ? PlaySquare
                          : blk.kind === 'quote'
                            ? Quote
                            : blk.kind === 'verse'
                              ? BookOpen
                              : blk.kind === 'heading'
                                ? Heading2
                                : blk.kind === 'toggle'
                                  ? ChevronDownSquare
                                  : Pilcrow;
                    const kindArabic =
                      isMediaComment
                        ? 'تعليق زمني'
                        : isMediaCard
                          ? 'فيديو / مرجع'
                          : blk.kind === 'toggle'
                            ? 'مطوية'
                            : blk.kind === 'heading'
                              ? 'عنوان'
                              : blk.kind === 'quote'
                                ? 'نقل'
                                : blk.kind === 'verse'
                                  ? 'آية'
                                  : blk.kind === 'listItem'
                                    ? 'عنصر'
                                    : 'فقرة';
                    return (
                      <button
                        key={`blk-${blk.blockIndex}-${blk.commentId || ''}`}
                        type="button"
                        data-idx={idx}
                        data-testid={`masala-block-option-${bIdx}`}
                        data-exact-match={isExactDocMatch ? 'true' : 'false'}
                        onMouseEnter={() => onHoverSectionIndex?.(idx)}
                        onClick={() => onSelectBlockLink?.(activeSectionMasala, blk)}
                        className={`w-full text-right p-2.5 rounded-xl flex flex-col gap-1.5 transition-colors border cursor-pointer ${
                          isExactDocMatch
                            ? isSelected
                              ? 'bg-emerald-100/85 border-emerald-500 ring-1 ring-emerald-400/50'
                              : 'bg-emerald-50/85 border-emerald-300/85 hover:bg-emerald-100/75'
                            : isSelected
                              ? 'bg-amber-50/90 border-amber-400'
                              : isMediaComment
                                ? 'bg-[#FDF9F0] border-[#DFD2BC] hover:bg-[#F7EFE0]'
                                : isMediaCard
                                  ? 'bg-[#FAF4E8] border-[#D8CBB4] hover:bg-[#F2E9D7]'
                                  : 'bg-[#FFFEFC] border-stone-200/75 hover:bg-stone-50/90'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div
                            className={`text-[12.5px] font-semibold leading-relaxed line-clamp-2 flex items-start gap-1.5 min-w-0 ${
                              isExactDocMatch
                                ? 'text-emerald-950'
                                : isSelected
                                  ? 'text-amber-950'
                                  : 'text-stone-800'
                            }`}
                          >
                            <KindIcon
                              className={`w-3.5 h-3.5 mt-1 shrink-0 ${
                                isExactDocMatch
                                  ? 'text-emerald-700'
                                  : isMediaComment
                                    ? 'text-[#8A4A1F]'
                                    : isMediaCard
                                      ? 'text-[#A64444]'
                                      : 'text-amber-700/80'
                              }`}
                            />
                            {isMediaComment && blk.timeLabel && (
                              <span
                                dir="ltr"
                                className="inline-flex items-center gap-0.5 mt-0.5 px-1.5 py-0 rounded border border-[#D5B883] bg-[#F6EBD3] text-[#7B4911] font-mono text-[10px] font-bold shrink-0"
                              >
                                <Timer className="w-2.5 h-2.5" />
                                {blk.timeLabel}
                              </span>
                            )}
                            <span>{blk.text}</span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {isExactDocMatch && (
                              <span className="px-1.5 py-0.5 rounded-md bg-emerald-700 text-white text-[9.5px] font-bold">
                                مطابق هنا
                              </span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold ${
                                isMediaComment
                                  ? 'bg-[#F5EBD6] text-[#7A4416]'
                                  : isMediaCard
                                    ? 'bg-[#F5E4E1] text-[#7C2D2D]'
                                    : 'bg-stone-100 text-stone-600'
                              }`}
                            >
                              {kindArabic}
                            </span>
                          </div>
                        </div>

                        {(blk.bodyPreview || blk.sectionContext || (blk.tags && blk.tags.length > 0)) && (
                          <div className="pr-5 space-y-0.5">
                            {blk.bodyPreview && (
                              <p className="text-[11px] text-stone-600 leading-relaxed line-clamp-2">
                                {blk.bodyPreview}
                              </p>
                            )}
                            <div className="flex flex-wrap items-center gap-1.5">
                              {blk.sectionContext && (
                                <p className="text-[10.5px] font-medium text-stone-400 truncate">
                                  {isMediaComment ? `في فيديو: ${blk.sectionContext}` : `في قسم: ${blk.sectionContext}`}
                                </p>
                              )}
                              {blk.tags &&
                                blk.tags.map((tg) => (
                                  <span
                                    key={tg}
                                    className="px-1 rounded bg-[#EFE7D8] text-[#665441] text-[9.5px] font-bold"
                                  >
                                    #{tg}
                                  </span>
                                ))}
                            </div>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </>
              )}

              {shownSections.length === 0 && shownBlocks.length === 0 && (
                <div className="px-4 py-3 text-center text-[11px] text-stone-400">
                  لا توجد عناوين أو أسطر مطابقة — يمكنك اختيار الخيار العام أعلاه.
                </div>
              )}
            </>
          )
        ) : candidates.length === 0 ? (
          <div className="px-4 py-6 text-center">
            <Search className="w-5 h-5 text-stone-300 mx-auto mb-1.5" />
            <p className="text-[12px] font-semibold text-stone-500">
              لا توجد مسألة مطابقة في الخزانة النشطة
            </p>
            <p className="text-[10.5px] text-stone-400 mt-0.5">
              المسائل المؤرشفة والمحذوفة مستبعدة تلقائياً
            </p>
          </div>
        ) : (
          candidates.map((item, idx) => {
            const isSelected = idx === selectedIndex;
            return (
              <div
                key={item.id}
                data-idx={idx}
                onMouseEnter={() => onHoverIndex(idx)}
                className={`w-full px-3 py-2 flex items-center justify-between gap-2 transition-colors border-r-2 ${
                  isSelected
                    ? 'bg-teal-50/80 border-teal-600'
                    : 'bg-white border-transparent hover:bg-stone-50'
                }`}
              >
                <button
                  type="button"
                  data-testid={`masala-link-option-${item.id}`}
                  onClick={() => onSelect(item)}
                  className="flex-1 min-w-0 text-right flex flex-col gap-1 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[13px] font-bold truncate ${
                        isSelected ? 'text-teal-900' : 'text-stone-800'
                      }`}
                    >
                      {item.title}
                    </span>
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-stone-100 text-stone-600 text-[10px] font-medium shrink-0 max-w-[105px] truncate">
                      <FolderIcon
                        className="w-2.5 h-2.5 shrink-0"
                        style={item.folderColor ? { color: item.folderColor } : undefined}
                      />
                      <span className="truncate">{item.folderName}</span>
                    </span>
                  </div>
                  {item.snippet && (
                    <p className="text-[11px] text-stone-500 line-clamp-1 leading-relaxed">
                      {item.snippet}
                    </p>
                  )}
                </button>

                {onEnterSectionPicker && (
                  <button
                    type="button"
                    data-testid={`masala-pick-section-${item.id}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onEnterSectionPicker(item);
                    }}
                    title={
                      isEmbedMode
                        ? 'تضمين قسم محدد أو مطوية من هذه المسألة'
                        : 'اختيار سطر أو قسم محدد داخل هذه المسألة'
                    }
                    className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-stone-100 hover:bg-teal-100 text-stone-600 hover:text-teal-800 text-[10.5px] font-bold transition-colors cursor-pointer"
                  >
                    <Layers className="w-3 h-3" />
                    <span>{isEmbedMode ? '# قسم' : 'سطر / قسم'}</span>
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>,
    document.body
  );
};
