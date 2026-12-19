import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutGrid,
  FileText,
  EyeOff,
  Star,
  ArrowUpLeft,
  ArrowUp,
  BookOpen,
  List,
} from 'lucide-react';
import { Masala, Folder, AppSettings } from '../../types';
import {
  ReadingCardItem,
  ReadingGridFilter,
  buildMasalaReadingCards,
  extractDocumentSectionCards,
  formatArabicReadingTime,
} from '../../utils/readingLayoutHelpers';
import { extractDocumentSections } from '../../utils/sectionTransclusionHelpers';
import { hasPendingExplicitJumpForMasala } from '../../utils/scrollMemoryHelpers';
import { resolveMasailCanvasColor } from '../../utils/settingsHelpers';

export type ReadingViewMode = 'document' | 'grid';

const AR_SHORT_DATE = new Intl.DateTimeFormat('ar-SA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

interface ReadingLayoutProps {
  masala: Masala;
  masail: Masala[];
  folders: Folder[];
  settings?: AppSettings;
  readingWidth: 'compact' | 'centered' | 'wide';
  isFocusMode: boolean;
  onToggleFocusMode: () => void;
  viewMode: ReadingViewMode;
  onChangeViewMode: (mode: ReadingViewMode) => void;
  onSelectMasala?: (id: string) => void;
  onPrefetchMasala?: (id: string, immediate?: boolean) => void;
  onJumpToSection?: (title: string) => void;
  initialScrollTop?: number;
  onScrollPositionChange?: (masalaId: string, scrollTop: number) => void;
  children: React.ReactNode;
}

export const ReadingLayout: React.FC<ReadingLayoutProps> = ({
  masala,
  masail,
  folders,
  settings,
  readingWidth,
  isFocusMode,
  onToggleFocusMode,
  viewMode,
  onChangeViewMode,
  onSelectMasala,
  onPrefetchMasala,
  onJumpToSection,
  initialScrollTop,
  onScrollPositionChange,
  children,
}) => {
  const [gridFilter, setGridFilter] = useState<ReadingGridFilter | 'sections'>('all');
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [readingProgress, setReadingProgress] = useState(0);
  const [isBookTocOpen, setIsBookTocOpen] = useState(false);
  const isFocusModeRef = useRef<boolean>(isFocusMode);
  isFocusModeRef.current = isFocusMode;
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const lastScrolledMasalaIdRef = useRef<string>(masala.id);
  const currentMasalaIdRef = useRef<string>(masala.id);
  currentMasalaIdRef.current = masala.id;
  const masalaIsSummaryRef = useRef<boolean>(Boolean(masala.isSummary));
  masalaIsSummaryRef.current = Boolean(masala.isSummary);
  const isRestoringScrollRef = useRef<boolean>(false);
  const userScrolledSinceSwitchRef = useRef<boolean>(false);
  const restoreGuardTimerRef = useRef<number | null>(null);
  const onScrollPositionChangeRef = useRef(onScrollPositionChange);
  onScrollPositionChangeRef.current = onScrollPositionChange;

  // Restore saved scroll position seamlessly after hydration without overwriting saved position with transient 0s
  useLayoutEffect(() => {
    const isNewMasala = lastScrolledMasalaIdRef.current !== masala.id;
    if (isNewMasala) {
      lastScrolledMasalaIdRef.current = masala.id;
      userScrolledSinceSwitchRef.current = false;
    }

    if (masala.isSummary) {
      isRestoringScrollRef.current = true;
      return;
    }

    if (hasPendingExplicitJumpForMasala(masala.id)) {
      isRestoringScrollRef.current = false;
      return;
    }

    const targetTop = typeof initialScrollTop === 'number' && initialScrollTop > 0 ? initialScrollTop : 0;
    if (isNewMasala || (targetTop > 0 && !userScrolledSinceSwitchRef.current)) {
      const el = scrollContainerRef.current;
      if (restoreGuardTimerRef.current !== null) {
        window.clearTimeout(restoreGuardTimerRef.current);
        restoreGuardTimerRef.current = null;
      }
      isRestoringScrollRef.current = true;
      let settleTimer: number | null = null;
      const applyScroll = () => {
        if (
          !scrollContainerRef.current ||
          currentMasalaIdRef.current !== masala.id ||
          userScrolledSinceSwitchRef.current ||
          hasPendingExplicitJumpForMasala(masala.id)
        ) {
          return;
        }
        scrollContainerRef.current.scrollTop = targetTop;
      };

      if (el) {
        applyScroll();
        if (targetTop > 0) {
          requestAnimationFrame(() => {
            applyScroll();
          });
          settleTimer = window.setTimeout(() => {
            applyScroll();
          }, 90);
        }
      }
      setShowBackToTop(targetTop > 320);
      restoreGuardTimerRef.current = window.setTimeout(() => {
        restoreGuardTimerRef.current = null;
        isRestoringScrollRef.current = false;
      }, targetTop > 0 ? 170 : 60);

      return () => {
        if (settleTimer !== null) window.clearTimeout(settleTimer);
      };
    }
  }, [masala.id, masala.isSummary, initialScrollTop]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    let rafId: number | null = null;
    const markUserInteracted = () => {
      userScrolledSinceSwitchRef.current = true;
      isRestoringScrollRef.current = false;
    };
    const onScroll = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const top = el.scrollTop;
        const shouldShow = top > 320;
        setShowBackToTop((prev) => (prev === shouldShow ? prev : shouldShow));
        if (isFocusModeRef.current) {
          const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
          const pct = maxScroll > 8 ? Math.min(100, Math.max(0, Math.round((top / maxScroll) * 100))) : 100;
          setReadingProgress((prev) => (prev === pct ? prev : pct));
        }
        if (!masalaIsSummaryRef.current && !isRestoringScrollRef.current) {
          onScrollPositionChangeRef.current?.(currentMasalaIdRef.current, top);
        }
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('wheel', markUserInteracted, { passive: true });
    el.addEventListener('touchstart', markUserInteracted, { passive: true });
    el.addEventListener('pointerdown', markUserInteracted, { passive: true });
    onScroll();
    return () => {
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', markUserInteracted);
      el.removeEventListener('touchstart', markUserInteracted);
      el.removeEventListener('pointerdown', markUserInteracted);
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (restoreGuardTimerRef.current !== null) {
        window.clearTimeout(restoreGuardTimerRef.current);
        restoreGuardTimerRef.current = null;
      }
    };
  }, []);

  const handleScrollToTop = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const reduceMotion =
      Boolean(settings?.lowRamMode) ||
      (typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    el.scrollTo({
      top: 0,
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  }, [settings?.lowRamMode]);

  const showRelatedBelow = settings?.showRelatedCardsBelowDocument !== false;

  const sectionCards = useMemo(() => {
    const needForGrid = viewMode === 'grid' && gridFilter === 'sections';
    const needForDocRelated = viewMode === 'document' && !isFocusMode && showRelatedBelow;
    if (!needForGrid && !needForDocRelated) return [];
    return extractDocumentSectionCards(masala.content, 9);
  }, [masala.content, viewMode, gridFilter, isFocusMode, showRelatedBelow]);

  const relatedPreviewCards = useMemo(() => {
    if (viewMode !== 'document' || isFocusMode || !showRelatedBelow) return [];
    const siblingCards = buildMasalaReadingCards(masail, folders, masala.id, 'all', {
      includeCurrent: false,
      limit: 3,
    });
    if (siblingCards.length >= 3) return siblingCards;
    const extraSections = sectionCards.slice(0, 3 - siblingCards.length);
    return [...siblingCards, ...extraSections];
  }, [masail, folders, masala.id, sectionCards, viewMode, isFocusMode, showRelatedBelow]);

  const gridCards = useMemo(() => {
    if (viewMode !== 'grid') return [];
    if (gridFilter === 'sections') return sectionCards;
    return buildMasalaReadingCards(masail, folders, masala.id, gridFilter, {
      includeCurrent: true,
    });
  }, [viewMode, gridFilter, masail, folders, masala.id, sectionCards]);

  const handleCardActivate = (card: ReadingCardItem) => {
    if (card.kind === 'section') {
      onChangeViewMode('document');
      onJumpToSection?.(card.title);
      return;
    }
    if (card.id !== masala.id) {
      onSelectMasala?.(card.id);
    }
    onChangeViewMode('document');
  };

  const containerMaxWidth =
    readingWidth === 'wide'
      ? 'max-w-[1360px] w-full px-1 md:px-4'
      : readingWidth === 'compact'
        ? 'max-w-[740px]'
        : 'max-w-[960px]';

  const customMaxWidthStyle: React.CSSProperties | undefined = settings?.fullWidthEditor
    ? { maxWidth: '100%' }
    : settings?.editorMaxWidth
      ? { maxWidth: `${settings.editorMaxWidth}px` }
      : undefined;

  const bookSections = useMemo(() => {
    if (!isFocusMode || !masala.content) return [];
    return extractDocumentSections(masala.content);
  }, [isFocusMode, masala.content]);

  const bookWordCount = useMemo(() => {
    if (typeof masala.wordCount === 'number' && masala.wordCount > 0) return masala.wordCount;
    const t = (masala.plainText || '').trim();
    return t ? t.split(/\s+/).filter(Boolean).length : 0;
  }, [masala.wordCount, masala.plainText]);

  useEffect(() => {
    if (!isFocusMode) {
      setIsBookTocOpen(false);
      return;
    }
    const el = scrollContainerRef.current;
    if (el) {
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      const pct = maxScroll > 8 ? Math.min(100, Math.max(0, Math.round((el.scrollTop / maxScroll) * 100))) : 100;
      setReadingProgress(pct);
    }
    const onBookKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;
      const container = scrollContainerRef.current;
      if (!container || viewMode !== 'document') return;
      const pageStep = Math.max(240, Math.round(container.clientHeight * 0.82));
      if (e.key === 'PageDown' || (e.key === ' ' && document.activeElement === document.body)) {
        e.preventDefault();
        container.scrollBy({ top: pageStep, behavior: 'smooth' });
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        container.scrollBy({ top: -pageStep, behavior: 'smooth' });
      }
    };
    window.addEventListener('keydown', onBookKeyDown);
    return () => window.removeEventListener('keydown', onBookKeyDown);
  }, [isFocusMode, viewMode]);

  const effectiveBookWidthClass = customMaxWidthStyle ? 'w-full' : containerMaxWidth;
  const effectiveContainerStyle = customMaxWidthStyle;

  return (
    <div className="relative flex-1 flex flex-col overflow-hidden min-w-0">
      {isFocusMode && viewMode === 'document' && (
        <div
          aria-hidden="true"
          data-testid="book-reading-progress"
          className="h-[2.5px] w-full bg-[#EAE2D2]/80 shrink-0 overflow-hidden z-20"
        >
          <div
            className="h-full bg-gradient-to-l from-amber-700 via-amber-600 to-teal-700 transition-[width] duration-150"
            style={{ width: `${readingProgress}%` }}
          />
        </div>
      )}
    <div
      ref={scrollContainerRef}
      data-reading-focus={isFocusMode ? 'true' : 'false'}
      data-reading-view={viewMode}
      style={
        !isFocusMode
          ? { backgroundColor: resolveMasailCanvasColor(settings?.readingCanvasWarmth) }
          : undefined
      }
      className={`reading-layout-root flex-1 overflow-y-auto custom-scrollbar overscroll-contain panel-enter transition-colors duration-200 ${
        isFocusMode
          ? 'bg-[#F3ECE0] px-4 sm:px-8 py-6 md:py-10'
          : 'px-4 pt-2 pb-6'
      }`}
    >
      {/* Minimal Printed-Book Bar (only visible when القراءة المريحة is active) */}
      {isFocusMode && (
        <div
          data-testid="book-reading-bar"
          style={effectiveContainerStyle}
          className={`mx-auto mb-5 flex items-center justify-between gap-3 ${effectiveBookWidthClass}`}
          dir="rtl"
        >
          <div className="flex items-center gap-2 text-xs text-stone-600 min-w-0">
            <BookOpen size={14} className="text-amber-800/80 shrink-0" />
            <span className="truncate font-serif font-semibold text-stone-800">
              {masala.title || 'مسألة قيد القراءة'}
            </span>
            {bookWordCount > 0 && (
              <>
                <span aria-hidden="true" className="text-stone-400">·</span>
                <span className="whitespace-nowrap shrink-0 text-stone-500">
                  {formatArabicReadingTime(bookWordCount)}
                </span>
              </>
            )}
            <span aria-hidden="true" className="text-stone-400">·</span>
            <span className="whitespace-nowrap shrink-0 font-mono text-[11px] text-amber-800/80">
              {readingProgress}%
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 relative">
            {viewMode === 'document' && bookSections.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  data-testid="book-toc-btn"
                  onClick={() => setIsBookTocOpen((p) => !p)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#EAE2D2]/85 hover:bg-[#E1D7C2] text-stone-700 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <List size={13} />
                  <span>فهرس المباحث ({bookSections.length})</span>
                </button>
                {isBookTocOpen && (
                  <div
                    data-testid="book-toc-menu"
                    className="absolute left-0 mt-1.5 w-72 max-h-80 overflow-y-auto rounded-xl bg-[#FFFDF8] border border-amber-200/80 shadow-[0_14px_34px_rgba(68,48,22,0.16)] py-1.5 z-30"
                  >
                    {bookSections.map((sec, i) => (
                      <button
                        key={`${sec.kind}-${i}-${sec.title}`}
                        type="button"
                        onClick={() => {
                          setIsBookTocOpen(false);
                          onJumpToSection?.(sec.title);
                        }}
                        className="w-full text-right px-3 py-1.5 text-xs hover:bg-amber-50/90 text-stone-800 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="truncate font-medium" style={{ paddingRight: `${Math.max(0, (sec.level - 1) * 10)}px` }}>
                          {sec.title}
                        </span>
                        <span className="text-[10px] text-stone-400 shrink-0">
                          {sec.kind === 'toggle' ? 'مطوية' : `H${sec.level}`}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() =>
                onChangeViewMode(viewMode === 'document' ? 'grid' : 'document')
              }
              aria-label={viewMode === 'document' ? 'عرض شبكة البطاقات' : 'العودة إلى وضع المستند'}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EAE2D2]/85 hover:bg-[#E1D7C2] text-stone-700 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {viewMode === 'document' ? (
                <>
                  <LayoutGrid size={13} />
                  <span>شبكة البطاقات</span>
                </>
              ) : (
                <>
                  <FileText size={13} />
                  <span>عرض المستند</span>
                </>
              )}
            </button>

            <button
              type="button"
              data-testid="book-reading-exit-btn"
              onClick={onToggleFocusMode}
              aria-label="إنهاء وضع القراءة المريحة"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-800/90 hover:bg-amber-900 text-amber-50 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <EyeOff size={13} />
              <span>العودة للتحرير (Esc)</span>
            </button>
          </div>
        </div>
      )}

      <div
        style={effectiveContainerStyle}
        className={`mx-auto transition-[max-width] duration-200 ${effectiveBookWidthClass}`}
      >
        {viewMode === 'grid' ? (
          /* RESPONSIVE CARDS GRID VIEW (Distraction-Free Minimal Surfaces) */
          <section aria-label="شبكة بطاقات المسائل والأقسام" className="space-y-6 panel-enter" dir="rtl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-stone-200/70">
              <div className="space-y-0.5">
                <h2 className="text-xl font-bold font-serif text-stone-900">
                  شبكة بطاقات القراءة والتصفح
                </h2>
                <p className="text-xs text-stone-500 tabular-nums">
                  {gridCards.length} بطاقة مرتبة للقراءة السريعة بدون حدود مشتتة
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 bg-stone-200/50 rounded-xl overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setGridFilter('all')}
                  aria-pressed={gridFilter === 'all'}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    gridFilter === 'all'
                      ? 'bg-white text-stone-900 shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  جميع المسائل
                </button>
                {masala.folderId && (
                  <button
                    type="button"
                    onClick={() => setGridFilter('folder')}
                    aria-pressed={gridFilter === 'folder'}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      gridFilter === 'folder'
                        ? 'bg-white text-stone-900 shadow-2xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    نفس الباب
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setGridFilter('favorites')}
                  aria-pressed={gridFilter === 'favorites'}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    gridFilter === 'favorites'
                      ? 'bg-white text-stone-900 shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  المثبتة
                </button>
                {sectionCards.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setGridFilter('sections')}
                    aria-pressed={gridFilter === 'sections'}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      gridFilter === 'sections'
                        ? 'bg-white text-stone-900 shadow-2xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    أقسام المسألة ({sectionCards.length})
                  </button>
                )}
              </div>
            </div>

            {gridCards.length === 0 ? (
              <div className="py-16 text-center space-y-2">
                <p className="text-sm font-semibold text-stone-600">
                  لا توجد بطاقات مطابقة لهذا التصنيف حالياً
                </p>
                <button
                  type="button"
                  onClick={() => setGridFilter('all')}
                  className="text-xs font-semibold text-amber-800 hover:text-amber-950 underline cursor-pointer"
                >
                  عرض جميع المسائل
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {gridCards.map((card) => {
                  const isCurrent = card.kind === 'masala' && card.id === masala.id;
                  const formattedDate = card.updatedAt
                    ? AR_SHORT_DATE.format(new Date(card.updatedAt))
                    : null;

                  return (
                    <button
                      key={card.id}
                      type="button"
                      onMouseEnter={() => {
                        if (card.kind === 'masala') onPrefetchMasala?.(card.id, false);
                      }}
                      onPointerDown={() => {
                        if (card.kind === 'masala') onPrefetchMasala?.(card.id, true);
                      }}
                      onClick={() => handleCardActivate(card)}
                      className={`contain-card group text-right rounded-2xl p-5 flex flex-col justify-between gap-3 transition-[background-color,transform,box-shadow] duration-150 hover:-translate-y-0.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600/50 ${
                        isCurrent
                          ? isFocusMode
                            ? 'bg-[#FFFDF8] shadow-[0_2px_10px_rgba(120,53,15,0.08)]'
                            : 'bg-amber-50/55 shadow-[0_2px_10px_rgba(180,83,9,0.07)]'
                          : isFocusMode
                          ? 'bg-[#EFE9DA]/75 hover:bg-[#FFFDF8] hover:shadow-[0_4px_14px_rgba(0,0,0,0.04)]'
                          : 'bg-white/90 hover:bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:shadow-[0_6px_16px_rgba(0,0,0,0.05)]'
                      }`}
                    >
                      <div className="space-y-2 w-full">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-base font-bold font-serif text-stone-900 group-hover:text-amber-900 transition-colors leading-snug line-clamp-2">
                            {card.title}
                          </h3>
                          <span className="shrink-0 flex items-center gap-1 text-stone-300 group-hover:text-amber-700 transition-colors mt-0.5">
                            {card.isFavorite && (
                              <Star size={13} className="fill-amber-500 text-amber-500" />
                            )}
                            <ArrowUpLeft size={14} />
                          </span>
                        </div>

                        <p className="text-xs leading-relaxed text-stone-600 line-clamp-3">
                          {card.excerpt}
                        </p>
                      </div>

                      {/* Clean unboxed typographic metadata (no pill clutter) */}
                      <div className="pt-2 flex items-center gap-1.5 text-[11px] text-stone-500 tabular-nums truncate w-full">
                        {card.folderName && (
                          <>
                            <span className="truncate max-w-[110px] font-medium text-stone-600">
                              {card.folderName}
                            </span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        <span className="whitespace-nowrap">{card.wordCount} كلمة</span>
                        <span aria-hidden="true">·</span>
                        <span className="whitespace-nowrap">
                          {formatArabicReadingTime(card.wordCount)}
                        </span>
                        {formattedDate && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="whitespace-nowrap">{formattedDate}</span>
                          </>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        ) : (
          /* DOCUMENT READING SURFACE + OPTIONAL QUIET RELATED GRID BELOW */
          <>
            {children}

            {!isFocusMode && showRelatedBelow && relatedPreviewCards.length > 0 && (
              <section
                aria-label="بطاقات المبحث والمسائل ذات الصلة"
                className="mt-8 pt-6 border-t border-stone-200/60"
                dir="rtl"
              >
                <div className="flex items-center justify-between gap-3 mb-4">
                  <h3 className="text-sm font-bold font-serif text-stone-700">
                    متابعة القراءة وبطاقات المبحث
                  </h3>
                  <button
                    type="button"
                    onClick={() => onChangeViewMode('grid')}
                    className="flex items-center gap-1 text-xs font-semibold text-amber-800 hover:text-amber-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <LayoutGrid size={13} />
                    <span>عرض كل البطاقات</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                  {relatedPreviewCards.map((card) => (
                    <button
                      key={card.id}
                      type="button"
                      onMouseEnter={() => {
                        if (card.kind === 'masala') onPrefetchMasala?.(card.id, false);
                      }}
                      onPointerDown={() => {
                        if (card.kind === 'masala') onPrefetchMasala?.(card.id, true);
                      }}
                      onClick={() => handleCardActivate(card)}
                      className="contain-card group text-right rounded-xl p-4 bg-white/80 hover:bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:shadow-[0_4px_12px_rgba(0,0,0,0.05)] flex flex-col justify-between gap-2 transition-[background-color,transform,box-shadow] duration-150 hover:-translate-y-0.5 cursor-pointer"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold font-serif text-stone-900 group-hover:text-amber-900 truncate">
                            {card.title}
                          </span>
                          <ArrowUpLeft
                            size={13}
                            className="shrink-0 text-stone-300 group-hover:text-amber-700 transition-colors"
                          />
                        </div>
                        <p className="text-xs text-stone-500 line-clamp-2 leading-relaxed">
                          {card.excerpt}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-stone-400 tabular-nums">
                        {card.folderName && (
                          <>
                            <span className="truncate max-w-[100px]">{card.folderName}</span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        <span>{card.wordCount} كلمة</span>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>

    {/* Compact, non-obstructive Back-to-Top button (appears only when scrolled down >320px) */}
    <button
      id="editor-back-to-top-btn"
      type="button"
      onClick={handleScrollToTop}
      title="العودة إلى أعلى المسألة"
      aria-label="العودة إلى أعلى المسألة"
      aria-hidden={!showBackToTop}
      tabIndex={showBackToTop ? 0 : -1}
      className={`absolute bottom-4 left-4 z-20 w-8 h-8 rounded-lg flex items-center justify-center border border-stone-200/90 bg-white/92 backdrop-blur-xs text-stone-600 hover:text-amber-800 hover:border-amber-300 hover:bg-amber-50/95 shadow-sm transition-[opacity,transform,visibility,color,background-color,border-color] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600/40 ${
        showBackToTop
          ? 'visible opacity-100 translate-y-0 pointer-events-auto'
          : 'invisible opacity-0 translate-y-2 pointer-events-none'
      }`}
    >
      <ArrowUp size={15} />
    </button>
    </div>
  );
};
