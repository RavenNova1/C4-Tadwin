import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Pin,
  PinOff,
  Columns2,
  Layers,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  ArrowRight,
  RotateCcw,
} from 'lucide-react';
import { Masala } from '../../types';
import { OpenTabItem } from '../../utils/tabsSplitHelpers';

interface OpenTabsBarProps {
  tabs: OpenTabItem[];
  activeMasalaId: string | null;
  masail: Masala[];
  canReopenClosedTab?: boolean;
  embedded?: boolean;
  onSelectTab: (masalaId: string) => void;
  onCloseTab: (masalaId: string) => void;
  onCloseOtherTabs: (masalaId: string) => void;
  onTogglePinTab: (masalaId: string) => void;
  onOpenInSplitView: (masalaId: string) => void;
  onReorderTab?: (
    sourceMasalaId: string,
    targetMasalaId: string,
    placement: 'before' | 'after'
  ) => void;
  onMoveTab?: (masalaId: string, delta: -1 | 1) => void;
  onReopenClosedTab?: () => void;
}

export const OpenTabsBar: React.FC<OpenTabsBarProps> = ({
  tabs,
  activeMasalaId,
  masail,
  canReopenClosedTab = false,
  embedded = false,
  onSelectTab,
  onCloseTab,
  onCloseOtherTabs,
  onTogglePinTab,
  onOpenInSplitView,
  onReorderTab,
  onMoveTab,
  onReopenClosedTab,
}) => {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [scrollState, setScrollState] = useState({ canLeft: false, canRight: false });
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    masalaId: string;
    placement: 'before' | 'after';
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    masalaId: string;
    pinned: boolean;
    x: number;
    y: number;
  } | null>(null);

  const updateScrollState = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const nextCanLeft = el.scrollLeft > 2;
    const nextCanRight = maxScroll - el.scrollLeft > 2;
    setScrollState((prev) =>
      prev.canLeft === nextCanLeft && prev.canRight === nextCanRight
        ? prev
        : { canLeft: nextCanLeft, canRight: nextCanRight }
    );
  }, []);

  useEffect(() => {
    updateScrollState();
    const el = scrollerRef.current;
    if (!el) return;
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => updateScrollState());
      ro.observe(el);
    }
    window.addEventListener('resize', updateScrollState);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateScrollState);
    };
  }, [tabs.length, updateScrollState]);

  useEffect(() => {
    if (!activeMasalaId) return;
    const activeEl = tabRefs.current[activeMasalaId];
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const raf = requestAnimationFrame(updateScrollState);
      return () => cancelAnimationFrame(raf);
    }
  }, [activeMasalaId, tabs.length, updateScrollState]);

  useEffect(() => {
    if (!contextMenu) return;
    const dismiss = () => setContextMenu(null);
    window.addEventListener('click', dismiss);
    window.addEventListener('contextmenu', dismiss);
    window.addEventListener('keydown', dismiss);
    return () => {
      window.removeEventListener('click', dismiss);
      window.removeEventListener('contextmenu', dismiss);
      window.removeEventListener('keydown', dismiss);
    };
  }, [contextMenu]);

  if (tabs.length === 0) return null;

  const titleById = new Map<string, string>();
  for (const m of masail) {
    titleById.set(m.id, m.title || 'مسألة بدون عنوان');
  }

  const hasOverflow = scrollState.canLeft || scrollState.canRight;
  const scrollTabsBy = (direction: 'left' | 'right') => {
    const el = scrollerRef.current;
    if (!el) return;
    const step = Math.max(180, Math.round(el.clientWidth * 0.65));
    el.scrollBy({
      left: direction === 'left' ? -step : step,
      behavior: 'smooth',
    });
  };

  const edgeMask =
    scrollState.canLeft && scrollState.canRight
      ? 'linear-gradient(to right, transparent 0px, black 18px, black calc(100% - 18px), transparent 100%)'
      : scrollState.canLeft
        ? 'linear-gradient(to right, transparent 0px, black 18px, black 100%)'
        : scrollState.canRight
          ? 'linear-gradient(to right, black 0px, black calc(100% - 18px), transparent 100%)'
          : undefined;

  return (
    <>
      <div
        dir="ltr"
        data-testid="open-tabs-bar"
        className={
          embedded
            ? 'flex-1 min-w-0 h-full rounded-t-xl bg-[#EAE4D8] border-x border-t border-[#D1C8B6] px-1.5 pt-1 flex items-end gap-1 select-none shadow-[inset_0_1px_0_rgba(255,255,255,0.55)]'
            : 'h-[31px] shrink-0 bg-[#1B1A17] border-b border-stone-300/60 px-2 flex items-end gap-1 select-none z-20'
        }
      >
        {hasOverflow && (
          <button
            type="button"
            data-testid="tabs-scroll-left"
            disabled={!scrollState.canLeft}
            onClick={() => scrollTabsBy('left')}
            title="تمرير التبويبات لليسار"
            aria-label="تمرير التبويبات لليسار"
            className={`${
              embedded
                ? 'h-[24px] w-[22px] mb-[3px] bg-white/75 border-stone-300/80 text-stone-700 hover:bg-white hover:text-stone-950'
                : 'h-[24px] w-[22px] mb-[3px] bg-white/[0.06] border-white/[0.08] text-stone-200 hover:bg-white/[0.14] hover:text-white'
            } shrink-0 inline-flex items-center justify-center rounded-md border disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer`}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
        )}

        <div
          ref={scrollerRef}
          role="tablist"
          aria-label="المسائل المفتوحة"
          onScroll={updateScrollState}
          onWheel={(e) => {
            const el = scrollerRef.current;
            if (!el || el.scrollWidth <= el.clientWidth) return;
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
              el.scrollLeft += e.deltaY;
            }
          }}
          style={
            edgeMask
              ? {
                  WebkitMaskImage: edgeMask,
                  maskImage: edgeMask,
                  scrollPaddingInline: '20px',
                }
              : undefined
          }
          className={`flex-1 min-w-0 h-full px-0.5 flex ${
            embedded ? 'items-end' : 'pt-[4px] items-end'
          } justify-start gap-1 overflow-x-auto overflow-y-hidden no-scrollbar scroll-smooth`}
        >
          {tabs.map((tab, tabIdx) => {
            const isActive = tab.masalaId === activeMasalaId;
            const title = titleById.get(tab.masalaId) || 'مسألة بدون عنوان';
            const isDropBefore =
              dropTarget?.masalaId === tab.masalaId && dropTarget.placement === 'before';
            const isDropAfter =
              dropTarget?.masalaId === tab.masalaId && dropTarget.placement === 'after';

            return (
              <div
                key={tab.masalaId}
                ref={(node) => {
                  tabRefs.current[tab.masalaId] = node;
                }}
                data-testid={`open-tab-${tab.masalaId}`}
                data-tab-index={tabIdx}
                role="tab"
                aria-selected={isActive}
                draggable={tabs.length > 1 && Boolean(onReorderTab)}
                onDragStart={(e) => {
                  if (tabs.length <= 1 || !onReorderTab) return;
                  setDraggedTabId(tab.masalaId);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', tab.masalaId);
                }}
                onDragOver={(e) => {
                  const sourceId = draggedTabId || e.dataTransfer.getData('text/plain');
                  if (!onReorderTab || !sourceId || sourceId === tab.masalaId) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  const rect = e.currentTarget.getBoundingClientRect();
                  // Tab bar is dir="ltr": left half = 'before', right half = 'after'
                  const placement: 'before' | 'after' =
                    e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
                  setDropTarget((prev) =>
                    prev?.masalaId === tab.masalaId && prev.placement === placement
                      ? prev
                      : { masalaId: tab.masalaId, placement }
                  );
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setDropTarget((prev) => (prev?.masalaId === tab.masalaId ? null : prev));
                  }
                }}
                onDrop={(e) => {
                  const sourceId = draggedTabId || e.dataTransfer.getData('text/plain');
                  if (!onReorderTab || !sourceId || sourceId === tab.masalaId) {
                    setDraggedTabId(null);
                    setDropTarget(null);
                    return;
                  }
                  e.preventDefault();
                  const rect = e.currentTarget.getBoundingClientRect();
                  const placement: 'before' | 'after' =
                    e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
                  onReorderTab(sourceId, tab.masalaId, placement);
                  setDraggedTabId(null);
                  setDropTarget(null);
                }}
                onDragEnd={() => {
                  setDraggedTabId(null);
                  setDropTarget(null);
                }}
                onClick={() => onSelectTab(tab.masalaId)}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    e.stopPropagation();
                    onCloseTab(tab.masalaId);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setContextMenu({
                    masalaId: tab.masalaId,
                    pinned: tab.pinned,
                    x: e.clientX,
                    y: e.clientY,
                  });
                }}
                title={title}
                className={`group max-w-[185px] min-w-[84px] px-2.5 flex items-center gap-1.5 cursor-pointer transition-colors text-[11.5px] shrink-0 relative ${
                  embedded
                    ? isActive
                      ? 'h-[30px] rounded-t-lg bg-[#F5EFE4] text-stone-950 font-bold border-x border-t-2 border-x-stone-300/90 border-t-amber-600 shadow-[0_-1px_4px_rgba(28,25,23,0.08)] z-10'
                      : 'h-[25px] mb-[3px] rounded-md bg-[#DDD6C6]/85 text-stone-700 font-medium border border-stone-400/35 hover:bg-[#F7F4EC] hover:text-stone-950 hover:border-stone-300'
                    : isActive
                      ? 'h-[27px] -mb-px rounded-t-[8px] bg-[#EFE8DA] text-stone-950 font-bold border-x border-t-2 border-x-stone-300/75 border-t-amber-500 shadow-[0_-2px_6px_rgba(0,0,0,0.20)] z-10'
                      : 'h-[24px] mb-[3px] rounded-md bg-transparent text-stone-400 font-medium border border-transparent hover:bg-white/[0.08] hover:text-stone-100'
                } ${draggedTabId === tab.masalaId ? 'opacity-45' : ''} ${
                  isDropBefore
                    ? 'ring-2 ring-amber-400/90 shadow-[-3px_0_0_0_rgba(245,158,11,0.95)]'
                    : isDropAfter
                      ? 'ring-2 ring-amber-400/90 shadow-[3px_0_0_0_rgba(245,158,11,0.95)]'
                      : ''
                }`}
              >
                {tab.pinned && (
                  <Pin
                    className={`w-2.5 h-2.5 shrink-0 -rotate-45 ${
                      isActive ? 'text-amber-600' : embedded ? 'text-amber-700/80' : 'text-amber-400'
                    }`}
                  />
                )}
                <span dir="rtl" className="truncate flex-1 leading-[1.6] py-0.5 text-right">
                  {title}
                </span>
                <button
                  type="button"
                  data-testid={`close-tab-${tab.masalaId}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tab.masalaId);
                  }}
                  title={isActive ? 'إغلاق التبويب (Ctrl+W)' : 'إغلاق التبويب'}
                  className={`p-0.5 rounded transition-opacity shrink-0 ${
                    isActive
                      ? 'text-stone-400 hover:text-stone-900 hover:bg-stone-200/80 opacity-85 hover:opacity-100'
                      : embedded
                        ? 'text-stone-500 hover:text-stone-950 hover:bg-stone-300/70 opacity-0 group-hover:opacity-100'
                        : 'text-stone-400 hover:text-white hover:bg-white/15 opacity-0 group-hover:opacity-100'
                  }`}
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            );
          })}
        </div>

        {hasOverflow && (
          <button
            type="button"
            data-testid="tabs-scroll-right"
            disabled={!scrollState.canRight}
            onClick={() => scrollTabsBy('right')}
            title="تمرير التبويبات لليمين"
            aria-label="تمرير التبويبات لليمين"
            className={`${
              embedded
                ? 'h-[24px] w-[22px] mb-[3px] bg-white/75 border-stone-300/80 text-stone-700 hover:bg-white hover:text-stone-950'
                : 'h-[24px] w-[22px] mb-[3px] bg-white/[0.06] border-white/[0.08] text-stone-200 hover:bg-white/[0.14] hover:text-white'
            } shrink-0 inline-flex items-center justify-center rounded-md border disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer`}
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {contextMenu &&
        typeof document !== 'undefined' &&
        createPortal(
          (() => {
            const ctxIdx = tabs.findIndex((t) => t.masalaId === contextMenu.masalaId);
            const canMoveLeft =
              Boolean(onMoveTab) &&
              ctxIdx > 0 &&
              tabs[ctxIdx - 1]?.pinned === contextMenu.pinned;
            const canMoveRight =
              Boolean(onMoveTab) &&
              ctxIdx >= 0 &&
              ctxIdx < tabs.length - 1 &&
              tabs[ctxIdx + 1]?.pinned === contextMenu.pinned;
            return (
          <div
            dir="rtl"
            data-testid="tab-context-menu"
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: `${Math.min(contextMenu.y, window.innerHeight - 250)}px`,
              left: `${Math.min(Math.max(8, contextMenu.x - 175), window.innerWidth - 205)}px`,
              zIndex: 10000,
            }}
            className="w-[198px] bg-white border border-stone-200 rounded-lg shadow-xl py-1 text-[12px] text-stone-700 select-none"
          >
            <button
              type="button"
              onClick={() => {
                onTogglePinTab(contextMenu.masalaId);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-right flex items-center gap-2 hover:bg-stone-100 transition-colors cursor-pointer"
            >
              {contextMenu.pinned ? (
                <>
                  <PinOff className="w-3.5 h-3.5 text-stone-500" />
                  <span>إلغاء تثبيت التبويب</span>
                </>
              ) : (
                <>
                  <Pin className="w-3.5 h-3.5 text-amber-600" />
                  <span>تثبيت التبويب</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenInSplitView(contextMenu.masalaId);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-right flex items-center gap-2 hover:bg-stone-100 transition-colors cursor-pointer"
            >
              <Columns2 className="w-3.5 h-3.5 text-teal-600" />
              <span>فتح في العرض المنقسم</span>
            </button>

            {(canMoveLeft || canMoveRight) && (
              <div className="px-2 py-1 flex items-center gap-1 border-y border-stone-100 my-1">
                <button
                  type="button"
                  data-testid="tab-ctx-move-left"
                  disabled={!canMoveLeft}
                  onClick={() => {
                    onMoveTab?.(contextMenu.masalaId, -1);
                    setContextMenu(null);
                  }}
                  className="flex-1 px-2 py-1 rounded flex items-center justify-center gap-1 hover:bg-stone-100 disabled:opacity-35 disabled:pointer-events-none text-[11px] font-medium cursor-pointer"
                >
                  <ArrowLeft className="w-3 h-3" />
                  <span>نقل يساراً</span>
                </button>
                <button
                  type="button"
                  data-testid="tab-ctx-move-right"
                  disabled={!canMoveRight}
                  onClick={() => {
                    onMoveTab?.(contextMenu.masalaId, 1);
                    setContextMenu(null);
                  }}
                  className="flex-1 px-2 py-1 rounded flex items-center justify-center gap-1 hover:bg-stone-100 disabled:opacity-35 disabled:pointer-events-none text-[11px] font-medium cursor-pointer"
                >
                  <span>نقل يميناً</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            )}

            {canReopenClosedTab && onReopenClosedTab && (
              <button
                type="button"
                data-testid="tab-ctx-reopen-closed"
                onClick={() => {
                  onReopenClosedTab();
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-right flex items-center justify-between gap-2 hover:bg-stone-100 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <RotateCcw className="w-3.5 h-3.5 text-amber-600" />
                  <span>إعادة فتح المغلق</span>
                </span>
                <span dir="ltr" className="text-[10px] font-mono text-stone-400">
                  Ctrl+Shift+T
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                onCloseOtherTabs(contextMenu.masalaId);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-right flex items-center gap-2 hover:bg-stone-100 transition-colors cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5 text-stone-500" />
              <span>إغلاق التبويبات الأخرى</span>
            </button>

            <div className="my-1 border-t border-stone-100" />

            <button
              type="button"
              onClick={() => {
                onCloseTab(contextMenu.masalaId);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-right flex items-center gap-2 hover:bg-red-50 text-red-700 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>إغلاق التبويب</span>
            </button>
          </div>
            );
          })(),
          document.body
        )}
    </>
  );
};
