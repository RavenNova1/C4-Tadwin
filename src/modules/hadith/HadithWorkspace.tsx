import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  FilePlus2,
  Filter,
  GitBranch,
  HelpCircle,
  Layers,
  Loader2,
  MapPin,
  Minus,
  Plus,
  Search,
  Sparkles,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { hubApi } from '../../services/hubApi';
import type {
  HadithDetailResponse,
  HadithNarratorNode,
  HadithSearchItem,
  HadithStatusResponse,
  HadithTreeResponse,
  NarratorDetailResponse,
  NarratorSummaryItem,
} from '../../shared/apiContract';
import type { AppSettings } from '../../types';
import {
  computeMatnWordDiff,
  formatHadithForMasala,
  getTierVisualMeta,
} from '../../utils/hadithHelpers';
import { HadithSetupCard } from './HadithSetupCard';
import { IsnadTreeCanvas, type TreeScopeMode } from './IsnadTreeCanvas';

interface HadithWorkspaceProps {
  settings: AppSettings;
  hasActiveMasala: boolean;
  onCreateMasalaFromHadith: (title: string, text: string) => void;
  onInsertIntoActiveMasala?: (text: string) => void;
}

type SearchMode = 'hadiths' | 'narrators';
type SearchScope = 'all' | 'matn';
type GradeFilter = 'all' | 'strong_only' | 'has_weak';
type InspectorTab = 'takhreej' | 'narrator';

const FONT_SIZE_KEY = 'aljami_hadith_font_size_v1';
const PAGE_SIZE = 30;
const NARRATOR_PAGE_SIZE = 40;

function loadHadithFontSize(): number {
  try {
    const raw = Number(window.localStorage.getItem(FONT_SIZE_KEY));
    if (Number.isFinite(raw) && raw >= 15 && raw <= 32) return raw;
  } catch {
    // ignore
  }
  return 20;
}

export const HadithWorkspace: React.FC<HadithWorkspaceProps> = ({
  settings,
  hasActiveMasala,
  onCreateMasalaFromHadith,
  onInsertIntoActiveMasala,
}) => {
  const searchInputId = useId();
  const takhreejTabId = useId();
  const narratorTabId = useId();

  const [status, setStatus] = useState<HadithStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [isRelinking, setIsRelinking] = useState(false);

  // Search & Filters
  const [searchMode, setSearchMode] = useState<SearchMode>('hadiths');
  const [viewMode, setViewMode] = useState<'reader' | 'tree'>('reader');
  const [treeScopeMode, setTreeScopeMode] = useState<TreeScopeMode>('takhreej');
  const [treeMaxHadiths, setTreeMaxHadiths] = useState(60);
  const [treeData, setTreeData] = useState<HadithTreeResponse | null>(null);
  const [treeLoading, setTreeLoading] = useState(false);

  const [searchText, setSearchText] = useState('');
  const [searchScope, setSearchScope] = useState<SearchScope>(
    () => settings.hadithDefaultSearchScope ?? 'all'
  );
  const [selectedBookIds, setSelectedBookIds] = useState<number[]>([]);
  const [gradeFilter, setGradeFilter] = useState<GradeFilter>('all');
  const [filterRawi, setFilterRawi] = useState<{ id: number; name: string } | null>(null);
  const [offset, setOffset] = useState(0);

  // Search Results State
  const [searching, setSearching] = useState(false);
  const [hadithResults, setHadithResults] = useState<HadithSearchItem[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const [narratorResults, setNarratorResults] = useState<NarratorSummaryItem[]>([]);
  const [narratorTotalMatched, setNarratorTotalMatched] = useState(0);
  const [narratorOffset, setNarratorOffset] = useState(0);
  const [narratorTierFilter, setNarratorTierFilter] = useState<number | null>(null);

  // Active Hadith Detail + Chains + Takhreej
  const [selectedHadithId, setSelectedHadithId] = useState<number | null>(null);
  const [detail, setDetail] = useState<HadithDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [activeChainIdx, setActiveChainIdx] = useState<number | 'all'>(0);
  const [reverseChainOrder, setReverseChainOrder] = useState(false); // false = أعلى السند (الصحابي) -> المصنف; true = المصنف -> الصحابي
  const [showFullHadithText, setShowFullHadithText] = useState(true);

  // Left Inspector State (Takhreej vs Narrator Bio)
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('takhreej');
  const [compareMatnDiff, setCompareMatnDiff] = useState(
    () => settings.hadithCompareDiffDefault !== false
  );
  const [narratorDetail, setNarratorDetail] = useState<NarratorDetailResponse | null>(null);
  const [narratorLoading, setNarratorLoading] = useState(false);

  // Reader Typography & Feedback
  const [readerFontSize, setReaderFontSize] = useState<number>(() => loadHadithFontSize());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const searchAbortRef = useRef(0);
  const narratorReqRef = useRef(0);

  useEffect(() => {
    try {
      window.localStorage.setItem(FONT_SIZE_KEY, String(readerFontSize));
    } catch {
      // ignore
    }
  }, [readerFontSize]);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const s = await hubApi.hadith.getStatus();
      setStatus(s);
    } catch {
      setStatus(null);
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const runSearch = useCallback(
    async (nextOffset = searchMode === 'hadiths' ? offset : narratorOffset) => {
      if (!status?.available) return;
      const reqId = ++searchAbortRef.current;
      setSearching(true);
      try {
        if (searchMode === 'hadiths') {
          const res = await hubApi.hadith.search({
            q: searchText,
            scope: searchScope,
            books: selectedBookIds,
            rawiId: filterRawi?.id ?? null,
            gradeFilter,
            limit: PAGE_SIZE,
            offset: nextOffset,
          });
          if (reqId !== searchAbortRef.current) return;
          setHadithResults(res.items || []);
          setTotalMatched(res.totalMatched || 0);
          setElapsedMs(res.elapsedMs || 0);
          if (res.items.length === 0) {
            setSelectedHadithId(null);
          } else if (selectedHadithId === null || !res.items.some((i) => i.id === selectedHadithId)) {
            setSelectedHadithId(res.items[0].id);
          }
        } else {
          const res = await hubApi.hadith.searchNarrators({
            q: searchText,
            tier: narratorTierFilter,
            limit: NARRATOR_PAGE_SIZE,
            offset: nextOffset,
          });
          if (reqId !== searchAbortRef.current) return;
          setNarratorResults(res.items || []);
          setNarratorTotalMatched(res.totalMatched ?? res.items?.length ?? 0);
          setElapsedMs(res.elapsedMs || 0);
        }
      } catch (err) {
        console.error('[HadithWorkspace] search failed:', err);
      } finally {
        if (reqId === searchAbortRef.current) {
          setSearching(false);
        }
      }
    },
    [
      status?.available,
      searchMode,
      searchText,
      searchScope,
      selectedBookIds,
      filterRawi,
      gradeFilter,
      offset,
      narratorOffset,
      narratorTierFilter,
      selectedHadithId,
    ]
  );

  // Build Isnad Tree on demand whenever Tree view or its parameters change
  useEffect(() => {
    if (!status?.available || viewMode !== 'tree') return;
    if (treeScopeMode === 'takhreej' && selectedHadithId === null) {
      setTreeData(null);
      return;
    }
    let cancelled = false;
    setTreeLoading(true);
    hubApi.hadith
      .buildTree({
        mode: treeScopeMode,
        hadithId: selectedHadithId,
        q: searchText,
        scope: searchScope,
        books: selectedBookIds,
        rawiId: filterRawi?.id ?? null,
        gradeFilter,
        maxHadiths: treeMaxHadiths,
      })
      .then((res) => {
        if (!cancelled) setTreeData(res);
      })
      .catch((err) => {
        console.error('[HadithWorkspace] tree build error:', err);
      })
      .finally(() => {
        if (!cancelled) setTreeLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    status?.available,
    viewMode,
    treeScopeMode,
    treeMaxHadiths,
    selectedHadithId,
    searchText,
    searchScope,
    selectedBookIds,
    filterRawi,
    gradeFilter,
  ]);

  const suppressNextEffectSearchRef = useRef(false);

  // Instant debounced search on query/filter updates
  useEffect(() => {
    if (!status?.available) return;
    if (suppressNextEffectSearchRef.current) {
      suppressNextEffectSearchRef.current = false;
      return;
    }
    const handle = window.setTimeout(() => {
      void runSearch(searchMode === 'hadiths' ? offset : narratorOffset);
    }, searchText.trim() ? 75 : 0);
    return () => window.clearTimeout(handle);
  }, [
    status?.available,
    searchMode,
    searchText,
    searchScope,
    selectedBookIds,
    filterRawi,
    gradeFilter,
    offset,
    narratorOffset,
    narratorTierFilter,
  ]);

  // Load selected Hadith detail
  useEffect(() => {
    if (!status?.available || selectedHadithId === null) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setActiveChainIdx(0);
    hubApi.hadith
      .getDetail(selectedHadithId)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch((err) => {
        console.error('[HadithWorkspace] detail error:', err);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [status?.available, selectedHadithId]);

  const openNarratorCard = useCallback(async (rawiId: number) => {
    const reqId = ++narratorReqRef.current;
    setInspectorTab('narrator');
    setNarratorLoading(true);
    try {
      const rec = await hubApi.hadith.getNarratorDetail(rawiId);
      if (reqId !== narratorReqRef.current) return;
      setNarratorDetail(rec);
    } catch (err) {
      if (reqId === narratorReqRef.current) {
        console.error('[HadithWorkspace] narrator detail error:', err);
      }
    } finally {
      if (reqId === narratorReqRef.current) {
        setNarratorLoading(false);
      }
    }
  }, []);

  const handleToggleBook = (bookId: number | null) => {
    setOffset(0);
    if (bookId === null) {
      setSelectedBookIds([]);
      return;
    }
    setSelectedBookIds((prev) =>
      prev.includes(bookId) ? prev.filter((id) => id !== bookId) : [...prev, bookId]
    );
  };

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600);
    } catch {
      // ignore clipboard error
    }
  };

  const handleFilterByNarratorHadiths = (rawiId: number, name: string) => {
    setFilterRawi({ id: rawiId, name });
    setSearchMode('hadiths');
    setViewMode('reader');
    setOffset(0);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchMode === 'hadiths') {
      if (offset !== 0) {
        suppressNextEffectSearchRef.current = true;
        setOffset(0);
      }
    } else if (narratorOffset !== 0) {
      suppressNextEffectSearchRef.current = true;
      setNarratorOffset(0);
    }
    void runSearch(0);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) {
      e.preventDefault();
    }
  };

  const fontFamilyStyle = useMemo(
    () => ({
      fontFamily: `"${settings.fontFamily || 'Amiri'}", "Amiri", "Traditional Arabic", serif`,
      fontSize: `${readerFontSize}px`,
      lineHeight: 1.95,
    }),
    [settings.fontFamily, readerFontSize]
  );

  if (statusLoading) {
    return (
      <div className="h-full w-full flex flex-col items-center justify-center bg-[#101318] text-slate-400 gap-3">
        <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
        <span className="text-xs font-medium">جارٍ فحص قاعدة بيانات الحديث...</span>
      </div>
    );
  }

  if (!status?.available || isRelinking) {
    return (
      <HadithSetupCard
        status={status}
        isRelinking={isRelinking}
        onCancelChange={isRelinking ? () => setIsRelinking(false) : undefined}
        onConnected={(nextStatus) => {
          setStatus(nextStatus);
          setIsRelinking(false);
          setSelectedHadithId(null);
          setOffset(0);
        }}
      />
    );
  }

  const displayedChains =
    detail && detail.chains.length > 0
      ? activeChainIdx === 'all'
        ? detail.chains
        : [detail.chains[Math.min(activeChainIdx, detail.chains.length - 1)]]
      : [];

  return (
    <div dir="rtl" className="h-full w-full flex flex-col bg-[#0e1116] text-slate-200 overflow-hidden">
      {/* 1. Compact Scholarly Search & Filter Header */}
      <header className="shrink-0 border-b border-slate-800/90 bg-[#141820] px-4 py-2.5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Search Mode Switcher */}
          <div className="flex items-center p-0.5 rounded-xl bg-[#0d1015] border border-slate-800 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSearchMode('hadiths');
                setViewMode('reader');
                setOffset(0);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                searchMode === 'hadiths' && viewMode === 'reader'
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>الأحاديث ({status.stats?.hadithCount?.toLocaleString('en-US') || '68,560'})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchMode('narrators');
                setViewMode('reader');
                setNarratorOffset(0);
                setInspectorTab('narrator');
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                searchMode === 'narrators' && viewMode === 'reader'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>الرواة ({status.stats?.narratorCount?.toLocaleString('en-US') || '18,861'})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchMode('hadiths');
                setViewMode((v) => (v === 'tree' ? 'reader' : 'tree'));
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                viewMode === 'tree'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-amber-200'
              }`}
              title="عرض شجرة الأسانيد المجمعة والمدارات المشتركة"
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>شجرة الأسانيد</span>
            </button>
          </div>

          {/* IME-Safe Instant Search Form */}
          <form onSubmit={handleFormSubmit} className="flex-1 min-w-[240px] flex items-center gap-2">
            <label htmlFor={searchInputId} className="sr-only">
              {searchMode === 'hadiths' ? 'ابحث في الأحاديث' : 'ابحث عن راوٍ'}
            </label>
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id={searchInputId}
                type="text"
                value={searchText}
                onChange={(e) => {
                  setOffset(0);
                  setNarratorOffset(0);
                  setSearchText(e.target.value);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder={
                  searchMode === 'hadiths'
                    ? 'ابحث في الكتب التسعة (بدون تشكيل أو مع علامات تنصيص "..." لعبارة مطابقة)...'
                    : 'ابحث باسم الراوي أو كنيته أو شهرته أو نسبه...'
                }
                className="w-full pr-9 pl-20 py-2 rounded-xl bg-[#0d1015] border border-slate-700/80 focus:border-amber-500 outline-none text-xs sm:text-sm text-white placeholder:text-slate-500"
              />
              <div className="absolute left-2 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                {searchText && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchText('');
                      setOffset(0);
                      setNarratorOffset(0);
                    }}
                    aria-label="مسح البحث"
                    className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                <span
                  dir="ltr"
                  className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-mono text-emerald-300"
                  title="زمن الاستعلام الفوري (محرك CII-v3 BM25 + Zstd)"
                >
                  {searching ? '...' : `${elapsedMs.toFixed(2)} ms`}
                </span>
              </div>
            </div>
            <button
              type="submit"
              className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold shrink-0 cursor-pointer"
            >
              بحث
            </button>
          </form>

          {/* Scope & Grade Controls (Hadiths Mode) */}
          {searchMode === 'hadiths' && (
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <div className="flex items-center p-0.5 rounded-lg bg-[#0d1015] border border-slate-800 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setSearchScope('all');
                    setOffset(0);
                  }}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    searchScope === 'all' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  السند والمتن
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSearchScope('matn');
                    setOffset(0);
                  }}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    searchScope === 'matn' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  المتن فقط
                </button>
              </div>

              <div className="flex items-center gap-1 px-2 py-1 rounded-lg bg-[#0d1015] border border-slate-800 text-[11px]">
                <Filter className="w-3 h-3 text-slate-400" />
                <select
                  aria-label="تصفية حسب حال الرواة"
                  value={gradeFilter}
                  onChange={(e) => {
                    setGradeFilter(e.target.value as GradeFilter);
                    setOffset(0);
                  }}
                  className="bg-transparent text-slate-200 outline-none cursor-pointer font-semibold"
                >
                  <option value="all" className="bg-[#141820]">
                    كل الأسانيد
                  </option>
                  <option value="strong_only" className="bg-[#141820]">
                    رجال ثقة/صدوق فأعلى
                  </option>
                  <option value="has_weak" className="bg-[#141820]">
                    أسانيد فيها ضعف/مجهول/متروك
                  </option>
                </select>
              </div>
            </div>
          )}

          {/* Tier Filter Controls (Narrators Mode) */}
          {searchMode === 'narrators' && (
            <div className="flex items-center gap-1 px-2 py-1 rounded-lg bg-[#0d1015] border border-slate-800 text-[11px] shrink-0">
              <Filter className="w-3 h-3 text-emerald-400" />
              <select
                aria-label="تصفية الرواة حسب المرتبة"
                value={narratorTierFilter === null ? '' : String(narratorTierFilter)}
                onChange={(e) => {
                  const val = e.target.value;
                  setNarratorTierFilter(val === '' ? null : Number(val));
                  setNarratorOffset(0);
                }}
                className="bg-transparent text-slate-200 outline-none cursor-pointer font-semibold"
              >
                <option value="" className="bg-[#141820]">كل المراتب</option>
                <option value="1" className="bg-[#141820]">صحابي</option>
                <option value="2" className="bg-[#141820]">ثقة ثبت / حافظ</option>
                <option value="3" className="bg-[#141820]">ثقة</option>
                <option value="4" className="bg-[#141820]">صدوق</option>
                <option value="5" className="bg-[#141820]">صدوق له أوهام</option>
                <option value="6" className="bg-[#141820]">مقبول / لا بأس به</option>
                <option value="7" className="bg-[#141820]">تغير أو اختلط</option>
                <option value="8" className="bg-[#141820]">مدلس</option>
                <option value="9" className="bg-[#141820]">لين الحديث</option>
                <option value="10" className="bg-[#141820]">ضعيف</option>
                <option value="11" className="bg-[#141820]">مجهول / مستور</option>
                <option value="12" className="bg-[#141820]">متروك / منكر</option>
                <option value="13" className="bg-[#141820]">كذاب / متهم</option>
              </select>
            </div>
          )}

          {/* DB Status & Relink Trigger */}
          <button
            type="button"
            onClick={() => setIsRelinking(true)}
            title={status.dbPath || 'تغيير ملف hadith.db'}
            className="px-2.5 py-1.5 rounded-lg bg-[#0d1015] border border-slate-800 hover:border-slate-700 text-[11px] text-slate-400 hover:text-slate-200 flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Database className="w-3.5 h-3.5 text-amber-400" />
            <span dir="ltr">
              {(status.fileSizeBytes / (1024 * 1024)).toFixed(1)} MB
            </span>
          </button>
        </div>

        {/* Nine Books Pills & Active Narrator Filter */}
        {searchMode === 'hadiths' && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => handleToggleBook(null)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border whitespace-nowrap cursor-pointer transition ${
                selectedBookIds.length === 0
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/45'
                  : 'bg-[#0d1015] text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              جميع الكتب التسعة
            </button>
            {status.books.map((book) => {
              const active = selectedBookIds.includes(book.id);
              return (
                <button
                  key={book.id}
                  type="button"
                  onClick={() => handleToggleBook(book.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border whitespace-nowrap cursor-pointer transition flex items-center gap-1.5 ${
                    active
                      ? 'bg-amber-500/20 text-amber-200 border-amber-500/50'
                      : 'bg-[#0d1015] text-slate-400 border-slate-800 hover:text-slate-200'
                  }`}
                >
                  <span>{book.shortName}</span>
                  <span className="text-[10px] opacity-65 font-mono">
                    {book.hadithCount.toLocaleString('en-US')}
                  </span>
                </button>
              );
            })}

            {filterRawi && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-[11px] font-bold whitespace-nowrap">
                <UserCheck className="w-3.5 h-3.5" />
                <span>مرويات: {filterRawi.name}</span>
                <button
                  type="button"
                  onClick={() => {
                    setFilterRawi(null);
                    setOffset(0);
                  }}
                  aria-label="إلغاء تصفية الراوي"
                  className="hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {(selectedBookIds.length > 0 ||
              gradeFilter !== 'all' ||
              searchScope === 'matn' ||
              filterRawi !== null) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedBookIds([]);
                  setGradeFilter('all');
                  setSearchScope('all');
                  setFilterRawi(null);
                  setOffset(0);
                }}
                className="px-2 py-1 rounded-lg bg-slate-800/70 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-300 hover:text-white whitespace-nowrap cursor-pointer flex items-center gap-1"
              >
                <X className="w-3 h-3" />
                <span>إعادة ضبط التصفية</span>
              </button>
            )}
          </div>
        )}
      </header>

      {/* 2. Main 3-Pane Scholarly Grid (or Expanded Tree + Inspector) */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
        {/* RIGHT PANE: Results / Narrator Index (hidden when Tree View is expanded) */}
        {viewMode === 'reader' && (
        <aside className="lg:col-span-4 xl:col-span-3 border-l border-slate-800/80 bg-[#11151c] flex flex-col min-h-0 overflow-hidden">
          {searchMode === 'hadiths' ? (
            <>
              <div className="shrink-0 px-3.5 py-2 border-b border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  النتائج:{' '}
                  <strong className="text-slate-200 font-mono">
                    {totalMatched.toLocaleString('en-US')}
                  </strong>
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={offset === 0 || searching}
                    onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
                    aria-label="الصفحة السابقة"
                    className="p-1 rounded bg-slate-800/70 hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <span dir="ltr" className="px-1.5 font-mono">
                    {totalMatched === 0
                      ? '0'
                      : `${offset + 1}–${Math.min(offset + PAGE_SIZE, totalMatched)}`}
                  </span>
                  <button
                    type="button"
                    disabled={offset + PAGE_SIZE >= totalMatched || searching}
                    onClick={() => setOffset((o) => o + PAGE_SIZE)}
                    aria-label="الصفحة التالية"
                    className="p-1 rounded bg-slate-800/70 hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                {hadithResults.length === 0 && !searching && (
                  <div className="p-6 text-center text-xs text-slate-500">
                    لا توجد نتائج مطابقة لهذا البحث أو التصفية.
                  </div>
                )}
                {hadithResults.map((item) => {
                  const active = item.id === selectedHadithId;
                  const tierMeta = getTierVisualMeta(item.worstTier);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedHadithId(item.id)}
                      className={`w-full text-right p-3 rounded-xl border transition cursor-pointer block space-y-1.5 ${
                        active
                          ? 'bg-amber-500/12 border-amber-500/50 border-r-4 border-r-amber-400 shadow-sm'
                          : 'bg-[#151a23] border-slate-800/80 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="px-2 py-0.5 rounded-md bg-slate-800 text-amber-300 font-bold shrink-0">
                            {item.bookShortName}
                          </span>
                          <span className="text-slate-500 font-mono shrink-0">#{item.id}</span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {item.takhreejCount > 1 && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[10px] font-bold">
                              تخريج: {item.takhreejCount}
                            </span>
                          )}
                          {item.chainCount > 1 && (
                            <span className="px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30 text-[10px] font-bold">
                              {item.chainCount} طرق
                            </span>
                          )}
                          <span
                            title={`أدنى مرتبة في السند: ${tierMeta.label}`}
                            className={`w-2 h-2 rounded-full ${tierMeta.dotClass}`}
                          />
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-400 truncate">{item.chapterTitle}</p>
                      <p className="text-xs text-slate-200 leading-relaxed line-clamp-2">
                        {item.snippet}
                      </p>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <div className="shrink-0 px-3.5 py-2 border-b border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  الرواة:{' '}
                  <strong className="text-slate-200 font-mono">
                    {narratorTotalMatched.toLocaleString('en-US')}
                  </strong>
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={narratorOffset === 0 || searching}
                    onClick={() => setNarratorOffset((o) => Math.max(0, o - NARRATOR_PAGE_SIZE))}
                    aria-label="صفحة الرواة السابقة"
                    className="p-1 rounded bg-slate-800/70 hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <span dir="ltr" className="px-1.5 font-mono">
                    {narratorTotalMatched === 0
                      ? '0'
                      : `${narratorOffset + 1}–${Math.min(
                          narratorOffset + NARRATOR_PAGE_SIZE,
                          narratorTotalMatched
                        )}`}
                  </span>
                  <button
                    type="button"
                    disabled={narratorOffset + NARRATOR_PAGE_SIZE >= narratorTotalMatched || searching}
                    onClick={() => setNarratorOffset((o) => o + NARRATOR_PAGE_SIZE)}
                    aria-label="صفحة الرواة التالية"
                    className="p-1 rounded bg-slate-800/70 hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                {narratorResults.length === 0 && !searching && (
                  <div className="p-6 text-center text-xs text-slate-500">
                    لا توجد تراجم مطابقة لهذا البحث أو المرتبة.
                  </div>
                )}
                {narratorResults.map((nr) => {
                  const tierMeta = getTierVisualMeta(nr.tier);
                  return (
                    <button
                      key={nr.id}
                      type="button"
                      onClick={() => void openNarratorCard(nr.id)}
                      className={`w-full text-right p-3 rounded-xl border transition cursor-pointer space-y-1.5 ${
                        narratorDetail?.id === nr.id
                          ? 'bg-emerald-500/12 border-emerald-500/50 border-r-4 border-r-emerald-400'
                          : 'bg-[#151a23] border-slate-800/80 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-white truncate">
                          {nr.shuhrah || nr.name}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-bold shrink-0 ${tierMeta.badgeClass}`}
                        >
                          {tierMeta.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 truncate">{nr.name}</p>
                      <div className="flex items-center justify-between text-[10px] text-slate-500">
                        <span>{nr.tabaqah || '—'}</span>
                        <span>{nr.hadithCount.toLocaleString('en-US')} حديث</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </aside>
        )}

        {/* CENTER PANE: Interactive Tree Canvas OR Hadith Reader + Single/Multi Chains */}
        {viewMode === 'tree' ? (
          <section className="lg:col-span-9 xl:col-span-8 border-l border-slate-800/80 bg-[#0b0e14] flex flex-col min-h-0 overflow-hidden">
            <IsnadTreeCanvas
              treeData={treeData}
              loading={treeLoading}
              scopeMode={treeScopeMode}
              onScopeModeChange={setTreeScopeMode}
              maxHadiths={treeMaxHadiths}
              onMaxHadithsChange={setTreeMaxHadiths}
              hasActiveHadith={selectedHadithId !== null}
              activeNarratorId={inspectorTab === 'narrator' ? (narratorDetail?.id ?? null) : null}
              activeContextLabel={
                treeScopeMode === 'takhreej' && detail
                  ? `${detail.bookShortName} #${detail.id}`
                  : searchText.trim()
                    ? `بحث: «${searchText.trim()}»`
                    : 'نتائج التصفية الحالية'
              }
              onSelectNarrator={(rawiId) => void openNarratorCard(rawiId)}
              onOpenHadith={(hid) => {
                setSelectedHadithId(hid);
                setViewMode('reader');
              }}
            />
          </section>
        ) : (
        <section className="lg:col-span-5 xl:col-span-5 border-l border-slate-800/80 bg-[#0e1116] flex flex-col min-h-0 overflow-hidden">
          {detailLoading ? (
            <div className="flex-1 flex items-center justify-center text-slate-400 gap-2 text-xs">
              <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
              <span>جارٍ تحميل الحديث والأسانيد...</span>
            </div>
          ) : detail ? (
            <>
              {/* Center Toolbar */}
              <div className="shrink-0 px-4 py-2.5 border-b border-slate-800/80 bg-[#131720] flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 text-xs font-extrabold">
                      {detail.bookName}
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono">#{detail.id}</span>
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                        getTierVisualMeta(detail.worstTier).badgeClass
                      }`}
                    >
                      أدنى رتبة بالسند: {getTierVisualMeta(detail.worstTier).label}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 mt-1 truncate" title={detail.chapterTitle}>
                    {detail.chapterTitle}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <div className="flex items-center rounded-lg bg-[#0d1015] border border-slate-800 px-1 py-0.5">
                    <button
                      type="button"
                      onClick={() => setReaderFontSize((s) => Math.max(15, s - 1))}
                      aria-label="تصغير الخط"
                      className="p-1 text-slate-400 hover:text-white cursor-pointer"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="text-[10px] font-mono px-1 text-slate-300">{readerFontSize}</span>
                    <button
                      type="button"
                      onClick={() => setReaderFontSize((s) => Math.min(32, s + 1))}
                      aria-label="تكبير الخط"
                      className="p-1 text-slate-400 hover:text-white cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        'matn',
                        formatHadithForMasala(detail, {
                          matnOnly: true,
                          includeTakhreej: settings.hadithInsertIncludeTakhreej !== false,
                        })
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === 'matn' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>نسخ المتن</span>
                  </button>

                  {hasActiveMasala && onInsertIntoActiveMasala && (
                    <>
                      {detail.matn.trim() && (
                        <button
                          type="button"
                          onClick={() =>
                            onInsertIntoActiveMasala(
                              formatHadithForMasala(detail, {
                                matnOnly: true,
                                includeTakhreej: settings.hadithInsertIncludeTakhreej !== false,
                              })
                            )
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                          title="إدراج المتن النبوي مع التخريج في المسألة المفتوحة"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>إدراج المتن</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          onInsertIntoActiveMasala(
                            formatHadithForMasala(detail, {
                              matnOnly: false,
                              includeTakhreej: settings.hadithInsertIncludeTakhreej !== false,
                            })
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-teal-700/85 hover:bg-teal-600 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        title="إدراج الحديث كاملاً بالسند والمتن في المسألة المفتوحة"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>إدراج بالسند</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      onCreateMasalaFromHadith(
                        detail.chapterTitle || `${detail.bookShortName} #${detail.id}`,
                        formatHadithForMasala(detail, {
                          matnOnly: false,
                          includeTakhreej: settings.hadithInsertIncludeTakhreej !== false,
                        })
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    <span>مسألة جديدة</span>
                  </button>
                </div>
              </div>

              {/* Scrollable Matn, Full Text & Chains */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
                {/* Highlighted Matn */}
                {detail.matn.trim() && (
                  <div className="rounded-2xl border border-amber-500/25 bg-gradient-to-b from-amber-500/[0.06] to-transparent p-4 sm:p-5 space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-extrabold text-amber-300">متن الحديث</span>
                      <button
                        type="button"
                        onClick={() => setShowFullHadithText((v) => !v)}
                        className="text-slate-400 hover:text-white cursor-pointer"
                      >
                        {showFullHadithText ? 'إخفاء النص المسند الكامل' : 'عرض النص المسند الكامل'}
                      </button>
                    </div>
                    <p style={fontFamilyStyle} className="text-white select-text">
                      {detail.matn}
                    </p>
                  </div>
                )}

                {/* Full Hadith Text (Sanad + Matn) */}
                {(showFullHadithText || !detail.matn.trim()) && (
                  <div className="rounded-2xl border border-slate-800 bg-[#131720] p-4 sm:p-5 space-y-2">
                    <span className="text-[11px] font-extrabold text-slate-400 block">
                      النص الكامل بالسند
                    </span>
                    <p style={fontFamilyStyle} className="text-slate-200 select-text whitespace-pre-line">
                      {detail.hadithTxt}
                    </p>
                  </div>
                )}

                {/* Interactive Isnad Chains */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <GitBranch className="w-4 h-4 text-emerald-400" />
                      <h3 className="text-xs font-extrabold text-white">
                        سلاسل الإسناد ومراتب الرواة ({detail.chains.length} {detail.chains.length === 1 ? 'طريق' : 'طرق'})
                      </h3>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setTreeScopeMode('takhreej');
                          setViewMode('tree');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-sky-600/20 border border-sky-500/40 hover:bg-sky-600/30 text-[11px] text-sky-200 font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <GitBranch className="w-3 h-3" />
                        <span>رسم شجرة التخريج</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setReverseChainOrder((v) => !v)}
                      className="px-2.5 py-1 rounded-lg bg-[#151a23] border border-slate-800 hover:border-slate-700 text-[11px] text-slate-300 flex items-center gap-1 cursor-pointer"
                    >
                      {reverseChainOrder ? (
                        <>
                          <ArrowRight className="w-3 h-3 text-amber-400" />
                          <span>من المصنّف ← الصحابي</span>
                        </>
                      ) : (
                        <>
                          <ArrowLeft className="w-3 h-3 text-emerald-400" />
                          <span>من الصحابي ← المصنّف</span>
                        </>
                      )}
                      </button>
                    </div>
                  </div>

                  {detail.chains.length > 1 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {detail.chains.map((ch, idx) => (
                        <button
                          key={ch.chainIndex}
                          type="button"
                          onClick={() => setActiveChainIdx(idx)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                            activeChainIdx === idx
                              ? 'bg-emerald-600/20 text-emerald-300 border-emerald-500/45'
                              : 'bg-[#131720] text-slate-400 border-slate-800 hover:text-white'
                          }`}
                        >
                          الطريق {idx + 1} ({ch.nodes.length})
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setActiveChainIdx('all')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                          activeChainIdx === 'all'
                            ? 'bg-amber-500/20 text-amber-300 border-amber-500/45'
                            : 'bg-[#131720] text-slate-400 border-slate-800 hover:text-white'
                        }`}
                      >
                        عرض جميع الطرق ({detail.chains.length})
                      </button>
                    </div>
                  )}

                  {displayedChains.length === 0 ? (
                    <div className="p-4 rounded-xl border border-slate-800 bg-[#131720] text-xs text-slate-400">
                      لا تتوفر سلسلة إسناد مفصلة لهذا الموضع في البيانات.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {displayedChains.map((ch) => {
                        const orderedNodes: HadithNarratorNode[] = reverseChainOrder
                          ? [...ch.nodes].reverse()
                          : ch.nodes;
                        return (
                          <div
                            key={ch.chainIndex}
                            className="rounded-2xl border border-slate-800/90 bg-[#131720] p-3.5 space-y-2"
                          >
                            {detail.chains.length > 1 && (
                              <div className="text-[11px] font-bold text-slate-400 mb-1">
                                مسار الإسناد #{ch.chainIndex + 1}
                              </div>
                            )}
                            <div className="space-y-1.5">
                              {orderedNodes.map((node, i) => {
                                const tierMeta = getTierVisualMeta(node.tier);
                                // connectionToNext is always forward in original direction [pos] -> [pos+1]
                                const conn = !reverseChainOrder
                                  ? node.connectionToNext
                                  : i + 1 < orderedNodes.length
                                    ? orderedNodes[i + 1].connectionToNext
                                    : null;
                                const verdictText =
                                  node.gradeIbnHajar || node.gradeFallback || node.gradeThahabi;
                                const isFocusedNarrator = narratorDetail?.id === node.id;

                                return (
                                  <React.Fragment key={`${ch.chainIndex}-${i}-${node.id}`}>
                                    <button
                                      type="button"
                                      onClick={() => void openNarratorCard(node.id)}
                                      title="اضغط لعرض ترجمة الراوي وأقوال الأئمة"
                                      className={`group w-full text-right p-2.5 rounded-xl border transition cursor-pointer flex items-start justify-between gap-2 ${
                                        isFocusedNarrator
                                          ? 'bg-emerald-500/12 border-emerald-500/60 border-r-4 border-r-emerald-400'
                                          : `bg-[#0e1218] ${tierMeta.borderClass} hover:bg-[#171d27]`
                                      }`}
                                    >
                                      <div className="min-w-0 space-y-0.5">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <span className="text-xs font-extrabold text-white">
                                            {node.shuhrah || node.name}
                                          </span>
                                          {node.kunyah && (
                                            <span className="text-[11px] text-slate-400">
                                              ({node.kunyah})
                                            </span>
                                          )}
                                          {node.dateDeath && (
                                            <span className="text-[10px] text-slate-500">
                                              ت: {node.dateDeath}
                                            </span>
                                          )}
                                        </div>
                                        {node.shuhrah && node.name !== node.shuhrah && (
                                          <p className="text-[11px] text-slate-400 truncate">
                                            {node.name}
                                          </p>
                                        )}
                                        {verdictText && (
                                          <p className="text-[11px] text-amber-200/90">
                                            التقريب/الجرح والتعديل: {verdictText}
                                          </p>
                                        )}
                                      </div>

                                      <div className="flex flex-col items-end gap-1 shrink-0">
                                        <span
                                          className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${tierMeta.badgeClass}`}
                                        >
                                          {tierMeta.label}
                                        </span>
                                        {node.tabaqah && (
                                          <span className="text-[10px] text-slate-500">
                                            {node.tabaqah}
                                          </span>
                                        )}
                                        {isFocusedNarrator ? (
                                          <span className="text-[9px] font-bold text-emerald-300">
                                            معروض يساراً
                                          </span>
                                        ) : (
                                          <span className="text-[9px] text-slate-500 opacity-0 group-hover:opacity-100 transition">
                                            عرض الترجمة ←
                                          </span>
                                        )}
                                      </div>
                                    </button>

                                    {i < orderedNodes.length - 1 && (
                                      <div className="flex items-center justify-center py-0.5">
                                        {conn?.status === 'connected' ? (
                                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-[10px] text-emerald-300">
                                            <CheckCircle2 className="w-3 h-3" />
                                            <span>
                                              {reverseChainOrder ? 'عن شيخه' : 'روى عنه'}
                                              {conn.timeOverlap ? ` • تلاقي ${conn.timeOverlap}` : ''}
                                              {conn.commonPlaces.length > 0
                                                ? ` • ${conn.commonPlaces.slice(0, 2).join('، ')}`
                                                : ''}
                                            </span>
                                          </span>
                                        ) : conn?.status === 'gap_time' ? (
                                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/35 text-[10px] text-rose-300 font-bold">
                                            <AlertTriangle className="w-3 h-3" />
                                            <span>تنبيه: عدم تلاقي زمني بحسب التواريخ الرقمية</span>
                                          </span>
                                        ) : (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800/70 text-[10px] text-slate-400">
                                            <HelpCircle className="w-3 h-3" />
                                            <span>{reverseChainOrder ? 'عن' : '↓'}</span>
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </React.Fragment>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500">
              <BookOpen className="w-12 h-12 mb-3 opacity-30" />
              <p className="text-sm font-bold text-slate-300">اختر حديثاً من القائمة لاستعراض متنه وأسانيده وتخريجه</p>
            </div>
          )}
        </section>
        )}

        {/* LEFT PANE: Takhreej & Cross-Book Diff OR Narrator Biography (cols 9..12) */}
        <aside className="lg:col-span-3 xl:col-span-4 bg-[#11151c] flex flex-col min-h-0 overflow-hidden">
          {/* Accessible Tablist (WCAG 1.4.1 underline + aria-selected) */}
          <div
            role="tablist"
            aria-label="التفاصيل والتخريج وتراجم الرواة"
            className="shrink-0 flex border-b border-slate-800 bg-[#141820] px-2 pt-1.5 gap-1"
          >
            <button
              id={takhreejTabId}
              type="button"
              role="tab"
              aria-selected={inspectorTab === 'takhreej'}
              onClick={() => setInspectorTab('takhreej')}
              className={`relative px-3.5 py-2 text-xs font-extrabold transition cursor-pointer flex items-center gap-1.5 ${
                inspectorTab === 'takhreej'
                  ? 'text-amber-300 border-b-2 border-amber-400'
                  : 'text-slate-400 hover:text-slate-200 border-b-2 border-transparent'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>التخريج والشواهد ({detail?.takhreej.length || 0})</span>
            </button>
            <button
              id={narratorTabId}
              type="button"
              role="tab"
              aria-selected={inspectorTab === 'narrator'}
              onClick={() => setInspectorTab('narrator')}
              className={`relative px-3.5 py-2 text-xs font-extrabold transition cursor-pointer flex items-center gap-1.5 ${
                inspectorTab === 'narrator'
                  ? 'text-emerald-300 border-b-2 border-emerald-400'
                  : 'text-slate-400 hover:text-slate-200 border-b-2 border-transparent'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate max-w-[145px]">
                {narratorDetail
                  ? `بطاقة: ${narratorDetail.shuhrah || narratorDetail.name}`
                  : 'بطاقة الراوي'}
              </span>
            </button>
          </div>

          {/* Takhreej Panel */}
          <div
            role="tabpanel"
            aria-labelledby={takhreejTabId}
            hidden={inspectorTab !== 'takhreej'}
            className={inspectorTab === 'takhreej' ? 'flex-1 flex flex-col min-h-0 overflow-hidden' : ''}
          >
            {detail && detail.takhreej.length > 0 ? (
              <>
                <div className="shrink-0 px-3.5 py-2 border-b border-slate-800/80 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-400">
                    مجموعة التخريج: <strong className="text-sky-300 font-mono">#{detail.takhreejGroupId}</strong>
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={compareMatnDiff}
                      onChange={(e) => setCompareMatnDiff(e.target.checked)}
                      className="accent-amber-500 rounded cursor-pointer"
                    />
                    <span>إبراز فروق الألفاظ</span>
                  </label>
                </div>

                <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                  {detail.takhreej.map((sib) => {
                    const sibTier = getTierVisualMeta(sib.worstTier);
                    const baseDiffSource = detail.matn.trim() || detail.hadithTxt;
                    const sibDiffSource = sib.matn.trim() || sib.hadithTxt;
                    const diffSegments =
                      compareMatnDiff && !sib.isCurrent
                        ? computeMatnWordDiff(baseDiffSource, sibDiffSource)
                        : null;

                    return (
                      <div
                        key={sib.id}
                        className={`p-3 rounded-xl border space-y-2 transition ${
                          sib.isCurrent
                            ? 'bg-amber-500/10 border-amber-500/45'
                            : 'bg-[#151a23] border-slate-800/90 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded bg-slate-800 text-amber-300 text-[11px] font-bold">
                              {sib.bookShortName}
                            </span>
                            <span className="text-[11px] text-slate-500 font-mono">#{sib.id}</span>
                            {sib.isCurrent && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-bold text-emerald-300">
                                المفتوح الآن
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className={`w-2 h-2 rounded-full ${sibTier.dotClass}`} title={sibTier.label} />
                            {!sib.isCurrent && (
                              <button
                                type="button"
                                onClick={() => setSelectedHadithId(sib.id)}
                                className="px-2 py-0.5 rounded-md bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 text-[10px] font-bold cursor-pointer"
                              >
                                فتح
                              </button>
                            )}
                          </div>
                        </div>

                        <p className="text-[11px] text-slate-400 truncate">{sib.chapterTitle}</p>

                        <p className="text-xs leading-relaxed text-slate-200 select-text">
                          {diffSegments ? (
                            diffSegments.map((seg, idx) =>
                              seg.kind === 'same' ? (
                                <span key={idx}>{seg.text} </span>
                              ) : seg.kind === 'added' ? (
                                <ins
                                  key={idx}
                                  className="no-underline bg-emerald-500/20 text-emerald-200 px-0.5 rounded mx-0.5"
                                >
                                  {seg.text}{' '}
                                </ins>
                              ) : (
                                <del
                                  key={idx}
                                  className="text-rose-400/75 line-through mx-0.5 text-[11px]"
                                >
                                  {seg.text}{' '}
                                </del>
                              )
                            )
                          ) : (
                            sibDiffSource
                          )}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="p-6 text-center text-xs text-slate-500">
                {detail
                  ? 'لا توجد متابعات أو شواهد أخرى مسجلة في مجموعة التخريج لهذا الحديث.'
                  : 'اختر حديثاً لعرض تخريجه في الكتب التسعة.'}
              </div>
            )}
          </div>

          {/* Narrator Detail Panel */}
          <div
            role="tabpanel"
            aria-labelledby={narratorTabId}
            hidden={inspectorTab !== 'narrator'}
            className={inspectorTab === 'narrator' ? 'flex-1 overflow-y-auto p-4 space-y-4' : ''}
          >
            {narratorLoading ? (
              <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                <span>جارٍ تحميل ترجمة الراوي...</span>
              </div>
            ) : narratorDetail ? (
              <>
                <div className="rounded-2xl border border-slate-800 bg-[#151a23] p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-extrabold text-white">
                        {narratorDetail.shuhrah || narratorDetail.name}
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                        {narratorDetail.name}
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold shrink-0 ${
                        getTierVisualMeta(narratorDetail.tier).badgeClass
                      }`}
                    >
                      {getTierVisualMeta(narratorDetail.tier).label}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      handleFilterByNarratorHadiths(
                        narratorDetail.id,
                        narratorDetail.shuhrah || narratorDetail.name
                      )
                    }
                    className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>
                      عرض أحاديث هذا الراوي في الكتب التسعة (
                      {narratorDetail.hadithCount.toLocaleString('en-US')})
                    </span>
                  </button>
                </div>

                {/* Scholar Grades (Ibn Hajar + Dhahabi) */}
                {(narratorDetail.gradeIbnHajar ||
                  narratorDetail.gradeThahabi ||
                  narratorDetail.gradeFallback) && (
                  <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.05] p-3.5 space-y-2 text-xs">
                    <h4 className="font-extrabold text-amber-300">أقوال الأئمة والجرح والتعديل</h4>
                    {narratorDetail.gradeIbnHajar && (
                      <div>
                        <span className="text-slate-400">الحافظ ابن حجر (التقريب): </span>
                        <span className="text-white font-semibold">{narratorDetail.gradeIbnHajar}</span>
                      </div>
                    )}
                    {narratorDetail.gradeThahabi && (
                      <div>
                        <span className="text-slate-400">الإمام الذهبي: </span>
                        <span className="text-white font-semibold">{narratorDetail.gradeThahabi}</span>
                      </div>
                    )}
                    {!narratorDetail.gradeIbnHajar && narratorDetail.gradeFallback && (
                      <div>
                        <span className="text-slate-400">الدرجة: </span>
                        <span className="text-white font-semibold">{narratorDetail.gradeFallback}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Biography Metadata Grid */}
                <div className="rounded-xl border border-slate-800 bg-[#151a23] p-3.5 grid grid-cols-1 gap-2 text-xs">
                  {[
                    ['الكنية', narratorDetail.kunyah],
                    ['اللقب', narratorDetail.laqab],
                    ['النسب', narratorDetail.nasab],
                    ['الطبقة', narratorDetail.tabaqah],
                    ['المولد', narratorDetail.dateBirth || (narratorDetail.birthNum ? `~${Math.round(narratorDetail.birthNum)} هـ` : '')],
                    ['الوفاة', narratorDetail.dateDeath || (narratorDetail.deathNum ? `~${Math.round(narratorDetail.deathNum)} هـ` : '')],
                    ['بلد الإقامة', narratorDetail.placeIqama],
                    ['الرحلة في الطلب', narratorDetail.placeTravel],
                    ['صلة القرابة', narratorDetail.selatKaraba],
                    ['العقيدة / الوصف', narratorDetail.aqeedah],
                  ]
                    .filter(([, val]) => Boolean(val && val.trim()))
                    .map(([label, val]) => (
                      <div key={label} className="flex items-start justify-between gap-2 border-b border-slate-800/60 pb-1.5 last:border-none last:pb-0">
                        <span className="text-slate-400 shrink-0">{label}:</span>
                        <span className="text-slate-200 text-left">{val}</span>
                      </div>
                    ))}
                  {narratorDetail.places.length > 0 && (
                    <div className="flex items-start justify-between gap-2 pt-1">
                      <span className="text-slate-400 shrink-0 flex items-center gap-1">
                        <MapPin className="w-3 h-3" /> البلدان:
                      </span>
                      <span className="text-slate-300 text-left">
                        {narratorDetail.places.join('، ')}
                      </span>
                    </div>
                  )}
                </div>

                {/* Teachers & Students */}
                {narratorDetail.teachers.length > 0 && (
                  <div className="space-y-1.5">
                    <h4 className="text-[11px] font-extrabold text-slate-400">من أبرز شيوخه في الكتب التسعة</h4>
                    <div className="flex flex-wrap gap-1.5">
                      {narratorDetail.teachers.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => void openNarratorCard(t.id)}
                          className="px-2 py-1 rounded-lg bg-[#151a23] border border-slate-800 hover:border-emerald-500/40 text-[11px] text-slate-200 cursor-pointer flex items-center gap-1.5"
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${getTierVisualMeta(t.tier).dotClass}`} />
                          <span>{t.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {narratorDetail.students.length > 0 && (
                  <div className="space-y-1.5">
                    <h4 className="text-[11px] font-extrabold text-slate-400">من أبرز تلاميذه في الكتب التسعة</h4>
                    <div className="flex flex-wrap gap-1.5">
                      {narratorDetail.students.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => void openNarratorCard(s.id)}
                          className="px-2 py-1 rounded-lg bg-[#151a23] border border-slate-800 hover:border-amber-500/40 text-[11px] text-slate-200 cursor-pointer flex items-center gap-1.5"
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${getTierVisualMeta(s.tier).dotClass}`} />
                          <span>{s.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="p-6 text-center text-xs text-slate-500">
                اضغط على أي راوٍ في سلسلة الإسناد أو ابحث في الرواة لعرض ترجمته الكاملة وحكم الأئمة عليه.
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
