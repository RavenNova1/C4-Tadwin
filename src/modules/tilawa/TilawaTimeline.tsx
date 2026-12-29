import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  GripVertical,
  Maximize2,
  Mic,
  Pencil,
  Play,
  Plus,
  Scissors,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  computeDynamicTracksTimeline,
  computeSurahCoverageStats,
  computeTimelineRulerTicks,
  DEFAULT_TILAWA_TRACKS,
  formatTimeMMSS,
  getEffectiveClipRangeSec,
  TILAWA_COLOR_STYLES,
  TILAWA_TRACK_COLOR_ORDER,
  TILAWA_TRACK_COLOR_STYLES,
  TilawaClip,
  TilawaTrackColor,
  TilawaTrackDef,
  TilawaTrackIndex,
} from '../../utils/tilawaHelpers';
import { toArabicIndicDigits } from '../../utils/quranHelpers';

interface TilawaTimelineProps {
  surahName: string;
  totalAyat: number;
  clips: TilawaClip[];
  tracks?: TilawaTrackDef[];
  activeClipId: string | null;
  queueIds: string[];
  isPlaying: boolean;
  onSelectClip: (clip: TilawaClip) => void;
  onPlayClip: (clip: TilawaClip) => void;
  onToggleQueue: (clip: TilawaClip) => void;
  onMoveClipTrack: (clipId: string, targetTrack: TilawaTrackIndex) => void;
  onAddAtGap: (ayahStart: number, ayahEnd: number, trackIndex?: TilawaTrackIndex) => void;
  onAddTrack?: (purpose?: 'standard' | 'self_voice') => void;
  onUpdateTrack?: (index: number, patch: { label?: string; color?: TilawaTrackColor }) => void;
  onDeleteTrack?: (index: number) => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 8;

export const TilawaTimeline: React.FC<TilawaTimelineProps> = React.memo(({
  surahName,
  totalAyat,
  clips,
  tracks = DEFAULT_TILAWA_TRACKS as unknown as TilawaTrackDef[],
  activeClipId,
  queueIds,
  isPlaying,
  onSelectClip,
  onPlayClip,
  onToggleQueue,
  onMoveClipTrack,
  onAddAtGap,
  onAddTrack,
  onUpdateTrack,
  onDeleteTrack,
}) => {
  const [dragClipId, setDragClipId] = useState<string | null>(null);
  const [dragOverTrack, setDragOverTrack] = useState<TilawaTrackIndex | null>(null);
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [panState, setPanState] = useState<{ startX: number; startScrollLeft: number } | null>(null);
  const [editingTrackIdx, setEditingTrackIdx] = useState<number | null>(null);
  const [editingTrackLabel, setEditingTrackLabel] = useState('');

  const scrollViewportRef = useRef<HTMLDivElement | null>(null);

  // Reset zoom back to Full Surah when switching Surahs
  useEffect(() => {
    setZoomScale(1);
    if (scrollViewportRef.current) {
      scrollViewportRef.current.scrollLeft = 0;
    }
  }, [surahName, totalAyat]);

  const orderedTracks = useMemo(
    () => (tracks.length > 0 ? tracks : (DEFAULT_TILAWA_TRACKS as unknown as TilawaTrackDef[])),
    [tracks]
  );

  const trackRows = useMemo(
    () => computeDynamicTracksTimeline(clips, totalAyat, orderedTracks),
    [clips, totalAyat, orderedTracks]
  );

  const coverage = useMemo(
    () => computeSurahCoverageStats(clips, totalAyat),
    [clips, totalAyat]
  );

  const queueOrderMap = useMemo(() => {
    const map = new Map<string, number>();
    queueIds.forEach((id, idx) => map.set(id, idx + 1));
    return map;
  }, [queueIds]);

  const ticks = useMemo(
    () => computeTimelineRulerTicks(totalAyat, zoomScale),
    [totalAyat, zoomScale]
  );

  // RTL-aware anchored zoom so the Ayah under the pointer (or center) stays locked in view
  const applyZoom = useCallback(
    (nextRaw: number, clientXAnchor?: number) => {
      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(nextRaw.toFixed(2))));
      const vp = scrollViewportRef.current;
      if (!vp) {
        setZoomScale(nextZoom);
        return;
      }

      if (nextZoom <= 1) {
        setZoomScale(1);
        requestAnimationFrame(() => {
          if (scrollViewportRef.current) scrollViewportRef.current.scrollLeft = 0;
        });
        return;
      }

      const rect = vp.getBoundingClientRect();
      const viewW = vp.clientWidth || rect.width;
      const oldTotalW = vp.scrollWidth || viewW;
      // Offset from LTR left edge (0 at left edge, + toward right)
      const offsetFromLeft =
        clientXAnchor !== undefined
          ? Math.min(viewW, Math.max(0, clientXAnchor - rect.left))
          : viewW / 2;

      // In LTR scrollLeft is >= 0 (0 at far left, increasing toward right)
      const currentScrollDistFromLeft = Math.max(0, vp.scrollLeft);
      const contentRatioFromLeft = Math.min(
        1,
        Math.max(0, (currentScrollDistFromLeft + offsetFromLeft) / oldTotalW)
      );

      setZoomScale(nextZoom);

      requestAnimationFrame(() => {
        const el = scrollViewportRef.current;
        if (!el) return;
        const newTotalW = el.scrollWidth || el.clientWidth * nextZoom;
        const newDistFromLeft = Math.max(
          0,
          Math.min(newTotalW - el.clientWidth, contentRatioFromLeft * newTotalW - offsetFromLeft)
        );
        el.scrollLeft = newDistFromLeft;
      });
    },
    []
  );

  const handleResetFullSurah = useCallback(() => {
    setZoomScale(1);
    if (scrollViewportRef.current) {
      scrollViewportRef.current.scrollTo({ left: 0, behavior: 'smooth' });
    }
  }, []);

  // Scroll active clip into view if zoomed in
  useEffect(() => {
    if (zoomScale <= 1 || !activeClipId || !scrollViewportRef.current) return;
    const active = clips.find((c) => c.id === activeClipId);
    if (!active) return;
    const el = scrollViewportRef.current;
    const totalW = el.scrollWidth;
    const viewW = el.clientWidth;
    if (totalW <= viewW) return;

    const midRatio = ((active.ayahStart + active.ayahEnd) / 2 - 1) / Math.max(1, totalAyat);
    const targetDistFromLeft = midRatio * totalW - viewW / 2;
    const clampedDist = Math.max(0, Math.min(totalW - viewW, targetDistFromLeft));
    el.scrollTo({ left: clampedDist, behavior: 'smooth' });
  }, [activeClipId, clips, totalAyat, zoomScale]);

  const zoomCtrlRef = useRef({ zoomScale, applyZoom });
  zoomCtrlRef.current = { zoomScale, applyZoom };

  useEffect(() => {
    const el = scrollViewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.5 : -0.5;
        zoomCtrlRef.current.applyZoom(zoomCtrlRef.current.zoomScale + delta, e.clientX);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <div
      dir="rtl"
      className="rounded-xl bg-[#F4F0E7] border border-[#DBD2C2] overflow-hidden shadow-[0_1px_2px_rgba(28,25,23,0.04)]"
    >
      {/* Timeline Top Bar with Zoom & Unzoom / Fit Full Surah Controls */}
      <div className="px-3.5 py-2 bg-[#ECE6DA] border-b border-[#DBD2C2] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-extrabold text-stone-900">الخط الزمني لسورة {surahName}</span>
          <span className="text-[11px] px-2 py-0.5 rounded-md bg-white border border-stone-300 text-stone-700 font-semibold">
            {toArabicIndicDigits(coverage.coveredAyatCount)} / {toArabicIndicDigits(coverage.totalAyat)} آية ({coverage.coveragePct}%)
          </span>
          {coverage.reciters.length > 0 && (
            <span className="text-[11px] text-stone-600 font-medium hidden sm:inline">
              • {coverage.reciters.length} {coverage.reciters.length === 1 ? 'قارئ' : 'قرّاء'}
            </span>
          )}
        </div>

        {/* Zoom & Add Track Toolbar */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {onAddTrack && (
            <button
              type="button"
              data-testid="tilawa-add-track-btn"
              onClick={() => onAddTrack('standard')}
              title="إضافة مسار جديد غير محدود"
              className="h-7 px-2.5 rounded-lg bg-white hover:bg-amber-50 border border-stone-300 hover:border-amber-400 text-stone-800 hover:text-amber-950 text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>مسار جديد</span>
            </button>
          )}
          {zoomScale > 1 && (
            <button
              type="button"
              onClick={handleResetFullSurah}
              title="إلغاء التكبير وعرض السورة كاملة"
              className="h-7 px-2.5 rounded-lg bg-amber-100 hover:bg-amber-200 border border-amber-400 text-amber-950 text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer"
            >
              <Maximize2 className="w-3 h-3" />
              <span>عرض السورة كاملة</span>
            </button>
          )}

          <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-white border border-stone-300">
            <button
              type="button"
              disabled={zoomScale <= MIN_ZOOM}
              onClick={() => applyZoom(zoomScale - (zoomScale > 3 ? 1 : 0.5))}
              title="تصغير الخط الزمني"
              className="w-6 h-6 rounded hover:bg-stone-100 text-stone-700 inline-flex items-center justify-center disabled:opacity-35 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>

            <input
              type="range"
              dir="ltr"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.5}
              value={zoomScale}
              onChange={(e) => applyZoom(Number(e.target.value))}
              title="تكبير وتصغير الخط الزمني (أو Ctrl + عجلة الفأرة)"
              className="w-20 accent-stone-900 cursor-pointer"
            />

            <button
              type="button"
              disabled={zoomScale >= MAX_ZOOM}
              onClick={() => applyZoom(zoomScale + (zoomScale >= 3 ? 1 : 0.5))}
              title="تكبير الخط الزمني"
              className="w-6 h-6 rounded hover:bg-stone-100 text-stone-700 inline-flex items-center justify-center disabled:opacity-35 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>

            <span className="text-[10.5px] font-mono font-bold text-stone-600 px-1 min-w-[38px] text-center">
              {Math.round(zoomScale * 100)}%
            </span>
          </div>
        </div>
      </div>

      {/* Main Split: Fixed Right Track Gutter + Horizontally Scrollable Ruler & Dynamic Tracks */}
      <div className="flex select-none">
        {/* Sticky Fixed Right Gutter (`116px`) */}
        <div className="w-[116px] shrink-0 border-l border-[#DFD7C8] bg-[#ECE6DA]/75 flex flex-col">
          <div className="h-6 border-b border-[#DFD7C8] bg-[#F7F4ED] px-2 text-[10px] font-bold text-stone-500 flex items-center justify-center">
            الآيات ({orderedTracks.length})
          </div>
          {orderedTracks.map((tr) => {
            const trStyle =
              TILAWA_TRACK_COLOR_STYLES[tr.color] || TILAWA_TRACK_COLOR_STYLES.default;
            const isEditing = editingTrackIdx === tr.index;
            const isSelfVoice = tr.purpose === 'self_voice';

            return (
              <div
                key={tr.index}
                className={`group/gutter h-11 border-b last:border-b-0 border-[#DFD7C8] px-1.5 flex items-center justify-between gap-1 ${trStyle.gutterBg}`}
              >
                {isEditing ? (
                  <input
                    type="text"
                    autoFocus
                    value={editingTrackLabel}
                    onChange={(e) => setEditingTrackLabel(e.target.value)}
                    onBlur={() => {
                      if (editingTrackLabel.trim()) {
                        onUpdateTrack?.(tr.index, { label: editingTrackLabel.trim() });
                      }
                      setEditingTrackIdx(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        if (editingTrackLabel.trim()) {
                          onUpdateTrack?.(tr.index, { label: editingTrackLabel.trim() });
                        }
                        setEditingTrackIdx(null);
                      } else if (e.key === 'Escape') {
                        setEditingTrackIdx(null);
                      }
                    }}
                    className="w-full h-6 px-1.5 rounded bg-white border border-stone-400 text-[10.5px] font-bold text-stone-900 focus:outline-none"
                  />
                ) : (
                  <>
                    <div
                      className={`flex items-center gap-1 min-w-0 flex-1 ${trStyle.accentText}`}
                      title={
                        isSelfVoice
                          ? `${tr.label} — مسار مخصص لتسجيل حفظك بصوتك`
                          : tr.label
                      }
                      onDoubleClick={() => {
                        if (!onUpdateTrack) return;
                        setEditingTrackIdx(tr.index);
                        setEditingTrackLabel(tr.label);
                      }}
                    >
                      {isSelfVoice && <Mic className="w-3 h-3 shrink-0 opacity-85" />}
                      <span className="text-[10.5px] font-bold truncate">{tr.label}</span>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      {onUpdateTrack && (
                        <button
                          type="button"
                          onClick={() => {
                            const curIdx = TILAWA_TRACK_COLOR_ORDER.indexOf(tr.color);
                            const nextColor =
                              TILAWA_TRACK_COLOR_ORDER[
                                (curIdx + 1) % TILAWA_TRACK_COLOR_ORDER.length
                              ];
                            onUpdateTrack(tr.index, { color: nextColor });
                          }}
                          title="تغيير لون المسار"
                          className="hidden group-hover/gutter:inline-flex w-4 h-4 rounded items-center justify-center cursor-pointer"
                        >
                          <span className={`w-2 h-2 rounded-full ${trStyle.dot}`} />
                        </button>
                      )}
                      {onUpdateTrack && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTrackIdx(tr.index);
                            setEditingTrackLabel(tr.label);
                          }}
                          title="إعادة تسمية المسار"
                          className="hidden group-hover/gutter:inline-flex w-4 h-4 rounded hover:bg-white/80 text-stone-500 hover:text-stone-900 items-center justify-center cursor-pointer"
                        >
                          <Pencil className="w-2.5 h-2.5" />
                        </button>
                      )}
                      {onDeleteTrack && !tr.isBuiltIn && (
                        <button
                          type="button"
                          onClick={() => onDeleteTrack(tr.index)}
                          title="حذف المسار (تُنقل مقاطعه إلى مسار ١)"
                          className="hidden group-hover/gutter:inline-flex w-4 h-4 rounded hover:bg-rose-100 text-stone-500 hover:text-rose-700 items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onAddAtGap(1, Math.min(totalAyat, 10), tr.index)}
                        title={`إضافة مقطع في ${tr.label}`}
                        className="w-4.5 h-4.5 rounded hover:bg-white border border-transparent hover:border-stone-300 text-stone-600 hover:text-stone-900 inline-flex items-center justify-center transition cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>

        {/* Scrollable Zoomable Viewport (LTR: Ayah 1 on left -> higher Ayat toward right) */}
        <div
          ref={scrollViewportRef}
          dir="ltr"
          onMouseDown={(e) => {
            if (zoomScale <= 1) return;
            const target = e.target as HTMLElement | null;
            // Allow horizontal drag-pan when pressing empty lane area or middle mouse button
            if (e.button === 1 || !target?.closest('[data-tilawa-clip]')) {
              e.preventDefault();
              setPanState({
                startX: e.clientX,
                startScrollLeft: scrollViewportRef.current?.scrollLeft ?? 0,
              });
            }
          }}
          onMouseMove={(e) => {
            if (!panState || !scrollViewportRef.current) return;
            const dx = e.clientX - panState.startX;
            scrollViewportRef.current.scrollLeft = panState.startScrollLeft - dx;
          }}
          onMouseUp={() => setPanState(null)}
          onMouseLeave={() => setPanState(null)}
          className={`flex-1 min-w-0 ${
            zoomScale > 1 ? 'overflow-x-auto' : 'overflow-x-hidden'
          } ${panState ? 'cursor-grabbing' : zoomScale > 1 ? 'cursor-grab' : ''}`}
        >
          <div
            style={{ width: zoomScale === 1 ? '100%' : `${Math.round(zoomScale * 100)}%` }}
            className="flex flex-col"
          >
            {/* Dynamic Ayah Ruler */}
            <div
              onDoubleClick={() => {
                if (zoomScale > 1) handleResetFullSurah();
              }}
              title={
                zoomScale > 1
                  ? 'انقر مرتين لإلغاء التكبير والعودة للسورة كاملة'
                  : 'Ctrl + عجلة الفأرة للتكبير'
              }
              className="relative h-6 border-b border-[#DFD7C8] bg-[#F7F4ED] text-[10px] font-semibold text-stone-500"
            >
              {ticks.map((tickNum, idx) => {
                const pct = totalAyat <= 1 ? 0 : ((tickNum - 1) / (totalAyat - 1)) * 100;
                const isFirst = idx === 0;
                const isLast = idx === ticks.length - 1;
                return (
                  <span
                    key={tickNum}
                    style={{
                      left: `${pct}%`,
                      transform: isFirst
                        ? 'translateX(0%)'
                        : isLast
                          ? 'translateX(-100%)'
                          : 'translateX(-50%)',
                    }}
                    className="absolute top-1 whitespace-nowrap px-1 pointer-events-none"
                  >
                    {tickNum === 1 ? '١' : toArabicIndicDigits(tickNum)}
                  </span>
                );
              })}
            </div>

            {/* Dynamic Audacity Track Lanes (infinite + dedicated self-voice tint) */}
            <div className="divide-y divide-[#DFD7C8]">
              {orderedTracks.map((tr, rowIdx) => {
                const trackIdx = tr.index;
                const trackClips = trackRows[trackIdx] || [];
                const isDropTarget = dragOverTrack === trackIdx && dragClipId !== null;
                const isOdd = rowIdx % 2 === 1;
                const trStyle =
                  TILAWA_TRACK_COLOR_STYLES[tr.color] || TILAWA_TRACK_COLOR_STYLES.default;
                const isSelfVoice = tr.purpose === 'self_voice';

                return (
                  <div
                    key={trackIdx}
                    onDragOver={(e) => {
                      if (!dragClipId) return;
                      e.preventDefault();
                      if (dragOverTrack !== trackIdx) setDragOverTrack(trackIdx);
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setDragOverTrack((prev) => (prev === trackIdx ? null : prev));
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const droppedId = dragClipId || e.dataTransfer.getData('text/plain');
                      setDragClipId(null);
                      setDragOverTrack(null);
                      if (droppedId) {
                        onMoveClipTrack(droppedId, trackIdx);
                      }
                    }}
                    className={`relative h-11 overflow-hidden transition-colors ${
                      isDropTarget
                        ? 'bg-amber-50/90'
                        : isOdd
                          ? trStyle.laneBgAlt
                          : trStyle.laneBg
                    }`}
                  >
                    {/* Matching Vertical Gridlines for Ruler Ticks */}
                    {ticks.slice(1, -1).map((tickNum) => {
                      const pct = totalAyat <= 1 ? 0 : ((tickNum - 1) / (totalAyat - 1)) * 100;
                      return (
                        <div
                          key={tickNum}
                          style={{ left: `${pct}%` }}
                          className="pointer-events-none absolute top-0 bottom-0 w-px border-l border-dashed border-stone-300/65"
                        />
                      );
                    })}

                    {trackClips.length === 0 ? (
                      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                        <span
                          className={`text-[10.5px] ${
                            isSelfVoice ? 'text-[#557A5C]/80 font-medium' : 'text-stone-400/80'
                          }`}
                        >
                          {isDropTarget
                            ? 'أفلت المقطع هنا'
                            : isSelfVoice
                              ? 'مسار مخصص لتسجيل حفظك بصوتك — أضف أو اسحب مقطعك هنا'
                              : 'مسار فارغ — اسحب مقطعاً هنا للمزج أو التداخل'}
                        </span>
                      </div>
                    ) : (
                      trackClips.map(({ clip, startPct, widthPct }) => {
                        const palette =
                          TILAWA_COLOR_STYLES[clip.color] || TILAWA_COLOR_STYLES.emerald;
                        const isSelected = clip.id === activeClipId;
                        const chainIdx = queueIds.indexOf(clip.id);
                        const chainPos = chainIdx !== -1 ? chainIdx + 1 : undefined;
                        const hasActiveChain = queueIds.length > 0;
                        const { startSec, endSec } = getEffectiveClipRangeSec(
                          clip,
                          clip.durationSec
                        );
                        const hasTrim = startSec > 0 || endSec !== null;
                        const trimText = hasTrim
                          ? ` | قص: ${formatTimeMMSS(startSec)}–${endSec ? formatTimeMMSS(endSec) : 'النهاية'}`
                          : '';

                        return (
                          <div
                            key={clip.id}
                            data-tilawa-clip="true"
                            draggable
                            onDragStart={(e) => {
                              setDragClipId(clip.id);
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', clip.id);
                            }}
                            onDragEnd={() => {
                              setDragClipId(null);
                              setDragOverTrack(null);
                            }}
                            onClick={() => onSelectClip(clip)}
                            onDoubleClick={() => onPlayClip(clip)}
                            title={`${clip.reciter || 'قارئ'} (${clip.ayahStart}–${clip.ayahEnd})${trimText}\nانقر للمعاينة • انقر مرتين للتشغيل • اسحب لنقل المسار`}
                            style={{
                              left: `${startPct}%`,
                              width: `${widthPct}%`,
                              minWidth: '30px',
                              top: '5px',
                              bottom: '5px',
                            }}
                            dir="rtl"
                            className={`group absolute rounded-md border px-1.5 flex items-center justify-between gap-1 text-[11px] font-bold transition-all cursor-grab active:cursor-grabbing overflow-hidden ${
                              palette.barBg
                            } ${palette.barBorder} ${palette.barText} ${
                              isSelected
                                ? 'ring-2 ring-stone-900 z-20 shadow-sm'
                                : chainPos !== undefined
                                  ? 'ring-2 ring-amber-300 z-10'
                                  : hasActiveChain
                                    ? 'opacity-65 hover:opacity-100'
                                    : 'opacity-95 hover:opacity-100 hover:z-10'
                            }`}
                          >
                            <div className="flex items-center gap-1 min-w-0">
                              <GripVertical className="w-3 h-3 opacity-50 shrink-0 hidden sm:block" />
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleQueue(clip);
                                }}
                                title={
                                  chainPos
                                    ? `رقم ${chainPos} في السلسلة المتصلة (انقر للإزالة)`
                                    : 'ربط بالسلسلة المتصلة'
                                }
                                className={`w-4 h-4 rounded-full text-[9.5px] font-extrabold inline-flex items-center justify-center shrink-0 transition cursor-pointer ${
                                  chainPos !== undefined
                                    ? 'bg-amber-300 text-stone-950'
                                    : 'bg-black/20 hover:bg-black/35 text-white/90'
                                }`}
                              >
                                {chainPos !== undefined ? toArabicIndicDigits(chainPos) : '+'}
                              </button>
                              <span className="truncate leading-[1.55] py-0.5">
                                {clip.ayahStart === clip.ayahEnd
                                  ? `${clip.ayahStart}`
                                  : `${clip.ayahStart}–${clip.ayahEnd}`}{' '}
                                {clip.reciter ? `• ${clip.reciter}` : ''}
                              </span>
                            </div>

                            <div className="flex items-center gap-0.5 shrink-0">
                              {hasTrim && <Scissors className="w-2.5 h-2.5 opacity-80" />}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onPlayClip(clip);
                                }}
                                aria-label="تشغيل"
                                className={`w-5 h-5 rounded flex items-center justify-center transition cursor-pointer ${
                                  isSelected && isPlaying
                                    ? 'bg-white text-stone-900'
                                    : 'bg-black/20 hover:bg-black/35 text-white'
                                }`}
                              >
                                <Play className="w-2.5 h-2.5 fill-current" />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Uncovered Gaps Footer Strip */}
      {coverage.gaps.length > 0 && (
        <div className="px-3.5 py-2 bg-[#F7F4ED] border-t border-[#DFD7C8] flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-stone-600 font-semibold">فجوات متبقية:</span>
          {coverage.gaps.slice(0, 6).map((gap) => (
            <button
              key={`${gap.start}-${gap.end}`}
              type="button"
              onClick={() => onAddAtGap(gap.start, gap.end)}
              title={`إضافة مقطع للآيات ${gap.start} إلى ${gap.end}`}
              className="px-2 py-0.5 rounded-md bg-white hover:bg-amber-50 border border-stone-300 text-stone-700 hover:text-amber-900 font-semibold transition cursor-pointer"
            >
              + {gap.start === gap.end ? `آية ${gap.start}` : `${gap.start}–${gap.end}`}
            </button>
          ))}
          {coverage.gaps.length > 6 && (
            <span className="text-stone-500">+{coverage.gaps.length - 6} أخرى</span>
          )}
        </div>
      )}
    </div>
  );
});
