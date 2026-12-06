import React, { useMemo, useState } from 'react';
import {
  X,
  Search,
  Check,
  LayoutGrid,
  PanelLeft,
  Target,
  BookMarked,
} from 'lucide-react';
import {
  Folder,
  Masala,
  WorkbenchConfig,
  WorkbenchPriority,
  WorkbenchStage,
  WorkbenchZoneId,
} from '../../types';
import {
  WORKBENCH_COLORS,
  WORKBENCH_PRIORITIES,
  WORKBENCH_STAGES,
  WORKBENCH_ZONES,
  WORKBENCH_ZONE_MAP,
  addMasalaToWorkbench,
  moveMasalaToZone,
  removeMasalaFromWorkbench,
} from '../../utils/workbenchHelpers';
import { getEffectiveEditTimestamp } from '../../utils/sidebarStateHelpers';
import { countWords } from '../../utils/readingLayoutHelpers';

interface WorkbenchPickerModalProps {
  config: WorkbenchConfig;
  activeMasail: Masala[];
  folders: Folder[];
  folderMap: Map<string, Folder>;
  initialZone: WorkbenchZoneId;
  totalEntriesCount: number;
  onUpdateConfig: (next: WorkbenchConfig) => void;
  onClose: () => void;
}

export const WorkbenchPickerModal: React.FC<WorkbenchPickerModalProps> = ({
  config,
  activeMasail,
  folders,
  folderMap,
  initialZone,
  totalEntriesCount,
  onUpdateConfig,
  onClose,
}) => {
  const [targetZone, setTargetZone] = useState<WorkbenchZoneId>(initialZone);
  const [defaultStage, setDefaultStage] = useState<WorkbenchStage>('active');
  const [defaultPriority, setDefaultPriority] = useState<WorkbenchPriority>('normal');
  const [defaultGroupId, setDefaultGroupId] = useState<string>('');
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerFolderId, setPickerFolderId] = useState<string>('all');
  const [onlyUnadded, setOnlyUnadded] = useState(false);

  const entryMap = useMemo(() => {
    const map = new Map(config.entries.map((e) => [e.masalaId, e]));
    return map;
  }, [config.entries]);

  const pickerCandidates = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    return activeMasail
      .filter((m) => {
        if (onlyUnadded && entryMap.has(m.id)) return false;
        if (pickerFolderId === 'none') return !m.folderId;
        if (pickerFolderId !== 'all') return m.folderId === pickerFolderId;
        return true;
      })
      .filter((m) => {
        if (!q) return true;
        const fName = m.folderId ? folderMap.get(m.folderId)?.name || '' : '';
        return (
          (m.title || '').toLowerCase().includes(q) ||
          fName.toLowerCase().includes(q) ||
          (m.tags || []).some((t) => t.toLowerCase().includes(q))
        );
      })
      .sort(
        (a, b) =>
          new Date(getEffectiveEditTimestamp(b)).getTime() -
          new Date(getEffectiveEditTimestamp(a)).getTime()
      );
  }, [activeMasail, pickerQuery, pickerFolderId, onlyUnadded, entryMap, folderMap]);

  const handleToggleItem = (masalaId: string) => {
    const existing = entryMap.get(masalaId);
    if (!existing) {
      onUpdateConfig(
        addMasalaToWorkbench(config, masalaId, {
          zone: targetZone,
          stage: defaultStage,
          priority: defaultPriority,
          groupId: defaultGroupId || null,
        })
      );
      return;
    }

    const existingZone: WorkbenchZoneId = existing.zone || 'main';
    if (existingZone !== targetZone) {
      // Clicking an item currently in another zone moves it to the chosen target zone
      onUpdateConfig(moveMasalaToZone(config, masalaId, targetZone));
      return;
    }

    onUpdateConfig(removeMasalaFromWorkbench(config, masalaId));
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        id="workbench-picker-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[84vh] bg-white border border-stone-200 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        dir="rtl"
      >
        <div className="px-5 py-4 border-b border-stone-100 flex items-center justify-between gap-2 bg-stone-50/70">
          <div>
            <h3 className="font-serif font-extrabold text-lg text-stone-900">
              إضافة مسائل إلى طاولة العمل
            </h3>
            <p className="text-xs font-semibold text-stone-500">
              اختر الوجهة (المساحة الرئيسية، المشاريع الجانبية، التركيز، أو المراجع) ثم انقر على أي مسألة
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق نافذة الاختيار"
            className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-200/70 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Target Destination Zone Selector */}
        <div className="px-4 py-3 border-b border-stone-100 bg-amber-50/40 space-y-2.5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {WORKBENCH_ZONES.map((z) => {
              const active = targetZone === z.id;
              return (
                <button
                  key={z.id}
                  type="button"
                  data-testid={`picker-zone-${z.id}`}
                  onClick={() => setTargetZone(z.id)}
                  aria-pressed={active}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
                    active
                      ? 'bg-stone-900 text-white shadow-xs'
                      : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  {z.id === 'main' && <LayoutGrid size={13} />}
                  {z.id === 'side' && <PanelLeft size={13} />}
                  {z.id === 'focus' && <Target size={13} />}
                  {z.id === 'reference' && <BookMarked size={13} />}
                  <span className="truncate">{z.shortLabel}</span>
                </button>
              );
            })}
          </div>

          {/* Optional Default Metadata for Newly Added Items */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={defaultStage}
              onChange={(e) => setDefaultStage(e.target.value as WorkbenchStage)}
              aria-label="المرحلة الافتراضية"
              className="px-2.5 py-1.5 rounded-lg bg-white border border-stone-200 text-stone-700 font-bold focus:outline-none focus:border-amber-600 cursor-pointer"
            >
              {WORKBENCH_STAGES.map((st) => (
                <option key={st.id} value={st.id}>
                  المرحلة: {st.label}
                </option>
              ))}
            </select>

            <select
              value={defaultPriority}
              onChange={(e) => setDefaultPriority(e.target.value as WorkbenchPriority)}
              aria-label="الأولوية الافتراضية"
              className="px-2.5 py-1.5 rounded-lg bg-white border border-stone-200 text-stone-700 font-bold focus:outline-none focus:border-amber-600 cursor-pointer"
            >
              {WORKBENCH_PRIORITIES.map((pr) => (
                <option key={pr.id} value={pr.id}>
                  الأولوية: {pr.label}
                </option>
              ))}
            </select>

            {config.groups.length > 0 && (
              <select
                value={defaultGroupId}
                onChange={(e) => setDefaultGroupId(e.target.value)}
                aria-label="القسم الافتراضي"
                className="px-2.5 py-1.5 rounded-lg bg-white border border-stone-200 text-stone-700 font-bold focus:outline-none focus:border-amber-600 cursor-pointer"
              >
                <option value="">القسم: بدون قسم</option>
                {config.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    القسم: {g.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* Picker Search & Folder Filter */}
        <div className="p-3.5 border-b border-stone-100 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search size={14} className="absolute right-3 top-2.5 text-stone-400" />
            <input
              type="text"
              value={pickerQuery}
              onChange={(e) => setPickerQuery(e.target.value)}
              placeholder="ابحث عن مسألة أو مجلد أو وسم..."
              autoFocus
              className="w-full pr-9 pl-3 py-2 text-xs font-bold bg-stone-50 border border-stone-200 rounded-xl focus:outline-none focus:bg-white focus:border-amber-600 text-stone-900"
            />
          </div>

          <select
            value={pickerFolderId}
            onChange={(e) => setPickerFolderId(e.target.value)}
            aria-label="تصفية بالمجلد"
            className="text-xs font-bold bg-stone-50 border border-stone-200 rounded-xl px-3 py-2 text-stone-700 focus:outline-none focus:border-amber-600 cursor-pointer"
          >
            <option value="all">كل المجلدات</option>
            <option value="none">بدون مجلد</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.parentId ? '↳ ' : ''}
                {f.name}
              </option>
            ))}
          </select>

          <label className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-stone-50 border border-stone-200 text-xs font-bold text-stone-700 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={onlyUnadded}
              onChange={(e) => setOnlyUnadded(e.target.checked)}
              className="accent-amber-700 cursor-pointer"
            />
            <span>غير المضافة فقط</span>
          </label>
        </div>

        {/* Picker List */}
        <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-1.5">
          {pickerCandidates.length === 0 ? (
            <div className="py-10 text-center text-xs font-bold text-stone-400">
              لا توجد مسائل مطابقة للبحث
            </div>
          ) : (
            pickerCandidates.map((m) => {
              const selectedEntry = entryMap.get(m.id);
              const isAdded = Boolean(selectedEntry);
              const existingZone: WorkbenchZoneId | null = selectedEntry
                ? selectedEntry.zone || 'main'
                : null;
              const inTargetZone = existingZone === targetZone;
              const folder = m.folderId ? folderMap.get(m.folderId) : undefined;
              const words =
                typeof m.wordCount === 'number' ? m.wordCount : countWords(m.plainText || '');
              const spec = selectedEntry ? WORKBENCH_COLORS[selectedEntry.color] : null;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleToggleItem(m.id)}
                  className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-right transition-colors cursor-pointer ${
                    inTargetZone && spec
                      ? `${spec.cardBg} ${spec.border}`
                      : isAdded
                        ? 'bg-stone-50 border-stone-200/90 hover:bg-amber-50/40'
                        : 'bg-white border-stone-200/80 hover:bg-stone-50'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <span
                      className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                        inTargetZone && spec
                          ? `${spec.dot} border-transparent text-white`
                          : isAdded
                            ? 'bg-stone-300 border-transparent text-white'
                            : 'border-stone-300 bg-white'
                      }`}
                    >
                      {isAdded && <Check size={12} className="stroke-[3]" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-serif font-bold text-sm text-stone-900 truncate">
                        {m.title || 'مسألة بدون عنوان'}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-500 tabular-nums">
                        {folder && (
                          <>
                            <span className="truncate max-w-[140px]">{folder.name}</span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        <span>{words} كلمة</span>
                        {existingZone && !inTargetZone && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-800 font-bold">
                              حالياً في: {WORKBENCH_ZONE_MAP[existingZone].shortLabel}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <span
                    className={`text-xs font-extrabold shrink-0 whitespace-nowrap ${
                      inTargetZone
                        ? 'text-stone-700'
                        : isAdded
                          ? 'text-indigo-800'
                          : 'text-amber-800'
                    }`}
                  >
                    {inTargetZone
                      ? 'مضافة هنا ✓'
                      : isAdded
                        ? `نقل إلى ${WORKBENCH_ZONE_MAP[targetZone].shortLabel}`
                        : `+ ${WORKBENCH_ZONE_MAP[targetZone].shortLabel}`}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="px-5 py-3 border-t border-stone-100 bg-stone-50/70 flex items-center justify-between">
          <span className="text-xs font-bold text-stone-600 tabular-nums">
            إجمالي المسائل في الطاولة: {totalEntriesCount}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-extrabold cursor-pointer"
          >
            تم
          </button>
        </div>
      </div>
    </div>
  );
};
