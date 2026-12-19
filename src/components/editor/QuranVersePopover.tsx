import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  CornerDownLeft,
  ListOrdered,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import {
  buildQuranRangePayload,
  filterSurahAyat,
  findSurahByQuery,
  formatQuranVerseCitation,
  getCachedQuranDataset,
  getSurahAyatFromDataset,
  loadQuranDataset,
  QuranDataset,
  QuranSearchResult,
  QuranSurahMeta,
  QuranVerseInsertionPayload,
  searchQuranDataset,
  toArabicIndicDigits,
} from '../../utils/quranHelpers';

interface QuranVersePopoverProps {
  isOpen: boolean;
  position?: { top: number; left: number };
  defaultSurahNumber?: number;
  onSelect: (payload: QuranVerseInsertionPayload) => void;
  onClose: () => void;
}

type PickerTab = 'browse' | 'search';

const SEARCH_EXAMPLES = [
  'البقرة 255',
  'آل عمران 190-191',
  'إن مع العسر يسرا',
  'الله نور السماوات',
];

let lastPickedSurahNumber = 2; // Remembers user's last selected Surah within the session

export const QuranVersePopover: React.FC<QuranVersePopoverProps> = ({
  isOpen,
  defaultSurahNumber,
  onSelect,
  onClose,
}) => {
  const [dataset, setDataset] = useState<QuranDataset | null>(() => getCachedQuranDataset());
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<PickerTab>('browse');
  const [withTashkeel, setWithTashkeel] = useState(true);

  // Tab 1: Visual Surah & Ayah Picker state
  const [selectedSurahNum, setSelectedSurahNum] = useState<number>(
    defaultSurahNumber && defaultSurahNumber >= 1 && defaultSurahNumber <= 114
      ? defaultSurahNumber
      : lastPickedSurahNumber
  );
  const [fromAyah, setFromAyah] = useState<number>(1);
  const [toAyah, setToAyah] = useState<number>(1);
  const [surahFilter, setSurahFilter] = useState<string>('');

  // Tab 2: Whole-Quran Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSearchIdx, setSelectedSearchIdx] = useState(0);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const surahFilterRef = useRef<HTMLInputElement>(null);
  const ayahRowRefs = useRef<Record<number, HTMLDivElement | null>>({});

  // Lazy-load offline Quran JSON ONLY when the picker opens
  useEffect(() => {
    if (!isOpen) return;

    const initialSurah =
      defaultSurahNumber && defaultSurahNumber >= 1 && defaultSurahNumber <= 114
        ? defaultSurahNumber
        : lastPickedSurahNumber;
    setSelectedSurahNum(initialSurah);
    setFromAyah(1);
    setToAyah(1);
    setSurahFilter('');
    setSearchQuery('');
    setSelectedSearchIdx(0);
    setActiveTab('browse');
    setLoadError(null);

    const existing = getCachedQuranDataset();
    if (existing) {
      setDataset(existing);
    } else {
      let active = true;
      setLoading(true);
      loadQuranDataset()
        .then((data) => {
          if (!active) return;
          setDataset(data);
          setLoading(false);
        })
        .catch((err) => {
          if (!active) return;
          setLoadError(err?.message || 'تعذر تحميل نص القرآن الكريم المحلي');
          setLoading(false);
        });
      return () => {
        active = false;
      };
    }
  }, [isOpen, defaultSurahNumber]);

  // Focus appropriate input on tab change
  useEffect(() => {
    if (!isOpen || loading) return;
    const t = window.setTimeout(() => {
      if (activeTab === 'search') {
        searchInputRef.current?.focus();
      } else {
        surahFilterRef.current?.focus();
      }
    }, 30);
    return () => window.clearTimeout(t);
  }, [isOpen, activeTab, loading]);

  // Escape key closes modal
  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  const selectedSurahMeta = useMemo<QuranSurahMeta | null>(() => {
    if (!dataset) return null;
    return dataset.surahs.find((s) => s.number === selectedSurahNum) || dataset.surahs[0] || null;
  }, [dataset, selectedSurahNum]);

  const selectedSurahAyat = useMemo(() => {
    if (!dataset || !selectedSurahMeta) return [];
    return getSurahAyatFromDataset(dataset, selectedSurahMeta.number);
  }, [dataset, selectedSurahMeta]);

  const filteredSurahAyat = useMemo(
    () => filterSurahAyat(selectedSurahAyat, surahFilter),
    [selectedSurahAyat, surahFilter]
  );

  // Live preview payload for Tab 1 (Visual Picker)
  const previewPayload = useMemo<QuranVerseInsertionPayload | null>(() => {
    if (!dataset || !selectedSurahMeta) return null;
    return buildQuranRangePayload(
      dataset,
      selectedSurahMeta.number,
      fromAyah,
      toAyah,
      withTashkeel
    );
  }, [dataset, selectedSurahMeta, fromAyah, toAyah, withTashkeel]);

  // Tab 2: Whole-Quran Search results (only when query is non-empty)
  const searchResults = useMemo<QuranSearchResult[]>(() => {
    if (!dataset || !searchQuery.trim()) return [];
    return searchQuranDataset(dataset, searchQuery, 30);
  }, [dataset, searchQuery]);

  const matchedSurahInSearch = useMemo<QuranSurahMeta | null>(() => {
    if (!dataset || !searchQuery.trim()) return null;
    return findSurahByQuery(dataset.surahs, searchQuery);
  }, [dataset, searchQuery]);

  useEffect(() => {
    setSelectedSearchIdx(0);
  }, [searchQuery, searchResults.length]);

  const handleSelectSurah = (surahNum: number, initialAyah = 1) => {
    const meta = dataset?.surahs.find((s) => s.number === surahNum);
    const maxAyah = meta?.ayahCount || 1;
    const clampedAyah = Math.min(maxAyah, Math.max(1, initialAyah));
    lastPickedSurahNumber = surahNum;
    setSelectedSurahNum(surahNum);
    setFromAyah(clampedAyah);
    setToAyah(clampedAyah);
    setSurahFilter('');
    setActiveTab('browse');
    window.setTimeout(() => {
      ayahRowRefs.current[clampedAyah]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 50);
  };

  const handleFromAyahChange = (rawVal: string) => {
    if (!selectedSurahMeta) return;
    const parsed = parseInt(rawVal, 10);
    if (!Number.isFinite(parsed)) {
      setFromAyah(1);
      setToAyah(1);
      return;
    }
    const clamped = Math.min(selectedSurahMeta.ayahCount, Math.max(1, parsed));
    const wasSingle = fromAyah === toAyah;
    setFromAyah(clamped);
    if (wasSingle || toAyah < clamped) {
      setToAyah(clamped);
    }
    ayahRowRefs.current[clamped]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleToAyahChange = (rawVal: string) => {
    if (!selectedSurahMeta) return;
    const parsed = parseInt(rawVal, 10);
    if (!Number.isFinite(parsed)) {
      setToAyah(fromAyah);
      return;
    }
    const clamped = Math.min(selectedSurahMeta.ayahCount, Math.max(fromAyah, parsed));
    setToAyah(clamped);
  };

  const handleAyahRowClick = (ayahNum: number, shiftKey: boolean) => {
    if (shiftKey) {
      const lo = Math.min(fromAyah, ayahNum);
      const hi = Math.max(fromAyah, ayahNum);
      setFromAyah(lo);
      setToAyah(hi);
    } else {
      setFromAyah(ayahNum);
      setToAyah(ayahNum);
    }
  };

  const handleQuickInsertSingleAyah = (ayahNum: number) => {
    if (!dataset || !selectedSurahMeta) return;
    const payload = buildQuranRangePayload(
      dataset,
      selectedSurahMeta.number,
      ayahNum,
      ayahNum,
      withTashkeel
    );
    if (payload) {
      lastPickedSurahNumber = selectedSurahMeta.number;
      onSelect(payload);
    }
  };

  const handleConfirmPreview = () => {
    if (!previewPayload) return;
    lastPickedSurahNumber = previewPayload.surah;
    onSelect(previewPayload);
  };

  const commitSearchResult = (item: QuranSearchResult) => {
    lastPickedSurahNumber = item.surah;
    onSelect({
      surah: item.surah,
      surahName: item.surahName,
      ayahStart: item.ayahStart,
      ayahEnd: item.ayahEnd,
      text: withTashkeel ? item.textUthmani : item.textPlain,
      withTashkeel,
    });
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (searchResults.length > 0) {
        setSelectedSearchIdx((prev) => (prev + 1) % searchResults.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (searchResults.length > 0) {
        setSelectedSearchIdx((prev) => (prev - 1 + searchResults.length) % searchResults.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = searchResults[selectedSearchIdx];
      if (target) commitSearchResult(target);
    }
  };

  if (!isOpen) return null;

  const selectedCount = Math.max(1, toAyah - fromAyah + 1);
  const rangeLo = Math.min(fromAyah, toAyah);
  const rangeHi = Math.max(fromAyah, toAyah);

  return (
    <div
      dir="rtl"
      data-testid="quran-verse-popover-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[9998] bg-stone-950/30 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="إدراج آية قرآنية"
        data-testid="quran-verse-popover"
        className="w-[620px] max-w-full max-h-[86vh] bg-white border border-stone-200/95 rounded-2xl shadow-2xl overflow-hidden flex flex-col modal-enter"
      >
        {/* Header */}
        <div className="px-4 py-3 bg-[#FAF8F4] border-b border-stone-200/80 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-amber-100/90 text-amber-800 flex items-center justify-center shrink-0">
              <BookOpen size={15} />
            </span>
            <div>
              <h2 className="text-[13.5px] font-bold text-stone-900 leading-tight">
                إدراج آية قرآنية
              </h2>
              <p className="text-[11px] text-stone-500 leading-tight mt-0.5">
                اختر السورة والآية مباشرة أو ابحث بأي كلمة في المصحف الشريف
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Tashkeel Toggle */}
            <div className="inline-flex items-center rounded-lg bg-stone-100 p-0.5 border border-stone-200/80 text-[11px] font-semibold">
              <button
                type="button"
                data-testid="quran-popover-tashkeel-on"
                onClick={() => setWithTashkeel(true)}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  withTashkeel
                    ? 'bg-white text-amber-900 shadow-2xs'
                    : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                بالتشكيل
              </button>
              <button
                type="button"
                data-testid="quran-popover-tashkeel-off"
                onClick={() => setWithTashkeel(false)}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  !withTashkeel
                    ? 'bg-white text-amber-900 shadow-2xs'
                    : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                بدون تشكيل
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100 cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Mode Switcher Tabs */}
        <div className="px-4 pt-2.5 pb-2 bg-white border-b border-stone-100 flex items-center gap-2 shrink-0">
          <div
            role="tablist"
            className="inline-flex w-full sm:w-auto items-center p-1 rounded-xl bg-stone-100/90 border border-stone-200/75 text-xs font-bold"
          >
            <button
              type="button"
              role="tab"
              data-testid="quran-tab-browse"
              aria-selected={activeTab === 'browse'}
              onClick={() => setActiveTab('browse')}
              className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
                activeTab === 'browse'
                  ? 'bg-white text-stone-950 shadow-2xs'
                  : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              <ListOrdered size={13.5} className="text-amber-700" />
              <span>اختيار سورة وآية</span>
            </button>
            <button
              type="button"
              role="tab"
              data-testid="quran-tab-search"
              aria-selected={activeTab === 'search'}
              onClick={() => setActiveTab('search')}
              className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
                activeTab === 'search'
                  ? 'bg-white text-stone-950 shadow-2xs'
                  : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              <Search size={13.5} className="text-amber-700" />
              <span>بحث في القرآن كله</span>
            </button>
          </div>
        </div>

        {/* Body */}
        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2.5 text-stone-500 text-xs">
            <Loader2 size={22} className="animate-spin text-amber-600" />
            <span>جاري تحميل المصحف الشريف محلياً...</span>
          </div>
        ) : loadError || !dataset ? (
          <div className="py-12 px-6 text-center text-xs text-rose-600">
            {loadError || 'تعذر تحميل بيانات المصحف الشريف'}
          </div>
        ) : activeTab === 'browse' ? (
          /* =================================================================
           * TAB 1: VISUAL SURAH + AYAH / RANGE PICKER
           * ================================================================= */
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Step 1 Controls: Surah dropdown + From Ayah + To Ayah */}
            <div className="px-4 py-3 bg-[#FCFBF8] border-b border-stone-200/75 space-y-2.5 shrink-0">
              <div className="grid grid-cols-12 gap-2.5 items-end">
                {/* Surah Dropdown */}
                <div className="col-span-12 sm:col-span-6">
                  <label
                    htmlFor="quran-picker-surah-select"
                    className="block text-[11px] font-bold text-stone-600 mb-1"
                  >
                    السورة
                  </label>
                  <select
                    id="quran-picker-surah-select"
                    data-testid="quran-picker-surah-select"
                    value={selectedSurahMeta?.number || 1}
                    onChange={(e) => handleSelectSurah(Number(e.target.value), 1)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-stone-200 text-xs font-bold text-stone-900 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 cursor-pointer"
                  >
                    {dataset.surahs.map((s) => (
                      <option key={s.number} value={s.number}>
                        {toArabicIndicDigits(s.number)}. سورة {s.name} ({toArabicIndicDigits(s.ayahCount)} آية)
                      </option>
                    ))}
                  </select>
                </div>

                {/* From Ayah */}
                <div className="col-span-6 sm:col-span-3">
                  <label
                    htmlFor="quran-picker-from-ayah"
                    className="block text-[11px] font-bold text-stone-600 mb-1"
                  >
                    من آية (١-{toArabicIndicDigits(selectedSurahMeta?.ayahCount || 1)})
                  </label>
                  <input
                    id="quran-picker-from-ayah"
                    data-testid="quran-picker-from-ayah"
                    type="number"
                    min={1}
                    max={selectedSurahMeta?.ayahCount || 1}
                    value={fromAyah}
                    onChange={(e) => handleFromAyahChange(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-stone-200 text-xs font-bold text-stone-900 text-center tabular-nums focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15"
                  />
                </div>

                {/* To Ayah */}
                <div className="col-span-6 sm:col-span-3">
                  <label
                    htmlFor="quran-picker-to-ayah"
                    className="block text-[11px] font-bold text-stone-600 mb-1"
                  >
                    إلى آية
                  </label>
                  <input
                    id="quran-picker-to-ayah"
                    data-testid="quran-picker-to-ayah"
                    type="number"
                    min={fromAyah}
                    max={selectedSurahMeta?.ayahCount || 1}
                    value={toAyah}
                    onChange={(e) => handleToAyahChange(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-stone-200 text-xs font-bold text-stone-900 text-center tabular-nums focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15"
                  />
                </div>
              </div>

              {/* Filter inside selected Surah */}
              <div className="relative flex items-center">
                <Search size={13.5} className="absolute right-3 text-stone-400 pointer-events-none" />
                <input
                  ref={surahFilterRef}
                  type="text"
                  data-testid="quran-picker-surah-filter"
                  value={surahFilter}
                  onChange={(e) => setSurahFilter(e.target.value)}
                  placeholder={`ابحث برقم الآية (مثل 255) أو بكلمة داخل سورة ${selectedSurahMeta?.name || ''}...`}
                  className="w-full pr-9 pl-8 py-1.5 text-xs bg-white border border-stone-200 rounded-xl text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15"
                />
                {surahFilter && (
                  <button
                    type="button"
                    onClick={() => setSurahFilter('')}
                    aria-label="مسح التصفية"
                    className="absolute left-2.5 p-0.5 rounded text-stone-400 hover:text-stone-700 cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable Ayah List of Selected Surah */}
            <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-1.5 bg-white">
              {filteredSurahAyat.length === 0 ? (
                <div className="py-10 text-center text-xs text-stone-400">
                  لا توجد آية مطابقة داخل سورة {selectedSurahMeta?.name} للبحث «{surahFilter}».
                </div>
              ) : (
                filteredSurahAyat.map((ayah) => {
                  const isInRange = ayah.ayah >= rangeLo && ayah.ayah <= rangeHi;
                  const text = withTashkeel ? ayah.textUthmani : ayah.textPlain;

                  return (
                    <div
                      key={ayah.ayah}
                      ref={(el) => {
                        ayahRowRefs.current[ayah.ayah] = el;
                      }}
                      data-testid={`quran-picker-ayah-row-${ayah.ayah}`}
                      onClick={(e) => handleAyahRowClick(ayah.ayah, e.shiftKey)}
                      onDoubleClick={() => handleQuickInsertSingleAyah(ayah.ayah)}
                      className={`group rounded-xl border px-3.5 py-2.5 transition-colors cursor-pointer ${
                        isInRange
                          ? 'bg-amber-50/90 border-amber-300/95'
                          : 'bg-white border-stone-100 hover:bg-stone-50/90 hover:border-stone-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <span
                            className={`mt-1 w-7 h-7 rounded-lg text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums ${
                              isInRange
                                ? 'bg-amber-600 text-white'
                                : 'bg-stone-100 text-stone-600 group-hover:bg-amber-100/80 group-hover:text-amber-900'
                            }`}
                          >
                            {toArabicIndicDigits(ayah.ayah)}
                          </span>
                          <p
                            className="text-stone-900 leading-[2.05] text-right m-0 flex-1"
                            style={{
                              fontFamily: '"Amiri", "Traditional Arabic", serif',
                              fontSize: '17px',
                            }}
                          >
                            {text}
                          </p>
                        </div>

                        <button
                          type="button"
                          data-testid={`quran-picker-quick-insert-${ayah.ayah}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleQuickInsertSingleAyah(ayah.ayah);
                          }}
                          title={`إدراج الآية ${toArabicIndicDigits(ayah.ayah)} مباشرة`}
                          className={`shrink-0 mt-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                            isInRange
                              ? 'bg-amber-700 text-white hover:bg-amber-800'
                              : 'bg-stone-100 text-stone-600 hover:bg-amber-600 hover:text-white opacity-80 group-hover:opacity-100'
                          }`}
                        >
                          إدراج
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Live Selection Preview + Primary Insert Button */}
            {previewPayload && (
              <div className="px-4 py-3 bg-[#FAF8F4] border-t border-stone-200/85 shrink-0 space-y-2.5">
                <div
                  data-testid="quran-picker-preview"
                  className="rounded-xl bg-white border border-amber-200/80 px-3.5 py-2.5"
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-[11px] font-bold text-amber-900">
                      {formatQuranVerseCitation(
                        previewPayload.surahName,
                        previewPayload.ayahStart,
                        previewPayload.ayahEnd
                      )}
                    </span>
                    <span className="text-[10.5px] text-stone-400">
                      {selectedCount === 1
                        ? 'آية واحدة · استخدم Shift+نقر لتحديد عدة آيات'
                        : `${toArabicIndicDigits(selectedCount)} آيات متتالية`}
                    </span>
                  </div>
                  <p
                    className="text-stone-900 leading-[2.05] py-0.5 line-clamp-2 m-0"
                    style={{
                      fontFamily: '"Amiri", "Traditional Arabic", serif',
                      fontSize: '15.5px',
                    }}
                  >
                    ﴿ {previewPayload.text} ﴾
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-stone-400">
                    نقر مزدوج على أي آية لإدراجها فوراً
                  </span>
                  <button
                    type="button"
                    data-testid="quran-picker-insert-btn"
                    onClick={handleConfirmPreview}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
                  >
                    <Check size={14} />
                    <span>
                      {selectedCount === 1
                        ? `إدراج الآية ${toArabicIndicDigits(rangeLo)}`
                        : `إدراج الآيات (${toArabicIndicDigits(rangeLo)}-${toArabicIndicDigits(rangeHi)})`}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* =================================================================
           * TAB 2: WHOLE-QURAN INSTANT SEARCH (WORDS OR REFERENCE)
           * ================================================================= */
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="p-3 border-b border-stone-100 bg-[#FCFBF8] shrink-0">
              <div className="relative flex items-center">
                <Search size={14.5} className="absolute right-3.5 text-stone-400 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  data-testid="quran-verse-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="اكتب كلمات من الآية، أو مرجعاً مثل: البقرة 255 · البقرة 1-5 · 2:255"
                  className="w-full pr-10 pl-9 py-2.5 text-xs bg-white border border-stone-200 rounded-xl text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="مسح البحث"
                    className="absolute left-3 p-0.5 rounded text-stone-400 hover:text-stone-700 cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>

            {/* If user typed a Surah name in Search, offer a 1-click jump to browse all its Ayat */}
            {matchedSurahInSearch && (
              <div className="px-3 pt-2.5 shrink-0">
                <button
                  type="button"
                  data-testid="quran-search-open-surah-btn"
                  onClick={() => handleSelectSurah(matchedSurahInSearch.number, 1)}
                  className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100/80 border border-amber-200/90 text-amber-950 text-xs font-bold transition-colors cursor-pointer"
                >
                  <span>
                    تصفح واختيار آية محددة من سورة {matchedSurahInSearch.name} (
                    {toArabicIndicDigits(matchedSurahInSearch.ayahCount)} آية)
                  </span>
                  <ArrowLeft size={14} className="shrink-0" />
                </button>
              </div>
            )}

            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-1.5 bg-white">
              {!searchQuery.trim() ? (
                <div className="py-10 px-4 text-center space-y-4">
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-stone-700">
                      ابحث في كامل المصحف الشريف (٦٢٣٦ آية) بدون اتصال
                    </p>
                    <p className="text-[11.5px] text-stone-400">
                      اكتب أي كلمة من الآية بدون تشكيل، أو اكتب اسم السورة ورقم الآية مباشرة:
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    {SEARCH_EXAMPLES.map((example) => (
                      <button
                        key={example}
                        type="button"
                        onClick={() => setSearchQuery(example)}
                        className="px-3 py-1.5 rounded-lg bg-stone-100 hover:bg-amber-50 border border-stone-200/80 hover:border-amber-300 text-xs font-semibold text-stone-700 hover:text-amber-900 transition-colors cursor-pointer"
                      >
                        {example}
                      </button>
                    ))}
                  </div>
                </div>
              ) : searchResults.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-stone-400">
                  لا توجد آيات مطابقة لـ «{searchQuery}». جرّب كتابة كلمة أخرى أو استخدم تبويب «اختيار سورة وآية».
                </div>
              ) : (
                searchResults.map((item, idx) => {
                  const isSelected = idx === selectedSearchIdx;
                  const previewText = withTashkeel ? item.textUthmani : item.textPlain;
                  const citation = formatQuranVerseCitation(
                    item.surahName,
                    item.ayahStart,
                    item.ayahEnd
                  );

                  return (
                    <div
                      key={`${item.surah}:${item.ayahStart}-${item.ayahEnd}`}
                      data-testid={`quran-verse-option-${item.surah}-${item.ayahStart}`}
                      onMouseEnter={() => setSelectedSearchIdx(idx)}
                      onClick={() => commitSearchResult(item)}
                      className={`w-full text-right px-3.5 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-amber-50/90 border-amber-300/90'
                          : 'bg-white border-stone-100 hover:bg-stone-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-[11.5px] font-bold text-amber-800">{citation}</span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectSurah(item.surah, item.ayahStart);
                            }}
                            className="text-[10.5px] font-semibold text-stone-500 hover:text-amber-800 underline cursor-pointer"
                          >
                            عرض في السورة
                          </button>
                          <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-amber-700">
                            <CornerDownLeft size={11} />
                            إدراج
                          </span>
                        </div>
                      </div>
                      <p
                        className="text-stone-900 leading-[2.1] py-0.5 line-clamp-3 m-0"
                        style={{
                          fontFamily: '"Amiri", "Traditional Arabic", serif',
                          fontSize: '16px',
                        }}
                      >
                        ﴿ {previewText} ﴾
                      </p>
                    </div>
                  );
                })
              )}
            </div>

            <div className="px-4 py-2 bg-stone-50 border-t border-stone-100 flex items-center justify-between text-[10.5px] text-stone-400 shrink-0">
              <span>Enter للإدراج • ↑↓ للتنقل • Esc للإغلاق</span>
              <span>١١٤ سورة · ٦٢٣٦ آية</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
