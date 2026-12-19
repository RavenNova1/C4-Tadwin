import React, { useEffect, useRef, useState } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { Image as ImageExtension, ImageOptions } from '@tiptap/extension-image';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import {
  Headphones,
  Film,
  Trash2,
  AlertCircle,
  Gauge,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Bookmark,
  Plus,
  X,
  Maximize2,
  Minimize2,
  SlidersHorizontal,
  Image as ImageIcon,
  Play,
  Pause,
  Volume2,
  VolumeX,
  PictureInPicture2,
  RefreshCw,
  ExternalLink,
  Loader2,
  Timer,
} from 'lucide-react';
import {
  MEDIA_PLAYBACK_SPEEDS,
  MediaMarker,
  formatMediaFileSize,
  formatMediaTime,
  getDisplayMediaTitle,
  getFileExtension,
  normalizeMediaMarkers,
  parseMediaTimeInput,
  resolveSegmentLoopBounds,
  shouldWrapSegmentLoop,
} from '../../utils/mediaHelpers';
import { useEditorSettings } from './EditorSettingsContext';
import { useEditorWorkspace } from './EditorWorkspaceContext';
import { dispatchInsertTimestampEvent, mediaPlayerRegistry } from '../../utils/timestampHelpers';

/**
 * Stop ProseMirror from intercepting clicks, drags, range scrubbing, or typing inside media blocks.
 */
function mediaControlStopEvent({ event }: { event: Event }): boolean {
  const target = event.target as HTMLElement | null;
  if (!target || typeof target.closest !== 'function') return false;
  const interactive = target.closest(
    'audio, video, button, input, textarea, select, a, [data-media-interactive="true"]'
  );
  return Boolean(interactive);
}

/**
 * Resolve friendly Arabic error message from HTMLMediaElement.error
 */
function describeMediaError(el: HTMLMediaElement | null, kind: 'audio' | 'video'): string {
  const code = el?.error?.code;
  if (code === 4) {
    return kind === 'video'
      ? 'صيغة أو ترميز الفيديو غير مدعوم في المتصفح (مثلاً H.265/HEVC)، أو الملف غير موجود في مجلد المرفقات.'
      : 'صيغة الملف الصوتي غير مدعومة أو الملف غير موجود في مجلد المرفقات.';
  }
  if (code === 3) {
    return 'تعذر فك ترميز الملف أثناء التشغيل — قد يكون ترميز الفيديو غير متوافق مع المتصفح.';
  }
  if (code === 2) {
    return 'انقطع الاتصال أثناء تحميل ملف الوسائط من الخادم المحلي.';
  }
  return kind === 'video'
    ? 'تعذر تحميل الفيديو. تأكد من وجود الملف داخل مجلد المرفقات (Attachments).'
    : 'تعذر تحميل الملف الصوتي. تأكد من وجود الملف داخل مجلد المرفقات (Attachments).';
}

type WidthPreset = 'sm' | 'md' | 'full';

const VIDEO_WIDTH_CLASS: Record<WidthPreset, string> = {
  sm: 'max-w-[460px] mx-auto',
  md: 'max-w-[680px] mx-auto',
  full: 'w-full',
};

const IMAGE_WIDTH_CLASS: Record<WidthPreset, string> = {
  sm: 'max-w-[340px]',
  md: 'max-w-[540px]',
  full: 'max-w-full',
};

const WIDTH_LABELS: Record<WidthPreset, string> = {
  sm: 'صغير',
  md: 'متوسط',
  full: 'كامل',
};

function nextWidthPreset(current: WidthPreset): WidthPreset {
  if (current === 'full') return 'md';
  if (current === 'md') return 'sm';
  return 'full';
}

/**
 * Shared Interactive Timeline Scrubber (LTR) with A→B segment highlight band and clickable bookmark pins.
 */
interface TimelineScrubberProps {
  currentTime: number;
  duration: number;
  bufferedEnd: number;
  abBounds: { start: number; end: number; isValid: boolean };
  segmentLoopEnabled: boolean;
  markers: MediaMarker[];
  onSeek: (seconds: number) => void;
  variant: 'dark' | 'light';
}

const TimelineScrubber: React.FC<TimelineScrubberProps> = ({
  currentTime,
  duration,
  bufferedEnd,
  abBounds,
  segmentLoopEnabled,
  markers,
  onSeek,
  variant,
}) => {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const clampedCurrent = safeDuration > 0 ? Math.min(safeDuration, Math.max(0, currentTime)) : 0;
  const playedPct = safeDuration > 0 ? (clampedCurrent / safeDuration) * 100 : 0;
  const bufferedPct = safeDuration > 0 ? Math.min(100, (bufferedEnd / safeDuration) * 100) : 0;
  const abStartPct =
    safeDuration > 0 && abBounds.isValid ? Math.min(100, (abBounds.start / safeDuration) * 100) : 0;
  const abWidthPct =
    safeDuration > 0 && abBounds.isValid
      ? Math.max(1, Math.min(100 - abStartPct, ((abBounds.end - abBounds.start) / safeDuration) * 100))
      : 0;

  const isDark = variant === 'dark';

  return (
    <div
      dir="ltr"
      data-media-interactive="true"
      className="relative flex-1 h-7 flex items-center select-none group/scrub"
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Track background */}
      <div
        className={`relative w-full h-1.5 rounded-full overflow-hidden ${
          isDark ? 'bg-stone-700/90' : 'bg-stone-200/90'
        }`}
      >
        {/* Buffered progress */}
        {bufferedPct > 0 && (
          <div
            className={`absolute inset-y-0 left-0 rounded-full ${
              isDark ? 'bg-stone-500/70' : 'bg-stone-300/80'
            }`}
            style={{ width: `${bufferedPct}%` }}
          />
        )}

        {/* A→B Segment Loop highlight band */}
        {abBounds.isValid && safeDuration > 0 && (
          <div
            className={`absolute inset-y-0 ${
              segmentLoopEnabled
                ? isDark
                  ? 'bg-amber-400/55'
                  : 'bg-amber-300/85'
                : isDark
                  ? 'bg-amber-400/25'
                  : 'bg-amber-200/60'
            }`}
            style={{ left: `${abStartPct}%`, width: `${abWidthPct}%` }}
          />
        )}

        {/* Played fill */}
        <div
          className={`absolute inset-y-0 left-0 rounded-full ${
            isDark ? 'bg-amber-500' : 'bg-amber-700'
          }`}
          style={{ width: `${playedPct}%` }}
        />
      </div>

      {/* Visual Bookmark Pins on Timeline */}
      {safeDuration > 0 &&
        markers.map((m) => {
          const leftPct = Math.min(99, Math.max(1, (m.time / safeDuration) * 100));
          return (
            <button
              key={m.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSeek(m.time);
              }}
              title={`${formatMediaTime(m.time)} — ${m.label || 'علامة زمنية'}`}
              aria-label={`الانتقال إلى ${formatMediaTime(m.time)}`}
              style={{ left: `${leftPct}%` }}
              className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 w-2 h-3.5 rounded-sm bg-amber-400 hover:bg-amber-300 border border-stone-900/40 shadow-xs cursor-pointer transition-transform hover:scale-125"
            />
          );
        })}

      {/* Native accessible range slider overlaid cleanly for butter-smooth scrubbing */}
      <input
        type="range"
        min={0}
        max={safeDuration || 100}
        step={0.1}
        value={safeDuration > 0 ? clampedCurrent : 0}
        disabled={safeDuration <= 0}
        onChange={(e) => onSeek(Number(e.target.value))}
        onInput={(e) => onSeek(Number((e.target as HTMLInputElement).value))}
        aria-label="شريط التقدم الزمني"
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 disabled:cursor-default"
      />

      {/* Crisp Playhead Thumb */}
      <div
        className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full shadow-sm border-2 transition-transform group-hover/scrub:scale-110 ${
          isDark
            ? 'bg-amber-400 border-stone-950'
            : 'bg-amber-700 border-white'
        }`}
        style={{ left: `${playedPct}%` }}
      />
    </div>
  );
};

interface SharedMediaControlProps {
  mediaRef: React.RefObject<HTMLMediaElement | null>;
  loop: boolean;
  loopStart: number | null;
  loopEnd: number | null;
  segmentLoopEnabled: boolean;
  markers: MediaMarker[];
  duration: number;
  currentTime: number;
  isEditable: boolean;
  updateAttributes: (attrs: Record<string, any>) => void;
}

/**
 * Clean collapsible A→B Segment Loop & Timestamp Bookmarks tray shared by AudioBlock and VideoBlock.
 */
const AdvancedMediaTray: React.FC<SharedMediaControlProps> = ({
  mediaRef,
  loopStart,
  loopEnd,
  segmentLoopEnabled,
  markers,
  duration,
  currentTime,
  isEditable,
  updateAttributes,
}) => {
  const [startInput, setStartInput] = useState<string>(() =>
    loopStart !== null ? formatMediaTime(loopStart) : ''
  );
  const [endInput, setEndInput] = useState<string>(() =>
    loopEnd !== null ? formatMediaTime(loopEnd) : ''
  );
  const [markerLabel, setMarkerLabel] = useState('');
  const [abFeedback, setAbFeedback] = useState<string | null>(null);

  useEffect(() => {
    setStartInput(loopStart !== null ? formatMediaTime(loopStart) : '');
  }, [loopStart]);

  useEffect(() => {
    setEndInput(loopEnd !== null ? formatMediaTime(loopEnd) : '');
  }, [loopEnd]);

  const bounds = resolveSegmentLoopBounds(loopStart, loopEnd, duration);

  const commitStart = (raw: string) => {
    if (!isEditable) return;
    setStartInput(raw);
    setAbFeedback(null);
    if (!raw.trim()) {
      updateAttributes({ loopStart: null, segmentLoopEnabled: false });
      return;
    }
    const parsed = parseMediaTimeInput(raw);
    if (parsed !== null) {
      updateAttributes({ loopStart: parsed });
    }
  };

  const commitEnd = (raw: string) => {
    if (!isEditable) return;
    setEndInput(raw);
    setAbFeedback(null);
    if (!raw.trim()) {
      updateAttributes({ loopEnd: null, segmentLoopEnabled: false });
      return;
    }
    const parsed = parseMediaTimeInput(raw);
    if (parsed !== null) {
      updateAttributes({ loopEnd: parsed });
    }
  };

  const setAFromCurrent = () => {
    if (!isEditable) return;
    const el = mediaRef.current;
    const t = el ? Math.round(el.currentTime * 10) / 10 : Math.round(currentTime * 10) / 10;
    setAbFeedback(null);
    setStartInput(formatMediaTime(t));
    updateAttributes({ loopStart: t });
  };

  const setBFromCurrent = () => {
    if (!isEditable) return;
    const el = mediaRef.current;
    const t = el ? Math.round(el.currentTime * 10) / 10 : Math.round(currentTime * 10) / 10;
    setAbFeedback(null);
    setEndInput(formatMediaTime(t));
    const effectiveStart = loopStart ?? 0;
    if (t > effectiveStart + 0.1) {
      updateAttributes({
        loopStart: effectiveStart,
        loopEnd: t,
        segmentLoopEnabled: true,
        loop: false,
      });
    } else {
      updateAttributes({ loopEnd: t });
      setAbFeedback('يجب أن يكون وقت النهاية (B) أكبر من البداية (A).');
    }
  };

  const toggleSegmentLoop = () => {
    if (!isEditable) return;
    setAbFeedback(null);
    if (segmentLoopEnabled) {
      updateAttributes({ segmentLoopEnabled: false });
      return;
    }
    const parsedStart = startInput.trim() ? parseMediaTimeInput(startInput) : loopStart;
    const parsedEnd = endInput.trim() ? parseMediaTimeInput(endInput) : loopEnd;
    const resolved = resolveSegmentLoopBounds(parsedStart, parsedEnd, duration);
    if (!resolved.isValid) {
      setAbFeedback('حدد البداية (من) والنهاية (إلى) بشكل صحيح، مثل 0:10 إلى 0:25.');
      return;
    }
    updateAttributes({
      loopStart: resolved.start,
      loopEnd: resolved.end,
      segmentLoopEnabled: true,
      loop: false,
    });
    const el = mediaRef.current;
    if (el) {
      el.currentTime = resolved.start;
      void el.play().catch(() => {});
    }
  };

  const clearSegmentLoop = () => {
    setAbFeedback(null);
    setStartInput('');
    setEndInput('');
    updateAttributes({
      loopStart: null,
      loopEnd: null,
      segmentLoopEnabled: false,
    });
  };

  const handleAddMarker = () => {
    const el = mediaRef.current;
    const t = Math.round((el ? el.currentTime : currentTime) * 10) / 10;
    const next: MediaMarker = {
      id: `mk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      time: t,
      label: markerLabel.trim() || `علامة ${formatMediaTime(t)}`,
    };
    const merged = normalizeMediaMarkers([...markers, next]);
    updateAttributes({ markers: merged });
    setMarkerLabel('');
  };

  const handleJumpMarker = (time: number) => {
    const el = mediaRef.current;
    if (!el) return;
    el.currentTime = time;
    void el.play().catch(() => {});
  };

  const handleRemoveMarker = (id: string) => {
    updateAttributes({ markers: markers.filter((m) => m.id !== id) });
  };

  return (
    <div
      data-testid="media-advanced-tray"
      data-media-interactive="true"
      className="pt-2.5 mt-2 border-t border-stone-200/80 space-y-2.5 font-sans text-xs"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* A → B Segment Loop Controls */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] font-bold text-stone-600 ml-1">
            تكرار مقطع (<span dir="ltr" className="inline-block">A→B</span>):
          </span>

          <div className="inline-flex items-center gap-1 bg-white border border-stone-200 rounded-lg px-1.5 py-0.5">
            <span className="text-[10px] font-bold text-stone-400">من</span>
            <input
              type="text"
              dir="ltr"
              value={startInput}
              onChange={(e) => commitStart(e.target.value)}
              placeholder="0:00"
              aria-label="بداية التكرار A"
              className="w-14 text-center text-xs font-mono tabular-nums text-stone-800 bg-transparent focus:outline-none"
            />
            <button
              type="button"
              onClick={setAFromCurrent}
              title="تعيين البداية A من الثانية الحالية"
              aria-label="تعيين بداية المقطع A من الوقت الحالي"
              className="px-1.5 py-0.5 rounded bg-stone-100 hover:bg-amber-100 text-stone-700 hover:text-amber-900 text-[10px] font-bold transition-colors cursor-pointer"
            >
              A الآن
            </button>
          </div>

          <span className="text-stone-400" aria-hidden="true">←</span>

          <div className="inline-flex items-center gap-1 bg-white border border-stone-200 rounded-lg px-1.5 py-0.5">
            <span className="text-[10px] font-bold text-stone-400">إلى</span>
            <input
              type="text"
              dir="ltr"
              value={endInput}
              onChange={(e) => commitEnd(e.target.value)}
              placeholder="0:15"
              aria-label="نهاية التكرار B"
              className="w-14 text-center text-xs font-mono tabular-nums text-stone-800 bg-transparent focus:outline-none"
            />
            <button
              type="button"
              onClick={setBFromCurrent}
              title="تعيين النهاية B من الثانية الحالية وتشغيل التكرار"
              aria-label="تعيين نهاية المقطع B من الوقت الحالي"
              className="px-1.5 py-0.5 rounded bg-stone-100 hover:bg-amber-100 text-stone-700 hover:text-amber-900 text-[10px] font-bold transition-colors cursor-pointer"
            >
              B الآن
            </button>
          </div>

          <button
            type="button"
            onClick={toggleSegmentLoop}
            aria-pressed={segmentLoopEnabled}
            data-testid="toggle-ab-loop-btn"
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
              segmentLoopEnabled && bounds.isValid
                ? 'bg-amber-700 border-amber-700 text-white'
                : 'bg-white border-stone-200 text-stone-700 hover:bg-amber-50 hover:border-amber-300'
            }`}
          >
            <Repeat1 size={12} />
            <span>
              {segmentLoopEnabled && bounds.isValid ? 'إيقاف ' : 'تفعيل '}
              <span dir="ltr" className="inline-block">A→B</span>
            </span>
          </button>

          {(loopStart !== null || loopEnd !== null || segmentLoopEnabled) && (
            <button
              type="button"
              onClick={clearSegmentLoop}
              title="مسح حدود التكرار"
              aria-label="مسح حدود التكرار A إلى B"
              className="p-1 rounded-lg text-stone-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {abFeedback && <div className="text-[11px] text-rose-600 font-medium">{abFeedback}</div>}

      {/* Timestamp Bookmarks */}
      <div className="space-y-1.5">
        {isEditable && (
          <div className="flex items-center gap-1.5">
            <Bookmark size={12} className="text-amber-700 shrink-0" />
            <input
              type="text"
              value={markerLabel}
              onChange={(e) => setMarkerLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddMarker();
                }
              }}
              placeholder={`أضف علامة عند ${formatMediaTime(currentTime) || '0:00'} (مثلاً: دليل المسألة)...`}
              aria-label="وصف العلامة الزمنية"
              className="flex-1 min-w-0 bg-white border border-stone-200 rounded-lg px-2.5 py-1 text-[11px] text-stone-800 placeholder:text-stone-400 focus:outline-none focus:border-amber-400"
            />
            <button
              type="button"
              onClick={handleAddMarker}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-stone-100 hover:bg-amber-100 text-stone-700 hover:text-amber-950 text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus size={11} />
              <span>حفظ علامة</span>
            </button>
          </div>
        )}

        {markers.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
            {markers.map((m) => (
              <div
                key={m.id}
                className="inline-flex items-center gap-1 bg-white border border-stone-200/90 rounded-lg pr-2 pl-1 py-0.5 text-[11px] text-stone-700"
              >
                <button
                  type="button"
                  onClick={() => handleJumpMarker(m.time)}
                  title={`الانتقال إلى ${formatMediaTime(m.time)}`}
                  className="inline-flex items-center gap-1.5 hover:text-amber-800 transition-colors cursor-pointer"
                >
                  <span dir="ltr" className="font-mono font-bold text-amber-800 tabular-nums">
                    {formatMediaTime(m.time)}
                  </span>
                  <span className="max-w-[160px] truncate">{m.label}</span>
                </button>
                {isEditable && (
                  <button
                    type="button"
                    onClick={() => handleRemoveMarker(m.id)}
                    aria-label={`حذف العلامة ${m.label}`}
                    className="p-0.5 text-stone-400 hover:text-rose-600 cursor-pointer"
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

const AudioBlockView: React.FC<any> = ({ node, updateAttributes, deleteNode, selected, editor }) => {
  const editorSettings = useEditorSettings();
  const skipSeconds = editorSettings.mediaSkipSeconds ?? 5;
  const showSourceBar = editorSettings.showMediaSourceBar !== false;
  const defaultSpeed = editorSettings.defaultMediaSpeed ?? 1;

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const userChangedSpeedRef = useRef(false);
  const [speed, setSpeed] = useState<number>(defaultSpeed);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [duration, setDuration] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [bufferedEnd, setBufferedEnd] = useState<number>(0);
  const [showAdvanced, setShowAdvanced] = useState<boolean>(
    () =>
      Boolean(
        editorSettings.autoExpandMediaAdvancedTray ||
          node.attrs.segmentLoopEnabled ||
          (Array.isArray(node.attrs.markers) && node.attrs.markers.length > 0)
      )
  );

  useEffect(() => {
    if (!userChangedSpeedRef.current) {
      setSpeed(defaultSpeed);
    }
  }, [defaultSpeed]);

  const src: string = node.attrs.src || '';
  const filename: string = node.attrs.filename || '';
  const title: string = node.attrs.title || getDisplayMediaTitle(filename, 'تسجيل صوتي');
  const sourceText: string = node.attrs.source || '';
  const size: number = Number(node.attrs.size) || 0;
  const loop: boolean = Boolean(node.attrs.loop);
  const loopStart: number | null =
    typeof node.attrs.loopStart === 'number' && Number.isFinite(node.attrs.loopStart)
      ? node.attrs.loopStart
      : null;
  const loopEnd: number | null =
    typeof node.attrs.loopEnd === 'number' && Number.isFinite(node.attrs.loopEnd)
      ? node.attrs.loopEnd
      : null;
  const segmentLoopEnabled: boolean = Boolean(node.attrs.segmentLoopEnabled);
  const markers: MediaMarker[] = normalizeMediaMarkers(node.attrs.markers);
  const ext = (getFileExtension(filename || src) || 'MP3').toUpperCase();
  const isEditable = editor?.isEditable !== false;
  const abBounds = resolveSegmentLoopBounds(loopStart, loopEnd, duration);

  useEffect(() => {
    setErrorMessage(null);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
  }, [src]);

  const { paneId } = useEditorWorkspace();
  const audioWrapperRef = useRef<HTMLDivElement>(null);
  const audioPlayerIdRef = useRef(`audio_${Math.random().toString(36).slice(2, 10)}`);

  useEffect(() => {
    if (!src) return;
    return mediaPlayerRegistry.register({
      id: audioPlayerIdRef.current,
      paneId,
      src,
      kind: 'audio',
      getCurrentTime: () => audioRef.current?.currentTime || 0,
      seekAndPlay: (seconds: number) => {
        const el = audioRef.current;
        if (!el) return;
        const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : seconds;
        el.currentTime = Math.max(0, Math.min(maxDur, seconds));
        setCurrentTime(el.currentTime);
        void el.play().catch(() => {});
      },
      getElement: () => audioWrapperRef.current,
    });
  }, [paneId, src]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      if (segmentLoopEnabled && abBounds.isValid && (el.currentTime < abBounds.start || el.currentTime >= abBounds.end - 0.05)) {
        el.currentTime = abBounds.start;
      }
      try {
        await el.play();
      } catch (err) {
        console.warn('Audio play interrupted:', err);
      }
    } else {
      el.pause();
    }
  };

  const handleSeek = (seconds: number) => {
    const el = audioRef.current;
    if (!el || !Number.isFinite(seconds)) return;
    const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : seconds;
    el.currentTime = Math.max(0, Math.min(maxDur, seconds));
    setCurrentTime(el.currentTime);
  };

  const toggleMute = () => {
    const el = audioRef.current;
    if (!el) return;
    const nextMuted = !el.muted;
    el.muted = nextMuted;
    setIsMuted(nextMuted);
  };

  const handleVolumeChange = (nextVol: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.volume = nextVol;
    el.muted = nextVol === 0;
    setVolume(nextVol);
    setIsMuted(nextVol === 0);
  };

  const cycleSpeed = () => {
    userChangedSpeedRef.current = true;
    const idx = MEDIA_PLAYBACK_SPEEDS.indexOf(speed as (typeof MEDIA_PLAYBACK_SPEEDS)[number]);
    const next = MEDIA_PLAYBACK_SPEEDS[(idx + 1) % MEDIA_PLAYBACK_SPEEDS.length];
    setSpeed(next);
  };

  const skipBy = (delta: number) => {
    const el = audioRef.current;
    if (!el) return;
    const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : Infinity;
    el.currentTime = Math.max(0, Math.min(maxDur, el.currentTime + delta));
    setCurrentTime(el.currentTime);
  };

  const handleTimeUpdate = () => {
    const el = audioRef.current;
    if (!el) return;
    setCurrentTime(el.currentTime);
    if (shouldWrapSegmentLoop(el.currentTime, loopStart, loopEnd, segmentLoopEnabled, el.duration)) {
      el.currentTime = abBounds.start;
    }
  };

  const handleEnded = () => {
    const el = audioRef.current;
    if (!el) return;
    if (segmentLoopEnabled && abBounds.isValid) {
      el.currentTime = abBounds.start;
      void el.play().catch(() => {});
    } else {
      setIsPlaying(false);
    }
  };

  const updateBuffered = () => {
    const el = audioRef.current;
    if (!el || el.buffered.length === 0) return;
    setBufferedEnd(el.buffered.end(el.buffered.length - 1));
  };

  const toggleFullLoop = () => {
    if (!isEditable) return;
    const next = !loop;
    updateAttributes({
      loop: next,
      ...(next ? { segmentLoopEnabled: false } : {}),
    });
  };

  const retryLoad = () => {
    setErrorMessage(null);
    const el = audioRef.current;
    if (el) {
      el.load();
    }
  };

  return (
    <NodeViewWrapper
      as="div"
      ref={audioWrapperRef}
      data-testid="scholarly-audio-block"
      contentEditable={false}
      dir="rtl"
      className={`scholarly-media-block scholarly-audio-block my-5 rounded-xl border bg-[#FAF9F5] overflow-hidden transition-colors select-none ${
        selected ? 'border-amber-500 ring-2 ring-amber-200/70' : 'border-stone-200/90 hover:border-stone-300'
      }`}
    >
      {/* Hidden native audio element controlled via reliable React transport */}
      <audio
        ref={audioRef}
        loop={loop && !segmentLoopEnabled}
        preload="metadata"
        src={src}
        onLoadedMetadata={(e) => {
          setDuration(e.currentTarget.duration || 0);
          setErrorMessage(null);
          updateBuffered();
        }}
        onProgress={updateBuffered}
        onPlay={() => {
          mediaPlayerRegistry.markActive(audioPlayerIdRef.current);
          setIsPlaying(true);
        }}
        onPause={() => setIsPlaying(false)}
        onTimeUpdate={handleTimeUpdate}
        onEnded={handleEnded}
        onError={(e) => setErrorMessage(describeMediaError(e.currentTarget, 'audio'))}
        className="hidden"
      />

      <div className="px-4 py-3 space-y-2.5">
        {/* Header Row */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-lg bg-amber-100/90 text-amber-800 flex items-center justify-center shrink-0">
              <Headphones size={16} />
            </div>
            <div className="min-w-0 flex-1">
              {isEditable ? (
                <input
                  type="text"
                  value={title}
                  onChange={(e) => updateAttributes({ title: e.target.value })}
                  placeholder="عنوان التسجيل الصوتي..."
                  aria-label="عنوان التسجيل الصوتي"
                  className="w-full bg-transparent text-sm font-bold text-stone-900 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:px-2 focus:py-0.5 focus:rounded-md transition-colors font-sans truncate"
                />
              ) : (
                <div className="text-sm font-bold text-stone-900 truncate font-sans">{title}</div>
              )}
              <div className="flex items-center gap-1.5 text-[11px] text-stone-500 font-sans tabular-nums flex-wrap">
                <span>ملف صوتي</span>
                <span aria-hidden="true">·</span>
                <span dir="ltr">{ext}</span>
                {size > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span dir="ltr">{formatMediaFileSize(size)}</span>
                  </>
                )}
                {loop && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-800 font-semibold">تكرار مستمر</span>
                  </>
                )}
                {segmentLoopEnabled && abBounds.isValid && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span dir="ltr" className="text-amber-800 font-mono font-semibold">
                      A→B {formatMediaTime(abBounds.start)}–{formatMediaTime(abBounds.end)}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Compact Utility Controls */}
          <div className="flex items-center gap-1 shrink-0" data-media-interactive="true">
            {isEditable && (
              <button
                type="button"
                data-testid="audio-insert-timestamp-btn"
                onClick={() => {
                  mediaPlayerRegistry.markActive(audioPlayerIdRef.current);
                  dispatchInsertTimestampEvent({
                    paneId,
                    seconds: audioRef.current?.currentTime ?? currentTime,
                    mediaSrc: src,
                  });
                }}
                title="إدراج طابع زمني للوقت الحالي في المحرر (Ctrl+M)"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200/80 text-amber-800 transition-colors cursor-pointer text-[11px] font-bold"
              >
                <Timer size={12} />
                <span className="hidden sm:inline">إدراج طابع زمني</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => skipBy(-skipSeconds)}
              title={`رجوع ${skipSeconds} ثوانٍ`}
              aria-label={`رجوع ${skipSeconds} ثوانٍ`}
              className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-200/60 transition-colors cursor-pointer text-[10px] font-mono tabular-nums"
            >
              <RotateCcw size={12} />
              <span dir="ltr">-{skipSeconds}</span>
            </button>
            <button
              type="button"
              onClick={() => skipBy(skipSeconds)}
              title={`تقديم ${skipSeconds} ثوانٍ`}
              aria-label={`تقديم ${skipSeconds} ثوانٍ`}
              className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-200/60 transition-colors cursor-pointer text-[10px] font-mono tabular-nums"
            >
              <span dir="ltr">+{skipSeconds}</span>
              <RotateCw size={12} />
            </button>
            <button
              type="button"
              onClick={toggleFullLoop}
              aria-pressed={loop}
              title={loop ? 'إيقاف التكرار الكامل' : 'تكرار كامل للملف الصوتي'}
              aria-label="تكرار كامل للملف الصوتي"
              className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                loop
                  ? 'bg-amber-700 border-amber-700 text-white'
                  : 'bg-white border-stone-200 text-stone-600 hover:bg-amber-50 hover:border-amber-300'
              }`}
            >
              <Repeat size={13} />
            </button>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              title="تكرار من ثانية إلى ثانية (A→B) وعلامات زمنية"
              aria-label="خيارات التكرار A إلى B والعلامات الزمنية"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                showAdvanced || (segmentLoopEnabled && abBounds.isValid)
                  ? 'bg-amber-100 border-amber-300 text-amber-950'
                  : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-100'
              }`}
            >
              <SlidersHorizontal size={12} />
              <span dir="ltr">A→B</span>
            </button>
            <button
              type="button"
              onClick={cycleSpeed}
              title="تغيير سرعة التشغيل"
              aria-label={`سرعة التشغيل ${speed}x`}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-stone-200 bg-white hover:bg-amber-50 hover:border-amber-300 text-stone-700 text-xs font-mono tabular-nums font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Gauge size={12} className="text-amber-700" />
              <span dir="ltr">{speed}x</span>
            </button>
            {isEditable && (
              <button
                type="button"
                onClick={() => deleteNode()}
                title="حذف الملف الصوتي من المسألة"
                aria-label="حذف الملف الصوتي"
                className="p-1.5 rounded-lg text-stone-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>

        {/* Audio Transport Bar */}
        {errorMessage ? (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-sans flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle size={15} className="shrink-0" />
              <span>{errorMessage}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={retryLoad}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white border border-rose-200 text-rose-800 hover:bg-rose-100 text-[11px] font-bold cursor-pointer"
              >
                <RefreshCw size={11} />
                <span>إعادة المحاولة</span>
              </button>
              {src && (
                <a
                  href={src}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-rose-700 text-white hover:bg-rose-800 text-[11px] font-bold"
                >
                  <ExternalLink size={11} />
                  <span>فتح الملف</span>
                </a>
              )}
            </div>
          </div>
        ) : (
          <div
            dir="ltr"
            data-media-interactive="true"
            className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl bg-white border border-stone-200/80"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => void togglePlay()}
              aria-label={isPlaying ? 'إيقاف مؤقت للصوت' : 'تشغيل الصوت'}
              title={isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
              className="w-8 h-8 rounded-full bg-amber-700 hover:bg-amber-800 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer shadow-xs"
            >
              {isPlaying ? <Pause size={14} /> : <Play size={14} className="ml-0.5" />}
            </button>

            <span className="text-[11px] font-mono tabular-nums text-stone-600 shrink-0 min-w-[78px] text-center">
              {formatMediaTime(currentTime) || '0:00'} / {formatMediaTime(duration) || '0:00'}
            </span>

            <TimelineScrubber
              currentTime={currentTime}
              duration={duration}
              bufferedEnd={bufferedEnd}
              abBounds={abBounds}
              segmentLoopEnabled={segmentLoopEnabled}
              markers={markers}
              onSeek={handleSeek}
              variant="light"
            />

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted ? 'إلغاء كتم الصوت' : 'كتم الصوت'}
                className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-100 transition-colors cursor-pointer"
              >
                {isMuted || volume === 0 ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
                aria-label="مستوى الصوت"
                className="w-14 accent-amber-700 cursor-pointer hidden sm:block"
              />
            </div>
          </div>
        )}

        {/* Collapsible A→B Loop & Timestamp Bookmarks */}
        {showAdvanced && (
          <AdvancedMediaTray
            mediaRef={audioRef}
            loop={loop}
            loopStart={loopStart}
            loopEnd={loopEnd}
            segmentLoopEnabled={segmentLoopEnabled}
            markers={markers}
            duration={duration}
            currentTime={currentTime}
            isEditable={isEditable}
            updateAttributes={updateAttributes}
          />
        )}
      </div>

      {/* Subtle Small Grey Source / Caption Area Underneath */}
      {showSourceBar && (isEditable || sourceText) && (
        <div className="px-4 py-1.5 bg-stone-100/80 border-t border-stone-200/70" data-media-interactive="true">
          {isEditable ? (
            <input
              type="text"
              value={sourceText}
              onChange={(e) => updateAttributes({ source: e.target.value })}
              placeholder="المصدر أو ملاحظة صغيرة حول التسجيل..."
              aria-label="مصدر أو تعليق التسجيل الصوتي"
              className="w-full bg-transparent text-[11.5px] text-stone-500 placeholder:text-stone-400/90 focus:text-stone-700 focus:outline-none font-sans"
            />
          ) : (
            <div className="text-[11.5px] text-stone-500 font-sans">{sourceText}</div>
          )}
        </div>
      )}
    </NodeViewWrapper>
  );
};

const VideoBlockView: React.FC<any> = ({ node, updateAttributes, deleteNode, selected, editor }) => {
  const editorSettings = useEditorSettings();
  const skipSeconds = editorSettings.mediaSkipSeconds ?? 5;
  const showSourceBar = editorSettings.showMediaSourceBar !== false;
  const defaultSpeed = editorSettings.defaultMediaSpeed ?? 1;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const userChangedSpeedRef = useRef(false);
  const [speed, setSpeed] = useState<number>(defaultSpeed);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [codecWarning, setCodecWarning] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [duration, setDuration] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [bufferedEnd, setBufferedEnd] = useState<number>(0);
  const [showAdvanced, setShowAdvanced] = useState<boolean>(
    () =>
      Boolean(
        editorSettings.autoExpandMediaAdvancedTray ||
          node.attrs.segmentLoopEnabled ||
          (Array.isArray(node.attrs.markers) && node.attrs.markers.length > 0)
      )
  );

  useEffect(() => {
    if (!userChangedSpeedRef.current) {
      setSpeed(defaultSpeed);
    }
  }, [defaultSpeed]);

  const src: string = node.attrs.src || '';
  const filename: string = node.attrs.filename || '';
  const title: string = node.attrs.title || getDisplayMediaTitle(filename, 'مقطع فيديو');
  const sourceText: string = node.attrs.source || '';
  const size: number = Number(node.attrs.size) || 0;
  const loop: boolean = Boolean(node.attrs.loop);
  const loopStart: number | null =
    typeof node.attrs.loopStart === 'number' && Number.isFinite(node.attrs.loopStart)
      ? node.attrs.loopStart
      : null;
  const loopEnd: number | null =
    typeof node.attrs.loopEnd === 'number' && Number.isFinite(node.attrs.loopEnd)
      ? node.attrs.loopEnd
      : null;
  const segmentLoopEnabled: boolean = Boolean(node.attrs.segmentLoopEnabled);
  const markers: MediaMarker[] = normalizeMediaMarkers(node.attrs.markers);
  const widthPreset: WidthPreset =
    node.attrs.width === 'sm' || node.attrs.width === 'md' || node.attrs.width === 'full'
      ? node.attrs.width
      : editorSettings.defaultVideoWidth || 'full';
  const ext = (getFileExtension(filename || src) || 'MP4').toUpperCase();
  const isEditable = editor?.isEditable !== false;
  const abBounds = resolveSegmentLoopBounds(loopStart, loopEnd, duration);

  useEffect(() => {
    setErrorMessage(null);
    setCodecWarning(false);
    setIsPlaying(false);
    setIsBuffering(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
  }, [src]);

  const { paneId } = useEditorWorkspace();
  const videoPlayerIdRef = useRef(`video_${Math.random().toString(36).slice(2, 10)}`);

  useEffect(() => {
    if (!src) return;
    return mediaPlayerRegistry.register({
      id: videoPlayerIdRef.current,
      paneId,
      src,
      kind: 'video',
      getCurrentTime: () => videoRef.current?.currentTime || 0,
      seekAndPlay: (seconds: number) => {
        const el = videoRef.current;
        if (!el) return;
        const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : seconds;
        el.currentTime = Math.max(0, Math.min(maxDur, seconds));
        setCurrentTime(el.currentTime);
        void el.play().catch(() => {});
      },
      getElement: () => playerContainerRef.current,
    });
  }, [paneId, src]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = speed;
    }
  }, [speed]);

  useEffect(() => {
    const onFsChange = () => {
      const container = playerContainerRef.current;
      const vid = videoRef.current;
      const fsEl = document.fullscreenElement;
      setIsFullscreen(Boolean(fsEl && (fsEl === container || fsEl === vid)));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePlay = async () => {
    const el = videoRef.current;
    if (!el || errorMessage) return;
    if (el.paused || el.ended) {
      if (segmentLoopEnabled && abBounds.isValid && (el.currentTime < abBounds.start || el.currentTime >= abBounds.end - 0.05)) {
        el.currentTime = abBounds.start;
      }
      try {
        await el.play();
      } catch (err: any) {
        console.warn('Video playback start failed:', err);
        if (el.error) {
          setErrorMessage(describeMediaError(el, 'video'));
        }
      }
    } else {
      el.pause();
    }
  };

  const handleSeek = (seconds: number) => {
    const el = videoRef.current;
    if (!el || !Number.isFinite(seconds)) return;
    const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : seconds;
    el.currentTime = Math.max(0, Math.min(maxDur, seconds));
    setCurrentTime(el.currentTime);
  };

  const toggleMute = () => {
    const el = videoRef.current;
    if (!el) return;
    const nextMuted = !el.muted;
    el.muted = nextMuted;
    setIsMuted(nextMuted);
  };

  const handleVolumeChange = (nextVol: number) => {
    const el = videoRef.current;
    if (!el) return;
    el.volume = nextVol;
    el.muted = nextVol === 0;
    setVolume(nextVol);
    setIsMuted(nextVol === 0);
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      const target = playerContainerRef.current || videoRef.current;
      if (target && typeof target.requestFullscreen === 'function') {
        await target.requestFullscreen();
      }
    } catch {
      // ignore if fullscreen is blocked by iframe policy
    }
  };

  const togglePiP = async () => {
    const el = videoRef.current as any;
    if (!el) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (typeof el.requestPictureInPicture === 'function') {
        await el.requestPictureInPicture();
      }
    } catch {
      // ignore if PiP unavailable
    }
  };

  const cycleSpeed = () => {
    userChangedSpeedRef.current = true;
    const idx = MEDIA_PLAYBACK_SPEEDS.indexOf(speed as (typeof MEDIA_PLAYBACK_SPEEDS)[number]);
    const next = MEDIA_PLAYBACK_SPEEDS[(idx + 1) % MEDIA_PLAYBACK_SPEEDS.length];
    setSpeed(next);
  };

  const skipBy = (delta: number) => {
    const el = videoRef.current;
    if (!el) return;
    const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : Infinity;
    el.currentTime = Math.max(0, Math.min(maxDur, el.currentTime + delta));
    setCurrentTime(el.currentTime);
  };

  const handleTimeUpdate = () => {
    const el = videoRef.current;
    if (!el) return;
    setCurrentTime(el.currentTime);
    if (shouldWrapSegmentLoop(el.currentTime, loopStart, loopEnd, segmentLoopEnabled, el.duration)) {
      el.currentTime = abBounds.start;
    }
  };

  const handleEnded = () => {
    const el = videoRef.current;
    if (!el) return;
    if (segmentLoopEnabled && abBounds.isValid) {
      el.currentTime = abBounds.start;
      void el.play().catch(() => {});
    } else {
      setIsPlaying(false);
    }
  };

  const updateBuffered = () => {
    const el = videoRef.current;
    if (!el || el.buffered.length === 0) return;
    setBufferedEnd(el.buffered.end(el.buffered.length - 1));
  };

  const toggleFullLoop = () => {
    if (!isEditable) return;
    const next = !loop;
    updateAttributes({
      loop: next,
      ...(next ? { segmentLoopEnabled: false } : {}),
    });
  };

  const retryLoad = () => {
    setErrorMessage(null);
    setCodecWarning(false);
    const el = videoRef.current;
    if (el) {
      el.load();
    }
  };

  const canPiP =
    typeof document !== 'undefined' && Boolean((document as any).pictureInPictureEnabled);

  return (
    <NodeViewWrapper
      as="div"
      data-testid="scholarly-video-block"
      contentEditable={false}
      dir="rtl"
      className={`scholarly-media-block scholarly-video-block my-5 ${VIDEO_WIDTH_CLASS[widthPreset]} rounded-xl overflow-hidden border bg-[#FAF9F5] transition-colors select-none ${
        selected ? 'border-amber-500 ring-2 ring-amber-200/70' : 'border-stone-200/90 hover:border-stone-300'
      }`}
    >
      {/* Dedicated Video Surface + Custom Transport Bar (immune to ProseMirror contenteditable / shadow-DOM glitches) */}
      <div
        ref={playerContainerRef}
        data-media-interactive="true"
        className="bg-stone-950 w-full flex flex-col"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          className={`relative w-full bg-black flex items-center justify-center ${
            isFullscreen ? 'flex-1 min-h-0' : ''
          }`}
        >
          {errorMessage ? (
            <div className="w-full px-5 py-10 flex flex-col items-center justify-center text-center gap-2.5 text-stone-300 font-sans">
              <AlertCircle size={24} className="text-rose-400" />
              <p className="text-xs font-medium max-w-md leading-relaxed">{errorMessage}</p>
              <code dir="ltr" className="text-[11px] text-amber-300 font-mono">
                {filename || src}
              </code>
              <div className="flex items-center gap-2 mt-1">
                <button
                  type="button"
                  onClick={retryLoad}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-100 text-xs font-bold transition-colors cursor-pointer"
                >
                  <RefreshCw size={12} />
                  <span>إعادة المحاولة</span>
                </button>
                {src && (
                  <a
                    href={src}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-600 text-white text-xs font-bold transition-colors"
                  >
                    <ExternalLink size={12} />
                    <span>فتح / تنزيل الملف</span>
                  </a>
                )}
              </div>
            </div>
          ) : (
            <>
              <video
                ref={videoRef}
                playsInline
                loop={loop && !segmentLoopEnabled}
                preload="metadata"
                src={src}
                onClick={(e) => {
                  e.stopPropagation();
                  void togglePlay();
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  void toggleFullscreen();
                }}
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  setDuration(v.duration || 0);
                  setErrorMessage(null);
                  setCodecWarning(v.videoWidth === 0 && v.duration > 0);
                  updateBuffered();
                }}
                onLoadedData={(e) => {
                  const v = e.currentTarget;
                  if (v.videoWidth > 0) setCodecWarning(false);
                }}
                onProgress={updateBuffered}
                onWaiting={() => setIsBuffering(true)}
                onPlaying={() => {
                  setIsBuffering(false);
                  setIsPlaying(true);
                }}
                onPlay={() => {
                  mediaPlayerRegistry.markActive(videoPlayerIdRef.current);
                  setIsPlaying(true);
                }}
                onPause={() => {
                  setIsPlaying(false);
                  setIsBuffering(false);
                }}
                onTimeUpdate={handleTimeUpdate}
                onEnded={handleEnded}
                onError={(e) => setErrorMessage(describeMediaError(e.currentTarget, 'video'))}
                className={`w-full bg-black block cursor-pointer focus:outline-none ${
                  isFullscreen ? 'max-h-full h-full object-contain' : 'max-h-[520px] min-h-[200px] object-contain'
                }`}
              />

              {/* Centered Play Overlay when paused (clicking toggles play immediately) */}
              {!isPlaying && !isBuffering && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void togglePlay();
                  }}
                  aria-label="تشغيل الفيديو"
                  data-testid="video-center-play-btn"
                  className="absolute inset-0 flex items-center justify-center bg-black/20 hover:bg-black/30 transition-colors cursor-pointer group/play"
                >
                  <span className="w-14 h-14 rounded-full bg-amber-700/95 group-hover/play:bg-amber-600 group-hover/play:scale-105 text-white flex items-center justify-center shadow-xl transition-all">
                    <Play size={24} className="ml-1" />
                  </span>
                </button>
              )}

              {/* Subtle Buffering Indicator */}
              {isBuffering && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
                  <Loader2 size={28} className="text-amber-400 animate-spin" />
                </div>
              )}

              {/* Helpful warning if file has audio track only / unsupported HEVC video codec */}
              {codecWarning && (
                <div className="absolute top-2.5 inset-x-3 z-20 px-3 py-1.5 rounded-lg bg-stone-900/90 border border-amber-500/40 text-amber-200 text-[11px] font-sans flex items-center justify-between gap-2">
                  <span>الصوت يعمل لكن ترميز الصورة (مثل H.265/HEVC) غير مدعوم في المتصفح. حوّل الملف إلى MP4 (H.264) أو افتحه بمشغّل الجهاز.</span>
                  {src && (
                    <a
                      href={src}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 underline text-amber-300 font-bold"
                    >
                      فتح
                    </a>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Always-responsive Video Transport Bar (LTR timeline) */}
        {!errorMessage && (
          <div
            dir="ltr"
            data-testid="video-transport-bar"
            data-media-interactive="true"
            className="px-3 py-2 bg-stone-900/95 border-t border-stone-800 flex items-center gap-2.5 text-stone-100"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => void togglePlay()}
              data-testid="video-play-toggle-btn"
              aria-label={isPlaying ? 'إيقاف الفيديو مؤقتاً' : 'تشغيل الفيديو'}
              title={isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
              className="w-8 h-8 rounded-lg bg-amber-600 hover:bg-amber-500 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            >
              {isPlaying ? <Pause size={15} /> : <Play size={15} className="ml-0.5" />}
            </button>

            <span className="text-[11px] font-mono tabular-nums text-stone-300 shrink-0 min-w-[78px] text-center">
              {formatMediaTime(currentTime) || '0:00'} / {formatMediaTime(duration) || '0:00'}
            </span>

            <TimelineScrubber
              currentTime={currentTime}
              duration={duration}
              bufferedEnd={bufferedEnd}
              abBounds={abBounds}
              segmentLoopEnabled={segmentLoopEnabled}
              markers={markers}
              onSeek={handleSeek}
              variant="dark"
            />

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted ? 'إلغاء كتم صوت الفيديو' : 'كتم صوت الفيديو'}
                className="p-1.5 rounded-lg text-stone-300 hover:text-white hover:bg-stone-800 transition-colors cursor-pointer"
              >
                {isMuted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
                aria-label="مستوى صوت الفيديو"
                className="w-14 accent-amber-500 cursor-pointer hidden sm:block"
              />
              {canPiP && (
                <button
                  type="button"
                  onClick={() => void togglePiP()}
                  title="صورة داخل صورة (PiP)"
                  aria-label="صورة داخل صورة"
                  className="p-1.5 rounded-lg text-stone-300 hover:text-white hover:bg-stone-800 transition-colors cursor-pointer"
                >
                  <PictureInPicture2 size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                title={isFullscreen ? 'الخروج من ملء الشاشة' : 'ملء الشاشة'}
                aria-label={isFullscreen ? 'الخروج من ملء الشاشة' : 'ملء الشاشة'}
                className="p-1.5 rounded-lg text-stone-300 hover:text-white hover:bg-stone-800 transition-colors cursor-pointer"
              >
                {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Compact Caption & Controls Bar */}
      <div className="px-4 py-2.5 border-t border-stone-200/80 bg-[#FAF9F5] space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-7 h-7 rounded-lg bg-stone-200/80 text-stone-700 flex items-center justify-center shrink-0">
              <Film size={14} />
            </div>
            <div className="min-w-0 flex-1">
              {isEditable ? (
                <input
                  type="text"
                  value={title}
                  onChange={(e) => updateAttributes({ title: e.target.value })}
                  placeholder="عنوان مقطع الفيديو..."
                  aria-label="عنوان مقطع الفيديو"
                  className="w-full bg-transparent text-xs sm:text-sm font-bold text-stone-900 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:px-2 focus:py-0.5 focus:rounded-md transition-colors font-sans truncate"
                />
              ) : (
                <div className="text-xs sm:text-sm font-bold text-stone-900 truncate font-sans">{title}</div>
              )}
              <div className="flex items-center gap-1.5 text-[11px] text-stone-500 font-sans tabular-nums flex-wrap">
                <span>فيديو محلي</span>
                <span aria-hidden="true">·</span>
                <span dir="ltr">{ext}</span>
                {size > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span dir="ltr">{formatMediaFileSize(size)}</span>
                  </>
                )}
                {loop && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-800 font-semibold">تكرار مستمر</span>
                  </>
                )}
                {segmentLoopEnabled && abBounds.isValid && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span dir="ltr" className="text-amber-800 font-mono font-semibold">
                      A→B {formatMediaTime(abBounds.start)}–{formatMediaTime(abBounds.end)}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0" data-media-interactive="true">
            {isEditable && (
              <button
                type="button"
                data-testid="video-insert-timestamp-btn"
                onClick={() => {
                  mediaPlayerRegistry.markActive(videoPlayerIdRef.current);
                  dispatchInsertTimestampEvent({
                    paneId,
                    seconds: videoRef.current?.currentTime ?? currentTime,
                    mediaSrc: src,
                  });
                }}
                title="إدراج طابع زمني للوقت الحالي في المحرر (Ctrl+M)"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200/80 text-amber-800 transition-colors cursor-pointer text-[11px] font-bold"
              >
                <Timer size={12} />
                <span className="hidden sm:inline">إدراج طابع زمني</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => skipBy(-skipSeconds)}
              title={`رجوع ${skipSeconds} ثوانٍ`}
              aria-label={`رجوع ${skipSeconds} ثوانٍ`}
              className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-200/60 transition-colors cursor-pointer text-[10px] font-mono tabular-nums"
            >
              <RotateCcw size={12} />
              <span dir="ltr">-{skipSeconds}</span>
            </button>
            <button
              type="button"
              onClick={() => skipBy(skipSeconds)}
              title={`تقديم ${skipSeconds} ثوانٍ`}
              aria-label={`تقديم ${skipSeconds} ثوانٍ`}
              className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-200/60 transition-colors cursor-pointer text-[10px] font-mono tabular-nums"
            >
              <span dir="ltr">+{skipSeconds}</span>
              <RotateCw size={12} />
            </button>
            <button
              type="button"
              onClick={toggleFullLoop}
              aria-pressed={loop}
              title={loop ? 'إيقاف التكرار الكامل' : 'تكرار كامل للفيديو'}
              aria-label="تكرار كامل للفيديو"
              className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                loop
                  ? 'bg-amber-700 border-amber-700 text-white'
                  : 'bg-white border-stone-200 text-stone-600 hover:bg-amber-50 hover:border-amber-300'
              }`}
            >
              <Repeat size={13} />
            </button>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              title="تكرار من ثانية إلى ثانية (A→B) وعلامات زمنية"
              aria-label="خيارات التكرار A إلى B والعلامات الزمنية"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                showAdvanced || (segmentLoopEnabled && abBounds.isValid)
                  ? 'bg-amber-100 border-amber-300 text-amber-950'
                  : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-100'
              }`}
            >
              <SlidersHorizontal size={12} />
              <span dir="ltr">A→B</span>
            </button>
            {isEditable && (
              <button
                type="button"
                onClick={() => updateAttributes({ width: nextWidthPreset(widthPreset) })}
                title="تغيير عرض مشغّل الفيديو"
                aria-label={`حجم الفيديو: ${WIDTH_LABELS[widthPreset]}`}
                className="px-2 py-1 rounded-lg border border-stone-200 bg-white hover:bg-stone-100 text-stone-600 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                {WIDTH_LABELS[widthPreset]}
              </button>
            )}
            <button
              type="button"
              onClick={cycleSpeed}
              title="تغيير سرعة التشغيل"
              aria-label={`سرعة التشغيل ${speed}x`}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-stone-200 bg-white hover:bg-amber-50 hover:border-amber-300 text-stone-700 text-xs font-mono tabular-nums font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Gauge size={12} className="text-amber-700" />
              <span dir="ltr">{speed}x</span>
            </button>
            {isEditable && (
              <button
                type="button"
                onClick={() => deleteNode()}
                title="حذف الفيديو من المسألة"
                aria-label="حذف الفيديو"
                className="p-1.5 rounded-lg text-stone-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>

        {showAdvanced && (
          <AdvancedMediaTray
            mediaRef={videoRef}
            loop={loop}
            loopStart={loopStart}
            loopEnd={loopEnd}
            segmentLoopEnabled={segmentLoopEnabled}
            markers={markers}
            duration={duration}
            currentTime={currentTime}
            isEditable={isEditable}
            updateAttributes={updateAttributes}
          />
        )}
      </div>

      {/* Subtle Small Grey Source / Caption Area Underneath */}
      {showSourceBar && (isEditable || sourceText) && (
        <div className="px-4 py-1.5 bg-stone-100/80 border-t border-stone-200/70" data-media-interactive="true">
          {isEditable ? (
            <input
              type="text"
              value={sourceText}
              onChange={(e) => updateAttributes({ source: e.target.value })}
              placeholder="المصدر أو ملاحظة صغيرة حول المقطع..."
              aria-label="مصدر أو تعليق الفيديو"
              className="w-full bg-transparent text-[11.5px] text-stone-500 placeholder:text-stone-400/90 focus:text-stone-700 focus:outline-none font-sans"
            />
          ) : (
            <div className="text-[11.5px] text-stone-500 font-sans">{sourceText}</div>
          )}
        </div>
      )}
    </NodeViewWrapper>
  );
};

/**
 * Scholarly Image NodeView:
 * Preserves 100% compatibility with existing `{ type: 'image' }` nodes while adding a clean,
 * understated small grey source/caption strip right underneath the picture (not a footnote),
 * plus unobtrusive hover controls for Lightbox zoom, width preset, and delete.
 */
const ScholarlyImageView: React.FC<any> = ({
  node,
  updateAttributes,
  deleteNode,
  selected,
  editor,
  extension,
}) => {
  const editorSettings = useEditorSettings();
  const showSourceBar = editorSettings.showMediaSourceBar !== false;
  const [imgError, setImgError] = useState(false);
  const src: string = node.attrs.src || '';
  const alt: string = node.attrs.alt || 'صورة توثيقية';
  const caption: string = node.attrs.caption || '';
  const widthPreset: WidthPreset =
    node.attrs.width === 'sm' || node.attrs.width === 'md' || node.attrs.width === 'full'
      ? node.attrs.width
      : editorSettings.defaultImageWidth || 'full';
  const isEditable = editor?.isEditable !== false;
  const onOpenLightbox: ((url: string, altText?: string) => void) | undefined =
    extension?.options?.onOpenLightbox;

  useEffect(() => {
    setImgError(false);
  }, [src]);

  return (
    <NodeViewWrapper
      as="figure"
      data-testid="scholarly-image-block"
      contentEditable={false}
      dir="rtl"
      className={`scholarly-media-block scholarly-image-block group my-5 mx-auto flex flex-col items-center select-none ${IMAGE_WIDTH_CLASS[widthPreset]}`}
    >
      <div
        className={`relative w-full rounded-xl overflow-hidden border bg-white transition-colors ${
          selected ? 'border-amber-500 ring-2 ring-amber-200/70' : 'border-stone-200/90'
        }`}
      >
        {/* Quiet floating controls on hover / selection */}
        <div
          data-media-interactive="true"
          className={`absolute top-2 left-2 z-10 flex items-center gap-1 rounded-lg bg-stone-900/75 px-1.5 py-1 text-white transition-opacity ${
            selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {onOpenLightbox && src && !imgError && (
            <button
              type="button"
              onClick={() => onOpenLightbox(src, caption || alt)}
              title="تكبير الصورة"
              aria-label="تكبير الصورة"
              className="p-1 rounded hover:bg-white/15 transition-colors cursor-pointer"
            >
              <Maximize2 size={12} />
            </button>
          )}
          {isEditable && (
            <>
              <button
                type="button"
                onClick={() => updateAttributes({ width: nextWidthPreset(widthPreset) })}
                title="تغيير حجم عرض الصورة"
                aria-label={`حجم الصورة: ${WIDTH_LABELS[widthPreset]}`}
                className="px-1.5 py-0.5 rounded hover:bg-white/15 text-[10px] font-sans font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                {WIDTH_LABELS[widthPreset]}
              </button>
              <button
                type="button"
                onClick={() => deleteNode()}
                title="حذف الصورة"
                aria-label="حذف الصورة"
                className="p-1 rounded text-rose-300 hover:text-white hover:bg-rose-600/80 transition-colors cursor-pointer"
              >
                <Trash2 size={12} />
              </button>
            </>
          )}
        </div>

        {/* Image Display */}
        {imgError ? (
          <div className="w-full py-10 px-4 bg-stone-100 flex flex-col items-center justify-center gap-1.5 text-stone-500 text-xs font-sans">
            <ImageIcon size={22} className="text-stone-400" />
            <span>تعذر تحميل الصورة التوثيقية</span>
          </div>
        ) : (
          <img
            src={src}
            alt={caption || alt}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            onClick={() => {
              if (onOpenLightbox && src) onOpenLightbox(src, caption || alt);
            }}
            className="scholarly-image block w-full max-h-[520px] object-contain mx-auto cursor-pointer hover:opacity-95 transition-opacity bg-stone-50/40"
          />
        )}

        {/* Small Grey Source / Caption Area Underneath the Picture (Not a Footnote) */}
        {showSourceBar && (isEditable || caption) && (
          <figcaption
            data-testid="image-source-caption"
            data-media-interactive="true"
            className="w-full bg-stone-100/85 border-t border-stone-200/75 px-3 py-1.5 text-center"
          >
            {isEditable ? (
              <input
                type="text"
                value={caption}
                onChange={(e) => updateAttributes({ caption: e.target.value })}
                placeholder="أضف مصدر الصورة أو تعليقاً صغيراً تحتها..."
                aria-label="مصدر الصورة أو التعليق"
                className="w-full text-center bg-transparent text-[12px] leading-snug text-stone-600 placeholder:text-stone-400/90 focus:text-stone-800 focus:outline-none font-sans"
              />
            ) : (
              <span className="text-[12px] leading-snug text-stone-500 font-sans">{caption}</span>
            )}
          </figcaption>
        )}
      </div>
    </NodeViewWrapper>
  );
};

export interface ScholarlyImageOptions extends ImageOptions {
  onOpenLightbox?: (url: string, altText?: string) => void;
}

export const ScholarlyImage = ImageExtension.extend<ScholarlyImageOptions>({
  addOptions() {
    const parent = this.parent?.();
    return {
      inline: false,
      allowBase64: false,
      HTMLAttributes: {},
      resize: false,
      ...parent,
      onOpenLightbox: undefined,
    };
  },

  addAttributes() {
    return {
      ...this.parent?.(),
      caption: {
        default: '',
        parseHTML: (element) =>
          element.getAttribute('data-caption') ||
          element.closest('figure')?.querySelector('figcaption')?.textContent?.trim() ||
          '',
        renderHTML: (attributes) =>
          attributes.caption ? { 'data-caption': attributes.caption } : {},
      },
      width: {
        default: 'full',
        parseHTML: (element) => element.getAttribute('data-width') || 'full',
        renderHTML: (attributes) =>
          attributes.width && attributes.width !== 'full' ? { 'data-width': attributes.width } : {},
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(ScholarlyImageView, {
      stopEvent: mediaControlStopEvent,
      ignoreMutation: () => true,
    });
  },
});

export const AudioBlock = Node.create({
  name: 'audioBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      src: { default: '' },
      title: { default: '' },
      source: { default: '' },
      filename: { default: '' },
      size: { default: 0 },
      mimeType: { default: 'audio/mpeg' },
      loop: { default: false },
      loopStart: { default: null },
      loopEnd: { default: null },
      segmentLoopEnabled: { default: false },
      markers: { default: [] },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-audio-block]',
        getAttrs: (el) => {
          const dom = el as HTMLElement;
          let markers: any[] = [];
          try {
            const raw = dom.getAttribute('data-markers');
            if (raw) markers = JSON.parse(raw);
          } catch {
            markers = [];
          }
          const ls = dom.getAttribute('data-loop-start');
          const le = dom.getAttribute('data-loop-end');
          return {
            src: dom.getAttribute('data-src') || '',
            title: dom.getAttribute('data-title') || '',
            source: dom.getAttribute('data-source') || '',
            filename: dom.getAttribute('data-filename') || '',
            size: Number(dom.getAttribute('data-size') || 0),
            mimeType: dom.getAttribute('data-mime') || 'audio/mpeg',
            loop: dom.getAttribute('data-loop') === 'true',
            loopStart: ls !== null && ls !== '' ? Number(ls) : null,
            loopEnd: le !== null && le !== '' ? Number(le) : null,
            segmentLoopEnabled: dom.getAttribute('data-segment-loop') === 'true',
            markers: Array.isArray(markers) ? markers : [],
          };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-audio-block': 'true',
        'data-src': HTMLAttributes.src || '',
        'data-title': HTMLAttributes.title || '',
        'data-source': HTMLAttributes.source || '',
        'data-filename': HTMLAttributes.filename || '',
        'data-size': String(HTMLAttributes.size || 0),
        'data-mime': HTMLAttributes.mimeType || 'audio/mpeg',
        'data-loop': String(Boolean(HTMLAttributes.loop)),
        ...(HTMLAttributes.loopStart != null ? { 'data-loop-start': String(HTMLAttributes.loopStart) } : {}),
        ...(HTMLAttributes.loopEnd != null ? { 'data-loop-end': String(HTMLAttributes.loopEnd) } : {}),
        'data-segment-loop': String(Boolean(HTMLAttributes.segmentLoopEnabled)),
        'data-markers': JSON.stringify(Array.isArray(HTMLAttributes.markers) ? HTMLAttributes.markers : []),
      }),
      ['audio', { controls: 'true', src: HTMLAttributes.src || '' }],
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(AudioBlockView, {
      stopEvent: mediaControlStopEvent,
      ignoreMutation: () => true,
    });
  },
});

export const VideoBlock = Node.create({
  name: 'videoBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      src: { default: '' },
      title: { default: '' },
      source: { default: '' },
      filename: { default: '' },
      size: { default: 0 },
      mimeType: { default: 'video/mp4' },
      loop: { default: false },
      loopStart: { default: null },
      loopEnd: { default: null },
      segmentLoopEnabled: { default: false },
      markers: { default: [] },
      width: { default: 'full' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-video-block]',
        getAttrs: (el) => {
          const dom = el as HTMLElement;
          let markers: any[] = [];
          try {
            const raw = dom.getAttribute('data-markers');
            if (raw) markers = JSON.parse(raw);
          } catch {
            markers = [];
          }
          const ls = dom.getAttribute('data-loop-start');
          const le = dom.getAttribute('data-loop-end');
          return {
            src: dom.getAttribute('data-src') || '',
            title: dom.getAttribute('data-title') || '',
            source: dom.getAttribute('data-source') || '',
            filename: dom.getAttribute('data-filename') || '',
            size: Number(dom.getAttribute('data-size') || 0),
            mimeType: dom.getAttribute('data-mime') || 'video/mp4',
            loop: dom.getAttribute('data-loop') === 'true',
            loopStart: ls !== null && ls !== '' ? Number(ls) : null,
            loopEnd: le !== null && le !== '' ? Number(le) : null,
            segmentLoopEnabled: dom.getAttribute('data-segment-loop') === 'true',
            markers: Array.isArray(markers) ? markers : [],
            width: dom.getAttribute('data-width') || 'full',
          };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-video-block': 'true',
        'data-src': HTMLAttributes.src || '',
        'data-title': HTMLAttributes.title || '',
        'data-source': HTMLAttributes.source || '',
        'data-filename': HTMLAttributes.filename || '',
        'data-size': String(HTMLAttributes.size || 0),
        'data-mime': HTMLAttributes.mimeType || 'video/mp4',
        'data-loop': String(Boolean(HTMLAttributes.loop)),
        ...(HTMLAttributes.loopStart != null ? { 'data-loop-start': String(HTMLAttributes.loopStart) } : {}),
        ...(HTMLAttributes.loopEnd != null ? { 'data-loop-end': String(HTMLAttributes.loopEnd) } : {}),
        'data-segment-loop': String(Boolean(HTMLAttributes.segmentLoopEnabled)),
        'data-markers': JSON.stringify(Array.isArray(HTMLAttributes.markers) ? HTMLAttributes.markers : []),
        'data-width': HTMLAttributes.width || 'full',
      }),
      ['video', { controls: 'true', src: HTMLAttributes.src || '' }],
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(VideoBlockView, {
      stopEvent: mediaControlStopEvent,
      ignoreMutation: () => true,
    });
  },
});
