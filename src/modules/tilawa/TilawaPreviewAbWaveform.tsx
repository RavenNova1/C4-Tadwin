import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Columns2,
  Eye,
  EyeOff,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatTimeDetailed } from '../../utils/tilawaHelpers';

export interface WaveformAnalysis {
  /** Normalized 0..1 peak per bucket (raw full-scale amplitude). */
  peaks: number[];
  /** RMS amplitude per bucket (0..1 full-scale). */
  rms: number[];
  /** dBFS per bucket computed from RMS (clamped to >= -90 dB). */
  db: number[];
  /** Overall peak amplitude (0..1). */
  maxPeak: number;
  /** Overall peak in dBFS. */
  peakDb: number;
  /** Overall RMS in dBFS. */
  rmsDb: number;
  /** Duration measured by AudioContext (seconds). */
  durationSec: number;
  /** True when computed directly from decoded PCM samples; false when fallback peaks were used. */
  isExact: boolean;
}

const DEFAULT_BUCKETS = 320;
const QUIET_THRESHOLD_OPTIONS = [-32, -38, -44] as const;
const origAnalysisCache = new Map<string, WaveformAnalysis>();

function ampToDb(amp: number): number {
  if (!Number.isFinite(amp) || amp <= 0.0000316228) return -90;
  return Math.max(-90, 20 * Math.log10(amp));
}

function buildFallbackAnalysis(rawPeaks: number[], durationSec: number): WaveformAnalysis {
  const safePeaks =
    rawPeaks.length > 0 ? rawPeaks.map((p) => Math.max(0, Math.min(1, p))) : Array(120).fill(0.05);
  const peakMax = Math.max(...safePeaks, 0.001);
  // Treat fallback peaks conservatively as approximate amplitude for display
  const rms = safePeaks.map((p) => p * 0.62);
  const db = rms.map((r) => ampToDb(r));
  const avgRmsSq = rms.reduce((acc, r) => acc + r * r, 0) / Math.max(1, rms.length);
  return {
    peaks: safePeaks,
    rms,
    db,
    maxPeak: peakMax,
    peakDb: ampToDb(peakMax),
    rmsDb: ampToDb(Math.sqrt(avgRmsSq)),
    durationSec,
    isExact: false,
  };
}

function analyzeAudioBuffer(buffer: AudioBuffer, buckets = DEFAULT_BUCKETS): WaveformAnalysis {
  const channelCount = Math.max(1, buffer.numberOfChannels);
  const totalSamples = buffer.length;
  const durationSec = buffer.duration || 0;
  if (totalSamples <= 0 || durationSec <= 0) {
    return buildFallbackAnalysis([], durationSec);
  }

  const bucketCount = Math.max(80, Math.min(buckets, totalSamples));
  const blockSize = Math.floor(totalSamples / bucketCount);
  const peaks = new Array<number>(bucketCount).fill(0);
  const rms = new Array<number>(bucketCount).fill(0);
  const db = new Array<number>(bucketCount).fill(-90);

  const channels: Float32Array[] = [];
  for (let c = 0; c < channelCount; c++) {
    channels.push(buffer.getChannelData(c));
  }

  // Subsample stride so very long tracks stay snappy on CPU
  const stride = blockSize > 2048 ? Math.floor(blockSize / 512) : 1;
  let globalPeak = 0;
  let globalSumSq = 0;
  let globalSamples = 0;

  for (let i = 0; i < bucketCount; i++) {
    const start = i * blockSize;
    const end = i === bucketCount - 1 ? totalSamples : Math.min(totalSamples, start + blockSize);
    let bPeak = 0;
    let bSumSq = 0;
    let count = 0;

    for (let s = start; s < end; s += stride) {
      let sample = 0;
      for (let c = 0; c < channelCount; c++) {
        sample += channels[c][s];
      }
      sample /= channelCount;
      const abs = Math.abs(sample);
      if (abs > bPeak) bPeak = abs;
      bSumSq += sample * sample;
      count++;
    }

    const bRms = count > 0 ? Math.sqrt(bSumSq / count) : 0;
    peaks[i] = bPeak;
    rms[i] = bRms;
    db[i] = ampToDb(bRms);
    if (bPeak > globalPeak) globalPeak = bPeak;
    globalSumSq += bSumSq;
    globalSamples += count;
  }

  const globalRms = globalSamples > 0 ? Math.sqrt(globalSumSq / globalSamples) : 0;

  return {
    peaks,
    rms,
    db,
    maxPeak: Math.max(globalPeak, 0.0001),
    peakDb: ampToDb(globalPeak),
    rmsDb: ampToDb(globalRms),
    durationSec,
    isExact: true,
  };
}

async function decodeBlobToAnalysis(blob: Blob): Promise<WaveformAnalysis> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API unavailable');
  }
  const arrayBuffer = await blob.arrayBuffer();
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    return analyzeAudioBuffer(decoded, DEFAULT_BUCKETS);
  } finally {
    try {
      await ctx.close();
    } catch {
      // ignore close errors
    }
  }
}

function computeQuietStats(analysis: WaveformAnalysis | null, thresholdDb: number): {
  quietPct: number;
  quietRanges: Array<{ startRatio: number; endRatio: number }>;
} {
  if (!analysis || analysis.db.length === 0) {
    return { quietPct: 0, quietRanges: [] };
  }
  const n = analysis.db.length;
  let quietCount = 0;
  const ranges: Array<{ startRatio: number; endRatio: number }> = [];
  let inQuiet = false;
  let runStart = 0;

  for (let i = 0; i < n; i++) {
    const q = analysis.db[i] < thresholdDb;
    if (q) {
      quietCount++;
      if (!inQuiet) {
        inQuiet = true;
        runStart = i;
      }
    } else if (inQuiet) {
      inQuiet = false;
      ranges.push({ startRatio: runStart / n, endRatio: i / n });
    }
  }
  if (inQuiet) {
    ranges.push({ startRatio: runStart / n, endRatio: 1 });
  }

  return {
    quietPct: Math.round((quietCount / n) * 100),
    quietRanges: ranges,
  };
}

function formatDbLabel(db: number): string {
  if (!Number.isFinite(db) || db <= -89) return '−∞ dB';
  return `${db.toFixed(1)} dB`;
}

function chooseTickStep(dur: number): number {
  if (dur <= 15) return 2;
  if (dur <= 40) return 5;
  if (dur <= 100) return 10;
  if (dur <= 240) return 20;
  if (dur <= 480) return 30;
  return 60;
}

interface WaveformCanvasRowProps {
  variant: 'original' | 'processed';
  label: string;
  analysis: WaveformAnalysis;
  displayScaleMax: number;
  durationSec: number;
  currentTime: number;
  isActive: boolean;
  isPlaying: boolean;
  showQuietZones: boolean;
  quietThresholdDb: number;
  quietRanges: Array<{ startRatio: number; endRatio: number }>;
  heightCss: number;
  showRuler: boolean;
  onSeek: (targetSec: number, switchToThisTrack: boolean) => void;
}

const WaveformCanvasRow: React.FC<WaveformCanvasRowProps> = ({
  variant,
  label,
  analysis,
  displayScaleMax,
  durationSec,
  currentTime,
  isActive,
  isPlaying,
  showQuietZones,
  quietThresholdDb,
  quietRanges,
  heightCss,
  showRuler,
  onSeek,
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);
  const [widthCss, setWidthCss] = useState(680);
  const [hoverInfo, setHoverInfo] = useState<{ x: number; timeSec: number; db: number } | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w >= 120) setWidthCss(w);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const rulerH = showRuler ? 18 : 0;
  const effectiveDuration = Math.max(durationSec || analysis.durationSec || 0, 0.01);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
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

    // Studio dark slate surface
    ctx.fillStyle = isActive ? '#171513' : '#1b1917';
    ctx.fillRect(0, 0, widthCss, heightCss);

    const waveTop = rulerH;
    const waveH = heightCss - rulerH;
    const midY = waveTop + waveH / 2;
    const maxAmpH = Math.max(8, waveH / 2 - 6);

    // Top ruler ticks
    if (showRuler) {
      ctx.fillStyle = '#11100e';
      ctx.fillRect(0, 0, widthCss, rulerH);
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.moveTo(0, rulerH - 0.5);
      ctx.lineTo(widthCss, rulerH - 0.5);
      ctx.stroke();

      const step = chooseTickStep(effectiveDuration);
      ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = 'rgba(214,211,209,0.72)';
      ctx.textBaseline = 'middle';
      for (let t = 0; t <= effectiveDuration; t += step) {
        const x = (t / effectiveDuration) * widthCss;
        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.beginPath();
        ctx.moveTo(x + 0.5, rulerH - 6);
        ctx.lineTo(x + 0.5, rulerH);
        ctx.stroke();

        // Vertical faint grid line
        ctx.strokeStyle = 'rgba(255,255,255,0.035)';
        ctx.beginPath();
        ctx.moveTo(x + 0.5, rulerH);
        ctx.lineTo(x + 0.5, heightCss);
        ctx.stroke();

        const lbl = formatTimeDetailed(t).replace(/\.0$/, '');
        if (x + 34 < widthCss) {
          ctx.fillText(lbl, x + 3, rulerH / 2);
        }
      }
    }

    // Quiet / Silence shading bands
    if (showQuietZones && quietRanges.length > 0) {
      for (const r of quietRanges) {
        const x1 = r.startRatio * widthCss;
        const x2 = r.endRatio * widthCss;
        const w = Math.max(1.5, x2 - x1);
        ctx.fillStyle =
          variant === 'processed' ? 'rgba(56, 189, 248, 0.085)' : 'rgba(251, 191, 36, 0.13)';
        ctx.fillRect(x1, waveTop, w, waveH);

        // Crisp bottom quiet strip indicator
        ctx.fillStyle =
          variant === 'processed' ? 'rgba(56, 189, 248, 0.52)' : 'rgba(251, 191, 36, 0.65)';
        ctx.fillRect(x1, heightCss - 3, w, 3);
      }
    }

    // Subtle horizontal center line
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY + 0.5);
    ctx.lineTo(widthCss, midY + 0.5);
    ctx.stroke();

    // Dashed guide lines at -6 dB and -18 dB relative to display scale
    ctx.save();
    ctx.setLineDash([2, 4]);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    for (const refFrac of [0.5]) {
      const dy = refFrac * maxAmpH;
      ctx.beginPath();
      ctx.moveTo(0, midY - dy);
      ctx.lineTo(widthCss, midY - dy);
      ctx.moveTo(0, midY + dy);
      ctx.lineTo(widthCss, midY + dy);
      ctx.stroke();
    }
    ctx.restore();

    // Waveform bars
    const count = analysis.peaks.length;
    const playRatio = Math.max(0, Math.min(1, currentTime / effectiveDuration));
    const playX = playRatio * widthCss;
    const barSlot = widthCss / Math.max(1, count);
    const barW = Math.max(1.2, barSlot - (barSlot > 3 ? 1.1 : 0.45));
    const scale = Math.max(0.18, displayScaleMax);

    for (let i = 0; i < count; i++) {
      const x = i * barSlot;
      const peak = analysis.peaks[i] ?? 0;
      const norm = Math.max(0.025, Math.min(1, peak / scale));
      const barH = Math.max(2, norm * maxAmpH * 2);
      const y = midY - barH / 2;
      const isQuiet = (analysis.db[i] ?? -90) < quietThresholdDb;
      const played = x + barW * 0.5 <= playX;

      if (variant === 'processed') {
        if (isQuiet && showQuietZones) {
          ctx.fillStyle = played ? 'rgba(125,211,252,0.58)' : 'rgba(148,163,184,0.34)';
        } else {
          ctx.fillStyle = played
            ? isActive
              ? '#34d399'
              : '#10b981'
            : isActive
              ? '#1e6b52'
              : '#2b473e';
        }
      } else {
        if (isQuiet && showQuietZones) {
          ctx.fillStyle = played ? 'rgba(253,224,71,0.55)' : 'rgba(168,162,158,0.34)';
        } else {
          ctx.fillStyle = played
            ? isActive
              ? '#fbbf24'
              : '#d97706'
            : isActive
              ? '#785a26'
              : '#4a3d2b';
        }
      }

      ctx.fillRect(x, y, barW, barH);
    }

    // Hover cursor guide
    if (hoverInfo) {
      ctx.strokeStyle = 'rgba(255,255,255,0.32)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hoverInfo.x + 0.5, waveTop);
      ctx.lineTo(hoverInfo.x + 0.5, heightCss);
      ctx.stroke();
    }

    // Playhead cursor
    ctx.strokeStyle = isActive ? '#ffffff' : 'rgba(255,255,255,0.52)';
    ctx.lineWidth = isActive ? 1.8 : 1.1;
    ctx.beginPath();
    ctx.moveTo(playX, waveTop);
    ctx.lineTo(playX, heightCss);
    ctx.stroke();

    // Small triangular playhead cap
    ctx.fillStyle = variant === 'processed' ? '#34d399' : '#fbbf24';
    ctx.beginPath();
    ctx.moveTo(playX - 4.5, waveTop);
    ctx.lineTo(playX + 4.5, waveTop);
    ctx.lineTo(playX, waveTop + 6);
    ctx.closePath();
    ctx.fill();

    // Active track subtle left-edge bar
    if (isActive) {
      ctx.fillStyle = variant === 'processed' ? '#34d399' : '#fbbf24';
      ctx.fillRect(0, waveTop, 3, waveH);
    }
  }, [
    analysis,
    currentTime,
    displayScaleMax,
    effectiveDuration,
    heightCss,
    hoverInfo,
    isActive,
    quietRanges,
    quietThresholdDb,
    rulerH,
    showQuietZones,
    showRuler,
    variant,
    widthCss,
  ]);

  const ratioFromClientX = (clientX: number): number => {
    const el = canvasRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    draggingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture issues
    }
    const r = ratioFromClientX(e.clientX);
    onSeek(r * effectiveDuration, true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const el = canvasRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const r = rect.width > 0 ? x / rect.width : 0;
    const idx = Math.min(
      Math.max(0, analysis.db.length - 1),
      Math.floor(r * analysis.db.length)
    );
    setHoverInfo({
      x,
      timeSec: r * effectiveDuration,
      db: analysis.db[idx] ?? -90,
    });
    if (draggingRef.current) {
      onSeek(r * effectiveDuration, false);
    }
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  const badgeTone =
    variant === 'processed'
      ? isActive
        ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
        : 'bg-black/50 text-emerald-300/80 border-white/10'
      : isActive
        ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
        : 'bg-black/50 text-amber-300/80 border-white/10';

  return (
    <div
      ref={wrapRef}
      dir="ltr"
      className={`relative rounded-lg overflow-hidden border transition ${
        isActive
          ? variant === 'processed'
            ? 'border-emerald-500/80 shadow-[0_0_0_1px_rgba(16,185,129,0.28)]'
            : 'border-amber-500/80 shadow-[0_0_0_1px_rgba(245,158,11,0.28)]'
          : 'border-stone-700/80 opacity-90 hover:opacity-100'
      }`}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          draggingRef.current = false;
          setHoverInfo(null);
        }}
        className="block w-full cursor-pointer select-none touch-none"
      />

      {/* Corner track pill */}
      <div
        dir="rtl"
        className={`pointer-events-none absolute left-2 ${
          showRuler ? 'top-[22px]' : 'top-1.5'
        } px-1.5 py-0.5 rounded text-[10px] font-bold border backdrop-blur-[2px] flex items-center gap-1.5 ${badgeTone}`}
      >
        <span
          className={`inline-block w-1.5 h-1.5 rounded-full ${
            isActive && isPlaying
              ? variant === 'processed'
                ? 'bg-emerald-300 animate-pulse'
                : 'bg-amber-300 animate-pulse'
              : variant === 'processed'
                ? 'bg-emerald-500/70'
                : 'bg-amber-500/70'
          }`}
        />
        <span>{label}</span>
        <span dir="ltr" className="font-mono opacity-85">
          {formatTimeDetailed(effectiveDuration)}
        </span>
      </div>

      {/* Hover live readout tooltip */}
      {hoverInfo && (
        <div
          dir="ltr"
          style={{
            left: `${Math.min(Math.max(4, hoverInfo.x + 8), Math.max(4, widthCss - 118))}px`,
            top: `${showRuler ? 22 : 6}px`,
          }}
          className="pointer-events-none absolute px-1.5 py-0.5 rounded bg-black/85 border border-white/15 text-[9.5px] font-mono text-stone-100 tabular-nums whitespace-nowrap"
        >
          {formatTimeDetailed(hoverInfo.timeSec)} • {formatDbLabel(hoverInfo.db)}
        </div>
      )}
    </div>
  );
};

export interface TilawaPreviewAbWaveformProps {
  processedBlobUrl: string;
  processedBlob: Blob | null;
  originalAudioUrl: string;
  originalPeaks: number[];
  originalDurationSec: number;
  newDurationSec: number;
  savedSec: number;
  abMode: 'processed' | 'original';
  onChangeAbMode: (mode: 'processed' | 'original') => void;
  onBeforePlay?: () => void;
}

export const TilawaPreviewAbWaveform: React.FC<TilawaPreviewAbWaveformProps> = ({
  processedBlobUrl,
  processedBlob,
  originalAudioUrl,
  originalPeaks,
  originalDurationSec,
  newDurationSec,
  savedSec,
  abMode,
  onChangeAbMode,
  onBeforePlay,
}) => {
  const procAudioRef = useRef<HTMLAudioElement | null>(null);
  const origAudioRef = useRef<HTMLAudioElement | null>(null);
  const pendingSeekRef = useRef<{ mode: 'processed' | 'original'; time: number; play: boolean } | null>(null);
  const onBeforePlayRef = useRef(onBeforePlay);
  onBeforePlayRef.current = onBeforePlay;

  const [viewMode, setViewMode] = useState<'dual' | 'single'>('dual');
  const [showQuietZones, setShowQuietZones] = useState(true);
  const [quietThresholdDb, setQuietThresholdDb] = useState<number>(-38);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);

  const [procTime, setProcTime] = useState(0);
  const [origTime, setOrigTime] = useState(0);
  const [procDurActual, setProcDurActual] = useState(newDurationSec || 0);
  const [origDurActual, setOrigDurActual] = useState(originalDurationSec || 0);

  const [procAnalysis, setProcAnalysis] = useState<WaveformAnalysis | null>(null);
  const [origAnalysis, setOrigAnalysis] = useState<WaveformAnalysis | null>(null);
  const [analyzingProc, setAnalyzingProc] = useState(false);
  const [analyzingOrig, setAnalyzingOrig] = useState(false);

  useEffect(() => {
    setProcDurActual(newDurationSec || 0);
  }, [newDurationSec, processedBlobUrl]);

  useEffect(() => {
    setOrigDurActual(originalDurationSec || 0);
  }, [originalDurationSec, originalAudioUrl]);

  const originalPeaksRef = useRef(originalPeaks);
  originalPeaksRef.current = originalPeaks;

  // Decode rendered processed blob via Web Audio API (zero extra HTTP calls)
  useEffect(() => {
    let cancelled = false;
    if (!processedBlob) {
      setProcAnalysis(buildFallbackAnalysis(originalPeaksRef.current, newDurationSec));
      return;
    }
    setAnalyzingProc(true);
    void decodeBlobToAnalysis(processedBlob)
      .then((res) => {
        if (!cancelled) {
          setProcAnalysis(res);
          if (res.durationSec > 0) setProcDurActual(res.durationSec);
        }
      })
      .catch(() => {
        if (!cancelled) setProcAnalysis(buildFallbackAnalysis(originalPeaksRef.current, newDurationSec));
      })
      .finally(() => {
        if (!cancelled) setAnalyzingProc(false);
      });
    return () => {
      cancelled = true;
    };
  }, [processedBlob, newDurationSec]);

  // Decode original audio file via Web Audio API for exact A/B dB & quiet-zone metrics (cached per URL)
  useEffect(() => {
    let cancelled = false;
    const cached = origAnalysisCache.get(originalAudioUrl);
    if (cached) {
      setOrigAnalysis(cached);
      if (cached.durationSec > 0) setOrigDurActual(cached.durationSec);
      setAnalyzingOrig(false);
      return;
    }
    const ac = new AbortController();
    setOrigAnalysis(buildFallbackAnalysis(originalPeaksRef.current, originalDurationSec));
    setAnalyzingOrig(true);

    void fetch(originalAudioUrl, { signal: ac.signal })
      .then((res) => {
        if (!res.ok) throw new Error('fetch failed');
        return res.blob();
      })
      .then((blob) => decodeBlobToAnalysis(blob))
      .then((res) => {
        if (origAnalysisCache.size >= 3) {
          const oldest = origAnalysisCache.keys().next().value;
          if (oldest) origAnalysisCache.delete(oldest);
        }
        origAnalysisCache.set(originalAudioUrl, res);
        if (!cancelled) {
          setOrigAnalysis(res);
          if (res.durationSec > 0) setOrigDurActual(res.durationSec);
        }
      })
      .catch(() => {
        // Fallback already applied cleanly
      })
      .finally(() => {
        if (!cancelled) setAnalyzingOrig(false);
      });

    return () => {
      cancelled = true;
      ac.abort();
    };
  }, [originalAudioUrl, originalDurationSec]);

  // Apply volume/mute/loop to both synchronized audio elements
  useEffect(() => {
    for (const el of [procAudioRef.current, origAudioRef.current]) {
      if (!el) continue;
      el.volume = muted ? 0 : volume;
      el.loop = loopEnabled;
    }
  }, [volume, muted, loopEnabled, processedBlobUrl, originalAudioUrl]);

  // Auto-play newly rendered processed track when a fresh blob URL arrives
  useEffect(() => {
    setProcTime(0);
    setOrigTime(0);
    if (origAudioRef.current) origAudioRef.current.pause();
    const el = procAudioRef.current;
    if (!el) return;
    onBeforePlayRef.current?.();
    el.currentTime = 0;
    void el.play().catch(() => {
      setIsPlaying(false);
    });
  }, [processedBlobUrl]);

  // Stop and release media decoder buffers on unmount
  useEffect(() => {
    const procEl = procAudioRef.current;
    const origEl = origAudioRef.current;
    return () => {
      for (const el of [procEl, origEl]) {
        if (!el) continue;
        el.pause();
        el.removeAttribute('src');
        try {
          el.load();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const getAudioEl = useCallback(
    (mode: 'processed' | 'original') =>
      mode === 'processed' ? procAudioRef.current : origAudioRef.current,
    []
  );

  const durationsMatchClosely = Math.abs(origDurActual - procDurActual) <= 0.5;

  const mapTimeBetweenModes = useCallback(
    (fromMode: 'processed' | 'original', toMode: 'processed' | 'original', fromTime: number): number => {
      if (fromMode === toMode) return fromTime;
      const fromDur = Math.max(0.01, fromMode === 'processed' ? procDurActual : origDurActual);
      const toDur = Math.max(0.01, toMode === 'processed' ? procDurActual : origDurActual);
      if (Math.abs(fromDur - toDur) <= 0.5) {
        return Math.max(0, Math.min(toDur - 0.02, fromTime));
      }
      const ratio = Math.max(0, Math.min(1, fromTime / fromDur));
      return Math.max(0, Math.min(toDur - 0.02, ratio * toDur));
    },
    [origDurActual, procDurActual]
  );

  const switchAbMode = useCallback(
    (nextMode: 'processed' | 'original', explicitSeekSec?: number, forcePlay?: boolean) => {
      const currentEl = getAudioEl(abMode);
      const nextEl = getAudioEl(nextMode);
      const wasPlaying = forcePlay ?? (currentEl ? !currentEl.paused : isPlaying);
      const curTime = currentEl ? currentEl.currentTime : abMode === 'processed' ? procTime : origTime;
      const targetTime =
        explicitSeekSec !== undefined
          ? Math.max(0, explicitSeekSec)
          : mapTimeBetweenModes(abMode, nextMode, curTime);

      if (currentEl && nextMode !== abMode) {
        currentEl.pause();
      }
      onChangeAbMode(nextMode);

      if (nextMode === 'processed') {
        setProcTime(targetTime);
        if (durationsMatchClosely) setOrigTime(targetTime);
      } else {
        setOrigTime(targetTime);
        if (durationsMatchClosely) setProcTime(targetTime);
      }

      if (nextEl) {
        if (nextEl.readyState >= 1) {
          try {
            nextEl.currentTime = Math.min(
              Math.max(0, (nextEl.duration || targetTime + 1) - 0.02),
              targetTime
            );
          } catch {
            // ignore seek clamp error
          }
          if (wasPlaying) {
            onBeforePlay?.();
            void nextEl.play().catch(() => setIsPlaying(false));
          } else {
            nextEl.pause();
          }
        } else {
          pendingSeekRef.current = { mode: nextMode, time: targetTime, play: wasPlaying };
          nextEl.load();
        }
      }
    },
    [abMode, durationsMatchClosely, getAudioEl, isPlaying, mapTimeBetweenModes, onBeforePlay, onChangeAbMode, origTime, procTime]
  );

  const handleTogglePlay = useCallback(() => {
    const activeEl = getAudioEl(abMode);
    const otherEl = getAudioEl(abMode === 'processed' ? 'original' : 'processed');
    if (otherEl) otherEl.pause();
    if (!activeEl) return;
    if (activeEl.paused) {
      onBeforePlay?.();
      void activeEl.play().catch(() => setIsPlaying(false));
    } else {
      activeEl.pause();
    }
  }, [abMode, getAudioEl, onBeforePlay]);

  const handleSeekFromCanvas = useCallback(
    (track: 'processed' | 'original', targetSec: number, switchToTrack: boolean) => {
      const targetDur = track === 'processed' ? procDurActual : origDurActual;
      const clamped = Math.max(0, Math.min(Math.max(0, targetDur - 0.02), targetSec));

      if (switchToTrack && track !== abMode) {
        switchAbMode(track, clamped);
        return;
      }

      const activeMode = switchToTrack ? track : abMode;
      const activeEl = getAudioEl(activeMode);
      const mappedForActive =
        track === activeMode ? clamped : mapTimeBetweenModes(track, activeMode, clamped);

      if (activeMode === 'processed') {
        setProcTime(mappedForActive);
        setOrigTime(mapTimeBetweenModes('processed', 'original', mappedForActive));
      } else {
        setOrigTime(mappedForActive);
        setProcTime(mapTimeBetweenModes('original', 'processed', mappedForActive));
      }

      if (activeEl && activeEl.readyState >= 1) {
        try {
          activeEl.currentTime = mappedForActive;
        } catch {
          // ignore
        }
      }
    },
    [abMode, getAudioEl, mapTimeBetweenModes, origDurActual, procDurActual, switchAbMode]
  );

  const handleJump = useCallback(
    (deltaSec: number) => {
      const cur = abMode === 'processed' ? procTime : origTime;
      handleSeekFromCanvas(abMode, cur + deltaSec, false);
    },
    [abMode, handleSeekFromCanvas, origTime, procTime]
  );

  const handleStop = useCallback(() => {
    for (const el of [procAudioRef.current, origAudioRef.current]) {
      if (!el) continue;
      el.pause();
      try {
        el.currentTime = 0;
      } catch {
        // ignore
      }
    }
    setProcTime(0);
    setOrigTime(0);
    setIsPlaying(false);
  }, []);

  const handleLoadedMetadata = (mode: 'processed' | 'original') => {
    const el = getAudioEl(mode);
    if (!el) return;
    if (Number.isFinite(el.duration) && el.duration > 0) {
      if (mode === 'processed') setProcDurActual(el.duration);
      else setOrigDurActual(el.duration);
    }
    const pending = pendingSeekRef.current;
    if (pending && pending.mode === mode) {
      pendingSeekRef.current = null;
      try {
        el.currentTime = Math.min(Math.max(0, (el.duration || pending.time + 1) - 0.02), pending.time);
      } catch {
        // ignore
      }
      if (pending.play) {
        onBeforePlay?.();
        void el.play().catch(() => setIsPlaying(false));
      }
    }
  };

  const handleAudioTimeUpdate = (mode: 'processed' | 'original') => {
    if (mode !== abMode) return;
    const el = getAudioEl(mode);
    if (!el) return;
    const t = el.currentTime || 0;
    if (mode === 'processed') {
      setProcTime(t);
      setOrigTime(mapTimeBetweenModes('processed', 'original', t));
    } else {
      setOrigTime(t);
      setProcTime(mapTimeBetweenModes('original', 'processed', t));
    }
  };

  // Smooth playhead glide while playing (instead of coarse 250ms timeupdate ticks)
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      const el = abMode === 'processed' ? procAudioRef.current : origAudioRef.current;
      if (el && !el.paused) {
        const t = el.currentTime || 0;
        if (abMode === 'processed') {
          setProcTime(t);
          setOrigTime(mapTimeBetweenModes('processed', 'original', t));
        } else {
          setOrigTime(t);
          setProcTime(mapTimeBetweenModes('original', 'processed', t));
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, abMode, mapTimeBetweenModes]);

  const safeProcAnalysis = useMemo(
    () => procAnalysis ?? buildFallbackAnalysis(originalPeaks, procDurActual),
    [procAnalysis, originalPeaks, procDurActual]
  );
  const safeOrigAnalysis = useMemo(
    () => origAnalysis ?? buildFallbackAnalysis(originalPeaks, origDurActual),
    [origAnalysis, originalPeaks, origDurActual]
  );

  // Shared vertical amplitude scale so Normalize / Gain / Denoise changes are visibly faithful!
  const sharedDisplayScale = useMemo(() => {
    const o = safeOrigAnalysis.isExact ? safeOrigAnalysis.maxPeak : 0;
    const p = safeProcAnalysis.isExact ? safeProcAnalysis.maxPeak : 0;
    return Math.max(0.22, o, p);
  }, [safeOrigAnalysis, safeProcAnalysis]);

  const procQuiet = useMemo(
    () => computeQuietStats(safeProcAnalysis, quietThresholdDb),
    [safeProcAnalysis, quietThresholdDb]
  );
  const origQuiet = useMemo(
    () => computeQuietStats(safeOrigAnalysis, quietThresholdDb),
    [safeOrigAnalysis, quietThresholdDb]
  );

  const activeTime = abMode === 'processed' ? procTime : origTime;
  const activeDur = abMode === 'processed' ? procDurActual : origDurActual;
  const quietDelta = procQuiet.quietPct - origQuiet.quietPct;

  const cycleQuietThreshold = () => {
    const idx = QUIET_THRESHOLD_OPTIONS.indexOf(
      quietThresholdDb as (typeof QUIET_THRESHOLD_OPTIONS)[number]
    );
    const next = QUIET_THRESHOLD_OPTIONS[(idx + 1) % QUIET_THRESHOLD_OPTIONS.length];
    setQuietThresholdDb(next);
  };

  return (
    <div className="p-2.5 rounded-xl bg-[#1F1C19] border border-[#3B352E] text-stone-100 space-y-2 shadow-sm">
      {/* Hidden synchronized A/B audio engines */}
      <audio
        ref={procAudioRef}
        src={processedBlobUrl}
        preload={abMode === 'processed' ? 'auto' : 'metadata'}
        onLoadedMetadata={() => handleLoadedMetadata('processed')}
        onTimeUpdate={() => handleAudioTimeUpdate('processed')}
        onPlay={() => {
          if (abMode === 'processed') setIsPlaying(true);
        }}
        onPause={() => {
          if (abMode === 'processed') setIsPlaying(false);
        }}
        onEnded={() => {
          if (!loopEnabled && abMode === 'processed') setIsPlaying(false);
        }}
        className="hidden"
      />
      <audio
        ref={origAudioRef}
        src={originalAudioUrl}
        preload={abMode === 'original' ? 'auto' : 'metadata'}
        onLoadedMetadata={() => handleLoadedMetadata('original')}
        onTimeUpdate={() => handleAudioTimeUpdate('original')}
        onPlay={() => {
          if (abMode === 'original') setIsPlaying(true);
        }}
        onPause={() => {
          if (abMode === 'original') setIsPlaying(false);
        }}
        onEnded={() => {
          if (!loopEnabled && abMode === 'original') setIsPlaying(false);
        }}
        className="hidden"
      />

      {/* Top Studio Header: A/B switcher + view toggles */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center p-0.5 rounded-lg bg-[#141210] border border-stone-700/80">
          <button
            type="button"
            onClick={() => switchAbMode('processed')}
            className={`h-7 px-2.5 rounded-md text-[11px] font-bold cursor-pointer transition inline-flex items-center gap-1.5 ${
              abMode === 'processed'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-stone-300 hover:text-white'
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-200" />
            <span>B: بعد التعديل</span>
            <span dir="ltr" className="font-mono text-[10px] opacity-90">
              ({formatTimeDetailed(procDurActual)})
            </span>
          </button>
          <button
            type="button"
            onClick={() => switchAbMode('original')}
            className={`h-7 px-2.5 rounded-md text-[11px] font-bold cursor-pointer transition inline-flex items-center gap-1.5 ${
              abMode === 'original'
                ? 'bg-amber-500 text-stone-950 shadow-xs'
                : 'text-stone-300 hover:text-white'
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-amber-950/60" />
            <span>A: الأصلي</span>
            <span dir="ltr" className="font-mono text-[10px] opacity-90">
              ({formatTimeDetailed(origDurActual)})
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(analyzingProc || analyzingOrig) && (
            <span className="inline-flex items-center gap-1 text-[10px] text-stone-400 px-1.5">
              <Loader2 className="w-3 h-3 animate-spin" />
              تحليل الموجة...
            </span>
          )}

          <button
            type="button"
            onClick={() => setShowQuietZones((v) => !v)}
            title="إظهار أو إخفاء تظليل مناطق الهدوء والضوضاء المنخفضة"
            className={`h-6.5 px-2 rounded-md border text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer transition ${
              showQuietZones
                ? 'bg-sky-500/15 border-sky-400/50 text-sky-200'
                : 'bg-[#141210] border-stone-700 text-stone-400 hover:text-stone-200'
            }`}
          >
            {showQuietZones ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
            <span>مناطق الهدوء</span>
          </button>

          <button
            type="button"
            onClick={cycleQuietThreshold}
            title="تغيير حساسية رصد الهدوء (اضغط للتبديل بين -32 / -38 / -44 dB)"
            dir="ltr"
            className="h-6.5 px-2 rounded-md bg-[#141210] hover:bg-stone-800 border border-stone-700 text-[10.5px] font-mono text-amber-200 cursor-pointer"
          >
            {quietThresholdDb} dB
          </button>

          <button
            type="button"
            onClick={() => setViewMode((v) => (v === 'dual' ? 'single' : 'dual'))}
            title="التبديل بين المقارنة المزدوجة A/B أو عرض موجة واحدة كبيرة"
            className="h-6.5 px-2 rounded-md bg-[#141210] hover:bg-stone-800 border border-stone-700 text-[10.5px] font-semibold text-stone-200 inline-flex items-center gap-1 cursor-pointer"
          >
            {viewMode === 'dual' ? (
              <>
                <Maximize2 className="w-3 h-3" />
                <span>موجة كبيرة</span>
              </>
            ) : (
              <>
                <Columns2 className="w-3 h-3" />
                <span>مقارنة مزدوجة</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Waveforms */}
      {viewMode === 'dual' ? (
        <div className="space-y-1.5">
          <WaveformCanvasRow
            variant="original"
            label="A: الأصلي"
            analysis={safeOrigAnalysis}
            displayScaleMax={sharedDisplayScale}
            durationSec={origDurActual}
            currentTime={origTime}
            isActive={abMode === 'original'}
            isPlaying={isPlaying}
            showQuietZones={showQuietZones}
            quietThresholdDb={quietThresholdDb}
            quietRanges={origQuiet.quietRanges}
            heightCss={78}
            showRuler
            onSeek={(sec, sw) => handleSeekFromCanvas('original', sec, sw)}
          />
          <WaveformCanvasRow
            variant="processed"
            label="B: بعد التعديل"
            analysis={safeProcAnalysis}
            displayScaleMax={sharedDisplayScale}
            durationSec={procDurActual}
            currentTime={procTime}
            isActive={abMode === 'processed'}
            isPlaying={isPlaying}
            showQuietZones={showQuietZones}
            quietThresholdDb={quietThresholdDb}
            quietRanges={procQuiet.quietRanges}
            heightCss={78}
            showRuler
            onSeek={(sec, sw) => handleSeekFromCanvas('processed', sec, sw)}
          />
        </div>
      ) : (
        <WaveformCanvasRow
          variant={abMode}
          label={abMode === 'processed' ? 'B: بعد التعديل' : 'A: الأصلي'}
          analysis={abMode === 'processed' ? safeProcAnalysis : safeOrigAnalysis}
          displayScaleMax={sharedDisplayScale}
          durationSec={activeDur}
          currentTime={activeTime}
          isActive
          isPlaying={isPlaying}
          showQuietZones={showQuietZones}
          quietThresholdDb={quietThresholdDb}
          quietRanges={abMode === 'processed' ? procQuiet.quietRanges : origQuiet.quietRanges}
          heightCss={134}
          showRuler
          onSeek={(sec, sw) => handleSeekFromCanvas(abMode, sec, sw)}
        />
      )}

      {/* Before / After Acoustic Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-[#141210] border border-stone-800 text-[10.5px]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1 text-stone-300">
            <span className="font-bold text-stone-400">المدة:</span>
            <span className="font-bold text-emerald-300">
              {savedSec > 0.05 ? `توفير ${savedSec.toFixed(1)}ث` : 'نفس المدة'}
            </span>
          </span>

          <span className="inline-flex items-center gap-1 text-stone-300">
            <span className="font-bold text-stone-400">الهدوء ({quietThresholdDb}dB):</span>
            <span dir="ltr" className="font-mono text-amber-300">
              {origQuiet.quietPct}%
            </span>
            <span className="text-stone-500">→</span>
            <span
              dir="ltr"
              className={`font-mono font-bold ${
                quietDelta < 0
                  ? 'text-emerald-300'
                  : quietDelta > 0
                    ? 'text-sky-300'
                    : 'text-stone-200'
              }`}
            >
              {procQuiet.quietPct}%
            </span>
          </span>

          <span className="inline-flex items-center gap-1 text-stone-300">
            <span className="font-bold text-stone-400">القمة:</span>
            <span dir="ltr" className="font-mono text-stone-400">
              {safeOrigAnalysis.peakDb.toFixed(1)}
            </span>
            <span className="text-stone-500">→</span>
            <span dir="ltr" className="font-mono font-bold text-stone-100">
              {safeProcAnalysis.peakDb.toFixed(1)} dB
            </span>
          </span>

          <span className="inline-flex items-center gap-1 text-stone-300">
            <span className="font-bold text-stone-400">المتوسط:</span>
            <span dir="ltr" className="font-mono text-stone-400">
              {safeOrigAnalysis.rmsDb.toFixed(1)}
            </span>
            <span className="text-stone-500">→</span>
            <span dir="ltr" className="font-mono font-bold text-stone-100">
              {safeProcAnalysis.rmsDb.toFixed(1)} dB
            </span>
          </span>
        </div>

        <span className="text-[10px] text-stone-500">
          {durationsMatchClosely
            ? 'انقر على أي موجة للتبديل والسماع من نفس الثانية'
            : 'انقر على أي موجة للتبديل والمقارنة من نفس الموضع'}
        </span>
      </div>

      {/* Studio Transport Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleTogglePlay}
            className={`h-8 px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
              abMode === 'processed'
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'bg-amber-500 hover:bg-amber-400 text-stone-950'
            }`}
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isPlaying ? 'إيقاف' : 'تشغيل'}</span>
          </button>

          <button
            type="button"
            onClick={handleStop}
            title="العودة إلى البداية"
            className="h-8 w-8 rounded-lg bg-[#141210] hover:bg-stone-800 border border-stone-700 text-stone-300 inline-flex items-center justify-center cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => handleJump(-3)}
            dir="ltr"
            className="h-8 px-2 rounded-lg bg-[#141210] hover:bg-stone-800 border border-stone-700 text-[11px] font-mono text-stone-200 cursor-pointer"
          >
            −3s
          </button>
          <button
            type="button"
            onClick={() => handleJump(3)}
            dir="ltr"
            className="h-8 px-2 rounded-lg bg-[#141210] hover:bg-stone-800 border border-stone-700 text-[11px] font-mono text-stone-200 cursor-pointer"
          >
            +3s
          </button>

          <div
            dir="ltr"
            className="h-8 px-2.5 rounded-lg bg-[#141210] border border-stone-800 inline-flex items-center font-mono text-[11.5px] tabular-nums"
          >
            <span className={abMode === 'processed' ? 'text-emerald-300 font-bold' : 'text-amber-300 font-bold'}>
              {formatTimeDetailed(activeTime)}
            </span>
            <span className="text-stone-500 mx-1">/</span>
            <span className="text-stone-400">{formatTimeDetailed(activeDur)}</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => switchAbMode(abMode === 'processed' ? 'original' : 'processed')}
            className="h-8 px-2.5 rounded-lg bg-[#141210] hover:bg-stone-800 border border-stone-600 text-[11px] font-bold text-stone-100 cursor-pointer"
          >
            {abMode === 'processed' ? 'قارن بـ A (الأصلي)' : 'قارن بـ B (بعد التعديل)'}
          </button>

          <button
            type="button"
            onClick={() => setLoopEnabled((v) => !v)}
            title="تكرار التشغيل أثناء المقارنة"
            className={`h-8 w-8 rounded-lg border inline-flex items-center justify-center cursor-pointer transition ${
              loopEnabled
                ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                : 'bg-[#141210] border-stone-700 text-stone-400 hover:text-stone-200'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
          </button>

          <div className="flex items-center gap-1.5 bg-[#141210] border border-stone-700 rounded-lg px-2 h-8">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className="text-stone-300 hover:text-white cursor-pointer"
              title={muted ? 'إلغاء الكتم' : 'كتم الصوت'}
            >
              {muted || volume <= 0.01 ? (
                <VolumeX className="w-3.5 h-3.5 text-rose-400" />
              ) : (
                <Volume2 className="w-3.5 h-3.5" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => {
                const v = Number(e.target.value);
                setVolume(v);
                if (v > 0 && muted) setMuted(false);
              }}
              aria-label="مستوى صوت المعاينة"
              className="w-16 accent-emerald-500 cursor-pointer"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
