import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  Moon,
  Plus,
  RotateCcw,
  Settings,
  Sun,
  SunMoon,
  Trash2,
  X,
} from 'lucide-react';
import {
  cloneDefaultAzkarItems,
  DhikrItem,
  loadStoredAzkarItems,
  normalizeAzkarItems,
  saveStoredAzkarItems,
} from '../../utils/azkarHelpers';

export interface AzkarModalProps {
  isOpen: boolean;
  onClose: () => void;
  fontFamily?: string;
  customItems?: DhikrItem[];
  onSaveCustomItems?: (items: DhikrItem[] | undefined) => void;
}

type AzkarPeriod = 'morning' | 'evening';

const STORAGE_KEY = 'aljami_azkar_progress_v1';

const getTodayKey = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const getDefaultPeriod = (): AzkarPeriod => {
  const hour = new Date().getHours();
  return hour >= 3 && hour < 15 ? 'morning' : 'evening';
};

interface StoredAzkarState {
  date: string;
  morning: Record<string, number>;
  evening: Record<string, number>;
}

const loadStoredProgress = (): StoredAzkarState => {
  const today = getTodayKey();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredAzkarState>;
      if (parsed && parsed.date === today) {
        return {
          date: today,
          morning: parsed.morning && typeof parsed.morning === 'object' ? parsed.morning : {},
          evening: parsed.evening && typeof parsed.evening === 'object' ? parsed.evening : {},
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { date: today, morning: {}, evening: {} };
};

export const AzkarModal: React.FC<AzkarModalProps> = ({
  isOpen,
  onClose,
  fontFamily,
  customItems,
  onSaveCustomItems,
}) => {
  const [period, setPeriod] = useState<AzkarPeriod>(getDefaultPeriod);
  const [progress, setProgress] = useState<StoredAzkarState>(loadStoredProgress);
  const [azkarItems, setAzkarItems] = useState<DhikrItem[]>(() => loadStoredAzkarItems(customItems));
  const [isEditing, setIsEditing] = useState(false);
  const [draftItems, setDraftItems] = useState<DhikrItem[]>([]);

  // Sync date, default period, and persisted Azkar items whenever opened
  useEffect(() => {
    if (!isOpen) return;
    setProgress(loadStoredProgress());
    setPeriod(getDefaultPeriod());
    setAzkarItems(loadStoredAzkarItems(customItems));
    setIsEditing(false);
  }, [isOpen, customItems]);

  // Persist progress
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
    } catch {
      // ignore storage errors
    }
  }, [progress]);

  // Escape key dismissal
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const currentCounts = progress[period];
  const primaryItems = azkarItems.filter((item) => item.tier === 'primary');
  const secondaryItems = azkarItems.filter((item) => item.tier === 'secondary');

  const completedCount = azkarItems.filter(
    (item) => (currentCounts[item.num] ?? 0) >= item.target
  ).length;
  const hasAnyProgress = azkarItems.some((item) => (currentCounts[item.num] ?? 0) > 0);

  const handleOpenEditor = () => {
    setDraftItems(azkarItems.map((it) => ({ ...it })));
    setIsEditing(true);
  };

  const handleSaveEditor = () => {
    const cleaned = normalizeAzkarItems(draftItems);
    setAzkarItems(cleaned);
    saveStoredAzkarItems(cleaned);
    onSaveCustomItems?.(cleaned);
    setIsEditing(false);
  };

  const handleResetDefaults = () => {
    const defaults = cloneDefaultAzkarItems();
    setDraftItems(defaults);
    setAzkarItems(defaults);
    saveStoredAzkarItems(null);
    onSaveCustomItems?.(undefined);
    setIsEditing(false);
  };

  const handleMoveDraftItem = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= draftItems.length) return;
    setDraftItems((prev) => {
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(nextIdx, 0, moved);
      return next;
    });
  };

  const safePreferredFont =
    fontFamily && fontFamily.trim()
      ? `"${fontFamily.trim().replace(/"/g, '')}", `
      : '';
  const dhikrFontStyle: React.CSSProperties = {
    fontFamily: `${safePreferredFont}"Noto Naskh Arabic", "Scheherazade New", "Amiri", "Traditional Arabic", serif`,
  };

  const handleIncrement = (item: DhikrItem) => {
    const today = getTodayKey();
    setProgress((prev) => {
      const base = prev.date === today ? prev : { date: today, morning: {}, evening: {} };
      const current = base[period][item.num] ?? 0;
      const next = current >= item.target ? current : current + 1;
      return {
        ...base,
        [period]: {
          ...base[period],
          [item.num]: next,
        },
      };
    });
  };

  const handleResetItem = (e: React.MouseEvent, num: string) => {
    e.stopPropagation();
    const today = getTodayKey();
    setProgress((prev) => {
      const base = prev.date === today ? prev : { date: today, morning: {}, evening: {} };
      const nextPeriodMap = { ...base[period] };
      delete nextPeriodMap[num];
      return {
        ...base,
        [period]: nextPeriodMap,
      };
    });
  };

  const handleResetAll = () => {
    const today = getTodayKey();
    setProgress((prev) => {
      const base = prev.date === today ? prev : { date: today, morning: {}, evening: {} };
      return {
        ...base,
        [period]: {},
      };
    });
  };

  const modalContent = (
    <div
      id="azkar-modal-backdrop"
      data-testid="azkar-modal"
      dir="rtl"
      onClick={onClose}
      className="fixed inset-0 z-[120] flex items-center justify-center bg-stone-950/68 backdrop-blur-[3px] p-4 sm:p-6"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="azkar-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[840px] max-h-[90vh] flex flex-col rounded-xl bg-[#DDD6C7] text-[#1D1813] border border-[#C2B8A3] shadow-[0_28px_72px_-16px_rgba(16,12,8,0.52)] overflow-hidden select-text"
      >
        {/* Header */}
        <header className="px-6 py-4 bg-[#D2C9B7] border-b border-[#BFB49F] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-lg bg-[#C7BDAA] border border-[#B2A68F] text-[#5C4112] flex items-center justify-center shrink-0">
              <SunMoon size={18} />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h2
                  id="azkar-modal-title"
                  className="text-[17px] font-bold text-[#1D1813] tracking-tight truncate"
                >
                  أذكار الصباح والمساء
                </h2>
                <span className="px-2 py-0.5 rounded bg-[#C6BCAA] text-[12px] font-mono tabular-nums font-bold text-[#2E2720] border border-[#B5AA95]">
                  {isEditing ? `${draftItems.length} ذكر` : `${completedCount}/${azkarItems.length}`}
                </span>
              </div>
              <p className="text-[12px] text-[#534A40] mt-0.5">
                {isEditing
                  ? 'إضافة أو تعديل أو ترتيب الأذكار المخصّصة لك'
                  : 'الورد اليومي المختصر — انقر على الذكر للعدّ'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isEditing && (
              <>
                {/* Compact Morning / Evening switch */}
                <div
                  role="tablist"
                  aria-label="فترة الأذكار"
                  className="inline-flex items-center rounded-lg bg-[#C5BBA8] p-0.5 border border-[#B3A892]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={period === 'morning'}
                    onClick={() => setPeriod('morning')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-bold transition-colors cursor-pointer ${
                      period === 'morning'
                        ? 'bg-[#EAE4D6] text-[#1D1813] shadow-2xs'
                        : 'text-[#4D443A] hover:text-[#1D1813]'
                    }`}
                  >
                    <Sun size={12.5} className={period === 'morning' ? 'text-[#7B5416]' : ''} />
                    <span>الصباح</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={period === 'evening'}
                    onClick={() => setPeriod('evening')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-bold transition-colors cursor-pointer ${
                      period === 'evening'
                        ? 'bg-[#EAE4D6] text-[#1D1813] shadow-2xs'
                        : 'text-[#4D443A] hover:text-[#1D1813]'
                    }`}
                  >
                    <Moon size={12.5} className={period === 'evening' ? 'text-[#3A342C]' : ''} />
                    <span>المساء</span>
                  </button>
                </div>

                {hasAnyProgress && (
                  <button
                    type="button"
                    onClick={handleResetAll}
                    title="تصفير العدّاد"
                    aria-label="تصفير العدّاد"
                    className="p-2 rounded-lg text-[#4B4238] hover:text-[#1D1813] hover:bg-[#C4BA9F]/70 transition-colors cursor-pointer"
                  >
                    <RotateCcw size={15} />
                  </button>
                )}

                <button
                  type="button"
                  data-testid="azkar-settings-btn"
                  onClick={handleOpenEditor}
                  title="تعديل وإضافة الأذكار"
                  aria-label="إعدادات وتعديل الأذكار"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#C5BBA8] hover:bg-[#B8AD98] text-[#1D1813] text-[12px] font-bold border border-[#B3A892] transition-colors cursor-pointer"
                >
                  <Settings size={14} />
                  <span>تعديل</span>
                </button>
              </>
            )}

            {isEditing && (
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#C5BBA8] hover:bg-[#B8AD98] text-[#1D1813] text-[12px] font-bold border border-[#B3A892] cursor-pointer"
              >
                <ArrowRight size={14} />
                <span>العودة للأذكار</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              title="إغلاق (Esc)"
              aria-label="إغلاق"
              className="p-2 rounded-lg text-[#4B4238] hover:text-[#1D1813] hover:bg-[#C4BA9F]/70 transition-colors cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 custom-scrollbar">
          {isEditing ? (
            <div data-testid="azkar-editor-panel" className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#C2B8A3]">
                <button
                  type="button"
                  onClick={() =>
                    setDraftItems((prev) => [
                      ...prev,
                      {
                        id: `azkar-custom-${Date.now()}`,
                        num: String(prev.length + 1),
                        title: '',
                        text: '',
                        target: 3,
                        tier: 'primary',
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#5C4112] hover:bg-[#48320C] text-[#FAF6EC] text-xs font-bold cursor-pointer"
                >
                  <Plus size={14} />
                  <span>إضافة ذكر جديد</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleResetDefaults}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#D1C8B5] hover:bg-[#C5BBA6] border border-[#B5AA94] text-[#3B332A] text-xs font-bold cursor-pointer"
                  >
                    <RotateCcw size={13} />
                    <span>استعادة الافتراضي</span>
                  </button>
                  <button
                    type="button"
                    data-testid="azkar-save-editor-btn"
                    onClick={handleSaveEditor}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#295E3C] hover:bg-[#1F4B2F] text-white text-xs font-bold cursor-pointer"
                  >
                    <Check size={14} />
                    <span>حفظ التعديلات</span>
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {draftItems.map((item, idx) => (
                  <div
                    key={item.id}
                    className="p-3.5 rounded-xl bg-[#EAE4D6] border border-[#C6BBA5] space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={item.num}
                          onChange={(e) =>
                            setDraftItems((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, num: e.target.value } : x))
                            )
                          }
                          placeholder="#"
                          title="الرقم"
                          className="w-12 h-7 px-2 rounded-md bg-[#F6F2E8] border border-[#BEB39D] text-center font-mono text-xs font-bold text-[#1D1813]"
                        />
                        <input
                          type="text"
                          value={item.title || ''}
                          onChange={(e) =>
                            setDraftItems((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x))
                            )
                          }
                          placeholder="عنوان اختياري (مثل: سيد الاستغفار)"
                          className="w-48 h-7 px-2.5 rounded-md bg-[#F6F2E8] border border-[#BEB39D] text-xs font-semibold text-[#1D1813] placeholder:text-[#7B7062]"
                        />
                        <label className="inline-flex items-center gap-1 text-[11px] font-bold text-[#4A4136]">
                          <span>التكرار:</span>
                          <input
                            type="number"
                            min={1}
                            max={1000}
                            value={item.target}
                            onChange={(e) =>
                              setDraftItems((prev) =>
                                prev.map((x, i) =>
                                  i === idx
                                    ? { ...x, target: Math.max(1, Number(e.target.value) || 1) }
                                    : x
                                )
                              )
                            }
                            className="w-14 h-7 px-1.5 rounded-md bg-[#F6F2E8] border border-[#BEB39D] text-center font-mono text-xs font-bold text-[#1D1813]"
                          />
                        </label>
                        <select
                          value={item.tier}
                          onChange={(e) =>
                            setDraftItems((prev) =>
                              prev.map((x, i) =>
                                i === idx
                                  ? {
                                      ...x,
                                      tier: e.target.value === 'secondary' ? 'secondary' : 'primary',
                                    }
                                  : x
                              )
                            )
                          }
                          className="h-7 px-2 rounded-md bg-[#F6F2E8] border border-[#BEB39D] text-[11px] font-bold text-[#1D1813]"
                        >
                          <option value="primary">أولوية أولى</option>
                          <option value="secondary">أولوية ثانية</option>
                        </select>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveDraftItem(idx, -1)}
                          title="تحريك لأعلى"
                          className="p-1.5 rounded-md bg-[#DCD4C3] hover:bg-[#CEC4AF] text-[#352E26] disabled:opacity-35 cursor-pointer"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={idx === draftItems.length - 1}
                          onClick={() => handleMoveDraftItem(idx, 1)}
                          title="تحريك لأسفل"
                          className="p-1.5 rounded-md bg-[#DCD4C3] hover:bg-[#CEC4AF] text-[#352E26] disabled:opacity-35 cursor-pointer"
                        >
                          <ArrowDown size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftItems((prev) => prev.filter((_, i) => i !== idx))
                          }
                          title="حذف الذكر"
                          className="p-1.5 rounded-md bg-[#E6CFCB] hover:bg-rose-200 text-rose-800 cursor-pointer"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>

                    <textarea
                      rows={2}
                      value={item.text}
                      onChange={(e) =>
                        setDraftItems((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, text: e.target.value } : x))
                        )
                      }
                      placeholder="اكتب نص الذكر هنا..."
                      className="w-full p-2.5 rounded-lg bg-[#F6F2E8] border border-[#BEB39D] text-sm font-serif leading-relaxed text-[#1D1813] focus:outline-none focus:border-[#7B5416]"
                    />
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <>
          {/* Primary Priority Layer (1, 3, 4, 5) */}
          <section aria-label="الأذكار الأساسية" className="space-y-3">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[12px] font-bold text-[#634716] tracking-wide">
                الأولوية الأولى
              </span>
              <span className="text-[11.5px] text-[#5C5347]">
                أذكار التحصين والاستفتاح
              </span>
            </div>

            <div className="space-y-3">
              {primaryItems.map((item) => {
                const count = currentCounts[item.num] ?? 0;
                const isDone = count >= item.target;

                return (
                  <div
                    key={item.num}
                    className={`group relative rounded-lg border transition-colors flex items-stretch ${
                      isDone
                        ? 'bg-[#D4DFD3] border-[#B1C4B0]'
                        : 'bg-[#E8E2D4] border-[#C9C0AC] hover:border-[#B4A890] hover:bg-[#EDE8DB]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleIncrement(item)}
                      className="flex-1 text-right px-5 py-4 flex items-start justify-between gap-4 cursor-pointer select-none focus:outline-none"
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <span
                          className={`mt-1.5 w-7 h-7 rounded-md text-[13px] font-mono tabular-nums font-bold flex items-center justify-center shrink-0 border ${
                            isDone
                              ? 'bg-[#C4D6C4] border-[#A3BCA3] text-[#225033]'
                              : 'bg-[#DDD3BE] border-[#C5B799] text-[#5F4414]'
                          }`}
                        >
                          {item.num}
                        </span>

                        <div className="min-w-0 flex-1">
                          {item.title && (
                            <div className="flex items-center gap-2 mb-1">
                              <span className="text-[14.5px] font-bold text-[#352E26]">
                                {item.title}
                              </span>
                            </div>
                          )}
                          <p
                            style={dhikrFontStyle}
                            className={`text-[21px] sm:text-[22px] font-medium leading-[2.08] ${
                              isDone ? 'text-[#3F4B3F]' : 'text-[#1B1712]'
                            }`}
                          >
                            {item.text}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0 pt-1">
                        <span
                          className={`inline-flex items-center justify-center gap-1 min-w-[50px] px-2.5 py-1 rounded-md text-[12.5px] font-mono tabular-nums font-bold border ${
                            isDone
                              ? 'bg-[#295E3C] border-[#295E3C] text-[#F2EFE8]'
                              : count > 0
                                ? 'bg-[#DFD2B6] border-[#C4B089] text-[#5B3F10]'
                                : 'bg-[#DED7C7] border-[#C5BCAA] text-[#3F382F]'
                          }`}
                        >
                          {isDone ? (
                            <>
                              <Check size={13} strokeWidth={2.5} />
                              <span>×{item.target}</span>
                            </>
                          ) : item.target === 1 ? (
                            <span>×1</span>
                          ) : (
                            <span>
                              {count}/{item.target}
                            </span>
                          )}
                        </span>
                      </div>
                    </button>

                    {count > 0 && (
                      <button
                        type="button"
                        onClick={(e) => handleResetItem(e, item.num)}
                        title="تصفير هذا الذكر"
                        aria-label="تصفير هذا الذكر"
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 px-2.5 border-r border-[#C9C0AC] text-[#5B5247] hover:text-[#1D1813] hover:bg-[#D8D0C0] transition-opacity cursor-pointer shrink-0 flex items-center"
                      >
                        <RotateCcw size={13} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Secondary / Lower Priority Layer (6, 7) */}
          <section
            aria-label="أذكار إضافية"
            className="rounded-lg bg-[#D3CBB9]/90 border border-[#BEB39D] p-4 space-y-2.5"
          >
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[12px] font-bold text-[#52493E]">
                أولوية ثانية
              </span>
              <span className="text-[11px] text-[#665C4F]">
                المكمِّلات
              </span>
            </div>

            <div className="space-y-2">
              {secondaryItems.map((item) => {
                const count = currentCounts[item.num] ?? 0;
                const isDone = count >= item.target;

                return (
                  <div
                    key={item.num}
                    className={`group rounded-md border transition-colors flex items-stretch ${
                      isDone
                        ? 'bg-[#CDD9CC] border-[#ADBFAC]'
                        : 'bg-[#DFD8C9] border-[#C6BBA5] hover:border-[#B3A68E] hover:bg-[#E4DDD0]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleIncrement(item)}
                      className="flex-1 text-right px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer select-none focus:outline-none"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <span
                          className={`w-6 h-6 rounded text-[12px] font-mono tabular-nums font-bold flex items-center justify-center shrink-0 border ${
                            isDone
                              ? 'bg-[#C0D1BF] border-[#A0B79F] text-[#235234]'
                              : 'bg-[#D3CBB8] border-[#BEB39C] text-[#4E463C]'
                          }`}
                        >
                          {item.num}
                        </span>
                        <p
                          style={dhikrFontStyle}
                          className={`text-[17.5px] font-medium leading-[1.95] ${
                            isDone ? 'text-[#424E42]' : 'text-[#2D2720]'
                          }`}
                        >
                          {item.text}
                        </p>
                      </div>

                      <span
                        className={`inline-flex items-center justify-center gap-1 min-w-[44px] px-2 py-0.5 rounded text-[12px] font-mono tabular-nums font-bold border shrink-0 ${
                          isDone
                            ? 'bg-[#295E3C] border-[#295E3C] text-[#F2EFE8]'
                            : count > 0
                              ? 'bg-[#DCD0B4] border-[#C2AE88] text-[#5B3F10]'
                              : 'bg-[#D5CEBE] border-[#BFB59F] text-[#4E463C]'
                        }`}
                      >
                        {isDone ? (
                          <>
                            <Check size={12} strokeWidth={2.5} />
                            <span>×{item.target}</span>
                          </>
                        ) : (
                          <span>
                            {count}/{item.target}
                          </span>
                        )}
                      </span>
                    </button>

                    {count > 0 && (
                      <button
                        type="button"
                        onClick={(e) => handleResetItem(e, item.num)}
                        title="تصفير هذا الذكر"
                        aria-label="تصفير هذا الذكر"
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 px-2 border-r border-[#C6BBA5] text-[#5B5247] hover:text-[#1D1813] hover:bg-[#CFC6B4] transition-opacity cursor-pointer shrink-0 flex items-center"
                      >
                        <RotateCcw size={12} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
};
