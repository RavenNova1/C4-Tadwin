import React, { useState } from 'react';
import {
  Palette,
  Pin,
  ArrowUp,
  ArrowDown,
  Trash2,
  Check,
  GripVertical,
  StickyNote,
  PanelLeft,
  LayoutGrid,
  Target,
  BookMarked,
  Eye,
  Plus,
  X,
  CheckSquare,
  Square,
  CalendarClock,
  Flag,
} from 'lucide-react';
import {
  WorkbenchConfig,
  WorkbenchPriority,
  WorkbenchStage,
  WorkbenchZoneId,
} from '../../types';
import {
  ResolvedWorkbenchItem,
  WORKBENCH_COLORS,
  WORKBENCH_COLOR_ORDER,
  WORKBENCH_LABEL_PRESETS,
  WORKBENCH_PRIORITIES,
  WORKBENCH_PRIORITY_MAP,
  WORKBENCH_STAGES,
  WORKBENCH_STAGE_MAP,
  WORKBENCH_ZONES,
  addChecklistItem,
  moveMasalaToZone,
  moveWorkbenchEntry,
  removeChecklistItem,
  removeMasalaFromWorkbench,
  setMasalaStage,
  toggleChecklistItem,
  updateWorkbenchEntry,
} from '../../utils/workbenchHelpers';
import {
  formatExactArabicDateTime,
  formatRelativeEditTime,
  getEffectiveEditTimestamp,
} from '../../utils/sidebarStateHelpers';
import { extractPlainSnippet } from '../../utils/readingLayoutHelpers';

export interface WorkbenchCardProps {
  item: ResolvedWorkbenchItem;
  config: WorkbenchConfig;
  variant: 'grid' | 'list' | 'kanban' | 'side' | 'focus';
  isCurrent: boolean;
  isEditing: boolean;
  isSelected?: boolean;
  bulkSelectMode?: boolean;
  isDragged?: boolean;
  isDragTarget?: boolean;
  onToggleSelect?: (masalaId: string) => void;
  onToggleEdit: (masalaId: string) => void;
  onUpdateConfig: (next: WorkbenchConfig) => void;
  onOpenMasala: (masalaId: string) => void;
  onPeekMasala?: (item: ResolvedWorkbenchItem) => void;
  onPrefetchMasala?: (masalaId: string, immediate?: boolean) => void;
  onManualReorderTriggered?: () => void;
  onDragStart: (e: React.DragEvent, masalaId: string) => void;
  onDragOver: (e: React.DragEvent, targetId: string) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent, targetId: string) => void;
}

export const WorkbenchCard: React.FC<WorkbenchCardProps> = ({
  item,
  config,
  variant,
  isCurrent,
  isEditing,
  isSelected = false,
  bulkSelectMode = false,
  isDragged = false,
  isDragTarget = false,
  onToggleSelect,
  onToggleEdit,
  onUpdateConfig,
  onOpenMasala,
  onPeekMasala,
  onPrefetchMasala,
  onManualReorderTriggered,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
}) => {
  const [newTaskText, setNewTaskText] = useState('');
  const { entry, masala, folder, colorSpec, wordCount, effectiveProgress } = item;

  const currentZone: WorkbenchZoneId = entry.zone || 'main';
  const currentStage: WorkbenchStage = entry.stage || 'active';
  const currentPriority: WorkbenchPriority = entry.priority || 'normal';
  const stageMeta = WORKBENCH_STAGE_MAP[currentStage];
  const priorityMeta = WORKBENCH_PRIORITY_MAP[currentPriority];
  const checklist = entry.checklist || [];
  const checklistDone = checklist.filter((c) => c.done).length;

  const isCompact =
    variant === 'side'
      ? Boolean(config.sidePanel?.compactCards)
      : variant === 'kanban'
        ? true
        : config.cardSize === 'compact';
  const isSpacious = variant === 'grid' && config.cardSize === 'spacious';

  const editIso = getEffectiveEditTimestamp(masala);
  const relTime = formatRelativeEditTime(editIso);
  const exactTime = formatExactArabicDateTime(editIso);
  const snippet =
    masala.snippet && masala.snippet.length > 0
      ? masala.snippet
      : extractPlainSnippet(masala.plainText || '', isSpacious ? 200 : 120);

  const handleCardClick = () => {
    if (bulkSelectMode && onToggleSelect) {
      onToggleSelect(entry.masalaId);
      return;
    }
    onOpenMasala(masala.id);
  };

  const handleAddChecklistTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskText.trim()) return;
    onUpdateConfig(addChecklistItem(config, entry.masalaId, newTaskText.trim()));
    setNewTaskText('');
  };

  const renderQuickZoneButton = () => {
    if (currentZone === 'side' || currentZone === 'reference') {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onUpdateConfig(moveMasalaToZone(config, entry.masalaId, 'main'));
          }}
          title="نقل إلى المساحة الرئيسية"
          aria-label={`نقل ${masala.title} إلى المساحة الرئيسية`}
          className="p-1.5 rounded-lg text-stone-500 hover:text-amber-900 hover:bg-white/90 transition-colors cursor-pointer"
        >
          <LayoutGrid size={13} />
        </button>
      );
    }
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onUpdateConfig(moveMasalaToZone(config, entry.masalaId, 'side'));
        }}
        title="نقل إلى لوحة المشاريع الجانبية"
        aria-label={`نقل ${masala.title} إلى المشاريع الجانبية`}
        className="p-1.5 rounded-lg text-stone-500 hover:text-indigo-900 hover:bg-white/90 transition-colors cursor-pointer"
      >
        <PanelLeft size={13} />
      </button>
    );
  };

  const isNarrowCard = variant === 'focus' || variant === 'side' || variant === 'kanban';

  const renderCustomizeTray = () => (
    <div
      data-testid={`workbench-customize-tray-${entry.masalaId}`}
      onClick={(e) => e.stopPropagation()}
      className={`mt-3 p-3 rounded-xl bg-stone-50/90 border border-stone-200/80 space-y-3 text-right ${
        isNarrowCard ? 'max-h-[290px] overflow-y-auto custom-scrollbar' : ''
      }`}
    >
      {/* Zone Placement Switcher */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-bold text-stone-600">مكان المسألة في الطاولة</div>
        <div className="grid grid-cols-2 gap-1">
          {WORKBENCH_ZONES.map((z) => {
            const active = currentZone === z.id;
            return (
              <button
                key={z.id}
                type="button"
                onClick={() => onUpdateConfig(moveMasalaToZone(config, entry.masalaId, z.id))}
                aria-pressed={active}
                className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                  active
                    ? 'bg-stone-900 text-white'
                    : 'bg-white/90 border border-stone-200 text-stone-700 hover:bg-stone-100'
                }`}
              >
                {z.id === 'main' && <LayoutGrid size={11} />}
                {z.id === 'side' && <PanelLeft size={11} />}
                {z.id === 'focus' && <Target size={11} />}
                {z.id === 'reference' && <BookMarked size={11} />}
                <span className="truncate">{z.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Stage & Priority Row */}
      <div className={`grid gap-2 ${isNarrowCard ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
        <div className="space-y-1">
          <label className="block text-[11px] font-bold text-stone-600">مرحلة العمل</label>
          <select
            value={currentStage}
            onChange={(e) =>
              onUpdateConfig(
                setMasalaStage(config, entry.masalaId, e.target.value as WorkbenchStage)
              )
            }
            aria-label="مرحلة العمل"
            className="w-full text-xs font-bold bg-white border border-stone-200 rounded-lg pr-2.5 pl-6 py-1.5 text-stone-800 focus:outline-none focus:border-amber-600 cursor-pointer"
          >
            {WORKBENCH_STAGES.map((st) => (
              <option key={st.id} value={st.id}>
                {st.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="block text-[11px] font-bold text-stone-600">الأولوية</label>
          <select
            value={currentPriority}
            onChange={(e) =>
              onUpdateConfig(
                updateWorkbenchEntry(config, entry.masalaId, {
                  priority: e.target.value as WorkbenchPriority,
                })
              )
            }
            aria-label="أولوية المسألة"
            className="w-full text-xs font-bold bg-white border border-stone-200 rounded-lg pr-2.5 pl-6 py-1.5 text-stone-800 focus:outline-none focus:border-amber-600 cursor-pointer"
          >
            {WORKBENCH_PRIORITIES.map((pr) => (
              <option key={pr.id} value={pr.id}>
                {pr.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Color Swatches */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-bold text-stone-600">لون البطاقة</div>
        <div className="flex items-center flex-wrap gap-1.5">
          {WORKBENCH_COLOR_ORDER.map((cKey) => {
            const spec = WORKBENCH_COLORS[cKey];
            const isSelectedColor = entry.color === cKey;
            return (
              <button
                key={cKey}
                type="button"
                onClick={() =>
                  onUpdateConfig(updateWorkbenchEntry(config, entry.masalaId, { color: cKey }))
                }
                title={spec.label}
                aria-label={`تلوين باللون ${spec.label}`}
                aria-pressed={isSelectedColor}
                className={`w-5 h-5 rounded-full ${spec.dot} transition-transform cursor-pointer flex items-center justify-center ${
                  isSelectedColor
                    ? 'scale-115 ring-2 ring-stone-900 ring-offset-1'
                    : 'opacity-75 hover:opacity-100 hover:scale-110'
                }`}
              >
                {isSelectedColor && <Check size={11} className="text-white stroke-[3]" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Progress & Target Word Count */}
      <div className={`grid gap-2 ${isNarrowCard ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] font-bold text-stone-600">
            <span>نسبة الإنجاز</span>
            <span className="font-mono tabular-nums text-stone-800">
              {effectiveProgress !== null ? `${effectiveProgress}%` : 'غير محدد'}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={effectiveProgress ?? 0}
            onChange={(e) =>
              onUpdateConfig(
                updateWorkbenchEntry(config, entry.masalaId, {
                  progress: Number(e.target.value),
                })
              )
            }
            aria-label="نسبة الإنجاز"
            className="w-full accent-amber-700 cursor-pointer"
          />
        </div>

        <div className="space-y-1">
          <label className="block text-[11px] font-bold text-stone-600">
            هدف الكلمات (اختياري)
          </label>
          <input
            type="number"
            min={50}
            step={100}
            value={entry.targetWords || ''}
            onChange={(e) => {
              const v = Number(e.target.value);
              onUpdateConfig(
                updateWorkbenchEntry(config, entry.masalaId, {
                  targetWords: v > 0 ? v : undefined,
                })
              );
            }}
            placeholder={`الحالي: ${wordCount}`}
            className="w-full px-2.5 py-1 text-xs font-mono font-semibold bg-white/95 border border-stone-200 rounded-lg text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-amber-600 tabular-nums"
          />
        </div>
      </div>

      {/* Custom Label + Quick Presets */}
      <div className="space-y-1.5">
        <label className="block text-[11px] font-bold text-stone-600">
          تسمية مخصصة (اختياري)
        </label>
        <input
          type="text"
          value={entry.customLabel || ''}
          onChange={(e) =>
            onUpdateConfig(
              updateWorkbenchEntry(config, entry.masalaId, { customLabel: e.target.value })
            )
          }
          placeholder="مثال: البحث الأساسي، مراجعة اليوم..."
          className="w-full px-2.5 py-1.5 text-xs font-semibold bg-white/95 border border-stone-200 rounded-lg text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-amber-600"
        />
        <div className="flex items-center flex-wrap gap-1">
          {WORKBENCH_LABEL_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() =>
                onUpdateConfig(
                  updateWorkbenchEntry(config, entry.masalaId, {
                    customLabel: entry.customLabel === preset ? '' : preset,
                  })
                )
              }
              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                entry.customLabel === preset
                  ? 'bg-stone-800 text-white'
                  : 'bg-white/80 hover:bg-white text-stone-600 border border-stone-200/80'
              }`}
            >
              {preset}
            </button>
          ))}
        </div>
      </div>

      {/* Personal Note & Due/Milestone */}
      <div className={`grid gap-2 ${isNarrowCard ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-3'}`}>
        <div className={`${isNarrowCard ? '' : 'sm:col-span-2'} space-y-1`}>
          <label className="block text-[11px] font-bold text-stone-600">
            ملاحظة سريعة / أين وصلت
          </label>
          <input
            type="text"
            value={entry.note || ''}
            onChange={(e) =>
              onUpdateConfig(
                updateWorkbenchEntry(config, entry.masalaId, { note: e.target.value })
              )
            }
            placeholder="مثال: تخريج الأثر الثاني قبل الإكمال..."
            className="w-full px-2.5 py-1.5 text-xs font-medium bg-white/95 border border-stone-200 rounded-lg text-stone-800 placeholder:text-stone-400 focus:outline-none focus:border-amber-600"
          />
        </div>
        <div className="space-y-1">
          <label className="block text-[11px] font-bold text-stone-600">موعد / هدف زمني</label>
          <input
            type="text"
            value={entry.dueLabel || ''}
            onChange={(e) =>
              onUpdateConfig(
                updateWorkbenchEntry(config, entry.masalaId, { dueLabel: e.target.value })
              )
            }
            placeholder="مثال: قبل الجمعة"
            className="w-full px-2.5 py-1.5 text-xs font-medium bg-white/95 border border-stone-200 rounded-lg text-stone-800 placeholder:text-stone-400 focus:outline-none focus:border-amber-600"
          />
        </div>
      </div>

      {/* Mini Research Checklist */}
      <div className="space-y-1.5 pt-1 border-t border-black/5">
        <div className="flex items-center justify-between text-[11px] font-bold text-stone-600">
          <span>قائمة مهام فرعية للبحث</span>
          {checklist.length > 0 && (
            <span className="font-mono tabular-nums text-stone-500">
              {checklistDone}/{checklist.length}
            </span>
          )}
        </div>
        {checklist.length > 0 && (
          <div className="space-y-1">
            {checklist.map((task) => (
              <div
                key={task.id}
                className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-white/80 border border-stone-200/70 text-xs"
              >
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig(toggleChecklistItem(config, entry.masalaId, task.id))
                  }
                  className="flex items-center gap-1.5 min-w-0 flex-1 text-right cursor-pointer"
                >
                  {task.done ? (
                    <CheckSquare size={13} className="text-emerald-700 shrink-0" />
                  ) : (
                    <Square size={13} className="text-stone-400 shrink-0" />
                  )}
                  <span
                    className={`truncate ${
                      task.done ? 'line-through text-stone-400' : 'text-stone-800 font-semibold'
                    }`}
                  >
                    {task.text}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig(removeChecklistItem(config, entry.masalaId, task.id))
                  }
                  aria-label={`حذف مهمة ${task.text}`}
                  className="text-stone-400 hover:text-rose-600 p-0.5 cursor-pointer"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
        <form onSubmit={handleAddChecklistTask} className="flex items-center gap-1.5">
          <input
            type="text"
            value={newTaskText}
            onChange={(e) => setNewTaskText(e.target.value)}
            placeholder="أضف مهمة سريعة (مثال: مراجعة الأسانيد)..."
            className="flex-1 px-2.5 py-1 text-xs bg-white border border-stone-200 rounded-lg text-stone-800 placeholder:text-stone-400 focus:outline-none focus:border-amber-600"
          />
          <button
            type="submit"
            disabled={!newTaskText.trim()}
            aria-label="إضافة مهمة فرعية"
            className="px-2.5 py-1 rounded-lg bg-stone-800 hover:bg-stone-900 disabled:opacity-40 text-white text-xs font-bold cursor-pointer flex items-center gap-1 shrink-0"
          >
            <Plus size={12} />
            <span>إضافة</span>
          </button>
        </form>
      </div>

      {/* Group Assignment + Pin + Reorder + Remove */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-black/5">
        {config.groups.length > 0 && (
          <select
            value={entry.groupId || ''}
            onChange={(e) =>
              onUpdateConfig(
                updateWorkbenchEntry(config, entry.masalaId, {
                  groupId: e.target.value || null,
                })
              )
            }
            aria-label="تعيين القسم"
            className="text-xs font-semibold bg-white border border-stone-200 rounded-lg px-2 py-1 text-stone-700 focus:outline-none focus:border-amber-600 cursor-pointer"
          >
            <option value="">بدون قسم</option>
            {config.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        )}

        <div className="flex items-center gap-1 mr-auto">
          <button
            type="button"
            onClick={() =>
              onUpdateConfig(
                updateWorkbenchEntry(config, entry.masalaId, { pinnedTop: !entry.pinnedTop })
              )
            }
            title={entry.pinnedTop ? 'إلغاء التثبيت في الأعلى' : 'تثبيت في مقدمة الطاولة'}
            className={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              entry.pinnedTop
                ? 'bg-stone-900 text-white'
                : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-100'
            }`}
          >
            <Pin size={12} />
            <span>{entry.pinnedTop ? 'مثبتة' : 'تثبيت'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onUpdateConfig(moveWorkbenchEntry(config, entry.masalaId, 'up'));
              onManualReorderTriggered?.();
            }}
            title="تقديم موضع المسألة"
            aria-label="تقديم موضع المسألة"
            className="p-1.5 rounded-lg bg-white border border-stone-200 text-stone-600 hover:text-stone-900 hover:bg-stone-100 transition-colors cursor-pointer"
          >
            <ArrowUp size={13} />
          </button>

          <button
            type="button"
            onClick={() => {
              onUpdateConfig(moveWorkbenchEntry(config, entry.masalaId, 'down'));
              onManualReorderTriggered?.();
            }}
            title="تأخير موضع المسألة"
            aria-label="تأخير موضع المسألة"
            className="p-1.5 rounded-lg bg-white border border-stone-200 text-stone-600 hover:text-stone-900 hover:bg-stone-100 transition-colors cursor-pointer"
          >
            <ArrowDown size={13} />
          </button>

          <button
            type="button"
            onClick={() => {
              onUpdateConfig(removeMasalaFromWorkbench(config, entry.masalaId));
              onToggleEdit(entry.masalaId);
            }}
            title="إزالة من طاولة العمل (لن تُحذف المسألة من مجلدها)"
            aria-label={`إزالة ${masala.title} من طاولة العمل`}
            className="p-1.5 rounded-lg bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>
    </div>
  );

  // Compact list row layout
  if (variant === 'list') {
    return (
      <div
        draggable={!isEditing}
        onDragStart={(e) => onDragStart(e, entry.masalaId)}
        onDragOver={(e) => onDragOver(e, entry.masalaId)}
        onDragLeave={onDragLeave}
        onDrop={(e) => onDrop(e, entry.masalaId)}
        onMouseEnter={() => onPrefetchMasala?.(masala.id, false)}
        onPointerDown={() => onPrefetchMasala?.(masala.id, true)}
        onClick={handleCardClick}
        data-testid={`workbench-card-${entry.masalaId}`}
        className={`group rounded-xl border transition-[background-color,box-shadow,border-color] duration-150 cursor-pointer ${colorSpec.cardBg} ${colorSpec.cardHoverBg} ${colorSpec.border} ${
          isSelected
            ? 'ring-2 ring-amber-700'
            : isCurrent
              ? `ring-2 ${colorSpec.activeRing}`
              : ''
        } ${isDragTarget ? 'ring-2 ring-amber-500' : ''} ${
          isCompact ? 'px-3 py-2' : 'px-4 py-3'
        }`}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {bulkSelectMode ? (
              <span className="shrink-0 text-amber-800">
                {isSelected ? <CheckSquare size={15} /> : <Square size={15} className="text-stone-400" />}
              </span>
            ) : (
              <span
                title="اسحب لإعادة الترتيب أو النقل للوحة أخرى"
                className="text-stone-400/70 group-hover:text-stone-600 cursor-grab shrink-0"
              >
                <GripVertical size={14} />
              </span>
            )}
            <span className={`w-2.5 h-2.5 rounded-sm shrink-0 ${colorSpec.dot}`} />
            {entry.pinnedTop && (
              <Pin size={12} className="text-stone-700 shrink-0" aria-label="مثبتة في الأعلى" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className={`font-serif font-extrabold text-base truncate ${colorSpec.titleAccent}`}>
                  {masala.title || 'مسألة بدون عنوان'}
                </h3>
                {entry.customLabel && (
                  <span className={`text-xs font-bold shrink-0 ${colorSpec.badgeText}`}>
                    — {entry.customLabel}
                  </span>
                )}
              </div>
              {config.showNote && entry.note && (
                <p className="text-xs text-stone-600 truncate mt-0.5">{entry.note}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="hidden md:flex items-center gap-1.5 text-xs text-stone-500 tabular-nums">
              {config.showPriority && currentPriority !== 'normal' && (
                <>
                  <span className={`font-bold ${priorityMeta.textClass}`}>{priorityMeta.label}</span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              {config.showStageBadge && (
                <>
                  <span className={`font-semibold ${stageMeta.accentText}`}>{stageMeta.label}</span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              {config.showProgress && effectiveProgress !== null && (
                <>
                  <span className="font-mono font-bold text-stone-700">{effectiveProgress}%</span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              {config.showFolderBadge && folder && (
                <>
                  <span className="font-semibold text-stone-700 max-w-[110px] truncate">
                    {folder.name}
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span>{wordCount} كلمة</span>
              {relTime && (
                <>
                  <span aria-hidden="true">·</span>
                  <span title={exactTime}>{relTime}</span>
                </>
              )}
            </div>

            <div className="flex items-center gap-0.5">
              {renderQuickZoneButton()}
              {onPeekMasala && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPeekMasala(item);
                  }}
                  title="معاينة سريعة"
                  aria-label={`معاينة ${masala.title}`}
                  className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-white/80 transition-colors cursor-pointer"
                >
                  <Eye size={13} />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleEdit(entry.masalaId);
                }}
                aria-expanded={isEditing}
                aria-label={`تخصيص ${masala.title}`}
                title="تخصيص اللون والمكان والمهام والملاحظة"
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  isEditing
                    ? 'bg-stone-900 text-white'
                    : 'text-stone-500 hover:text-stone-900 hover:bg-white/80'
                }`}
              >
                <Palette size={14} />
              </button>
            </div>
          </div>
        </div>

        {isEditing && renderCustomizeTray()}
      </div>
    );
  }

  // Side Panel / Focus / Kanban / Grid Card
  const isSideOrFocus = variant === 'side' || variant === 'focus';

  return (
    <div
      draggable={!isEditing}
      onDragStart={(e) => onDragStart(e, entry.masalaId)}
      onDragOver={(e) => onDragOver(e, entry.masalaId)}
      onDragLeave={onDragLeave}
      onDrop={(e) => onDrop(e, entry.masalaId)}
      onMouseEnter={() => onPrefetchMasala?.(masala.id, false)}
      onPointerDown={() => onPrefetchMasala?.(masala.id, true)}
      onClick={handleCardClick}
      data-testid={`workbench-card-${entry.masalaId}`}
      className={`group relative rounded-xl border overflow-hidden flex flex-col justify-between transition-[background-color,box-shadow,transform,border-color] duration-150 cursor-pointer ${colorSpec.cardBg} ${colorSpec.cardHoverBg} ${colorSpec.border} ${
        isSelected
          ? 'ring-2 ring-amber-700 border-amber-600'
          : isCurrent
            ? `ring-2 ${colorSpec.activeRing}`
            : ''
      } ${isDragTarget ? 'ring-2 ring-amber-500 scale-[1.01]' : ''} ${
        isDragged ? 'opacity-45' : ''
      }`}
    >
      {/* Subtle 2px top ink accent hairline */}
      <div className={`h-[2px] w-full ${colorSpec.topBar}`} />

      <div
        className={
          isSideOrFocus
            ? isCompact
              ? 'p-2.5 flex-1 flex flex-col justify-between gap-1.5'
              : 'p-3 flex-1 flex flex-col justify-between gap-2'
            : isSpacious
              ? 'p-5 flex-1 flex flex-col justify-between gap-3.5'
              : isCompact
                ? 'p-3 flex-1 flex flex-col justify-between gap-2'
                : 'p-4 flex-1 flex flex-col justify-between gap-2.5'
        }
      >
        <div className="space-y-1.5">
          {/* Top micro-row: unboxed kicker + action buttons */}
          <div className="flex items-start justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
              {bulkSelectMode && (
                <span className="shrink-0 text-amber-800">
                  {isSelected ? (
                    <CheckSquare size={14} />
                  ) : (
                    <Square size={14} className="text-stone-400" />
                  )}
                </span>
              )}
              {entry.pinnedTop && (
                <Pin size={11} className="text-stone-700 shrink-0" aria-label="مثبتة في الأعلى" />
              )}
              {entry.customLabel ? (
                <span className={`font-extrabold truncate ${colorSpec.badgeText}`}>
                  {entry.customLabel}
                </span>
              ) : config.showStageBadge ? (
                <span className={`font-bold truncate ${stageMeta.accentText}`}>
                  {stageMeta.label}
                </span>
              ) : config.showFolderBadge && folder ? (
                <span className="font-semibold text-stone-600 truncate">{folder.name}</span>
              ) : (
                <span className="font-semibold text-stone-500">{colorSpec.label}</span>
              )}
              {config.showPriority && (currentPriority === 'urgent' || currentPriority === 'high') && (
                <>
                  <span aria-hidden="true" className="text-stone-300">·</span>
                  <span className={`font-extrabold shrink-0 flex items-center gap-0.5 ${priorityMeta.textClass}`}>
                    <Flag size={10} />
                    <span>{priorityMeta.label}</span>
                  </span>
                </>
              )}
            </div>

            <div
              className={`flex items-center gap-0.5 shrink-0 transition-opacity duration-150 ${
                isEditing
                  ? 'opacity-100'
                  : 'opacity-35 group-hover:opacity-100 focus-within:opacity-100'
              }`}
            >
              <span
                title="اسحب لإعادة الترتيب أو النقل بين المناطق"
                className="p-1 text-stone-400 opacity-0 group-hover:opacity-100 cursor-grab transition-opacity"
              >
                <GripVertical size={12} />
              </span>
              {renderQuickZoneButton()}
              {onPeekMasala && !isCompact && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPeekMasala(item);
                  }}
                  title="معاينة سريعة"
                  aria-label={`معاينة ${masala.title}`}
                  className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-100 transition-colors cursor-pointer"
                >
                  <Eye size={13} />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleEdit(entry.masalaId);
                }}
                aria-expanded={isEditing}
                aria-label={`تخصيص ${masala.title}`}
                title="تخصيص اللون والمكان والمهام والملاحظة"
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  isEditing
                    ? 'bg-stone-900 text-white'
                    : 'text-stone-500 hover:text-stone-900 hover:bg-stone-100'
                }`}
              >
                <Palette size={13} />
              </button>
            </div>
          </div>

          {/* Primary Title */}
          <h3
            className={`font-serif font-bold leading-[1.7] py-0.5 line-clamp-2 ${colorSpec.titleAccent} ${
              isSideOrFocus
                ? 'text-sm'
                : isSpacious
                  ? 'text-xl'
                  : isCompact
                    ? 'text-[15px]'
                    : 'text-base'
            }`}
          >
            {masala.title || 'مسألة بدون عنوان'}
          </h3>

          {/* Personal Note */}
          {config.showNote && entry.note && (
            <p className="text-xs font-semibold text-stone-700 flex items-start gap-1.5 leading-relaxed">
              <StickyNote size={12} className="shrink-0 mt-0.5 text-stone-500" />
              <span className={isSideOrFocus ? 'line-clamp-1' : 'line-clamp-2'}>{entry.note}</span>
            </p>
          )}

          {/* Due/Milestone note */}
          {entry.dueLabel && !isCompact && (
            <div className="flex items-center gap-1 text-[11px] font-bold text-stone-600">
              <CalendarClock size={11} className="text-amber-700 shrink-0" />
              <span className="truncate">{entry.dueLabel}</span>
            </div>
          )}

          {/* Clean Body Snippet */}
          {config.showSnippet && !isCompact && !isSideOrFocus && snippet && (
            <p className={`text-xs text-stone-600 leading-relaxed ${isSpacious ? 'line-clamp-3' : 'line-clamp-2'}`}>
              {snippet}
            </p>
          )}

          {/* Inline Interactive Checklist Preview (up to 3 items) */}
          {config.showChecklist && checklist.length > 0 && !isCompact && !isEditing && (
            <div
              className="pt-1 space-y-1"
              onClick={(e) => e.stopPropagation()}
            >
              {checklist.slice(0, isSideOrFocus ? 2 : 3).map((task) => (
                <button
                  key={task.id}
                  type="button"
                  onClick={() =>
                    onUpdateConfig(toggleChecklistItem(config, entry.masalaId, task.id))
                  }
                  className="w-full flex items-center gap-1.5 text-right text-[11px] hover:bg-white/60 rounded px-1 py-0.5 transition-colors cursor-pointer"
                >
                  {task.done ? (
                    <CheckSquare size={12} className="text-emerald-700 shrink-0" />
                  ) : (
                    <Square size={12} className="text-stone-400 shrink-0" />
                  )}
                  <span
                    className={`truncate ${
                      task.done ? 'line-through text-stone-400' : 'text-stone-700 font-semibold'
                    }`}
                  >
                    {task.text}
                  </span>
                </button>
              ))}
              {checklist.length > (isSideOrFocus ? 2 : 3) && (
                <div className="text-[10px] font-semibold text-stone-400 pr-1 tabular-nums">
                  +{checklist.length - (isSideOrFocus ? 2 : 3)} مهام أخرى
                </div>
              )}
            </div>
          )}

          {/* Progress Bar (manual, checklist, or word-goal driven) */}
          {config.showProgress && effectiveProgress !== null && (
            <div className="pt-1 space-y-1">
              <div className="flex items-center justify-between text-[10px] font-bold text-stone-500 tabular-nums">
                <span>
                  {entry.targetWords
                    ? `${wordCount} / ${entry.targetWords} كلمة`
                    : checklist.length > 0
                      ? `المهام ${checklistDone}/${checklist.length}`
                      : 'الإنجاز'}
                </span>
                <span className="font-mono text-stone-700">{effectiveProgress}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-black/8 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-[width] duration-200 ${colorSpec.topBar}`}
                  style={{ width: `${effectiveProgress}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Clean Unboxed Metadata Footer */}
        <div className="pt-2 border-t border-black/5 flex items-center justify-between gap-2 text-[11px] font-semibold text-stone-500 tabular-nums">
          <div className="flex items-center gap-1.5 min-w-0 truncate">
            {config.showFolderBadge && folder && (
              <>
                <span className="truncate max-w-[100px] text-stone-700 font-bold">
                  {folder.name}
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span className="whitespace-nowrap">{wordCount} كلمة</span>
            {relTime && !isSideOrFocus && (
              <>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap" title={exactTime}>
                  {relTime}
                </span>
              </>
            )}
          </div>
          <span className="text-stone-400 group-hover:text-stone-800 transition-colors whitespace-nowrap shrink-0">
            فتح ←
          </span>
        </div>

        {isEditing && renderCustomizeTray()}
      </div>
    </div>
  );
};
