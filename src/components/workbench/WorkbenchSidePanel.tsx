import React, { useEffect, useRef, useState } from 'react';
import {
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Move,
  Plus,
  BookMarked,
  Layers,
  StickyNote,
  ChevronDown,
  ChevronUp,
  Minimize2,
  Maximize2,
  Pin,
} from 'lucide-react';
import {
  WorkbenchConfig,
  WorkbenchSidePanelConfig,
  WorkbenchZoneId,
} from '../../types';
import {
  ResolvedWorkbenchItem,
  sanitizeSidePanelConfig,
  updateSidePanelConfig,
} from '../../utils/workbenchHelpers';
import { WorkbenchCard } from './WorkbenchCard';

interface WorkbenchSidePanelProps {
  config: WorkbenchConfig;
  sideItems: ResolvedWorkbenchItem[];
  referenceItems: ResolvedWorkbenchItem[];
  currentMasalaId: string | null;
  editingEntryId: string | null;
  selectedIds: Set<string>;
  bulkSelectMode: boolean;
  draggedId: string | null;
  dragOverId: string | null;
  workspaceRef: React.RefObject<HTMLDivElement | null>;
  onUpdateConfig: (next: WorkbenchConfig) => void;
  onOpenPickerForZone: (zone: WorkbenchZoneId) => void;
  onToggleEdit: (masalaId: string) => void;
  onToggleSelect: (masalaId: string) => void;
  onOpenMasala: (masalaId: string) => void;
  onPeekMasala: (item: ResolvedWorkbenchItem) => void;
  onPrefetchMasala?: (masalaId: string, immediate?: boolean) => void;
  onDropMasalaToZone: (masalaId: string, zone: WorkbenchZoneId) => void;
  onCardDragStart: (e: React.DragEvent, masalaId: string) => void;
  onCardDragOver: (e: React.DragEvent, targetId: string) => void;
  onCardDragLeave: () => void;
  onCardDrop: (e: React.DragEvent, targetId: string) => void;
}

export const WorkbenchSidePanel: React.FC<WorkbenchSidePanelProps> = ({
  config,
  sideItems,
  referenceItems,
  currentMasalaId,
  editingEntryId,
  selectedIds,
  bulkSelectMode,
  draggedId,
  dragOverId,
  workspaceRef,
  onUpdateConfig,
  onOpenPickerForZone,
  onToggleEdit,
  onToggleSelect,
  onOpenMasala,
  onPeekMasala,
  onPrefetchMasala,
  onDropMasalaToZone,
  onCardDragStart,
  onCardDragOver,
  onCardDragLeave,
  onCardDrop,
}) => {
  const sp: WorkbenchSidePanelConfig = sanitizeSidePanelConfig(config.sidePanel);
  const [isDropActive, setIsDropActive] = useState(false);
  const [isScratchpadOpen, setIsScratchpadOpen] = useState(Boolean(sp.scratchpad?.trim()));
  const [liveWidth, setLiveWidth] = useState<number>(sp.width);
  const [liveFloatPos, setLiveFloatPos] = useState<{ x: number; y: number }>({
    x: sp.floatX ?? 24,
    y: sp.floatY ?? 96,
  });
  const [isMovingFloat, setIsMovingFloat] = useState(false);
  const [isResizing, setIsResizing] = useState(false);

  const configRef = useRef(config);
  configRef.current = config;

  useEffect(() => {
    if (!isResizing) setLiveWidth(sp.width);
  }, [sp.width, isResizing]);

  useEffect(() => {
    if (!isMovingFloat) {
      setLiveFloatPos({ x: sp.floatX ?? 24, y: sp.floatY ?? 96 });
    }
  }, [sp.floatX, sp.floatY, isMovingFloat]);

  const targetDropZone: WorkbenchZoneId =
    sp.activeTab === 'reference' ? 'reference' : 'side';

  const visibleItems =
    sp.activeTab === 'side'
      ? sideItems
      : sp.activeTab === 'reference'
        ? referenceItems
        : [...sideItems, ...referenceItems];

  const totalSecondaryCount = sideItems.length + referenceItems.length;

  // Smooth pointer drag-to-resize handle (right border of the left panel)
  const handleStartResize = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = liveWidth;
    setIsResizing(true);

    const onMove = (ev: PointerEvent) => {
      // Panel is on the visual left, so dragging right increases width
      const delta = ev.clientX - startX;
      const clamped = Math.max(260, Math.min(520, Math.round(startW + delta)));
      setLiveWidth(clamped);
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const delta = ev.clientX - startX;
      const finalW = Math.max(260, Math.min(520, Math.round(startW + delta)));
      setIsResizing(false);
      setLiveWidth(finalW);
      onUpdateConfig(updateSidePanelConfig(configRef.current, { width: finalW }));
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Smooth pointer drag-to-move for Floating Mode
  const handleStartFloatDrag = (e: React.PointerEvent) => {
    if (sp.mode !== 'floating') return;
    if ((e.target as HTMLElement)?.closest('button, input, textarea, select')) return;
    e.preventDefault();
    const startMouseX = e.clientX;
    const startMouseY = e.clientY;
    const startX = liveFloatPos.x;
    const startY = liveFloatPos.y;
    setIsMovingFloat(true);

    const bounds = workspaceRef.current?.getBoundingClientRect();
    const maxX = bounds ? Math.max(16, bounds.width - liveWidth - 12) : 960;
    const maxY = bounds ? Math.max(16, bounds.height - 160) : 580;

    const onMove = (ev: PointerEvent) => {
      const nx = Math.max(12, Math.min(maxX, Math.round(startX + (ev.clientX - startMouseX))));
      const ny = Math.max(12, Math.min(maxY, Math.round(startY + (ev.clientY - startMouseY))));
      setLiveFloatPos({ x: nx, y: ny });
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const nx = Math.max(12, Math.min(maxX, Math.round(startX + (ev.clientX - startMouseX))));
      const ny = Math.max(12, Math.min(maxY, Math.round(startY + (ev.clientY - startMouseY))));
      setIsMovingFloat(false);
      setLiveFloatPos({ x: nx, y: ny });
      onUpdateConfig(updateSidePanelConfig(configRef.current, { floatX: nx, floatY: ny }));
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handlePanelDragOver = (e: React.DragEvent) => {
    if (!draggedId) return;
    e.preventDefault();
    setIsDropActive(true);
  };

  const handlePanelDragLeave = (e: React.DragEvent) => {
    const related = e.relatedTarget as Node | null;
    if (related && e.currentTarget.contains(related)) return;
    setIsDropActive(false);
  };

  const handlePanelDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDropActive(false);
    const id = draggedId || e.dataTransfer.getData('text/plain');
    if (id) {
      onDropMasalaToZone(id, targetDropZone);
    }
  };

  // Collapsed slim rail at the left edge (doubles as a live drag-drop target!)
  if (!sp.isOpen) {
    return (
      <aside
        id="workbench-side-panel-rail"
        data-testid="workbench-side-panel-collapsed"
        onDragOver={handlePanelDragOver}
        onDragLeave={handlePanelDragLeave}
        onDrop={handlePanelDrop}
        className={`shrink-0 w-12 border-r border-stone-200/90 flex flex-col items-center py-4 gap-3 transition-colors ${
          isDropActive ? 'bg-amber-100/90 border-amber-500' : 'bg-stone-50/90 hover:bg-stone-100/80'
        }`}
      >
        <button
          id="workbench-side-panel-expand-btn"
          type="button"
          onClick={() => onUpdateConfig(updateSidePanelConfig(config, { isOpen: true }))}
          title="فتح لوحة المشاريع الجانبية والمراجع"
          aria-label="فتح لوحة المشاريع الجانبية"
          className="p-2 rounded-xl bg-white border border-stone-200 text-stone-700 hover:text-amber-900 hover:border-amber-400 transition-colors cursor-pointer"
        >
          <PanelLeftOpen size={16} />
        </button>

        <span className="text-[11px] font-mono font-extrabold text-amber-900 bg-amber-100 px-1.5 py-0.5 rounded-md tabular-nums">
          {totalSecondaryCount}
        </span>

        <button
          type="button"
          onClick={() => onUpdateConfig(updateSidePanelConfig(config, { isOpen: true }))}
          className="flex-1 flex items-center justify-center cursor-pointer"
          aria-label="إظهار المشاريع الجانبية"
        >
          <span
            className="text-xs font-extrabold text-stone-600 tracking-wide whitespace-nowrap"
            style={{ writingMode: 'vertical-rl' }}
          >
            {isDropActive ? 'أفلت هنا للإضافة' : 'المشاريع الجانبية'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            onUpdateConfig(updateSidePanelConfig(config, { isOpen: true }));
            onOpenPickerForZone('side');
          }}
          title="إضافة مسألة مباشرة للمشاريع الجانبية"
          aria-label="إضافة مسألة للمشاريع الجانبية"
          className="p-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white transition-colors cursor-pointer"
        >
          <Plus size={14} />
        </button>
      </aside>
    );
  }

  const isFloating = sp.mode === 'floating';

  const panelBody = (
    <>
      {/* Panel Header (also drag handle when in floating mode) */}
      <div
        onPointerDown={handleStartFloatDrag}
        className={`px-4 py-3 border-b border-stone-200/80 bg-white flex items-center justify-between gap-2 shrink-0 select-none ${
          isFloating ? 'cursor-move bg-stone-50/90' : ''
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {isFloating ? (
            <Move size={14} className="text-amber-700 shrink-0" />
          ) : (
            <PanelLeft size={14} className="text-stone-600 shrink-0" />
          )}
          <div className="min-w-0">
            <h3 className="font-serif font-extrabold text-sm text-stone-900 leading-tight truncate">
              المشاريع الجانبية
            </h3>
            <p className="text-[11px] font-medium text-stone-400 tabular-nums truncate mt-0.5">
              {sideItems.length} جانبية · {referenceItems.length} مراجع
            </p>
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            id="workbench-side-add-btn"
            type="button"
            onClick={() => onOpenPickerForZone(targetDropZone)}
            title={
              targetDropZone === 'reference'
                ? 'إضافة مسائل إلى المراجع السريعة'
                : 'إضافة مسائل إلى المشاريع الجانبية'
            }
            aria-label="إضافة مسألة للوحة الجانبية"
            className="p-1.5 rounded-lg text-amber-800 hover:bg-amber-50 transition-colors cursor-pointer"
          >
            <Plus size={15} />
          </button>

          <button
            id="workbench-side-mode-btn"
            type="button"
            onClick={() =>
              onUpdateConfig(
                updateSidePanelConfig(config, {
                  mode: isFloating ? 'docked' : 'floating',
                })
              )
            }
            title={
              isFloating
                ? 'تثبيت اللوحة في الجانب الأيسر'
                : 'فك اللوحة وتحريكها بحرية داخل الطاولة'
            }
            aria-label={isFloating ? 'تثبيت اللوحة يساراً' : 'تحويل إلى لوحة متحركة عائمة'}
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
              isFloating
                ? 'bg-stone-900 text-white'
                : 'text-stone-500 hover:text-stone-900 hover:bg-stone-100'
            }`}
          >
            {isFloating ? <Pin size={14} /> : <Move size={14} />}
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateConfig(updateSidePanelConfig(config, { compactCards: !sp.compactCards }))
            }
            title={sp.compactCards ? 'توسيع بطاقات اللوحة' : 'تصغير بطاقات اللوحة'}
            aria-label={sp.compactCards ? 'توسيع بطاقات اللوحة' : 'تصغير بطاقات اللوحة'}
            className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-100 transition-colors cursor-pointer"
          >
            {sp.compactCards ? <Maximize2 size={14} /> : <Minimize2 size={14} />}
          </button>

          <button
            id="workbench-side-panel-collapse-btn"
            type="button"
            onClick={() => onUpdateConfig(updateSidePanelConfig(config, { isOpen: false }))}
            title="طي اللوحة الجانبية"
            aria-label="طي لوحة المشاريع الجانبية"
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-900 hover:bg-stone-100 transition-colors cursor-pointer"
          >
            <PanelLeftClose size={14} />
          </button>
        </div>
      </div>

      {/* Panel Sub-Tabs: Side Projects / Quick References / All */}
      <div className="px-3 py-2 border-b border-stone-200/80 bg-white shrink-0">
        <div className="grid grid-cols-3 gap-1 p-0.5 bg-stone-100 rounded-lg text-[11px] font-bold">
          <button
            type="button"
            onClick={() => onUpdateConfig(updateSidePanelConfig(config, { activeTab: 'side' }))}
            aria-pressed={sp.activeTab === 'side'}
            className={`py-1 px-1.5 rounded-md transition-colors whitespace-nowrap truncate cursor-pointer ${
              sp.activeTab === 'side'
                ? 'bg-white text-stone-950 shadow-2xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            جانبية ({sideItems.length})
          </button>
          <button
            type="button"
            onClick={() =>
              onUpdateConfig(updateSidePanelConfig(config, { activeTab: 'reference' }))
            }
            aria-pressed={sp.activeTab === 'reference'}
            className={`py-1 px-1.5 rounded-md transition-colors whitespace-nowrap truncate cursor-pointer ${
              sp.activeTab === 'reference'
                ? 'bg-white text-stone-950 shadow-2xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            مراجع ({referenceItems.length})
          </button>
          <button
            type="button"
            onClick={() =>
              onUpdateConfig(updateSidePanelConfig(config, { activeTab: 'all_secondary' }))
            }
            aria-pressed={sp.activeTab === 'all_secondary'}
            className={`py-1 px-1.5 rounded-md transition-colors whitespace-nowrap truncate cursor-pointer ${
              sp.activeTab === 'all_secondary'
                ? 'bg-white text-stone-950 shadow-2xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            الكل ({totalSecondaryCount})
          </button>
        </div>
      </div>

      {/* Drop Zone + Scrollable Cards List */}
      <div
        onDragOver={handlePanelDragOver}
        onDragLeave={handlePanelDragLeave}
        onDrop={handlePanelDrop}
        className={`flex-1 overflow-y-auto custom-scrollbar p-3.5 space-y-2.5 transition-colors ${
          isDropActive ? 'bg-amber-50/80 ring-2 ring-inset ring-amber-500/50' : 'bg-[#F3F1EC]'
        }`}
      >
        {isDropActive && (
          <div className="p-2.5 rounded-xl border border-dashed border-amber-500 bg-amber-100/70 text-center text-xs font-extrabold text-amber-950">
            أفلت المسألة هنا لوضعها في{' '}
            {targetDropZone === 'reference' ? 'المراجع السريعة' : 'المشاريع الجانبية'}
          </div>
        )}

        {visibleItems.length === 0 ? (
          <div className="py-8 px-4 text-center space-y-3 border border-dashed border-stone-300/90 rounded-xl bg-white/70">
            <div className="w-9 h-9 mx-auto rounded-xl bg-stone-100 text-stone-500 flex items-center justify-center">
              {sp.activeTab === 'reference' ? <BookMarked size={18} /> : <Layers size={18} />}
            </div>
            <div className="space-y-1">
              <p className="text-xs font-extrabold text-stone-800">
                {sp.activeTab === 'reference'
                  ? 'لا توجد مراجع سريعة بعد'
                  : 'مساحة المشاريع الجانبية فارغة'}
              </p>
              <p className="text-[11px] font-medium text-stone-500 leading-relaxed">
                اسحب أي مسألة من المساحة الرئيسية وأفلتها هنا، أو اختر مسائل مباشرة لهذه اللوحة.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenPickerForZone(targetDropZone)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              <Plus size={13} />
              <span>
                {sp.activeTab === 'reference' ? 'إضافة مرجع سريع' : 'إضافة مشروع جانبي'}
              </span>
            </button>
          </div>
        ) : (
          visibleItems.map((it) => (
            <WorkbenchCard
              key={it.entry.masalaId}
              item={it}
              config={config}
              variant="side"
              isCurrent={currentMasalaId === it.masala.id}
              isEditing={editingEntryId === it.entry.masalaId}
              isSelected={selectedIds.has(it.entry.masalaId)}
              bulkSelectMode={bulkSelectMode}
              isDragged={draggedId === it.entry.masalaId}
              isDragTarget={dragOverId === it.entry.masalaId}
              onToggleSelect={onToggleSelect}
              onToggleEdit={onToggleEdit}
              onUpdateConfig={onUpdateConfig}
              onOpenMasala={onOpenMasala}
              onPeekMasala={onPeekMasala}
              onPrefetchMasala={onPrefetchMasala}
              onDragStart={onCardDragStart}
              onDragOver={onCardDragOver}
              onDragLeave={onCardDragLeave}
              onDrop={onCardDrop}
            />
          ))
        )}
      </div>

      {/* Persistent Quick Scratchpad at Bottom of Left Panel */}
      <div className="border-t border-stone-200/80 bg-white shrink-0">
        <button
          type="button"
          onClick={() => setIsScratchpadOpen((v) => !v)}
          aria-expanded={isScratchpadOpen}
          className="w-full px-3.5 py-2 flex items-center justify-between text-xs font-extrabold text-stone-700 hover:bg-stone-50 transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-1.5">
            <StickyNote size={13} className="text-amber-700" />
            <span>مذكرة الطاولة السريعة</span>
          </span>
          {isScratchpadOpen ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        </button>
        {isScratchpadOpen && (
          <div className="px-3 pb-3">
            <textarea
              id="workbench-scratchpad-input"
              value={sp.scratchpad || ''}
              onChange={(e) =>
                onUpdateConfig(updateSidePanelConfig(config, { scratchpad: e.target.value }))
              }
              rows={3}
              placeholder="دوّن هنا فكرة سريعة، خطة الجلسة، أو مرجعاً تريد الرجوع إليه لاحقاً..."
              className="w-full p-2.5 text-xs font-medium bg-stone-50 border border-stone-200 rounded-xl text-stone-800 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:border-amber-600 resize-y leading-relaxed"
            />
          </div>
        )}
      </div>
    </>
  );

  // Floating Movable Window Mode
  if (isFloating) {
    return (
      <aside
        id="workbench-side-panel"
        data-testid="workbench-side-panel-floating"
        style={{
          width: `${liveWidth}px`,
          left: `${liveFloatPos.x}px`,
          top: `${liveFloatPos.y}px`,
          maxHeight: 'calc(100% - 28px)',
        }}
        className="absolute z-30 flex flex-col rounded-2xl border border-stone-300/95 bg-white shadow-2xl overflow-hidden"
      >
        {panelBody}
        {/* Right-edge resize handle for floating window */}
        <div
          onPointerDown={handleStartResize}
          title="اسحب لتغيير عرض اللوحة"
          className="absolute top-0 bottom-0 right-0 w-1.5 cursor-col-resize hover:bg-amber-500/40 transition-colors"
        />
      </aside>
    );
  }

  // Docked Left Panel Mode (in RTL flex row, last child sits cleanly on the visual LEFT!)
  return (
    <aside
      id="workbench-side-panel"
      data-testid="workbench-side-panel-docked"
      style={{ width: `${liveWidth}px` }}
      className="relative shrink-0 h-full border-r border-stone-200/90 bg-[#F8F7F4] flex flex-col overflow-hidden"
    >
      {/* Interactive right-edge drag-to-resize rail */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="تغيير عرض لوحة المشاريع الجانبية"
        onPointerDown={handleStartResize}
        title="اسحب لتغيير عرض لوحة المشاريع الجانبية"
        className={`absolute top-0 bottom-0 right-0 z-20 w-1.5 cursor-col-resize transition-colors ${
          isResizing ? 'bg-amber-600/60' : 'hover:bg-amber-500/40'
        }`}
      />
      {panelBody}
    </aside>
  );
};
