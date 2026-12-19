import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Combine,
  Download,
  Eye,
  EyeOff,
  FileAudio,
  FileVideo,
  FolderOpen,
  Headphones,
  Layers,
  Link2,
  ListMusic,
  Loader2,
  Minus,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Save,
  Scissors,
  Search,
  SkipBack,
  SkipForward,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { fileApi } from '../../services/fileApi';
import { hubApi } from '../../services/hubApi';
import {
  getCachedQuranDataset,
  getSurahAyatFromDataset,
  loadQuranDataset,
  normalizeQuranSearchText,
  QuranDataset,
  QuranSurahMeta,
  toArabicIndicDigits,
} from '../../utils/quranHelpers';
import {
  buildTilawaStreamUrl,
  computeSurahCoverageStats,
  detectMediaKindFromExt,
  formatTimeMMSS,
  getEffectiveClipRangeSec,
  getNextQueueStep,
  pickBestTrackForRange,
  sanitizeTilawaStore,
  TILAWA_COLOR_STYLES,
  TILAWA_HIFZ_STATUS_META,
  TILAWA_RECITATION_STYLE_META,
  TilawaClip,
  TilawaRecitationStyle,
  TilawaStitchPreset,
  TilawaStoreData,
  TilawaSurahHifzStatus,
  TilawaTrackIndex,
  normalizeRecitationStyle,
} from '../../utils/tilawaHelpers';
import type {
  TilawaClipDraft,
  TilawaModalSourceMode,
} from './TilawaClipModal';
const TilawaClipModal = lazy(() =>
  import('./TilawaClipModal').then((m) => ({ default: m.TilawaClipModal }))
);
const TilawaCloudModal = lazy(() =>
  import('./TilawaCloudModal').then((m) => ({ default: m.TilawaCloudModal }))
);
import { TilawaTimeline } from './TilawaTimeline';

const TILAWA_CACHE_KEY = 'aljami_tilawa_cache_v1';

type LeftNavMode = 'surahs' | 'reciters';
type SurahFilterMode = 'all' | 'with_clips' | 'in_progress';

const SURAH_HIFZ_STATUS_LABELS: Record<TilawaSurahHifzStatus, { label: string; cls: string }> = {
  not_started: {
    label: 'غير محدد',
    cls: 'bg-white text-stone-600 border-stone-300',
  },
  in_progress: {
    label: 'قيد الحفظ',
    cls: 'bg-amber-50 text-amber-800 border-amber-300',
  },
  memorized: {
    label: 'محفوظة',
    cls: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  },
};

const TRACK_BADGE_LABELS: Record<TilawaTrackIndex, string> = {
  0: 'م١',
  1: 'م٢',
  2: 'م٣',
};

function formatBytesCompact(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function loadCachedTilawa(): TilawaStoreData {
  try {
    const raw = window.localStorage.getItem(TILAWA_CACHE_KEY);
    if (raw) return sanitizeTilawaStore(JSON.parse(raw));
  } catch {
    // ignore storage read error
  }
  return sanitizeTilawaStore({});
}

export const TilawaWorkspace: React.FC = () => {
  // 1. Offline Quran dataset
  const [dataset, setDataset] = useState<QuranDataset | null>(() => getCachedQuranDataset());
  const [loadingDataset, setLoadingDataset] = useState<boolean>(() => !getCachedQuranDataset());
  const [datasetError, setDatasetError] = useState<string | null>(null);

  // 2. Persistent Tilawa metadata store (lives in aljami.db kv_store; audio files stay outside DB!)
  const [store, setStore] = useState<TilawaStoreData>(() => loadCachedTilawa());
  const [hydrated, setHydrated] = useState(false);
  const saveTimerRef = useRef<number | null>(null);
  const latestStoreRef = useRef<TilawaStoreData | null>(null);

  // 3. Environment & status
  const [ffmpegStatus, setFfmpegStatus] = useState<{
    available: boolean;
    path: string | null;
    audioDir: string;
    defaultBitrateKbps: number;
  }>({ available: false, path: null, audioDir: '', defaultBitrateKbps: 24 });
  const [toastMsg, setToastMsg] = useState<{ text: string; kind: 'ok' | 'err' } | null>(null);
  const [busyClipId, setBusyClipId] = useState<string | null>(null);
  const [busyStitchExport, setBusyStitchExport] = useState(false);
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [cloudConfigured, setCloudConfigured] = useState(false);
  const [cloudSyncedIds, setCloudSyncedIds] = useState<Set<string>>(new Set());
  const [uploadingCloudId, setUploadingCloudId] = useState<string | null>(null);
  const [busyCloudChain, setBusyCloudChain] = useState(false);

  // 4. Navigation & filters
  const [navMode, setNavMode] = useState<LeftNavMode>('surahs');
  const [surahFilter, setSurahFilter] = useState<SurahFilterMode>('all');
  const [navSearch, setNavSearch] = useState('');
  const [activeSurahNumber, setActiveSurahNumber] = useState<number>(() => store.activeSurahNumber || 4);
  const [selectedReciterFilter, setSelectedReciterFilter] = useState<string | null>(null);
  const [clipSortMode, setClipSortMode] = useState<'ayah' | 'newest' | 'plays'>('ayah');

  // 5. Selection & Modal state
  const [selectedClipIds, setSelectedClipIds] = useState<Set<string>>(new Set());
  const [modalOpen, setModalOpen] = useState(false);
  const [modalSourceMode, setModalSourceMode] = useState<TilawaModalSourceMode>('local');
  const [editingClip, setEditingClip] = useState<TilawaClip | null>(null);
  const [prefillRange, setPrefillRange] = useState<{ ayahStart: number; ayahEnd: number } | null>(null);
  const [prefillTrack, setPrefillTrack] = useState<TilawaTrackIndex | undefined>(undefined);
  const [prefillFile, setPrefillFile] = useState<{
    path: string;
    name: string;
    extension?: string;
    size?: number;
  } | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  // 6. Connected Chain ("السلسلة المتصلة") & Audio/Video Player Engine
  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [queueRepeats, setQueueRepeats] = useState<Record<string, number>>({});
  const [isChainCollapsed, setIsChainCollapsed] = useState<boolean>(false);
  const [activeQueueIndex, setActiveQueueIndex] = useState<number>(0);
  const [focusedClipId, setFocusedClipId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [shouldAutoPlayOnLoad, setShouldAutoPlayOnLoad] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [repeatEach, setRepeatEach] = useState<number>(1); // default repeat when single clip (1, 3, 5, 0 = ∞)
  const [currentRepeatIter, setCurrentRepeatIter] = useState<number>(1);
  const [loopQueue, setLoopQueue] = useState<boolean>(true); // Connected chains loop independently by default!
  const [showVideoFrame, setShowVideoFrame] = useState<boolean>(false);
  const [mediaDuration, setMediaDuration] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [mushafFontSize, setMushafFontSize] = useState<number>(22);
  const [showContextAyat, setShowContextAyat] = useState<boolean>(false);
  const [presetNameInput, setPresetNameInput] = useState('');
  const [showPresetForm, setShowPresetForm] = useState(false);

  const mediaElRef = useRef<HTMLVideoElement | null>(null);
  const loadedClipKeyRef = useRef<string | null>(null);
  const pendingSeekRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, kind: 'ok' | 'err' = 'ok') => {
    setToastMsg({ text, kind });
    window.setTimeout(() => {
      setToastMsg((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  // Load Quran offline pack
  useEffect(() => {
    let cancelled = false;
    if (dataset) {
      setLoadingDataset(false);
      return;
    }
    setLoadingDataset(true);
    loadQuranDataset()
      .then((ds) => {
        if (!cancelled) {
          setDataset(ds);
          setLoadingDataset(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDatasetError(err?.message || 'تعذر تحميل نص القرآن الكريم');
          setLoadingDataset(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [dataset]);

  // Load Tilawa metadata from SQLite kv_store + probe FFmpeg status
  useEffect(() => {
    let cancelled = false;
    Promise.all([hubApi.getTilawaData(), hubApi.getTilawaFfmpegStatus()])
      .then(([raw, ff]) => {
        if (cancelled) return;
        const clean = sanitizeTilawaStore(raw);
        setStore(clean);
        if (clean.activeSurahNumber) {
          setActiveSurahNumber(clean.activeSurahNumber);
        }
        try {
          window.localStorage.setItem(TILAWA_CACHE_KEY, JSON.stringify(clean));
        } catch {
          // ignore
        }
        setFfmpegStatus(ff);
        setHydrated(true);
      })
      .catch(() => {
        if (!cancelled) setHydrated(true);
      });
    hubApi
      .getTilawaCloudConfig()
      .then((cfg) => {
        if (cancelled) return;
        setCloudConfigured(Boolean(cfg.configured));
        if (cfg.configured) {
          void hubApi
            .listTilawaCloudItems()
            .then((res) => {
              if (!cancelled && Array.isArray(res.items)) {
                setCloudSyncedIds(new Set(res.items.map((x) => x.id)));
              }
            })
            .catch(() => undefined);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist store changes debounced to SQLite kv_store + local cache mirror
  const updateStore = useCallback((updater: (prev: TilawaStoreData) => TilawaStoreData) => {
    setStore((prev) => {
      const rawNext = updater(prev);
      const validIds = new Set(rawNext.clips.map((c) => c.id));
      const presetsNeedClean =
        rawNext.clips.length !== prev.clips.length &&
        rawNext.presets.some((p) => p.clipIds.some((id) => !validIds.has(id)));
      const next = presetsNeedClean
        ? {
            ...rawNext,
            presets: rawNext.presets
              .map((p) => {
                const clipIds = p.clipIds.filter((id) => validIds.has(id));
                if (clipIds.length === p.clipIds.length) return p;
                const nextRepeats = p.clipRepeats
                  ? Object.fromEntries(
                      Object.entries(p.clipRepeats).filter(([cid]) => validIds.has(cid))
                    )
                  : undefined;
                return {
                  ...p,
                  clipIds,
                  ...(nextRepeats && Object.keys(nextRepeats).length > 0
                    ? { clipRepeats: nextRepeats }
                    : { clipRepeats: undefined }),
                };
              })
              .filter((p) => p.clipIds.length > 0),
          }
        : rawNext;
      latestStoreRef.current = next;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        try {
          window.localStorage.setItem(TILAWA_CACHE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        void hubApi.saveTilawaData(next).catch(() => undefined);
      }, 300);
      return next;
    });
  }, []);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        if (latestStoreRef.current) {
          try {
            window.localStorage.setItem(TILAWA_CACHE_KEY, JSON.stringify(latestStoreRef.current));
          } catch {
            // ignore
          }
          void hubApi.saveTilawaData(latestStoreRef.current).catch(() => {});
        }
      }
    };
  }, []);

  // Derived maps & lookups
  const clipsById = useMemo(() => {
    const map = new Map<string, TilawaClip>();
    for (const c of store.clips) map.set(c.id, c);
    return map;
  }, [store.clips]);

  const surahMap = useMemo(() => {
    const map = new Map<number, QuranSurahMeta>();
    if (dataset) {
      for (const s of dataset.surahs) map.set(s.number, s);
    }
    return map;
  }, [dataset]);

  const clipsBySurah = useMemo(() => {
    const map = new Map<number, TilawaClip[]>();
    for (const c of store.clips) {
      const arr = map.get(c.surahNumber) || [];
      arr.push(c);
      map.set(c.surahNumber, arr);
    }
    return map;
  }, [store.clips]);

  const recitersDirectory = useMemo(() => {
    const map = new Map<string, { name: string; count: number; surahs: Set<number> }>();
    for (const c of store.clips) {
      const name = (c.reciter || 'قارئ غير محدد').trim();
      const entry = map.get(name) || { name, count: 0, surahs: new Set<number>() };
      entry.count++;
      entry.surahs.add(c.surahNumber);
      map.set(name, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [store.clips]);

  const activeSurahMeta = useMemo<QuranSurahMeta | null>(
    () => surahMap.get(activeSurahNumber) || null,
    [surahMap, activeSurahNumber]
  );

  // Filtered Surahs for Right Navigator
  const filteredSurahs = useMemo(() => {
    if (!dataset) return [];
    const normQ = normalizeQuranSearchText(navSearch);
    return dataset.surahs.filter((s) => {
      const sClips = clipsBySurah.get(s.number) || [];
      const hifz = store.surahMeta[s.number]?.hifzStatus || 'not_started';
      if (surahFilter === 'with_clips' && sClips.length === 0) return false;
      if (surahFilter === 'in_progress' && hifz !== 'in_progress') return false;
      if (!normQ) return true;
      const nName = normalizeQuranSearchText(s.namePlain || s.name);
      if (nName.includes(normQ) || String(s.number) === normQ) return true;
      return sClips.some((c) => normalizeQuranSearchText(c.reciter).includes(normQ));
    });
  }, [dataset, navSearch, surahFilter, clipsBySurah, store.surahMeta]);

  // Visible clips in Center Pane
  const displayedClips = useMemo(() => {
    let list =
      navMode === 'reciters' && selectedReciterFilter
        ? store.clips.filter((c) => (c.reciter || 'قارئ غير محدد').trim() === selectedReciterFilter)
        : clipsBySurah.get(activeSurahNumber) || [];

    list = [...list];
    if (clipSortMode === 'ayah') {
      list.sort((a, b) =>
        a.surahNumber !== b.surahNumber
          ? a.surahNumber - b.surahNumber
          : a.ayahStart - b.ayahStart || a.ayahEnd - b.ayahEnd
      );
    } else if (clipSortMode === 'newest') {
      list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    } else {
      list.sort((a, b) => (b.playCount || 0) - (a.playCount || 0));
    }
    return list;
  }, [navMode, selectedReciterFilter, store.clips, clipsBySurah, activeSurahNumber, clipSortMode]);

  const queueClips = useMemo(
    () => queueIds.map((id) => clipsById.get(id)).filter((c): c is TilawaClip => Boolean(c)),
    [queueIds, clipsById]
  );

  const queueOrderMap = useMemo(() => {
    const map = new Map<string, number>();
    queueClips.forEach((c, idx) => map.set(c.id, idx + 1));
    return map;
  }, [queueClips]);

  // Active playing/focused clip
  const activeClip = useMemo<TilawaClip | null>(() => {
    if (queueClips.length > 0 && activeQueueIndex >= 0 && activeQueueIndex < queueClips.length) {
      return queueClips[activeQueueIndex];
    }
    if (focusedClipId && clipsById.has(focusedClipId)) {
      return clipsById.get(focusedClipId) || null;
    }
    return displayedClips[0] || null;
  }, [queueClips, activeQueueIndex, focusedClipId, clipsById, displayedClips]);

  // Uthmani Ayat for active clip
  const activeClipAyat = useMemo(() => {
    if (!dataset || !activeClip) return { main: [], before: [], after: [], surahName: '' };
    const sMeta = surahMap.get(activeClip.surahNumber);
    const all = getSurahAyatFromDataset(dataset, activeClip.surahNumber);
    const main = all.filter((a) => a.ayah >= activeClip.ayahStart && a.ayah <= activeClip.ayahEnd);
    const before = showContextAyat
      ? all.filter((a) => a.ayah === activeClip.ayahStart - 1)
      : [];
    const after = showContextAyat
      ? all.filter((a) => a.ayah === activeClip.ayahEnd + 1)
      : [];
    return { main, before, after, surahName: sMeta?.name || '' };
  }, [dataset, activeClip, surahMap, showContextAyat]);

  // Playback Rate sync
  useEffect(() => {
    if (mediaElRef.current) {
      mediaElRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, activeClip?.id]);

  // Keep queue, selection, and queue index valid if clips are removed
  useEffect(() => {
    if (!hydrated) return;
    setQueueIds((prev) => {
      const filtered = prev.filter((id) => clipsById.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
    setSelectedClipIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (clipsById.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [hydrated, clipsById]);

  useEffect(() => {
    if (activeQueueIndex >= queueClips.length) {
      setActiveQueueIndex(Math.max(0, queueClips.length - 1));
    }
  }, [activeQueueIndex, queueClips.length]);

  // Load new media source cleanly whenever activeClip changes
  useEffect(() => {
    const el = mediaElRef.current;
    if (!el) {
      loadedClipKeyRef.current = null;
      return;
    }
    if (!activeClip) {
      el.pause();
      el.removeAttribute('src');
      el.load();
      pendingSeekRef.current = null;
      loadedClipKeyRef.current = null;
      setIsPlaying(false);
      setShouldAutoPlayOnLoad(false);
      setCurrentTime(0);
      setMediaDuration(0);
      return;
    }
    const key = `${activeClip.id}:${activeClip.filePath}`;
    if (loadedClipKeyRef.current === key) return;
    loadedClipKeyRef.current = key;

    const { startSec } = getEffectiveClipRangeSec(activeClip);
    pendingSeekRef.current = startSec;
    setCurrentTime(startSec);
    setMediaDuration(activeClip.durationSec || 0);

    el.src = buildTilawaStreamUrl(activeClip.filePath);
    el.playbackRate = playbackRate;
    el.load();
    if (shouldAutoPlayOnLoad) {
      void el.play().catch(() => setIsPlaying(false));
    }
  }, [activeClip, playbackRate, shouldAutoPlayOnLoad]);

  const incrementPlayCount = useCallback(
    (clipId: string) => {
      updateStore((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.id === clipId ? { ...c, playCount: (c.playCount || 0) + 1 } : c
        ),
      }));
    },
    [updateStore]
  );

  // Advance seamlessly inside Connected Chain (respecting per-clip repeat count & independent chain loop)
  const transitionNextInQueue = useCallback(() => {
    const el = mediaElRef.current;
    if (!activeClip) return;

    if (queueClips.length <= 1) {
      const singleTargetRepeat =
        queueClips.length === 1
          ? queueRepeats[activeClip.id] ?? repeatEach
          : repeatEach;
      const resolution = getNextQueueStep(1, 0, singleTargetRepeat, currentRepeatIter, loopQueue);
      if ((resolution.action === 'replay-same' || resolution.action === 'advance') && el) {
        const { startSec } = getEffectiveClipRangeSec(activeClip, mediaDuration || activeClip.durationSec);
        el.currentTime = startSec;
        setCurrentTime(startSec);
        setCurrentRepeatIter(resolution.nextIteration);
        setShouldAutoPlayOnLoad(true);
        setIsPlaying(true);
        void el.play().catch(() => {});
        return;
      }
      el?.pause();
      setIsPlaying(false);
      setShouldAutoPlayOnLoad(false);
      setCurrentRepeatIter(1);
      return;
    }

    const perClipRepeat = queueRepeats[activeClip.id] ?? 1;
    const res = getNextQueueStep(
      queueClips.length,
      activeQueueIndex,
      perClipRepeat,
      currentRepeatIter,
      loopQueue
    );

    if (res.action === 'replay-same' && el) {
      const { startSec } = getEffectiveClipRangeSec(activeClip, mediaDuration || activeClip.durationSec);
      el.currentTime = startSec;
      setCurrentTime(startSec);
      setCurrentRepeatIter(res.nextIteration);
      void el.play().catch(() => {});
      return;
    }

    if (res.action === 'advance') {
      const nextClip = queueClips[res.nextIndex];
      setCurrentRepeatIter(res.nextIteration);
      setActiveQueueIndex(res.nextIndex);
      if (nextClip) {
        setFocusedClipId(nextClip.id);
        incrementPlayCount(nextClip.id);
        if (nextClip.id === activeClip.id && el) {
          const { startSec } = getEffectiveClipRangeSec(nextClip, mediaDuration || nextClip.durationSec);
          el.currentTime = startSec;
          setCurrentTime(startSec);
          void el.play().catch(() => {});
        } else {
          setShouldAutoPlayOnLoad(true);
        }
      }
      return;
    }

    el?.pause();
    setIsPlaying(false);
    setShouldAutoPlayOnLoad(false);
    setCurrentRepeatIter(1);
  }, [
    activeClip,
    queueClips,
    queueRepeats,
    repeatEach,
    loopQueue,
    currentRepeatIter,
    activeQueueIndex,
    mediaDuration,
    incrementPlayCount,
  ]);

  const handlePlaySingleClip = useCallback(
    (clip: TilawaClip) => {
      setFocusedClipId(clip.id);
      const qIdx = queueClips.findIndex((c) => c.id === clip.id);
      if (qIdx !== -1) {
        setActiveQueueIndex(qIdx);
      } else {
        setQueueIds([clip.id]);
        setActiveQueueIndex(0);
      }
      setCurrentRepeatIter(1);
      setShouldAutoPlayOnLoad(true);
      incrementPlayCount(clip.id);
      if (activeClip?.id === clip.id && mediaElRef.current) {
        const { startSec } = getEffectiveClipRangeSec(clip, mediaDuration || clip.durationSec);
        if (mediaElRef.current.paused) {
          if (
            mediaElRef.current.currentTime < startSec ||
            (clip.trimEndSec && mediaElRef.current.currentTime >= clip.trimEndSec - 0.1)
          ) {
            mediaElRef.current.currentTime = startSec;
          }
          void mediaElRef.current.play().catch(() => {});
        } else {
          mediaElRef.current.pause();
        }
      }
    },
    [queueClips, activeClip, mediaDuration, incrementPlayCount]
  );

  const handleStartConnectedChain = useCallback(
    (clipsToJoin: TilawaClip[], startIndex = 0) => {
      if (clipsToJoin.length === 0) return;
      const ids = clipsToJoin.map((c) => c.id);
      const first = clipsToJoin[startIndex] || clipsToJoin[0];
      setQueueIds(ids);
      setActiveQueueIndex(startIndex);
      setFocusedClipId(first.id);
      setCurrentRepeatIter(1);
      setShouldAutoPlayOnLoad(true);
      setIsChainCollapsed(false);
      incrementPlayCount(first.id);
      if (activeClip?.id === first.id && mediaElRef.current) {
        const { startSec } = getEffectiveClipRangeSec(first, mediaDuration || first.durationSec);
        mediaElRef.current.currentTime = startSec;
        void mediaElRef.current.play().catch(() => {});
      }
    },
    [activeClip, mediaDuration, incrementPlayCount]
  );

  const handleToggleQueueClip = useCallback((clip: TilawaClip) => {
    setQueueIds((prev) => {
      if (prev.includes(clip.id)) {
        return prev.filter((id) => id !== clip.id);
      }
      return [...prev, clip.id];
    });
    setFocusedClipId((curr) => curr || clip.id);
    setIsChainCollapsed(false);
  }, []);

  const handleMoveClipTrack = useCallback(
    (clipId: string, targetTrack: TilawaTrackIndex) => {
      updateStore((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.id === clipId
            ? { ...c, trackIndex: targetTrack, updatedAt: new Date().toISOString() }
            : c
        ),
      }));
    },
    [updateStore]
  );

  const handleCycleClipStyle = useCallback(
    (clipId: string) => {
      const cycle: readonly TilawaRecitationStyle[] = ['', 'murattal', 'mujawwad', 'gold'];
      updateStore((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (c.id !== clipId) return c;
          const cur = normalizeRecitationStyle(c.recitationStyle);
          const next = cycle[(cycle.indexOf(cur) + 1) % cycle.length];
          return {
            ...c,
            ...(next ? { recitationStyle: next } : { recitationStyle: undefined }),
            updatedAt: new Date().toISOString(),
          };
        }),
      }));
    },
    [updateStore]
  );

  // Save new or edited clip (auto-placing overlaps onto free Audacity Track 0/1/2 cleanly)
  const handleSaveClipDraft = async (draft: TilawaClipDraft) => {
    setModalOpen(false);
    const now = new Date().toISOString();
    const clipId =
      draft.id || `clip_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    let finalPath = draft.filePath;
    let finalName = draft.fileName;
    let finalExt = draft.extension;
    let finalSize = draft.fileSize;
    let finalTrimStart = draft.trimStartSec ?? null;
    let finalTrimEnd = draft.trimEndSec ?? null;

    if (draft.compressToOpus) {
      setBusyClipId(clipId);
      try {
        const comp = await hubApi.compressTilawaClip({
          sourcePath: draft.filePath,
          bitrateKbps: draft.bitrateKbps || 24,
          trimStartSec: draft.trimStartSec,
          trimEndSec: draft.trimEndSec,
          clipId,
        });
        finalPath = comp.file.path;
        finalName = comp.file.name;
        finalExt = comp.file.extension;
        finalSize = comp.file.size;
        if (comp.appliedTrim) {
          finalTrimStart = null;
          finalTrimEnd = null;
        }
        showToast(
          `تم الحفظ والضغط إلى Opus ${comp.bitrateKbps}k (${formatBytesCompact(comp.originalSize)} ← ${formatBytesCompact(comp.compressedSize)})`,
          'ok'
        );
      } catch (err: any) {
        showToast(
          `تم حفظ المقطع بمساره الأصلي (تعذر الضغط: ${err?.message || 'خطأ'})`,
          'err'
        );
      } finally {
        setBusyClipId(null);
      }
    }

    const surahClips = store.clips.filter((c) => c.surahNumber === draft.surahNumber);
    const resolvedTrack = editingClip
      ? draft.trackIndex
      : pickBestTrackForRange(surahClips, draft.ayahStart, draft.ayahEnd, draft.trackIndex, clipId);

    const nextClip: TilawaClip = {
      id: clipId,
      surahNumber: draft.surahNumber,
      ayahStart: draft.ayahStart,
      ayahEnd: draft.ayahEnd,
      trackIndex: resolvedTrack,
      reciter: draft.reciter,
      title: draft.title,
      filePath: finalPath,
      fileName: finalName,
      extension: finalExt,
      mediaKind: detectMediaKindFromExt(finalExt || finalName),
      fileSize: finalSize,
      trimStartSec: finalTrimStart,
      trimEndSec: finalTrimEnd,
      durationSec: draft.durationSec ?? editingClip?.durationSec ?? null,
      color: draft.color,
      hifzStatus: draft.hifzStatus,
      ...(draft.recitationStyle ? { recitationStyle: draft.recitationStyle } : {}),
      playCount: editingClip?.playCount ?? 0,
      note: draft.note,
      tags: draft.tags,
      createdAt: editingClip?.createdAt || now,
      updatedAt: now,
    };

    updateStore((prev) => {
      const exists = prev.clips.some((c) => c.id === clipId);
      const clips = exists
        ? prev.clips.map((c) => (c.id === clipId ? nextClip : c))
        : [...prev.clips, nextClip];
      const recentReciters = Array.from(
        new Set([nextClip.reciter, ...prev.recentReciters].filter(Boolean))
      ).slice(0, 20);
      return {
        ...prev,
        clips,
        recentReciters,
        activeSurahNumber: nextClip.surahNumber,
        surahMeta: {
          ...prev.surahMeta,
          [nextClip.surahNumber]: {
            hifzStatus:
              prev.surahMeta[nextClip.surahNumber]?.hifzStatus &&
              prev.surahMeta[nextClip.surahNumber]?.hifzStatus !== 'not_started'
                ? prev.surahMeta[nextClip.surahNumber].hifzStatus
                : 'in_progress',
            lastPlayedAt: now,
          },
        },
      };
    });

    setActiveSurahNumber(nextClip.surahNumber);
    setFocusedClipId(nextClip.id);
    if (activeClip?.id === nextClip.id) {
      loadedClipKeyRef.current = null;
    }
    setEditingClip(null);
    setPrefillFile(null);
    setPrefillRange(null);
    setPrefillTrack(undefined);
  };

  // Compress existing heavy clip on demand to 24kbps Opus in Tilawa_Audio
  const handleCompressExistingClip = async (clip: TilawaClip) => {
    if (!ffmpegStatus.available || busyClipId) return;
    setBusyClipId(clip.id);
    try {
      const comp = await hubApi.compressTilawaClip({
        sourcePath: clip.filePath,
        bitrateKbps: 24,
        trimStartSec: clip.trimStartSec,
        trimEndSec: clip.trimEndSec,
        clipId: clip.id,
      });
      updateStore((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.id === clip.id
            ? {
                ...c,
                filePath: comp.file.path,
                fileName: comp.file.name,
                extension: comp.file.extension,
                mediaKind: 'audio',
                fileSize: comp.file.size,
                ...(comp.appliedTrim ? { trimStartSec: null, trimEndSec: null } : {}),
                updatedAt: new Date().toISOString(),
              }
            : c
        ),
      }));
      if (activeClip?.id === clip.id) loadedClipKeyRef.current = null;
      showToast(
        `تم ضغط التلاوة إلى Opus 24kbps: ${formatBytesCompact(comp.originalSize)} ← ${formatBytesCompact(comp.compressedSize)}`,
        'ok'
      );
    } catch (err: any) {
      showToast(err?.message || 'تعذر ضغط المقطع', 'err');
    } finally {
      setBusyClipId(null);
    }
  };

  // Export & Fuse active Connected Chain into a single Opus 24k file (including per-clip repeat!)
  const handleStitchQueueToSingleOpus = async () => {
    if (queueClips.length < 2 || busyStitchExport) return;
    setBusyStitchExport(true);
    try {
      const expandedSegments: Array<{
        filePath: string;
        trimStartSec: number | null;
        trimEndSec: number | null;
      }> = [];
      for (const c of queueClips) {
        const rep = Math.min(10, Math.max(1, queueRepeats[c.id] ?? 1));
        for (let i = 0; i < rep; i++) {
          expandedSegments.push({
            filePath: c.filePath,
            trimStartSec: c.trimStartSec ?? null,
            trimEndSec: c.trimEndSec ?? null,
          });
        }
      }
      const defaultName = `chain_s${activeSurahNumber}_${queueClips.length}clips`;
      const res = await hubApi.stitchTilawaClipsToOpus({
        name: defaultName,
        bitrateKbps: 24,
        segments: expandedSegments,
      });
      showToast(
        `تم دمج السلسلة (${queueClips.length} مقاطع) في ملف Opus 24kbps واحد (${formatBytesCompact(res.compressedSize)})`,
        'ok'
      );
      await fileApi.revealInExplorer(res.file.path).catch(() => undefined);
    } catch (err: any) {
      showToast(err?.message || 'تعذر دمج السلسلة في ملف واحد', 'err');
    } finally {
      setBusyStitchExport(false);
    }
  };

  const handleUploadClipToCloud = async (clip: TilawaClip) => {
    if (!cloudConfigured) {
      setCloudModalOpen(true);
      showToast('اضبط رابط السيرفر والتوكن السري أولاً للرفع للهاتف', 'err');
      return;
    }
    if (uploadingCloudId) return;
    setUploadingCloudId(clip.id);
    try {
      const sName = surahMap.get(clip.surahNumber)?.name || '';
      await hubApi.uploadTilawaClipToCloud({
        id: clip.id,
        surahNumber: clip.surahNumber,
        surahName: sName,
        ayahStart: clip.ayahStart,
        ayahEnd: clip.ayahEnd,
        reciter: clip.reciter,
        title: clip.title,
        note: clip.note,
        trackIndex: clip.trackIndex,
        hifzStatus: clip.hifzStatus,
        recitationStyle: normalizeRecitationStyle(clip.recitationStyle),
        color: clip.color,
        filePath: clip.filePath,
        trimStartSec: clip.trimStartSec ?? null,
        trimEndSec: clip.trimEndSec ?? null,
        bitrateKbps: 24,
      });
      setCloudSyncedIds((prev) => new Set(prev).add(clip.id));
      showToast(`تم رفع تلاوة ${clip.reciter || 'القارئ'} للهاتف بنجاح ✓`, 'ok');
    } catch (err: any) {
      showToast(err?.message || 'تعذر رفع المقطع للهاتف', 'err');
    } finally {
      setUploadingCloudId(null);
    }
  };

  const handleUploadChainToCloud = async () => {
    if (!cloudConfigured) {
      setCloudModalOpen(true);
      showToast('اضبط رابط السيرفر والتوكن السري أولاً للرفع للهاتف', 'err');
      return;
    }
    if (queueClips.length === 0 || busyCloudChain) return;
    setBusyCloudChain(true);
    try {
      const expandedSegments: Array<{
        filePath: string;
        trimStartSec: number | null;
        trimEndSec: number | null;
      }> = [];
      const summary: Array<{
        reciter: string;
        ayahStart: number;
        ayahEnd: number;
        surahName: string;
        repeat: number;
      }> = [];
      let minStart = Infinity;
      let maxEnd = 0;
      const reciterNames = new Set<string>();

      for (const c of queueClips) {
        const rep = Math.min(10, Math.max(1, queueRepeats[c.id] ?? 1));
        const sName = surahMap.get(c.surahNumber)?.name || '';
        minStart = Math.min(minStart, c.ayahStart);
        maxEnd = Math.max(maxEnd, c.ayahEnd);
        if (c.reciter) reciterNames.add(c.reciter);
        summary.push({
          reciter: c.reciter || 'قارئ',
          ayahStart: c.ayahStart,
          ayahEnd: c.ayahEnd,
          surahName: sName,
          repeat: rep,
        });
        for (let i = 0; i < rep; i++) {
          expandedSegments.push({
            filePath: c.filePath,
            trimStartSec: c.trimStartSec ?? null,
            trimEndSec: c.trimEndSec ?? null,
          });
        }
      }

      const firstClip = queueClips[0];
      const mainSurahNum = firstClip?.surahNumber || activeSurahNumber;
      const mainSurahName = surahMap.get(mainSurahNum)?.name || activeSurahMeta?.name || '';
      const combinedReciters = Array.from(reciterNames).join(' + ') || 'سلسلة قرّاء';
      const chainTitle = `سلسلة ${mainSurahName} (${queueClips.length} مقاطع)`;

      const chainStyles = new Set(
        queueClips
          .map((c) => normalizeRecitationStyle(c.recitationStyle))
          .filter(Boolean)
      );
      const chainStyle: TilawaRecitationStyle =
        chainStyles.size === 1 ? Array.from(chainStyles)[0] : '';

      const res = await hubApi.uploadTilawaChainToCloud({
        name: chainTitle,
        surahNumber: mainSurahNum,
        surahName: mainSurahName,
        ayahStart: Number.isFinite(minStart) ? minStart : 1,
        ayahEnd: Math.max(1, maxEnd),
        reciter: combinedReciters,
        recitationStyle: chainStyle,
        bitrateKbps: 24,
        segments: expandedSegments,
        segmentsSummary: summary,
      });
      if (res?.item?.id) {
        setCloudSyncedIds((prev) => new Set(prev).add(String(res.item.id)));
      }
      showToast(`تم دمج السلسلة ورفعها للهاتف بنجاح (${queueClips.length} مقاطع) ✓`, 'ok');
    } catch (err: any) {
      showToast(err?.message || 'تعذر دمج ورفع السلسلة للهاتف', 'err');
    } finally {
      setBusyCloudChain(false);
    }
  };

  // Drag & Drop local MP3/MP4 files directly into Tilawa
  const handleDropFiles = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;

    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const resolved = await fileApi
      .resolveDropped({
        fileName: file.name,
        fileSize: file.size,
        lastModifiedMs: file.lastModified,
      })
      .catch(() => ({ resolved: false as const, file: undefined }));

    if (resolved.resolved && resolved.file) {
      setEditingClip(null);
      setPrefillRange(null);
      setPrefillTrack(undefined);
      setPrefillFile({
        path: resolved.file.path,
        name: resolved.file.name,
        extension: resolved.file.extension || ext,
        size: resolved.file.size,
      });
      setModalOpen(true);
      return;
    }

    try {
      const browseRes = await fileApi.browse({
        title: `تأكيد مسار الملف: ${file.name}`,
        multiple: false,
        filterPreset: 'media',
        initialFileName: file.name,
      });
      if (!browseRes.cancelled && browseRes.files[0]) {
        const chosen = browseRes.files[0];
        setEditingClip(null);
        setPrefillRange(null);
        setPrefillTrack(undefined);
        setPrefillFile({
          path: chosen.path,
          name: chosen.name,
          extension: chosen.extension,
          size: chosen.size,
        });
        setModalOpen(true);
      }
    } catch (err: any) {
      showToast(err?.message || 'يرجى استخدام زر اختيار الملف لإضافة التلاوة', 'err');
    }
  };

  // 1-Click Live Trimmer helpers on active clip
  const setActiveClipTrim = (kind: 'start' | 'end' | 'clear') => {
    if (!activeClip) return;
    const nowPos = Number(currentTime.toFixed(1));
    updateStore((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => {
        if (c.id !== activeClip.id) return c;
        if (kind === 'clear') {
          return { ...c, trimStartSec: null, trimEndSec: null, updatedAt: new Date().toISOString() };
        }
        if (kind === 'start') {
          const validEnd =
            c.trimEndSec && c.trimEndSec > nowPos + 0.5 ? c.trimEndSec : null;
          return { ...c, trimStartSec: nowPos, trimEndSec: validEnd, updatedAt: new Date().toISOString() };
        }
        const startVal = c.trimStartSec ?? 0;
        if (nowPos <= startVal + 0.5) {
          showToast('وقت النهاية يجب أن يكون بعد وقت البداية', 'err');
          return c;
        }
        return { ...c, trimEndSec: nowPos, updatedAt: new Date().toISOString() };
      }),
    }));
  };

  // Save current Connected Chain (with per-clip repeats + independent loop flag) as Preset
  const handleSavePreset = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = presetNameInput.trim();
    if (!clean || queueClips.length === 0) return;
    const now = new Date().toISOString();
    const usedRepeats: Record<string, number> = {};
    for (const c of queueClips) {
      const r = queueRepeats[c.id];
      if (r && r > 1) usedRepeats[c.id] = r;
    }
    const newPreset: TilawaStitchPreset = {
      id: `preset_${Date.now()}`,
      name: clean,
      surahNumber: navMode === 'surahs' ? activeSurahNumber : null,
      clipIds: queueClips.map((c) => c.id),
      ...(Object.keys(usedRepeats).length > 0 ? { clipRepeats: usedRepeats } : {}),
      loopChain: loopQueue,
      createdAt: now,
      updatedAt: now,
    };
    updateStore((prev) => ({
      ...prev,
      presets: [newPreset, ...prev.presets],
    }));
    setPresetNameInput('');
    setShowPresetForm(false);
    showToast(`تم حفظ السلسلة «${clean}» (${queueClips.length} مقاطع)`, 'ok');
  };

  if (loadingDataset || (!dataset && !datasetError)) {
    return (
      <div
        dir="rtl"
        className="flex-1 h-full flex flex-col items-center justify-center bg-[#FAF8F4] text-stone-600 gap-3"
      >
        <Loader2 className="w-7 h-7 animate-spin text-amber-700" />
        <span className="text-sm font-semibold">جاري تحميل المصحف الشريف ومحطة التلاوة...</span>
      </div>
    );
  }

  if (datasetError || !dataset) {
    return (
      <div
        dir="rtl"
        className="flex-1 h-full flex flex-col items-center justify-center bg-[#FAF8F4] text-rose-700 p-6 gap-2"
      >
        <span className="text-sm font-bold">{datasetError || 'تعذر تحميل المصحف'}</span>
      </div>
    );
  }

  const activeSurahClips = clipsBySurah.get(activeSurahNumber) || [];
  const activeSurahStatus = store.surahMeta[activeSurahNumber]?.hifzStatus || 'not_started';
  const activeSurahCoverage = activeSurahMeta
    ? computeSurahCoverageStats(activeSurahClips, activeSurahMeta.ayahCount)
    : null;
  const activeTrimInfo = activeClip
    ? getEffectiveClipRangeSec(activeClip, mediaDuration || activeClip.durationSec)
    : { startSec: 0, endSec: null, trimmedDurationSec: null };
  const activeClipTargetRepeat =
    activeClip && queueClips.length > 1
      ? queueRepeats[activeClip.id] ?? 1
      : activeClip && queueClips.length === 1
        ? queueRepeats[activeClip.id] ?? repeatEach
        : repeatEach;

  const handleTogglePlayPause = useCallback(() => {
    const el = mediaElRef.current;
    if (!el || !activeClip) return;
    if (el.paused) {
      if (
        el.currentTime < activeTrimInfo.startSec ||
        (activeTrimInfo.endSec && el.currentTime >= activeTrimInfo.endSec - 0.1)
      ) {
        el.currentTime = activeTrimInfo.startSec;
      }
      setShouldAutoPlayOnLoad(true);
      void el.play().catch(() => {});
    } else {
      setShouldAutoPlayOnLoad(false);
      el.pause();
    }
  }, [activeClip, activeTrimInfo.startSec, activeTrimInfo.endSec]);

  const handlePrevClip = useCallback(() => {
    if (!activeClip) return;
    if (queueClips.length > 1 && activeQueueIndex > 0) {
      handleStartConnectedChain(queueClips, activeQueueIndex - 1);
    } else if (mediaElRef.current) {
      mediaElRef.current.currentTime = activeTrimInfo.startSec;
    }
  }, [activeClip, queueClips, activeQueueIndex, handleStartConnectedChain, activeTrimInfo.startSec]);

  const handleNextClip = useCallback(() => {
    if (!activeClip || queueClips.length <= 1) return;
    const nextIdx = activeQueueIndex + 1 < queueClips.length ? activeQueueIndex + 1 : 0;
    handleStartConnectedChain(queueClips, nextIdx);
  }, [activeClip, queueClips, activeQueueIndex, handleStartConnectedChain]);

  const taskbarActionsRef = useRef({
    toggle: handleTogglePlayPause,
    prev: handlePrevClip,
    next: handleNextClip,
  });
  taskbarActionsRef.current = {
    toggle: handleTogglePlayPause,
    prev: handlePrevClip,
    next: handleNextClip,
  };

  useEffect(() => {
    const w = window as Window & {
      __jamiTilawaControl?: (cmd: 'toggle' | 'prev' | 'next') => void;
    };
    w.__jamiTilawaControl = (cmd) => {
      if (cmd === 'prev') taskbarActionsRef.current.prev();
      else if (cmd === 'next') taskbarActionsRef.current.next();
      else taskbarActionsRef.current.toggle();
    };
    return () => {
      delete w.__jamiTilawaControl;
    };
  }, []);

  useEffect(() => {
    const title = activeClip
      ? `${activeClip.reciter || 'قارئ'} — ${activeClipAyat.surahName} (${activeClip.ayahStart}–${activeClip.ayahEnd})`
      : '';
    void hubApi.setTilawaPlayerState({
      hasClip: Boolean(activeClip),
      isPlaying: Boolean(activeClip && isPlaying),
      hasNext: Boolean(activeClip && queueClips.length > 1),
      title,
    });
  }, [activeClip, activeClipAyat.surahName, isPlaying, queueClips.length]);

  useEffect(() => {
    return () => {
      void hubApi.setTilawaPlayerState({
        hasClip: false,
        isPlaying: false,
        hasNext: false,
        title: '',
      });
    };
  }, []);

  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (!activeClip) {
      ms.metadata = null;
      ms.playbackState = 'none';
      return;
    }
    if (typeof MediaMetadata !== 'undefined') {
      ms.metadata = new MediaMetadata({
        title: `${activeClipAyat.surahName} (${activeClip.ayahStart}–${activeClip.ayahEnd})`,
        artist: activeClip.reciter || 'قارئ',
        album: 'جامع المسائل — تلاوة',
      });
    }
    ms.playbackState = isPlaying ? 'playing' : 'paused';
    const bind = (action: MediaSessionAction, fn: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, fn);
      } catch {
        // Unsupported action handler in current WebView build
      }
    };
    bind('play', () => {
      const el = mediaElRef.current;
      if (el && el.paused) taskbarActionsRef.current.toggle();
    });
    bind('pause', () => {
      const el = mediaElRef.current;
      if (el && !el.paused) taskbarActionsRef.current.toggle();
    });
    bind('previoustrack', () => taskbarActionsRef.current.prev());
    bind('nexttrack', queueClips.length > 1 ? () => taskbarActionsRef.current.next() : null);
    bind('seekbackward', (details) => {
      const el = mediaElRef.current;
      if (el) el.currentTime = Math.max(0, el.currentTime - (details.seekOffset || 5));
    });
    bind('seekforward', (details) => {
      const el = mediaElRef.current;
      if (el) {
        el.currentTime = Math.min(
          mediaDuration || 99999,
          el.currentTime + (details.seekOffset || 5)
        );
      }
    });
  }, [activeClip, activeClipAyat.surahName, isPlaying, queueClips.length, mediaDuration]);

  return (
    <div
      dir="rtl"
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragOver) setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsDragOver(false);
        }
      }}
      onDrop={(e) => void handleDropFiles(e)}
      className="flex-1 w-full h-full overflow-y-auto overflow-x-hidden bg-[#FAF8F4] text-stone-900 relative select-none flex flex-col"
    >
      {/* Drag Overlay */}
      {isDragOver && (
        <div className="absolute inset-0 z-40 bg-stone-900/65 backdrop-blur-[2px] flex items-center justify-center p-6 pointer-events-none">
          <div className="px-8 py-6 rounded-2xl bg-[#FAF8F4] border-2 border-dashed border-amber-600 text-center shadow-2xl space-y-2">
            <Upload className="w-9 h-9 text-amber-700 mx-auto" />
            <p className="text-base font-bold text-stone-900">
              أفلت ملف التلاوة هنا لإضافته للخط الزمني
            </p>
            <p className="text-xs text-stone-600">
              يمكنك ربطه مباشرة من مكانه أو ضغطه إلى Opus 24kbps خارج قاعدة البيانات
            </p>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toastMsg && (
        <div
          className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl shadow-lg border text-xs font-bold flex items-center gap-2 ${
            toastMsg.kind === 'err'
              ? 'bg-rose-50 border-rose-300 text-rose-900'
              : 'bg-stone-900 border-stone-700 text-white'
          }`}
        >
          <span>{toastMsg.text}</span>
          <button
            type="button"
            onClick={() => setToastMsg(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main 3-Pane Tilawa Workspace (full above-the-fold height, identical layout) */}
      <div className="w-full h-full shrink-0 flex overflow-hidden">
      {/* ================================================================ */}
      {/* 1. RIGHT PANE: SURAH & RECITER NAVIGATOR                         */}
      {/* ================================================================ */}
      <aside className="w-60 xl:w-64 shrink-0 h-full bg-[#F3EFE6] border-l border-[#DFD7C8] flex flex-col overflow-hidden">
        <div className="p-2.5 border-b border-[#DFD7C8] space-y-2">
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#E6DFD1] border border-[#D8CFC0]">
            <button
              type="button"
              onClick={() => setNavMode('surahs')}
              className={`h-7 rounded-md text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                navMode === 'surahs'
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 text-amber-700" />
              <span>السور</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setNavMode('reciters');
                if (!selectedReciterFilter && recitersDirectory[0]) {
                  setSelectedReciterFilter(recitersDirectory[0].name);
                }
              }}
              className={`h-7 rounded-md text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                navMode === 'reciters'
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <Users className="w-3.5 h-3.5 text-emerald-700" />
              <span>القرّاء ({recitersDirectory.length})</span>
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-stone-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={navSearch}
              onChange={(e) => setNavSearch(e.target.value)}
              placeholder={navMode === 'surahs' ? 'ابحث بسورة أو قارئ...' : 'ابحث عن قارئ...'}
              className="w-full h-8 pr-8 pl-2.5 rounded-lg bg-white border border-[#D4CBB9] text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/35"
            />
          </div>

          {navMode === 'surahs' && (
            <div className="flex items-center gap-1 text-[10.5px]">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'with_clips', label: `بها مقاطع (${clipsBySurah.size})` },
                  { id: 'in_progress', label: 'أحفظها' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setSurahFilter(f.id)}
                  className={`flex-1 py-1 px-1 rounded-md font-semibold border transition cursor-pointer whitespace-nowrap ${
                    surahFilter === f.id
                      ? 'bg-stone-900 text-white border-stone-900'
                      : 'bg-white/80 hover:bg-white text-stone-700 border-[#D8CFC0]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Scrollable List */}
        <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
          {navMode === 'surahs' ? (
            filteredSurahs.length === 0 ? (
              <p className="text-xs text-stone-500 text-center py-8">لا توجد سور مطابقة</p>
            ) : (
              filteredSurahs.map((s) => {
                const sClips = clipsBySurah.get(s.number) || [];
                const isSelected = activeSurahNumber === s.number;
                const sStatus = store.surahMeta[s.number]?.hifzStatus || 'not_started';
                const stats = sClips.length > 0 ? computeSurahCoverageStats(sClips, s.ayahCount) : null;

                return (
                  <button
                    key={s.number}
                    type="button"
                    onClick={() => {
                      setActiveSurahNumber(s.number);
                      updateStore((prev) => ({ ...prev, activeSurahNumber: s.number }));
                    }}
                    className={`w-full text-right px-2.5 py-2 rounded-lg border transition cursor-pointer space-y-1 ${
                      isSelected
                        ? 'bg-white border-amber-500 shadow-xs'
                        : 'bg-transparent hover:bg-white/75 border-transparent hover:border-[#DFD7C8]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-5 h-5 rounded text-[10.5px] font-bold flex items-center justify-center shrink-0 ${
                            isSelected
                              ? 'bg-amber-600 text-white'
                              : 'bg-[#E6DFD1] text-stone-700'
                          }`}
                        >
                          {s.number}
                        </span>
                        <span className="text-xs font-bold text-stone-900 truncate">
                          سورة {s.name}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {sStatus !== 'not_started' && (
                          <span
                            title={SURAH_HIFZ_STATUS_LABELS[sStatus].label}
                            className={`w-2 h-2 rounded-full ${
                              sStatus === 'memorized' ? 'bg-emerald-600' : 'bg-amber-500'
                            }`}
                          />
                        )}
                        {sClips.length > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                            {sClips.length}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-stone-500">
                      <span>{toArabicIndicDigits(s.ayahCount)} آية</span>
                      {stats && <span>{stats.coveragePct}%</span>}
                    </div>

                    {stats && (
                      <div className="h-1 rounded-full bg-stone-200 overflow-hidden">
                        <div
                          style={{ width: `${stats.coveragePct}%` }}
                          className="h-full bg-emerald-600 rounded-full"
                        />
                      </div>
                    )}
                  </button>
                );
              })
            )
          ) : recitersDirectory.length === 0 ? (
            <div className="text-center py-8 px-3 space-y-2">
              <Users className="w-7 h-7 text-stone-400 mx-auto" />
              <p className="text-xs text-stone-500">
                أضف مقاطع للسور أولاً ليظهر كل قارئ ومقاطعه المحفوظة هنا.
              </p>
            </div>
          ) : (
            recitersDirectory
              .filter(
                (r) =>
                  !navSearch.trim() ||
                  normalizeQuranSearchText(r.name).includes(normalizeQuranSearchText(navSearch))
              )
              .map((r) => {
                const isActive = selectedReciterFilter === r.name;
                return (
                  <button
                    key={r.name}
                    type="button"
                    onClick={() => setSelectedReciterFilter(r.name)}
                    className={`w-full text-right p-2 rounded-lg border transition cursor-pointer flex items-center justify-between gap-2 ${
                      isActive
                        ? 'bg-white border-emerald-600 shadow-xs'
                        : 'bg-transparent hover:bg-white/75 border-transparent hover:border-[#DFD7C8]'
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-stone-900 block truncate">
                        {r.name}
                      </span>
                      <span className="text-[10.5px] text-stone-500">
                        في {r.surahs.size} {r.surahs.size === 1 ? 'سورة' : 'سور'}
                      </span>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold shrink-0">
                      {r.count}
                    </span>
                  </button>
                );
              })
          )}
        </div>

        <div className="px-3 py-2 border-t border-[#DFD7C8] bg-[#ECE6DA] text-[10.5px] text-stone-600 flex items-center justify-between gap-2">
          <span className="truncate">
            {ffmpegStatus.available ? 'Opus 24k متاح (خارج القاعدة)' : 'ربط مباشر خارج القاعدة'}
          </span>
          <span className="font-bold text-stone-800">{store.clips.length} مقطع</span>
        </div>
      </aside>

      {/* ================================================================ */}
      {/* 2. CENTER PANE: 3-TRACK AUDACITY TIMELINE & CLIPS LIBRARY        */}
      {/* ================================================================ */}
      <main className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-[#FAF8F4]">
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {/* Calm Header Banner */}
          <div className="pb-2.5 border-b border-[#E3DDD0] flex flex-wrap items-center justify-between gap-3">
            <div>
              {navMode === 'reciters' && selectedReciterFilter ? (
                <>
                  <div className="flex items-center gap-2">
                    <h1 className="text-base font-extrabold text-stone-900">
                      تلاوات القارئ: {selectedReciterFilter}
                    </h1>
                    <button
                      type="button"
                      onClick={() => setNavMode('surahs')}
                      className="text-xs text-amber-800 hover:underline font-semibold cursor-pointer"
                    >
                      العودة للخط الزمني للسور
                    </button>
                  </div>
                  <p className="text-[11.5px] text-stone-500 mt-0.5">
                    جميع المقاطع المحفوظة لهذا القارئ ({displayedClips.length})
                  </p>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-lg font-extrabold text-stone-900">
                      سورة {activeSurahMeta?.name}
                    </h1>
                    <span className="px-2 py-0.5 rounded-md bg-[#EFE9DC] border border-[#DCD2C0] text-[11px] font-semibold text-stone-700">
                      {activeSurahMeta?.revelationType === 'meccan' ? 'مكية' : 'مدنية'} •{' '}
                      {toArabicIndicDigits(activeSurahMeta?.ayahCount || 0)} آية
                    </span>
                    <select
                      value={activeSurahStatus}
                      onChange={(e) => {
                        const status = e.target.value as TilawaSurahHifzStatus;
                        updateStore((prev) => ({
                          ...prev,
                          surahMeta: {
                            ...prev.surahMeta,
                            [activeSurahNumber]: {
                              ...prev.surahMeta[activeSurahNumber],
                              hifzStatus: status,
                            },
                          },
                        }));
                      }}
                      className={`h-6 px-2 rounded-md border text-[11px] font-bold cursor-pointer ${
                        SURAH_HIFZ_STATUS_LABELS[activeSurahStatus].cls
                      }`}
                    >
                      <option value="not_started">حالة السورة: غير محدد</option>
                      <option value="in_progress">حالة السورة: قيد الحفظ</option>
                      <option value="memorized">حالة السورة: محفوظة ✓</option>
                    </select>
                  </div>
                  {activeSurahCoverage && (
                    <p className="text-[11.5px] text-stone-500 mt-0.5">
                      مغطّى {activeSurahCoverage.coveredAyatCount} من {activeSurahCoverage.totalAyat} آية
                      ({activeSurahCoverage.coveragePct}%)
                      {!hydrated ? ' • جاري التحميل...' : ''}
                    </p>
                  )}
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {queueClips.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleStartConnectedChain(queueClips, 0)}
                  className="h-8 px-3 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5 text-amber-700" />
                  <span>تشغيل السلسلة ({queueClips.length})</span>
                </button>
              )}
              {displayedClips.length > 1 && (
                <button
                  type="button"
                  onClick={() => handleStartConnectedChain(displayedClips, 0)}
                  className="h-8 px-3 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-stone-800 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>تشغيل الكل ({displayedClips.length})</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setCloudModalOpen(true)}
                title="إعدادات مزامنة الصوتيات مع تطبيق الهاتف"
                className={`h-8 px-2.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                  cloudConfigured
                    ? 'bg-sky-50 hover:bg-sky-100 border-sky-300 text-sky-900'
                    : 'bg-white hover:bg-stone-100 border-stone-300 text-stone-700'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5 text-sky-700" />
                <span>مزامنة الهاتف</span>
                {cloudConfigured && <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingClip(null);
                  setPrefillRange(null);
                  setPrefillTrack(undefined);
                  setPrefillFile(null);
                  setModalSourceMode('ayah_download');
                  setModalOpen(true);
                }}
                title="تنزيل آيات محددة لشيخ أو مقطع يوتيوب / Shorts بضغط Opus"
                className="h-8 px-3 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-emerald-700" />
                <span>تنزيل آيات / يوتيوب</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingClip(null);
                  setPrefillRange(null);
                  setPrefillTrack(undefined);
                  setPrefillFile(null);
                  setModalSourceMode('local');
                  setModalOpen(true);
                }}
                className="h-8 px-3.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة مقطع</span>
              </button>
            </div>
          </div>

          {/* Audacity-style 3-Track Multi-Timeline */}
          {navMode === 'surahs' && activeSurahMeta && (
            <TilawaTimeline
              surahName={activeSurahMeta.name}
              totalAyat={activeSurahMeta.ayahCount}
              clips={activeSurahClips}
              activeClipId={activeClip?.id || null}
              queueIds={queueIds}
              isPlaying={isPlaying}
              onSelectClip={(clip) => {
                setFocusedClipId(clip.id);
                const idx = queueClips.findIndex((c) => c.id === clip.id);
                if (idx !== -1) setActiveQueueIndex(idx);
              }}
              onPlayClip={handlePlaySingleClip}
              onToggleQueue={handleToggleQueueClip}
              onMoveClipTrack={handleMoveClipTrack}
              onAddAtGap={(start, end, trackIdx) => {
                setEditingClip(null);
                setPrefillFile(null);
                setPrefillTrack(trackIdx);
                setPrefillRange({ ayahStart: start, ayahEnd: end });
                setModalSourceMode('local');
                setModalOpen(true);
              }}
            />
          )}

          {/* Batch Stitch & Sort Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-stone-800">
                المقاطع المحفوظة ({displayedClips.length})
              </span>

              {selectedClipIds.size > 0 && (
                <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-300">
                  <span className="text-[11px] font-bold text-amber-900">
                    تم تحديد {selectedClipIds.size}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const picked = displayedClips.filter((c) => selectedClipIds.has(c.id));
                      if (picked.length > 0) {
                        handleStartConnectedChain(picked, 0);
                        setSelectedClipIds(new Set());
                      }
                    }}
                    className="px-2 py-0.5 rounded bg-stone-900 hover:bg-stone-800 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Link2 className="w-3 h-3" />
                    <span>ربط وتشغيل المحددة وحدها</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const picked = displayedClips.filter((c) => selectedClipIds.has(c.id));
                      setQueueIds((prev) => [
                        ...prev,
                        ...picked.map((c) => c.id).filter((id) => !prev.includes(id)),
                      ]);
                      setSelectedClipIds(new Set());
                    }}
                    className="px-2 py-0.5 rounded bg-white hover:bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-bold cursor-pointer"
                  >
                    + إضافة للسلسلة
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedClipIds(new Set())}
                    className="text-stone-500 hover:text-stone-900 cursor-pointer"
                    title="إلغاء التحديد"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              {displayedClips.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedClipIds.size === displayedClips.length) {
                      setSelectedClipIds(new Set());
                    } else {
                      setSelectedClipIds(new Set(displayedClips.map((c) => c.id)));
                    }
                  }}
                  className="h-7 px-2.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-[11px] font-semibold text-stone-700 cursor-pointer"
                >
                  {selectedClipIds.size === displayedClips.length ? 'إلغاء التحديد' : 'تحديد للربط'}
                </button>
              )}
              <select
                value={clipSortMode}
                onChange={(e) => setClipSortMode(e.target.value as 'ayah' | 'newest' | 'plays')}
                className="h-7 px-2 rounded-lg bg-white border border-stone-300 text-[11px] font-semibold text-stone-700 cursor-pointer"
              >
                <option value="ayah">ترتيب: الآيات</option>
                <option value="newest">ترتيب: الأحدث</option>
                <option value="plays">ترتيب: الأكثر سماعاً</option>
              </select>
            </div>
          </div>

          {/* Clips List */}
          {displayedClips.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#D6CEC0] bg-[#F5F1E8] p-8 text-center space-y-2.5">
              <Headphones className="w-9 h-9 text-stone-500 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-stone-800">
                  احفظ هنا المقاطع المختارة لسورة {activeSurahMeta?.name}
                </p>
                <p className="text-xs text-stone-600 max-w-md mx-auto leading-relaxed">
                  أضف مقاطع لقرّاء مختلفين حتى لو تداخلت آياتهم على ٣ مسارات مستقلة، ثم اربط أي مجموعة منها في سلسلة متصلة بتكرار مستقل لكل مقطع.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingClip(null);
                  setPrefillFile(null);
                  setPrefillRange(null);
                  setPrefillTrack(undefined);
                  setModalOpen(true);
                }}
                className="h-8 px-4 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة أول مقطع</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {displayedClips.map((clip) => {
                const palette = TILAWA_COLOR_STYLES[clip.color] || TILAWA_COLOR_STYLES.emerald;
                const statusMeta = TILAWA_HIFZ_STATUS_META[clip.hifzStatus];
                const clipStyle = normalizeRecitationStyle(clip.recitationStyle);
                const styleMeta = clipStyle ? TILAWA_RECITATION_STYLE_META[clipStyle] : null;
                const isSelected = clip.id === activeClip?.id;
                const isChecked = selectedClipIds.has(clip.id);
                const chainOrder = queueOrderMap.get(clip.id);
                const sName = surahMap.get(clip.surahNumber)?.name || `${clip.surahNumber}`;
                const { startSec, endSec } = getEffectiveClipRangeSec(clip, clip.durationSec);
                const hasTrim = startSec > 0 || endSec !== null;
                const isBusy = busyClipId === clip.id;
                const clipTrack: TilawaTrackIndex =
                  clip.trackIndex === 1 || clip.trackIndex === 2 ? clip.trackIndex : 0;

                return (
                  <div
                    key={clip.id}
                    onClick={() => setFocusedClipId(clip.id)}
                    className={`rounded-xl border px-3 py-2.5 transition cursor-pointer ${
                      isSelected
                        ? 'bg-white border-stone-900 shadow-xs'
                        : 'bg-white/80 hover:bg-white border-[#DDD4C4]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      {/* Multi-select Checkbox */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedClipIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(clip.id)) next.delete(clip.id);
                            else next.add(clip.id);
                            return next;
                          });
                        }}
                        aria-label="تحديد المقطع"
                        className="text-stone-400 hover:text-stone-900 cursor-pointer shrink-0"
                      >
                        {isChecked ? (
                          <CheckSquare className="w-4 h-4 text-amber-700" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>

                      {/* Clickable Track Pill (م١ / م٢ / م٣) */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const nextTrack = (((clipTrack + 1) % 3) as TilawaTrackIndex);
                          handleMoveClipTrack(clip.id, nextTrack);
                        }}
                        title="انقر لنقل المقطع بين مسار ١ و٢ و٣"
                        className="h-6 px-1.5 rounded-md bg-[#F2ECE0] hover:bg-[#E7DEC9] border border-[#D8CEBC] text-[10.5px] font-bold text-stone-700 shrink-0 cursor-pointer"
                      >
                        {TRACK_BADGE_LABELS[clipTrack]}
                      </button>

                      {/* Main Card Info */}
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-bold ${palette.badgeBg} ${palette.badgeText}`}
                          >
                            <span className={`w-2 h-2 rounded-full ${palette.dot}`} />
                            <span>{clip.reciter || 'قارئ غير محدد'}</span>
                          </span>

                          <span className="px-2 py-0.5 rounded-md bg-[#EFEAE0] border border-[#DCD4C5] text-stone-900 text-[11px] font-bold">
                            {navMode === 'reciters' ? `${sName}: ` : ''}
                            {clip.ayahStart === clip.ayahEnd
                              ? `الآية ${toArabicIndicDigits(clip.ayahStart)}`
                              : `الآيات ${toArabicIndicDigits(clip.ayahStart)} – ${toArabicIndicDigits(clip.ayahEnd)}`}
                          </span>

                          <span
                            className={`px-1.5 py-0.5 rounded-md border text-[10.5px] font-semibold ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.label}
                          </span>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCycleClipStyle(clip.id);
                            }}
                            title="انقر لتبديل التصنيف: غير محدد / مرتل / مجود / ذهبية"
                            className={`px-1.5 py-0.5 rounded-md border text-[10.5px] font-bold transition cursor-pointer ${
                              styleMeta
                                ? styleMeta.badgeClass
                                : 'bg-stone-50 hover:bg-amber-50 border-dashed border-stone-300 text-stone-500'
                            }`}
                          >
                            {styleMeta ? styleMeta.label : '+ مرتل/مجود/ذهبية'}
                          </button>

                          {clip.extension === 'opus' ? (
                            <span className="px-1.5 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-semibold">
                              Opus {formatBytesCompact(clip.fileSize)}
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded-md bg-stone-100 border border-stone-200 text-stone-600 text-[10px] font-semibold inline-flex items-center gap-1">
                              {clip.mediaKind === 'video' ? (
                                <FileVideo className="w-3 h-3" />
                              ) : (
                                <FileAudio className="w-3 h-3" />
                              )}
                              <span>{(clip.extension || 'media').toUpperCase()}</span>
                              {clip.fileSize ? <span>• {formatBytesCompact(clip.fileSize)}</span> : null}
                            </span>
                          )}

                          {hasTrim && (
                            <span className="px-1.5 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-mono inline-flex items-center gap-1">
                              <Scissors className="w-2.5 h-2.5" />
                              {formatTimeMMSS(startSec)}–{endSec ? formatTimeMMSS(endSec) : 'النهاية'}
                            </span>
                          )}
                        </div>

                        {(clip.title || clip.note) && (
                          <p className="text-[11.5px] text-stone-700 truncate">
                            {clip.title ? <strong className="ml-1.5">{clip.title}</strong> : null}
                            {clip.note ? <span className="text-stone-500">{clip.note}</span> : null}
                          </p>
                        )}
                      </div>

                      {/* Quiet Action Controls */}
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handlePlaySingleClip(clip);
                          }}
                          className={`h-7 px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer ${
                            isSelected && isPlaying
                              ? 'bg-amber-600 text-white'
                              : 'bg-stone-900 hover:bg-stone-800 text-white'
                          }`}
                        >
                          {isSelected && isPlaying ? (
                            <Pause className="w-3 h-3" />
                          ) : (
                            <Play className="w-3 h-3 fill-current" />
                          )}
                          <span>{isSelected && isPlaying ? 'إيقاف' : 'تشغيل'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleQueueClip(clip);
                          }}
                          title={
                            chainOrder !== undefined
                              ? `مرتبط برقم ${chainOrder} في السلسلة (انقر للفصل)`
                              : 'ربط في السلسلة المتصلة'
                          }
                          className={`h-7 px-2 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer ${
                            chainOrder !== undefined
                              ? 'bg-amber-100 border-amber-400 text-amber-950'
                              : 'bg-white hover:bg-stone-100 border-stone-300 text-stone-700'
                          }`}
                        >
                          <Link2 className="w-3 h-3" />
                          <span>
                            {chainOrder !== undefined ? `#${toArabicIndicDigits(chainOrder)}` : 'ربط'}
                          </span>
                        </button>

                        {ffmpegStatus.available && clip.extension !== 'opus' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleCompressExistingClip(clip);
                            }}
                            title="ضغط إلى Opus 24kbps"
                            className="h-7 px-2 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-800 text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Wand2 className="w-3 h-3" />
                            )}
                            <span>24k</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={uploadingCloudId === clip.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleUploadClipToCloud(clip);
                          }}
                          title={
                            cloudSyncedIds.has(clip.id)
                              ? 'مرفوع للهاتف (انقر لإعادة الرفع)'
                              : 'رفع المقطع إلى سيرفر الهاتف'
                          }
                          className={`h-7 px-2 rounded-lg border text-[10.5px] font-bold inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-50 ${
                            cloudSyncedIds.has(clip.id)
                              ? 'bg-sky-50 border-sky-300 text-sky-800 hover:bg-sky-100'
                              : 'bg-white hover:bg-sky-50 border-stone-300 text-stone-700'
                          }`}
                        >
                          {uploadingCloudId === clip.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : cloudSyncedIds.has(clip.id) ? (
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <CloudUpload className="w-3 h-3 text-sky-700" />
                          )}
                          <span>{cloudSyncedIds.has(clip.id) ? 'بالهاتف' : 'للهاتف'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingClip(clip);
                            setPrefillFile(null);
                            setPrefillRange(null);
                            setPrefillTrack(clip.trackIndex);
                            setModalOpen(true);
                          }}
                          title="تعديل"
                          className="h-7 w-7 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-stone-600 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void fileApi.revealInExplorer(clip.filePath).catch((err) => {
                              showToast(err?.message || 'الملف غير موجود في مساره', 'err');
                            });
                          }}
                          title="إظهار الملف"
                          className="h-7 w-7 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-stone-600 inline-flex items-center justify-center cursor-pointer"
                        >
                          <FolderOpen className="w-3 h-3" />
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            updateStore((prev) => ({
                              ...prev,
                              clips: prev.clips.filter((c) => c.id !== clip.id),
                            }));
                            setQueueIds((prev) => prev.filter((id) => id !== clip.id));
                            setSelectedClipIds((prev) => {
                              const next = new Set(prev);
                              next.delete(clip.id);
                              return next;
                            });
                          }}
                          title="حذف المرجع من تلاوة"
                          className="h-7 w-7 rounded-lg bg-white hover:bg-rose-50 border border-stone-300 hover:border-rose-300 text-stone-500 hover:text-rose-700 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* ================================================================ */}
      {/* 3. LEFT PANE: CONNECTED CHAIN + WIDE MUSHAF + STUDIO DECK        */}
      {/* ================================================================ */}
      <aside className="w-[410px] xl:w-[470px] shrink-0 h-full bg-[#F3EFE6] border-r border-[#DFD7C8] flex flex-col overflow-hidden">
        {/* A. Connected Clips Chain Builder (Independent Group + Per-Clip Repeat) */}
        <div className="border-b border-[#DFD7C8] bg-[#EFE9DC] flex flex-col">
          <div className="px-3.5 py-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setIsChainCollapsed((v) => !v)}
              className="flex items-center gap-1.5 min-w-0 cursor-pointer"
            >
              <ListMusic className="w-4 h-4 text-amber-700 shrink-0" />
              <span className="text-xs font-extrabold text-stone-900 truncate">
                السلسلة المتصلة ({queueClips.length})
              </span>
              {isChainCollapsed ? (
                <ChevronDown className="w-3.5 h-3.5 text-stone-500" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5 text-stone-500" />
              )}
            </button>

            <div className="flex items-center gap-1">
              {queueClips.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowPresetForm((v) => !v)}
                    title="حفظ هذه السلسلة للرجوع إليها"
                    className="h-6 px-2 rounded-md bg-white hover:bg-amber-50 border border-stone-300 text-[10.5px] font-bold text-stone-700 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Save className="w-3 h-3 text-amber-700" />
                    <span>حفظ</span>
                  </button>
                  {ffmpegStatus.available && queueClips.length >= 2 && (
                    <button
                      type="button"
                      disabled={busyStitchExport}
                      onClick={() => void handleStitchQueueToSingleOpus()}
                      title="دمج السلسلة في ملف Opus 24kbps واحد"
                      className="h-6 px-2 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      {busyStitchExport ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Combine className="w-3 h-3" />
                      )}
                      <span>دمج Opus</span>
                    </button>
                  )}
                  {ffmpegStatus.available && queueClips.length >= 1 && (
                    <button
                      type="button"
                      disabled={busyCloudChain}
                      onClick={() => void handleUploadChainToCloud()}
                      title="دمج هذه السلسلة ورفعها مباشرةً لتطبيق الهاتف"
                      className="h-6 px-2 rounded-md bg-sky-700 hover:bg-sky-800 text-white text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      {busyCloudChain ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <CloudUpload className="w-3 h-3" />
                      )}
                      <span>{queueClips.length >= 2 ? 'رفع مدمجة' : 'رفع للهاتف'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setQueueIds([]);
                      setActiveQueueIndex(0);
                    }}
                    title="تفريغ السلسلة"
                    className="h-6 w-6 rounded-md bg-white hover:bg-rose-50 border border-stone-300 text-stone-500 hover:text-rose-700 inline-flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </>
              )}
            </div>
          </div>

          {!isChainCollapsed && (
            <>
              {showPresetForm && (
                <form
                  onSubmit={handleSavePreset}
                  className="px-3 py-1.5 bg-white border-t border-[#DFD7C8] flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={presetNameInput}
                    onChange={(e) => setPresetNameInput(e.target.value)}
                    placeholder="اسم السلسلة (مثال: الورد اليومي - 3 مقاطع)"
                    className="flex-1 h-7 px-2.5 rounded-md bg-[#FAF8F4] border border-stone-300 text-xs"
                  />
                  <button
                    type="submit"
                    className="h-7 px-3 rounded-md bg-stone-900 text-white text-[11px] font-bold cursor-pointer"
                  >
                    حفظ
                  </button>
                </form>
              )}

              {/* Saved Connected Chains Presets */}
              {store.presets.length > 0 && (
                <div className="px-3 py-1.5 border-t border-[#E3DCCD] bg-[#F6F2EA] flex items-center gap-1.5 overflow-x-auto">
                  <Layers className="w-3 h-3 text-stone-500 shrink-0" />
                  {store.presets.map((preset) => (
                    <div
                      key={preset.id}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-stone-300 text-[10.5px] font-bold text-stone-800 shrink-0"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const resolved = preset.clipIds
                            .map((id) => clipsById.get(id))
                            .filter((c): c is TilawaClip => Boolean(c));
                          if (resolved.length > 0) {
                            setQueueRepeats(preset.clipRepeats || {});
                            if (typeof preset.loopChain === 'boolean') {
                              setLoopQueue(preset.loopChain);
                            }
                            handleStartConnectedChain(resolved, 0);
                          }
                        }}
                        className="hover:text-amber-800 cursor-pointer"
                      >
                        ▶ {preset.name} ({preset.clipIds.length})
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateStore((prev) => ({
                            ...prev,
                            presets: prev.presets.filter((p) => p.id !== preset.id),
                          }))
                        }
                        className="text-stone-400 hover:text-rose-700 cursor-pointer"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Connected Items List with Individual Repeat Selector */}
              <div className="max-h-36 overflow-y-auto px-2 pb-2 pt-1 space-y-1 border-t border-[#E3DCCD]">
                {queueClips.length === 0 ? (
                  <p className="text-[11px] text-stone-500 text-center py-2 px-2">
                    اضغط «ربط» على أي مقاطع تريد سماعها متصلة معاً (مثلاً ٣ من أصل ٥) لتشغيلها وتكرارها مستقلة.
                  </p>
                ) : (
                  queueClips.map((qClip, idx) => {
                    const isCurrent = idx === activeQueueIndex && qClip.id === activeClip?.id;
                    const sName = surahMap.get(qClip.surahNumber)?.name || '';
                    const pal = TILAWA_COLOR_STYLES[qClip.color] || TILAWA_COLOR_STYLES.emerald;
                    const perRep = queueRepeats[qClip.id] ?? 1;

                    return (
                      <div
                        key={qClip.id}
                        onClick={() => handleStartConnectedChain(queueClips, idx)}
                        className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg border text-[11px] transition cursor-pointer ${
                          isCurrent
                            ? 'bg-white border-stone-900 shadow-xs font-bold'
                            : 'bg-white/75 hover:bg-white border-[#DDD4C4]'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${pal.dot}`} />
                          <span className="truncate text-stone-900">
                            {toArabicIndicDigits(idx + 1)}. {qClip.reciter || 'قارئ'} — {sName} ({qClip.ayahStart}–{qClip.ayahEnd})
                          </span>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const nextRep = perRep === 1 ? 2 : perRep === 2 ? 3 : perRep === 3 ? 5 : 1;
                              setQueueRepeats((prev) => ({ ...prev, [qClip.id]: nextRep }));
                            }}
                            title="عدد مرات تكرار هذا المقطع داخل السلسلة"
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border cursor-pointer ${
                              perRep > 1
                                ? 'bg-amber-100 border-amber-300 text-amber-900'
                                : 'bg-stone-100 border-stone-200 text-stone-600'
                            }`}
                          >
                            {perRep}×
                          </button>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (idx === 0) return;
                              setQueueIds((prev) => {
                                const next = [...prev];
                                [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                                return next;
                              });
                              if (activeQueueIndex === idx) setActiveQueueIndex(idx - 1);
                              else if (activeQueueIndex === idx - 1) setActiveQueueIndex(idx);
                            }}
                            className="p-0.5 rounded hover:bg-stone-100 text-stone-500 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === queueClips.length - 1}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (idx === queueClips.length - 1) return;
                              setQueueIds((prev) => {
                                const next = [...prev];
                                [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                                return next;
                              });
                              if (activeQueueIndex === idx) setActiveQueueIndex(idx + 1);
                              else if (activeQueueIndex === idx + 1) setActiveQueueIndex(idx);
                            }}
                            className="p-0.5 rounded hover:bg-stone-100 text-stone-500 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setQueueIds((prev) => prev.filter((id) => id !== qClip.id));
                              if (activeQueueIndex > idx) {
                                setActiveQueueIndex((i) => Math.max(0, i - 1));
                              } else if (activeQueueIndex === idx) {
                                setActiveQueueIndex((i) => Math.min(i, Math.max(0, queueClips.length - 2)));
                              }
                            }}
                            className="p-0.5 rounded hover:bg-rose-50 text-stone-400 hover:text-rose-700 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>

        {/* B. Live Synced Uthmani Mushaf Preview */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#FAF8F4]">
          <div className="px-3.5 py-2 border-b border-[#E4DDD0] bg-[#F5F1E8] flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-stone-800 flex items-center gap-1.5 truncate">
              <Sparkles className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              {activeClip ? (
                <span className="truncate">
                  سورة {activeClipAyat.surahName} ({activeClip.ayahStart}–{activeClip.ayahEnd})
                </span>
              ) : (
                <span>المصحف المتزامن للحفظ</span>
              )}
            </span>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setShowContextAyat((v) => !v)}
                className={`px-2 py-0.5 rounded border text-[10.5px] font-semibold cursor-pointer ${
                  showContextAyat
                    ? 'bg-stone-900 text-white border-stone-900'
                    : 'bg-white text-stone-600 border-stone-300'
                }`}
                title="إظهار آية قبل وبعد للربط"
              >
                + سياق
              </button>
              <button
                type="button"
                onClick={() => setMushafFontSize((s) => Math.max(16, s - 2))}
                className="w-6 h-6 rounded bg-white border border-stone-300 text-stone-700 inline-flex items-center justify-center cursor-pointer"
              >
                <Minus className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setMushafFontSize((s) => Math.min(34, s + 2))}
                className="w-6 h-6 rounded bg-white border border-stone-300 text-stone-700 inline-flex items-center justify-center cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4 leading-[2.15]">
            {!activeClip ? (
              <div className="h-full flex items-center justify-center text-xs text-stone-400 text-center px-4">
                اختر مقطعاً من الخط الزمني لعرض آياته هنا ومتابعتها أثناء التلاوة
              </div>
            ) : (
              <div
                style={{ fontSize: `${mushafFontSize}px`, fontFamily: 'Amiri, serif' }}
                className="text-stone-900 text-justify space-y-2 select-text"
              >
                {activeClipAyat.before.length > 0 && (
                  <p className="text-stone-400 opacity-75 text-[0.88em]">
                    {activeClipAyat.before.map((a) => (
                      <span key={a.ayah}>
                        {a.textUthmani} ﴿{toArabicIndicDigits(a.ayah)}﴾{' '}
                      </span>
                    ))}
                  </p>
                )}

                <p className="text-stone-900">
                  {activeClipAyat.main.map((a) => (
                    <span key={a.ayah}>
                      {a.textUthmani}{' '}
                      <span className="text-amber-700 font-bold text-[0.85em]">
                        ﴿{toArabicIndicDigits(a.ayah)}﴾{' '}
                      </span>
                    </span>
                  ))}
                </p>

                {activeClipAyat.after.length > 0 && (
                  <p className="text-stone-400 opacity-75 text-[0.88em]">
                    {activeClipAyat.after.map((a) => (
                      <span key={a.ayah}>
                        {a.textUthmani} ﴿{toArabicIndicDigits(a.ayah)}﴾{' '}
                      </span>
                    ))}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* C. Precision Media Player & Quick Trimmer */}
        <div className="border-t border-[#D8CFC0] bg-[#191815] text-stone-100 p-3.5 space-y-2.5 shrink-0">
          <div className={activeClip?.mediaKind === 'video' && showVideoFrame ? 'block' : 'hidden'}>
            <video
              ref={mediaElRef}
              playsInline
              preload="metadata"
              onLoadedMetadata={(e) => {
                const el = e.currentTarget;
                const dur = Number.isFinite(el.duration) ? el.duration : 0;
                setMediaDuration(dur);
                if (activeClip && dur > 0 && !activeClip.durationSec) {
                  updateStore((prev) => ({
                    ...prev,
                    clips: prev.clips.map((c) =>
                      c.id === activeClip.id ? { ...c, durationSec: dur } : c
                    ),
                  }));
                }
                if (pendingSeekRef.current !== null) {
                  el.currentTime = pendingSeekRef.current;
                  pendingSeekRef.current = null;
                }
              }}
              onTimeUpdate={(e) => {
                const t = e.currentTarget.currentTime;
                setCurrentTime(t);
                if (
                  activeClip &&
                  activeTrimInfo.endSec !== null &&
                  t >= activeTrimInfo.endSec - 0.05 &&
                  !e.currentTarget.paused
                ) {
                  transitionNextInQueue();
                }
              }}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onEnded={() => transitionNextInQueue()}
              onError={() => {
                setIsPlaying(false);
                showToast('تعذر تشغيل الملف — تأكد من وجوده في مساره على الجهاز', 'err');
              }}
              className="w-full max-h-44 rounded-xl bg-black border border-white/10"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-bold text-white truncate">
                {activeClip
                  ? `${activeClip.reciter || 'قارئ'} — ${activeClipAyat.surahName} (${activeClip.ayahStart}–${activeClip.ayahEnd})`
                  : 'لم يتم اختيار مقطع'}
              </div>
              {queueClips.length > 1 && activeClip && (
                <div className="text-[10.5px] text-amber-300/90">
                  السلسلة: {activeQueueIndex + 1} من {queueClips.length}
                  {activeClipTargetRepeat !== 1 &&
                    ` • تكرار ${currentRepeatIter}/${activeClipTargetRepeat === 0 ? '∞' : activeClipTargetRepeat}`}
                </div>
              )}
            </div>

            {activeClip?.mediaKind === 'video' && (
              <button
                type="button"
                onClick={() => setShowVideoFrame((v) => !v)}
                className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/15 text-[10.5px] font-semibold text-stone-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                {showVideoFrame ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                <span>{showVideoFrame ? 'إخفاء الفيديو' : 'عرض الفيديو'}</span>
              </button>
            )}
          </div>

          {/* Scrub Bar */}
          <div className="space-y-1">
            <div className="relative h-5 flex items-center">
              <div className="w-full h-1.5 rounded-full bg-white/15 relative overflow-hidden">
                {mediaDuration > 0 && (
                  <div
                    style={{
                      left: `${(activeTrimInfo.startSec / mediaDuration) * 100}%`,
                      width: `${Math.max(
                        1,
                        (((activeTrimInfo.endSec ?? mediaDuration) - activeTrimInfo.startSec) /
                          mediaDuration) *
                          100
                      )}%`,
                    }}
                    className="absolute top-0 bottom-0 bg-amber-500/45"
                  />
                )}
              </div>
              <input
                type="range"
                dir="ltr"
                min={0}
                max={mediaDuration || 100}
                step={0.1}
                value={Math.min(currentTime, mediaDuration || 100)}
                disabled={!activeClip || mediaDuration <= 0}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setCurrentTime(val);
                  if (mediaElRef.current) mediaElRef.current.currentTime = val;
                }}
                className="absolute inset-0 w-full opacity-0 cursor-pointer"
              />
              {mediaDuration > 0 && (
                <div
                  dir="ltr"
                  style={{ left: `${Math.min(100, (currentTime / mediaDuration) * 100)}%` }}
                  className="pointer-events-none absolute w-3 h-3 -ml-1.5 rounded-full bg-amber-400 shadow"
                />
              )}
            </div>

            <div dir="ltr" className="flex items-center justify-between text-[10.5px] font-mono text-stone-400">
              <span>{formatTimeMMSS(currentTime)}</span>
              {activeTrimInfo.startSec > 0 || activeTrimInfo.endSec ? (
                <span className="text-amber-300">
                  [{formatTimeMMSS(activeTrimInfo.startSec)} →{' '}
                  {activeTrimInfo.endSec ? formatTimeMMSS(activeTrimInfo.endSec) : formatTimeMMSS(mediaDuration)}]
                </span>
              ) : null}
              <span>{formatTimeMMSS(mediaDuration)}</span>
            </div>
          </div>

          {/* Transport Row */}
          <div dir="ltr" className="flex items-center justify-between gap-1">
            <button
              type="button"
              disabled={!activeClip}
              onClick={handlePrevClip}
              className="w-8 h-8 rounded-lg hover:bg-white/10 text-stone-300 inline-flex items-center justify-center cursor-pointer disabled:opacity-35"
              title="المقطع السابق"
            >
              <SkipBack className="w-4 h-4" />
            </button>

            <button
              type="button"
              disabled={!activeClip}
              onClick={() => {
                if (mediaElRef.current) {
                  mediaElRef.current.currentTime = Math.max(0, mediaElRef.current.currentTime - 5);
                }
              }}
              className="px-2 h-8 rounded-lg hover:bg-white/10 text-[11px] font-mono text-stone-300 cursor-pointer disabled:opacity-35"
              title="-5 ثوان"
            >
              -5s
            </button>

            <button
              type="button"
              disabled={!activeClip}
              onClick={handleTogglePlayPause}
              className="w-10 h-10 rounded-full bg-amber-500 hover:bg-amber-400 text-stone-950 inline-flex items-center justify-center shadow cursor-pointer disabled:opacity-40"
            >
              {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 fill-current ml-0.5" />}
            </button>

            <button
              type="button"
              disabled={!activeClip}
              onClick={() => {
                if (mediaElRef.current) {
                  mediaElRef.current.currentTime = Math.min(
                    mediaDuration || 99999,
                    mediaElRef.current.currentTime + 5
                  );
                }
              }}
              className="px-2 h-8 rounded-lg hover:bg-white/10 text-[11px] font-mono text-stone-300 cursor-pointer disabled:opacity-35"
              title="+5 ثوان"
            >
              +5s
            </button>

            <button
              type="button"
              disabled={!activeClip || queueClips.length <= 1}
              onClick={handleNextClip}
              className="w-8 h-8 rounded-lg hover:bg-white/10 text-stone-300 inline-flex items-center justify-center cursor-pointer disabled:opacity-35"
              title="المقطع التالي"
            >
              <SkipForward className="w-4 h-4" />
            </button>
          </div>

          {/* Speed, Independent Chain Loop & Live Trimmer Row */}
          <div className="pt-1.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-1.5 text-[10.5px]">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  setPlaybackRate((r) =>
                    r === 1 ? 1.15 : r === 1.15 ? 1.25 : r === 1.25 ? 0.75 : r === 0.75 ? 0.85 : 1
                  )
                }
                className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/15 font-mono text-stone-200 cursor-pointer"
                title="سرعة التلاوة"
              >
                {playbackRate}×
              </button>

              {queueClips.length <= 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setRepeatEach((v) => (v === 1 ? 3 : v === 3 ? 5 : v === 5 ? 0 : 1))
                  }
                  className={`px-2 py-1 rounded-md font-bold inline-flex items-center gap-1 cursor-pointer ${
                    repeatEach !== 1
                      ? 'bg-amber-500/25 text-amber-300 border border-amber-400/40'
                      : 'bg-white/10 text-stone-300 hover:bg-white/15'
                  }`}
                  title="تكرار المقطع الحالي للحفظ"
                >
                  <Repeat className="w-3 h-3" />
                  <span>{repeatEach === 0 ? '∞' : `${repeatEach}×`}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setLoopQueue((v) => !v)}
                className={`px-2 py-1 rounded-md font-bold inline-flex items-center gap-1 cursor-pointer ${
                  loopQueue
                    ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/40'
                    : 'bg-white/10 text-stone-300 hover:bg-white/15'
                }`}
                title={
                  queueClips.length > 1
                    ? 'تكرار السلسلة المتصلة وحدها باستمرار'
                    : 'تكرار المقطع الحالي باستمرار'
                }
              >
                <Repeat className="w-3 h-3" />
                <span>{queueClips.length > 1 ? 'تكرار السلسلة' : 'تكرار'}</span>
              </button>
            </div>

            {activeClip && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setActiveClipTrim('start')}
                  className="px-2 py-1 rounded-md bg-white/10 hover:bg-amber-500/25 text-stone-200 hover:text-amber-200 font-semibold cursor-pointer"
                >
                  قص البداية
                </button>
                <button
                  type="button"
                  onClick={() => setActiveClipTrim('end')}
                  className="px-2 py-1 rounded-md bg-white/10 hover:bg-amber-500/25 text-stone-200 hover:text-amber-200 font-semibold cursor-pointer"
                >
                  قص النهاية
                </button>
                {(activeClip.trimStartSec || activeClip.trimEndSec) && (
                  <button
                    type="button"
                    onClick={() => setActiveClipTrim('clear')}
                    title="إلغاء القص"
                    className="p-1 rounded-md bg-white/10 hover:bg-rose-500/30 text-stone-300 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </aside>
      </div>

      {/* Full-Width Expanded Timeline Copy Below Everything (scroll down to view edge-to-edge) */}
      {navMode === 'surahs' && activeSurahMeta && (
        <div className="w-full shrink-0 border-t-2 border-[#D8CEBC] bg-[#F4EFE4] px-5 py-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-extrabold text-stone-900">
                الخط الزمني الموسَّع بكامل العرض — سورة {activeSurahMeta.name}
              </span>
              <span className="px-2 py-0.5 rounded-full bg-white border border-[#D8CEBC] text-[11px] font-bold text-stone-700">
                {toArabicIndicDigits(activeSurahMeta.ayahCount)} آية
              </span>
            </div>
            <span className="text-[11px] text-stone-500">
              نسخة مطابقة عريضة بكامل الشاشة لتصفح المسارات والتفاصيل بدون تضييق
            </span>
          </div>
          <TilawaTimeline
            surahName={activeSurahMeta.name}
            totalAyat={activeSurahMeta.ayahCount}
            clips={activeSurahClips}
            activeClipId={activeClip?.id || null}
            queueIds={queueIds}
            isPlaying={isPlaying}
            onSelectClip={(clip) => {
              setFocusedClipId(clip.id);
              const idx = queueClips.findIndex((c) => c.id === clip.id);
              if (idx !== -1) setActiveQueueIndex(idx);
            }}
            onPlayClip={handlePlaySingleClip}
            onToggleQueue={handleToggleQueueClip}
            onMoveClipTrack={handleMoveClipTrack}
            onAddAtGap={(start, end, trackIdx) => {
              setEditingClip(null);
              setPrefillFile(null);
              setPrefillTrack(trackIdx);
              setPrefillRange({ ayahStart: start, ayahEnd: end });
              setModalSourceMode('local');
              setModalOpen(true);
            }}
          />
        </div>
      )}

      {/* Add/Edit Clip Modal */}
      {modalOpen && (
        <Suspense fallback={null}>
          <TilawaClipModal
            isOpen={modalOpen}
            dataset={dataset}
            existingClips={store.clips}
            recentReciters={store.recentReciters}
            initialSurahNumber={activeSurahNumber}
            initialSourceMode={modalSourceMode}
            editingClip={editingClip}
            prefillRange={prefillRange}
            prefillTrack={prefillTrack}
            prefillFile={prefillFile}
            onClose={() => {
              setModalOpen(false);
              setEditingClip(null);
              setPrefillRange(null);
              setPrefillTrack(undefined);
              setPrefillFile(null);
            }}
            onSave={(draft) => void handleSaveClipDraft(draft)}
          />
        </Suspense>
      )}

      {cloudModalOpen && (
        <Suspense fallback={null}>
          <TilawaCloudModal
            isOpen={cloudModalOpen}
            surahNumber={activeSurahNumber}
            surahName={activeSurahMeta?.name || ''}
            surahClips={activeSurahClips}
            allClips={store.clips}
            dataset={dataset}
            onClose={() => setCloudModalOpen(false)}
            onSyncStateUpdated={(configured, syncedIds) => {
              setCloudConfigured(configured);
              setCloudSyncedIds(syncedIds);
            }}
            onShowToast={showToast}
          />
        </Suspense>
      )}
    </div>
  );
};
