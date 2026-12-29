import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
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
  Scissors,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type { MediaStudioSavedResult } from './TadwinMediaStudioModal';

const TadwinMediaStudioModal = lazy(() =>
  import('./TadwinMediaStudioModal').then((m) => ({ default: m.TadwinMediaStudioModal }))
);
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
          isDark ? 'bg-[#4B3D30]/90' : 'bg-[#DED2BE]/90'
        }`}
      >
        {/* Buffered progress */}
        {bufferedPct > 0 && (
          <div
            className={`absolute inset-y-0 left-0 rounded-full ${
              isDark ? 'bg-[#7A634C]/70' : 'bg-[#C7B496]/80'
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
                  ? 'bg-[#D99A4E]/60'
                  : 'bg-[#D8B47A]/85'
                : isDark
                  ? 'bg-[#D99A4E]/28'
                  : 'bg-[#E5CEA4]/60'
            }`}
            style={{ left: `${abStartPct}%`, width: `${abWidthPct}%` }}
          />
        )}

        {/* Played fill */}
        <div
          className={`absolute inset-y-0 left-0 rounded-full ${
            isDark ? 'bg-[#D99A4E]' : 'bg-[#8A4A1F]'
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
              className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 w-2 h-3.5 rounded-sm bg-[#D99A4E] hover:bg-[#E7B16C] border border-[#2B221A]/45 shadow-xs cursor-pointer transition-transform hover:scale-125"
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
            ? 'bg-[#E3AA60] border-[#261E17]'
            : 'bg-[#8A4A1F] border-[#FDF9F1]'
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
      className="pt-2.5 mt-2 border-t border-[#D8CBB4]/75 space-y-2.5 font-sans text-xs"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* A → B Segment Loop Controls */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] font-bold text-[#5E4C3B] ml-1">
            تكرار مقطع (<span dir="ltr" className="inline-block">A→B</span>):
          </span>

          <div className="inline-flex items-center gap-1 bg-[#FDFBF6]/90 border border-[#D8CBB4]/90 rounded-lg px-1.5 py-0.5">
            <span className="text-[10px] font-bold text-[#8E7B64]">من</span>
            <input
              type="text"
              dir="ltr"
              value={startInput}
              onChange={(e) => commitStart(e.target.value)}
              placeholder="0:00"
              aria-label="بداية التكرار A"
              className="w-14 text-center text-xs font-mono tabular-nums text-[#2E241B] bg-transparent focus:outline-none"
            />
            <button
              type="button"
              onClick={setAFromCurrent}
              title="تعيين البداية A من الثانية الحالية"
              aria-label="تعيين بداية المقطع A من الوقت الحالي"
              className="px-1.5 py-0.5 rounded bg-[#F1E7D5] hover:bg-[#E7D8BE] text-[#5C3F23] text-[10px] font-bold transition-colors cursor-pointer"
            >
              A الآن
            </button>
          </div>

          <span className="text-[#9E8B73]" aria-hidden="true">←</span>

          <div className="inline-flex items-center gap-1 bg-[#FDFBF6]/90 border border-[#D8CBB4]/90 rounded-lg px-1.5 py-0.5">
            <span className="text-[10px] font-bold text-[#8E7B64]">إلى</span>
            <input
              type="text"
              dir="ltr"
              value={endInput}
              onChange={(e) => commitEnd(e.target.value)}
              placeholder="0:15"
              aria-label="نهاية التكرار B"
              className="w-14 text-center text-xs font-mono tabular-nums text-[#2E241B] bg-transparent focus:outline-none"
            />
            <button
              type="button"
              onClick={setBFromCurrent}
              title="تعيين النهاية B من الثانية الحالية وتشغيل التكرار"
              aria-label="تعيين نهاية المقطع B من الوقت الحالي"
              className="px-1.5 py-0.5 rounded bg-[#F1E7D5] hover:bg-[#E7D8BE] text-[#5C3F23] text-[10px] font-bold transition-colors cursor-pointer"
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
                ? 'bg-[#8A4A1F] border-[#763E18] text-[#FFFBF4]'
                : 'bg-[#FDF9F1]/85 border-[#D8CBB4]/90 text-[#574534] hover:bg-[#F3E5CA] hover:border-[#CFAF7A]'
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
              className="p-1 rounded-lg text-[#96836E] hover:text-[#7C2D2D] hover:bg-[#F4E3E0]/80 transition-colors cursor-pointer"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {abFeedback && <div className="text-[11px] text-[#8E3535] font-medium">{abFeedback}</div>}

      {/* Timestamp Bookmarks */}
      <div className="space-y-1.5">
        {isEditable && (
          <div className="flex items-center gap-1.5">
            <Bookmark size={12} className="text-[#8A4A1F] shrink-0" />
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
              className="flex-1 min-w-0 bg-[#FDFBF6]/90 border border-[#D8CBB4]/90 rounded-lg px-2.5 py-1 text-[11px] text-[#2E241B] placeholder:text-[#96826C] focus:outline-none focus:border-[#B47032]"
            />
            <button
              type="button"
              onClick={handleAddMarker}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F1E7D5] hover:bg-[#E7D8BE] border border-[#D5C5AA] text-[#5C3A1E] text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap"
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
                className="inline-flex items-center gap-1 bg-[#FDFBF6]/90 border border-[#D8CBB4]/90 rounded-lg pr-2 pl-1 py-0.5 text-[11px] text-[#4E3E2F]"
              >
                <button
                  type="button"
                  onClick={() => handleJumpMarker(m.time)}
                  title={`الانتقال إلى ${formatMediaTime(m.time)}`}
                  className="inline-flex items-center gap-1.5 hover:text-[#7A4416] transition-colors cursor-pointer"
                >
                  <span dir="ltr" className="font-mono font-bold text-[#8A4A1F] tabular-nums">
                    {formatMediaTime(m.time)}
                  </span>
                  <span className="max-w-[160px] truncate">{m.label}</span>
                </button>
                {isEditable && (
                  <button
                    type="button"
                    onClick={() => handleRemoveMarker(m.id)}
                    aria-label={`حذف العلامة ${m.label}`}
                    className="p-0.5 text-[#96836E] hover:text-[#8E3535] cursor-pointer"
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

const AudioBlockView: React.FC<any> = ({ node, updateAttributes, deleteNode, selected, editor, getPos }) => {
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
  const [studioOpen, setStudioOpen] = useState(false);
  const collapsed = Boolean(node.attrs.collapsed);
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
      title,
      kind: 'audio',
      getCurrentTime: () => audioRef.current?.currentTime || 0,
      expand: () => updateAttributes({ collapsed: false }),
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
  }, [paneId, src, title]);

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
      data-selected={selected ? 'true' : undefined}
      contentEditable={false}
      dir="rtl"
      className="scholarly-media-block scholarly-audio-block my-5 rounded-2xl overflow-hidden select-none"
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
            <div className="w-8 h-8 rounded-xl bg-[#F0E3CB]/90 border border-[#D8C19B]/75 text-[#8A4A1F] flex items-center justify-center shrink-0">
              <Headphones size={15} />
            </div>
            <div className="min-w-0 flex-1">
              {isEditable ? (
                <input
                  type="text"
                  value={title}
                  onChange={(e) => updateAttributes({ title: e.target.value })}
                  placeholder="عنوان التسجيل الصوتي..."
                  aria-label="عنوان التسجيل الصوتي"
                  className="w-full bg-transparent text-sm font-bold text-[#2E241B] placeholder:text-[#8E7D68] focus:outline-none focus:bg-[#FDFBF6]/90 focus:px-2 focus:py-0.5 focus:rounded-md transition-colors font-sans truncate"
                />
              ) : (
                <div className="text-sm font-bold text-[#2E241B] truncate font-sans">{title}</div>
              )}
              <div className="flex items-center gap-1.5 text-[11px] text-[#7A6854] font-sans tabular-nums flex-wrap">
                <span>ملف صوتي</span>
                <span aria-hidden="true" className="text-[#C7B8A0]">·</span>
                <span dir="ltr">{ext}</span>
                {size > 0 && (
                  <>
                    <span aria-hidden="true" className="text-[#C7B8A0]">·</span>
                    <span dir="ltr">{formatMediaFileSize(size)}</span>
                  </>
                )}
                {loop && (
                  <>
                    <span aria-hidden="true" className="text-[#C7B8A0]">·</span>
                    <span className="text-[#8A4A1F] font-semibold">تكرار مستمر</span>
                  </>
                )}
                {segmentLoopEnabled && abBounds.isValid && (
                  <>
                    <span aria-hidden="true" className="text-[#C7B8A0]">·</span>
                    <span dir="ltr" className="text-[#8A4A1F] font-mono font-semibold">
                      A→B {formatMediaTime(abBounds.start)}–{formatMediaTime(abBounds.end)}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Compact Warm Scholarly Controls */}
          <div className="flex items-center gap-1 shrink-0" data-media-interactive="true">
            {isEditable && (
              <>
                <button
                  type="button"
                  data-testid="audio-studio-btn"
                  onClick={() => setStudioOpen(true)}
                  title="فتح استوديو القص والدمج وتحسين الصوت"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EFE4D1] hover:bg-[#E7D7BC] border border-[#CDB58F] text-[#6B3A14] transition-colors cursor-pointer text-[11px] font-bold"
                >
                  <Scissors size={12} />
                  <span className="hidden sm:inline">استوديو</span>
                </button>
                <button
                  type="button"
                  onClick={() => updateAttributes({ collapsed: !collapsed })}
                  title={collapsed ? 'توسيع التسجيل' : 'طي التسجيل'}
                  className={`inline-flex items-center gap-0.5 px-2 py-1 rounded-lg border text-[10.5px] font-bold cursor-pointer transition-colors ${
                    collapsed
                      ? 'bg-[#8A4A1F] border-[#763E18] text-[#FFFBF4] hover:bg-[#733C17]'
                      : 'bg-[#FDF9F1]/80 hover:bg-[#F1E7D5] border-[#D8CBB4]/85 text-[#574534]'
                  }`}
                >
                  {collapsed ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
                  <span className="hidden sm:inline">{collapsed ? 'توسيع' : 'طي'}</span>
                </button>
                <button
                  type="button"
                  data-testid="audio-insert-timestamp-btn"
                  onClick={() => {
                    mediaPlayerRegistry.markActive(audioPlayerIdRef.current);
                    dispatchInsertTimestampEvent({
                      paneId,
                      seconds: audioRef.current?.currentTime ?? currentTime,
                      mediaSrc: src,
                      mediaTitle: title,
                    });
                  }}
                title="إدراج طابع زمني للوقت الحالي في المحرر (Ctrl+M)"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F5EBD6]/85 hover:bg-[#ECE0C4] border border-[#D4B98A]/85 text-[#7A4416] transition-colors cursor-pointer text-[11px] font-bold"
              >
                <Timer size={12} />
                <span className="hidden sm:inline">إدراج طابع زمني</span>
              </button>
              </>
            )}
            <button
              type="button"
              onClick={() => skipBy(-skipSeconds)}
              title={`رجوع ${skipSeconds} ثوانٍ`}
              aria-label={`رجوع ${skipSeconds} ثوانٍ`}
              className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg text-[#6F5D4B] hover:text-[#2E241B] hover:bg-[#EAE0CE]/70 transition-colors cursor-pointer text-[10px] font-mono tabular-nums"
            >
              <RotateCcw size={12} />
              <span dir="ltr">-{skipSeconds}</span>
            </button>
            <button
              type="button"
              onClick={() => skipBy(skipSeconds)}
              title={`تقديم ${skipSeconds} ثوانٍ`}
              aria-label={`تقديم ${skipSeconds} ثوانٍ`}
              className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg text-[#6F5D4B] hover:text-[#2E241B] hover:bg-[#EAE0CE]/70 transition-colors cursor-pointer text-[10px] font-mono tabular-nums"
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
                  ? 'bg-[#8A4A1F] border-[#763E18] text-[#FFFBF4]'
                  : 'bg-[#FDF9F1]/80 border-[#D8CBB4]/85 text-[#5E4D3B] hover:bg-[#F3E5CA] hover:border-[#CFAF7A]'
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
                  ? 'bg-[#F3E5CA] border-[#CFAF7A] text-[#6B3A14]'
                  : 'bg-[#FDF9F1]/80 border-[#D8CBB4]/85 text-[#5E4D3B] hover:bg-[#F1E7D5]'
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
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#D8CBB4]/85 bg-[#FDF9F1]/80 hover:bg-[#F3E5CA] hover:border-[#CFAF7A] text-[#4A3929] text-xs font-mono tabular-nums font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Gauge size={12} className="text-[#8A4A1F]" />
              <span dir="ltr">{speed}x</span>
            </button>
            {isEditable && (
              <button
                type="button"
                onClick={() => deleteNode()}
                title="حذف الملف الصوتي من المسألة"
                aria-label="حذف الملف الصوتي"
                className="p-1.5 rounded-lg text-[#96836E] hover:text-[#8E3535] hover:bg-[#F4E3E0]/80 transition-colors cursor-pointer"
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>

        {/* Audio Transport Bar */}
        {errorMessage ? (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#FAF0EE] border border-[#DFBDB8] text-[#7C2D2D] text-xs font-sans flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle size={15} className="shrink-0" />
              <span>{errorMessage}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={retryLoad}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#FDFBF6] border border-[#D9B7B2] text-[#7C2D2D] hover:bg-[#F3E1DD] text-[11px] font-bold cursor-pointer"
              >
                <RefreshCw size={11} />
                <span>إعادة المحاولة</span>
              </button>
              {src && (
                <a
                  href={src}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#8E3535] text-[#FFFBF4] hover:bg-[#772A2A] text-[11px] font-bold"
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
            className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl bg-[#FDFBF5]/85 border border-[#DDD0BA]/85"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => void togglePlay()}
              aria-label={isPlaying ? 'إيقاف مؤقت للصوت' : 'تشغيل الصوت'}
              title={isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
              className="w-8 h-8 rounded-full bg-[#8A4A1F] hover:bg-[#703B17] text-[#FFFBF4] flex items-center justify-center shrink-0 transition-colors cursor-pointer shadow-xs"
            >
              {isPlaying ? <Pause size={14} /> : <Play size={14} className="ml-0.5" />}
            </button>

            <span className="text-[11px] font-mono tabular-nums text-[#5E4D3B] shrink-0 min-w-[78px] text-center">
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
                className="p-1.5 rounded-lg text-[#6F5D4B] hover:text-[#2E241B] hover:bg-[#EFE6D6] transition-colors cursor-pointer"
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
                className="w-14 accent-[#8A4A1F] cursor-pointer hidden sm:block"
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

      {/* Subtle Small Warm Source / Caption Area Underneath */}
      {!collapsed && showSourceBar && (isEditable || sourceText) && (
        <div className="scholarly-media-strip px-4 py-1.5 border-t" data-media-interactive="true">
          {isEditable ? (
            <input
              type="text"
              value={sourceText}
              onChange={(e) => updateAttributes({ source: e.target.value })}
              placeholder="المصدر أو ملاحظة صغيرة حول التسجيل..."
              aria-label="مصدر أو تعليق التسجيل الصوتي"
              className="w-full bg-transparent text-[11.5px] text-[#665441] placeholder:text-[#96826C]/90 focus:text-[#2E241B] focus:outline-none font-sans"
            />
          ) : (
            <div className="text-[11.5px] text-[#665441] font-sans">{sourceText}</div>
          )}
        </div>
      )}

      {studioOpen && src && (
        <Suspense fallback={null}>
          <TadwinMediaStudioModal
            isOpen={studioOpen}
            sourceUrl={src}
            mediaKind="audio"
            title={title}
            onClose={() => setStudioOpen(false)}
            onSavedToDocument={(res: MediaStudioSavedResult) => {
              if (res.action === 'replace') {
                updateAttributes({
                  src: res.url,
                  filename: res.fileName,
                  size: res.fileSize,
                  mimeType: res.extension === 'opus' ? 'audio/ogg' : res.extension === 'm4a' ? 'audio/mp4' : 'audio/mpeg',
                });
              } else if (editor && typeof getPos === 'function') {
                const insertAt = getPos() + node.nodeSize;
                editor
                  .chain()
                  .focus()
                  .insertContentAt(insertAt, {
                    type: res.kind === 'video' ? 'videoBlock' : 'audioBlock',
                    attrs: {
                      src: res.url,
                      title: `${title} (معدّل)`,
                      filename: res.fileName,
                      size: res.fileSize,
                      mimeType: res.extension === 'opus' ? 'audio/ogg' : res.extension === 'm4a' ? 'audio/mp4' : 'audio/mpeg',
                    },
                  })
                  .run();
              }
            }}
          />
        </Suspense>
      )}
    </NodeViewWrapper>
  );
};

const VideoBlockView: React.FC<any> = ({ node, updateAttributes, deleteNode, selected, editor, getPos }) => {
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
  const [studioOpen, setStudioOpen] = useState(false);
  const collapsed = Boolean(node.attrs.collapsed);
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
      title,
      kind: 'video',
      getCurrentTime: () => videoRef.current?.currentTime || 0,
      expand: () => updateAttributes({ collapsed: false }),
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
  }, [paneId, src, title]);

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
      data-selected={selected ? 'true' : undefined}
      contentEditable={false}
      dir="rtl"
      className={`scholarly-media-block scholarly-video-block my-5 ${VIDEO_WIDTH_CLASS[widthPreset]} rounded-2xl overflow-hidden select-none`}
    >
      {/* Dedicated Video Surface + Warm Walnut Transport Bar */}
      <div
        ref={playerContainerRef}
        data-media-interactive="true"
        className="bg-[#1E1813] w-full flex flex-col"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          className={`relative w-full bg-[#18130F] flex items-center justify-center ${
            isFullscreen ? 'flex-1 min-h-0' : ''
          } ${collapsed ? 'hidden' : ''}`}
        >
          {errorMessage ? (
            <div className="w-full px-5 py-10 flex flex-col items-center justify-center text-center gap-2.5 text-[#E8DEC9] font-sans">
              <AlertCircle size={24} className="text-[#D07A6E]" />
              <p className="text-xs font-medium max-w-md leading-relaxed text-[#E2D6BF]">{errorMessage}</p>
              <code dir="ltr" className="text-[11px] text-[#E2BA78] font-mono bg-[#2C231C] px-2.5 py-1 rounded-md border border-[#493A2C]">
                {filename || src}
              </code>
              <div className="flex items-center gap-2 mt-1">
                <button
                  type="button"
                  onClick={retryLoad}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#3A2F26] hover:bg-[#4A3C31] border border-[#5A493A] text-[#F5ECD9] text-xs font-bold transition-colors cursor-pointer"
                >
                  <RefreshCw size={12} />
                  <span>إعادة المحاولة</span>
                </button>
                {src && (
                  <a
                    href={src}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#9A5826] hover:bg-[#B06730] text-[#FFFBF4] text-xs font-bold transition-colors"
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
                className={`w-full bg-[#18130F] block cursor-pointer focus:outline-none ${
                  isFullscreen ? 'max-h-full h-full object-contain' : 'max-h-[520px] min-h-[200px] object-contain'
                }`}
              />

              {/* Centered Play Overlay when paused (warm bronze button) */}
              {!isPlaying && !isBuffering && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void togglePlay();
                  }}
                  aria-label="تشغيل الفيديو"
                  data-testid="video-center-play-btn"
                  className="absolute inset-0 flex items-center justify-center bg-[#1A130D]/25 hover:bg-[#1A130D]/35 transition-colors cursor-pointer group/play"
                >
                  <span className="w-14 h-14 rounded-full bg-[#8F4E1F]/92 group-hover/play:bg-[#A45C27] group-hover/play:scale-105 text-[#FFFBF4] border border-[#DFB684]/40 flex items-center justify-center shadow-xl transition-all">
                    <Play size={24} className="ml-1" />
                  </span>
                </button>
              )}

              {/* Subtle Buffering Indicator */}
              {isBuffering && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#1A130D]/28">
                  <Loader2 size={28} className="text-[#E3AA60] animate-spin" />
                </div>
              )}

              {/* Helpful warning if file has audio track only / unsupported HEVC video codec */}
              {codecWarning && (
                <div className="absolute top-2.5 inset-x-3 z-20 px-3 py-1.5 rounded-lg bg-[#2B221A]/92 border border-[#D99A4E]/45 text-[#F1DFBE] text-[11px] font-sans flex items-center justify-between gap-2">
                  <span>الصوت يعمل لكن ترميز الصورة (مثل H.265/HEVC) غير مدعوم في المتصفح. حوّل الملف إلى MP4 (H.264) أو افتحه بمشغّل الجهاز.</span>
                  {src && (
                    <a
                      href={src}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 underline text-[#E8BC76] font-bold"
                    >
                      فتح
                    </a>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Always-responsive Warm Walnut Video Transport Bar (LTR timeline) */}
        {!errorMessage && (
          <div
            dir="ltr"
            data-testid="video-transport-bar"
            data-media-interactive="true"
            className="px-3 py-2 bg-[#2B221A] border-t border-[#423428] flex items-center gap-2.5 text-[#EFE4D1]"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => void togglePlay()}
              data-testid="video-play-toggle-btn"
              aria-label={isPlaying ? 'إيقاف الفيديو مؤقتاً' : 'تشغيل الفيديو'}
              title={isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
              className="w-8 h-8 rounded-lg bg-[#9A5826] hover:bg-[#AE662E] text-[#FFFBF4] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            >
              {isPlaying ? <Pause size={15} /> : <Play size={15} className="ml-0.5" />}
            </button>

            <span className="text-[11px] font-mono tabular-nums text-[#DECFAF] shrink-0 min-w-[78px] text-center">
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
                className="p-1.5 rounded-lg text-[#D6C5A8] hover:text-[#FFFBF4] hover:bg-[#3F3226] transition-colors cursor-pointer"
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
                className="w-14 accent-[#D99A4E] cursor-pointer hidden sm:block"
              />
              {canPiP && (
                <button
                  type="button"
                  onClick={() => void togglePiP()}
                  title="صورة داخل صورة (PiP)"
                  aria-label="صورة داخل صورة"
                  className="p-1.5 rounded-lg text-[#D6C5A8] hover:text-[#FFFBF4] hover:bg-[#3F3226] transition-colors cursor-pointer"
                >
                  <PictureInPicture2 size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                title={isFullscreen ? 'الخروج من ملء الشاشة' : 'ملء الشاشة'}
                aria-label={isFullscreen ? 'الخروج من ملء الشاشة' : 'ملء الشاشة'}
                className="p-1.5 rounded-lg text-[#D6C5A8] hover:text-[#FFFBF4] hover:bg-[#3F3226] transition-colors cursor-pointer"
              >
                {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Compact Warm Caption & Controls Bar */}
      <div className="scholarly-media-bar px-4 py-2.5 border-t space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-7 h-7 rounded-lg bg-[#EFE2CB] border border-[#D7C19C]/75 text-[#7A4416] flex items-center justify-center shrink-0">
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
                  className="w-full bg-transparent text-xs sm:text-sm font-bold text-[#2E241B] placeholder:text-[#8E7D68] focus:outline-none focus:bg-[#FDFBF6]/90 focus:px-2 focus:py-0.5 focus:rounded-md transition-colors font-sans truncate"
                />
              ) : (
                <div className="text-xs sm:text-sm font-bold text-[#2E241B] truncate font-sans">{title}</div>
              )}
              <div className="flex items-center gap-1.5 text-[11px] text-[#7A6854] font-sans tabular-nums flex-wrap">
                <span>فيديو محلي</span>
                <span aria-hidden="true" className="text-[#C7B8A0]">·</span>
                <span dir="ltr">{ext}</span>
                {size > 0 && (
                  <>
                    <span aria-hidden="true" className="text-[#C7B8A0]">·</span>
                    <span dir="ltr">{formatMediaFileSize(size)}</span>
                  </>
                )}
                {loop && (
                  <>
                    <span aria-hidden="true" className="text-[#C7B8A0]">·</span>
                    <span className="text-[#8A4A1F] font-semibold">تكرار مستمر</span>
                  </>
                )}
                {segmentLoopEnabled && abBounds.isValid && (
                  <>
                    <span aria-hidden="true" className="text-[#C7B8A0]">·</span>
                    <span dir="ltr" className="text-[#8A4A1F] font-mono font-semibold">
                      A→B {formatMediaTime(abBounds.start)}–{formatMediaTime(abBounds.end)}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0" data-media-interactive="true">
            {isEditable && (
              <>
                <button
                  type="button"
                  data-testid="video-studio-btn"
                  onClick={() => setStudioOpen(true)}
                  title="فتح استوديو قص ودمج وتحرير الفيديو والصوت"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EFE4D1] hover:bg-[#E7D7BC] border border-[#CDB58F] text-[#6B3A14] transition-colors cursor-pointer text-[11px] font-bold"
                >
                  <Scissors size={12} />
                  <span className="hidden sm:inline">استوديو</span>
                </button>
                <button
                  type="button"
                  data-testid="video-fold-toggle-btn"
                  onClick={() => updateAttributes({ collapsed: !collapsed })}
                  title={collapsed ? 'توسيع الفيديو' : 'طي الفيديو لتوفير المساحة'}
                  className={`inline-flex items-center gap-0.5 px-2 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                    collapsed
                      ? 'bg-[#8A4A1F] border-[#763E18] text-[#FFFBF4] hover:bg-[#733C17]'
                      : 'bg-[#FDF9F1]/80 hover:bg-[#F1E7D5] border-[#D8CBB4]/85 text-[#574534]'
                  }`}
                >
                  {collapsed ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
                  <span>{collapsed ? 'توسيع' : 'طي'}</span>
                </button>
                <button
                  type="button"
                  data-testid="video-insert-timestamp-btn"
                  onClick={() => {
                    mediaPlayerRegistry.markActive(videoPlayerIdRef.current);
                    dispatchInsertTimestampEvent({
                      paneId,
                      seconds: videoRef.current?.currentTime ?? currentTime,
                      mediaSrc: src,
                      mediaTitle: title,
                    });
                  }}
                title="إدراج طابع زمني للوقت الحالي في المحرر (Ctrl+M)"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F5EBD6]/85 hover:bg-[#ECE0C4] border border-[#D4B98A]/85 text-[#7A4416] transition-colors cursor-pointer text-[11px] font-bold"
              >
                <Timer size={12} />
                <span className="hidden sm:inline">إدراج طابع زمني</span>
              </button>
              </>
            )}
            <button
              type="button"
              onClick={() => skipBy(-skipSeconds)}
              title={`رجوع ${skipSeconds} ثوانٍ`}
              aria-label={`رجوع ${skipSeconds} ثوانٍ`}
              className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg text-[#6F5D4B] hover:text-[#2E241B] hover:bg-[#EAE0CE]/70 transition-colors cursor-pointer text-[10px] font-mono tabular-nums"
            >
              <RotateCcw size={12} />
              <span dir="ltr">-{skipSeconds}</span>
            </button>
            <button
              type="button"
              onClick={() => skipBy(skipSeconds)}
              title={`تقديم ${skipSeconds} ثوانٍ`}
              aria-label={`تقديم ${skipSeconds} ثوانٍ`}
              className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg text-[#6F5D4B] hover:text-[#2E241B] hover:bg-[#EAE0CE]/70 transition-colors cursor-pointer text-[10px] font-mono tabular-nums"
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
                  ? 'bg-[#8A4A1F] border-[#763E18] text-[#FFFBF4]'
                  : 'bg-[#FDF9F1]/80 border-[#D8CBB4]/85 text-[#5E4D3B] hover:bg-[#F3E5CA] hover:border-[#CFAF7A]'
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
                  ? 'bg-[#F3E5CA] border-[#CFAF7A] text-[#6B3A14]'
                  : 'bg-[#FDF9F1]/80 border-[#D8CBB4]/85 text-[#5E4D3B] hover:bg-[#F1E7D5]'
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
                className="px-2 py-1 rounded-lg border border-[#D8CBB4]/85 bg-[#FDF9F1]/80 hover:bg-[#F1E7D5] text-[#5E4D3B] text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                {WIDTH_LABELS[widthPreset]}
              </button>
            )}
            <button
              type="button"
              onClick={cycleSpeed}
              title="تغيير سرعة التشغيل"
              aria-label={`سرعة التشغيل ${speed}x`}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#D8CBB4]/85 bg-[#FDF9F1]/80 hover:bg-[#F3E5CA] hover:border-[#CFAF7A] text-[#4A3929] text-xs font-mono tabular-nums font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Gauge size={12} className="text-[#8A4A1F]" />
              <span dir="ltr">{speed}x</span>
            </button>
            {isEditable && (
              <button
                type="button"
                onClick={() => deleteNode()}
                title="حذف الفيديو من المسألة"
                aria-label="حذف الفيديو"
                className="p-1.5 rounded-lg text-[#96836E] hover:text-[#8E3535] hover:bg-[#F4E3E0]/80 transition-colors cursor-pointer"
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

      {/* Subtle Small Warm Source / Caption Area Underneath */}
      {!collapsed && showSourceBar && (isEditable || sourceText) && (
        <div className="scholarly-media-strip px-4 py-1.5 border-t" data-media-interactive="true">
          {isEditable ? (
            <input
              type="text"
              value={sourceText}
              onChange={(e) => updateAttributes({ source: e.target.value })}
              placeholder="المصدر أو ملاحظة صغيرة حول المقطع..."
              aria-label="مصدر أو تعليق الفيديو"
              className="w-full bg-transparent text-[11.5px] text-[#665441] placeholder:text-[#96826C]/90 focus:text-[#2E241B] focus:outline-none font-sans"
            />
          ) : (
            <div className="text-[11.5px] text-[#665441] font-sans">{sourceText}</div>
          )}
        </div>
      )}

      {studioOpen && src && (
        <Suspense fallback={null}>
          <TadwinMediaStudioModal
            isOpen={studioOpen}
            sourceUrl={src}
            mediaKind="video"
            title={title}
            onClose={() => setStudioOpen(false)}
            onSavedToDocument={(res: MediaStudioSavedResult) => {
              if (res.action === 'replace') {
                updateAttributes({
                  src: res.url,
                  filename: res.fileName,
                  size: res.fileSize,
                  mimeType:
                    res.kind === 'video'
                      ? 'video/mp4'
                      : res.extension === 'opus'
                        ? 'audio/ogg'
                        : res.extension === 'm4a'
                          ? 'audio/mp4'
                          : 'audio/mpeg',
                });
              } else if (editor && typeof getPos === 'function') {
                const insertAt = getPos() + node.nodeSize;
                editor
                  .chain()
                  .focus()
                  .insertContentAt(insertAt, {
                    type: res.kind === 'video' ? 'videoBlock' : 'audioBlock',
                    attrs: {
                      src: res.url,
                      title: `${title} (معدّل)`,
                      filename: res.fileName,
                      size: res.fileSize,
                      mimeType:
                        res.kind === 'video'
                          ? 'video/mp4'
                          : res.extension === 'opus'
                            ? 'audio/ogg'
                            : res.extension === 'm4a'
                              ? 'audio/mp4'
                              : 'audio/mpeg',
                    },
                  })
                  .run();
              }
            }}
          />
        </Suspense>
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
        data-selected={selected ? 'true' : undefined}
        className="scholarly-media-block relative w-full rounded-2xl overflow-hidden"
      >
        {/* Warm frosted floating controls on hover / selection */}
        <div
          data-media-interactive="true"
          className={`scholarly-media-glass-bar absolute top-2.5 left-2.5 z-10 flex items-center gap-0.5 rounded-xl px-1.5 py-1 transition-opacity ${
            selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {onOpenLightbox && src && !imgError && (
            <button
              type="button"
              onClick={() => onOpenLightbox(src, caption || alt)}
              title="تكبير الصورة"
              aria-label="تكبير الصورة"
              className="p-1 rounded-lg hover:bg-[#EAE0CE] transition-colors cursor-pointer"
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
                className="px-1.5 py-0.5 rounded-lg hover:bg-[#EAE0CE] text-[10px] font-sans font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                {WIDTH_LABELS[widthPreset]}
              </button>
              <button
                type="button"
                onClick={() => deleteNode()}
                title="حذف الصورة"
                aria-label="حذف الصورة"
                className="p-1 rounded-lg text-[#9A6860] hover:text-[#7C2D2D] hover:bg-[#F3DDD9] transition-colors cursor-pointer"
              >
                <Trash2 size={12} />
              </button>
            </>
          )}
        </div>

        {/* Image Display */}
        {imgError ? (
          <div className="w-full py-10 px-4 bg-[#F1E9DC]/75 flex flex-col items-center justify-center gap-1.5 text-[#7A6854] text-xs font-sans">
            <ImageIcon size={22} className="text-[#9E8B73]" />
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
            className="scholarly-image block w-full max-h-[520px] object-contain mx-auto cursor-pointer hover:opacity-95 transition-opacity bg-[#FAF5EB]/40"
          />
        )}

        {/* Small Warm Source / Caption Area Underneath the Picture (Not a Footnote) */}
        {showSourceBar && (isEditable || caption) && (
          <figcaption
            data-testid="image-source-caption"
            data-media-interactive="true"
            className="scholarly-media-strip w-full border-t px-3 py-1.5 text-center"
          >
            {isEditable ? (
              <input
                type="text"
                value={caption}
                onChange={(e) => updateAttributes({ caption: e.target.value })}
                placeholder="أضف مصدر الصورة أو تعليقاً صغيراً تحتها..."
                aria-label="مصدر الصورة أو التعليق"
                className="w-full text-center bg-transparent text-[12px] leading-snug text-[#665441] placeholder:text-[#96826C]/90 focus:text-[#2E241B] focus:outline-none font-sans"
              />
            ) : (
              <span className="text-[12px] leading-snug text-[#665441] font-sans">{caption}</span>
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
      collapsed: { default: false },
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
      collapsed: { default: false },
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
