import React, { useMemo, useRef, useState } from 'react';
import {
  Layers,
  Plus,
  Search,
  X,
  LayoutGrid,
  List,
  FolderKanban,
  Columns3,
  SlidersHorizontal,
  ChevronDown,
  ChevronLeft,
  Trash2,
  ArrowRight,
  ArrowUpDown,
  PanelLeft,
  Target,
  CheckSquare,
  BookMarked,
  StickyNote,
  Square,
  Filter,
  FolderArchive,
} from 'lucide-react';
import {
  Folder,
  Masala,
  WorkbenchColorKey,
  WorkbenchConfig,
  WorkbenchGroup,
  WorkbenchPriority,
  WorkbenchStage,
  WorkbenchZoneId,
} from '../../types';
import {
  ResolvedWorkbenchItem,
  WORKBENCH_COLORS,
  WORKBENCH_COLOR_ORDER,
  WORKBENCH_PRIORITIES,
  WORKBENCH_PRIORITY_MAP,
  WORKBENCH_STAGES,
  WORKBENCH_STAGE_MAP,
  WORKBENCH_ZONES,
  WORKBENCH_ZONE_MAP,
  WorkbenchSortBy,
  addMasalaToWorkbench,
  bulkRemoveWorkbenchEntries,
  bulkUpdateWorkbenchEntries,
  computeWorkbenchMetrics,
  createWorkbenchGroup,
  deleteWorkbenchGroup,
  moveMasalaToZone,
  reorderWorkbenchEntriesByIds,
  resolveAndFilterWorkbenchItems,
  sanitizeSidePanelConfig,
  setMasalaStage,
  toggleChecklistItem,
  updateSidePanelConfig,
  updateWorkbenchEntry,
  updateWorkbenchGroup,
} from '../../utils/workbenchHelpers';
import {
  buildFolderMaps,
  getRecentlyEditedMasail,
} from '../../utils/sidebarStateHelpers';
import { extractPlainSnippet } from '../../utils/readingLayoutHelpers';
import { WorkbenchCard } from './WorkbenchCard';
import { WorkbenchSidePanel } from './WorkbenchSidePanel';
import { WorkbenchOptionsMenu } from './WorkbenchOptionsMenu';
import { WorkbenchPickerModal } from './WorkbenchPickerModal';
import { WorkbenchFilesLibrary } from './WorkbenchFilesLibrary';

interface WorkbenchViewProps {
  config: WorkbenchConfig;
  masail: Masala[];
  folders: Folder[];
  currentMasalaId: string | null;
  onUpdateConfig: (next: WorkbenchConfig) => void;
  onOpenMasala: (masalaId: string) => void;
  onPrefetchMasala?: (masalaId: string, immediate?: boolean) => void;
  onCloseWorkbench: () => void;
}

export const WorkbenchView: React.FC<WorkbenchViewProps> = ({
  config,
  masail,
  folders,
  currentMasalaId,
  onUpdateConfig,
  onOpenMasala,
  onPrefetchMasala,
  onCloseWorkbench,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [colorFilter, setColorFilter] = useState<WorkbenchColorKey | 'all'>('all');
  const [groupFilter, setGroupFilter] = useState<string | 'all' | 'ungrouped'>('all');
  const [stageFilter, setStageFilter] = useState<WorkbenchStage | 'all'>('all');
  const [priorityFilter, setPriorityFilter] = useState<WorkbenchPriority | 'all'>('all');
  const [sortBy, setSortBy] = useState<WorkbenchSortBy>('manual');

  // Interactive panels & modals
  const [pickerState, setPickerState] = useState<{ open: boolean; zone: WorkbenchZoneId }>({
    open: false,
    zone: 'main',
  });
  const [isDisplayMenuOpen, setIsDisplayMenuOpen] = useState(false);
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);
  const [isCreatingGroup, setIsCreatingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupColor, setNewGroupColor] = useState<WorkbenchColorKey>('amber');
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [peekMasalaId, setPeekMasalaId] = useState<string | null>(null);
  const [showFilesLibrary, setShowFilesLibrary] = useState(false);
  const [filesLibraryCount, setFilesLibraryCount] = useState<number | null>(null);

  // Bulk selection state
  const [bulkSelectMode, setBulkSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Drag & drop state across cards, zones, kanban columns, and groups
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [dragOverZone, setDragOverZone] = useState<WorkbenchZoneId | null>(null);
  const [dragOverStage, setDragOverStage] = useState<WorkbenchStage | null>(null);
  const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null);

  const workspaceCanvasRef = useRef<HTMLDivElement | null>(null);

  const sidePanel = useMemo(() => sanitizeSidePanelConfig(config.sidePanel), [config.sidePanel]);
  const { folderMap } = useMemo(() => buildFolderMaps(folders), [folders]);

  const activeMasail = useMemo(
    () => (masail || []).filter((m) => !m.isDeleted && !m.isArchived),
    [masail]
  );

  const metrics = useMemo(
    () => computeWorkbenchMetrics(config, activeMasail),
    [config, activeMasail]
  );

  // Filtered items per zone
  const mainItems = useMemo(
    () =>
      resolveAndFilterWorkbenchItems({
        config,
        masail: activeMasail,
        folders,
        searchQuery,
        colorFilter,
        groupFilter,
        stageFilter,
        priorityFilter,
        zoneFilter: 'main',
        sortBy,
      }),
    [config, activeMasail, folders, searchQuery, colorFilter, groupFilter, stageFilter, priorityFilter, sortBy]
  );

  const focusItems = useMemo(
    () =>
      resolveAndFilterWorkbenchItems({
        config,
        masail: activeMasail,
        folders,
        searchQuery,
        colorFilter,
        stageFilter,
        priorityFilter,
        zoneFilter: 'focus',
        sortBy,
      }),
    [config, activeMasail, folders, searchQuery, colorFilter, stageFilter, priorityFilter, sortBy]
  );

  const sideItems = useMemo(
    () =>
      resolveAndFilterWorkbenchItems({
        config,
        masail: activeMasail,
        folders,
        searchQuery,
        colorFilter,
        stageFilter,
        priorityFilter,
        zoneFilter: 'side',
        sortBy,
      }),
    [config, activeMasail, folders, searchQuery, colorFilter, stageFilter, priorityFilter, sortBy]
  );

  const referenceItems = useMemo(
    () =>
      resolveAndFilterWorkbenchItems({
        config,
        masail: activeMasail,
        folders,
        searchQuery,
        colorFilter,
        stageFilter,
        priorityFilter,
        zoneFilter: 'reference',
        sortBy,
      }),
    [config, activeMasail, folders, searchQuery, colorFilter, stageFilter, priorityFilter, sortBy]
  );

  const allResolvedItems = useMemo(
    () => [...focusItems, ...mainItems, ...sideItems, ...referenceItems],
    [focusItems, mainItems, sideItems, referenceItems]
  );

  const peekItem = useMemo(
    () => (peekMasalaId ? allResolvedItems.find((i) => i.masala.id === peekMasalaId) || null : null),
    [peekMasalaId, allResolvedItems]
  );

  const quickSuggestions = useMemo(
    () => getRecentlyEditedMasail(activeMasail, 6),
    [activeMasail]
  );

  const activeFilterCount =
    (colorFilter !== 'all' ? 1 : 0) +
    (groupFilter !== 'all' ? 1 : 0) +
    (stageFilter !== 'all' ? 1 : 0) +
    (priorityFilter !== 'all' ? 1 : 0);

  const hasActiveFilters = Boolean(searchQuery.trim()) || activeFilterCount > 0;

  const clearAllFilters = () => {
    setSearchQuery('');
    setColorFilter('all');
    setGroupFilter('all');
    setStageFilter('all');
    setPriorityFilter('all');
  };

  // Grouping logic for 'grouped' view mode (applied to Main Square items)
  const groupedSections = useMemo(() => {
    if (config.viewMode !== 'grouped') return [];
    const sections: Array<{ group: WorkbenchGroup | null; items: ResolvedWorkbenchItem[] }> = [];
    for (const g of config.groups) {
      sections.push({
        group: g,
        items: mainItems.filter((it) => it.entry.groupId === g.id),
      });
    }
    const ungrouped = mainItems.filter((it) => !it.entry.groupId);
    if (ungrouped.length > 0 || config.groups.length === 0) {
      sections.push({ group: null, items: ungrouped });
    }
    return sections;
  }, [config.viewMode, config.groups, mainItems]);

  const handleCreateGroup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    onUpdateConfig(createWorkbenchGroup(config, newGroupName.trim(), newGroupColor));
    setNewGroupName('');
    setIsCreatingGroup(false);
  };

  // Selection helpers
  const toggleSelectItem = (masalaId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(masalaId)) next.delete(masalaId);
      else next.add(masalaId);
      return next;
    });
  };

  const toggleBulkMode = () => {
    setBulkSelectMode((prev) => {
      if (prev) setSelectedIds(new Set());
      return !prev;
    });
  };

  // Drag & Drop handlers
  const clearDragState = () => {
    setDraggedId(null);
    setDragOverId(null);
    setDragOverZone(null);
    setDragOverStage(null);
    setDragOverGroupId(null);
  };

  const handleCardDragStart = (e: React.DragEvent, masalaId: string) => {
    e.dataTransfer.setData('text/plain', masalaId);
    e.dataTransfer.effectAllowed = 'move';
    setDraggedId(masalaId);
  };

  const handleCardDragOver = (e: React.DragEvent, targetId: string) => {
    if (!draggedId || draggedId === targetId) return;
    e.preventDefault();
    e.stopPropagation();
    setDragOverId(targetId);
  };

  const handleCardDrop = (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    e.stopPropagation();
    const srcId = draggedId || e.dataTransfer.getData('text/plain');
    if (srcId && srcId !== targetId) {
      onUpdateConfig(reorderWorkbenchEntriesByIds(config, srcId, targetId));
      setSortBy('manual');
    }
    clearDragState();
  };

  const handleDropMasalaToZone = (masalaId: string, zone: WorkbenchZoneId) => {
    onUpdateConfig(moveMasalaToZone(config, masalaId, zone));
    clearDragState();
  };

  const handleDropMasalaToStage = (masalaId: string, stage: WorkbenchStage) => {
    const entry = config.entries.find((e) => e.masalaId === masalaId);
    let next = setMasalaStage(config, masalaId, stage);
    if (entry && (entry.zone || 'main') !== 'main') {
      next = moveMasalaToZone(next, masalaId, 'main');
    }
    onUpdateConfig(next);
    clearDragState();
  };

  const handleDropMasalaToGroup = (masalaId: string, groupId: string | null) => {
    let next = updateWorkbenchEntry(config, masalaId, { groupId, zone: 'main' });
    onUpdateConfig(next);
    clearDragState();
  };

  const mainGridClass = useMemo(() => {
    const cols = config.gridColumns || 'auto';
    const gap =
      config.cardSize === 'compact'
        ? 'gap-3'
        : config.cardSize === 'spacious'
          ? 'gap-5'
          : 'gap-4';

    if (cols === 2) return `grid grid-cols-1 md:grid-cols-2 ${gap}`;
    if (cols === 3) return `grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 ${gap}`;
    if (cols === 4) return `grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 ${gap}`;

    // Auto columns adjust gracefully depending on whether docked left panel is open
    const isDockedOpen = sidePanel.isOpen && sidePanel.mode === 'docked';
    if (config.cardSize === 'compact') {
      return isDockedOpen
        ? `grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 ${gap}`
        : `grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 ${gap}`;
    }
    if (config.cardSize === 'spacious') {
      return `grid grid-cols-1 lg:grid-cols-2 ${gap}`;
    }
    return isDockedOpen
      ? `grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 ${gap}`
      : `grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 ${gap}`;
  }, [config.gridColumns, config.cardSize, sidePanel.isOpen, sidePanel.mode]);

  const showFocusDockStrip =
    config.showFocusDock !== false && (focusItems.length > 0 || Boolean(draggedId));

  return (
    <div
      id="workbench-workspace"
      dir="rtl"
      className="flex-1 flex flex-col bg-[#F7F6F2] text-stone-900 overflow-hidden min-w-0 panel-enter"
      onDragEnd={clearDragState}
      onClick={() => {
        if (isDisplayMenuOpen) setIsDisplayMenuOpen(false);
        if (isFilterMenuOpen) setIsFilterMenuOpen(false);
      }}
    >
      {/* Tier 1: Calm Focused Workspace Header */}
      <div className="bg-white border-b border-stone-200/90 px-5 sm:px-6 py-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Right (RTL Start): Title + Quiet Inline Metrics / Session Goal */}
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-lg bg-stone-900 text-amber-50 flex items-center justify-center shrink-0">
              <Layers size={16} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2.5 min-w-0">
                <h2 className="font-serif font-extrabold text-lg text-stone-950 leading-snug truncate">
                  {config.workspaceTitle || 'طاولة العمل والمشاريع'}
                </h2>
                {config.sessionGoal && (
                  <span className="hidden md:inline text-xs font-semibold text-amber-800 truncate">
                    — {config.sessionGoal}
                  </span>
                )}
              </div>

              {config.showStatsBar !== false && metrics.totalEntries > 0 ? (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-medium text-stone-500 tabular-nums mt-0.5">
                  <span>
                    <strong className="text-stone-800 font-bold">{metrics.mainCount}</strong> رئيسية
                  </span>
                  <span aria-hidden="true" className="text-stone-300">·</span>
                  <span>
                    <strong className="text-stone-800 font-bold">{metrics.sideCount}</strong> جانبية
                  </span>
                  {metrics.focusCount > 0 && (
                    <>
                      <span aria-hidden="true" className="text-stone-300">·</span>
                      <span>
                        <strong className="text-amber-800 font-bold">{metrics.focusCount}</strong> تركيز
                      </span>
                    </>
                  )}
                  {metrics.referenceCount > 0 && (
                    <>
                      <span aria-hidden="true" className="text-stone-300">·</span>
                      <span>
                        <strong className="text-stone-800 font-bold">{metrics.referenceCount}</strong> مراجع
                      </span>
                    </>
                  )}
                  <span aria-hidden="true" className="text-stone-300">·</span>
                  <span>
                    <strong className="text-stone-800 font-bold">
                      {metrics.totalWords.toLocaleString('en-US')}
                    </strong>{' '}
                    كلمة
                  </span>
                  {metrics.checklistTotal > 0 && (
                    <>
                      <span aria-hidden="true" className="text-stone-300">·</span>
                      <span>
                        المهام{' '}
                        <strong className="text-emerald-800 font-bold">
                          {metrics.checklistDone}/{metrics.checklistTotal}
                        </strong>
                      </span>
                    </>
                  )}
                </div>
              ) : (
                <p className="mt-0.5 text-[11px] font-medium text-stone-400 truncate">
                  المساحة الرئيسية والمشاريع الجانبية المتحركة
                </p>
              )}
            </div>
          </div>

          {/* Left (RTL End): Clean Minimal Primary Actions */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              id="workbench-add-masail-btn"
              type="button"
              onClick={() => setPickerState({ open: true, zone: 'main' })}
              className="h-8 flex items-center gap-1.5 px-3.5 rounded-lg bg-amber-800 hover:bg-amber-900 text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus size={14} />
              <span>إضافة مسائل</span>
            </button>

            <button
              id="workbench-files-library-btn"
              type="button"
              onClick={() => setShowFilesLibrary((v) => !v)}
              aria-pressed={showFilesLibrary}
              title="مستودع الكتب والملفات (غير الصور والفيديو) داخل طاولة العمل"
              className={`h-8 flex items-center gap-1.5 px-2.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showFilesLibrary
                  ? 'bg-rose-50/90 border-rose-200 text-rose-900'
                  : 'bg-white border-stone-200 text-stone-600 hover:text-stone-900 hover:bg-stone-50'
              }`}
            >
              <FolderArchive size={14} className={showFilesLibrary ? 'text-rose-700' : 'text-stone-500'} />
              <span>ملفات ومراجع</span>
              {filesLibraryCount !== null && (
                <span className="font-mono text-[11px] tabular-nums text-stone-500">
                  {filesLibraryCount}
                </span>
              )}
            </button>

            <button
              id="workbench-toggle-side-panel-btn"
              type="button"
              onClick={() =>
                onUpdateConfig(updateSidePanelConfig(config, { isOpen: !sidePanel.isOpen }))
              }
              aria-pressed={sidePanel.isOpen}
              title="إظهار أو إخفاء لوحة المشاريع الجانبية اليسرى"
              className={`h-8 flex items-center gap-1.5 px-2.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sidePanel.isOpen
                  ? 'bg-stone-100 border-stone-300 text-stone-950'
                  : 'bg-white border-stone-200 text-stone-600 hover:text-stone-900 hover:bg-stone-50'
              }`}
            >
              <PanelLeft size={14} className={sidePanel.isOpen ? 'text-amber-800' : 'text-stone-500'} />
              <span>المشاريع الجانبية</span>
              <span className="font-mono text-[11px] tabular-nums text-stone-500">
                {metrics.sideCount + metrics.referenceCount}
              </span>
            </button>

            {/* Comprehensive Options Menu */}
            <div className="relative">
              <button
                id="workbench-display-options-btn"
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsFilterMenuOpen(false);
                  setIsDisplayMenuOpen((v) => !v);
                }}
                aria-expanded={isDisplayMenuOpen}
                aria-label="خيارات وإعدادات الطاولة"
                title="خيارات وإعدادات الطاولة"
                className={`h-8 flex items-center gap-1.5 px-2.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  isDisplayMenuOpen
                    ? 'bg-stone-900 text-white border-stone-900'
                    : 'bg-white border-stone-200 text-stone-600 hover:text-stone-900 hover:bg-stone-50'
                }`}
              >
                <SlidersHorizontal size={13} />
                <span className="hidden sm:inline">خيارات</span>
              </button>

              {isDisplayMenuOpen && (
                <WorkbenchOptionsMenu
                  config={config}
                  completedCount={metrics.stageCounts.done}
                  onUpdateConfig={onUpdateConfig}
                  onClose={() => setIsDisplayMenuOpen(false)}
                />
              )}
            </div>

            <div className="w-px h-5 bg-stone-200 mx-0.5 hidden sm:block" aria-hidden="true" />

            <button
              type="button"
              onClick={onCloseWorkbench}
              className="h-8 flex items-center gap-1 px-2.5 rounded-lg text-stone-600 hover:text-stone-950 hover:bg-stone-100 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowRight size={14} />
              <span>المحرر</span>
            </button>
          </div>
        </div>
      </div>

      {/* Tier 2: Organized View Switcher & Compact Tools Bar */}
      {!showFilesLibrary && (metrics.totalEntries > 0 || isCreatingGroup || bulkSelectMode) && (
        <div className="bg-[#FAF9F6] border-b border-stone-200/80 px-5 sm:px-6 py-2 space-y-2 shrink-0">
          {metrics.totalEntries > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Right Cluster (RTL Start): Primary View Modes */}
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-0.5 p-0.5 bg-stone-200/65 rounded-lg">
                  {(
                    [
                      ['grid', 'بطاقات', LayoutGrid],
                      ['kanban', 'المراحل', Columns3],
                      ['grouped', 'بالأقسام', FolderKanban],
                      ['list', 'قائمة', List],
                    ] as const
                  ).map(([mode, label, Icon]) => (
                    <button
                      key={mode}
                      type="button"
                      data-testid={`workbench-view-${mode}`}
                      onClick={() => onUpdateConfig({ ...config, viewMode: mode })}
                      aria-pressed={config.viewMode === mode}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                        config.viewMode === mode
                          ? 'bg-white text-stone-950 shadow-2xs'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      <Icon size={13} />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Left Cluster (RTL End): Search + Unified Filter Popover + Sort + Organize Actions */}
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="relative w-44 sm:w-52">
                  <Search size={13} className="absolute right-2.5 top-2 text-stone-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="بحث في الطاولة..."
                    className="w-full h-7 pr-8 pl-6 text-xs font-medium bg-white border border-stone-200 rounded-lg focus:outline-none focus:border-stone-400 text-stone-900 placeholder:text-stone-400"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="مسح البحث"
                      className="absolute left-2 top-1.5 text-stone-400 hover:text-stone-700 cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                {/* Unified Filter Popover (Stage + Priority + Color + Group) */}
                <div className="relative">
                  <button
                    id="workbench-filter-btn"
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsDisplayMenuOpen(false);
                      setIsFilterMenuOpen((v) => !v);
                    }}
                    aria-expanded={isFilterMenuOpen}
                    className={`h-7 flex items-center gap-1.5 px-2.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      isFilterMenuOpen || activeFilterCount > 0
                        ? 'bg-stone-900 border-stone-900 text-white'
                        : 'bg-white border-stone-200 text-stone-700 hover:bg-stone-50'
                    }`}
                  >
                    <Filter size={12} />
                    <span>تصفية</span>
                    {activeFilterCount > 0 && (
                      <span className="font-mono text-[10px] tabular-nums bg-white/20 px-1 rounded">
                        {activeFilterCount}
                      </span>
                    )}
                  </button>

                  {isFilterMenuOpen && (
                    <div
                      id="workbench-filter-popover"
                      onClick={(e) => e.stopPropagation()}
                      className="absolute left-0 top-9 z-50 w-72 p-3.5 bg-white border border-stone-200 rounded-xl shadow-xl space-y-3 text-xs text-right"
                    >
                      <div className="flex items-center justify-between pb-2 border-b border-stone-100">
                        <span className="font-bold text-stone-900">تصفية المسائل</span>
                        {hasActiveFilters && (
                          <button
                            type="button"
                            onClick={clearAllFilters}
                            className="text-[11px] font-bold text-amber-800 hover:underline cursor-pointer"
                          >
                            إعادة ضبط
                          </button>
                        )}
                      </div>

                      {/* Stage Filter */}
                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-bold text-stone-500">المرحلة</label>
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            type="button"
                            onClick={() => setStageFilter('all')}
                            className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                              stageFilter === 'all'
                                ? 'bg-stone-900 text-white'
                                : 'bg-stone-100 text-stone-700 hover:bg-stone-200/70'
                            }`}
                          >
                            الكل
                          </button>
                          {WORKBENCH_STAGES.map((st) => (
                            <button
                              key={st.id}
                              type="button"
                              onClick={() => setStageFilter(stageFilter === st.id ? 'all' : st.id)}
                              className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors truncate cursor-pointer ${
                                stageFilter === st.id
                                  ? 'bg-stone-900 text-white'
                                  : 'bg-stone-100 text-stone-700 hover:bg-stone-200/70'
                              }`}
                            >
                              {st.label} ({metrics.stageCounts[st.id]})
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Priority Filter */}
                      <div className="space-y-1.5 pt-2 border-t border-stone-100">
                        <label className="block text-[11px] font-bold text-stone-500">الأولوية</label>
                        <div className="flex flex-wrap gap-1">
                          <button
                            type="button"
                            onClick={() => setPriorityFilter('all')}
                            className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                              priorityFilter === 'all'
                                ? 'bg-stone-900 text-white'
                                : 'bg-stone-100 text-stone-700 hover:bg-stone-200/70'
                            }`}
                          >
                            الكل
                          </button>
                          {WORKBENCH_PRIORITIES.map((pr) => (
                            <button
                              key={pr.id}
                              type="button"
                              onClick={() =>
                                setPriorityFilter(priorityFilter === pr.id ? 'all' : pr.id)
                              }
                              className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                                priorityFilter === pr.id
                                  ? 'bg-stone-900 text-white'
                                  : 'bg-stone-100 text-stone-700 hover:bg-stone-200/70'
                              }`}
                            >
                              {pr.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Curated Color Filter */}
                      {metrics.usedColors.length > 1 && (
                        <div className="space-y-1.5 pt-2 border-t border-stone-100">
                          <label className="block text-[11px] font-bold text-stone-500">
                            لون البطاقة
                          </label>
                          <div className="flex items-center flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => setColorFilter('all')}
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded-md cursor-pointer ${
                                colorFilter === 'all'
                                  ? 'bg-stone-900 text-white'
                                  : 'bg-stone-100 text-stone-600 hover:text-stone-900'
                              }`}
                            >
                              الكل
                            </button>
                            {metrics.usedColors.map((cKey) => (
                              <button
                                key={cKey}
                                type="button"
                                onClick={() => setColorFilter(colorFilter === cKey ? 'all' : cKey)}
                                title={WORKBENCH_COLORS[cKey].label}
                                aria-label={`تصفية باللون ${WORKBENCH_COLORS[cKey].label}`}
                                aria-pressed={colorFilter === cKey}
                                className={`w-4 h-4 rounded-full ${WORKBENCH_COLORS[cKey].dot} transition-transform cursor-pointer ${
                                  colorFilter === cKey
                                    ? 'scale-125 ring-2 ring-stone-900 ring-offset-1'
                                    : 'opacity-75 hover:opacity-100'
                                }`}
                              />
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Group Filter */}
                      {config.groups.length > 0 && (
                        <div className="space-y-1.5 pt-2 border-t border-stone-100">
                          <label className="block text-[11px] font-bold text-stone-500">القسم</label>
                          <select
                            value={groupFilter}
                            onChange={(e) => setGroupFilter(e.target.value)}
                            aria-label="تصفية حسب القسم"
                            className="w-full px-2.5 py-1.5 rounded-lg bg-stone-50 border border-stone-200 text-xs font-semibold text-stone-800 focus:outline-none focus:border-stone-400 cursor-pointer"
                          >
                            <option value="all">جميع الأقسام</option>
                            {config.groups.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.name}
                              </option>
                            ))}
                            <option value="ungrouped">بدون قسم</option>
                          </select>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Compact Sort Selector */}
                <div className="h-7 flex items-center gap-1 px-2 bg-white border border-stone-200 rounded-lg text-xs font-semibold text-stone-700">
                  <ArrowUpDown size={12} className="text-stone-400 shrink-0" />
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as WorkbenchSortBy)}
                    aria-label="ترتيب طاولة العمل"
                    className="bg-transparent focus:outline-none cursor-pointer text-xs"
                  >
                    <option value="manual">يدوي</option>
                    <option value="recent">الأحدث</option>
                    <option value="priority">الأولوية</option>
                    <option value="progress">الإنجاز</option>
                    <option value="words">الكلمات</option>
                    <option value="color">اللون</option>
                    <option value="title">أبجدياً</option>
                  </select>
                </div>

                <div className="w-px h-4 bg-stone-200 mx-0.5 hidden sm:block" aria-hidden="true" />

                <button
                  id="workbench-new-group-btn"
                  type="button"
                  onClick={() => setIsCreatingGroup((v) => !v)}
                  className={`h-7 flex items-center gap-1 px-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    isCreatingGroup
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:text-stone-950 hover:bg-stone-200/60'
                  }`}
                >
                  <FolderKanban size={13} />
                  <span>قسم جديد</span>
                </button>

                <button
                  id="workbench-bulk-select-btn"
                  type="button"
                  onClick={toggleBulkMode}
                  aria-pressed={bulkSelectMode}
                  title="تحديد عدة بطاقات لنقلها أو تغيير حالتها دفعة واحدة"
                  className={`h-7 flex items-center gap-1 px-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    bulkSelectMode
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:text-stone-950 hover:bg-stone-200/60'
                  }`}
                >
                  <CheckSquare size={13} />
                  <span>تحديد</span>
                </button>
              </div>
            </div>
          )}

        {/* Inline New Group Form */}
        {isCreatingGroup && (
          <form
            onSubmit={handleCreateGroup}
            className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-amber-50/70 border border-amber-200/90"
          >
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="اسم القسم الجديد (مثال: أبحاث الأسبوع، رسائل ومقالات)..."
              autoFocus
              className="flex-1 min-w-[200px] px-3 py-1.5 text-xs font-bold bg-white border border-amber-300 rounded-lg text-stone-900 focus:outline-none focus:border-amber-600"
            />
            <div className="flex items-center gap-1.5">
              {WORKBENCH_COLOR_ORDER.map((cKey) => (
                <button
                  key={cKey}
                  type="button"
                  onClick={() => setNewGroupColor(cKey)}
                  title={WORKBENCH_COLORS[cKey].label}
                  aria-label={`لون القسم ${WORKBENCH_COLORS[cKey].label}`}
                  className={`w-4 h-4 rounded-full ${WORKBENCH_COLORS[cKey].dot} cursor-pointer transition-transform ${
                    newGroupColor === cKey
                      ? 'scale-125 ring-2 ring-stone-900 ring-offset-1'
                      : 'opacity-65 hover:opacity-100'
                  }`}
                />
              ))}
            </div>
            <button
              type="submit"
              disabled={!newGroupName.trim()}
              className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 disabled:opacity-45 text-white text-xs font-extrabold cursor-pointer"
            >
              إنشاء القسم
            </button>
            <button
              type="button"
              onClick={() => setIsCreatingGroup(false)}
              className="px-2.5 py-1.5 rounded-lg bg-white border border-stone-200 text-stone-600 text-xs font-bold cursor-pointer"
            >
              إلغاء
            </button>
          </form>
        )}

        {/* Bulk Actions Toolbar */}
        {bulkSelectMode && (
          <div
            data-testid="workbench-bulk-bar"
            className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-stone-900 text-white text-xs"
          >
            <div className="flex items-center gap-2">
              <span className="font-extrabold tabular-nums">
                المحدد: {selectedIds.size}
              </span>
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(new Set(allResolvedItems.map((i) => i.entry.masalaId)))
                }
                className="px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 font-bold cursor-pointer"
              >
                تحديد الكل ({allResolvedItems.length})
              </button>
              {selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 font-semibold cursor-pointer"
                >
                  إلغاء التحديد
                </button>
              )}
            </div>

            {selectedIds.size > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {WORKBENCH_ZONES.map((z) => (
                  <button
                    key={z.id}
                    type="button"
                    onClick={() => {
                      onUpdateConfig(
                        bulkUpdateWorkbenchEntries(config, [...selectedIds], { zone: z.id })
                      );
                      setSelectedIds(new Set());
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-amber-600 font-bold transition-colors whitespace-nowrap cursor-pointer"
                  >
                    نقل ← {z.shortLabel}
                  </button>
                ))}

                <select
                  defaultValue=""
                  aria-label="تغيير مرحلة المحدد"
                  onChange={(e) => {
                    if (!e.target.value) return;
                    onUpdateConfig(
                      bulkUpdateWorkbenchEntries(config, [...selectedIds], {
                        stage: e.target.value as WorkbenchStage,
                      })
                    );
                    e.target.value = '';
                  }}
                  className="px-2 py-1 rounded-lg bg-stone-800 border border-stone-700 text-white font-bold cursor-pointer"
                >
                  <option value="">تعيين المرحلة...</option>
                  {WORKBENCH_STAGES.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.label}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => {
                    onUpdateConfig(bulkRemoveWorkbenchEntries(config, [...selectedIds]));
                    setSelectedIds(new Set());
                  }}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
                >
                  <Trash2 size={12} />
                  <span>إزالة</span>
                </button>
              </div>
            )}
          </div>
        )}

        </div>
      )}

      {/* Multi-Zone Workspace Split OR Workbench Files & PDFs Shelf */}
      {showFilesLibrary ? (
        <WorkbenchFilesLibrary
          onOpenMasala={(masalaId) => {
            setShowFilesLibrary(false);
            onOpenMasala(masalaId);
          }}
          onPrefetchMasala={onPrefetchMasala}
          onCountChange={setFilesLibraryCount}
        />
      ) : (
      <div
        ref={workspaceCanvasRef}
        className="relative flex-1 flex overflow-hidden min-h-0 min-w-0"
      >
        {/* MAIN SQUARE AREA (Right/Center in RTL) */}
        <div
          id="workbench-main-square"
          data-testid="workbench-main-square"
          onDragOver={(e) => {
            if (!draggedId) return;
            e.preventDefault();
            setDragOverZone('main');
          }}
          onDragLeave={(e) => {
            const rel = e.relatedTarget as Node | null;
            if (rel && e.currentTarget.contains(rel)) return;
            if (dragOverZone === 'main') setDragOverZone(null);
          }}
          onDrop={(e) => {
            if (!draggedId) return;
            e.preventDefault();
            const entry = config.entries.find((x) => x.masalaId === draggedId);
            if (entry && (entry.zone || 'main') !== 'main') {
              handleDropMasalaToZone(draggedId, 'main');
            } else {
              clearDragState();
            }
          }}
          className={`flex-1 overflow-y-auto custom-scrollbar px-5 sm:px-6 py-5 min-w-0 transition-colors ${
            dragOverZone === 'main' ? 'bg-amber-50/40' : ''
          }`}
        >
          <div className="max-w-[1380px] mx-auto space-y-5">
            {/* TOP FOCUS SPOTLIGHT DOCK (التركيز الحالي) */}
            {showFocusDockStrip && (
              <section
                id="workbench-focus-dock"
                data-testid="workbench-focus-dock"
                onDragOver={(e) => {
                  if (!draggedId) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setDragOverZone('focus');
                }}
                onDragLeave={(e) => {
                  const rel = e.relatedTarget as Node | null;
                  if (rel && e.currentTarget.contains(rel)) return;
                  if (dragOverZone === 'focus') setDragOverZone(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const id = draggedId || e.dataTransfer.getData('text/plain');
                  if (id) handleDropMasalaToZone(id, 'focus');
                }}
                className={`rounded-2xl border p-4 transition-colors ${
                  dragOverZone === 'focus'
                    ? 'bg-amber-50/70 border-amber-500 ring-2 ring-amber-400/40'
                    : 'bg-white border-stone-200/90'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2 text-xs font-extrabold text-stone-800">
                    <Target size={14} className="text-amber-700" />
                    <span>شريط التركيز الحالي</span>
                    <span className="font-mono text-stone-400 tabular-nums">
                      ({focusItems.length})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPickerState({ open: true, zone: 'focus' })}
                    className="flex items-center gap-1 px-2 py-1 rounded-lg text-stone-600 hover:text-stone-950 hover:bg-stone-100 text-[11px] font-bold transition-colors cursor-pointer"
                  >
                    <Plus size={12} />
                    <span>إضافة</span>
                  </button>
                </div>

                {focusItems.length === 0 ? (
                  <div className="py-3 text-center text-xs font-semibold text-stone-500 border border-dashed border-stone-300 rounded-xl bg-stone-50/60">
                    أفلت المسألة هنا لتثبيتها في شريط التركيز الحالي بالأعلى
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                    {focusItems.map((it) => (
                      <WorkbenchCard
                        key={it.entry.masalaId}
                        item={it}
                        config={config}
                        variant="focus"
                        isCurrent={currentMasalaId === it.masala.id}
                        isEditing={editingEntryId === it.entry.masalaId}
                        isSelected={selectedIds.has(it.entry.masalaId)}
                        bulkSelectMode={bulkSelectMode}
                        isDragged={draggedId === it.entry.masalaId}
                        isDragTarget={dragOverId === it.entry.masalaId}
                        onToggleSelect={toggleSelectItem}
                        onToggleEdit={(id) => setEditingEntryId((p) => (p === id ? null : id))}
                        onUpdateConfig={onUpdateConfig}
                        onOpenMasala={onOpenMasala}
                        onPeekMasala={(item) => setPeekMasalaId(item.masala.id)}
                        onPrefetchMasala={onPrefetchMasala}
                        onManualReorderTriggered={() => setSortBy('manual')}
                        onDragStart={handleCardDragStart}
                        onDragOver={handleCardDragOver}
                        onDragLeave={() => setDragOverId(null)}
                        onDrop={handleCardDrop}
                      />
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* MAIN BOARD HEADER & DROP BANNER */}
            {metrics.totalEntries > 0 && (
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 text-xs font-extrabold text-stone-700 shrink-0">
                  <LayoutGrid size={13} className="text-stone-500" />
                  <span>المساحة الرئيسية</span>
                  <span className="font-mono text-stone-400 tabular-nums">({mainItems.length})</span>
                </div>
                <div className="flex-1 h-px bg-stone-200/80" aria-hidden="true" />
                {dragOverZone === 'main' && draggedId && (
                  <span className="text-xs font-bold text-amber-900 bg-amber-100/90 px-2.5 py-0.5 rounded-md shrink-0">
                    أفلت هنا للنقل إلى المساحة الرئيسية
                  </span>
                )}
              </div>
            )}

            {/* MAIN SQUARE CONTENT STATES */}
            {metrics.totalEntries === 0 ? (
              /* Rich Empty State with Multi-Zone Quick Add Suggestions */
              <div className="py-8 px-6 max-w-2xl mx-auto text-center space-y-6">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-100/90 text-amber-800 flex items-center justify-center">
                  <Layers size={28} />
                </div>
                <div className="space-y-2">
                  <h3 className="font-serif font-extrabold text-2xl text-stone-900">
                    طاولة عملك متعددة المناطق جاهزة
                  </h3>
                  <p className="text-sm font-medium text-stone-600 leading-relaxed max-w-lg mx-auto">
                    ضع مسائلك الأساسية في المساحة الرئيسية، وأضف المشاريع الجانبية والمراجع في
                    اللوحة اليسرى المتحركة، مع إمكانية السحب والإفلات والمراحل والمهام الفرعية.
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPickerState({ open: true, zone: 'main' })}
                    className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-sm font-extrabold transition-colors cursor-pointer"
                  >
                    <Plus size={16} />
                    <span>إضافة للمساحة الرئيسية</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPickerState({ open: true, zone: 'side' })}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-stone-200 hover:border-amber-400 text-stone-800 text-sm font-bold transition-colors cursor-pointer"
                  >
                    <PanelLeft size={15} className="text-amber-800" />
                    <span>إضافة مشروع جانبي</span>
                  </button>
                </div>

                {quickSuggestions.length > 0 && (
                  <div className="pt-5 border-t border-stone-200/80 space-y-3 text-right">
                    <div className="text-xs font-extrabold text-stone-500 text-center">
                      أو أضف مباشرة من آخر المسائل التي عملت عليها:
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {quickSuggestions.map((m) => {
                        const f = m.folderId ? folderMap.get(m.folderId) : undefined;
                        return (
                          <div
                            key={m.id}
                            className="flex items-center justify-between gap-2 p-3 rounded-xl bg-white border border-stone-200/90 text-right"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-serif font-bold text-sm text-stone-900 truncate">
                                {m.title || 'مسألة بدون عنوان'}
                              </div>
                              {f && (
                                <div className="text-[11px] font-semibold text-stone-500 truncate">
                                  {f.name}
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateConfig(addMasalaToWorkbench(config, m.id, { zone: 'main' }))
                                }
                                className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 text-[11px] font-extrabold transition-colors cursor-pointer"
                              >
                                + رئيسي
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateConfig(addMasalaToWorkbench(config, m.id, { zone: 'side' }))
                                }
                                className="px-2 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 text-[11px] font-bold transition-colors cursor-pointer"
                              >
                                + جانبي
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : mainItems.length === 0 ? (
              <div className="py-12 px-6 text-center space-y-3 border border-dashed border-stone-300/90 rounded-2xl bg-white/70">
                <p className="text-sm font-bold text-stone-700">
                  {hasActiveFilters
                    ? 'لا توجد مسائل في المساحة الرئيسية تطابق التصفية الحالية'
                    : 'المساحة الرئيسية فارغة حالياً — جميع مسائلك موجودة في اللوحة الجانبية أو شريط التركيز'}
                </p>
                <div className="flex items-center justify-center gap-2">
                  {hasActiveFilters ? (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="text-xs font-extrabold text-amber-800 hover:underline cursor-pointer"
                    >
                      إلغاء جميع الفلاتر
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPickerState({ open: true, zone: 'main' })}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-extrabold cursor-pointer"
                    >
                      <Plus size={14} />
                      <span>إضافة مسائل للمساحة الرئيسية</span>
                    </button>
                  )}
                </div>
              </div>
            ) : config.viewMode === 'kanban' ? (
              /* KANBAN STAGES VIEW (4 drag-and-drop columns) */
              <div
                data-testid="workbench-kanban-board"
                className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5 items-start"
              >
                {WORKBENCH_STAGES.map((stage) => {
                  const stageItems = mainItems.filter(
                    (it) => (it.entry.stage || 'active') === stage.id
                  );
                  const isStageDrop = dragOverStage === stage.id;
                  return (
                    <div
                      key={stage.id}
                      data-testid={`workbench-stage-col-${stage.id}`}
                      onDragOver={(e) => {
                        if (!draggedId) return;
                        e.preventDefault();
                        e.stopPropagation();
                        setDragOverStage(stage.id);
                      }}
                      onDragLeave={(e) => {
                        const rel = e.relatedTarget as Node | null;
                        if (rel && e.currentTarget.contains(rel)) return;
                        if (dragOverStage === stage.id) setDragOverStage(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const id = draggedId || e.dataTransfer.getData('text/plain');
                        if (id) handleDropMasalaToStage(id, stage.id);
                      }}
                      className={`rounded-2xl border p-3 space-y-2.5 min-h-[220px] transition-colors ${
                        isStageDrop
                          ? 'bg-amber-50/70 border-amber-500 ring-2 ring-amber-400/35'
                          : 'bg-stone-100/75 border-stone-200/80'
                      }`}
                    >
                      <div className="flex items-center justify-between px-1 pb-2 border-b border-stone-200/80">
                        <span className={`text-xs font-extrabold ${stage.accentText}`}>
                          {stage.label}
                        </span>
                        <span className="text-xs font-mono font-semibold text-stone-400 tabular-nums">
                          {stageItems.length}
                        </span>
                      </div>

                      {stageItems.length === 0 ? (
                        <div className="py-8 text-center text-[11px] font-medium text-stone-400 border border-dashed border-stone-200/90 rounded-xl bg-white/40">
                          اسحب أي مسألة إلى هنا
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {stageItems.map((it) => (
                            <WorkbenchCard
                              key={it.entry.masalaId}
                              item={it}
                              config={config}
                              variant="kanban"
                              isCurrent={currentMasalaId === it.masala.id}
                              isEditing={editingEntryId === it.entry.masalaId}
                              isSelected={selectedIds.has(it.entry.masalaId)}
                              bulkSelectMode={bulkSelectMode}
                              isDragged={draggedId === it.entry.masalaId}
                              isDragTarget={dragOverId === it.entry.masalaId}
                              onToggleSelect={toggleSelectItem}
                              onToggleEdit={(id) =>
                                setEditingEntryId((p) => (p === id ? null : id))
                              }
                              onUpdateConfig={onUpdateConfig}
                              onOpenMasala={onOpenMasala}
                              onPeekMasala={(item) => setPeekMasalaId(item.masala.id)}
                              onPrefetchMasala={onPrefetchMasala}
                              onManualReorderTriggered={() => setSortBy('manual')}
                              onDragStart={handleCardDragStart}
                              onDragOver={handleCardDragOver}
                              onDragLeave={() => setDragOverId(null)}
                              onDrop={handleCardDrop}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : config.viewMode === 'grouped' ? (
              /* GROUPED SECTIONS VIEW (drag-and-drop onto any group) */
              <div className="space-y-6">
                {groupedSections.map(({ group, items }) => {
                  const isCollapsed = Boolean(group?.collapsed);
                  const gColor = group ? WORKBENCH_COLORS[group.color] : WORKBENCH_COLORS.slate;
                  const gKey = group ? group.id : 'ungrouped';
                  const isGroupDrop = dragOverGroupId === gKey;
                  return (
                    <section
                      key={gKey}
                      onDragOver={(e) => {
                        if (!draggedId) return;
                        e.preventDefault();
                        e.stopPropagation();
                        setDragOverGroupId(gKey);
                      }}
                      onDragLeave={(e) => {
                        const rel = e.relatedTarget as Node | null;
                        if (rel && e.currentTarget.contains(rel)) return;
                        if (dragOverGroupId === gKey) setDragOverGroupId(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const id = draggedId || e.dataTransfer.getData('text/plain');
                        if (id) handleDropMasalaToGroup(id, group ? group.id : null);
                      }}
                      className={`space-y-3 rounded-2xl p-2 -mx-2 transition-colors ${
                        isGroupDrop ? 'bg-amber-50/75 ring-2 ring-amber-400/50' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-200/80">
                        <div className="flex items-center gap-2 min-w-0">
                          {group && (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateConfig(
                                  updateWorkbenchGroup(config, group.id, { collapsed: !isCollapsed })
                                )
                              }
                              aria-expanded={!isCollapsed}
                              aria-label={isCollapsed ? `توسيع ${group.name}` : `طي ${group.name}`}
                              className="p-1 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
                            >
                              {isCollapsed ? <ChevronLeft size={15} /> : <ChevronDown size={15} />}
                            </button>
                          )}
                          <span className={`w-2.5 h-2.5 rounded-sm shrink-0 ${gColor.dot}`} />
                          <h3 className="font-serif font-extrabold text-base text-stone-900 truncate">
                            {group ? group.name : 'مسائل عامة (بدون قسم)'}
                          </h3>
                          <span className="text-xs font-mono font-bold text-stone-400 tabular-nums">
                            ({items.length})
                          </span>
                        </div>

                        {group && (
                          <button
                            type="button"
                            onClick={() => onUpdateConfig(deleteWorkbenchGroup(config, group.id))}
                            title="حذف هذا القسم (تبقى المسائل في طاولة العمل بدون قسم)"
                            aria-label={`حذف قسم ${group.name}`}
                            className="p-1 text-stone-400 hover:text-rose-600 rounded transition-colors cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>

                      {!isCollapsed &&
                        (items.length === 0 ? (
                          <p className="text-xs text-stone-400 pr-2 py-2">
                            اسحب أي بطاقة إلى هنا أو خصّص قسمها من أيقونة التخصيص.
                          </p>
                        ) : (
                          <div className={mainGridClass}>
                            {items.map((it) => (
                              <WorkbenchCard
                                key={it.entry.masalaId}
                                item={it}
                                config={config}
                                variant="grid"
                                isCurrent={currentMasalaId === it.masala.id}
                                isEditing={editingEntryId === it.entry.masalaId}
                                isSelected={selectedIds.has(it.entry.masalaId)}
                                bulkSelectMode={bulkSelectMode}
                                isDragged={draggedId === it.entry.masalaId}
                                isDragTarget={dragOverId === it.entry.masalaId}
                                onToggleSelect={toggleSelectItem}
                                onToggleEdit={(id) =>
                                  setEditingEntryId((p) => (p === id ? null : id))
                                }
                                onUpdateConfig={onUpdateConfig}
                                onOpenMasala={onOpenMasala}
                                onPeekMasala={(item) => setPeekMasalaId(item.masala.id)}
                                onPrefetchMasala={onPrefetchMasala}
                                onManualReorderTriggered={() => setSortBy('manual')}
                                onDragStart={handleCardDragStart}
                                onDragOver={handleCardDragOver}
                                onDragLeave={() => setDragOverId(null)}
                                onDrop={handleCardDrop}
                              />
                            ))}
                          </div>
                        ))}
                    </section>
                  );
                })}
              </div>
            ) : config.viewMode === 'list' ? (
              /* HIGH-DENSITY LIST VIEW */
              <div className="space-y-2">
                {mainItems.map((it) => (
                  <WorkbenchCard
                    key={it.entry.masalaId}
                    item={it}
                    config={config}
                    variant="list"
                    isCurrent={currentMasalaId === it.masala.id}
                    isEditing={editingEntryId === it.entry.masalaId}
                    isSelected={selectedIds.has(it.entry.masalaId)}
                    bulkSelectMode={bulkSelectMode}
                    isDragged={draggedId === it.entry.masalaId}
                    isDragTarget={dragOverId === it.entry.masalaId}
                    onToggleSelect={toggleSelectItem}
                    onToggleEdit={(id) => setEditingEntryId((p) => (p === id ? null : id))}
                    onUpdateConfig={onUpdateConfig}
                    onOpenMasala={onOpenMasala}
                    onPeekMasala={(item) => setPeekMasalaId(item.masala.id)}
                    onPrefetchMasala={onPrefetchMasala}
                    onManualReorderTriggered={() => setSortBy('manual')}
                    onDragStart={handleCardDragStart}
                    onDragOver={handleCardDragOver}
                    onDragLeave={() => setDragOverId(null)}
                    onDrop={handleCardDrop}
                  />
                ))}
              </div>
            ) : (
              /* DEFAULT MAIN SQUARE GRID VIEW */
              <div className={mainGridClass}>
                {mainItems.map((it) => (
                  <WorkbenchCard
                    key={it.entry.masalaId}
                    item={it}
                    config={config}
                    variant="grid"
                    isCurrent={currentMasalaId === it.masala.id}
                    isEditing={editingEntryId === it.entry.masalaId}
                    isSelected={selectedIds.has(it.entry.masalaId)}
                    bulkSelectMode={bulkSelectMode}
                    isDragged={draggedId === it.entry.masalaId}
                    isDragTarget={dragOverId === it.entry.masalaId}
                    onToggleSelect={toggleSelectItem}
                    onToggleEdit={(id) => setEditingEntryId((p) => (p === id ? null : id))}
                    onUpdateConfig={onUpdateConfig}
                    onOpenMasala={onOpenMasala}
                    onPeekMasala={(item) => setPeekMasalaId(item.masala.id)}
                    onPrefetchMasala={onPrefetchMasala}
                    onManualReorderTriggered={() => setSortBy('manual')}
                    onDragStart={handleCardDragStart}
                    onDragOver={handleCardDragOver}
                    onDragLeave={() => setDragOverId(null)}
                    onDrop={handleCardDrop}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        {/* MOVING LEFT PANEL: Side Projects & Quick References (visual LEFT in RTL!) */}
        <WorkbenchSidePanel
          config={config}
          sideItems={sideItems}
          referenceItems={referenceItems}
          currentMasalaId={currentMasalaId}
          editingEntryId={editingEntryId}
          selectedIds={selectedIds}
          bulkSelectMode={bulkSelectMode}
          draggedId={draggedId}
          dragOverId={dragOverId}
          workspaceRef={workspaceCanvasRef}
          onUpdateConfig={onUpdateConfig}
          onOpenPickerForZone={(zone) => setPickerState({ open: true, zone })}
          onToggleEdit={(id) => setEditingEntryId((p) => (p === id ? null : id))}
          onToggleSelect={toggleSelectItem}
          onOpenMasala={onOpenMasala}
          onPeekMasala={(item) => setPeekMasalaId(item.masala.id)}
          onPrefetchMasala={onPrefetchMasala}
          onDropMasalaToZone={handleDropMasalaToZone}
          onCardDragStart={handleCardDragStart}
          onCardDragOver={handleCardDragOver}
          onCardDragLeave={() => setDragOverId(null)}
          onCardDrop={handleCardDrop}
        />
      </div>
      )}

      {/* Multi-Zone Add Masail Picker Modal */}
      {pickerState.open && (
        <WorkbenchPickerModal
          config={config}
          activeMasail={activeMasail}
          folders={folders}
          folderMap={folderMap}
          initialZone={pickerState.zone}
          totalEntriesCount={metrics.totalEntries}
          onUpdateConfig={onUpdateConfig}
          onClose={() => setPickerState((p) => ({ ...p, open: false }))}
        />
      )}

      {/* Quick Peek Preview Modal */}
      {peekItem && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setPeekMasalaId(null)}
        >
          <div
            id="workbench-peek-modal"
            onClick={(e) => e.stopPropagation()}
            dir="rtl"
            className="w-full max-w-xl max-h-[82vh] bg-white border border-stone-200 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
          >
            <div className={`h-1.5 w-full ${peekItem.colorSpec.topBar}`} />
            <div className="px-5 py-4 border-b border-stone-100 flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-stone-500">
                  <span className="font-bold text-stone-700">
                    {WORKBENCH_ZONE_MAP[peekItem.entry.zone || 'main'].label}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className={WORKBENCH_STAGE_MAP[peekItem.entry.stage || 'active'].accentText}>
                    {WORKBENCH_STAGE_MAP[peekItem.entry.stage || 'active'].label}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className={WORKBENCH_PRIORITY_MAP[peekItem.entry.priority || 'normal'].textClass}>
                    أولوية {WORKBENCH_PRIORITY_MAP[peekItem.entry.priority || 'normal'].label}
                  </span>
                  {peekItem.folder && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{peekItem.folder.name}</span>
                    </>
                  )}
                </div>
                <h3 className="font-serif font-extrabold text-xl text-stone-950">
                  {peekItem.masala.title || 'مسألة بدون عنوان'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPeekMasalaId(null)}
                aria-label="إغلاق المعاينة"
                className="p-1.5 rounded-lg text-stone-400 hover:text-stone-900 hover:bg-stone-100 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-4 text-sm">
              {peekItem.entry.note && (
                <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/80 text-xs font-semibold text-stone-800 flex items-start gap-2">
                  <StickyNote size={14} className="text-amber-700 shrink-0 mt-0.5" />
                  <span>{peekItem.entry.note}</span>
                </div>
              )}

              {peekItem.entry.checklist && peekItem.entry.checklist.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-extrabold text-stone-600">مهام البحث</div>
                  <div className="space-y-1">
                    {peekItem.entry.checklist.map((task) => (
                      <button
                        key={task.id}
                        type="button"
                        onClick={() =>
                          onUpdateConfig(
                            toggleChecklistItem(config, peekItem.entry.masalaId, task.id)
                          )
                        }
                        className="w-full flex items-center gap-2 p-2 rounded-lg bg-stone-50 hover:bg-stone-100 text-right text-xs cursor-pointer"
                      >
                        {task.done ? (
                          <CheckSquare size={14} className="text-emerald-700 shrink-0" />
                        ) : (
                          <Square size={14} className="text-stone-400 shrink-0" />
                        )}
                        <span
                          className={
                            task.done ? 'line-through text-stone-400' : 'text-stone-800 font-semibold'
                          }
                        >
                          {task.text}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="text-xs font-extrabold text-stone-600 flex items-center justify-between tabular-nums">
                  <span>مقتطف من المسألة</span>
                  <span className="font-mono text-stone-400">{peekItem.wordCount} كلمة</span>
                </div>
                <p className="text-sm text-stone-700 leading-relaxed whitespace-pre-wrap bg-stone-50 p-3.5 rounded-xl border border-stone-200/70">
                  {peekItem.masala.plainText
                    ? extractPlainSnippet(peekItem.masala.plainText, 650)
                    : peekItem.masala.snippet || 'لا يوجد نص محفوظ بعد في هذه المسألة.'}
                </p>
              </div>

              {/* Quick Zone Transfer Row */}
              <div className="space-y-1.5 pt-2 border-t border-stone-100">
                <div className="text-xs font-extrabold text-stone-600">نقل سريع إلى منطقة أخرى</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {WORKBENCH_ZONES.map((z) => {
                    const active = (peekItem.entry.zone || 'main') === z.id;
                    return (
                      <button
                        key={z.id}
                        type="button"
                        onClick={() =>
                          onUpdateConfig(moveMasalaToZone(config, peekItem.entry.masalaId, z.id))
                        }
                        className={`px-2 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                          active
                            ? 'bg-stone-900 text-white'
                            : 'bg-stone-100 hover:bg-stone-200 text-stone-700'
                        }`}
                      >
                        {z.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-stone-100 bg-stone-50/70 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setPeekMasalaId(null)}
                className="px-3.5 py-2 rounded-xl bg-white border border-stone-200 text-stone-700 text-xs font-bold hover:bg-stone-100 cursor-pointer"
              >
                إغلاق
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = peekItem.masala.id;
                  setPeekMasalaId(null);
                  onOpenMasala(id);
                }}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-extrabold cursor-pointer"
              >
                <BookMarked size={14} />
                <span>فتح المسألة في المحرر</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
