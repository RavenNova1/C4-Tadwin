import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Download,
  FileAudio,
  FileVideo,
  FolderOpen,
  Headphones,
  Loader2,
  Scissors,
  Sparkles,
  Square,
  X,
  Youtube,
} from 'lucide-react';
import { fileApi } from '../../services/fileApi';
import { hubApi } from '../../services/hubApi';
import { getSurahAyatFromDataset, QuranDataset, QuranSurahMeta } from '../../utils/quranHelpers';
import {
  buildTilawaPreviewUrl,
  clampAyahRange,
  DEFAULT_TILAWA_TRACKS,
  detectMediaKindFromExt,
  formatTimeMMSS,
  inferAyahRangeFromFilename,
  inferReciterFromFilename,
  inferSurahNumberFromFilename,
  parseTimeMMSS,
  pickColorForReciter,
  SUGGESTED_RECITERS,
  TILAWA_COLOR_ORDER,
  TILAWA_COLOR_STYLES,
  TILAWA_HIFZ_STATUS_META,
  TILAWA_RECITATION_STYLE_META,
  TILAWA_RECITATION_STYLE_ORDER,
  TILAWA_TRACK_COLOR_STYLES,
  TilawaClip,
  TilawaClipColor,
  TilawaHifzStatus,
  TilawaRecitationStyle,
  TilawaTrackDef,
  TilawaTrackIndex,
  normalizeRecitationStyle,
} from '../../utils/tilawaHelpers';

export type TilawaModalSourceMode = 'local' | 'ayah_download' | 'youtube';

export interface TilawaReciterPresetItem {
  id: string;
  reciterName: string;
  label: string;
  styleBadge: string;
  supportsExactAyat: boolean;
}

const FALLBACK_RECITER_PRESETS: TilawaReciterPresetItem[] = [
  {
    id: 'husary_murattal',
    reciterName: 'محمود خليل الحصري',
    label: 'محمود خليل الحصري — مرتل (عادي)',
    styleBadge: 'آيات دقيقة • مرتل',
    supportsExactAyat: true,
  },
  {
    id: 'husary_mujawwad',
    reciterName: 'محمود خليل الحصري (مجود)',
    label: 'محمود خليل الحصري — مجود',
    styleBadge: 'آيات دقيقة • مجود',
    supportsExactAyat: true,
  },
  {
    id: 'minshawi_mujawwad',
    reciterName: 'محمد صديق المنشاوي (مجود)',
    label: 'محمد صديق المنشاوي — مجود',
    styleBadge: 'آيات دقيقة • مجود',
    supportsExactAyat: true,
  },
  {
    id: 'minshawi_murattal',
    reciterName: 'محمد صديق المنشاوي',
    label: 'محمد صديق المنشاوي — مرتل',
    styleBadge: 'آيات دقيقة • مرتل',
    supportsExactAyat: true,
  },
  {
    id: 'abdulbasit_mujawwad',
    reciterName: 'عبد الباسط عبد الصمد (مجود)',
    label: 'عبد الباسط عبد الصمد — مجود',
    styleBadge: 'آيات دقيقة • مجود',
    supportsExactAyat: true,
  },
  {
    id: 'banna_murattal',
    reciterName: 'محمود علي البنا',
    label: 'محمود علي البنا — مرتل',
    styleBadge: 'آيات دقيقة • مرتل',
    supportsExactAyat: true,
  },
  {
    id: 'banna_mujawwad',
    reciterName: 'محمود علي البنا (مجود)',
    label: 'محمود علي البنا — مجود',
    styleBadge: 'آيات دقيقة • مجود',
    supportsExactAyat: true,
  },
  {
    id: 'husary_qasr_surah',
    reciterName: 'محمود خليل الحصري (بقصر المنفصل)',
    label: 'محمود خليل الحصري — بقصر المنفصل (سورة كاملة للتقليم)',
    styleBadge: 'سورة كاملة • الأرشيف',
    supportsExactAyat: false,
  },
];

export interface TilawaClipDraft {
  id?: string;
  surahNumber: number;
  ayahStart: number;
  ayahEnd: number;
  trackIndex: TilawaTrackIndex;
  reciter: string;
  title: string;
  filePath: string;
  fileName: string;
  extension: string;
  fileSize?: number;
  durationSec?: number | null;
  trimStartSec?: number | null;
  trimEndSec?: number | null;
  color: TilawaClipColor;
  hifzStatus: TilawaHifzStatus;
  recitationStyle: TilawaRecitationStyle;
  note: string;
  tags: string[];
  compressToOpus?: boolean;
  bitrateKbps?: number;
}

interface TilawaClipModalProps {
  isOpen: boolean;
  dataset: QuranDataset;
  existingClips: TilawaClip[];
  tracks?: TilawaTrackDef[];
  onAddTrack?: (purpose?: 'standard' | 'self_voice') => TilawaTrackDef | void;
  recentReciters: string[];
  initialSurahNumber: number;
  initialSourceMode?: TilawaModalSourceMode;
  editingClip?: TilawaClip | null;
  prefillRange?: { ayahStart: number; ayahEnd: number } | null;
  prefillTrack?: TilawaTrackIndex;
  prefillFile?: {
    path: string;
    name: string;
    extension?: string;
    size?: number;
  } | null;
  onClose: () => void;
  onSave: (draft: TilawaClipDraft) => void;
}

export const TilawaClipModal: React.FC<TilawaClipModalProps> = ({
  isOpen,
  dataset,
  existingClips,
  tracks = DEFAULT_TILAWA_TRACKS as unknown as TilawaTrackDef[],
  onAddTrack,
  recentReciters,
  initialSurahNumber,
  initialSourceMode = 'local',
  editingClip,
  prefillRange,
  prefillTrack,
  prefillFile,
  onClose,
  onSave,
}) => {
  const [sourceMode, setSourceMode] = useState<TilawaModalSourceMode>('local');
  const [reciterPresets, setReciterPresets] = useState<TilawaReciterPresetItem[]>(FALLBACK_RECITER_PRESETS);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('husary_murattal');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [ytDlpAvailable, setYtDlpAvailable] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLabel, setPreviewLabel] = useState<string>('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const [surahNumber, setSurahNumber] = useState(initialSurahNumber);
  const [ayahStart, setAyahStart] = useState(1);
  const [ayahEnd, setAyahEnd] = useState(10);
  const [trackIndex, setTrackIndex] = useState<TilawaTrackIndex>(0);
  const [reciter, setReciter] = useState('');
  const [title, setTitle] = useState('');
  const [filePath, setFilePath] = useState('');
  const [fileName, setFileName] = useState('');
  const [extension, setExtension] = useState('');
  const [fileSize, setFileSize] = useState<number | undefined>(undefined);
  const [trimStartInput, setTrimStartInput] = useState('');
  const [trimEndInput, setTrimEndInput] = useState('');
  const [color, setColor] = useState<TilawaClipColor>('emerald');
  const [hifzStatus, setHifzStatus] = useState<TilawaHifzStatus>('memorizing');
  const [recitationStyle, setRecitationStyle] = useState<TilawaRecitationStyle>('');
  const [note, setNote] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [ffmpegAvailable, setFfmpegAvailable] = useState(false);
  const [compressToOpus, setCompressToOpus] = useState(true);
  const [bitrateKbps, setBitrateKbps] = useState<number>(24);

  useEffect(() => {
    if (!isOpen) return;
    void hubApi.getTilawaFfmpegStatus().then((st) => {
      setFfmpegAvailable(Boolean(st.available));
      setYtDlpAvailable(Boolean(st.ytDlpAvailable));
    }).catch(() => undefined);
    void hubApi.getTilawaReciters().then((res) => {
      if (Array.isArray(res?.reciters) && res.reciters.length > 0) {
        setReciterPresets(res.reciters);
      }
    }).catch(() => undefined);
  }, [isOpen]);

  const surahMeta = useMemo<QuranSurahMeta>(
    () =>
      dataset.surahs.find((s) => s.number === surahNumber) ||
      dataset.surahs[0] || {
        number: 1,
        name: 'الفاتحة',
        namePlain: 'الفاتحة',
        revelationType: 'meccan',
        ayahCount: 7,
      },
    [dataset.surahs, surahNumber]
  );

  const existingClipsRef = useRef(existingClips);
  existingClipsRef.current = existingClips;

  // Initialize fields whenever modal opens or props change
  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setDownloading(false);
    setYoutubeUrl('');
    setPreviewUrl(null);
    setPreviewLabel('');
    setPreviewLoading(false);
    setPreviewError(null);
    if (editingClip) {
      setSourceMode('local');
      setSurahNumber(editingClip.surahNumber);
      setAyahStart(editingClip.ayahStart);
      setAyahEnd(editingClip.ayahEnd);
      setTrackIndex(editingClip.trackIndex ?? 0);
      setReciter(editingClip.reciter);
      setTitle(editingClip.title || '');
      setFilePath(editingClip.filePath);
      setFileName(editingClip.fileName);
      setExtension(editingClip.extension);
      setFileSize(editingClip.fileSize);
      setTrimStartInput(
        editingClip.trimStartSec != null && editingClip.trimStartSec > 0
          ? formatTimeMMSS(editingClip.trimStartSec)
          : ''
      );
      setTrimEndInput(
        editingClip.trimEndSec != null && editingClip.trimEndSec > 0
          ? formatTimeMMSS(editingClip.trimEndSec)
          : ''
      );
      setColor(editingClip.color);
      setHifzStatus(editingClip.hifzStatus);
      setRecitationStyle(normalizeRecitationStyle(editingClip.recitationStyle));
      setNote(editingClip.note || '');
      return;
    }

    let nextSurah = initialSurahNumber;
    let nextReciter = '';
    let nextPath = '';
    let nextName = '';
    let nextExt = '';
    let nextSize: number | undefined;
    let nextRange = prefillRange || {
      ayahStart: 1,
      ayahEnd: Math.min(10, dataset.surahs.find((s) => s.number === nextSurah)?.ayahCount || 10),
    };

    if (prefillFile) {
      nextPath = prefillFile.path;
      nextName = prefillFile.name;
      nextExt = prefillFile.extension || (prefillFile.name.split('.').pop() || '').toLowerCase();
      nextSize = prefillFile.size;
      const guessedSurah = inferSurahNumberFromFilename(prefillFile.name, dataset.surahs);
      if (guessedSurah) nextSurah = guessedSurah;
      const guessedReciter = inferReciterFromFilename(prefillFile.name);
      if (guessedReciter) nextReciter = guessedReciter;
      const sCount = dataset.surahs.find((s) => s.number === nextSurah)?.ayahCount || 286;
      const guessedRange = inferAyahRangeFromFilename(prefillFile.name, sCount);
      if (guessedRange && !prefillRange) nextRange = guessedRange;
    }

    const nextMode: TilawaModalSourceMode = prefillFile ? 'local' : initialSourceMode;
    setSourceMode(nextMode);
    if (nextMode === 'ayah_download' && !nextReciter) {
      const defPreset = reciterPresets.find((p) => p.id === 'husary_murattal') || reciterPresets[0];
      if (defPreset) {
        setSelectedPresetId(defPreset.id);
        nextReciter = defPreset.reciterName;
      }
    }

    setSurahNumber(nextSurah);
    setAyahStart(nextRange.ayahStart);
    setAyahEnd(nextRange.ayahEnd);
    setTrackIndex(prefillTrack ?? 0);
    setReciter(nextReciter);
    setTitle('');
    setFilePath(nextPath);
    setFileName(nextName);
    setExtension(nextExt);
    setFileSize(nextSize);
    setTrimStartInput('');
    setTrimEndInput('');
    setColor(
      nextReciter
        ? pickColorForReciter(nextReciter, existingClipsRef.current)
        : TILAWA_COLOR_ORDER[existingClipsRef.current.length % TILAWA_COLOR_ORDER.length]
    );
    setHifzStatus('memorizing');
    setRecitationStyle(
      nextMode === 'ayah_download'
        ? selectedPresetId.includes('mujawwad')
          ? 'mujawwad'
          : 'murattal'
        : nextMode === 'youtube'
          ? 'gold'
          : ''
    );
    setNote('');
  }, [isOpen, editingClip, initialSurahNumber, initialSourceMode, prefillRange, prefillTrack, prefillFile, dataset.surahs]);

  const surahAyat = useMemo(
    () => getSurahAyatFromDataset(dataset, surahNumber),
    [dataset, surahNumber]
  );

  const clampedPreview = useMemo(
    () => clampAyahRange(ayahStart, ayahEnd, surahMeta.ayahCount),
    [ayahStart, ayahEnd, surahMeta.ayahCount]
  );

  const firstAyahPreview = useMemo(
    () => surahAyat.find((a) => a.ayah === clampedPreview.ayahStart)?.textUthmani || '',
    [surahAyat, clampedPreview.ayahStart]
  );
  const lastAyahPreview = useMemo(
    () => surahAyat.find((a) => a.ayah === clampedPreview.ayahEnd)?.textUthmani || '',
    [surahAyat, clampedPreview.ayahEnd]
  );

  const reciterSuggestions = useMemo(() => {
    const merged = Array.from(new Set([...recentReciters, ...SUGGESTED_RECITERS]));
    return merged.slice(0, 12);
  }, [recentReciters]);

  const selectedPreset = useMemo(
    () => reciterPresets.find((p) => p.id === selectedPresetId) || reciterPresets[0],
    [reciterPresets, selectedPresetId]
  );

  // Stop any running preview when parameters change
  useEffect(() => {
    if (previewUrl) {
      const nextUrl = buildTilawaPreviewUrl({
        reciterId: selectedPreset?.id || selectedPresetId,
        surahNumber,
        ayahStart: clampedPreview.ayahStart,
        ayahEnd: clampedPreview.ayahEnd,
      });
      if (nextUrl !== previewUrl) {
        if (previewAudioRef.current) previewAudioRef.current.pause();
        setPreviewUrl(null);
        setPreviewError(null);
      }
    }
  }, [selectedPresetId, selectedPreset?.id, surahNumber, clampedPreview.ayahStart, clampedPreview.ayahEnd]);

  const handleTogglePreview = () => {
    if (!selectedPreset) return;
    if (previewUrl) {
      if (previewAudioRef.current) previewAudioRef.current.pause();
      setPreviewUrl(null);
      setPreviewLoading(false);
      setPreviewError(null);
      return;
    }
    const range = clampAyahRange(ayahStart, ayahEnd, surahMeta.ayahCount);
    const cappedEnd = Math.min(range.ayahEnd, range.ayahStart + 14);
    const url = buildTilawaPreviewUrl({
      reciterId: selectedPreset.id,
      surahNumber,
      ayahStart: range.ayahStart,
      ayahEnd: cappedEnd,
    });
    setPreviewError(null);
    setPreviewLoading(true);
    setPreviewLabel(
      selectedPreset.supportsExactAyat
        ? `${selectedPreset.reciterName} — ${surahMeta.name} (${range.ayahStart}–${cappedEnd})${range.ayahEnd > cappedEnd ? ' • أول ١٥ آية' : ''}`
        : `${selectedPreset.reciterName} — عينة ٣٠ ثانية من سورة ${surahMeta.name}`
    );
    setPreviewUrl(url);
  };

  if (!isOpen) return null;

  const handleBrowseFile = async () => {
    setBrowsing(true);
    setErrorMsg(null);
    try {
      const res = await fileApi.browse({
        title: 'اختر ملف التلاوة (MP3 / MP4 / M4A) للربط دون نسخ لقاعدة البيانات',
        multiple: false,
        filterPreset: 'media',
      });
      if (!res.cancelled && res.files.length > 0) {
        const f = res.files[0];
        setFilePath(f.path);
        setFileName(f.name);
        setExtension(f.extension || (f.name.split('.').pop() || '').toLowerCase());
        setFileSize(f.size);

        if (!reciter.trim()) {
          const guessedReciter = inferReciterFromFilename(f.name);
          if (guessedReciter) {
            setReciter(guessedReciter);
            setColor(pickColorForReciter(guessedReciter, existingClips));
          }
        }
        const guessedRange = inferAyahRangeFromFilename(f.name, surahMeta.ayahCount);
        if (guessedRange && !editingClip) {
          setAyahStart(guessedRange.ayahStart);
          setAyahEnd(guessedRange.ayahEnd);
        }
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر اختيار الملف');
    } finally {
      setBrowsing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (downloading) return;
    setErrorMsg(null);

    const startSec = trimStartInput.trim() ? parseTimeMMSS(trimStartInput) : null;
    if (trimStartInput.trim() && startSec === null) {
      setErrorMsg('صيغة وقت البداية غير صالحة (مثال: 0:15 أو 1:30).');
      return;
    }
    const endSec = trimEndInput.trim() ? parseTimeMMSS(trimEndInput) : null;
    if (trimEndInput.trim() && endSec === null) {
      setErrorMsg('صيغة وقت النهاية غير صالحة (مثال: 2:45).');
      return;
    }
    if (startSec !== null && endSec !== null && endSec <= startSec) {
      setErrorMsg('يجب أن يكون وقت النهاية أكبر من وقت البداية.');
      return;
    }

    const range = clampAyahRange(ayahStart, ayahEnd, surahMeta.ayahCount);

    if (!editingClip && sourceMode === 'ayah_download') {
      if (!selectedPreset) {
        setErrorMsg('يرجى اختيار القارئ أولاً.');
        return;
      }
      if (selectedPreset.supportsExactAyat && range.ayahEnd - range.ayahStart + 1 > 45) {
        setErrorMsg('الحد الأقصى للدفعة الواحدة هو 45 آية — يمكن تقسيمها إلى دفعتين.');
        return;
      }
      setDownloading(true);
      try {
        const res = await hubApi.downloadTilawaAyahRange({
          reciterId: selectedPreset.id,
          surahNumber,
          ayahStart: range.ayahStart,
          ayahEnd: range.ayahEnd,
          bitrateKbps,
          trimStartSec: startSec,
          trimEndSec: endSec,
        });
        const finalReciter = reciter.trim() || res.reciter || selectedPreset.reciterName;
        onSave({
          surahNumber,
          ayahStart: range.ayahStart,
          ayahEnd: range.ayahEnd,
          trackIndex,
          reciter: finalReciter,
          title: title.trim() || (!selectedPreset.supportsExactAyat ? 'سورة كاملة (الأرشيف)' : ''),
          filePath: res.file.path,
          fileName: res.file.name,
          extension: res.file.extension || 'opus',
          fileSize: res.file.size,
          durationSec: res.durationSec ?? null,
          trimStartSec: null,
          trimEndSec: null,
          color,
          hifzStatus,
          recitationStyle,
          note: note.trim(),
          tags: [],
          compressToOpus: false,
          bitrateKbps: res.bitrateKbps,
        });
      } catch (err: any) {
        setErrorMsg(err?.message || 'تعذر تنزيل التلاوة من الإنترنت');
      } finally {
        setDownloading(false);
      }
      return;
    }

    if (!editingClip && sourceMode === 'youtube') {
      const rawUrl = youtubeUrl.trim();
      if (!rawUrl) {
        setErrorMsg('يرجى لصق رابط فيديو يوتيوب أو YouTube Shorts أولاً.');
        return;
      }
      setDownloading(true);
      try {
        const res = await hubApi.downloadTilawaYoutube({
          url: rawUrl,
          surahNumber,
          ayahStart: range.ayahStart,
          ayahEnd: range.ayahEnd,
          bitrateKbps,
          trimStartSec: startSec,
          trimEndSec: endSec,
        });
        onSave({
          surahNumber,
          ayahStart: range.ayahStart,
          ayahEnd: range.ayahEnd,
          trackIndex,
          reciter: reciter.trim() || 'تلاوة مختارة (يوتيوب)',
          title: title.trim() || res.videoTitle || '',
          filePath: res.file.path,
          fileName: res.file.name,
          extension: res.file.extension || 'opus',
          fileSize: res.file.size,
          durationSec: res.durationSec ?? null,
          trimStartSec: null,
          trimEndSec: null,
          color,
          hifzStatus,
          recitationStyle,
          note: note.trim(),
          tags: [],
          compressToOpus: false,
          bitrateKbps: res.bitrateKbps,
        });
      } catch (err: any) {
        setErrorMsg(err?.message || 'تعذر تنزيل المقطع من يوتيوب');
      } finally {
        setDownloading(false);
      }
      return;
    }

    const cleanPath = filePath.trim().replace(/^["']|["']$/g, '');
    if (!cleanPath) {
      setErrorMsg('يرجى اختيار ملف الصوت أو الفيديو أولاً (أو لصق مساره).');
      return;
    }

    const derivedName = fileName.trim() || cleanPath.split(/[\\/]/).pop() || 'tilawa';
    const derivedExt = extension.trim() || (derivedName.split('.').pop() || '').toLowerCase();

    onSave({
      ...(editingClip ? { id: editingClip.id } : {}),
      surahNumber,
      ayahStart: range.ayahStart,
      ayahEnd: range.ayahEnd,
      trackIndex,
      reciter: reciter.trim() || 'قارئ غير محدد',
      title: title.trim(),
      filePath: cleanPath,
      fileName: derivedName,
      extension: derivedExt,
      fileSize,
      trimStartSec: startSec,
      trimEndSec: endSec,
      color,
      hifzStatus,
      recitationStyle,
      note: note.trim(),
      tags: editingClip?.tags || [],
      compressToOpus: ffmpegAvailable && mediaKindOrExtIsCompressible && compressToOpus,
      bitrateKbps,
    });
  };

  const mediaKind = detectMediaKindFromExt(extension || fileName || filePath);
  const currentExt = (extension || fileName.split('.').pop() || '').toLowerCase();
  const mediaKindOrExtIsCompressible = Boolean(filePath.trim()) && currentExt !== 'opus';

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !downloading) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-[#FAF8F4] border border-[#D8CFC0] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#F2ECE1] border-b border-[#DDD3C3] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-700" />
            <h2 className="text-sm font-bold text-stone-900">
              {editingClip ? 'تعديل مقطع التلاوة' : 'إضافة مقطع تلاوة مختار على الخط الزمني'}
            </h2>
          </div>
          <button
            type="button"
            disabled={downloading}
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-stone-500 hover:text-stone-900 hover:bg-stone-200/70 transition cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
              {errorMsg}
            </div>
          )}

          {!editingClip && (
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#EFE9DC] border border-[#DDD3C3]">
              <button
                type="button"
                disabled={downloading}
                onClick={() => {
                  setSourceMode('local');
                  setErrorMsg(null);
                }}
                className={`h-8 px-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  sourceMode === 'local'
                    ? 'bg-stone-900 text-white shadow-xs'
                    : 'text-stone-700 hover:bg-white/70'
                }`}
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>ملف من الجهاز</span>
              </button>
              <button
                type="button"
                disabled={downloading}
                onClick={() => {
                  setSourceMode('ayah_download');
                  setErrorMsg(null);
                  if (!reciter.trim() && selectedPreset) {
                    setReciter(selectedPreset.reciterName);
                    setColor(pickColorForReciter(selectedPreset.reciterName, existingClipsRef.current));
                  }
                }}
                className={`h-8 px-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  sourceMode === 'ayah_download'
                    ? 'bg-emerald-800 text-white shadow-xs'
                    : 'text-stone-700 hover:bg-white/70'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>تحميل آيات (قرآن)</span>
              </button>
              <button
                type="button"
                disabled={downloading}
                onClick={() => {
                  setSourceMode('youtube');
                  setErrorMsg(null);
                }}
                className={`h-8 px-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  sourceMode === 'youtube'
                    ? 'bg-rose-700 text-white shadow-xs'
                    : 'text-stone-700 hover:bg-white/70'
                }`}
              >
                <Youtube className="w-3.5 h-3.5" />
                <span>يوتيوب / Shorts</span>
              </button>
            </div>
          )}

          {sourceMode === 'local' || editingClip ? (
            /* File Selector (External Pointer Only) */
            <div className="p-3.5 rounded-xl bg-[#F4F0E8] border border-[#DFD7C8] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-stone-800 flex items-center gap-1.5">
                  {mediaKind === 'video' ? (
                    <FileVideo className="w-4 h-4 text-indigo-700" />
                  ) : (
                    <FileAudio className="w-4 h-4 text-emerald-700" />
                  )}
                  ملف التلاوة (MP3 / MP4 / M4A / WAV)
                </span>
                <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-white border border-stone-300 text-stone-600 font-medium">
                  يُربط من مكانه ولا يُحفظ داخل aljami.db
                </span>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={filePath}
                  onChange={(e) => {
                    const v = e.target.value;
                    setFilePath(v);
                    const base = v.split(/[\\/]/).pop() || '';
                    if (base) {
                      setFileName(base);
                      setExtension((base.split('.').pop() || '').toLowerCase());
                    }
                  }}
                  placeholder="C:\Users\...\Downloads\Al-Hossary-Nisa-100-110.mp4"
                  className="flex-1 h-9 px-3 rounded-lg bg-white border border-stone-300 text-xs text-stone-800 font-mono focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
                <button
                  type="button"
                  disabled={browsing}
                  onClick={() => void handleBrowseFile()}
                  className="h-9 px-3 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>{browsing ? 'جاري الفتح...' : 'اختيار ملف'}</span>
                </button>
              </div>

              {ffmpegAvailable && currentExt !== 'opus' && (
                <div className="pt-1.5 border-t border-[#E2DACB] flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-[11.5px] font-semibold text-stone-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={compressToOpus}
                      onChange={(e) => setCompressToOpus(e.target.checked)}
                      className="w-3.5 h-3.5 accent-emerald-700 rounded cursor-pointer"
                    />
                    <span>ضغط فائق إلى Opus وحفظه في مجلد Tilawa_Audio (خارج قاعدة البيانات)</span>
                  </label>
                  {compressToOpus && (
                    <select
                      value={bitrateKbps}
                      onChange={(e) => setBitrateKbps(Number(e.target.value) || 24)}
                      className="h-7 px-2 rounded-md bg-white border border-stone-300 text-[11px] font-bold text-stone-800"
                    >
                      <option value={12}>12 kbps (أصغر حجم)</option>
                      <option value={16}>16 kbps (اقتصادي)</option>
                      <option value={24}>24 kbps (الافتراضي · أوضح)</option>
                      <option value={32}>32 kbps (جودة عالية)</option>
                    </select>
                  )}
                </div>
              )}
            </div>
          ) : sourceMode === 'ayah_download' ? (
            <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-emerald-950 flex items-center gap-1.5">
                  <Download className="w-4 h-4 text-emerald-700" />
                  تحميل نطاق الآيات مباشرةً وضغطه إلى Opus
                </span>
                {selectedPreset && (
                  <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-white border border-emerald-200 text-emerald-800 font-bold">
                    {selectedPreset.styleBadge}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="sm:col-span-2">
                  <select
                    value={selectedPresetId}
                    disabled={downloading}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedPresetId(nextId);
                      const found = reciterPresets.find((p) => p.id === nextId);
                      if (found) {
                        setReciter(found.reciterName);
                        setColor(pickColorForReciter(found.reciterName, existingClipsRef.current));
                        setRecitationStyle(nextId.includes('mujawwad') ? 'mujawwad' : 'murattal');
                      }
                    }}
                    className="w-full h-9 px-2.5 rounded-lg bg-white border border-emerald-300 text-xs font-bold text-stone-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  >
                    {reciterPresets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <select
                    value={bitrateKbps}
                    disabled={downloading}
                    onChange={(e) => setBitrateKbps(Number(e.target.value) || 24)}
                    className="w-full h-9 px-2 rounded-lg bg-white border border-emerald-300 text-xs font-bold text-stone-800"
                  >
                    <option value={12}>Opus 12 kbps</option>
                    <option value={16}>Opus 16 kbps</option>
                    <option value={24}>Opus 24 kbps (الافتراضي)</option>
                    <option value={32}>Opus 32 kbps</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-emerald-200/80">
                <button
                  type="button"
                  disabled={downloading || !selectedPreset}
                  onClick={handleTogglePreview}
                  className={`h-8 px-3 rounded-lg text-[11.5px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50 ${
                    previewUrl
                      ? 'bg-stone-900 hover:bg-stone-800 text-white'
                      : 'bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-900'
                  }`}
                >
                  {previewLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : previewUrl ? (
                    <Square className="w-3 h-3 fill-current" />
                  ) : (
                    <Headphones className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {previewLoading
                      ? 'جاري تجهيز المعاينة...'
                      : previewUrl
                        ? 'إيقاف المعاينة'
                        : 'استماع للمعاينة قبل التحميل'}
                  </span>
                </button>
                <span className="text-[10.5px] text-emerald-900/80">
                  {selectedPreset?.supportsExactAyat === false
                    ? 'عينة ٣٠ ثانية من بداية السورة'
                    : 'معاينة فورية دون حفظ أو استهلاك مساحة'}
                </span>
              </div>

              {previewUrl && (
                <div className="p-2.5 rounded-xl bg-white border border-emerald-300/90 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-emerald-950">
                    <span className="truncate">{previewLabel}</span>
                    {previewLoading && (
                      <span className="text-[10px] text-emerald-700 font-semibold shrink-0">
                        جاري البث...
                      </span>
                    )}
                  </div>
                  <audio
                    ref={previewAudioRef}
                    key={previewUrl}
                    src={previewUrl}
                    controls
                    autoPlay
                    onCanPlay={() => setPreviewLoading(false)}
                    onPlaying={() => setPreviewLoading(false)}
                    onError={() => {
                      setPreviewLoading(false);
                      setPreviewError('تعذر تشغيل معاينة هذا القارئ حالياً — تحقق من الاتصال أو FFmpeg.');
                    }}
                    className="w-full h-8"
                  />
                  {previewError && (
                    <p className="text-[11px] text-rose-700 font-semibold">{previewError}</p>
                  )}
                </div>
              )}

              <p className="text-[11px] text-emerald-900/85 leading-relaxed">
                {selectedPreset?.supportsExactAyat === false
                  ? 'ملاحظة: مصحف قصر المنفصل متاح على الإنترنت سورةً كاملة فقط (بدون تقسيم آيات آلي)؛ يمكنك تحديد وقت البداية/النهاية أدناه أو قصّه لاحقاً من المشغل.'
                  : 'سيتم جلب الآيات المحددة أدناه ودمجها وضغطها تلقائياً إلى Opus في مجلد Tilawa_Audio.'}
              </p>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-rose-50/65 border border-rose-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-rose-950 flex items-center gap-1.5">
                  <Youtube className="w-4 h-4 text-rose-700" />
                  تنزيل صوت مقطع يوتيوب أو YouTube Shorts إلى Opus
                </span>
                <span
                  className={`text-[10.5px] px-2 py-0.5 rounded-full border font-bold ${
                    ytDlpAvailable && ffmpegAvailable
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}
                >
                  {ytDlpAvailable && ffmpegAvailable ? 'yt-dlp + ffmpeg جاهز' : 'تحقق من yt-dlp / ffmpeg'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="url"
                  dir="ltr"
                  disabled={downloading}
                  value={youtubeUrl}
                  onChange={(e) => setYoutubeUrl(e.target.value)}
                  placeholder="https://www.youtube.com/shorts/... أو https://youtu.be/..."
                  className="sm:col-span-2 h-9 px-3 rounded-lg bg-white border border-rose-300 text-xs text-stone-900 font-mono focus:outline-none focus:ring-2 focus:ring-rose-500/35"
                />
                <select
                  value={bitrateKbps}
                  disabled={downloading}
                  onChange={(e) => setBitrateKbps(Number(e.target.value) || 24)}
                  className="h-9 px-2 rounded-lg bg-white border border-rose-300 text-xs font-bold text-stone-800"
                >
                  <option value={12}>Opus 12 kbps</option>
                  <option value={16}>Opus 16 kbps</option>
                  <option value={24}>Opus 24 kbps (الافتراضي)</option>
                  <option value={32}>Opus 32 kbps</option>
                </select>
              </div>
              <p className="text-[11px] text-rose-900/80">
                حدّد السورة ونطاق الآيات أدناه واسم القارئ، ويمكنك أيضاً تحديد بداية ونهاية القص قبل الضغط.
              </p>
            </div>
          )}

          {/* Surah + Ayah Range */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1">السورة</label>
              <select
                value={surahNumber}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setSurahNumber(n);
                  const s = dataset.surahs.find((x) => x.number === n);
                  if (s) {
                    const clamped = clampAyahRange(ayahStart, ayahEnd, s.ayahCount);
                    setAyahStart(clamped.ayahStart);
                    setAyahEnd(clamped.ayahEnd);
                  }
                }}
                className="w-full h-9 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              >
                {dataset.surahs.map((s) => (
                  <option key={s.number} value={s.number}>
                    {s.number}. سورة {s.name} ({s.ayahCount} آية)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1">
                من الآية (١ – {surahMeta.ayahCount})
              </label>
              <input
                type="number"
                min={1}
                max={surahMeta.ayahCount}
                value={ayahStart}
                onChange={(e) => setAyahStart(Math.max(1, Number(e.target.value) || 1))}
                className="w-full h-9 px-3 rounded-lg bg-white border border-stone-300 text-xs font-bold text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1">
                إلى الآية (١ – {surahMeta.ayahCount})
              </label>
              <input
                type="number"
                min={1}
                max={surahMeta.ayahCount}
                value={ayahEnd}
                onChange={(e) =>
                  setAyahEnd(Math.min(surahMeta.ayahCount, Math.max(1, Number(e.target.value) || 1)))
                }
                className="w-full h-9 px-3 rounded-lg bg-white border border-stone-300 text-xs font-bold text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>
          </div>

          {/* Live Ayah Range Boundary Verification Preview */}
          {(firstAyahPreview || lastAyahPreview) && (
            <div className="p-3 rounded-xl bg-white border border-[#E4DDD0] space-y-1.5 text-xs">
              <div className="flex items-start gap-2">
                <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold shrink-0">
                  آية {clampedPreview.ayahStart}
                </span>
                <p className="font-serif text-sm text-stone-800 line-clamp-2 leading-relaxed">
                  {firstAyahPreview}
                </p>
              </div>
              {clampedPreview.ayahEnd !== clampedPreview.ayahStart && (
                <div className="flex items-start gap-2 pt-1 border-t border-stone-100">
                  <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold shrink-0">
                    آية {clampedPreview.ayahEnd}
                  </span>
                  <p className="font-serif text-sm text-stone-800 line-clamp-2 leading-relaxed">
                    {lastAyahPreview}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Reciter + Suggestions */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-stone-700">القارئ / الشيخ</label>
            <input
              type="text"
              value={reciter}
              onChange={(e) => {
                setReciter(e.target.value);
                if (!editingClip && e.target.value.trim()) {
                  setColor(pickColorForReciter(e.target.value, existingClips));
                }
              }}
              placeholder="مثال: محمود خليل الحصري، ياسر الدوسري، محمد صديق المنشاوي..."
              className="w-full h-9 px-3 rounded-lg bg-white border border-stone-300 text-xs font-semibold text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
            />
            <div className="flex flex-wrap gap-1 pt-0.5">
              {reciterSuggestions.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    setReciter(name);
                    if (!editingClip) setColor(pickColorForReciter(name, existingClips));
                  }}
                  className={`px-2 py-0.5 rounded-full text-[11px] border transition cursor-pointer ${
                    reciter.trim() === name
                      ? 'bg-stone-900 text-white border-stone-900 font-bold'
                      : 'bg-white hover:bg-amber-50 text-stone-700 border-stone-300'
                  }`}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>

          {/* Trim Start / End + Label + Status + Color */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-xl bg-[#F4F0E8] border border-[#DFD7C8] space-y-2">
              <span className="text-xs font-bold text-stone-800 flex items-center gap-1.5">
                <Scissors className="w-3.5 h-3.5 text-amber-700" />
                تحديد الجزء المطلوب داخل الملف (اختياري)
              </span>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10.5px] text-stone-600 mb-0.5">بداية القص (mm:ss)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={trimStartInput}
                    onChange={(e) => setTrimStartInput(e.target.value)}
                    placeholder="0:00"
                    className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-mono text-stone-800"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] text-stone-600 mb-0.5">نهاية القص (mm:ss)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={trimEndInput}
                    onChange={(e) => setTrimEndInput(e.target.value)}
                    placeholder="حتى النهاية"
                    className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-mono text-stone-800"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1">تصنيف التلاوة</label>
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setRecitationStyle('')}
                    className={`h-7 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
                      recitationStyle === ''
                        ? 'bg-stone-900 text-white border-stone-900'
                        : 'bg-white hover:bg-stone-100 text-stone-600 border-stone-300'
                    }`}
                  >
                    غير محدد
                  </button>
                  {TILAWA_RECITATION_STYLE_ORDER.map((st) => {
                    const meta = TILAWA_RECITATION_STYLE_META[st];
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setRecitationStyle(st)}
                        className={`h-7 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
                          recitationStyle === st
                            ? meta.activeBtnClass
                            : 'bg-white hover:bg-stone-100 text-stone-700 border-stone-300'
                        }`}
                      >
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1">حالة الحفظ للمقطع</label>
                <select
                  value={hifzStatus}
                  onChange={(e) => setHifzStatus(e.target.value as TilawaHifzStatus)}
                  className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold text-stone-900"
                >
                  {(Object.keys(TILAWA_HIFZ_STATUS_META) as TilawaHifzStatus[]).map((k) => (
                    <option key={k} value={k}>
                      {TILAWA_HIFZ_STATUS_META[k].label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-stone-700">المسار على الخط الزمني</label>
                  {onAddTrack && (
                    <button
                      type="button"
                      onClick={() => {
                        const created = onAddTrack('standard');
                        if (created && typeof created.index === 'number') {
                          setTrackIndex(created.index);
                        }
                      }}
                      className="text-[10.5px] font-bold text-amber-800 hover:text-amber-950 cursor-pointer"
                    >
                      + إضافة مسار
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5 mb-2 max-h-20 overflow-y-auto">
                  {tracks.map((tr) => {
                    const isSelf = tr.purpose === 'self_voice';
                    const trStyle =
                      TILAWA_TRACK_COLOR_STYLES[tr.color] || TILAWA_TRACK_COLOR_STYLES.default;
                    return (
                      <button
                        key={tr.index}
                        type="button"
                        onClick={() => setTrackIndex(tr.index)}
                        className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold transition cursor-pointer inline-flex items-center gap-1 ${
                          trackIndex === tr.index
                            ? isSelf
                              ? 'bg-[#3F6347] text-white border-[#2F5336]'
                              : 'bg-stone-900 text-white border-stone-900'
                            : isSelf
                              ? trStyle.badgeCls
                              : 'bg-white hover:bg-stone-100 text-stone-700 border-stone-300'
                        }`}
                      >
                        {isSelf && <span>🎙</span>}
                        <span>{tr.label}</span>
                      </button>
                    );
                  })}
                </div>
                <label className="block text-xs font-bold text-stone-700 mb-1">لون المقطع</label>
                <div className="flex items-center gap-2">
                  {TILAWA_COLOR_ORDER.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setColor(c)}
                      title={TILAWA_COLOR_STYLES[c].label}
                      className={`w-6 h-6 rounded-full ${TILAWA_COLOR_STYLES[c].dot} transition cursor-pointer ${
                        color === c ? 'ring-2 ring-stone-900 ring-offset-2 scale-110' : 'opacity-70 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Optional Custom Title & Note */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1">وصف مختصر (اختياري)</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثال: تلاوة خاشعة - صفحة ١٠٠"
                className="w-full h-9 px-3 rounded-lg bg-white border border-stone-300 text-xs text-stone-900"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1">ملاحظة شخصية / موضع المتشابه</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="مثال: قف على رأس الآية، نغمة رائعة في التثبيت"
                className="w-full h-9 px-3 rounded-lg bg-white border border-stone-300 text-xs text-stone-900"
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#F2ECE1] border-t border-[#DDD3C3] flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={downloading}
            onClick={onClose}
            className="h-9 px-4 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-xs font-semibold text-stone-700 cursor-pointer disabled:opacity-50"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={downloading}
            className="h-9 px-5 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-65"
          >
            {downloading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>
              {downloading
                ? 'جاري التنزيل والضغط إلى Opus...'
                : editingClip
                  ? 'حفظ التعديلات'
                  : sourceMode === 'local'
                    ? 'إضافة إلى الخط الزمني'
                    : 'تنزيل وإضافة للخط الزمني'}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
};
