import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  BookOpenText,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileText,
  Hash,
  Loader2,
  Maximize2,
  Minus,
  PenLine,
  Plus,
  Search,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AppSettings, Folder, Masala } from '../../types';
import { DocumentEditor } from '../../components/editor/DocumentEditor';
import { API_ENDPOINTS } from '../../shared/apiContract';
import {
  hubApi,
  QuranTadabburRecord,
  QuranTadabburSummary,
} from '../../services/hubApi';
import { hostBridge } from '../../services/hostBridge';
import {
  BISMILLAH_PLAIN,
  BISMILLAH_UTHMANI,
  buildTadabburMasalaId,
  formatQuranVersePlainText,
  getCachedQuranDataset,
  getSurahAyatFromDataset,
  loadQuranDataset,
  normalizeQuranSearchText,
  parseTadabburSurahNumber,
  QuranAyah,
  QuranDataset,
  QuranSurahMeta,
  QuranVerseInsertionPayload,
  resolveRestoredPageIndex,
  sanitizeTadabburMemoryState,
  searchQuranDataset,
  TadabburReaderMemoryState,
  TadabburReaderViewMode,
  toArabicIndicDigits,
} from '../../utils/quranHelpers';

interface QuranTadabburWorkspaceProps {
  masail: Masala[];
  folders: Folder[];
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onOpenMasala: (masalaId: string) => void;
  onOpenLightbox: (imageUrl: string, altText?: string) => void;
}

type SurahFilter = 'all' | 'meccan' | 'medinan' | 'with_notes';

const TADABBUR_PANE_ID = 'quran-tadabbur';
const SPLIT_RATIO_STORAGE_KEY = 'aljami_quran_split_ratio_v1';
const READER_PREFS_STORAGE_KEY = 'aljami_quran_reader_prefs_v2';
const TADABBUR_BOOK_MEMORY_KEY = 'aljami_quran_tadabbur_page_state_v1';

function loadTadabburMemory(): TadabburReaderMemoryState {
  try {
    const raw = window.localStorage.getItem(TADABBUR_BOOK_MEMORY_KEY);
    if (raw) return sanitizeTadabburMemoryState(JSON.parse(raw));
  } catch {
    // ignore storage errors
  }
  return sanitizeTadabburMemoryState(null);
}

function saveTadabburMemory(state: TadabburReaderMemoryState): void {
  try {
    window.localStorage.setItem(TADABBUR_BOOK_MEMORY_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

interface ReaderPrefs {
  fontSize: number;
  withTashkeel: boolean;
  swapped: boolean;
}

function loadReaderPrefs(): ReaderPrefs {
  try {
    const raw = window.localStorage.getItem(READER_PREFS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        fontSize:
          typeof parsed.fontSize === 'number'
            ? Math.min(34, Math.max(15, parsed.fontSize))
            : 19,
        withTashkeel: parsed.withTashkeel !== false,
        swapped: Boolean(parsed.swapped),
      };
    }
  } catch {
    // ignore storage errors
  }
  return { fontSize: 19, withTashkeel: true, swapped: false };
}

function loadSplitRatio(): number {
  try {
    const raw = Number(window.localStorage.getItem(SPLIT_RATIO_STORAGE_KEY));
    if (Number.isFinite(raw) && raw >= 30 && raw <= 70) return raw;
  } catch {
    // ignore
  }
  return 48;
}

export const QuranTadabburWorkspace: React.FC<QuranTadabburWorkspaceProps> = ({
  masail,
  folders,
  settings,
  onUpdateSettings,
  onOpenMasala,
  onOpenLightbox,
}) => {
  const [dataset, setDataset] = useState<QuranDataset | null>(null);
  const [loadingDataset, setLoadingDataset] = useState(true);
  const [datasetError, setDatasetError] = useState<string | null>(null);

  // Summaries keyed by surahNumber (1..114)
  const [summariesMap, setSummariesMap] = useState<Record<number, QuranTadabburSummary>>({});

  // View 1 (Index Grid) state
  const [filter, setFilter] = useState<SurahFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // View 2 (Split Reader + Tadabbur Editor) state
  const [selectedSurahNum, setSelectedSurahNum] = useState<number | null>(null);
  const [activeTadabbur, setActiveTadabbur] = useState<QuranTadabburRecord | null>(null);
  const [loadingSurahDoc, setLoadingSurahDoc] = useState(false);

  // Reader UX state
  const [readerPrefs, setReaderPrefs] = useState<ReaderPrefs>(() => loadReaderPrefs());
  const [splitRatio, setSplitRatio] = useState<number>(() => loadSplitRatio());
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [mobilePane, setMobilePane] = useState<'reader' | 'editor'>('reader');
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [jumpAyahInput, setJumpAyahInput] = useState('');
  const [highlightedAyah, setHighlightedAyah] = useState<number | null>(null);
  const [copiedAyahNum, setCopiedAyahNum] = useState<number | null>(null);
  const [insertedAyahNum, setInsertedAyahNum] = useState<number | null>(null);

  // "القرآن تدبر وعمل" extracted page viewer + persistent memory state (Surahs 1..114)
  const [tadabburMemory, setTadabburMemory] = useState<TadabburReaderMemoryState>(() =>
    loadTadabburMemory()
  );
  const tadabburMemoryRef = useRef<TadabburReaderMemoryState>(tadabburMemory);
  tadabburMemoryRef.current = tadabburMemory;

  const [readerViewMode, setReaderViewMode] = useState<TadabburReaderViewMode>('text');
  const [bookPagesMeta, setBookPagesMeta] = useState<{
    available: boolean;
    surahNumber: number;
    pageStart: number | null;
    pageEnd: number | null;
    pages: number[];
  }>({ available: false, surahNumber: 0, pageStart: null, pageEnd: null, pages: [] });
  const [activeBookPageIdx, setActiveBookPageIdx] = useState(0);
  const [bookPageZoomPct, setBookPageZoomPct] = useState<number>(() =>
    loadTadabburMemory().zoomPct
  );

  const splitContainerRef = useRef<HTMLDivElement>(null);
  const bookViewerScrollRef = useRef<HTMLDivElement>(null);
  const didAutoResumeRef = useRef(false);
  const ayahRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const updateTadabburMemory = useCallback(
    (updater: (prev: TadabburReaderMemoryState) => TadabburReaderMemoryState) => {
      setTadabburMemory((prev) => {
        const next = updater(prev);
        tadabburMemoryRef.current = next;
        saveTadabburMemory(next);
        return next;
      });
    },
    []
  );
  const pendingJumpAyahRef = useRef<number | null>(null);
  const openRequestSeqRef = useRef<number>(0);
  const selectedSurahNumRef = useRef<number | null>(selectedSurahNum);
  selectedSurahNumRef.current = selectedSurahNum;
  const datasetRef = useRef<QuranDataset | null>(dataset);
  datasetRef.current = dataset;
  const activeTadabburRef = useRef<QuranTadabburRecord | null>(activeTadabbur);
  activeTadabburRef.current = activeTadabbur;

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Persist reader preferences cleanly
  const updateReaderPrefs = useCallback((patch: Partial<ReaderPrefs>) => {
    setReaderPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(READER_PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Load offline Quran JSON lazily ONLY when this tab is mounted + fetch Tadabbur summaries from aljami.db
  useEffect(() => {
    let mounted = true;
    setLoadingDataset(true);
    setDatasetError(null);

    Promise.all([
      loadQuranDataset(),
      hubApi.getQuranTadabburList().catch(() => [] as QuranTadabburSummary[]),
    ])
      .then(([qData, summaries]) => {
        if (!mounted) return;
        setDataset(qData);
        const map: Record<number, QuranTadabburSummary> = {};
        for (const item of summaries) {
          map[item.surahNumber] = item;
        }
        setSummariesMap(map);
        setLoadingDataset(false);
      })
      .catch((err) => {
        if (!mounted) return;
        setDatasetError(err?.message || 'تعذر تحميل بيانات القرآن الكريم');
        setLoadingDataset(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  // Release in-component Quran dataset reference on idle eviction/hibernate and reload transparently on focus/resume
  useEffect(() => {
    let mounted = true;
    let reloadInFlight = false;

    const ensureDatasetLoaded = () => {
      if (!mounted || reloadInFlight) return;
      if (datasetRef.current && getCachedQuranDataset()) return;
      reloadInFlight = true;
      loadQuranDataset()
        .then((qData) => {
          if (!mounted) return;
          setDataset(qData);
          setDatasetError(null);
          setLoadingDataset(false);
        })
        .catch(() => {
          // Keep current state if transient error occurs on background resume
        })
        .finally(() => {
          reloadInFlight = false;
        });
    };

    const handleCacheReleased = () => {
      if (!mounted) return;
      if (document.hidden) {
        setDataset(null);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        ensureDatasetLoaded();
      }
    };

    const onFocus = () => {
      ensureDatasetLoaded();
    };

    const offHibernate = hostBridge.onHibernate(() => {
      if (mounted) setDataset(null);
    });
    const offResume = hostBridge.onResume(() => {
      ensureDatasetLoaded();
    });

    window.addEventListener('jami-quran-cache-released', handleCacheReleased);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      mounted = false;
      window.removeEventListener('jami-quran-cache-released', handleCacheReleased);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      offHibernate();
      offResume();
    };
  }, []);

  const selectedSurahMeta = useMemo<QuranSurahMeta | null>(() => {
    if (!dataset || !selectedSurahNum) return null;
    return dataset.surahs.find((s) => s.number === selectedSurahNum) || null;
  }, [dataset, selectedSurahNum]);

  const selectedSurahAyat = useMemo<QuranAyah[]>(() => {
    if (!dataset || !selectedSurahNum) return [];
    return getSurahAyatFromDataset(dataset, selectedSurahNum);
  }, [dataset, selectedSurahNum]);

  // Open a Surah (remembering mode & exact book page unless explicitly overridden) with sequence protection
  const handleOpenSurah = useCallback(
    async (
      surahNumber: number,
      targetAyah?: number,
      preferredReaderMode?: TadabburReaderViewMode
    ) => {
      const seq = ++openRequestSeqRef.current;
      selectedSurahNumRef.current = surahNumber;
      setSelectedSurahNum(surahNumber);
      setActiveTadabbur(null);
      setJumpAyahInput('');

      const savedForSurah = tadabburMemoryRef.current.bySurah[surahNumber];
      const desiredMode: TadabburReaderViewMode = targetAyah
        ? 'text'
        : preferredReaderMode || savedForSurah?.mode || 'text';
      const rememberedPage = savedForSurah?.pageNumber;

      setReaderViewMode(desiredMode);
      updateTadabburMemory((prev) => ({
        ...prev,
        lastSurahNumber: surahNumber,
        bySurah: {
          ...prev.bySurah,
          [surahNumber]: {
            ...(prev.bySurah[surahNumber] || {}),
            mode: desiredMode,
            ...(rememberedPage ? { pageNumber: rememberedPage } : {}),
          },
        },
      }));

      setBookPagesMeta({
        available: false,
        surahNumber,
        pageStart: null,
        pageEnd: null,
        pages: [],
      });
      setActiveBookPageIdx(0);
      pendingJumpAyahRef.current = targetAyah ?? null;
      setLoadingSurahDoc(true);

      void hubApi
        .getQuranTadabburPages(surahNumber)
        .then((pagesInfo) => {
          if (openRequestSeqRef.current !== seq) return;
          setBookPagesMeta(pagesInfo);
          const restoredIdx = resolveRestoredPageIndex(pagesInfo.pages, rememberedPage);
          setActiveBookPageIdx(restoredIdx);
          if (!pagesInfo.available && desiredMode === 'book_pages') {
            setReaderViewMode('text');
          }
        })
        .catch(() => undefined);

      try {
        const rec = await hubApi.getQuranTadabbur(surahNumber);
        if (openRequestSeqRef.current !== seq) return;
        setActiveTadabbur(rec);
      } catch {
        if (openRequestSeqRef.current !== seq) return;
        const now = new Date().toISOString();
        const surahName =
          datasetRef.current?.surahs.find((s) => s.number === surahNumber)?.name || '';
        setActiveTadabbur({
          surahNumber,
          surahName,
          plainText: '',
          content: { type: 'doc', content: [{ type: 'paragraph' }] },
          wordCount: 0,
          updatedAt: now,
          lastEditedAt: now,
          hasNotes: false,
        });
      } finally {
        if (openRequestSeqRef.current === seq) {
          setLoadingSurahDoc(false);
        }
      }
    },
    [updateTadabburMemory]
  );

  // Resume the last opened Surah & book page automatically when returning to the التدبر tab
  useEffect(() => {
    if (didAutoResumeRef.current || !dataset) return;
    didAutoResumeRef.current = true;
    const lastSurah = tadabburMemoryRef.current.lastSurahNumber;
    if (lastSurah && lastSurah >= 1 && lastSurah <= 114 && !selectedSurahNumRef.current) {
      void handleOpenSurah(lastSurah);
    }
  }, [dataset, handleOpenSurah]);

  const selectBookPageIndex = useCallback(
    (nextIdxOrUpdater: number | ((prev: number) => number)) => {
      setActiveBookPageIdx((prev) => {
        const nextIdx =
          typeof nextIdxOrUpdater === 'function' ? nextIdxOrUpdater(prev) : nextIdxOrUpdater;
        const clamped =
          bookPagesMeta.pages.length > 0
            ? Math.min(Math.max(0, nextIdx), bookPagesMeta.pages.length - 1)
            : 0;
        const pageNum = bookPagesMeta.pages[clamped];
        const sNum = selectedSurahNumRef.current;
        if (sNum && pageNum) {
          updateTadabburMemory((mem) => ({
            ...mem,
            lastSurahNumber: sNum,
            bySurah: {
              ...mem.bySurah,
              [sNum]: {
                mode: 'book_pages',
                pageNumber: pageNum,
              },
            },
          }));
        }
        return clamped;
      });
      if (bookViewerScrollRef.current) {
        bookViewerScrollRef.current.scrollTop = 0;
      }
    },
    [bookPagesMeta.pages, updateTadabburMemory]
  );

  const switchReaderViewMode = useCallback(
    (nextMode: TadabburReaderViewMode) => {
      setReaderViewMode(nextMode);
      const sNum = selectedSurahNumRef.current;
      if (sNum) {
        const activePageNum = bookPagesMeta.pages[activeBookPageIdx];
        updateTadabburMemory((mem) => ({
          ...mem,
          lastSurahNumber: sNum,
          bySurah: {
            ...mem.bySurah,
            [sNum]: {
              ...(mem.bySurah[sNum] || {}),
              mode: nextMode,
              ...(activePageNum ? { pageNumber: activePageNum } : {}),
            },
          },
        }));
      }
    },
    [bookPagesMeta.pages, activeBookPageIdx, updateTadabburMemory]
  );

  const adjustBookZoomPct = useCallback(
    (delta: number) => {
      setBookPageZoomPct((z) => {
        const nextZoom = Math.min(200, Math.max(70, z + delta));
        updateTadabburMemory((mem) => ({ ...mem, zoomPct: nextZoom }));
        return nextZoom;
      });
    },
    [updateTadabburMemory]
  );

  const scrollToAyah = useCallback((ayahNum: number) => {
    const el = ayahRefs.current[ayahNum];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedAyah(ayahNum);
      window.setTimeout(() => {
        setHighlightedAyah((curr) => (curr === ayahNum ? null : curr));
      }, 2400);
    }
  }, []);

  // Scroll to pending Ayah once Surah renders
  useEffect(() => {
    if (!selectedSurahNum || !pendingJumpAyahRef.current) return;
    const target = pendingJumpAyahRef.current;
    pendingJumpAyahRef.current = null;
    const timer = window.setTimeout(() => {
      scrollToAyah(target);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [selectedSurahNum, selectedSurahAyat.length, scrollToAyah]);

  // Draggable split divider logic
  useEffect(() => {
    if (!isDraggingSplit) return;
    const handleMouseMove = (e: MouseEvent) => {
      const rect = splitContainerRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      // In RTL flex-row, the first pane sits on the right side
      const distFromRight = rect.right - e.clientX;
      const pct = Math.min(70, Math.max(30, (distFromRight / rect.width) * 100));
      setSplitRatio(pct);
    };
    const handleMouseUp = () => {
      setIsDraggingSplit(false);
      try {
        window.localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, String(Math.round(splitRatio)));
      } catch {
        // ignore
      }
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDraggingSplit, splitRatio]);

  // Save callback passed directly into shared DocumentEditor.
  // Always parses targetId (`quran_tadabbur_surah_<N>`) so flushes on Surah switch NEVER overwrite the new Surah.
  const handleSaveTadabburUpdate = useCallback(
    async (updated: Partial<Masala>, targetId?: string) => {
      const targetSurahNum = parseTadabburSurahNumber(targetId) ?? selectedSurahNumRef.current;
      if (!targetSurahNum) return;

      const targetMeta =
        datasetRef.current?.surahs.find((s) => s.number === targetSurahNum) || null;
      const matchingActive =
        activeTadabburRef.current && activeTadabburRef.current.surahNumber === targetSurahNum
          ? activeTadabburRef.current
          : null;

      const nextContent = updated.content ?? matchingActive?.content;
      const nextPlain =
        typeof updated.plainText === 'string'
          ? updated.plainText
          : matchingActive?.plainText || '';

      try {
        const saved = await hubApi.saveQuranTadabbur(targetSurahNum, {
          surahName: targetMeta?.name || matchingActive?.surahName || '',
          content: nextContent,
          plainText: nextPlain,
        });
        if (selectedSurahNumRef.current === saved.surahNumber) {
          setActiveTadabbur(saved);
        }
        setSummariesMap((prev) => ({
          ...prev,
          [saved.surahNumber]: {
            surahNumber: saved.surahNumber,
            surahName: saved.surahName,
            wordCount: saved.wordCount,
            updatedAt: saved.updatedAt,
            lastEditedAt: saved.lastEditedAt,
            hasNotes: saved.hasNotes,
          },
        }));
      } catch (err) {
        console.error('Failed to save Quran tadabbur:', err);
        throw err;
      }
    },
    []
  );

  const handleReplaceTadabburFromDisk = useCallback((restored: Masala) => {
    const surahNum = parseTadabburSurahNumber(restored.id) ?? selectedSurahNumRef.current;
    if (!surahNum) return;
    const nextPlain = typeof restored.plainText === 'string' ? restored.plainText : '';
    const nextWc =
      typeof restored.wordCount === 'number'
        ? restored.wordCount
        : nextPlain.trim()
          ? nextPlain.trim().split(/\s+/).filter(Boolean).length
          : 0;
    const nextUpdated = restored.updatedAt || new Date().toISOString();
    const hasDocContent = Boolean(
      restored.content &&
        Array.isArray((restored.content as any).content) &&
        (restored.content as any).content.some(
          (n: any) =>
            n?.type !== 'paragraph' ||
            (Array.isArray(n?.content) && n.content.length > 0)
        )
    );
    const record: QuranTadabburRecord = {
      surahNumber: surahNum,
      surahName:
        datasetRef.current?.surahs.find((s) => s.number === surahNum)?.name ||
        activeTadabburRef.current?.surahName ||
        '',
      plainText: nextPlain,
      content: restored.content,
      wordCount: nextWc,
      updatedAt: nextUpdated,
      lastEditedAt: restored.lastEditedAt || nextUpdated,
      hasNotes: nextWc > 0 || hasDocContent,
    };
    if (selectedSurahNumRef.current === surahNum) {
      setActiveTadabbur(record);
    }
    setSummariesMap((prev) => ({
      ...prev,
      [surahNum]: {
        surahNumber: record.surahNumber,
        surahName: record.surahName,
        wordCount: record.wordCount,
        updatedAt: record.updatedAt,
        lastEditedAt: record.lastEditedAt,
        hasNotes: record.hasNotes,
      },
    }));
  }, []);

  // Copy single Ayah
  const handleCopyAyah = useCallback(
    async (ayah: QuranAyah) => {
      if (!selectedSurahMeta) return;
      const text = readerPrefs.withTashkeel ? ayah.textUthmani : ayah.textPlain;
      const formatted = formatQuranVersePlainText({
        surahName: selectedSurahMeta.name,
        ayahStart: ayah.ayah,
        ayahEnd: ayah.ayah,
        text,
      });
      try {
        await navigator.clipboard.writeText(formatted);
        setCopiedAyahNum(ayah.ayah);
        window.setTimeout(() => {
          setCopiedAyahNum((curr) => (curr === ayah.ayah ? null : curr));
        }, 1600);
      } catch {
        // ignore
      }
    },
    [selectedSurahMeta, readerPrefs.withTashkeel]
  );

  // 1-Click "إدراج للتدبر" -> inserts quranVerse node into adjacent shared DocumentEditor
  const handleInsertAyahToTadabbur = useCallback(
    (ayah: QuranAyah) => {
      if (!selectedSurahMeta) return;
      const text = readerPrefs.withTashkeel ? ayah.textUthmani : ayah.textPlain;
      const verse: QuranVerseInsertionPayload = {
        surah: selectedSurahMeta.number,
        surahName: selectedSurahMeta.name,
        ayahStart: ayah.ayah,
        ayahEnd: ayah.ayah,
        text,
        withTashkeel: readerPrefs.withTashkeel,
        size: 'xs',
      };
      window.dispatchEvent(
        new CustomEvent('jami-insert-quran-verse', {
          detail: { paneId: TADABBUR_PANE_ID, verse },
        })
      );
      setInsertedAyahNum(ayah.ayah);
      if (window.innerWidth < 1024) {
        setMobilePane('editor');
      }
      window.setTimeout(() => {
        setInsertedAyahNum((curr) => (curr === ayah.ayah ? null : curr));
      }, 1500);
    },
    [selectedSurahMeta, readerPrefs.withTashkeel]
  );

  // Synthetic Masala passed to the shared DocumentEditor (zero TipTap duplication!)
  const syntheticMasala = useMemo<Masala | null>(() => {
    if (!selectedSurahMeta) return null;
    const now = new Date().toISOString();
    const matchedDoc =
      activeTadabbur && activeTadabbur.surahNumber === selectedSurahMeta.number
        ? activeTadabbur
        : null;
    const isMatchingDocReady = !loadingSurahDoc && matchedDoc !== null;
    return {
      id: buildTadabburMasalaId(selectedSurahMeta.number),
      title: `تدبر سورة ${selectedSurahMeta.name}`,
      content: matchedDoc?.content || { type: 'doc', content: [{ type: 'paragraph' }] },
      plainText: matchedDoc?.plainText || '',
      folderId: null,
      tags: ['تدبر القرآن', selectedSurahMeta.name],
      isFavorite: false,
      isArchived: false,
      isDeleted: false,
      createdAt: matchedDoc?.updatedAt || now,
      updatedAt: matchedDoc?.updatedAt || now,
      lastEditedAt: matchedDoc?.lastEditedAt || matchedDoc?.updatedAt || now,
      isSummary: !isMatchingDocReady,
    };
  }, [selectedSurahMeta, activeTadabbur, loadingSurahDoc]);

  // Index Grid filtering & search
  const notedSurahsCount = useMemo(
    () => Object.values(summariesMap).filter((s) => s.hasNotes).length,
    [summariesMap]
  );

  const filteredSurahs = useMemo<QuranSurahMeta[]>(() => {
    if (!dataset) return [];
    const normQ = normalizeQuranSearchText(searchQuery);
    return dataset.surahs.filter((surah) => {
      if (filter === 'meccan' && surah.revelationType !== 'meccan') return false;
      if (filter === 'medinan' && surah.revelationType !== 'medinan') return false;
      if (filter === 'with_notes' && !summariesMap[surah.number]?.hasNotes) return false;

      if (!normQ) return true;
      const numStr = String(surah.number);
      const normName = normalizeQuranSearchText(surah.namePlain || surah.name);
      return normName.includes(normQ) || numStr === normQ;
    });
  }, [dataset, filter, searchQuery, summariesMap]);

  // Live Ayah text search inside the Index view (jump straight to matching Ayat!)
  const matchingAyat = useMemo(() => {
    if (!dataset) return [];
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) return [];
    return searchQuranDataset(dataset, trimmed, 10);
  }, [dataset, searchQuery]);

  if (loadingDataset || (!dataset && !datasetError)) {
    return (
      <div
        dir="rtl"
        className="flex-1 h-full flex flex-col items-center justify-center bg-[#FBFBF9] text-stone-500 gap-3"
      >
        <Loader2 className="w-7 h-7 animate-spin text-amber-600" />
        <span className="text-sm font-medium">جاري تحميل المصحف الشريف محلياً...</span>
      </div>
    );
  }

  if (datasetError || !dataset) {
    return (
      <div
        dir="rtl"
        className="flex-1 h-full flex flex-col items-center justify-center bg-[#FBFBF9] text-stone-600 p-6 text-center gap-2"
      >
        <BookOpen className="w-10 h-10 text-amber-600/80" />
        <p className="text-sm font-bold text-stone-800">
          {datasetError || 'تعذر تحميل بيانات القرآن الكريم'}
        </p>
      </div>
    );
  }

  // ===========================================================================
  // VIEW 1: 114 SURAHS INDEX GRID
  // ===========================================================================
  if (!selectedSurahMeta) {
    return (
      <div
        dir="rtl"
        data-testid="quran-index-view"
        className="flex-1 h-full overflow-y-auto bg-[#F9F8F4] text-stone-900"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
          {/* Calm Scholarly Header + Search + Segmented Filter */}
          <div className="bg-white border border-stone-200/85 rounded-2xl p-5 shadow-[0_1px_3px_rgba(28,25,23,0.03)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200/80 text-amber-800 flex items-center justify-center shrink-0">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-xl font-extrabold text-stone-900 font-serif tracking-tight">
                    تدبر القرآن الكريم
                  </h1>
                  <p className="text-xs text-stone-500 mt-0.5">
                    ١١٤ سورة · ٦٢٣٦ آية محلية بدون اتصال ·{' '}
                    <span className="text-emerald-700 font-semibold">
                      {toArabicIndicDigits(notedSurahsCount)} سورة بها تدبر محفوظ
                    </span>
                  </p>
                </div>
              </div>

              {/* Clean Segmented Filter */}
              <div
                role="tablist"
                aria-label="تصفية السور"
                className="inline-flex items-center p-1 rounded-xl bg-stone-100/90 border border-stone-200/80 text-xs font-semibold"
              >
                {(
                  [
                    { id: 'all', label: 'الكل' },
                    { id: 'meccan', label: 'مكية' },
                    { id: 'medinan', label: 'مدنية' },
                    { id: 'with_notes', label: `بها تدبر (${toArabicIndicDigits(notedSurahsCount)})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    data-testid={`quran-filter-${tab.id}`}
                    aria-selected={filter === tab.id}
                    onClick={() => setFilter(tab.id)}
                    className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      filter === tab.id
                        ? 'bg-white text-stone-950 shadow-2xs'
                        : 'text-stone-500 hover:text-stone-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Unified Search Across Surah Names & All 6,236 Ayat */}
            <div className="relative">
              <Search
                size={16}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none"
              />
              <input
                type="text"
                data-testid="quran-index-search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث باسم السورة، أو بمرجع (البقرة 255)، أو بأي كلمة في القرآن الكريم..."
                className="w-full pr-10 pl-10 py-2.5 rounded-xl bg-stone-50 border border-stone-200 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 transition-all"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="مسح البحث"
                  className="absolute left-3 top-1/2 -translate-y-1/2 p-1 rounded-md text-stone-400 hover:text-stone-700 cursor-pointer"
                >
                  <X size={15} />
                </button>
              )}
            </div>
          </div>

          {/* Direct Ayah Search Hits (when searching text across the Quran) */}
          {matchingAyat.length > 0 && (
            <div
              data-testid="quran-index-ayah-matches"
              className="bg-white border border-amber-200/80 rounded-2xl p-4 space-y-2.5 shadow-[0_1px_3px_rgba(28,25,23,0.03)]"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                  <Sparkles size={14} className="text-amber-600" />
                  <span>نتائج الآيات المطابقة (انقر للانتقال المباشر للآية والتدبر)</span>
                </div>
                <span className="text-[11px] text-stone-400">
                  {toArabicIndicDigits(matchingAyat.length)} نتيجة
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {matchingAyat.map((hit) => (
                  <button
                    key={`${hit.surah}:${hit.ayahStart}-${hit.ayahEnd}`}
                    type="button"
                    data-testid={`quran-ayah-hit-${hit.surah}-${hit.ayahStart}`}
                    onClick={() => void handleOpenSurah(hit.surah, hit.ayahStart)}
                    className="text-right p-3 rounded-xl bg-[#FAF8F4] hover:bg-amber-50/80 border border-stone-200/80 hover:border-amber-300/90 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-xs font-bold text-amber-900">
                        سورة {hit.surahName} · آية {toArabicIndicDigits(hit.ayahStart)}
                      </span>
                      <span className="text-[11px] text-stone-400">فتح السورة ←</span>
                    </div>
                    <p
                      className="text-stone-800 line-clamp-2 leading-[2] py-0.5 m-0"
                      style={{
                        fontFamily: '"Amiri", "Traditional Arabic", serif',
                        fontSize: '16px',
                      }}
                    >
                      ﴿ {hit.textUthmani} ﴾
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 114 Surahs Grid */}
          {filteredSurahs.length === 0 ? (
            <div className="py-14 text-center bg-white border border-stone-200/80 rounded-2xl space-y-2">
              <p className="text-sm font-semibold text-stone-600">
                لا توجد سور مطابقة للتصفية الحالية
              </p>
              {filter !== 'all' && (
                <button
                  type="button"
                  onClick={() => {
                    setFilter('all');
                    setSearchQuery('');
                  }}
                  className="text-xs font-bold text-amber-700 hover:text-amber-900 underline cursor-pointer"
                >
                  عرض جميع السور (١١٤)
                </button>
              )}
            </div>
          ) : (
            <div
              data-testid="quran-surahs-grid"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3"
            >
              {filteredSurahs.map((surah) => {
                const summary = summariesMap[surah.number];
                const hasNotes = Boolean(summary?.hasNotes);

                return (
                  <button
                    key={surah.number}
                    type="button"
                    data-testid={`surah-card-${surah.number}`}
                    onClick={() => void handleOpenSurah(surah.number)}
                    className={`group text-right p-4 rounded-xl bg-white border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                      hasNotes
                        ? 'border-emerald-200/90 hover:border-emerald-400 shadow-[0_1px_2px_rgba(16,185,129,0.06)]'
                        : 'border-stone-200/85 hover:border-amber-300 hover:bg-[#FFFDF9]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-10 h-10 rounded-xl flex items-center justify-center text-sm font-bold shrink-0 transition-colors ${
                          hasNotes
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200/80'
                            : 'bg-stone-100/90 text-stone-700 group-hover:bg-amber-50 group-hover:text-amber-900 border border-stone-200/70'
                        }`}
                      >
                        {toArabicIndicDigits(surah.number)}
                      </span>
                      <div className="min-w-0">
                        <div
                          className="text-lg font-bold text-stone-900 group-hover:text-amber-950 leading-[1.85] py-0.5"
                          style={{ fontFamily: '"Amiri", "Traditional Arabic", serif' }}
                        >
                          سورة {surah.name}
                        </div>
                        <div className="text-[11.5px] text-stone-500 mt-0.5 flex items-center flex-wrap gap-1.5">
                          <span>{surah.revelationType === 'medinan' ? 'مدنية' : 'مكية'}</span>
                          <span className="text-stone-300">·</span>
                          <span>{toArabicIndicDigits(surah.ayahCount)} آية</span>
                        </div>
                      </div>
                    </div>

                    {hasNotes && summary ? (
                      <div className="shrink-0 flex flex-col items-end">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200/80 text-emerald-800 text-[10.5px] font-bold">
                          <PenLine size={10} />
                          <span>{toArabicIndicDigits(summary.wordCount)} كلمة</span>
                        </span>
                      </div>
                    ) : (
                      <span className="text-stone-300 group-hover:text-amber-600 transition-colors text-xs shrink-0">
                        ←
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ===========================================================================
  // VIEW 2: SPLIT SURAH READER + SHARED TIPTAP TADABBUR EDITOR
  // ===========================================================================
  const showBismillahBanner =
    selectedSurahMeta.number !== 9 && selectedSurahMeta.number !== 1;

  const activeBookPageNumber =
    bookPagesMeta.available && bookPagesMeta.pages.length > 0
      ? bookPagesMeta.pages[
          Math.min(Math.max(0, activeBookPageIdx), bookPagesMeta.pages.length - 1)
        ]
      : null;

  const readerPane = (
    <div
      data-testid="quran-reader-pane"
      className="h-full flex flex-col bg-[#F6F1E7] overflow-hidden"
    >
      {/* Compact Reader Controls Bar */}
      <div className="px-3.5 py-2 bg-[#F8F3EA] border-b border-[#DFD5C5] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <span
            className="text-[15px] font-bold text-stone-900"
            style={{ fontFamily: '"Amiri", "Traditional Arabic", serif' }}
          >
            سورة {selectedSurahMeta.name}
          </span>
          <span className="text-[11px] text-stone-500">
            {selectedSurahMeta.revelationType === 'medinan' ? 'مدنية' : 'مكية'} ·{' '}
            {toArabicIndicDigits(selectedSurahMeta.ayahCount)} آية
          </span>
        </div>

        <div className="flex items-center flex-wrap gap-1.5">
          {/* Switch between Text Mushaf & Extracted "القرآن تدبر وعمل" Pages (Surahs 1..6) */}
          {bookPagesMeta.available && bookPagesMeta.pages.length > 0 && (
            <div className="inline-flex items-center rounded-lg border border-amber-300/80 bg-[#EDE5D5] p-0.5 text-[11px] font-bold">
              <button
                type="button"
                data-testid="quran-mode-text-btn"
                onClick={() => switchReaderViewMode('text')}
                className={`px-2 py-0.5 rounded-md transition-colors cursor-pointer ${
                  readerViewMode === 'text'
                    ? 'bg-[#FAF6EC] text-stone-900 shadow-2xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                المصحف النصي
              </button>
              <button
                type="button"
                data-testid="quran-mode-book-pages-btn"
                onClick={() => switchReaderViewMode('book_pages')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors cursor-pointer ${
                  readerViewMode === 'book_pages'
                    ? 'bg-amber-700 text-white shadow-2xs'
                    : 'text-amber-900 hover:bg-amber-100/70'
                }`}
              >
                <BookOpenText size={11.5} />
                <span>
                  تدبر وعمل (
                  {bookPagesMeta.pageStart === bookPagesMeta.pageEnd
                    ? `ص ${toArabicIndicDigits(bookPagesMeta.pageStart || 1)}`
                    : `ص ${toArabicIndicDigits(bookPagesMeta.pageStart || 1)}–${toArabicIndicDigits(bookPagesMeta.pageEnd || 1)}`}
                  )
                </span>
              </button>
            </div>
          )}

          {readerViewMode === 'text' ? (
            <>
              {/* Font Size Controls */}
              <div className="inline-flex items-center rounded-lg border border-stone-300/80 bg-[#FAF6EC] px-1 py-0.5 gap-1">
                <button
                  type="button"
                  onClick={() =>
                    updateReaderPrefs({ fontSize: Math.max(15, readerPrefs.fontSize - 1) })
                  }
                  title="تصغير خط الآيات"
                  className="p-1 rounded text-stone-600 hover:bg-white hover:text-stone-900 cursor-pointer"
                >
                  <Minus size={11} />
                </button>
                <span className="text-[11px] font-mono font-semibold text-stone-700 min-w-[24px] text-center">
                  {readerPrefs.fontSize}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    updateReaderPrefs({ fontSize: Math.min(34, readerPrefs.fontSize + 1) })
                  }
                  title="تكبير خط الآيات"
                  className="p-1 rounded text-stone-600 hover:bg-white hover:text-stone-900 cursor-pointer"
                >
                  <Plus size={11} />
                </button>
              </div>

              {/* Tashkeel Toggle */}
              <button
                type="button"
                data-testid="quran-reader-tashkeel-toggle"
                onClick={() =>
                  updateReaderPrefs({ withTashkeel: !readerPrefs.withTashkeel })
                }
                className={`px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                  readerPrefs.withTashkeel
                    ? 'bg-amber-50 border-amber-300/90 text-amber-900'
                    : 'bg-[#FAF6EC] border-stone-300/80 text-stone-600 hover:bg-stone-100'
                }`}
              >
                {readerPrefs.withTashkeel ? 'بالتشكيل' : 'بدون تشكيل'}
              </button>

              {/* Jump to Ayah */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = parseInt(jumpAyahInput.trim(), 10);
                  if (
                    Number.isInteger(parsed) &&
                    parsed >= 1 &&
                    parsed <= selectedSurahMeta.ayahCount
                  ) {
                    scrollToAyah(parsed);
                  }
                }}
                className="inline-flex items-center rounded-lg border border-stone-300/80 bg-[#FAF6EC] overflow-hidden"
              >
                <span className="pr-2 pl-1 text-stone-400">
                  <Hash size={11} />
                </span>
                <input
                  type="number"
                  min={1}
                  max={selectedSurahMeta.ayahCount}
                  data-testid="quran-jump-ayah-input"
                  value={jumpAyahInput}
                  onChange={(e) => setJumpAyahInput(e.target.value)}
                  placeholder={`آية (1-${selectedSurahMeta.ayahCount})`}
                  className="w-24 py-1 pl-2 text-[11px] bg-transparent text-stone-800 placeholder:text-stone-400 focus:outline-none"
                />
              </form>
            </>
          ) : (
            activeBookPageNumber !== null && (
              <div className="flex items-center flex-wrap gap-1.5">
                <div className="inline-flex items-center rounded-lg border border-stone-300/80 bg-[#FAF6EC] overflow-hidden">
                  <button
                    type="button"
                    disabled={activeBookPageIdx <= 0}
                    onClick={() => selectBookPageIndex((i) => Math.max(0, i - 1))}
                    title="الصفحة السابقة"
                    className="p-1 text-stone-700 hover:bg-amber-50 disabled:opacity-35 cursor-pointer disabled:cursor-default"
                  >
                    <ChevronRight size={13} />
                  </button>
                  <select
                    aria-label="اختيار صفحة القرآن تدبر وعمل"
                    value={activeBookPageIdx}
                    onChange={(e) => selectBookPageIndex(Number(e.target.value))}
                    className="px-2 py-0.5 text-[11px] font-bold text-stone-900 bg-transparent focus:outline-none cursor-pointer"
                  >
                    {bookPagesMeta.pages.map((pNum, idx) => (
                      <option key={pNum} value={idx}>
                        صفحة {toArabicIndicDigits(pNum)} ({toArabicIndicDigits(idx + 1)}/{toArabicIndicDigits(bookPagesMeta.pages.length)})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={activeBookPageIdx >= bookPagesMeta.pages.length - 1}
                    onClick={() =>
                      selectBookPageIndex((i) =>
                        Math.min(bookPagesMeta.pages.length - 1, i + 1)
                      )
                    }
                    title="الصفحة التالية"
                    className="p-1 text-stone-700 hover:bg-amber-50 disabled:opacity-35 cursor-pointer disabled:cursor-default"
                  >
                    <ChevronLeft size={13} />
                  </button>
                </div>

                <div className="inline-flex items-center rounded-lg border border-stone-300/80 bg-[#FAF6EC] px-1 py-0.5 gap-0.5">
                  <button
                    type="button"
                    onClick={() => adjustBookZoomPct(-15)}
                    title="تصغير الصفحة"
                    className="p-1 rounded text-stone-600 hover:bg-white cursor-pointer"
                  >
                    <ZoomOut size={11.5} />
                  </button>
                  <span className="text-[10.5px] font-mono font-bold text-stone-700 min-w-[34px] text-center">
                    {bookPageZoomPct}%
                  </span>
                  <button
                    type="button"
                    onClick={() => adjustBookZoomPct(15)}
                    title="تكبير الصفحة"
                    className="p-1 rounded text-stone-600 hover:bg-white cursor-pointer"
                  >
                    <ZoomIn size={11.5} />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onOpenLightbox(
                      API_ENDPOINTS.quran.tadabburPageImage(activeBookPageNumber),
                      `القرآن تدبر وعمل — سورة ${selectedSurahMeta.name} — صفحة ${toArabicIndicDigits(activeBookPageNumber)}`
                    )
                  }
                  title="فتح الصفحة مكبّرة"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-stone-300/80 bg-[#FAF6EC] hover:bg-amber-50 text-[11px] font-semibold text-stone-800 cursor-pointer"
                >
                  <Maximize2 size={11.5} />
                  <span>تكبير</span>
                </button>
              </div>
            )
          )}
        </div>
      </div>

      {/* Mode 1: Extracted «القرآن تدبر وعمل» Image Page Viewer */}
      {readerViewMode === 'book_pages' && activeBookPageNumber !== null ? (
        <div
          ref={bookViewerScrollRef}
          className="flex-1 overflow-auto bg-[#EFE8DA] p-3 sm:p-4 custom-scrollbar"
        >
          <div className="flex flex-col items-center gap-3">
            <div
              style={{ width: `${bookPageZoomPct}%`, maxWidth: '100%' }}
              className="transition-[width] duration-150"
            >
              <img
                src={API_ENDPOINTS.quran.tadabburPageImage(activeBookPageNumber)}
                alt={`القرآن تدبر وعمل - سورة ${selectedSurahMeta.name} - صفحة ${activeBookPageNumber}`}
                onClick={() =>
                  onOpenLightbox(
                    API_ENDPOINTS.quran.tadabburPageImage(activeBookPageNumber),
                    `القرآن تدبر وعمل — سورة ${selectedSurahMeta.name} — صفحة ${toArabicIndicDigits(activeBookPageNumber)}`
                  )
                }
                className="w-full h-auto rounded-xl border border-[#D4C9B6] shadow-md bg-[#FAF6EE] cursor-zoom-in mx-auto block"
              />
            </div>

            {bookPagesMeta.pages.length > 1 && (
              <div className="flex items-center gap-2 pt-1 pb-2">
                <button
                  type="button"
                  disabled={activeBookPageIdx <= 0}
                  onClick={() => selectBookPageIndex((i) => Math.max(0, i - 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#FAF6EC] border border-[#D4C9B6] text-xs font-bold text-stone-800 hover:bg-amber-50 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight size={13} />
                  <span>الصفحة السابقة</span>
                </button>
                <span className="text-xs font-bold text-stone-700 px-2 tabular-nums">
                  صفحة {toArabicIndicDigits(activeBookPageNumber)}
                </span>
                <button
                  type="button"
                  disabled={activeBookPageIdx >= bookPagesMeta.pages.length - 1}
                  onClick={() =>
                    selectBookPageIndex((i) =>
                      Math.min(bookPagesMeta.pages.length - 1, i + 1)
                    )
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#FAF6EC] border border-[#D4C9B6] text-xs font-bold text-stone-800 hover:bg-amber-50 disabled:opacity-40 cursor-pointer"
                >
                  <span>الصفحة التالية</span>
                  <ChevronLeft size={13} />
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Mode 2: Compact Scrollable Surah Text */
        <div className="flex-1 overflow-y-auto px-3 sm:px-4 py-3.5 space-y-2 custom-scrollbar">
          {/* Bismillah Banner (skipped for At-Tawbah #9 and Al-Fatihah #1 where Ayah 1 is Bismillah) */}
          {showBismillahBanner && (
            <div
              data-testid="quran-bismillah-banner"
              className="text-center py-2 px-3 rounded-xl bg-[#FAF6EE] border border-amber-200/70 text-stone-900 select-text"
              style={{
                fontFamily: '"Amiri", "Scheherazade New", "Traditional Arabic", serif',
                fontSize: `${Math.min(26, readerPrefs.fontSize + 2)}px`,
              }}
            >
              {readerPrefs.withTashkeel ? BISMILLAH_UTHMANI : BISMILLAH_PLAIN}
            </div>
          )}

          {/* Compact Ayat Cards */}
          {selectedSurahAyat.map((ayah) => {
            const isHighlighted = highlightedAyah === ayah.ayah;
            const isCopied = copiedAyahNum === ayah.ayah;
            const isInserted = insertedAyahNum === ayah.ayah;
            const displayText = readerPrefs.withTashkeel
              ? ayah.textUthmani
              : ayah.textPlain;

            return (
              <div
                key={ayah.ayah}
                ref={(el) => {
                  ayahRefs.current[ayah.ayah] = el;
                }}
                data-testid={`quran-ayah-row-${ayah.ayah}`}
                className={`group rounded-lg border px-3 py-2 transition-colors ${
                  isHighlighted
                    ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-400/25'
                    : 'bg-[#FAF7F0] border-[#E4DBCC] hover:border-amber-300/90'
                }`}
              >
                <p
                  className="text-stone-900 leading-[1.92] text-right select-text m-0"
                  style={{
                    fontFamily: '"Amiri", "Scheherazade New", "Traditional Arabic", serif',
                    fontSize: `${readerPrefs.fontSize}px`,
                  }}
                >
                  <span>{displayText}</span>
                  <span className="inline-block mr-1.5 text-amber-800/90 text-[0.76em] font-semibold select-none">
                    ﴿{toArabicIndicDigits(ayah.ayah)}﴾
                  </span>
                </p>

                {/* Quiet Per-Ayah Actions */}
                <div className="mt-1.5 pt-1.5 border-t border-stone-200/60 flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="text-stone-400 font-medium">
                    الآية {toArabicIndicDigits(ayah.ayah)}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid={`copy-ayah-btn-${ayah.ayah}`}
                      onClick={() => void handleCopyAyah(ayah)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-stone-500 hover:text-stone-900 hover:bg-stone-200/60 transition-colors cursor-pointer"
                    >
                      {isCopied ? (
                        <>
                          <Check size={11} className="text-emerald-600" />
                          <span className="text-emerald-700 font-semibold">تم النسخ</span>
                        </>
                      ) : (
                        <>
                          <Copy size={11} />
                          <span>نسخ</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      data-testid={`insert-ayah-btn-${ayah.ayah}`}
                      onClick={() => handleInsertAyahToTadabbur(ayah)}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer ${
                        isInserted
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-amber-50 hover:bg-amber-100/90 text-amber-900 border border-amber-200/80'
                      }`}
                    >
                      {isInserted ? (
                        <>
                          <Check size={11} className="text-emerald-600" />
                          <span>أُدرجت للتدبر</span>
                        </>
                      ) : (
                        <>
                          <FileText size={11} />
                          <span>إدراج للتدبر</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const editorPane = (
    <div
      data-testid="quran-tadabbur-editor-pane"
      className="h-full flex flex-col bg-[#FBFBF9] overflow-hidden"
    >
      {syntheticMasala && (
        <DocumentEditor
          key={`quran-editor-surah-${selectedSurahMeta.number}`}
          variant="tadabbur"
          defaultQuranSurah={selectedSurahMeta.number}
          paneId={TADABBUR_PANE_ID}
          masala={syntheticMasala}
          masail={masail}
          folders={folders}
          settings={settings}
          isActive={true}
          onSelectMasala={onOpenMasala}
          onUpdateMasala={handleSaveTadabburUpdate}
          onReplaceMasalaFromDisk={handleReplaceTadabburFromDisk}
          onOpenLightbox={onOpenLightbox}
          onDeleteMasala={() => {}}
          onUpdateSettings={onUpdateSettings}
        />
      )}
    </div>
  );

  const firstPane = readerPrefs.swapped ? editorPane : readerPane;
  const secondPane = readerPrefs.swapped ? readerPane : editorPane;

  return (
    <div
      dir="rtl"
      data-testid="quran-split-view"
      className={`flex-1 h-full flex flex-col bg-[#F9F8F4] overflow-hidden ${
        isDraggingSplit ? 'select-none cursor-col-resize' : ''
      }`}
    >
      {/* Top Surah Workspace Sub-Header */}
      <div className="px-4 py-2 bg-white border-b border-stone-200/85 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            data-testid="quran-back-to-index-btn"
            onClick={() => {
              setSelectedSurahNum(null);
              updateTadabburMemory((prev) => ({ ...prev, lastSurahNumber: null }));
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200/80 text-stone-800 text-xs font-bold transition-colors cursor-pointer shrink-0"
          >
            <ArrowRight size={14} />
            <span>فهرس السور</span>
          </button>

          <select
            aria-label="اختيار السورة"
            data-testid="quran-surah-switcher"
            value={selectedSurahMeta.number}
            onChange={(e) => void handleOpenSurah(Number(e.target.value))}
            className="px-2.5 py-1.5 rounded-lg bg-stone-50 border border-stone-200 text-xs font-bold text-stone-800 focus:outline-none focus:border-amber-500 cursor-pointer max-w-[200px]"
          >
            {dataset.surahs.map((s) => (
              <option key={s.number} value={s.number}>
                {toArabicIndicDigits(s.number)}. سورة {s.name}
                {summariesMap[s.number]?.hasNotes ? ' ★' : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Mobile Pane Switcher */}
          <div className="inline-flex lg:hidden items-center p-0.5 rounded-lg bg-stone-100 border border-stone-200 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setMobilePane('reader')}
              className={`px-2.5 py-1 rounded-md cursor-pointer ${
                mobilePane === 'reader' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500'
              }`}
            >
              المصحف
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('editor')}
              className={`px-2.5 py-1 rounded-md cursor-pointer ${
                mobilePane === 'editor' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500'
              }`}
            >
              التدبر
            </button>
          </div>

          {/* Desktop Swap Sides Button */}
          <button
            type="button"
            data-testid="quran-swap-panes-btn"
            onClick={() => updateReaderPrefs({ swapped: !readerPrefs.swapped })}
            title="تبديل موضع المصحف ومحرر التدبر"
            className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-stone-700 text-xs font-semibold transition-colors cursor-pointer"
          >
            <ArrowLeftRight size={13.5} />
            <span>تبديل الجهتين</span>
          </button>
        </div>
      </div>

      {/* Split Panes (Single DOM Instance for Reader & Editor across Desktop & Mobile) */}
      <div
        ref={splitContainerRef}
        className="flex flex-1 min-h-0 overflow-hidden"
      >
        <div
          style={isDesktop ? { width: `${splitRatio}%` } : undefined}
          className={
            isDesktop
              ? 'h-full min-w-0 overflow-hidden'
              : (readerPrefs.swapped ? mobilePane === 'editor' : mobilePane === 'reader')
                ? 'flex-1 h-full min-w-0 overflow-hidden'
                : 'hidden'
          }
        >
          {firstPane}
        </div>

        {isDesktop && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="تغيير عرض المصحف ومحرر التدبر"
            onMouseDown={(e) => {
              e.preventDefault();
              setIsDraggingSplit(true);
            }}
            className={`w-1.5 shrink-0 cursor-col-resize transition-colors flex items-center justify-center ${
              isDraggingSplit
                ? 'bg-amber-400/80'
                : 'bg-stone-200/80 hover:bg-amber-300/80'
            }`}
          >
            <span className="w-0.5 h-8 rounded-full bg-stone-400/70" />
          </div>
        )}

        <div
          className={
            isDesktop
              ? 'flex-1 h-full min-w-0 overflow-hidden'
              : (readerPrefs.swapped ? mobilePane === 'reader' : mobilePane === 'editor')
                ? 'flex-1 h-full min-w-0 overflow-hidden'
                : 'hidden'
          }
        >
          {secondPane}
        </div>
      </div>
    </div>
  );
};
