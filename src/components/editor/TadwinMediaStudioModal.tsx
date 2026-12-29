import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  Film,
  FolderOpen,
  Layers,
  Loader2,
  Music,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  Save,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  Waves,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { fileApi } from '../../services/fileApi';
import { formatMediaTimestamp, parseMediaTimestamp } from '../../utils/timestampHelpers';

export interface MediaStudioSavedResult {
  action: 'replace' | 'insert_new';
  url: string;
  fileName: string;
  extension: string;
  fileSize: number;
  durationSec: number;
  hasVideo: boolean;
  hasAudio: boolean;
  kind: 'video' | 'audio';
}

interface TadwinMediaStudioModalProps {
  isOpen: boolean;
  sourceUrl: string;
  mediaKind: 'video' | 'audio';
  title: string;
  onClose: () => void;
  onSavedToDocument: (result: MediaStudioSavedResult) => void;
}

interface TimelineSegment {
  id: string;
  startSec: number;
  endSec: number;
  keep: boolean;
}

interface MergeItem {
  id: string;
  source: string;
  label: string;
  kind: 'video' | 'audio';
  startSec: string;
  endSec: string;
  durationSec?: number;
}

interface VaultMediaItem {
  fileName: string;
  url: string;
  size: number;
  extension: string;
  kind: 'video' | 'audio';
}

type StudioTab = 'edit' | 'merge' | 'export';
type OutputFormat = 'video_mp4' | 'audio_opus' | 'audio_mp3' | 'audio_m4a';

function makeSegId() {
  return `seg_${Math.random().toString(36).slice(2, 9)}`;
}

function makeInitialSegments(dur: number): TimelineSegment[] {
  return dur > 0 ? [{ id: makeSegId(), startSec: 0, endSec: dur, keep: true }] : [];
}

function splitSegmentsAt(segs: TimelineSegment[], splitSec: number): TimelineSegment[] {
  const out: TimelineSegment[] = [];
  for (const s of segs) {
    if (splitSec > s.startSec + 0.12 && splitSec < s.endSec - 0.12) {
      out.push({ id: makeSegId(), startSec: s.startSec, endSec: splitSec, keep: s.keep });
      out.push({ id: makeSegId(), startSec: splitSec, endSec: s.endSec, keep: s.keep });
    } else {
      out.push(s);
    }
  }
  return out;
}

function applyCutRangesToSegments(
  segs: TimelineSegment[],
  cuts: Array<{ startSec: number; endSec: number }>
): TimelineSegment[] {
  let next = [...segs];
  for (const c of cuts) {
    if (c.endSec <= c.startSec + 0.08) continue;
    next = splitSegmentsAt(next, c.startSec);
    next = splitSegmentsAt(next, c.endSec);
    next = next.map((s) => {
      const mid = (s.startSec + s.endSec) / 2;
      if (mid >= c.startSec && mid <= c.endSec) {
        return { ...s, keep: false };
      }
      return s;
    });
  }
  return next;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatPrecise(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const base = formatMediaTimestamp(Math.floor(safe));
  const frac = Math.floor((safe - Math.floor(safe)) * 10);
  return `${base}.${frac}`;
}

export const TadwinMediaStudioModal: React.FC<TadwinMediaStudioModalProps> = ({
  isOpen,
  sourceUrl,
  mediaKind,
  title,
  onClose,
  onSavedToDocument,
}) => {
  const mediaRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);
  const dragStartRef = useRef<number | null>(null);
  const dragMovedRef = useRef(false);

  const [activeTab, setActiveTab] = useState<StudioTab>('edit');
  const [ffmpegAvailable, setFfmpegAvailable] = useState<boolean | null>(null);
  const [durationSec, setDurationSec] = useState(0);
  const [videoDims, setVideoDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [hasVideoStream, setHasVideoStream] = useState(mediaKind === 'video');
  const [peaks, setPeaks] = useState<number[]>([]);
  const [loadingPeaks, setLoadingPeaks] = useState(false);

  const [currentTime, setCurrentTime] = useState(0);
  const [hoverSec, setHoverSec] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [previewSpeed, setPreviewSpeed] = useState(1);
  const [skipDeletedLive, setSkipDeletedLive] = useState(true);
  const [zoom, setZoom] = useState(1);

  // Super intuitive CapCut-style split segments!
  const [segments, setSegments] = useState<TimelineSegment[]>([]);
  const [undoStack, setUndoStack] = useState<TimelineSegment[][]>([]);
  const [redoStack, setRedoStack] = useState<TimelineSegment[][]>([]);
  const [dragRange, setDragRange] = useState<{ startSec: number; endSec: number } | null>(null);
  const [manualStart, setManualStart] = useState('');
  const [manualEnd, setManualEnd] = useState('');
  const [quickTrimSec, setQuickTrimSec] = useState(3);
  const [detectingSilence, setDetectingSilence] = useState(false);

  // Merge queue
  const [mergeItems, setMergeItems] = useState<MergeItem[]>([]);
  const [vaultMediaList, setVaultMediaList] = useState<VaultMediaItem[]>([]);
  const [showVaultPicker, setShowVaultPicker] = useState(false);

  // Export & Polish options
  const [outputFormat, setOutputFormat] = useState<OutputFormat>(
    mediaKind === 'video' ? 'video_mp4' : 'audio_opus'
  );
  const [maxHeight, setMaxHeight] = useState<number>(0);
  const [crf, setCrf] = useState<number>(23);
  const [rotationDeg, setRotationDeg] = useState<number>(0);
  const [muteOutputAudio, setMuteOutputAudio] = useState(false);
  const [audioBitrate, setAudioBitrate] = useState<number>(mediaKind === 'video' ? 48 : 32);
  const [normalize, setNormalize] = useState(false);
  const [denoise, setDenoise] = useState(false);
  const [gainDb, setGainDb] = useState(0);
  const [exportSpeed, setExportSpeed] = useState(1);
  const [fadeInSec, setFadeInSec] = useState(0);
  const [fadeOutSec, setFadeOutSec] = useState(0);
  const [outputName, setOutputName] = useState('');

  const [processing, setProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    text: string;
    savedPath?: string;
    fileSize?: number;
  } | null>(null);

  // Initialize cleanly on open
  useEffect(() => {
    if (!isOpen) return;
    setActiveTab('edit');
    setCurrentTime(0);
    setHoverSec(null);
    setIsPlaying(false);
    setZoom(1);
    setSegments([]);
    setUndoStack([]);
    setRedoStack([]);
    setDragRange(null);
    setManualStart('');
    setManualEnd('');
    setErrorMsg(null);
    setStatusBanner(null);
    setShowVaultPicker(false);
    setOutputFormat(mediaKind === 'video' ? 'video_mp4' : 'audio_opus');
    setHasVideoStream(mediaKind === 'video');
    setMaxHeight(0);
    setCrf(23);
    setRotationDeg(0);
    setMuteOutputAudio(false);
    setNormalize(false);
    setDenoise(false);
    setGainDb(0);
    setExportSpeed(1);
    setFadeInSec(0);
    setFadeOutSec(0);
    setOutputName(title ? `${title}_edited` : 'media_edited');
    setMergeItems([
      {
        id: 'primary',
        source: sourceUrl,
        label: title || 'المقطع الحالي',
        kind: mediaKind,
        startSec: '',
        endSec: '',
      },
    ]);

    let cancelled = false;
    setLoadingPeaks(true);
    setPeaks([]);

    fetch('/api/media-studio/status')
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled) setFfmpegAvailable(Boolean(d?.available));
      })
      .catch(() => {
        if (!cancelled) setFfmpegAvailable(false);
      });

    fetch('/api/media-studio/probe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: sourceUrl }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (cancelled || !d?.success) return;
        if (d.durationSec > 0) {
          setDurationSec(d.durationSec);
          setSegments((prev) => (prev.length === 0 ? makeInitialSegments(d.durationSec) : prev));
        }
        setVideoDims({ w: d.width || 0, h: d.height || 0 });
        const hasV = Boolean(d.hasVideo);
        setHasVideoStream(hasV);
        if (!hasV) setOutputFormat('audio_opus');
        setMergeItems((prev) =>
          prev.map((m) => (m.id === 'primary' ? { ...m, durationSec: d.durationSec } : m))
        );
      })
      .catch(() => {});

    fetch('/api/media-studio/peaks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: sourceUrl, buckets: 360 }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (cancelled || !d?.success) return;
        if (Array.isArray(d.peaks)) setPeaks(d.peaks);
        if (d.durationSec > 0) {
          setDurationSec((prev) => prev || d.durationSec);
          setSegments((prev) => (prev.length === 0 ? makeInitialSegments(d.durationSec) : prev));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingPeaks(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, sourceUrl, mediaKind, title]);

  // Stop playback & clear on close
  useEffect(() => {
    if (!isOpen && mediaRef.current) {
      mediaRef.current.pause();
    }
  }, [isOpen]);

  useEffect(() => {
    if (mediaRef.current) mediaRef.current.playbackRate = previewSpeed;
  }, [previewSpeed]);

  useEffect(() => {
    if (mediaRef.current) mediaRef.current.muted = muted;
  }, [muted]);

  const commitSegments = useCallback(
    (next: TimelineSegment[]) => {
      setUndoStack((prev) => [...prev.slice(-49), segments]);
      setRedoStack([]);
      setSegments(next);
    },
    [segments]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s.slice(-49), segments]);
    setSegments(prev);
  }, [undoStack, segments]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s.slice(-49), segments]);
    setSegments(next);
  }, [redoStack, segments]);

  const keptSegments = useMemo(() => segments.filter((s) => s.keep), [segments]);
  const deletedSegments = useMemo(() => segments.filter((s) => !s.keep), [segments]);
  const keptTotalSec = useMemo(
    () => keptSegments.reduce((acc, s) => acc + Math.max(0, s.endSec - s.startSec), 0),
    [keptSegments]
  );
  const removedTotalSec = Math.max(0, durationSec - keptTotalSec);

  const activeSegmentIndex = useMemo(() => {
    return segments.findIndex((s) => currentTime >= s.startSec && currentTime <= s.endSec);
  }, [segments, currentTime]);

  const seekTo = useCallback(
    (sec: number) => {
      const clamped = Math.max(0, Math.min(durationSec || 999999, sec));
      setCurrentTime(clamped);
      if (mediaRef.current) mediaRef.current.currentTime = clamped;
    },
    [durationSec]
  );

  const togglePlay = useCallback(() => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      el.playbackRate = previewSpeed;
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [previewSpeed]);

  // Smooth 60fps playhead glide + live skipping of deleted segments
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      const el = mediaRef.current;
      if (el && !el.paused) {
        const t = el.currentTime || 0;
        if (skipDeletedLive && deletedSegments.length > 0) {
          const hit = deletedSegments.find((s) => t >= s.startSec && t < s.endSec - 0.04);
          if (hit) {
            const nextKept = keptSegments.find((k) => k.startSec >= hit.endSec - 0.04);
            if (nextKept) {
              el.currentTime = nextKept.startSec;
              setCurrentTime(nextKept.startSec);
            } else {
              el.pause();
              el.currentTime = keptSegments[0]?.startSec ?? 0;
              setCurrentTime(el.currentTime);
              return;
            }
          } else {
            setCurrentTime(t);
          }
        } else {
          setCurrentTime(t);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, skipDeletedLive, deletedSegments, keptSegments]);

  const handleSplitAtPlayhead = useCallback(() => {
    if (durationSec <= 0.3 || segments.length === 0) return;
    const splitPos = currentTime;
    const next = splitSegmentsAt(segments, splitPos);
    if (next.length === segments.length) {
      setStatusBanner({ text: 'حرّك المؤشر داخل أحد المقاطع لتقسيمه (ليس عند الحافة تماماً).' });
      return;
    }
    commitSegments(next);
    setStatusBanner({ text: `تم التقسيم عند ${formatPrecise(splitPos)} — انقر أي جزء لحذفه أو إبقائه.` });
  }, [durationSec, segments, currentTime, commitSegments]);

  const handleToggleSegmentKeep = useCallback(
    (segId: string) => {
      const next = segments.map((s) => (s.id === segId ? { ...s, keep: !s.keep } : s));
      if (!next.some((s) => s.keep)) {
        setErrorMsg('لا يمكن حذف كل المقاطع — أبقِ جزءاً واحداً على الأقل.');
        return;
      }
      setErrorMsg(null);
      commitSegments(next);
    },
    [segments, commitSegments]
  );

  const handleKeepOnlySegment = useCallback(
    (segId: string) => {
      setErrorMsg(null);
      commitSegments(segments.map((s) => ({ ...s, keep: s.id === segId })));
    },
    [segments, commitSegments]
  );

  // Keyboard shortcuts: Space, S (split!), Ctrl+Z, Ctrl+Y, Esc
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape' && !processing) {
        onClose();
      } else if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === 's' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekTo(currentTime + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekTo(currentTime - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, processing, onClose, togglePlay, handleSplitAtPlayhead, handleUndo, handleRedo, seekTo, currentTime]);

  // Draw crisp high-DPI studio timeline canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !isOpen || activeTab !== 'edit') return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const widthCss = Math.max(600, Math.round(860 * zoom));
    const heightCss = 136;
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

    ctx.fillStyle = '#141210';
    ctx.fillRect(0, 0, widthCss, heightCss);

    const rulerH = 22;
    const waveH = heightCss - rulerH;
    const midY = rulerH + waveH / 2;
    const dur = Math.max(durationSec, 0.01);

    // Ruler
    ctx.fillStyle = '#0d0c0b';
    ctx.fillRect(0, 0, widthCss, rulerH);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath();
    ctx.moveTo(0, rulerH - 0.5);
    ctx.lineTo(widthCss, rulerH - 0.5);
    ctx.stroke();

    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(214,211,209,0.78)';
    const ticks = Math.min(18, Math.max(6, Math.round(zoom * 8)));
    for (let i = 0; i <= ticks; i++) {
      const t = (dur * i) / ticks;
      const x = (t / dur) * widthCss;
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.beginPath();
      ctx.moveTo(x + 0.5, rulerH - 6);
      ctx.lineTo(x + 0.5, rulerH);
      ctx.stroke();
      if (x + 42 < widthCss) ctx.fillText(formatMediaTimestamp(t), x + 4, 14);
    }

    // Segment blocks backdrop + clear cut dividers
    for (let idx = 0; idx < segments.length; idx++) {
      const s = segments[idx];
      const x1 = (s.startSec / dur) * widthCss;
      const x2 = (s.endSec / dur) * widthCss;
      const w = Math.max(2, x2 - x1);
      ctx.fillStyle = s.keep ? 'rgba(16,185,129,0.10)' : 'rgba(244,63,94,0.22)';
      ctx.fillRect(x1, rulerH, w, waveH);

      // Divider line between segments
      if (idx > 0) {
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x1, rulerH);
        ctx.lineTo(x1, heightCss);
        ctx.stroke();
      }
      // Small segment number label
      if (w >= 34) {
        ctx.fillStyle = s.keep ? 'rgba(167,243,208,0.85)' : 'rgba(253,164,175,0.9)';
        ctx.font = '700 10px ui-sans-serif, system-ui, sans-serif';
        ctx.fillText(s.keep ? `#${idx + 1}` : `✕ #${idx + 1}`, x1 + 6, heightCss - 7);
      }
    }

    // Center axis
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(widthCss, midY);
    ctx.stroke();

    // Waveform bars colored by keep vs deleted
    const bars = peaks.length > 0 ? peaks : Array(120).fill(0.18);
    const slot = widthCss / bars.length;
    const barW = Math.max(1.2, slot - (slot > 3 ? 1 : 0.4));
    for (let i = 0; i < bars.length; i++) {
      const t = (i / bars.length) * dur;
      const seg = segments.find((s) => t >= s.startSec && t <= s.endSec);
      const isKept = seg ? seg.keep : true;
      const h = Math.max(3, (bars[i] || 0.04) * (waveH - 22));
      ctx.fillStyle = isKept ? '#34d399' : 'rgba(251,113,133,0.45)';
      ctx.fillRect(i * slot, midY - h / 2, barW, h);
    }

    // Drag selection preview
    if (dragRange && dragRange.endSec > dragRange.startSec + 0.1) {
      const x1 = (dragRange.startSec / dur) * widthCss;
      const x2 = (dragRange.endSec / dur) * widthCss;
      ctx.fillStyle = 'rgba(251,191,36,0.28)';
      ctx.fillRect(x1, rulerH, Math.max(2, x2 - x1), waveH);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x1 + 0.5, rulerH + 0.5, Math.max(2, x2 - x1) - 1, waveH - 1);
    }

    // Hover guide
    if (hoverSec !== null) {
      const hx = (hoverSec / dur) * widthCss;
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, rulerH);
      ctx.lineTo(hx, heightCss);
      ctx.stroke();
    }

    // Playhead
    const px = Math.max(0, Math.min(widthCss, (currentTime / dur) * widthCss));
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, rulerH);
    ctx.lineTo(px, heightCss);
    ctx.stroke();
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.moveTo(px - 5.5, rulerH);
    ctx.lineTo(px + 5.5, rulerH);
    ctx.lineTo(px, rulerH + 7);
    ctx.closePath();
    ctx.fill();
  }, [isOpen, activeTab, zoom, durationSec, peaks, segments, dragRange, hoverSec, currentTime]);

  const timeFromPointer = (e: React.PointerEvent<HTMLCanvasElement>): number => {
    const el = canvasRef.current;
    if (!el || durationSec <= 0) return 0;
    const rect = el.getBoundingClientRect();
    const r = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    return r * durationSec;
  };

  const handleCanvasDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const t = timeFromPointer(e);
    draggingRef.current = true;
    dragStartRef.current = t;
    dragMovedRef.current = false;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    seekTo(t);
  };

  const handleCanvasMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const t = timeFromPointer(e);
    setHoverSec(t);
    if (!draggingRef.current || dragStartRef.current === null) return;
    if (e.shiftKey) {
      // Shift+Drag selects an exact range to cut/keep
      dragMovedRef.current = true;
      setDragRange({
        startSec: Math.min(dragStartRef.current, t),
        endSec: Math.max(dragStartRef.current, t),
      });
    } else {
      // Normal drag scrubs the video smoothly!
      seekTo(t);
    }
  };

  const handleCanvasUp = () => {
    draggingRef.current = false;
    dragStartRef.current = null;
  };

  const handleAddManualCut = () => {
    const s = parseMediaTimestamp(manualStart);
    const e = parseMediaTimestamp(manualEnd);
    if (s === null || e === null || e <= s) {
      setErrorMsg('أدخل وقت بداية ونهاية صحيحين (مثال: 0:15 و 1:20).');
      return;
    }
    setErrorMsg(null);
    commitSegments(applyCutRangesToSegments(segments, [{ startSec: s, endSec: e }]));
    setManualStart('');
    setManualEnd('');
  };

  const handleAutoDetectSilence = async () => {
    if (detectingSilence || segments.length === 0) return;
    setDetectingSilence(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/media-studio/detect-silence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: sourceUrl, noiseDb: -38, minDurationSec: 2.0 }),
      });
      const data = await res.json();
      if (!data?.success || !Array.isArray(data.silences)) {
        setErrorMsg(data?.error || 'تعذر كشف فترات الصمت');
        return;
      }
      if (data.silences.length === 0) {
        setStatusBanner({ text: 'لا توجد فترات صمت طويلة (> 2 ثانية) في هذا المقطع.' });
        return;
      }
      const padded = data.silences
        .map((s: { startSec: number; endSec: number }) => ({
          startSec: s.startSec + 0.35,
          endSec: s.endSec - 0.35,
        }))
        .filter((r: { startSec: number; endSec: number }) => r.endSec > r.startSec + 0.25);
      commitSegments(applyCutRangesToSegments(segments, padded));
      setStatusBanner({
        text: `تم رصد ${padded.length} فترة صمت وتعليمها بالحذف تلقائياً — يمكنك مراجعتها أو إلغاء أي منها بنقرة واحدة.`,
      });
    } catch {
      setErrorMsg('تعذر الاتصال بخدمة كشف الصمت');
    } finally {
      setDetectingSilence(false);
    }
  };

  const openVaultMediaPicker = async () => {
    setShowVaultPicker((v) => !v);
    if (vaultMediaList.length === 0) {
      try {
        const res = await fetch('/api/media-studio/vault-media');
        const data = await res.json();
        if (data?.success && Array.isArray(data.items)) setVaultMediaList(data.items);
      } catch {}
    }
  };

  const handleBrowseExternalMergeClip = async () => {
    try {
      const res = await fileApi.browse({
        multiple: true,
        filterPreset: 'media',
        title: 'اختيار ملفات فيديو أو صوت للدمج',
      });
      if (!res.cancelled && res.files.length > 0) {
        const added: MergeItem[] = res.files.map((f) => ({
          id: `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          source: f.path,
          label: f.name,
          kind: /\.(mp3|wav|m4a|ogg|opus|aac|flac)$/i.test(f.name) ? 'audio' : 'video',
          startSec: '',
          endSec: '',
        }));
        setMergeItems((prev) => [...prev, ...added]);
      }
    } catch {
      setErrorMsg('تعذر فتح نافذة اختيار الملفات');
    }
  };

  const handleRunProcess = async (mode: 'replace' | 'insert_new' | 'export') => {
    if (processing) return;
    setErrorMsg(null);
    setStatusBanner(null);

    const payloadSegs: Array<{ source: string; startSec?: number; endSec?: number }> = [];
    if (activeTab === 'merge' || mergeItems.length > 1) {
      for (const item of mergeItems) {
        const s = item.startSec.trim() ? parseMediaTimestamp(item.startSec) : null;
        const e = item.endSec.trim() ? parseMediaTimestamp(item.endSec) : null;
        if (item.startSec.trim() && s === null) {
          setErrorMsg(`وقت بداية غير صالح في المقطع «${item.label}»`);
          return;
        }
        if (item.endSec.trim() && e === null) {
          setErrorMsg(`وقت نهاية غير صالح في المقطع «${item.label}»`);
          return;
        }
        if (item.id === 'primary' && s === null && e === null && keptSegments.length > 0) {
          for (const k of keptSegments) {
            payloadSegs.push({ source: item.source, startSec: k.startSec, endSec: k.endSec });
          }
        } else {
          payloadSegs.push({
            source: item.source,
            ...(s !== null ? { startSec: s } : {}),
            ...(e !== null ? { endSec: e } : {}),
          });
        }
      }
    } else if (keptSegments.length > 0) {
      for (const k of keptSegments) {
        payloadSegs.push({ source: sourceUrl, startSec: k.startSec, endSec: k.endSec });
      }
    } else {
      setErrorMsg('لا توجد مقاطع محفوظة للتصدير.');
      return;
    }

    setProcessing(true);
    if (mediaRef.current) mediaRef.current.pause();

    try {
      // Frame-accurate re-encode whenever user split/trimmed so cuts are ALWAYS exact (never skewed to distant keyframes!)
      const res = await fetch('/api/media-studio/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          segments: payloadSegs,
          outputFormat,
          saveMode: mode === 'export' ? 'export' : 'vault',
          outputName: outputName.trim() || undefined,
          fastCopy: false,
          maxHeight,
          crf,
          rotationDeg,
          muteAudio: muteOutputAudio,
          audioBitrateKbps: audioBitrate,
          normalize,
          denoise,
          gainDb,
          speed: exportSpeed,
          fadeInSec,
          fadeOutSec,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setErrorMsg(data?.error || 'فشلت معالجة الفيديو/الصوت');
        return;
      }

      if (mode === 'export') {
        setStatusBanner({
          text: `تم التصدير إلى جهازك: ${data.fileName}`,
          savedPath: data.savedPath,
          fileSize: data.fileSize,
        });
      } else {
        onSavedToDocument({
          action: mode,
          url: data.url,
          fileName: data.fileName,
          extension: data.extension,
          fileSize: data.fileSize,
          durationSec: data.durationSec || 0,
          hasVideo: Boolean(data.hasVideo),
          hasAudio: Boolean(data.hasAudio),
          kind: data.hasVideo && outputFormat === 'video_mp4' ? 'video' : 'audio',
        });
        onClose();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'حدث خطأ أثناء المعالجة والتصدير');
    } finally {
      setProcessing(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      dir="rtl"
      data-media-interactive="true"
      className="fixed inset-0 z-50 bg-[#1C1610]/70 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
      onClick={() => {
        if (!processing) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-6xl max-h-[95vh] rounded-2xl bg-[#FAF8F4] border border-[#D8CEBC] shadow-2xl flex flex-col overflow-hidden font-sans"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="px-5 py-2.5 bg-[#F1ECE2] border-b border-[#DCD2C1] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#EFE4D1] border border-[#CDB58F] text-[#7A4416] flex items-center justify-center shrink-0">
              {mediaKind === 'video' ? <Film size={16} /> : <Music size={16} />}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-extrabold text-stone-900 truncate">
                استوديو التحرير — {title || 'مقطع محلي'}
              </h2>
              <div className="text-[11px] text-stone-600 flex items-center gap-2 flex-wrap">
                <span>
                  الأصلية: <strong dir="ltr" className="font-mono">{formatPrecise(durationSec)}</strong>
                </span>
                <span>→</span>
                <span className="text-emerald-800 font-bold">
                  النهائية: <strong dir="ltr" className="font-mono">{formatPrecise(keptTotalSec)}</strong>
                </span>
                {removedTotalSec > 0.1 && (
                  <span className="px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 font-bold text-[10.5px]">
                    حُذف <span dir="ltr" className="font-mono">{formatPrecise(removedTotalSec)}</span>
                  </span>
                )}
                {videoDims.w > 0 && (
                  <span dir="ltr" className="font-mono text-stone-500">
                    {videoDims.w}×{videoDims.h}
                  </span>
                )}
                {ffmpegAvailable === false && (
                  <span className="text-rose-700 font-bold">• FFmpeg غير متوفر</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              title="تراجع (Ctrl+Z)"
              className="h-8 px-2.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-xs font-bold inline-flex items-center gap-1 disabled:opacity-35 cursor-pointer"
            >
              <Undo2 size={13} />
              <span>تراجع</span>
            </button>
            <button
              type="button"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              title="إعادة (Ctrl+Y)"
              className="h-8 w-8 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 inline-flex items-center justify-center disabled:opacity-35 cursor-pointer"
            >
              <Redo2 size={13} />
            </button>
            <button
              type="button"
              disabled={processing}
              onClick={onClose}
              className="h-8 w-8 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 inline-flex items-center justify-center cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
          {/* Cinema Monitor + Easy Split Transport */}
          <div className="rounded-xl bg-[#1E1813] border border-[#423428] overflow-hidden shadow-inner">
            {mediaKind === 'video' && hasVideoStream ? (
              <video
                ref={mediaRef}
                src={sourceUrl}
                preload="metadata"
                onClick={togglePlay}
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d) && d > 0) {
                    setDurationSec((prev) => prev || d);
                    setSegments((prev) => (prev.length === 0 ? makeInitialSegments(d) : prev));
                  }
                }}
                onTimeUpdate={(e) => {
                  if (!isPlaying) setCurrentTime(e.currentTarget.currentTime || 0);
                }}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                className="w-full max-h-[270px] object-contain bg-[#18130F] mx-auto block cursor-pointer"
                style={{ transform: rotationDeg ? `rotate(${rotationDeg}deg)` : undefined }}
              />
            ) : (
              <audio
                ref={mediaRef as React.RefObject<HTMLAudioElement>}
                src={sourceUrl}
                preload="metadata"
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d) && d > 0) {
                    setDurationSec((prev) => prev || d);
                    setSegments((prev) => (prev.length === 0 ? makeInitialSegments(d) : prev));
                  }
                }}
                onTimeUpdate={(e) => {
                  if (!isPlaying) setCurrentTime(e.currentTarget.currentTime || 0);
                }}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                className="hidden"
              />
            )}

            {/* Super Clear Transport + Big Split Button */}
            <div className="px-3 py-2 bg-[#0d0c0b] border-t border-stone-800 flex flex-wrap items-center justify-between gap-2 text-stone-100">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={togglePlay}
                  className="h-8.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isPlaying ? <Pause size={14} /> : <Play size={14} className="fill-current" />}
                  <span>{isPlaying ? 'إيقاف' : 'تشغيل'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleSplitAtPlayhead}
                  title="تقسيم الفيديو عند المؤشر الحالي (اختصار: S)"
                  className="h-8.5 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-stone-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Scissors size={14} />
                  <span>تقسيم هنا (S)</span>
                </button>

                <button type="button" dir="ltr" onClick={() => seekTo(currentTime - 5)} className="h-8 px-2 rounded bg-stone-800 hover:bg-stone-700 text-[11px] font-mono cursor-pointer">−5s</button>
                <button type="button" dir="ltr" onClick={() => seekTo(currentTime - 1)} className="h-8 px-2 rounded bg-stone-800 hover:bg-stone-700 text-[11px] font-mono cursor-pointer">−1s</button>
                <button type="button" dir="ltr" onClick={() => seekTo(currentTime + 1)} className="h-8 px-2 rounded bg-stone-800 hover:bg-stone-700 text-[11px] font-mono cursor-pointer">+1s</button>
                <button type="button" dir="ltr" onClick={() => seekTo(currentTime + 5)} className="h-8 px-2 rounded bg-stone-800 hover:bg-stone-700 text-[11px] font-mono cursor-pointer">+5s</button>

                <span dir="ltr" className="px-2.5 font-mono text-xs tabular-nums text-amber-300 font-bold">
                  {formatPrecise(currentTime)} <span className="text-stone-500 font-normal">/ {formatPrecise(durationSec)}</span>
                </span>
              </div>

              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-stone-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skipDeletedLive}
                    onChange={(e) => setSkipDeletedLive(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <span>تخطي المحذوف</span>
                </label>
                <select
                  value={previewSpeed}
                  onChange={(e) => setPreviewSpeed(Number(e.target.value))}
                  dir="ltr"
                  className="h-7.5 px-1.5 rounded bg-stone-800 border border-stone-700 text-[11px] font-mono text-stone-100 cursor-pointer"
                >
                  {[0.75, 1, 1.25, 1.5, 2].map((s) => (
                    <option key={s} value={s}>{s}x</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  className="h-7.5 w-7.5 rounded bg-stone-800 hover:bg-stone-700 inline-flex items-center justify-center cursor-pointer"
                >
                  {muted ? <VolumeX size={13} className="text-rose-400" /> : <Volume2 size={13} />}
                </button>
              </div>
            </div>
          </div>

          {/* Mode Tabs */}
          <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[#EAE3D5] border border-[#D8CEBC]">
            <button
              type="button"
              onClick={() => setActiveTab('edit')}
              className={`flex-1 h-8 rounded-lg text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition ${
                activeTab === 'edit' ? 'bg-[#8A4A1F] text-[#FFFBF4]' : 'text-[#524234] hover:bg-[#EFE7D8]/70'
              }`}
            >
              <Scissors size={13} />
              <span>تقسيم وقص ({keptSegments.length}/{segments.length} محفوظ)</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('merge')}
              className={`flex-1 h-8 rounded-lg text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition ${
                activeTab === 'merge' ? 'bg-[#8A4A1F] text-[#FFFBF4]' : 'text-[#524234] hover:bg-[#EFE7D8]/70'
              }`}
            >
              <Layers size={13} />
              <span>دمج مقاطع ({mergeItems.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('export')}
              className={`flex-1 h-8 rounded-lg text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition ${
                activeTab === 'export' ? 'bg-[#8A4A1F] text-[#FFFBF4]' : 'text-[#524234] hover:bg-[#EFE7D8]/70'
              }`}
            >
              <SlidersHorizontal size={13} />
              <span>الصيغة والجودة والتحسين</span>
            </button>
          </div>

          {errorMsg && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">
              {errorMsg}
            </div>
          )}

          {statusBanner && (
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 size={14} />
                <span>{statusBanner.text}</span>
                {statusBanner.fileSize ? (
                  <span dir="ltr" className="font-mono text-[11px] opacity-80">
                    ({formatBytes(statusBanner.fileSize)})
                  </span>
                ) : null}
              </span>
              {statusBanner.savedPath && (
                <button
                  type="button"
                  onClick={() => void fileApi.revealInExplorer(statusBanner.savedPath!)}
                  className="px-2.5 py-1 rounded-lg bg-emerald-800 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <FolderOpen size={12} />
                  <span>إظهار في المجلد</span>
                </button>
              )}
            </div>
          )}

          {/* TAB 1: EFFORTLESS SPLIT & SEGMENTS */}
          {activeTab === 'edit' && (
            <div className="space-y-3 p-3.5 rounded-xl bg-white border border-[#DCD2C1]">
              {/* Top Timeline Helper Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <p className="text-stone-600 font-semibold">
                  حرّك المؤشر واضغط <strong className="text-amber-800">«تقسيم هنا (S)»</strong> لتقطيع الفيديو، ثم انقر أي جزء بالأسفل لإبقائه أو حذفه!
                  {hoverSec !== null && (
                    <span dir="ltr" className="mr-2 font-mono text-[11px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-700">
                      {formatPrecise(hoverSec)}
                    </span>
                  )}
                </p>

                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))} className="h-7 w-7 rounded bg-stone-100 hover:bg-stone-200 inline-flex items-center justify-center cursor-pointer">
                    <ZoomOut size={13} />
                  </button>
                  <span dir="ltr" className="text-[11px] font-mono text-stone-600 w-9 text-center">{zoom}x</span>
                  <button type="button" onClick={() => setZoom((z) => Math.min(8, Number((z + 0.5).toFixed(1))))} className="h-7 w-7 rounded bg-stone-100 hover:bg-stone-200 inline-flex items-center justify-center cursor-pointer">
                    <ZoomIn size={13} />
                  </button>
                </div>
              </div>

              {/* Waveform Canvas */}
              <div className="overflow-x-auto rounded-xl border border-[#423428] bg-[#1E1813]" dir="ltr">
                {loadingPeaks && (
                  <div className="px-3 py-1 text-[10.5px] text-amber-300 flex items-center gap-1.5">
                    <Loader2 size={11} className="animate-spin" />
                    <span>جاري قراءة الموجة الصوتية...</span>
                  </div>
                )}
                <canvas
                  ref={canvasRef}
                  onPointerDown={handleCanvasDown}
                  onPointerMove={handleCanvasMove}
                  onPointerUp={handleCanvasUp}
                  onPointerCancel={handleCanvasUp}
                  onPointerLeave={() => {
                    draggingRef.current = false;
                    setHoverSec(null);
                  }}
                  className="block cursor-ew-resize select-none touch-none"
                />
              </div>

              {/* Visual Segment Cards (1-click Keep / Cut!) */}
              {segments.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-extrabold text-stone-700">الأجزاء المقسمة ({segments.length}):</span>
                    {segments.length > 1 && (
                      <button
                        type="button"
                        onClick={() => commitSegments(makeInitialSegments(durationSec))}
                        className="text-stone-500 hover:text-stone-900 font-bold cursor-pointer"
                      >
                        دمج الكل وإعادة ضبط
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {segments.map((seg, idx) => {
                      const isCurrent = idx === activeSegmentIndex;
                      const segDur = Math.max(0, seg.endSec - seg.startSec);
                      return (
                        <div
                          key={seg.id}
                          className={`p-2 rounded-xl border flex items-center justify-between gap-2 transition ${
                            seg.keep
                              ? isCurrent
                                ? 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-200'
                                : 'bg-emerald-50/50 border-emerald-200 hover:border-emerald-400'
                              : 'bg-rose-50/60 border-rose-200 opacity-75'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => seekTo(seg.startSec)}
                            className="flex-1 min-w-0 text-right cursor-pointer"
                            title="انقر للقفز إلى بداية هذا الجزء"
                          >
                            <div className={`text-xs font-extrabold flex items-center gap-1.5 ${seg.keep ? 'text-emerald-950' : 'text-rose-800 line-through'}`}>
                              <span>جزء {idx + 1}</span>
                              <span dir="ltr" className="font-mono text-[10.5px] font-semibold opacity-80">
                                ({formatPrecise(segDur)})
                              </span>
                            </div>
                            <div dir="ltr" className="text-[10.5px] font-mono text-stone-600 text-right">
                              {formatPrecise(seg.startSec)} → {formatPrecise(seg.endSec)}
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            {segments.length > 1 && seg.keep && (
                              <button
                                type="button"
                                onClick={() => handleKeepOnlySegment(seg.id)}
                                title="احتفظ بهذا الجزء فقط واحذف الباقي"
                                className="h-7 px-2 rounded-lg bg-white hover:bg-emerald-100 border border-stone-200 text-[10px] font-bold text-stone-700 cursor-pointer"
                              >
                                فقط
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleToggleSegmentKeep(seg.id)}
                              className={`h-7 px-2.5 rounded-lg text-[10.5px] font-bold cursor-pointer ${
                                seg.keep
                                  ? 'bg-rose-100 hover:bg-rose-200 text-rose-800'
                                  : 'bg-emerald-700 hover:bg-emerald-800 text-white'
                              }`}
                            >
                              {seg.keep ? 'حذف' : 'إبقاء'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Quick Actions Strip */}
              <div className="pt-2 border-t border-stone-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  {dragRange && (
                    <button
                      type="button"
                      onClick={() => {
                        commitSegments(applyCutRangesToSegments(segments, [dragRange]));
                        setDragRange(null);
                      }}
                      className="h-7 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
                    >
                      حذف التحديد ({formatPrecise(dragRange.startSec)}–{formatPrecise(dragRange.endSec)})
                    </button>
                  )}
                  <input type="text" dir="ltr" value={manualStart} onChange={(e) => setManualStart(e.target.value)} placeholder="من 00:00" className="h-7 w-20 px-2 rounded-lg border border-stone-300 text-[11px] font-mono text-center" />
                  <input type="text" dir="ltr" value={manualEnd} onChange={(e) => setManualEnd(e.target.value)} placeholder="إلى 00:10" className="h-7 w-20 px-2 rounded-lg border border-stone-300 text-[11px] font-mono text-center" />
                  <button type="button" onClick={handleAddManualCut} className="h-7 px-2.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-white text-[11px] font-bold cursor-pointer">
                    حذف نطاق
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <input type="number" min={1} max={600} value={quickTrimSec} onChange={(e) => setQuickTrimSec(Math.max(1, Number(e.target.value) || 3))} className="h-7 w-14 px-1.5 rounded-lg border border-stone-300 text-[11px] font-mono text-center" />
                  <button
                    type="button"
                    onClick={() => commitSegments(applyCutRangesToSegments(segments, [{ startSec: 0, endSec: Math.min(durationSec, quickTrimSec) }]))}
                    className="h-7 px-2 rounded-lg bg-stone-100 hover:bg-stone-200 border border-stone-300 text-[11px] font-bold cursor-pointer"
                  >
                    حذف أول {quickTrimSec}ث
                  </button>
                  <button
                    type="button"
                    onClick={() => commitSegments(applyCutRangesToSegments(segments, [{ startSec: Math.max(0, durationSec - quickTrimSec), endSec: durationSec }]))}
                    className="h-7 px-2 rounded-lg bg-stone-100 hover:bg-stone-200 border border-stone-300 text-[11px] font-bold cursor-pointer"
                  >
                    حذف آخر {quickTrimSec}ث
                  </button>
                  <button
                    type="button"
                    disabled={detectingSilence}
                    onClick={() => void handleAutoDetectSilence()}
                    className="h-7 px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    {detectingSilence ? <Loader2 size={11} className="animate-spin" /> : <Waves size={11} />}
                    <span>رصد الصمت</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: MERGE */}
          {activeTab === 'merge' && (
            <div className="space-y-3 p-3.5 rounded-xl bg-white border border-[#DCD2C1]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-stone-800">
                  رتّب المقاطع للدمج بالتسلسل (يتم توحيد الدقة والصوت تلقائياً)
                </p>
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => void openVaultMediaPicker()} className="h-7 px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer">
                    <Plus size={12} />
                    <span>من مرفقات الخزانة</span>
                  </button>
                  <button type="button" onClick={() => void handleBrowseExternalMergeClip()} className="h-7 px-2.5 rounded-lg bg-[#8A4A1F] hover:bg-[#703B17] text-[#FFFBF4] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors">
                    <FolderOpen size={12} />
                    <span>ملف من الجهاز</span>
                  </button>
                </div>
              </div>

              {showVaultPicker && (
                <div className="p-2.5 rounded-lg bg-[#F7F3EB] border border-[#DFD5C5] max-h-40 overflow-y-auto space-y-1">
                  {vaultMediaList.length === 0 ? (
                    <div className="text-xs text-stone-500 text-center py-2">لا توجد ملفات وسائط أخرى في الخزانة</div>
                  ) : (
                    vaultMediaList.map((item) => (
                      <button
                        key={item.url}
                        type="button"
                        onClick={() => {
                          setMergeItems((prev) => [
                            ...prev,
                            {
                              id: `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                              source: item.url,
                              label: item.fileName,
                              kind: item.kind,
                              startSec: '',
                              endSec: '',
                            },
                          ]);
                          setShowVaultPicker(false);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-md bg-white hover:bg-amber-50 border border-stone-200 flex items-center justify-between text-xs cursor-pointer"
                      >
                        <span className="truncate font-semibold text-stone-800">{item.fileName}</span>
                        <span dir="ltr" className="text-[10.5px] font-mono text-stone-500 shrink-0 mr-2">
                          {item.extension.toUpperCase()} • {formatBytes(item.size)}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}

              <div className="space-y-2">
                {mergeItems.map((item, idx) => (
                  <div key={item.id} className="p-2.5 rounded-xl bg-[#FAF8F4] border border-stone-200 flex flex-wrap items-center gap-2 text-xs">
                    <span className="w-6 h-6 rounded-lg bg-[#8A4A1F] text-[#FFFBF4] font-mono text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <span className="flex-1 min-w-[140px] font-bold text-stone-900 truncate" title={item.label}>
                      {item.label}
                      {item.id === 'primary' && deletedSegments.length > 0 && (
                        <span className="mr-1.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px]">
                          {keptSegments.length} جزء محفوظ
                        </span>
                      )}
                    </span>
                    <input type="text" dir="ltr" value={item.startSec} onChange={(e) => setMergeItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, startSec: e.target.value } : x)))} placeholder="بداية" className="h-7 w-16 px-1.5 rounded border border-stone-300 bg-white font-mono text-[11px] text-center" />
                    <input type="text" dir="ltr" value={item.endSec} onChange={(e) => setMergeItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, endSec: e.target.value } : x)))} placeholder="نهاية" className="h-7 w-16 px-1.5 rounded border border-stone-300 bg-white font-mono text-[11px] text-center" />
                    <button type="button" disabled={idx === 0} onClick={() => setMergeItems((prev) => { const c = [...prev]; [c[idx - 1], c[idx]] = [c[idx], c[idx - 1]]; return c; })} className="h-7 w-7 rounded bg-white border border-stone-300 inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"><ArrowUp size={12} /></button>
                    <button type="button" disabled={idx === mergeItems.length - 1} onClick={() => setMergeItems((prev) => { const c = [...prev]; [c[idx + 1], c[idx]] = [c[idx], c[idx + 1]]; return c; })} className="h-7 w-7 rounded bg-white border border-stone-300 inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"><ArrowDown size={12} /></button>
                    <button type="button" disabled={mergeItems.length <= 1} onClick={() => setMergeItems((prev) => prev.filter((x) => x.id !== item.id))} className="h-7 w-7 rounded bg-white border border-stone-300 text-rose-600 inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"><Trash2 size={12} /></button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: EXPORT & POLISH */}
          {activeTab === 'export' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5 rounded-xl bg-white border border-[#DCD2C1] text-xs">
              <div className="space-y-2.5">
                <label className="block space-y-1">
                  <span className="font-bold text-stone-800">صيغة التصدير</span>
                  <select value={outputFormat} onChange={(e) => setOutputFormat(e.target.value as OutputFormat)} className="w-full h-8 px-2 rounded-lg border border-stone-300 bg-[#FAF8F4] font-bold">
                    {hasVideoStream && <option value="video_mp4">فيديو MP4 (H.264 متوافق مع كل الأجهزة)</option>}
                    <option value="audio_opus">صوت فقط Opus (أصغر حجم وأعلى صفاء)</option>
                    <option value="audio_mp3">صوت فقط MP3 (متوافق مع كل شيء)</option>
                    <option value="audio_m4a">صوت فقط M4A (AAC)</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="font-bold text-stone-800">اسم الملف الناتج</span>
                  <input type="text" value={outputName} onChange={(e) => setOutputName(e.target.value)} className="w-full h-8 px-2.5 rounded-lg border border-stone-300 bg-[#FAF8F4]" />
                </label>

                {outputFormat === 'video_mp4' && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="font-bold text-stone-700">الدقة</span>
                        <select value={maxHeight} onChange={(e) => setMaxHeight(Number(e.target.value))} className="w-full h-8 px-2 rounded-lg border border-stone-300">
                          <option value={0}>الأصلية</option>
                          <option value={1080}>1080p</option>
                          <option value={720}>720p (أصغر بكثير)</option>
                          <option value={480}>480p (خفيف جداً)</option>
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="font-bold text-stone-700">الجودة (CRF)</span>
                        <select value={crf} onChange={(e) => setCrf(Number(e.target.value))} className="w-full h-8 px-2 rounded-lg border border-stone-300">
                          <option value={20}>عالية (20)</option>
                          <option value={23}>متوازنة (23)</option>
                          <option value={28}>مضغوطة (28)</option>
                        </select>
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={() => setRotationDeg((d) => (d + 90) % 360)} className="h-8 px-3 rounded-lg border border-stone-300 bg-stone-50 hover:bg-stone-100 font-bold inline-flex items-center gap-1 cursor-pointer">
                        <RotateCw size={12} />
                        <span>تدوير ({rotationDeg}°)</span>
                      </button>
                      <label className="inline-flex items-center gap-1.5 font-semibold text-stone-700 cursor-pointer">
                        <input type="checkbox" checked={muteOutputAudio} onChange={(e) => setMuteOutputAudio(e.target.checked)} className="accent-rose-600" />
                        <span>كتم الصوت</span>
                      </label>
                    </div>
                  </>
                )}

                {outputFormat !== 'video_mp4' && (
                  <label className="block space-y-1">
                    <span className="font-bold text-stone-700">جودة الصوت (Bitrate)</span>
                    <select value={audioBitrate} onChange={(e) => setAudioBitrate(Number(e.target.value))} className="w-full h-8 px-2 rounded-lg border border-stone-300">
                      {[24, 32, 48, 64, 96, 128].map((b) => (
                        <option key={b} value={b}>{b} kbps</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              <div className="space-y-2.5">
                <div className="font-bold text-stone-800 inline-flex items-center gap-1.5">
                  <Sparkles size={13} className="text-amber-700" />
                  <span>تحسين الصوت والسرعة</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-stone-300 bg-[#FAF8F4] cursor-pointer font-semibold">
                    <input type="checkbox" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} className="accent-emerald-700" />
                    <span>موازنة الصوت (Normalize)</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-stone-300 bg-[#FAF8F4] cursor-pointer font-semibold">
                    <input type="checkbox" checked={denoise} onChange={(e) => setDenoise(e.target.checked)} className="accent-emerald-700" />
                    <span>تنقية الضوضاء (Denoise)</span>
                  </label>
                </div>
                <label className="block space-y-1">
                  <div className="flex justify-between"><span>رفع/خفض الصوت</span><span dir="ltr" className="font-mono font-bold text-amber-800">{gainDb >= 0 ? `+${gainDb}` : gainDb} dB</span></div>
                  <input type="range" min={-12} max={12} step={0.5} value={gainDb} onChange={(e) => setGainDb(Number(e.target.value))} className="w-full accent-amber-600" />
                </label>
                <label className="block space-y-1">
                  <div className="flex justify-between"><span>السرعة</span><span dir="ltr" className="font-mono font-bold text-amber-800">{exportSpeed}x</span></div>
                  <input type="range" min={0.75} max={2} step={0.05} value={exportSpeed} onChange={(e) => setExportSpeed(Number(e.target.value))} className="w-full accent-amber-600" />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1"><span className="font-semibold text-stone-700">تلاشي البداية (ث)</span><input type="number" min={0} max={10} step={0.5} value={fadeInSec} onChange={(e) => setFadeInSec(Math.max(0, Number(e.target.value) || 0))} className="w-full h-8 px-2 rounded-lg border border-stone-300 font-mono" /></label>
                  <label className="space-y-1"><span className="font-semibold text-stone-700">تلاشي النهاية (ث)</span><input type="number" min={0} max={10} step={0.5} value={fadeOutSec} onChange={(e) => setFadeOutSec(Math.max(0, Number(e.target.value) || 0))} className="w-full h-8 px-2 rounded-lg border border-stone-300 font-mono" /></label>
                </div>
                <button type="button" onClick={() => { setNormalize(false); setDenoise(false); setGainDb(0); setExportSpeed(1); setFadeInSec(0); setFadeOutSec(0); setRotationDeg(0); setMaxHeight(0); setMuteOutputAudio(false); }} className="h-7 px-2.5 rounded-lg border border-stone-300 text-stone-600 hover:bg-stone-100 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer">
                  <RotateCcw size={11} />
                  <span>إعادة ضبط الفلاتر</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions — Safe "Insert New" is primary so original is never overwritten accidentally! */}
        <div className="px-5 py-3 bg-[#F1ECE2] border-t border-[#DCD2C1] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={processing || ffmpegAvailable === false}
              onClick={() => void handleRunProcess('insert_new')}
              className="h-9 px-4 rounded-lg bg-emerald-800 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {processing ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
              <span>{processing ? 'جاري المعالجة...' : 'إدراج كمقطع جديد (آمن)'}</span>
            </button>

            <button
              type="button"
              disabled={processing || ffmpegAvailable === false}
              onClick={() => void handleRunProcess('export')}
              className="h-9 px-3.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download size={14} />
              <span>تصدير / تنزيل للجهاز</span>
            </button>

            <button
              type="button"
              disabled={processing || ffmpegAvailable === false}
              onClick={() => void handleRunProcess('replace')}
              className="h-9 px-3.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-stone-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save size={13} />
              <span>استبدال المقطع الحالي</span>
            </button>
          </div>

          <button
            type="button"
            disabled={processing}
            onClick={onClose}
            className="h-9 px-4 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-xs font-bold text-stone-700 cursor-pointer disabled:opacity-50"
          >
            إلغاء
          </button>
        </div>
      </div>
    </div>
  );
};
