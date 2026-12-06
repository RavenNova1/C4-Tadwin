import React from 'react';
import {
  X,
  PanelLeft,
  Move,
  Target,
  BarChart3,
  Sparkles,
  RotateCcw,
  BookMarked,
  Columns,
} from 'lucide-react';
import { WorkbenchConfig } from '../../types';
import {
  DEFAULT_WORKBENCH_SIDE_PANEL,
  autoColorAllEntries,
  bulkUpdateWorkbenchEntries,
  sanitizeSidePanelConfig,
  updateSidePanelConfig,
} from '../../utils/workbenchHelpers';

interface WorkbenchOptionsMenuProps {
  config: WorkbenchConfig;
  completedCount: number;
  onUpdateConfig: (next: WorkbenchConfig) => void;
  onClose: () => void;
}

export const WorkbenchOptionsMenu: React.FC<WorkbenchOptionsMenuProps> = ({
  config,
  completedCount,
  onUpdateConfig,
  onClose,
}) => {
  const sp = sanitizeSidePanelConfig(config.sidePanel);

  const handleMoveCompletedToReference = () => {
    const completedIds = config.entries
      .filter((e) => e.stage === 'done' && e.zone !== 'reference')
      .map((e) => e.masalaId);
    if (completedIds.length === 0) return;
    onUpdateConfig(bulkUpdateWorkbenchEntries(config, completedIds, { zone: 'reference' }));
  };

  return (
    <div
      id="workbench-options-popover"
      onClick={(e) => e.stopPropagation()}
      className="absolute left-0 top-10 z-50 w-80 max-h-[76vh] overflow-y-auto custom-scrollbar p-3.5 bg-white border border-stone-200 rounded-2xl shadow-2xl space-y-3 text-xs text-right"
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-2 border-b border-stone-100">
        <span className="font-extrabold text-sm text-stone-950">خيارات وإعدادات الطاولة</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="إغلاق خيارات الطاولة"
          className="p-1 rounded-lg text-stone-400 hover:text-stone-800 hover:bg-stone-100 cursor-pointer"
        >
          <X size={14} />
        </button>
      </div>

      {/* Workspace Title & Session Goal */}
      <div className="space-y-2">
        <div className="text-[11px] font-extrabold text-stone-500">هوية الجلسة</div>
        <input
          type="text"
          value={config.workspaceTitle || ''}
          onChange={(e) =>
            onUpdateConfig({ ...config, workspaceTitle: e.target.value.slice(0, 60) })
          }
          placeholder="عنوان طاولة العمل..."
          aria-label="عنوان طاولة العمل"
          className="w-full px-2.5 py-1.5 text-xs font-bold bg-stone-50 border border-stone-200 rounded-lg text-stone-900 focus:outline-none focus:bg-white focus:border-amber-600"
        />
        <input
          type="text"
          value={config.sessionGoal || ''}
          onChange={(e) =>
            onUpdateConfig({ ...config, sessionGoal: e.target.value.slice(0, 140) })
          }
          placeholder="هدف الجلسة الحالية (مثال: إنهاء باب الصفات اليوم)..."
          aria-label="هدف الجلسة الحالية"
          className="w-full px-2.5 py-1.5 text-xs font-medium bg-stone-50 border border-stone-200 rounded-lg text-stone-800 focus:outline-none focus:bg-white focus:border-amber-600"
        />
      </div>

      {/* Layout & Grid Geometry */}
      <div className="space-y-2.5 pt-2 border-t border-stone-100">
        <div className="text-[11px] font-extrabold text-stone-500">التخطيط وحجم البطاقات</div>

        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-stone-700">حجم البطاقات</span>
          <div className="flex items-center bg-stone-100 p-0.5 rounded-lg">
            {(
              [
                ['compact', 'مكثف'],
                ['comfortable', 'مريح'],
                ['spacious', 'واسع'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => onUpdateConfig({ ...config, cardSize: val })}
                className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                  config.cardSize === val
                    ? 'bg-white text-stone-900 shadow-2xs'
                    : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-stone-700 flex items-center gap-1">
            <Columns size={12} className="text-stone-400" />
            <span>أعمدة المربع الرئيسي</span>
          </span>
          <div className="flex items-center bg-stone-100 p-0.5 rounded-lg tabular-nums">
            {(['auto', 2, 3, 4] as const).map((col) => (
              <button
                key={String(col)}
                type="button"
                onClick={() => onUpdateConfig({ ...config, gridColumns: col })}
                className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                  (config.gridColumns || 'auto') === col
                    ? 'bg-white text-stone-900 shadow-2xs'
                    : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                {col === 'auto' ? 'تلقائي' : col}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Zones & Left Moving Panel Controls */}
      <div className="space-y-2 pt-2 border-t border-stone-100">
        <div className="text-[11px] font-extrabold text-stone-500">المناطق واللوحة اليسرى المتحركة</div>

        <label className="flex items-center justify-between cursor-pointer">
          <span className="font-semibold text-stone-700 flex items-center gap-1.5">
            <PanelLeft size={13} className="text-amber-700" />
            <span>إظهار لوحة المشاريع الجانبية</span>
          </span>
          <input
            type="checkbox"
            checked={sp.isOpen}
            onChange={(e) =>
              onUpdateConfig(updateSidePanelConfig(config, { isOpen: e.target.checked }))
            }
            className="accent-amber-700 cursor-pointer"
          />
        </label>

        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-stone-700 flex items-center gap-1.5">
            <Move size={13} className="text-stone-500" />
            <span>وضع اللوحة اليسرى</span>
          </span>
          <div className="flex items-center bg-stone-100 p-0.5 rounded-lg">
            <button
              type="button"
              onClick={() =>
                onUpdateConfig(updateSidePanelConfig(config, { isOpen: true, mode: 'docked' }))
              }
              className={`px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                sp.mode === 'docked' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500'
              }`}
            >
              مثبتة يساراً
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateConfig(updateSidePanelConfig(config, { isOpen: true, mode: 'floating' }))
              }
              className={`px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                sp.mode === 'floating' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500'
              }`}
            >
              عائمة متحركة
            </button>
          </div>
        </div>

        {sp.mode === 'floating' && (
          <button
            type="button"
            onClick={() =>
              onUpdateConfig(
                updateSidePanelConfig(config, {
                  floatX: DEFAULT_WORKBENCH_SIDE_PANEL.floatX,
                  floatY: DEFAULT_WORKBENCH_SIDE_PANEL.floatY,
                  width: DEFAULT_WORKBENCH_SIDE_PANEL.width,
                })
              )
            }
            className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 font-bold transition-colors cursor-pointer"
          >
            <RotateCcw size={12} />
            <span>إعادة ضبط موضع اللوحة العائمة</span>
          </button>
        )}

        <label className="flex items-center justify-between cursor-pointer">
          <span className="font-semibold text-stone-700 flex items-center gap-1.5">
            <Target size={13} className="text-amber-700" />
            <span>إظهار شريط التركيز الحالي بالأعلى</span>
          </span>
          <input
            type="checkbox"
            checked={config.showFocusDock !== false}
            onChange={(e) => onUpdateConfig({ ...config, showFocusDock: e.target.checked })}
            className="accent-amber-700 cursor-pointer"
          />
        </label>

        <label className="flex items-center justify-between cursor-pointer">
          <span className="font-semibold text-stone-700 flex items-center gap-1.5">
            <BarChart3 size={13} className="text-stone-500" />
            <span>إظهار شريط الإحصائيات المختصر</span>
          </span>
          <input
            type="checkbox"
            checked={config.showStatsBar !== false}
            onChange={(e) => onUpdateConfig({ ...config, showStatsBar: e.target.checked })}
            className="accent-amber-700 cursor-pointer"
          />
        </label>
      </div>

      {/* Card Fields Visibility */}
      <div className="space-y-2 pt-2 border-t border-stone-100">
        <div className="text-[11px] font-extrabold text-stone-500">عناصر البطاقة</div>

        {(
          [
            ['showFolderBadge', 'إظهار اسم المجلد الأصلي', config.showFolderBadge],
            ['showSnippet', 'إظهار مقتطف النص', config.showSnippet],
            ['showNote', 'إظهار الملاحظة الشخصية', config.showNote],
            ['showProgress', 'إظهار شريط الإنجاز والهدف', config.showProgress !== false],
            ['showChecklist', 'إظهار قائمة المهام المصغرة', config.showChecklist !== false],
            ['showPriority', 'إظهار الأولوية', config.showPriority !== false],
            ['showStageBadge', 'إظهار مرحلة العمل', config.showStageBadge !== false],
          ] as const
        ).map(([key, label, checked]) => (
          <label key={key} className="flex items-center justify-between cursor-pointer">
            <span className="font-semibold text-stone-700">{label}</span>
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => onUpdateConfig({ ...config, [key]: e.target.checked })}
              className="accent-amber-700 cursor-pointer"
            />
          </label>
        ))}
      </div>

      {/* Quick Utilities */}
      <div className="space-y-1.5 pt-2 border-t border-stone-100">
        <div className="text-[11px] font-extrabold text-stone-500">أدوات سريعة</div>
        <button
          type="button"
          onClick={() => onUpdateConfig(autoColorAllEntries(config))}
          className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 font-bold transition-colors cursor-pointer"
        >
          <Sparkles size={13} className="text-amber-700" />
          <span>توزيع ألوان مميزة على كل البطاقات</span>
        </button>

        {completedCount > 0 && (
          <button
            type="button"
            onClick={handleMoveCompletedToReference}
            className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 font-bold transition-colors cursor-pointer"
          >
            <BookMarked size={13} />
            <span>نقل المكتملة ({completedCount}) إلى المراجع السريعة</span>
          </button>
        )}
      </div>
    </div>
  );
};
