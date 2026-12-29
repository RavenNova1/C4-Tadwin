import React, { useMemo, useState } from 'react';
import {
  X,
  Plus,
  Search,
  Star,
  Folder as FolderIcon,
  Files,
  Archive,
  Trash2,
  Tag as TagIcon,
  List,
  Rows,
  ArrowUpDown,
  MoveRight,
  RotateCcw,
  FileText,
  ClipboardPaste,
  Zap,
  History,
  Layers,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Clock,
  GripVertical,
  Link2,
  CheckCircle2,
} from 'lucide-react';
import { Folder, Masala, SidebarView, AppSettings, WorkbenchEntry } from '../../types';
import { FOLDER_COLORS } from './Sidebar';
import {
  buildFolderMaps,
  filterAndSortMasail,
  formatExactArabicDateTime,
  formatRelativeEditTime,
  getEffectiveEditTimestamp,
  getMasailOrderScopeKey,
  groupMasailByEditBucket,
  isDraftFolder,
  reorderMasailIds,
  EditTimeBucketKey,
  MasalaSortMode,
} from '../../utils/sidebarStateHelpers';
import { WORKBENCH_COLORS } from '../../utils/workbenchHelpers';
import { countWords, extractPlainSnippet } from '../../utils/readingLayoutHelpers';

const AR_DATE_FORMATTER = new Intl.DateTimeFormat('ar-SA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

interface MasailDrawerPanelProps {
  isOpen: boolean;
  masail: Masala[];
  folders: Folder[];
  currentMasalaId: string | null;
  activeView: SidebarView;
  selectedFolderId: string | null;
  selectedTag: string | null;
  searchQuery: string;
  diskSearchResults?: Masala[] | null;
  settings?: AppSettings;
  workbenchEntries?: WorkbenchEntry[];
  onToggleWorkbench?: (masalaId: string) => void;
  onSearchChange: (q: string) => void;
  onPrefetchMasala?: (id: string, immediate?: boolean) => void;
  onSelectMasala: (id: string) => void;
  onCreateMasala: (folderId?: string) => void;
  onCreateDraftMasala?: (opts?: { autoPaste?: boolean; pastedText?: string; asQuote?: boolean }) => void;
  onSelectView: (view: SidebarView, folderId?: string | null, tag?: string | null) => void;
  onMoveMasalaToFolder?: (masalaId: string, folderId: string | null) => void;
  onToggleSecondaryFolder?: (masalaId: string, folderId: string) => void;
  onToggleFavorite?: (masalaId: string, nextFav: boolean) => void;
  onToggleFinished?: (masalaId: string, nextFinished: boolean) => void;
  onRestoreMasala: (id: string) => void;
  onPermanentDeleteMasala: (id: string) => void;
  onReorderMasail?: (scopeKey: string, orderedIds: string[]) => void;
  onChangeSortBy?: (sortBy: MasalaSortMode) => void;
  onClose: () => void;
}

export const MasailDrawerPanel: React.FC<MasailDrawerPanelProps> = React.memo(({
  isOpen,
  masail,
  folders,
  currentMasalaId,
  activeView,
  selectedFolderId,
  selectedTag,
  searchQuery,
  diskSearchResults,
  settings,
  workbenchEntries = [],
  onToggleWorkbench,
  onSearchChange,
  onPrefetchMasala,
  onSelectMasala,
  onCreateMasala,
  onCreateDraftMasala,
  onSelectView,
  onMoveMasalaToFolder,
  onToggleSecondaryFolder,
  onToggleFavorite,
  onToggleFinished,
  onRestoreMasala,
  onPermanentDeleteMasala,
  onReorderMasail,
  onChangeSortBy,
  onClose,
}) => {
  const [cardDensity, setCardDensity] = useState<'compact' | 'detailed'>('detailed');
  const [sortBy, setSortBy] = useState<MasalaSortMode>(
    () => settings?.masailDrawerSortBy || 'updated'
  );
  const [movingMasalaId, setMovingMasalaId] = useState<string | null>(null);
  const [recentRangeFilter, setRecentRangeFilter] = useState<'all' | 'today' | 'week'>('all');
  const [collapsedRecentBuckets, setCollapsedRecentBuckets] = useState<Record<string, boolean>>({});
  const [finishedFolderOpen, setFinishedFolderOpen] = useState(false);
  const [draggedMasalaId, setDraggedMasalaId] = useState<string | null>(null);
  const [dragOverMasalaId, setDragOverMasalaId] = useState<string | null>(null);
  const [dragDropPosition, setDragDropPosition] = useState<'above' | 'below' | null>(null);

  const listContainerRef = React.useRef<HTMLDivElement | null>(null);
  const draggedMasalaIdRef = React.useRef<string | null>(null);
  const dragOverMasalaIdRef = React.useRef<string | null>(null);
  const dragDropPositionRef = React.useRef<'above' | 'below' | null>(null);

  const clearAllDragState = React.useCallback(() => {
    draggedMasalaIdRef.current = null;
    dragOverMasalaIdRef.current = null;
    dragDropPositionRef.current = null;
    setDraggedMasalaId(null);
    setDragOverMasalaId(null);
    setDragDropPosition(null);
  }, []);

  React.useEffect(() => {
    if (settings?.masailDrawerSortBy && settings.masailDrawerSortBy !== sortBy) {
      setSortBy(settings.masailDrawerSortBy);
    }
  }, [settings?.masailDrawerSortBy]);

  React.useEffect(() => {
    if (!draggedMasalaId) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearAllDragState();
    };
    window.addEventListener('dragend', clearAllDragState);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('dragend', clearAllDragState);
      window.removeEventListener('keydown', handleKey);
    };
  }, [draggedMasalaId, clearAllDragState]);

  const workbenchMap = useMemo(() => {
    const map = new Map<string, WorkbenchEntry>();
    for (const e of workbenchEntries || []) map.set(e.masalaId, e);
    return map;
  }, [workbenchEntries]);

  const drawerWidthPx = settings?.drawerWidth || 400;
  const drawerTitleFontPx = settings?.drawerTitleFontSize || 16.5;
  const drawerSnippetFontPx = settings?.drawerSnippetFontSize || 13.5;
  const drawerSnippetLines = settings?.drawerSnippetLines !== undefined ? settings.drawerSnippetLines : 2;
  const drawerCardPadPx = settings?.drawerCardPadding !== undefined ? settings.drawerCardPadding : 15;
  const drawerCardGapPx = settings?.drawerCardGap !== undefined ? settings.drawerCardGap : 10;

  const { folderMap } = useMemo(
    () => (isOpen ? buildFolderMaps(folders) : { folderMap: new Map<string, Folder>() }),
    [isOpen, folders]
  );

  const activeBreadcrumb = useMemo(() => {
    if (!isOpen || activeView !== 'folder' || !selectedFolderId) return [];
    const path: Folder[] = [];
    let curr = folderMap.get(selectedFolderId);
    while (curr) {
      path.unshift(curr);
      curr = curr.parentId ? folderMap.get(curr.parentId) : undefined;
    }
    return path;
  }, [folderMap, activeView, selectedFolderId]);

  const orderScopeKey = useMemo(
    () => getMasailOrderScopeKey(activeView, selectedFolderId, selectedTag),
    [activeView, selectedFolderId, selectedTag]
  );

  const manualOrderIds = settings?.masailManualOrder?.[orderScopeKey];

  const filteredMasail = useMemo(
    () =>
      isOpen
        ? filterAndSortMasail({
            masail,
            folders,
            activeView,
            selectedFolderId,
            selectedTag,
            searchQuery,
            sortBy,
            manualOrderIds,
            diskSearchResults,
          })
        : [],
    [isOpen, masail, folders, activeView, selectedFolderId, selectedTag, searchQuery, sortBy, manualOrderIds, diskSearchResults]
  );

  const canDragMasail = activeView !== 'trash' && activeView !== 'recent';

  const handleSortChange = (nextSort: MasalaSortMode) => {
    setSortBy(nextSort);
    onChangeSortBy?.(nextSort);
  };

  const commitReorder = (
    fromId: string,
    targetId: string,
    placement: 'before' | 'after'
  ) => {
    if (!canDragMasail || !fromId || !targetId || fromId === targetId) return;
    const currentIds = filteredMasail.map((item) => item.id);
    const nextIds = reorderMasailIds(currentIds, fromId, targetId, placement);
    if (sortBy !== 'manual') {
      setSortBy('manual');
    }
    onReorderMasail?.(orderScopeKey, nextIds);
  };

  const moveMasalaByStep = (masalaId: string, delta: -1 | 1) => {
    const idx = filteredMasail.findIndex((item) => item.id === masalaId);
    if (idx === -1) return;
    const target = filteredMasail[idx + delta];
    if (!target) return;
    commitReorder(masalaId, target.id, delta < 0 ? 'before' : 'after');
  };

  const handleGripPointerDown = (e: React.PointerEvent, masalaId: string) => {
    if (!canDragMasail || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    const startY = e.clientY;
    let moved = false;

    const resolveTargetAtY = (
      clientY: number
    ): { targetId: string; pos: 'above' | 'below' } | null => {
      const container = listContainerRef.current;
      if (!container) return null;
      const cards = Array.from(
        container.querySelectorAll<HTMLElement>('[data-masala-id]')
      );
      if (cards.length === 0) return null;

      let bestCard: HTMLElement | null = null;
      let bestDist = Infinity;
      for (const card of cards) {
        const rect = card.getBoundingClientRect();
        if (clientY >= rect.top && clientY <= rect.bottom) {
          bestCard = card;
          bestDist = 0;
          break;
        }
        const mid = (rect.top + rect.bottom) / 2;
        const d = Math.abs(clientY - mid);
        if (d < bestDist) {
          bestDist = d;
          bestCard = card;
        }
      }
      if (!bestCard) return null;
      const targetId = bestCard.getAttribute('data-masala-id');
      if (!targetId) return null;
      const rect = bestCard.getBoundingClientRect();
      const pos: 'above' | 'below' =
        clientY < rect.top + rect.height / 2 ? 'above' : 'below';
      return { targetId, pos };
    };

    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientY - startY) < 5) return;
      if (!moved) {
        moved = true;
        draggedMasalaIdRef.current = masalaId;
        setDraggedMasalaId(masalaId);
      }

      const container = listContainerRef.current;
      if (container) {
        const crect = container.getBoundingClientRect();
        if (ev.clientY < crect.top + 36) container.scrollTop -= 10;
        else if (ev.clientY > crect.bottom - 36) container.scrollTop += 10;
      }

      const hit = resolveTargetAtY(ev.clientY);
      if (hit && hit.targetId !== masalaId) {
        dragOverMasalaIdRef.current = hit.targetId;
        dragDropPositionRef.current = hit.pos;
        setDragOverMasalaId(hit.targetId);
        setDragDropPosition(hit.pos);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);

      const targetId = dragOverMasalaIdRef.current;
      const pos = dragDropPositionRef.current;
      clearAllDragState();

      if (moved && targetId && targetId !== masalaId) {
        commitReorder(masalaId, targetId, pos === 'below' ? 'after' : 'before');
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleMasalaDragStart = (e: React.DragEvent, masalaId: string) => {
    if (!canDragMasail) return;
    e.dataTransfer.setData('application/json', JSON.stringify({ type: 'masala', id: masalaId }));
    e.dataTransfer.setData('text/plain', masalaId);
    e.dataTransfer.effectAllowed = 'move';
    draggedMasalaIdRef.current = masalaId;
    requestAnimationFrame(() => {
      if (draggedMasalaIdRef.current === masalaId) {
        setDraggedMasalaId(masalaId);
      }
    });
  };

  const handleMasalaDragOver = (e: React.DragEvent, targetId: string) => {
    const activeFromId = draggedMasalaIdRef.current || draggedMasalaId;
    if (!canDragMasail || !activeFromId || activeFromId === targetId) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    const rect = e.currentTarget.getBoundingClientRect();
    const pos: 'above' | 'below' = e.clientY - rect.top < rect.height / 2 ? 'above' : 'below';
    if (dragOverMasalaIdRef.current !== targetId) {
      dragOverMasalaIdRef.current = targetId;
      setDragOverMasalaId(targetId);
    }
    if (dragDropPositionRef.current !== pos) {
      dragDropPositionRef.current = pos;
      setDragDropPosition(pos);
    }
  };

  const handleMasalaDragLeave = (e: React.DragEvent, targetId: string) => {
    const related = e.relatedTarget as HTMLElement | null;
    if (related && !e.currentTarget.contains(related) && dragOverMasalaIdRef.current === targetId) {
      dragOverMasalaIdRef.current = null;
      dragDropPositionRef.current = null;
      setDragOverMasalaId(null);
      setDragDropPosition(null);
    }
  };

  const handleMasalaDrop = (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    e.stopPropagation();
    let fromId = draggedMasalaIdRef.current || draggedMasalaId;
    if (!fromId) {
      try {
        const raw = e.dataTransfer.getData('application/json');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.type === 'masala' && typeof parsed.id === 'string') {
            fromId = parsed.id;
          }
        }
      } catch {
        // ignore invalid drag data
      }
    }
    const placement =
      (dragDropPositionRef.current || dragDropPosition) === 'below' ? 'after' : 'before';
    clearAllDragState();
    if (!fromId || fromId === targetId) return;
    commitReorder(fromId, targetId, placement);
  };

  const recentBuckets = useMemo(() => {
    if (!isOpen || activeView !== 'recent') return [];
    const grouped = groupMasailByEditBucket(filteredMasail);
    if (recentRangeFilter === 'today') {
      return grouped.filter((g) => g.key === 'today');
    }
    if (recentRangeFilter === 'week') {
      return grouped.filter((g) => g.key === 'today' || g.key === 'yesterday' || g.key === 'week');
    }
    return grouped;
  }, [activeView, filteredMasail, recentRangeFilter]);

  const toggleRecentBucket = (key: EditTimeBucketKey) => {
    setCollapsedRecentBuckets((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  React.useEffect(() => {
    setFinishedFolderOpen(false);
  }, [activeView, selectedFolderId]);

  if (!isOpen) return null;

  const isFolderFinishedMode = activeView === 'folder' && Boolean(selectedFolderId) && !searchQuery.trim();
  const finishedInFolder = isFolderFinishedMode
    ? filteredMasail.filter((m) => Boolean(m.isFinished))
    : [];
  const activeInFolder = isFolderFinishedMode
    ? filteredMasail.filter((m) => !m.isFinished)
    : filteredMasail;
  const showingFinishedList = isFolderFinishedMode && finishedFolderOpen && finishedInFolder.length > 0;

  const activeFolder = selectedFolderId ? folderMap.get(selectedFolderId) : undefined;
  const isViewingDraftFolder = activeView === 'folder' && isDraftFolder(activeFolder);
  const activeColorKey = isViewingDraftFolder
    ? 'emerald'
    : activeFolder?.color && FOLDER_COLORS[activeFolder.color]
      ? activeFolder.color
      : 'amber';
  const activeColorStyle = FOLDER_COLORS[activeColorKey];

  const getHeaderTitle = () => {
    if (activeView === 'folder' && activeFolder) return activeFolder.name;
    if (activeView === 'favorites') return 'المفضلة والمثبتة';
    if (activeView === 'recent') return 'آخر التعديلات';
    if (activeView === 'archive') return 'الأرشيف التوثيقي';
    if (activeView === 'trash') return 'سلة المهملات';
    if (activeView === 'tag' && selectedTag) return `#${selectedTag}`;
    return 'كافة المسائل';
  };

  const renderHeaderIcon = () => {
    if (isViewingDraftFolder) return <Zap size={18} className="text-emerald-700 fill-emerald-500/20" />;
    if (activeView === 'folder') return <FolderIcon size={18} className={activeColorStyle.text} />;
    if (activeView === 'favorites') return <Star size={18} className="text-amber-500 fill-amber-500" />;
    if (activeView === 'recent') return <History size={18} className="text-amber-700" />;
    if (activeView === 'archive') return <Archive size={18} className="text-indigo-700" />;
    if (activeView === 'trash') return <Trash2 size={18} className="text-rose-600" />;
    if (activeView === 'tag') return <TagIcon size={18} className="text-amber-800" />;
    return <Files size={18} className="text-amber-800" />;
  };

  return (
    <aside
      id="masail-drawer-panel"
      aria-label="لوحة مسائل القسم"
      style={{
        width:
          typeof window !== 'undefined' && window.innerWidth < 640
            ? '100%'
            : `${drawerWidthPx}px`,
      }}
      className="absolute inset-y-0 right-0 md:static h-full bg-[#F2ECE0] border-l border-[#D8CEBC] flex flex-col shrink-0 select-none z-40 md:z-10 shadow-2xl md:shadow-none"
      dir="rtl"
    >
      {/* Header Bar */}
      <div className="px-4 pt-4 pb-3.5 border-b border-[#DCD2C1] bg-[#EAE2D3]/90 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            {/* Nested Folder Breadcrumbs */}
            {activeView === 'folder' && activeBreadcrumb.length > 1 && (
              <div className="flex items-center gap-1 text-xs font-bold text-stone-500 truncate">
                {activeBreadcrumb.slice(0, -1).map((bf, idx) => (
                  <React.Fragment key={bf.id}>
                    {idx > 0 && <span>/</span>}
                    <button
                      type="button"
                      onClick={() => onSelectView('folder', bf.id)}
                      className="hover:text-amber-800 hover:underline truncate cursor-pointer"
                    >
                      {bf.name}
                    </button>
                  </React.Fragment>
                ))}
              </div>
            )}

            <div className="flex items-center gap-2 min-w-0">
              <span className="shrink-0">{renderHeaderIcon()}</span>
              <h2 className="font-serif font-extrabold text-lg text-stone-900 truncate">
                {getHeaderTitle()}
              </h2>
              <span className="text-sm font-mono font-extrabold text-stone-500 tabular-nums shrink-0">
                ({isFolderFinishedMode ? activeInFolder.length : filteredMasail.length})
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isFolderFinishedMode && finishedInFolder.length > 0 && (
              <button
                type="button"
                data-testid="drawer-finished-folder-toggle"
                onClick={() => setFinishedFolderOpen((o) => !o)}
                aria-pressed={showingFinishedList}
                title={
                  showingFinishedList
                    ? 'العودة إلى المسائل النشطة في هذا المجلد'
                    : `عرض المسائل المنتهية (${finishedInFolder.length})`
                }
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-extrabold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showingFinishedList
                    ? 'bg-emerald-700 border-emerald-800 text-white shadow-xs'
                    : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-300/90 text-emerald-900'
                }`}
              >
                <CheckCircle2
                  size={13}
                  className={showingFinishedList ? 'text-emerald-200' : 'text-emerald-700'}
                />
                <span>انتهى</span>
                <span className="font-mono text-[11px] tabular-nums opacity-90">
                  ({finishedInFolder.length})
                </span>
              </button>
            )}

            {activeView !== 'trash' && (
              <button
                type="button"
                onClick={() => {
                  if (isViewingDraftFolder && onCreateDraftMasala) {
                    onCreateDraftMasala();
                  } else {
                    onCreateMasala(selectedFolderId || undefined);
                  }
                }}
                title="إنشاء مسألة جديدة في هذا القسم"
                aria-label="إضافة مسألة جديدة في القسم"
                className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-white text-xs font-extrabold transition-colors whitespace-nowrap shrink-0 cursor-pointer active:scale-[0.98] ${
                  isViewingDraftFolder
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-amber-700 hover:bg-amber-800'
                }`}
              >
                <Plus size={14} />
                <span>{isViewingDraftFolder ? '+ Draft' : 'جديد'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              title="إغلاق لوحة المسائل لتوسيع مساحة الكتابة"
              aria-label="إغلاق لوحة المسائل"
              className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-200/60 transition-colors cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Special Draft Folder Quick Auto-Paste Banner */}
        {isViewingDraftFolder && onCreateDraftMasala && (
          <div className="p-2.5 rounded-xl bg-emerald-50/90 border border-emerald-200/90 flex items-center justify-between gap-2">
            <div className="text-xs font-bold text-emerald-950 leading-snug">
              مساحة المسودات والاقتباسات السريعة
            </div>
            <button
              type="button"
              onClick={() => onCreateDraftMasala({ autoPaste: true, asQuote: true })}
              title="إنشاء مسودة جديدة ولصق ما في الحافظة داخلها كاقتباس فوراً"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold transition-colors shrink-0 cursor-pointer"
            >
              <ClipboardPaste size={13} />
              <span>لصق اقتباس كمسودة</span>
            </button>
          </div>
        )}

        {/* Search & View Controls Row */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search size={14} className="absolute right-2.5 top-2 text-stone-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="تصفية داخل القائمة..."
              className="w-full pr-8 pl-6 py-1.5 text-sm font-bold bg-[#FAF6EC] border border-[#D4CBB9] rounded-lg focus:outline-none focus:border-amber-600 text-stone-900 placeholder:text-stone-400"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="مسح التصفية"
                className="absolute left-1.5 top-2 text-stone-400 hover:text-stone-700 p-0.5 rounded cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {/* Density Switcher */}
          <div className="flex items-center bg-[#DED5C4]/80 p-0.5 rounded-lg shrink-0">
            <button
              type="button"
              onClick={() => setCardDensity('compact')}
              title="عرض مكثف"
              aria-label="عرض مكثف"
              aria-pressed={cardDensity === 'compact'}
              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                cardDensity === 'compact'
                  ? 'bg-[#FAF6EC] text-amber-900 shadow-2xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <List size={14} />
            </button>
            <button
              type="button"
              onClick={() => setCardDensity('detailed')}
              title="عرض مفصل مع مقتطف"
              aria-label="عرض مفصل"
              aria-pressed={cardDensity === 'detailed'}
              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                cardDensity === 'detailed'
                  ? 'bg-[#FAF6EC] text-amber-900 shadow-2xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <Rows size={14} />
            </button>
          </div>

          {/* Sort Dropdown (locked to latest edit order in 'recent' view) */}
          {activeView === 'recent' ? (
            <span className="flex items-center gap-1 text-xs font-bold text-amber-800 whitespace-nowrap shrink-0">
              <Clock size={12} />
              <span>آخر تعديل فعلي</span>
            </span>
          ) : (
            <div className="flex items-center gap-1 text-xs font-bold text-stone-600 shrink-0">
              <ArrowUpDown size={13} />
              <select
                value={sortBy}
                onChange={(e) => handleSortChange(e.target.value as MasalaSortMode)}
                aria-label="ترتيب المسائل"
                data-testid="masail-drawer-sort-select"
                className="bg-transparent text-stone-700 font-bold focus:outline-none cursor-pointer"
              >
                <option value="updated">الأحدث</option>
                <option value="manual">ترتيب يدوي</option>
                <option value="created">الإنشاء</option>
                <option value="title">أبجدياً</option>
              </select>
            </div>
          )}
        </div>

        {/* Upgraded Recent Edits Timeframe Filter + Expand/Collapse Buckets Bar */}
        {activeView === 'recent' && (
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-0.5 p-0.5 bg-stone-200/60 rounded-lg">
              {(
                [
                  { key: 'all', label: 'الكل' },
                  { key: 'today', label: 'اليوم' },
                  { key: 'week', label: 'هذا الأسبوع' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setRecentRangeFilter(tab.key)}
                  aria-pressed={recentRangeFilter === tab.key}
                  className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                    recentRangeFilter === tab.key
                      ? 'bg-white text-amber-900 shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {recentBuckets.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  const anyCollapsed = recentBuckets.some((b) => collapsedRecentBuckets[b.key]);
                  if (anyCollapsed) {
                    setCollapsedRecentBuckets({});
                  } else {
                    const next: Record<string, boolean> = {};
                    recentBuckets.forEach((b) => {
                      next[b.key] = true;
                    });
                    setCollapsedRecentBuckets(next);
                  }
                }}
                className="text-[11px] font-bold text-stone-600 hover:text-amber-900 transition-colors whitespace-nowrap cursor-pointer"
              >
                {recentBuckets.some((b) => collapsedRecentBuckets[b.key])
                  ? 'توسيع الكل'
                  : 'طي المجموعات'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Scrollable Cards List */}
      <div
        ref={listContainerRef}
        onDragOver={(e) => {
          if (draggedMasalaIdRef.current) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          }
        }}
        style={{ gap: `${drawerCardGapPx}px`, display: 'flex', flexDirection: 'column' }}
        className="flex-1 overflow-y-auto p-3.5 custom-scrollbar"
      >
        {filteredMasail.length === 0 ? (
          <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center px-4 space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-stone-100 text-stone-400 flex items-center justify-center">
              <FileText size={22} />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-extrabold text-stone-800">
                {searchQuery ? 'لا توجد مسألة تطابق التصفية' : 'لا توجد مسائل في هذا القسم'}
              </p>
              <p className="text-xs font-bold text-stone-500">
                {activeView === 'trash'
                  ? 'سلة المهملات فارغة حالياً.'
                  : 'يمكنك إنشاء مسألة جديدة مباشرة داخل هذا الباب.'}
              </p>
            </div>
            {activeView !== 'trash' && (
              <button
                type="button"
                onClick={() => {
                  if (isViewingDraftFolder && onCreateDraftMasala) {
                    onCreateDraftMasala();
                  } else {
                    onCreateMasala(selectedFolderId || undefined);
                  }
                }}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-extrabold transition-colors cursor-pointer"
              >
                <Plus size={14} />
                <span>تحرير مسألة جديدة هنا</span>
              </button>
            )}
          </div>
        ) : activeView === 'recent' ? (
          recentBuckets.length === 0 ? (
            <div className="py-16 text-center space-y-2">
              <p className="text-sm font-extrabold text-stone-700">
                لا توجد تعديلات ضمن هذه الفترة الزمنية
              </p>
              <button
                type="button"
                onClick={() => setRecentRangeFilter('all')}
                className="text-xs font-bold text-amber-800 hover:underline cursor-pointer"
              >
                عرض جميع التعديلات
              </button>
            </div>
          ) : (
            <div className="space-y-4" data-testid="drawer-recent-buckets">
              {recentBuckets.map((bucket) => {
                const isCollapsed = Boolean(collapsedRecentBuckets[bucket.key]);
                return (
                  <div key={bucket.key} className="space-y-2">
                    <button
                      type="button"
                      onClick={() => toggleRecentBucket(bucket.key)}
                      aria-expanded={!isCollapsed}
                      className="w-full flex items-center justify-between gap-2 px-1 py-1 text-right border-b border-stone-200/80 cursor-pointer group/b"
                    >
                      <span className="flex items-center gap-1.5 text-xs font-extrabold text-stone-700 group-hover/b:text-amber-900">
                        {isCollapsed ? <ChevronLeft size={14} /> : <ChevronDown size={14} />}
                        <span>{bucket.label}</span>
                      </span>
                      <span className="text-[11px] font-mono font-bold text-stone-400 tabular-nums">
                        {bucket.items.length}
                      </span>
                    </button>

                    {!isCollapsed && (
                      <div
                        style={{ gap: `${drawerCardGapPx}px`, display: 'flex', flexDirection: 'column' }}
                        className="pr-2 border-r border-amber-200/70"
                      >
                        {bucket.items.map((m) => {
                          const isSelected = currentMasalaId === m.id;
                          const folder = m.folderId ? folderMap.get(m.folderId) : undefined;
                          const words =
                            typeof m.wordCount === 'number'
                              ? m.wordCount
                              : countWords(m.plainText || '');
                          const snippet =
                            m.snippet && m.snippet.length > 0
                              ? m.snippet
                              : extractPlainSnippet(m.plainText || '', 110);
                          const editIso = getEffectiveEditTimestamp(m);
                          const relTime =
                            formatRelativeEditTime(editIso) ||
                            AR_DATE_FORMATTER.format(new Date(editIso));
                          const exactTime = formatExactArabicDateTime(editIso);
                          const wbEntry = workbenchMap.get(m.id);
                          const wbColor = wbEntry ? WORKBENCH_COLORS[wbEntry.color] : null;

                          return (
                            <div
                              key={m.id}
                              onMouseEnter={() => onPrefetchMasala?.(m.id, false)}
                              onPointerDown={() => onPrefetchMasala?.(m.id, true)}
                              onClick={() => onSelectMasala(m.id)}
                              style={{
                                padding:
                                  cardDensity === 'compact'
                                    ? `${Math.max(6, Math.round(drawerCardPadPx * 0.65))}px ${drawerCardPadPx}px`
                                    : `${drawerCardPadPx}px`,
                              }}
                              className={`group contain-card rounded-xl transition-[background-color,box-shadow] duration-150 cursor-pointer text-right ${
                                isSelected
                                  ? 'bg-[#FDF6E7] shadow-[inset_0_0_0_1.5px_rgba(217,119,6,0.45)]'
                                  : 'bg-[#FAF6EC] hover:bg-[#FDF8ED]'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <button
                                  type="button"
                                  onFocus={() => onPrefetchMasala?.(m.id, false)}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectMasala(m.id);
                                  }}
                                  style={{
                                    fontSize:
                                      cardDensity === 'compact'
                                        ? `${Math.max(12, drawerTitleFontPx - 2)}px`
                                        : `${drawerTitleFontPx}px`,
                                  }}
                                  className={`flex-1 min-w-0 text-right font-serif font-extrabold leading-[1.7] py-0.5 cursor-pointer focus:outline-none focus:underline ${
                                    cardDensity === 'compact' ? 'truncate' : 'line-clamp-1'
                                  } ${isSelected ? 'text-amber-950' : 'text-stone-900'}`}
                                >
                                  {m.title || 'مسألة بدون عنوان'}
                                </button>

                                <div className="flex items-center gap-1 shrink-0">
                                  <span
                                    title={exactTime ? `آخر تعديل: ${exactTime}` : undefined}
                                    className="text-[11px] font-mono font-bold text-amber-800 tabular-nums whitespace-nowrap"
                                  >
                                    {relTime}
                                  </span>

                                  {onToggleWorkbench && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onToggleWorkbench(m.id);
                                      }}
                                      aria-label={
                                        wbEntry ? 'إزالة من طاولة العمل' : 'إضافة إلى طاولة العمل'
                                      }
                                      title={
                                        wbEntry ? 'موجودة في طاولة العمل — انقر للإزالة' : 'إضافة إلى طاولة العمل'
                                      }
                                      className={`p-0.5 rounded transition-opacity cursor-pointer ${
                                        wbEntry
                                          ? 'opacity-100'
                                          : 'opacity-0 group-hover:opacity-100 text-stone-400 hover:text-amber-800'
                                      }`}
                                    >
                                      {wbColor ? (
                                        <span className={`block w-2.5 h-2.5 rounded-full ${wbColor.dot}`} />
                                      ) : (
                                        <Layers size={13} />
                                      )}
                                    </button>
                                  )}
                                </div>
                              </div>

                              {cardDensity === 'detailed' && drawerSnippetLines > 0 && snippet && (
                                <p
                                  style={{
                                    fontSize: `${drawerSnippetFontPx}px`,
                                    WebkitLineClamp: drawerSnippetLines,
                                    display: '-webkit-box',
                                    WebkitBoxOrient: 'vertical',
                                    overflow: 'hidden',
                                  }}
                                  className="font-semibold text-stone-600 mt-1 leading-relaxed"
                                >
                                  {snippet}
                                </p>
                              )}

                              <div className="flex items-center gap-1.5 text-xs font-bold text-stone-500 tabular-nums mt-1.5 truncate">
                                {folder && (
                                  <>
                                    <span className="truncate max-w-[115px] text-stone-800 font-extrabold">
                                      {folder.name}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                  </>
                                )}
                                <span className="whitespace-nowrap">{words} كلمة</span>
                                {exactTime && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="truncate text-stone-400 font-medium">
                                      {exactTime}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : (() => {
          const renderCard = (m: Masala, cardIdx: number, listLen: number) => {
            const isSelected = currentMasalaId === m.id;
            const folder = m.folderId ? folderMap.get(m.folderId) : undefined;
            const words = typeof m.wordCount === 'number' ? m.wordCount : countWords(m.plainText || '');
            const snippet = m.snippet && m.snippet.length > 0 ? m.snippet : extractPlainSnippet(m.plainText || '', 110);
            const editIso = getEffectiveEditTimestamp(m);
            const dateLabel = AR_DATE_FORMATTER.format(new Date(editIso));
            const wbEntry = workbenchMap.get(m.id);
            const wbColor = wbEntry ? WORKBENCH_COLORS[wbEntry.color] : null;

            const isDraggingThis = draggedMasalaId === m.id;
            const isDropTarget = dragOverMasalaId === m.id && draggedMasalaId !== m.id;
            const dropIndicatorClass = isDropTarget
              ? dragDropPosition === 'below'
                ? 'border-b-[3px] border-amber-600 bg-amber-50/85'
                : 'border-t-[3px] border-amber-600 bg-amber-50/85'
              : '';

            return (
              <div
                key={m.id}
                data-testid={`masala-card-${m.id}`}
                data-masala-id={m.id}
                draggable={canDragMasail}
                onDragStart={(e) => handleMasalaDragStart(e, m.id)}
                onDragEnd={clearAllDragState}
                onDragOver={(e) => handleMasalaDragOver(e, m.id)}
                onDragLeave={(e) => handleMasalaDragLeave(e, m.id)}
                onDrop={(e) => handleMasalaDrop(e, m.id)}
                onMouseEnter={() => onPrefetchMasala?.(m.id, false)}
                onPointerDown={() => onPrefetchMasala?.(m.id, true)}
                onClick={() => onSelectMasala(m.id)}
                style={{
                  padding:
                    cardDensity === 'compact'
                      ? `${Math.max(6, Math.round(drawerCardPadPx * 0.65))}px ${drawerCardPadPx}px`
                      : `${drawerCardPadPx}px`,
                }}
                className={`group contain-card rounded-xl transition-[background-color,box-shadow,opacity] duration-150 cursor-pointer text-right ${
                  isSelected
                    ? 'bg-[#FDF6E7] shadow-[inset_0_0_0_1.5px_rgba(217,119,6,0.45)]'
                    : 'bg-[#FAF6EC] hover:bg-[#FDF8ED]'
                } ${isDraggingThis ? 'opacity-45 ring-2 ring-amber-500/40' : ''} ${dropIndicatorClass}`}
              >
                {/* Row 1: Drag Handle, Title & Quick Hover Actions */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-1.5 flex-1 min-w-0">
                    {canDragMasail && (
                      <span
                        data-testid={`masala-drag-handle-${m.id}`}
                        draggable={false}
                        onPointerDown={(e) => handleGripPointerDown(e, m.id)}
                        onClick={(e) => e.stopPropagation()}
                        title="اسحب للأعلى أو للأسفل لإعادة الترتيب فوراً"
                        aria-hidden="true"
                        className="mt-0.5 p-0.5 rounded text-stone-400 hover:text-amber-800 hover:bg-amber-100/70 cursor-grab active:cursor-grabbing shrink-0 transition-colors touch-none"
                      >
                        <GripVertical size={14} />
                      </span>
                    )}
                    <button
                      type="button"
                      onFocus={() => onPrefetchMasala?.(m.id, false)}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectMasala(m.id);
                      }}
                      style={{
                        fontSize:
                          cardDensity === 'compact'
                            ? `${Math.max(12, drawerTitleFontPx - 2)}px`
                            : `${drawerTitleFontPx}px`,
                      }}
                      className={`flex-1 min-w-0 text-right font-serif font-extrabold leading-[1.7] py-0.5 cursor-pointer focus:outline-none focus:underline ${
                        cardDensity === 'compact' ? 'truncate' : 'line-clamp-1'
                      } ${isSelected ? 'text-amber-950' : 'text-stone-900'}`}
                    >
                      {m.title || 'مسألة بدون عنوان'}
                    </button>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {canDragMasail && (
                      <div className="flex items-center opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          disabled={cardIdx <= 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            moveMasalaByStep(m.id, -1);
                          }}
                          aria-label="تحريك المسألة للأعلى"
                          title="تحريك للأعلى"
                          className="p-0.5 text-stone-400 hover:text-amber-800 disabled:opacity-25 rounded cursor-pointer disabled:cursor-default"
                        >
                          <ChevronUp size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={cardIdx >= listLen - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            moveMasalaByStep(m.id, 1);
                          }}
                          aria-label="تحريك المسألة للأسفل"
                          title="تحريك للأسفل"
                          className="p-0.5 text-stone-400 hover:text-amber-800 disabled:opacity-25 rounded cursor-pointer disabled:cursor-default"
                        >
                          <ChevronDown size={13} />
                        </button>
                      </div>
                    )}

                    {onToggleWorkbench && activeView !== 'trash' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWorkbench(m.id);
                        }}
                        aria-label={wbEntry ? 'إزالة من طاولة العمل' : 'إضافة إلى طاولة العمل'}
                        title={
                          wbEntry
                            ? 'موجودة في طاولة العمل — انقر لإزالتها'
                            : 'إضافة إلى طاولة العمل الملوّنة'
                        }
                        className={`p-0.5 rounded transition-opacity cursor-pointer ${
                          wbEntry
                            ? 'opacity-100'
                            : 'opacity-0 group-hover:opacity-100 text-stone-400 hover:text-amber-800'
                        }`}
                      >
                        {wbColor ? (
                          <span className={`block w-2.5 h-2.5 rounded-full ${wbColor.dot}`} />
                        ) : (
                          <Layers size={13} />
                        )}
                      </button>
                    )}

                    {onToggleFinished && activeView !== 'trash' && Boolean(m.isFinished) && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFinished(m.id, false);
                        }}
                        aria-label="إرجاع للمسائل النشطة"
                        title="إرجاع للمسائل النشطة (إلغاء علامة انتهى)"
                        className="p-0.5 rounded text-emerald-700 hover:text-emerald-900 hover:bg-emerald-50 transition-colors cursor-pointer"
                      >
                        <CheckCircle2 size={14} className="fill-emerald-100" />
                      </button>
                    )}

                    {onToggleFavorite && activeView !== 'trash' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(m.id, !m.isFavorite);
                        }}
                        aria-label={m.isFavorite ? 'إزالة من المفضلة' : 'تثبيت في المفضلة'}
                        title={m.isFavorite ? 'إزالة من المفضلة' : 'تثبيت في المفضلة'}
                        className={`p-0.5 rounded transition-opacity cursor-pointer ${
                          m.isFavorite
                            ? 'opacity-100 text-amber-500'
                            : 'opacity-0 group-hover:opacity-100 text-stone-400 hover:text-amber-500'
                        }`}
                      >
                        <Star size={14} className={m.isFavorite ? 'fill-amber-500' : ''} />
                      </button>
                    )}

                    {onMoveMasalaToFolder && activeView !== 'trash' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMovingMasalaId(movingMasalaId === m.id ? null : m.id);
                        }}
                        aria-label="نقل المسألة إلى باب آخر"
                        title="نقل إلى باب آخر"
                        className="opacity-0 group-hover:opacity-100 p-0.5 text-stone-400 hover:text-amber-800 rounded transition-opacity cursor-pointer"
                      >
                        <MoveRight size={14} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Row 2: Clean Snippet (detailed mode) */}
                {cardDensity === 'detailed' && drawerSnippetLines > 0 && (
                  <p
                    style={{
                      fontSize: `${drawerSnippetFontPx}px`,
                      WebkitLineClamp: drawerSnippetLines,
                      display: '-webkit-box',
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }}
                    className="font-semibold text-stone-600 mt-1.5 leading-relaxed"
                  >
                    {snippet}
                  </p>
                )}

                {/* Row 3: Unboxed Clean Metadata */}
                <div className="flex items-center gap-1.5 text-xs font-bold text-stone-500 tabular-nums mt-2 truncate">
                  {folder && (
                    <>
                      <span className="truncate max-w-[110px] text-stone-800 font-extrabold">
                        {folder.name}
                      </span>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  {Array.isArray(m.secondaryFolderIds) && m.secondaryFolderIds.length > 0 && (
                    <>
                      <span
                        title={m.secondaryFolderIds
                          .map((fid) => folderMap.get(fid)?.name)
                          .filter(Boolean)
                          .join('، ')}
                        className="inline-flex items-center gap-0.5 text-[10.5px] text-teal-700 font-bold shrink-0"
                      >
                        <Link2 size={10.5} />
                        <span>+{m.secondaryFolderIds.length}</span>
                      </span>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  <span className="whitespace-nowrap">{words} كلمة</span>
                  <span aria-hidden="true">·</span>
                  <span className="whitespace-nowrap">{dateLabel}</span>
                  {m.tags && m.tags.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-800 font-mono font-extrabold truncate">#{m.tags[0]}</span>
                    </>
                  )}
                </div>

                {/* Inline Move & Shared Folders Picker */}
                {movingMasalaId === m.id && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="mt-2 pt-2 border-t border-stone-200/80 space-y-2"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-stone-600 shrink-0">الرئيسي:</span>
                      <select
                        value={m.folderId || ''}
                        onChange={(e) => {
                          onMoveMasalaToFolder?.(m.id, e.target.value || null);
                        }}
                        className="flex-1 text-xs font-bold bg-white border border-amber-300 rounded-lg px-2 py-1 text-stone-800"
                      >
                        <option value="">(عام بدون مجلد)</option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.parentId ? '  ↳ ' : ''}
                            {f.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => setMovingMasalaId(null)}
                        className="text-xs font-bold text-stone-500 hover:text-stone-800 px-1 cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>

                    {onToggleSecondaryFolder && folders.length > 1 && (
                      <div className="space-y-1">
                        <span className="text-[10.5px] font-semibold text-stone-500 flex items-center gap-1">
                          <Link2 size={10.5} className="text-teal-600" />
                          <span>مشاركة المسألة في مجلدات أخرى أيضاً:</span>
                        </span>
                        <div className="flex flex-wrap gap-1">
                          {folders
                            .filter((f) => f.id !== m.folderId)
                            .map((f) => {
                              const isShared = Array.isArray(m.secondaryFolderIds) && m.secondaryFolderIds.includes(f.id);
                              return (
                                <button
                                  key={f.id}
                                  type="button"
                                  data-testid={`masala-share-folder-${m.id}-${f.id}`}
                                  onClick={() => onToggleSecondaryFolder(m.id, f.id)}
                                  className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold border transition-colors cursor-pointer ${
                                    isShared
                                      ? 'bg-teal-50 border-teal-400 text-teal-900'
                                      : 'bg-white border-stone-200 text-stone-600 hover:border-teal-300 hover:text-teal-800'
                                  }`}
                                >
                                  {isShared ? `✓ ${f.name}` : `+ ${f.name}`}
                                </button>
                              );
                            })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Trash Actions */}
                {activeView === 'trash' && (
                  <div className="mt-2 pt-2 border-t border-rose-100 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRestoreMasala(m.id);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 bg-emerald-100 hover:bg-emerald-200 text-emerald-900 rounded-lg text-xs font-extrabold transition-colors cursor-pointer"
                    >
                      <RotateCcw size={12} />
                      <span>استعادة</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPermanentDeleteMasala(m.id);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 bg-rose-100 hover:bg-rose-200 text-rose-900 rounded-lg text-xs font-extrabold transition-colors cursor-pointer"
                    >
                      <Trash2 size={12} />
                      <span>حذف نهائي</span>
                    </button>
                  </div>
                )}
              </div>
            );
          };

          return (
            <>
              {showingFinishedList ? (
                <>
                  <div className="mb-1 px-2.5 py-2 rounded-xl border border-emerald-300/80 bg-emerald-50/85 flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-900">
                      <CheckCircle2 size={14} className="text-emerald-700" />
                      <span>المسائل المنتهية ({finishedInFolder.length})</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setFinishedFolderOpen(false)}
                      className="px-2 py-0.5 rounded-md bg-white hover:bg-emerald-100 border border-emerald-300 text-[11px] font-bold text-emerald-900 cursor-pointer"
                    >
                      العودة للنشطة ({activeInFolder.length})
                    </button>
                  </div>
                  {finishedInFolder.map((m, idx) =>
                    renderCard(m, idx, finishedInFolder.length)
                  )}
                </>
              ) : activeInFolder.length > 0 ? (
                activeInFolder.map((m, idx) => renderCard(m, idx, activeInFolder.length))
              ) : finishedInFolder.length > 0 ? (
                <div className="flex flex-col items-center justify-center text-center py-10 px-4 gap-2.5 text-stone-600">
                  <CheckCircle2 size={28} className="text-emerald-600/80" />
                  <p className="text-sm font-extrabold text-stone-800">
                    تم إنجاز كل المسائل في هذا المجلد
                  </p>
                  <button
                    type="button"
                    onClick={() => setFinishedFolderOpen(true)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <CheckCircle2 size={13} />
                    <span>عرض المسائل المنتهية ({finishedInFolder.length})</span>
                  </button>
                </div>
              ) : null}
            </>
          );
        })()}
      </div>
    </aside>
  );
});

