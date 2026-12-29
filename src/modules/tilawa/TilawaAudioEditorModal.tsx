import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  Headphones,
  History,
  Loader2,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Scissors,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Volume2,
  Waves,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { hubApi } from '../../services/hubApi';
import {
  buildTilawaStreamUrl,
  computeKeptDurationSec,
  findSkipTargetInCuts,
  formatTimeDetailed,
  mergeAudioCutRanges,
  TILAWA_SILENCE_PRESETS,
  TilawaClip,
  TilawaTimeRange,
} from '../../utils/tilawaHelpers';
import { TilawaPreviewAbWaveform } from './TilawaPreviewAbWaveform';

export interface DetectedSilenceItem {
  id: string;
  startSec: number;
  endSec: number;
  silenceDur: number;
  cutStartSec: number;
  cutEndSec: number;
  savedSec: number;
  kind: 'leading' | 'middle' | 'trailing';
  enabled: boolean;
}

export interface TilawaAudioEditResultPayload {
  mode: 'replace' | 'new_copy';
  originalClip: TilawaClip;
  newFile: { path: string; name: string; extension: string; size: number };
  newDurationSec: number;
  originalDurationSec: number;
  savedSec: number;
  bitrateKbps: number;
  outputLabel: string;
  openCloudAfterSave: boolean;
}

interface TilawaAudioEditorModalProps {
  isOpen: boolean;
  clip: TilawaClip | null;
  surahName: string;
  initialTab?: 'silence' | 'cut' | 'polish';
  onClose: () => void;
  onSaved: (result: TilawaAudioEditResultPayload) => void;
  onShowToast: (text: string, kind?: 'ok' | 'err') => void;
}

type EditorTab = 'silence' | 'cut' | 'polish';

interface EditorSnapshot {
  manualCuts: TilawaTimeRange[];
  silences: DetectedSilenceItem[];
  silenceDetectedOnce: boolean;
  selectedPresetId: string;
  noiseDb: number;
  minDurationSec: number;
  keepPauseSec: number;
  fadeEdgeMs: number;
  normalize: boolean;
  denoise: boolean;
  gainDb: number;
  speed: number;
  fadeInSec: number;
  fadeOutSec: number;
  bitrateKbps: number;
}

interface EditorHistoryEntry {
  id: number;
  label: string;
  coalesceKey?: string;
  snapshot: EditorSnapshot;
}

function cloneEditorSnapshot(s: EditorSnapshot): EditorSnapshot {
  return {
    ...s,
    manualCuts: s.manualCuts.map((r) => ({ ...r })),
    silences: s.silences.map((x) => ({ ...x })),
  };
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function parseFlexibleTime(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (s.includes(':')) {
    const parts = s.split(':').map((p) => Number(p.trim()));
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return null;
  }
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export const TilawaAudioEditorModal: React.FC<TilawaAudioEditorModalProps> = ({
  isOpen,
  clip,
  surahName,
  initialTab = 'silence',
  onClose,
  onSaved,
  onShowToast,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrollWrapRef = useRef<HTMLDivElement | null>(null);

  const [activeTab, setActiveTab] = useState<EditorTab>(initialTab);
  const [loadingWave, setLoadingWave] = useState(false);
  const [waveError, setWaveError] = useState<string | null>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [durationSec, setDurationSec] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [skipPreviewEnabled, setSkipPreviewEnabled] = useState(true);
  const [zoom, setZoom] = useState(1);

  // Manual cut regions + unified History stack (tracks cuts, silences, AND all polish settings)
  const [manualCuts, setManualCuts] = useState<TilawaTimeRange[]>([]);
  const [historyEntries, setHistoryEntries] = useState<EditorHistoryEntry[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(0);
  const [showHistoryPanel, setShowHistoryPanel] = useState(false);
  const historySeqRef = useRef(1);
  const [customCutStart, setCustomCutStart] = useState('');
  const [customCutEnd, setCustomCutEnd] = useState('');
  const [quickTailSec, setQuickTailSec] = useState(3);
  const [quickHeadSec, setQuickHeadSec] = useState(2);

  // Waveform drag selection
  const [dragSelection, setDragSelection] = useState<TilawaTimeRange | null>(null);
  const dragAnchorRef = useRef<number | null>(null);
  const dragMovedRef = useRef(false);

  // Gentle Silence Remover state
  const [selectedPresetId, setSelectedPresetId] = useState<string>('minshawi_gentle');
  const [noiseDb, setNoiseDb] = useState(-40);
  const [minDurationSec, setMinDurationSec] = useState(1.8);
  const [keepPauseSec, setKeepPauseSec] = useState(0.8);
  const [fadeEdgeMs, setFadeEdgeMs] = useState(55);
  const [detectingSilence, setDetectingSilence] = useState(false);
  const [silences, setSilences] = useState<DetectedSilenceItem[]>([]);
  const [silenceDetectedOnce, setSilenceDetectedOnce] = useState(false);

  // Audio polish & export options
  const [normalize, setNormalize] = useState(false);
  const [denoise, setDenoise] = useState(false);
  const [gainDb, setGainDb] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [fadeInSec, setFadeInSec] = useState(0);
  const [fadeOutSec, setFadeOutSec] = useState(0);
  const [bitrateKbps, setBitrateKbps] = useState<number>(24);
  const [saveMode, setSaveMode] = useState<'replace' | 'new_copy'>('replace');
  const [openCloudAfterSave, setOpenCloudAfterSave] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Rendered Final Preview (A/B compare before submitting)
  const [renderingPreview, setRenderingPreview] = useState(false);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [previewMeta, setPreviewMeta] = useState<{
    fingerprint: string;
    originalDurationSec: number;
    newDurationSec: number;
    savedSec: number;
  } | null>(null);
  const [previewAbMode, setPreviewAbMode] = useState<'processed' | 'original'>('processed');

  const previewBlobUrlRef = useRef<string | null>(null);
  previewBlobUrlRef.current = previewBlobUrl;

  const clearRenderedPreview = useCallback(() => {
    if (previewBlobUrlRef.current) {
      URL.revokeObjectURL(previewBlobUrlRef.current);
      previewBlobUrlRef.current = null;
    }
    setPreviewBlobUrl(null);
    setPreviewBlob(null);
    setPreviewMeta(null);
  }, []);

  useEffect(() => {
    return () => {
      if (previewBlobUrlRef.current) {
        URL.revokeObjectURL(previewBlobUrlRef.current);
      }
    };
  }, []);

  // Initialize cleanly whenever opened for a clip
  useEffect(() => {
    if (!isOpen || !clip) return;
    setActiveTab(initialTab);
    setErrorMsg(null);
    setWaveError(null);
    setPeaks([]);
    setDurationSec(clip.durationSec || 0);
    setCurrentTime(0);
    setIsPlaying(false);
    setZoom(1);
    setDragSelection(null);
    setShowHistoryPanel(false);
    clearRenderedPreview();
    setSilences([]);
    setSilenceDetectedOnce(false);
    setCustomCutStart('');
    setCustomCutEnd('');
    setNormalize(false);
    setDenoise(false);
    setGainDb(0);
    setSpeed(1);
    setFadeInSec(0);
    setFadeOutSec(0);
    setBitrateKbps(24);
    setSaveMode('replace');
    setOpenCloudAfterSave(false);
    setProcessing(false);
    setRenderingPreview(false);

    // Pre-populate manual cuts from any existing clip trimStart/trimEnd if present
    const initCuts: TilawaTimeRange[] = [];
    if (clip.trimStartSec && clip.trimStartSec > 0.05) {
      initCuts.push({ startSec: 0, endSec: clip.trimStartSec });
    }
    if (clip.trimEndSec && clip.durationSec && clip.trimEndSec < clip.durationSec - 0.1) {
      initCuts.push({ startSec: clip.trimEndSec, endSec: clip.durationSec });
    }
    setManualCuts(initCuts);

    // Auto-select Minshawy preset for Mujawwad reciters
    const isMujawwad =
      clip.recitationStyle === 'mujawwad' ||
      (clip.reciter || '').includes('المنشاوي') ||
      (clip.reciter || '').includes('مجود') ||
      (clip.reciter || '').includes('عبد الباسط');
    const preset = isMujawwad
      ? TILAWA_SILENCE_PRESETS[0]
      : TILAWA_SILENCE_PRESETS[2];
    setSelectedPresetId(preset.id);
    setNoiseDb(preset.noiseDb);
    setMinDurationSec(preset.minDurationSec);
    setKeepPauseSec(preset.keepPauseSec);
    setFadeEdgeMs(preset.fadeEdgeMs);

    const initialSnapshot: EditorSnapshot = {
      manualCuts: initCuts,
      silences: [],
      silenceDetectedOnce: false,
      selectedPresetId: preset.id,
      noiseDb: preset.noiseDb,
      minDurationSec: preset.minDurationSec,
      keepPauseSec: preset.keepPauseSec,
      fadeEdgeMs: preset.fadeEdgeMs,
      normalize: false,
      denoise: false,
      gainDb: 0,
      speed: 1,
      fadeInSec: 0,
      fadeOutSec: 0,
      bitrateKbps: 24,
    };
    historySeqRef.current = 2;
    setHistoryEntries([{ id: 1, label: 'الحالة الأصلية', snapshot: cloneEditorSnapshot(initialSnapshot) }]);
    setHistoryIndex(0);

    // Load waveform peaks from backend
    let cancelled = false;
    setLoadingWave(true);
    void hubApi
      .getTilawaWaveformPeaks({ filePath: clip.filePath, buckets: 480 })
      .then((res) => {
        if (cancelled) return;
        setPeaks(res.peaks);
        if (res.durationSec > 0) setDurationSec(res.durationSec);
      })
      .catch((err) => {
        if (cancelled) return;
        setWaveError(err?.message || 'تعذر تحميل الموجة الصوتية');
      })
      .finally(() => {
        if (!cancelled) setLoadingWave(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, clip, initialTab]);

  // Keep preview speed in sync
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed]);

  // Combined cut ranges (manual cuts + enabled silence cuts)
  const enabledSilenceCuts = useMemo<TilawaTimeRange[]>(
    () =>
      silences
        .filter((s) => s.enabled)
        .map((s) => ({ startSec: s.cutStartSec, endSec: s.cutEndSec })),
    [silences]
  );

  const mergedAllCuts = useMemo(
    () => mergeAudioCutRanges([...manualCuts, ...enabledSilenceCuts], durationSec),
    [manualCuts, enabledSilenceCuts, durationSec]
  );

  const keptDurationSec = useMemo(
    () => computeKeptDurationSec(durationSec, mergedAllCuts),
    [durationSec, mergedAllCuts]
  );
  const projectedFinalDur = speed > 0 ? keptDurationSec / speed : keptDurationSec;
  const totalSavedSec = Math.max(0, durationSec - keptDurationSec);

  const currentSnapshot: EditorSnapshot = useMemo(
    () => ({
      manualCuts,
      silences,
      silenceDetectedOnce,
      selectedPresetId,
      noiseDb,
      minDurationSec,
      keepPauseSec,
      fadeEdgeMs,
      normalize,
      denoise,
      gainDb,
      speed,
      fadeInSec,
      fadeOutSec,
      bitrateKbps,
    }),
    [
      manualCuts,
      silences,
      silenceDetectedOnce,
      selectedPresetId,
      noiseDb,
      minDurationSec,
      keepPauseSec,
      fadeEdgeMs,
      normalize,
      denoise,
      gainDb,
      speed,
      fadeInSec,
      fadeOutSec,
      bitrateKbps,
    ]
  );

  const applySnapshot = useCallback((snap: EditorSnapshot) => {
    setManualCuts(snap.manualCuts.map((r) => ({ ...r })));
    setSilences(snap.silences.map((x) => ({ ...x })));
    setSilenceDetectedOnce(snap.silenceDetectedOnce);
    setSelectedPresetId(snap.selectedPresetId);
    setNoiseDb(snap.noiseDb);
    setMinDurationSec(snap.minDurationSec);
    setKeepPauseSec(snap.keepPauseSec);
    setFadeEdgeMs(snap.fadeEdgeMs);
    setNormalize(snap.normalize);
    setDenoise(snap.denoise);
    setGainDb(snap.gainDb);
    setSpeed(snap.speed);
    setFadeInSec(snap.fadeInSec);
    setFadeOutSec(snap.fadeOutSec);
    setBitrateKbps(snap.bitrateKbps);
  }, []);

  const commitChange = useCallback(
    (patch: Partial<EditorSnapshot>, label: string, coalesceKey?: string) => {
      const nextSnap = cloneEditorSnapshot({ ...currentSnapshot, ...patch });
      applySnapshot(nextSnap);
      setHistoryEntries((prev) => {
        const safeIdx = Math.min(historyIndex, Math.max(0, prev.length - 1));
        const activeEntry = prev[safeIdx];
        if (coalesceKey && activeEntry && activeEntry.coalesceKey === coalesceKey && safeIdx > 0) {
          const updated = prev.slice(0, safeIdx + 1);
          updated[safeIdx] = { ...activeEntry, label, snapshot: nextSnap };
          return updated;
        }
        const trimmed = prev.slice(0, safeIdx + 1);
        const nextEntry: EditorHistoryEntry = {
          id: historySeqRef.current++,
          label,
          ...(coalesceKey ? { coalesceKey } : {}),
          snapshot: nextSnap,
        };
        const capped = [...trimmed, nextEntry];
        return capped.length > 50 ? capped.slice(capped.length - 50) : capped;
      });
      setHistoryIndex((idx) => {
        const base = Math.min(idx, Math.max(0, historyEntries.length - 1));
        const activeEntry = historyEntries[base];
        if (coalesceKey && activeEntry && activeEntry.coalesceKey === coalesceKey && base > 0) {
          return base;
        }
        return Math.min(49, base + 1);
      });
    },
    [currentSnapshot, applySnapshot, historyIndex, historyEntries]
  );

  const pushManualCuts = useCallback(
    (next: TilawaTimeRange[], label = 'تعديل مناطق القص اليدوي') => {
      commitChange({ manualCuts: next }, label);
    },
    [commitChange]
  );

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < historyEntries.length - 1;

  const jumpToHistoryIndex = useCallback(
    (targetIdx: number) => {
      const clamped = Math.max(0, Math.min(historyEntries.length - 1, targetIdx));
      const entry = historyEntries[clamped];
      if (!entry) return;
      setHistoryIndex(clamped);
      applySnapshot(entry.snapshot);
    },
    [historyEntries, applySnapshot]
  );

  const handleUndo = useCallback(() => {
    if (historyIndex <= 0) return;
    jumpToHistoryIndex(historyIndex - 1);
  }, [historyIndex, jumpToHistoryIndex]);

  const handleRedo = useCallback(() => {
    if (historyIndex >= historyEntries.length - 1) return;
    jumpToHistoryIndex(historyIndex + 1);
  }, [historyIndex, historyEntries.length, jumpToHistoryIndex]);

  const currentEditFingerprint = useMemo(
    () =>
      JSON.stringify({
        cuts: mergedAllCuts.map((c) => [Math.round(c.startSec * 100), Math.round(c.endSec * 100)]),
        fadeEdgeMs,
        fadeInSec: Math.round(fadeInSec * 10),
        fadeOutSec: Math.round(fadeOutSec * 10),
        gainDb: Math.round(gainDb * 10),
        speed: Math.round(speed * 100),
        normalize,
        denoise,
        bitrateKbps,
      }),
    [mergedAllCuts, fadeEdgeMs, fadeInSec, fadeOutSec, gainDb, speed, normalize, denoise, bitrateKbps]
  );

  const isPreviewStale = Boolean(previewMeta && previewMeta.fingerprint !== currentEditFingerprint);

  const activeChangeBadges = useMemo(() => {
    const badges: string[] = [];
    const activeSilCount = silences.filter((s) => s.enabled).length;
    if (activeSilCount > 0) badges.push(`إزالة ${activeSilCount} سكتة`);
    if (manualCuts.length > 0) badges.push(`قص يدوي (${manualCuts.length})`);
    if (denoise) badges.push('تنقية الضوضاء (Denoise)');
    if (normalize) badges.push('توحيد الصوت (Normalize)');
    if (Math.abs(gainDb) >= 0.1) badges.push(`مستوى الصوت ${gainDb > 0 ? '+' : ''}${gainDb} dB`);
    if (Math.abs(speed - 1) >= 0.01) badges.push(`السرعة ${speed}x`);
    if (fadeInSec >= 0.05) badges.push(`تلاشي بداية ${fadeInSec.toFixed(1)}ث`);
    if (fadeOutSec >= 0.05) badges.push(`تلاشي نهاية ${fadeOutSec.toFixed(1)}ث`);
    return badges;
  }, [silences, manualCuts.length, denoise, normalize, gainDb, speed, fadeInSec, fadeOutSec]);

  const togglePlay = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      if (skipPreviewEnabled && mergedAllCuts.length > 0) {
        const jump = findSkipTargetInCuts(el.currentTime, mergedAllCuts);
        if (jump !== null) {
          el.currentTime = Math.min(durationSec || jump, jump);
        }
      }
      el.playbackRate = speed;
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [skipPreviewEnabled, mergedAllCuts, durationSec, speed]);

  const seekTo = useCallback(
    (sec: number) => {
      const clamped = Math.max(0, Math.min(durationSec || 99999, sec));
      setCurrentTime(clamped);
      if (audioRef.current) {
        audioRef.current.currentTime = clamped;
      }
    },
    [durationSec]
  );

  // Live skip-cut playback handler
  const handleTimeUpdate = () => {
    const el = audioRef.current;
    if (!el) return;
    const t = el.currentTime;
    if (skipPreviewEnabled && !el.paused && mergedAllCuts.length > 0) {
      const skipTo = findSkipTargetInCuts(t, mergedAllCuts);
      if (skipTo !== null) {
        if (skipTo >= (durationSec || el.duration) - 0.08) {
          el.pause();
          el.currentTime = 0;
          setCurrentTime(0);
          return;
        }
        el.currentTime = skipTo;
        setCurrentTime(skipTo);
        return;
      }
    }
    setCurrentTime(t);
  };

  // Keyboard shortcuts inside studio
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName || '';
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.key === 'Escape' && !processing) {
        onClose();
        return;
      }
      if (inInput) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault();
        handleRedo();
      } else if (e.key === 'Delete' && dragSelection) {
        e.preventDefault();
        pushManualCuts(mergeAudioCutRanges([...manualCuts, dragSelection], durationSec));
        setDragSelection(null);
      } else if (e.key === '[') {
        e.preventDefault();
        setDragSelection((prev) => ({
          startSec: currentTime,
          endSec: prev && prev.endSec > currentTime ? prev.endSec : Math.min(durationSec, currentTime + 2),
        }));
      } else if (e.key === ']') {
        e.preventDefault();
        setDragSelection((prev) => ({
          startSec: prev && prev.startSec < currentTime ? prev.startSec : Math.max(0, currentTime - 2),
          endSec: currentTime,
        }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, processing, onClose, togglePlay, handleUndo, handleRedo, dragSelection, manualCuts, durationSec, pushManualCuts, currentTime]);

  // Draw crisp high-DPI waveform canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !isOpen) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const widthCss = Math.max(600, Math.round(880 * zoom));
    const heightCss = 152;
    const targetW = Math.round(widthCss * dpr);
    const targetH = Math.round(heightCss * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      canvas.style.width = `${widthCss}px`;
      canvas.style.height = `${heightCss}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background studio slate
    ctx.fillStyle = '#181614';
    ctx.fillRect(0, 0, widthCss, heightCss);

    // Subtle time grid ruler at top
    const rulerH = 22;
    ctx.fillStyle = '#23201D';
    ctx.fillRect(0, 0, widthCss, rulerH);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, rulerH);
    ctx.lineTo(widthCss, rulerH);
    ctx.stroke();

    const safeDur = Math.max(durationSec, 0.1);
    const xForTime = (t: number) => Math.max(0, Math.min(widthCss, (t / safeDur) * widthCss));

    if (durationSec > 0) {
      const targetTicks = Math.max(6, Math.min(40, Math.round(widthCss / 95)));
      const rawStep = safeDur / targetTicks;
      const niceSteps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
      const tickStep = niceSteps.find((s) => s >= rawStep) || 300;
      ctx.fillStyle = '#A8A29E';
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textBaseline = 'middle';
      for (let t = 0; t <= safeDur + 0.01; t += tickStep) {
        const x = xForTime(t);
        ctx.strokeStyle = 'rgba(255,255,255,0.06)';
        ctx.beginPath();
        ctx.moveTo(x, rulerH);
        ctx.lineTo(x, heightCss);
        ctx.stroke();
        ctx.fillText(formatTimeDetailed(t), Math.min(widthCss - 40, x + 4), rulerH / 2);
      }
    }

    // Center axis
    const waveTop = rulerH + 6;
    const waveH = heightCss - waveTop - 8;
    const midY = waveTop + waveH / 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(widthCss, midY);
    ctx.stroke();

    // Draw detected silence background zones
    for (const s of silences) {
      const x1 = xForTime(s.cutStartSec);
      const x2 = xForTime(s.cutEndSec);
      ctx.fillStyle = s.enabled ? 'rgba(245, 158, 11, 0.25)' : 'rgba(120, 113, 108, 0.14)';
      ctx.fillRect(x1, rulerH, Math.max(2, x2 - x1), heightCss - rulerH);
      if (s.enabled) {
        ctx.fillStyle = 'rgba(251, 191, 36, 0.78)';
        ctx.fillRect(x1, rulerH, Math.max(2, x2 - x1), 3);
      }
    }

    // Draw manual cut zones (crisp crimson)
    for (const c of manualCuts) {
      const x1 = xForTime(c.startSec);
      const x2 = xForTime(c.endSec);
      ctx.fillStyle = 'rgba(239, 68, 68, 0.30)';
      ctx.fillRect(x1, rulerH, Math.max(2, x2 - x1), heightCss - rulerH);
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x1 + 0.5, rulerH + 0.5, Math.max(1, x2 - x1 - 1), heightCss - rulerH - 1);
    }

    // Draw waveform bars
    const bars = peaks.length > 0 ? peaks : [];
    if (bars.length > 0) {
      const step = widthCss / bars.length;
      const barW = Math.max(1.2, step * 0.72);
      const playX = xForTime(currentTime);
      for (let i = 0; i < bars.length; i++) {
        const amp = Math.max(0.03, Math.min(1, bars[i]));
        const h = amp * (waveH * 0.9);
        const x = i * step;
        const barTime = (i / bars.length) * safeDur;
        const inCut = mergedAllCuts.some((r) => barTime >= r.startSec && barTime <= r.endSec);
        if (inCut) {
          ctx.fillStyle = 'rgba(248, 113, 113, 0.38)';
        } else if (x <= playX) {
          ctx.fillStyle = '#10B981'; // emerald-500 played
        } else {
          ctx.fillStyle = '#57534E'; // stone-600 unplayed
        }
        ctx.fillRect(x, midY - h / 2, barW, h);
      }
    }

    // Draw drag selection overlay
    if (dragSelection && dragSelection.endSec > dragSelection.startSec + 0.04) {
      const x1 = xForTime(dragSelection.startSec);
      const x2 = xForTime(dragSelection.endSec);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.fillRect(x1, rulerH, x2 - x1, heightCss - rulerH);
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 2;
      ctx.strokeRect(x1, rulerH + 1, x2 - x1, heightCss - rulerH - 2);
    }

    // Playhead cursor
    if (durationSec > 0) {
      const px = xForTime(currentTime);
      ctx.strokeStyle = '#FBBF24';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, heightCss);
      ctx.stroke();

      ctx.fillStyle = '#FBBF24';
      ctx.beginPath();
      ctx.moveTo(px - 5, 0);
      ctx.lineTo(px + 5, 0);
      ctx.lineTo(px, 7);
      ctx.closePath();
      ctx.fill();
    }
  }, [isOpen, peaks, durationSec, currentTime, silences, manualCuts, mergedAllCuts, dragSelection, zoom]);

  const timeFromPointerEvent = (e: React.PointerEvent<HTMLCanvasElement>): number => {
    const canvas = canvasRef.current;
    if (!canvas || durationSec <= 0) return 0;
    const rect = canvas.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    return frac * durationSec;
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (durationSec <= 0 || e.button !== 0) return;
    const t = timeFromPointerEvent(e);
    dragAnchorRef.current = t;
    dragMovedRef.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragAnchorRef.current === null) return;
    const t = timeFromPointerEvent(e);
    if (Math.abs(t - dragAnchorRef.current) > Math.max(0.15, durationSec * 0.004)) {
      dragMovedRef.current = true;
      setDragSelection({
        startSec: Math.min(dragAnchorRef.current, t),
        endSec: Math.max(dragAnchorRef.current, t),
      });
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragAnchorRef.current === null) return;
    const t = timeFromPointerEvent(e);
    if (!dragMovedRef.current) {
      setDragSelection(null);
      seekTo(t);
    }
    dragAnchorRef.current = null;
    dragMovedRef.current = false;
  };

  const handleDetectSilence = async (override?: {
    noiseDb: number;
    minDurationSec: number;
    keepPauseSec: number;
  }) => {
    if (!clip) return;
    setDetectingSilence(true);
    setErrorMsg(null);
    try {
      const res = await hubApi.detectTilawaSilence({
        filePath: clip.filePath,
        noiseDb: override?.noiseDb ?? noiseDb,
        minDurationSec: override?.minDurationSec ?? minDurationSec,
        keepPauseSec: override?.keepPauseSec ?? keepPauseSec,
      });
      if (res.durationSec > 0) setDurationSec(res.durationSec);
      const mapped: DetectedSilenceItem[] = res.segments.map((s, idx) => ({
        ...s,
        id: `sil_${idx}_${Math.round(s.startSec * 100)}`,
        enabled: true,
      }));
      commitChange(
        { silences: mapped, silenceDetectedOnce: true },
        mapped.length > 0 ? `اكتشاف ${mapped.length} سكتة طويلة` : 'فحص الصمت (لا توجد سكتات)'
      );
      if (mapped.length === 0) {
        onShowToast('لم يُعثر على سكتات طويلة تتجاوز الإعداد الحالي.', 'ok');
      } else {
        onShowToast(
          `تم اكتشاف ${mapped.length} سكتة طويلة — يمكنك اختصار ${res.estimatedSavedSec.toFixed(1)} ث بلطف.`,
          'ok'
        );
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر تحليل الصمت في الملف');
    } finally {
      setDetectingSilence(false);
    }
  };

  const handleCutLastSeconds = (sec: number) => {
    if (durationSec <= 0.5) return;
    const cutLen = Math.max(0.2, Math.min(durationSec - 0.3, sec));
    pushManualCuts(
      mergeAudioCutRanges(
        [...manualCuts, { startSec: durationSec - cutLen, endSec: durationSec }],
        durationSec
      ),
      `قص آخر ${cutLen.toFixed(1)}ث`
    );
    onShowToast(`تم تحديد قص آخر ${cutLen.toFixed(1)} ثانية (اضغط معاينة النتيجة قبل الحفظ).`, 'ok');
  };

  const handleCutFirstSeconds = (sec: number) => {
    if (durationSec <= 0.5) return;
    const cutLen = Math.max(0.2, Math.min(durationSec - 0.3, sec));
    pushManualCuts(
      mergeAudioCutRanges([...manualCuts, { startSec: 0, endSec: cutLen }], durationSec),
      `قص أول ${cutLen.toFixed(1)}ث`
    );
    onShowToast(`تم تحديد قص أول ${cutLen.toFixed(1)} ثانية.`, 'ok');
  };

  const handleAddCustomCut = () => {
    const s = parseFlexibleTime(customCutStart);
    const e = parseFlexibleTime(customCutEnd);
    if (s === null || e === null || e <= s) {
      setErrorMsg('يرجى إدخال وقت بداية ونهاية صالحين (مثال: 0:12.5 أو 12.5).');
      return;
    }
    setErrorMsg(null);
    pushManualCuts(
      mergeAudioCutRanges([...manualCuts, { startSec: s, endSec: e }], durationSec),
      `قص يدوي (${formatTimeDetailed(s)}–${formatTimeDetailed(e)})`
    );
    setCustomCutStart('');
    setCustomCutEnd('');
  };

  const handleRenderFinalPreview = async () => {
    if (!clip || renderingPreview || processing) return;
    setRenderingPreview(true);
    setErrorMsg(null);
    if (audioRef.current) audioRef.current.pause();
    const fp = currentEditFingerprint;
    try {
      const res = await hubApi.previewTilawaProcessedAudio({
        sourcePath: clip.filePath,
        bitrateKbps,
        cutRanges: mergedAllCuts,
        fadeEdgeMs,
        fadeInSec,
        fadeOutSec,
        gainDb,
        speed,
        normalize,
        denoise,
      });
      if (previewBlobUrlRef.current) {
        URL.revokeObjectURL(previewBlobUrlRef.current);
      }
      const nextUrl = URL.createObjectURL(res.blob);
      previewBlobUrlRef.current = nextUrl;
      setPreviewBlobUrl(nextUrl);
      setPreviewBlob(res.blob);
      setPreviewMeta({
        fingerprint: fp,
        originalDurationSec: res.originalDurationSec,
        newDurationSec: res.newDurationSec,
        savedSec: res.savedSec,
      });
      setPreviewAbMode('processed');
      onShowToast('جاهز — استمع للنتيجة النهائية الفعلية قبل الحفظ وقارنها بالأصلي.', 'ok');
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر تجهيز معاينة النتيجة النهائية');
    } finally {
      setRenderingPreview(false);
    }
  };

  const handleExport = async () => {
    if (!clip || processing) return;
    const hasPolish =
      normalize ||
      denoise ||
      Math.abs(gainDb) >= 0.1 ||
      Math.abs(speed - 1) >= 0.01 ||
      fadeInSec >= 0.05 ||
      fadeOutSec >= 0.05;

    if (mergedAllCuts.length === 0 && !hasPolish) {
      setErrorMsg('أضف قصاً أو إزالة صمت أو معالجة صوتية واحدة على الأقل قبل التصدير.');
      return;
    }

    setProcessing(true);
    setErrorMsg(null);
    if (audioRef.current) audioRef.current.pause();

    const outputLabel =
      enabledSilenceCuts.length > 0 && manualCuts.length === 0
        ? 'nosilence'
        : enabledSilenceCuts.length > 0
          ? 'cleaned'
          : 'edited';

    try {
      const res = await hubApi.processTilawaAudioEdits({
        sourcePath: clip.filePath,
        clipId: clip.id,
        outputLabel,
        bitrateKbps,
        cutRanges: mergedAllCuts,
        fadeEdgeMs,
        fadeInSec,
        fadeOutSec,
        gainDb,
        speed,
        normalize,
        denoise,
      });

      onSaved({
        mode: saveMode,
        originalClip: clip,
        newFile: res.file,
        newDurationSec: res.newDurationSec,
        originalDurationSec: res.originalDurationSec,
        savedSec: res.savedSec,
        bitrateKbps: res.bitrateKbps,
        outputLabel,
        openCloudAfterSave,
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر حفظ التعديلات الصوتية');
    } finally {
      setProcessing(false);
    }
  };

  if (!isOpen || !clip) return null;

  const activeSilenceCount = silences.filter((s) => s.enabled).length;
  const activeSilenceSaved = silences
    .filter((s) => s.enabled)
    .reduce((acc, s) => acc + s.savedSec, 0);

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[3px] flex items-center justify-center p-3 sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !processing) onClose();
      }}
    >
      <audio
        ref={audioRef}
        src={buildTilawaStreamUrl(clip.filePath)}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDurationSec(d);
        }}
        className="hidden"
      />

      <div className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-2xl bg-[#FAF8F4] border border-[#C9BFA9] shadow-2xl overflow-hidden">
        {/* Studio Header */}
        <div className="px-5 py-3 bg-[#1C1917] text-stone-100 flex flex-wrap items-center justify-between gap-2 border-b border-stone-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white truncate">
                استوديو تعديل الصوت وإزالة الصمت — {clip.reciter || 'قارئ'}
              </h2>
              <p className="text-[11px] text-stone-400 truncate">
                سورة {surahName} ({clip.ayahStart}–{clip.ayahEnd}) • {formatBytes(clip.fileSize)} • المدة الأصلية: {formatTimeDetailed(durationSec)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {totalSavedSec > 0.05 && (
              <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[11px] font-bold">
                المتوقع: {formatTimeDetailed(projectedFinalDur)} (توفير {totalSavedSec.toFixed(1)}ث)
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowHistoryPanel((v) => !v)}
              className={`h-8 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
                showHistoryPanel
                  ? 'bg-amber-500 text-stone-950 border-amber-400'
                  : 'bg-white/10 hover:bg-white/20 text-stone-200 border-white/15'
              }`}
              title="عرض سجل جميع التعديلات للعودة لأي خطوة سابقة"
            >
              <History className="w-3.5 h-3.5" />
              <span>السجل ({Math.max(0, historyEntries.length - 1)})</span>
            </button>
            <button
              type="button"
              disabled={processing}
              onClick={onClose}
              className="w-8 h-8 rounded-lg hover:bg-white/10 text-stone-400 hover:text-white inline-flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {errorMsg && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
              {errorMsg}
            </div>
          )}

          {/* Collapsible Unified History Timeline (Undo/Redo across cuts, silences & polish settings) */}
          {showHistoryPanel && (
            <div className="p-3 rounded-xl bg-white border border-amber-300 shadow-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-stone-900">
                  <History className="w-4 h-4 text-amber-700" />
                  <span>سجل التعديلات (انقر أي خطوة للعودة إليها فوراً)</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!canUndo}
                    onClick={handleUndo}
                    className="h-7 px-2 rounded-md border border-stone-300 bg-white hover:bg-stone-100 text-[11px] font-bold disabled:opacity-35 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Undo2 className="w-3 h-3" /> تراجع
                  </button>
                  <button
                    type="button"
                    disabled={!canRedo}
                    onClick={handleRedo}
                    className="h-7 px-2 rounded-md border border-stone-300 bg-white hover:bg-stone-100 text-[11px] font-bold disabled:opacity-35 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Redo2 className="w-3 h-3" /> إعادة
                  </button>
                  <button
                    type="button"
                    disabled={historyIndex === 0}
                    onClick={() => jumpToHistoryIndex(0)}
                    className="h-7 px-2.5 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 text-[11px] font-bold disabled:opacity-35 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> إرجاع للأصل
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pt-1">
                {historyEntries.map((entry, idx) => {
                  const isCurrent = idx === historyIndex;
                  const isFuture = idx > historyIndex;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => jumpToHistoryIndex(idx)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition cursor-pointer ${
                        isCurrent
                          ? 'bg-stone-900 text-amber-300 border-stone-900 font-bold'
                          : isFuture
                            ? 'bg-stone-50 text-stone-400 border-dashed border-stone-300 hover:text-stone-700'
                            : 'bg-[#FAF8F4] text-stone-700 border-stone-200 hover:border-amber-400 hover:bg-amber-50/70'
                      }`}
                    >
                      <span className="font-mono text-[10px] opacity-70 ml-1">#{idx}</span>
                      <span>{entry.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Interactive Waveform Studio Deck */}
          <div className="rounded-xl bg-[#181614] border border-stone-800 overflow-hidden shadow-inner">
            <div className="px-3 py-2 bg-[#23201D] border-b border-stone-800 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-200">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={togglePlay}
                  className="h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-stone-950 font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                  <span>{isPlaying ? 'إيقاف' : 'معاينة'}</span>
                </button>
                <span dir="ltr" className="px-2 py-1 rounded bg-black/35 font-mono text-[11px] text-amber-300">
                  {formatTimeDetailed(currentTime)} / {formatTimeDetailed(durationSec)}
                </span>
                <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-black/25 text-[11px] text-stone-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skipPreviewEnabled}
                    onChange={(e) => setSkipPreviewEnabled(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <span>تخطي المناطق المقصوصة أثناء المعاينة</span>
                </label>
              </div>

              <div className="flex items-center gap-1">
                {dragSelection && (
                  <button
                    type="button"
                    onClick={() => {
                      pushManualCuts(
                        mergeAudioCutRanges([...manualCuts, dragSelection], durationSec),
                        `قص التحديد (${(dragSelection.endSec - dragSelection.startSec).toFixed(1)}ث)`
                      );
                      setDragSelection(null);
                    }}
                    className="h-7 px-2.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Scissors className="w-3 h-3" />
                    <span>
                      قص التحديد ({(dragSelection.endSec - dragSelection.startSec).toFixed(1)}ث)
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={handleUndo}
                  title="تراجع (Ctrl+Z)"
                  className="h-7 w-7 rounded bg-white/10 hover:bg-white/20 disabled:opacity-30 inline-flex items-center justify-center cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={handleRedo}
                  title="إعادة (Ctrl+Y)"
                  className="h-7 w-7 rounded bg-white/10 hover:bg-white/20 disabled:opacity-30 inline-flex items-center justify-center cursor-pointer"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(1, z / 2))}
                  disabled={zoom <= 1}
                  title="تصغير الموجة"
                  className="h-7 w-7 rounded bg-white/10 hover:bg-white/20 disabled:opacity-30 inline-flex items-center justify-center cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="text-[10.5px] font-mono text-stone-400 px-1">{zoom}x</span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(8, z * 2))}
                  disabled={zoom >= 8}
                  title="تكبير الموجة"
                  className="h-7 w-7 rounded bg-white/10 hover:bg-white/20 disabled:opacity-30 inline-flex items-center justify-center cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div
              ref={scrollWrapRef}
              dir="ltr"
              className="relative overflow-x-auto bg-[#181614]"
            >
              {loadingWave && (
                <div className="h-[152px] flex items-center justify-center gap-2 text-xs text-stone-400">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                  <span>جاري قراءة الموجة الصوتية عبر FFmpeg...</span>
                </div>
              )}
              {waveError && !loadingWave && (
                <div className="h-[152px] flex items-center justify-center text-xs text-rose-400 px-4">
                  {waveError}
                </div>
              )}
              {!loadingWave && !waveError && (
                <canvas
                  ref={canvasRef}
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={handleCanvasPointerUp}
                  className="block cursor-crosshair select-none"
                />
              )}
            </div>

            <div className="px-3 py-1.5 bg-[#201D1A] border-t border-stone-800 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-stone-400">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> صوت مسموع
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-400/70 inline-block" /> صمت مكتشف
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-rose-500/75 inline-block" /> قص يدوي
                </span>
              </div>
              <span>انقر للقفز • اسحب فوق الموجة لتحديد منطقة قص • اختصارات: Space / [ / ] / Delete / Ctrl+Z</span>
            </div>
          </div>

          {/* Studio Tool Tabs */}
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#EFE9DC] border border-[#DDD3C3]">
            <button
              type="button"
              onClick={() => setActiveTab('silence')}
              className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition ${
                activeTab === 'silence'
                  ? 'bg-stone-900 text-white shadow-xs'
                  : 'text-stone-700 hover:bg-white/70'
              }`}
            >
              <Waves className="w-3.5 h-3.5" />
              <span>إزالة الصمت اللطيفة {activeSilenceCount > 0 ? `(${activeSilenceCount})` : ''}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('cut')}
              className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition ${
                activeTab === 'cut'
                  ? 'bg-stone-900 text-white shadow-xs'
                  : 'text-stone-700 hover:bg-white/70'
              }`}
            >
              <Scissors className="w-3.5 h-3.5" />
              <span>القص والتقليم اليدوي {manualCuts.length > 0 ? `(${manualCuts.length})` : ''}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('polish')}
              className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition ${
                activeTab === 'polish'
                  ? 'bg-stone-900 text-white shadow-xs'
                  : 'text-stone-700 hover:bg-white/70'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>المعالجة وجودة الإخراج</span>
            </button>
          </div>

          {/* TAB 1: GENTLE SILENCE REMOVER */}
          {activeTab === 'silence' && (
            <div className="p-4 rounded-xl bg-white border border-[#DFD7C8] space-y-3">
              {/* Presets */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {TILAWA_SILENCE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      commitChange(
                        {
                          selectedPresetId: p.id,
                          noiseDb: p.noiseDb,
                          minDurationSec: p.minDurationSec,
                          keepPauseSec: p.keepPauseSec,
                          fadeEdgeMs: p.fadeEdgeMs,
                        },
                        `قالب صمت: ${p.label}`
                      );
                    }}
                    className={`p-2.5 rounded-xl border text-right transition cursor-pointer ${
                      selectedPresetId === p.id
                        ? 'bg-amber-50 border-amber-400 ring-1 ring-amber-300'
                        : 'bg-[#FAF8F4] hover:bg-amber-50/40 border-stone-200'
                    }`}
                  >
                    <div className="text-xs font-bold text-stone-900">{p.label}</div>
                    <div className="text-[10.5px] text-stone-600 mt-0.5 leading-snug">
                      {p.description}
                    </div>
                  </button>
                ))}
              </div>

              {/* Fine sliders */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                <label className="space-y-1 text-[11px] font-bold text-stone-700">
                  <div className="flex justify-between">
                    <span>حساسية الهدوء (dB)</span>
                    <span dir="ltr" className="font-mono text-amber-800">{noiseDb} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-55}
                    max={-20}
                    step={1}
                    value={noiseDb}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      commitChange({ noiseDb: v }, `حساسية الصمت ${v} dB`, 'noiseDb');
                    }}
                    className="w-full accent-amber-600"
                  />
                  <span className="block text-[10px] font-normal text-stone-500">
                    أقل (مثل -44) = أحفظ للنفَس والهمس
                  </span>
                </label>

                <label className="space-y-1 text-[11px] font-bold text-stone-700">
                  <div className="flex justify-between">
                    <span>أقل مدة سكتة تُقص</span>
                    <span dir="ltr" className="font-mono text-amber-800">{minDurationSec.toFixed(1)}s</span>
                  </div>
                  <input
                    type="range"
                    min={0.6}
                    max={5.0}
                    step={0.1}
                    value={minDurationSec}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      commitChange({ minDurationSec: v }, `أقل سكتة ${v.toFixed(1)}ث`, 'minDurationSec');
                    }}
                    className="w-full accent-amber-600"
                  />
                </label>

                <label className="space-y-1 text-[11px] font-bold text-stone-700">
                  <div className="flex justify-between">
                    <span>إبقاء وقف طبيعي</span>
                    <span dir="ltr" className="font-mono text-emerald-700">{keepPauseSec.toFixed(2)}s</span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={1.6}
                    step={0.05}
                    value={keepPauseSec}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      commitChange({ keepPauseSec: v }, `وقف طبيعي ${v.toFixed(2)}ث`, 'keepPauseSec');
                    }}
                    className="w-full accent-emerald-600"
                  />
                  <span className="block text-[10px] font-normal text-stone-500">
                    يُوزّع نصفها بعد الكلمة ونصفها قبل التالية
                  </span>
                </label>

                <label className="space-y-1 text-[11px] font-bold text-stone-700">
                  <div className="flex justify-between">
                    <span>نعومة الدمج (Crossfade)</span>
                    <span dir="ltr" className="font-mono text-sky-700">{fadeEdgeMs} ms</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={120}
                    step={5}
                    value={fadeEdgeMs}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      commitChange({ fadeEdgeMs: v }, `نعومة الدمج ${v}ms`, 'fadeEdgeMs');
                    }}
                    className="w-full accent-sky-600"
                  />
                  <span className="block text-[10px] font-normal text-stone-500">
                    يمنع الطقطقة والقطع الحاد بين الآيات
                  </span>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-stone-200/80">
                <button
                  type="button"
                  disabled={detectingSilence}
                  onClick={() => void handleDetectSilence()}
                  className="h-9 px-4 rounded-lg bg-emerald-800 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {detectingSilence ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Waves className="w-3.5 h-3.5" />
                  )}
                  <span>{detectingSilence ? 'جاري فحص التلاوة...' : 'فحص واكتشاف السكتات الطويلة'}</span>
                </button>

                {silences.length > 0 && (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-bold text-emerald-800">
                      محدد: {activeSilenceCount}/{silences.length} (توفير {activeSilenceSaved.toFixed(1)}ث)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        commitChange(
                          { silences: silences.map((s) => ({ ...s, enabled: true })) },
                          'تحديد كل السكتات'
                        )
                      }
                      className="px-2 py-1 rounded border border-stone-300 bg-white hover:bg-stone-100 text-[11px] font-semibold cursor-pointer"
                    >
                      تحديد الكل
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        commitChange(
                          { silences: silences.map((s) => ({ ...s, enabled: false })) },
                          'إلغاء كل السكتات'
                        )
                      }
                      className="px-2 py-1 rounded border border-stone-300 bg-white hover:bg-stone-100 text-[11px] font-semibold cursor-pointer"
                    >
                      إلغاء الكل
                    </button>
                  </div>
                )}
              </div>

              {silenceDetectedOnce && silences.length === 0 && (
                <div className="p-3 rounded-lg bg-stone-50 border border-stone-200 text-xs text-stone-600 text-center">
                  لا توجد سكتات طويلة تتجاوز {minDurationSec.toFixed(1)} ثانية تحت {noiseDb} dB. جرّب رفع الحساسية قليلاً (مثلاً -35 dB) أو تقليل المدة.
                </div>
              )}

              {silences.length > 0 && (
                <div className="max-h-44 overflow-y-auto divide-y divide-stone-100 border border-stone-200 rounded-lg">
                  {silences.map((s) => (
                    <div
                      key={s.id}
                      className={`px-3 py-1.5 flex items-center justify-between gap-2 text-xs ${
                        s.enabled ? 'bg-amber-50/50' : 'bg-white opacity-60'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          commitChange(
                            {
                              silences: silences.map((x) =>
                                x.id === s.id ? { ...x, enabled: !x.enabled } : x
                              ),
                            },
                            `${s.enabled ? 'استثناء' : 'تفعيل'} سكتة ${formatTimeDetailed(s.startSec)}`
                          )
                        }
                        className="inline-flex items-center gap-2 cursor-pointer"
                      >
                        {s.enabled ? (
                          <CheckSquare className="w-3.5 h-3.5 text-emerald-700" />
                        ) : (
                          <Square className="w-3.5 h-3.5 text-stone-400" />
                        )}
                        <span className="px-1.5 py-0.5 rounded bg-white border border-stone-200 text-[10px] font-bold text-stone-700">
                          {s.kind === 'leading'
                            ? 'بداية'
                            : s.kind === 'trailing'
                              ? 'نهاية'
                              : 'منتصف'}
                        </span>
                        <span dir="ltr" className="font-mono text-stone-800">
                          {formatTimeDetailed(s.startSec)} → {formatTimeDetailed(s.endSec)}
                        </span>
                        <span className="text-stone-500">
                          (سكتة {s.silenceDur.toFixed(1)}ث • يُختصر {s.savedSec.toFixed(1)}ث)
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          seekTo(Math.max(0, s.cutStartSec - 1.5));
                          if (audioRef.current) void audioRef.current.play().catch(() => {});
                        }}
                        className="px-2 py-0.5 rounded bg-stone-900 hover:bg-stone-800 text-white text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Play className="w-2.5 h-2.5 fill-current" />
                        <span>اسمع الانتقال</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: MANUAL CUT & TRIM */}
          {activeTab === 'cut' && (
            <div className="p-4 rounded-xl bg-white border border-[#DFD7C8] space-y-3">
              {/* Quick edge cutters */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-stone-800">قص سريع:</span>
                {[2, 3, 5].map((sec) => (
                  <button
                    key={`tail-${sec}`}
                    type="button"
                    onClick={() => handleCutLastSeconds(sec)}
                    className="h-8 px-2.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 text-[11px] font-bold cursor-pointer"
                  >
                    قص آخر {sec}ث
                  </button>
                ))}
                <div className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#FAF8F4] border border-stone-300">
                  <span className="text-[10.5px] text-stone-600">آخر</span>
                  <input
                    type="number"
                    min={0.2}
                    step={0.5}
                    value={quickTailSec}
                    onChange={(e) => setQuickTailSec(Math.max(0.2, Number(e.target.value) || 0.2))}
                    className="w-12 h-6 px-1 text-center text-xs font-mono bg-white border border-stone-300 rounded"
                  />
                  <button
                    type="button"
                    onClick={() => handleCutLastSeconds(quickTailSec)}
                    className="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer"
                  >
                    قص
                  </button>
                </div>

                <span className="text-stone-300">|</span>

                {[2, 3].map((sec) => (
                  <button
                    key={`head-${sec}`}
                    type="button"
                    onClick={() => handleCutFirstSeconds(sec)}
                    className="h-8 px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-[11px] font-bold cursor-pointer"
                  >
                    قص أول {sec}ث
                  </button>
                ))}
                <div className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#FAF8F4] border border-stone-300">
                  <span className="text-[10.5px] text-stone-600">أول</span>
                  <input
                    type="number"
                    min={0.2}
                    step={0.5}
                    value={quickHeadSec}
                    onChange={(e) => setQuickHeadSec(Math.max(0.2, Number(e.target.value) || 0.2))}
                    className="w-12 h-6 px-1 text-center text-xs font-mono bg-white border border-stone-300 rounded"
                  />
                  <button
                    type="button"
                    onClick={() => handleCutFirstSeconds(quickHeadSec)}
                    className="text-[11px] font-bold text-amber-800 hover:underline cursor-pointer"
                  >
                    قص
                  </button>
                </div>
              </div>

              {/* Manual exact range adder */}
              <div className="p-3 rounded-xl bg-[#FAF8F4] border border-[#E4DDD0] flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-[10.5px] font-bold text-stone-600 mb-1">من (ث أو m:ss.d)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={customCutStart}
                    onChange={(e) => setCustomCutStart(e.target.value)}
                    placeholder={formatTimeDetailed(Math.max(0, currentTime))}
                    className="w-28 h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] font-bold text-stone-600 mb-1">إلى (ث أو m:ss.d)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={customCutEnd}
                    onChange={(e) => setCustomCutEnd(e.target.value)}
                    placeholder={formatTimeDetailed(durationSec)}
                    className="w-28 h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-mono"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddCustomCut}
                  className="h-8 px-3 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة منطقة قص</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCustomCutStart(formatTimeDetailed(currentTime))}
                  className="h-8 px-2.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-[11px] font-semibold cursor-pointer"
                >
                  البداية = المؤشر
                </button>
                <button
                  type="button"
                  onClick={() => setCustomCutEnd(formatTimeDetailed(currentTime))}
                  className="h-8 px-2.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-[11px] font-semibold cursor-pointer"
                >
                  النهاية = المؤشر
                </button>
                {manualCuts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => pushManualCuts([], 'مسح كل القص اليدوي')}
                    className="h-8 px-2.5 rounded-lg bg-white hover:bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer mr-auto"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>مسح الكل</span>
                  </button>
                )}
              </div>

              {manualCuts.length === 0 ? (
                <p className="text-xs text-stone-500 text-center py-3">
                  لا توجد مناطق قص يدوية بعد. اسحب فوق الموجة الصوتية أو استخدم أزرار «قص آخر ٣ث».
                </p>
              ) : (
                <div className="max-h-40 overflow-y-auto divide-y divide-stone-100 border border-stone-200 rounded-lg">
                  {manualCuts.map((c, idx) => (
                    <div key={`${c.startSec}-${c.endSec}-${idx}`} className="px-3 py-1.5 flex items-center justify-between text-xs bg-rose-50/40">
                      <div className="flex items-center gap-2">
                        <Scissors className="w-3.5 h-3.5 text-rose-600" />
                        <span dir="ltr" className="font-mono font-bold text-stone-800">
                          {formatTimeDetailed(c.startSec)} → {formatTimeDetailed(c.endSec)}
                        </span>
                        <span className="text-stone-500">({(c.endSec - c.startSec).toFixed(1)}ث)</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            seekTo(Math.max(0, c.startSec - 1.5));
                            if (audioRef.current) void audioRef.current.play().catch(() => {});
                          }}
                          className="px-2 py-0.5 rounded bg-stone-900 text-white text-[10.5px] font-bold cursor-pointer"
                        >
                          معاينة
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            pushManualCuts(
                              manualCuts.filter((_, i) => i !== idx),
                              `إزالة قص ${formatTimeDetailed(c.startSec)}`
                            )
                          }
                          className="p-1 rounded hover:bg-rose-100 text-rose-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: POLISH & EXPORT */}
          {activeTab === 'polish' && (
            <div className="p-4 rounded-xl bg-white border border-[#DFD7C8] grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-3">
                <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#FAF8F4] border border-stone-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={normalize}
                    onChange={(e) => {
                      const next = e.target.checked;
                      commitChange(
                        { normalize: next },
                        next ? 'تفعيل توحيد الصوت (Normalize)' : 'إلغاء توحيد الصوت (Normalize)'
                      );
                    }}
                    className="mt-0.5 accent-emerald-700"
                  />
                  <div>
                    <div className="text-xs font-bold text-stone-900">توحيد مستوى الصوت (Loudness Normalize)</div>
                    <div className="text-[10.5px] text-stone-500">يوازن الصوت المنخفض والعالي بمعيار EBU R128 (-16 LUFS)</div>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#FAF8F4] border border-stone-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={denoise}
                    onChange={(e) => {
                      const next = e.target.checked;
                      commitChange(
                        { denoise: next },
                        next ? 'تفعيل تنقية الضوضاء (Denoise)' : 'إلغاء تنقية الضوضاء (Denoise)'
                      );
                    }}
                    className="mt-0.5 accent-emerald-700"
                  />
                  <div>
                    <div className="text-xs font-bold text-stone-900">تنقية الضوضاء اللطيفة (Denoise للتسجيلات القديمة)</div>
                    <div className="text-[10.5px] text-stone-500">يزيل الهمهمة والهسيس الخفيف (High-pass 80Hz + afftdn)</div>
                  </div>
                </label>

                <label className="block space-y-1 text-[11px] font-bold text-stone-700">
                  <div className="flex justify-between">
                    <span className="inline-flex items-center gap-1"><Volume2 className="w-3.5 h-3.5" /> رفع/خفض الصوت (Gain)</span>
                    <span dir="ltr" className="font-mono text-amber-800">{gainDb >= 0 ? `+${gainDb}` : gainDb} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={gainDb}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      commitChange(
                        { gainDb: v },
                        `مستوى الصوت ${v >= 0 ? `+${v}` : v} dB`,
                        'gainDb'
                      );
                    }}
                    className="w-full accent-amber-600"
                  />
                </label>
              </div>

              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="space-y-1 text-[11px] font-bold text-stone-700">
                    <div className="flex justify-between">
                      <span>تلاشي البداية</span>
                      <span dir="ltr" className="font-mono">{fadeInSec.toFixed(1)}s</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={4}
                      step={0.1}
                      value={fadeInSec}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        commitChange({ fadeInSec: v }, `تلاشي البداية ${v.toFixed(1)}ث`, 'fadeInSec');
                      }}
                      className="w-full accent-sky-600"
                    />
                  </label>
                  <label className="space-y-1 text-[11px] font-bold text-stone-700">
                    <div className="flex justify-between">
                      <span>تلاشي النهاية</span>
                      <span dir="ltr" className="font-mono">{fadeOutSec.toFixed(1)}s</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={4}
                      step={0.1}
                      value={fadeOutSec}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        commitChange({ fadeOutSec: v }, `تلاشي النهاية ${v.toFixed(1)}ث`, 'fadeOutSec');
                      }}
                      className="w-full accent-sky-600"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="space-y-1 text-[11px] font-bold text-stone-700">
                    <span>السرعة الدائمة (atempo)</span>
                    <select
                      value={speed}
                      onChange={(e) => {
                        const v = Number(e.target.value) || 1;
                        commitChange({ speed: v }, `تغيير السرعة إلى ${v}x`);
                      }}
                      className="w-full h-8 px-2 rounded-lg bg-[#FAF8F4] border border-stone-300 text-xs font-bold"
                    >
                      <option value={0.75}>0.75x (أبطأ للحفظ)</option>
                      <option value={0.85}>0.85x</option>
                      <option value={1}>1.0x (طبيعي)</option>
                      <option value={1.1}>1.1x</option>
                      <option value={1.2}>1.2x</option>
                      <option value={1.25}>1.25x</option>
                      <option value={1.5}>1.5x (سريع)</option>
                    </select>
                  </label>
                  <label className="space-y-1 text-[11px] font-bold text-stone-700">
                    <span>جودة الضغط (Opus)</span>
                    <select
                      value={bitrateKbps}
                      onChange={(e) => {
                        const v = Number(e.target.value) || 24;
                        commitChange({ bitrateKbps: v }, `تغيير الجودة إلى Opus ${v}k`);
                      }}
                      className="w-full h-8 px-2 rounded-lg bg-[#FAF8F4] border border-stone-300 text-xs font-bold"
                    >
                      <option value={12}>12 kbps (أصغر حجم)</option>
                      <option value={16}>16 kbps (اقتصادي)</option>
                      <option value={24}>24 kbps (الافتراضي · ممتاز)</option>
                      <option value={32}>32 kbps (أعلى وضوح)</option>
                    </select>
                  </label>
                </div>

                <label className="block space-y-1 text-[11px] font-bold text-stone-700">
                  <div className="flex justify-between">
                    <span>نعومة وصل القصّات (Crossfade)</span>
                    <span dir="ltr" className="font-mono text-sky-700">{fadeEdgeMs} ms</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={150}
                    step={5}
                    value={fadeEdgeMs}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      commitChange({ fadeEdgeMs: v }, `نعومة الدمج ${v}ms`, 'fadeEdgeMs');
                    }}
                    className="w-full accent-sky-600"
                  />
                </label>
              </div>
            </div>
          )}
          {/* Pre-Submit Rendered Final Preview (Actual FFmpeg A/B Player) */}
          <div className="p-3.5 rounded-xl bg-[#F4F0E8] border border-[#D8CEBC] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Headphones className="w-4 h-4 text-emerald-800 shrink-0" />
                <span className="text-xs font-bold text-stone-900">
                  معاينة النتيجة النهائية قبل الحفظ (تشمل Denoise / Normalize / الصوت / القص والدمج)
                </span>
                {isPreviewStale && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold">
                    تغيّرت الإعدادات — أعد المعاينة
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={renderingPreview || processing}
                onClick={() => void handleRenderFinalPreview()}
                className="h-8 px-3.5 rounded-lg bg-emerald-800 hover:bg-emerald-700 text-white text-[11.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {renderingPreview ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Headphones className="w-3.5 h-3.5" />
                )}
                <span>
                  {renderingPreview
                    ? 'جاري تجهيز المعاينة الفعلية...'
                    : previewBlobUrl
                      ? 'تحديث معاينة النتيجة'
                      : 'استماع للنتيجة النهائية قبل الحفظ'}
                </span>
              </button>
            </div>

            {activeChangeBadges.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10.5px] font-bold text-stone-600">التعديلات النشطة:</span>
                {activeChangeBadges.map((b) => (
                  <span
                    key={b}
                    className="px-2 py-0.5 rounded-md bg-white border border-stone-300 text-[10.5px] font-semibold text-stone-800"
                  >
                    {b}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-stone-500">
                لم يتم تفعيل أي قص أو معالجة بعد — يمكنك ضبط الإعدادات بالأعلى ثم الضغط على معاينة النتيجة.
              </p>
            )}

            {previewBlobUrl && previewMeta && (
              <TilawaPreviewAbWaveform
                processedBlobUrl={previewBlobUrl}
                processedBlob={previewBlob}
                originalAudioUrl={buildTilawaStreamUrl(clip.filePath)}
                originalPeaks={peaks}
                originalDurationSec={previewMeta.originalDurationSec}
                newDurationSec={previewMeta.newDurationSec}
                savedSec={previewMeta.savedSec}
                abMode={previewAbMode}
                onChangeAbMode={setPreviewAbMode}
                onBeforePlay={() => {
                  if (audioRef.current) audioRef.current.pause();
                }}
              />
            )}
          </div>
        </div>

        {/* Footer Save & Phone Re-upload Options */}
        <div className="px-5 py-3 bg-[#F2ECE1] border-t border-[#DDD3C3] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-1.5 font-bold text-stone-900 cursor-pointer">
              <input
                type="radio"
                name="tilawa-save-mode"
                checked={saveMode === 'replace'}
                onChange={() => setSaveMode('replace')}
                className="accent-stone-900"
              />
              <span>استبدال المقطع الحالي (لتحديثه بالهاتف)</span>
            </label>
            <label className="inline-flex items-center gap-1.5 font-semibold text-stone-700 cursor-pointer">
              <input
                type="radio"
                name="tilawa-save-mode"
                checked={saveMode === 'new_copy'}
                onChange={() => setSaveMode('new_copy')}
                className="accent-stone-900"
              />
              <span>حفظ كنسخة جديدة</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-sky-800 cursor-pointer">
              <input
                type="checkbox"
                checked={openCloudAfterSave}
                onChange={(e) => setOpenCloudAfterSave(e.target.checked)}
                className="accent-sky-700"
              />
              <Smartphone className="w-3.5 h-3.5" />
              <span>فتح مزامنة الهاتف بعد الحفظ</span>
            </label>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={processing}
              onClick={onClose}
              className="h-9 px-4 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-xs font-semibold text-stone-700 cursor-pointer disabled:opacity-50"
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={processing}
              onClick={() => void handleExport()}
              className="h-9 px-5 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {processing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>{processing ? 'جاري المعالجة والحفظ...' : 'حفظ التعديلات إلى Opus'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
