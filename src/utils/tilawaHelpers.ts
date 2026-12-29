import type { QuranSurahMeta } from './quranHelpers';

export type TilawaClipColor = 'emerald' | 'amber' | 'sky' | 'indigo' | 'rose' | 'teal';
export type TilawaHifzStatus = 'saved' | 'memorizing' | 'review' | 'mastered';
export type TilawaSurahHifzStatus = 'not_started' | 'in_progress' | 'memorized';
export type TilawaRecitationStyle = 'murattal' | 'mujawwad' | 'gold' | '';
export type TilawaMediaKind = 'audio' | 'video';
export type TilawaTrackIndex = number;
export type TilawaTrackPurpose = 'standard' | 'self_voice';
export type TilawaTrackColor =
  | 'default'
  | 'sage'
  | 'emerald'
  | 'amber'
  | 'sky'
  | 'indigo'
  | 'rose'
  | 'teal';

export interface TilawaTrackDef {
  index: number;
  label: string;
  purpose: TilawaTrackPurpose;
  color: TilawaTrackColor;
  isBuiltIn?: boolean;
}

export const TILAWA_TRACK_COUNT = 4;

export const TILAWA_TRACK_COLOR_STYLES: Record<
  TilawaTrackColor,
  {
    label: string;
    laneBg: string;
    laneBgAlt: string;
    gutterBg: string;
    badgeCls: string;
    accentText: string;
    dot: string;
  }
> = {
  default: {
    label: 'ورقي عادي',
    laneBg: 'bg-[#F8F5EE]',
    laneBgAlt: 'bg-[#EFEAE0]',
    gutterBg: 'bg-[#ECE6DA]/75',
    badgeCls: 'bg-[#F2ECE0] hover:bg-[#E7DEC9] border-[#D8CEBC] text-stone-700',
    accentText: 'text-stone-700',
    dot: 'bg-stone-500',
  },
  sage: {
    label: 'عشبي هادئ (لصوتي)',
    laneBg: 'bg-[#EFF4EE]',
    laneBgAlt: 'bg-[#E5EEE4]',
    gutterBg: 'bg-[#E3ECE2]/90',
    badgeCls: 'bg-[#E6EFE5] hover:bg-[#D8E7D6] border-[#B6CCB4] text-[#2F5336]',
    accentText: 'text-[#2F5336]',
    dot: 'bg-[#4E7A56]',
  },
  emerald: {
    label: 'زمردي',
    laneBg: 'bg-emerald-50/45',
    laneBgAlt: 'bg-emerald-50/75',
    gutterBg: 'bg-emerald-50/80',
    badgeCls: 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-800',
    accentText: 'text-emerald-800',
    dot: 'bg-emerald-600',
  },
  amber: {
    label: 'عنبر دافئ',
    laneBg: 'bg-amber-50/45',
    laneBgAlt: 'bg-amber-50/75',
    gutterBg: 'bg-amber-50/80',
    badgeCls: 'bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-900',
    accentText: 'text-amber-900',
    dot: 'bg-amber-600',
  },
  sky: {
    label: 'سماوي هادئ',
    laneBg: 'bg-sky-50/45',
    laneBgAlt: 'bg-sky-50/75',
    gutterBg: 'bg-sky-50/80',
    badgeCls: 'bg-sky-50 hover:bg-sky-100 border-sky-200 text-sky-800',
    accentText: 'text-sky-800',
    dot: 'bg-sky-600',
  },
  indigo: {
    label: 'نيلي',
    laneBg: 'bg-indigo-50/40',
    laneBgAlt: 'bg-indigo-50/70',
    gutterBg: 'bg-indigo-50/75',
    badgeCls: 'bg-indigo-50 hover:bg-indigo-100 border-indigo-200 text-indigo-800',
    accentText: 'text-indigo-800',
    dot: 'bg-indigo-600',
  },
  rose: {
    label: 'عنابي ناعم',
    laneBg: 'bg-rose-50/40',
    laneBgAlt: 'bg-rose-50/70',
    gutterBg: 'bg-rose-50/75',
    badgeCls: 'bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-800',
    accentText: 'text-rose-800',
    dot: 'bg-rose-600',
  },
  teal: {
    label: 'فيروزي',
    laneBg: 'bg-teal-50/45',
    laneBgAlt: 'bg-teal-50/75',
    gutterBg: 'bg-teal-50/80',
    badgeCls: 'bg-teal-50 hover:bg-teal-100 border-teal-200 text-teal-800',
    accentText: 'text-teal-800',
    dot: 'bg-teal-600',
  },
};

export const TILAWA_TRACK_COLOR_ORDER: readonly TilawaTrackColor[] = [
  'default',
  'sage',
  'amber',
  'emerald',
  'sky',
  'indigo',
  'rose',
  'teal',
] as const;

export const DEFAULT_TILAWA_TRACKS: readonly TilawaTrackDef[] = [
  { index: 0, label: 'مسار ١', purpose: 'standard', color: 'default', isBuiltIn: true },
  { index: 1, label: 'مسار ٢', purpose: 'standard', color: 'default', isBuiltIn: true },
  { index: 2, label: 'مسار ٣', purpose: 'standard', color: 'default', isBuiltIn: true },
  { index: 3, label: 'بصوتي للحفظ', purpose: 'self_voice', color: 'sage', isBuiltIn: true },
] as const;

export const SELF_VOICE_TRACK_INDEX = 3;

export function makeDefaultTrackLabel(index: number): string {
  const indic = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  const numStr = String(index + 1).replace(/\d/g, (d) => indic[Number(d)] || d);
  return `مسار ${numStr}`;
}

export function makeShortTrackBadge(track: TilawaTrackDef): string {
  if (track.purpose === 'self_voice') return 'بصوتي';
  const indic = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  const numStr = String(track.index + 1).replace(/\d/g, (d) => indic[Number(d)] || d);
  return `م${numStr}`;
}

export function ensureTilawaTracks(
  rawTracks: unknown,
  clips: readonly Pick<TilawaClip, 'trackIndex'>[] = []
): TilawaTrackDef[] {
  const validColors = new Set<string>(TILAWA_TRACK_COLOR_ORDER);
  const byIndex = new Map<number, TilawaTrackDef>();

  // Always start with the 4 built-in tracks (3 standard + dedicated own-voice memorization track)
  for (const def of DEFAULT_TILAWA_TRACKS) {
    byIndex.set(def.index, { ...def });
  }

  if (Array.isArray(rawTracks)) {
    for (const raw of rawTracks) {
      if (!raw || typeof raw !== 'object') continue;
      const obj = raw as Record<string, unknown>;
      const idx =
        typeof obj.index === 'number' && Number.isInteger(obj.index) && obj.index >= 0
          ? obj.index
          : -1;
      if (idx < 0 || idx > 999) continue;
      const builtIn = DEFAULT_TILAWA_TRACKS.find((t) => t.index === idx);
      const rawPurpose: TilawaTrackPurpose =
        obj.purpose === 'self_voice' || obj.purpose === 'standard'
          ? obj.purpose
          : builtIn?.purpose || 'standard';
      const rawLabel =
        typeof obj.label === 'string' && obj.label.trim()
          ? obj.label.trim().slice(0, 48)
          : builtIn?.label || makeDefaultTrackLabel(idx);
      const rawColor: TilawaTrackColor =
        typeof obj.color === 'string' && validColors.has(obj.color)
          ? (obj.color as TilawaTrackColor)
          : builtIn?.color || (rawPurpose === 'self_voice' ? 'sage' : 'default');
      byIndex.set(idx, {
        index: idx,
        label: rawLabel,
        purpose: rawPurpose,
        color: rawColor,
        ...(builtIn ? { isBuiltIn: true } : {}),
      });
    }
  }

  // Ensure any track index referenced by existing clips always exists
  for (const clip of clips) {
    const idx =
      typeof clip.trackIndex === 'number' && Number.isInteger(clip.trackIndex) && clip.trackIndex >= 0
        ? clip.trackIndex
        : 0;
    if (!byIndex.has(idx)) {
      byIndex.set(idx, {
        index: idx,
        label: makeDefaultTrackLabel(idx),
        purpose: 'standard',
        color: 'default',
      });
    }
  }

  return Array.from(byIndex.values()).sort((a, b) => a.index - b.index);
}

export function createNextCustomTrack(
  existingTracks: readonly TilawaTrackDef[],
  options?: { label?: string; purpose?: TilawaTrackPurpose; color?: TilawaTrackColor }
): TilawaTrackDef {
  const maxIdx = existingTracks.reduce((mx, t) => Math.max(mx, t.index), -1);
  const nextIdx = maxIdx + 1;
  const purpose: TilawaTrackPurpose = options?.purpose || 'standard';
  return {
    index: nextIdx,
    label: options?.label?.trim() || (purpose === 'self_voice' ? 'بصوتي للحفظ' : makeDefaultTrackLabel(nextIdx)),
    purpose,
    color: options?.color || (purpose === 'self_voice' ? 'sage' : 'default'),
  };
}

export interface TilawaClip {
  id: string;
  surahNumber: number;
  ayahStart: number;
  ayahEnd: number;
  trackIndex: TilawaTrackIndex;
  reciter: string;
  title: string;
  filePath: string;
  fileName: string;
  extension: string;
  mediaKind: TilawaMediaKind;
  fileSize?: number;
  trimStartSec?: number | null;
  trimEndSec?: number | null;
  durationSec?: number | null;
  color: TilawaClipColor;
  hifzStatus: TilawaHifzStatus;
  recitationStyle?: TilawaRecitationStyle;
  playCount: number;
  note?: string;
  tags: string[];
  isArchived?: boolean;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TilawaStitchPreset {
  id: string;
  name: string;
  surahNumber?: number | null;
  clipIds: string[];
  clipRepeats?: Record<string, number>;
  loopChain?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TilawaSurahPref {
  hifzStatus: TilawaSurahHifzStatus;
  lastPlayedAt?: string;
}

export interface TilawaStoreData {
  version: 1;
  clips: TilawaClip[];
  presets: TilawaStitchPreset[];
  surahMeta: Record<number, TilawaSurahPref>;
  recentReciters: string[];
  tracks: TilawaTrackDef[];
  activeSurahNumber?: number;
}

export const TILAWA_COLOR_ORDER: readonly TilawaClipColor[] = [
  'emerald',
  'amber',
  'sky',
  'indigo',
  'rose',
  'teal',
] as const;

export const TILAWA_COLOR_STYLES: Record<
  TilawaClipColor,
  {
    label: string;
    barBg: string;
    barBorder: string;
    barText: string;
    badgeBg: string;
    badgeText: string;
    dot: string;
  }
> = {
  emerald: {
    label: 'زمردي',
    barBg: 'bg-emerald-600/85 hover:bg-emerald-700',
    barBorder: 'border-emerald-800/40',
    barText: 'text-white',
    badgeBg: 'bg-emerald-50 border-emerald-200',
    badgeText: 'text-emerald-800',
    dot: 'bg-emerald-600',
  },
  amber: {
    label: 'ذهبي',
    barBg: 'bg-amber-600/85 hover:bg-amber-700',
    barBorder: 'border-amber-800/40',
    barText: 'text-white',
    badgeBg: 'bg-amber-50 border-amber-200',
    badgeText: 'text-amber-800',
    dot: 'bg-amber-600',
  },
  sky: {
    label: 'سماوي',
    barBg: 'bg-sky-600/85 hover:bg-sky-700',
    barBorder: 'border-sky-800/40',
    barText: 'text-white',
    badgeBg: 'bg-sky-50 border-sky-200',
    badgeText: 'text-sky-800',
    dot: 'bg-sky-600',
  },
  indigo: {
    label: 'نيلي',
    barBg: 'bg-indigo-600/85 hover:bg-indigo-700',
    barBorder: 'border-indigo-800/40',
    barText: 'text-white',
    badgeBg: 'bg-indigo-50 border-indigo-200',
    badgeText: 'text-indigo-800',
    dot: 'bg-indigo-600',
  },
  rose: {
    label: 'عنابي',
    barBg: 'bg-rose-600/85 hover:bg-rose-700',
    barBorder: 'border-rose-800/40',
    barText: 'text-white',
    badgeBg: 'bg-rose-50 border-rose-200',
    badgeText: 'text-rose-800',
    dot: 'bg-rose-600',
  },
  teal: {
    label: 'فيروزي',
    barBg: 'bg-teal-600/85 hover:bg-teal-700',
    barBorder: 'border-teal-800/40',
    barText: 'text-white',
    badgeBg: 'bg-teal-50 border-teal-200',
    badgeText: 'text-teal-800',
    dot: 'bg-teal-600',
  },
};

export const TILAWA_HIFZ_STATUS_META: Record<
  TilawaHifzStatus,
  { label: string; badgeClass: string }
> = {
  saved: {
    label: 'محفوظ بالخزانة',
    badgeClass: 'bg-stone-100 text-stone-700 border-stone-300',
  },
  memorizing: {
    label: 'قيد الحفظ',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-300',
  },
  review: {
    label: 'للمراجعة',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-300',
  },
  mastered: {
    label: 'متقن',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  },
};

export const TILAWA_RECITATION_STYLE_ORDER: readonly Exclude<TilawaRecitationStyle, ''>[] = [
  'murattal',
  'mujawwad',
  'gold',
] as const;

export const TILAWA_RECITATION_STYLE_META: Record<
  Exclude<TilawaRecitationStyle, ''>,
  { label: string; shortLabel: string; badgeClass: string; activeBtnClass: string }
> = {
  murattal: {
    label: 'مرتل',
    shortLabel: 'مرتل',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    activeBtnClass: 'bg-sky-700 text-white border-sky-700',
  },
  mujawwad: {
    label: 'مجود',
    shortLabel: 'مجود',
    badgeClass: 'bg-violet-50 text-violet-800 border-violet-200',
    activeBtnClass: 'bg-violet-700 text-white border-violet-700',
  },
  gold: {
    label: 'ذهبية ★',
    shortLabel: 'ذهبية ★',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-300 font-extrabold',
    activeBtnClass: 'bg-amber-600 text-white border-amber-700',
  },
};

export function normalizeRecitationStyle(raw: unknown): TilawaRecitationStyle {
  if (raw === 'murattal' || raw === 'mujawwad' || raw === 'gold') return raw;
  return '';
}

export const SUGGESTED_RECITERS: readonly string[] = [
  'محمود خليل الحصري',
  'محمد صديق المنشاوي',
  'ياسر الدوسري',
  'عبد الباسط عبد الصمد',
  'ماهر المعيقلي',
  'ناصر القطامي',
  'مشاري العفاسي',
  'بندر بليلة',
  'خالد الجليل',
  'علي جابر',
  'محمد أيوب',
  'فارس عباد',
  'أيمن سويد',
  'سعود الشريم',
];

const RECITER_FILENAME_HINTS: Array<{ patterns: string[]; name: string }> = [
  { patterns: ['الحصري', 'حصري', 'hossary', 'husary', 'hosary'], name: 'محمود خليل الحصري' },
  { patterns: ['المنشاوي', 'منشاوي', 'minshawi', 'menshawi'], name: 'محمد صديق المنشاوي' },
  { patterns: ['الدوسري', 'دوسري', 'dosari', 'dossari', 'yasser'], name: 'ياسر الدوسري' },
  { patterns: ['عبد الباسط', 'عبدالباسط', 'basit', 'abdulbasit'], name: 'عبد الباسط عبد الصمد' },
  { patterns: ['المعيقلي', 'معيقلي', 'muaiqly', 'maher'], name: 'ماهر المعيقلي' },
  { patterns: ['القطامي', 'قطامي', 'qatami', 'nasser'], name: 'ناصر القطامي' },
  { patterns: ['العفاسي', 'عفاسي', 'afasy', 'alafasy', 'mishary'], name: 'مشاري العفاسي' },
  { patterns: ['بليلة', 'balilah', 'baleela'], name: 'بندر بليلة' },
  { patterns: ['الجليل', 'جليل', 'jalil', 'jaleel'], name: 'خالد الجليل' },
  { patterns: ['علي جابر', 'jaber'], name: 'علي جابر' },
  { patterns: ['ايوب', 'أيوب', 'ayyub', 'ayyoub'], name: 'محمد أيوب' },
  { patterns: ['فارس عباد', 'abbad'], name: 'فارس عباد' },
  { patterns: ['الشريم', 'شريم', 'shuraim'], name: 'سعود الشريم' },
  { patterns: ['السديس', 'سديس', 'sudais'], name: 'عبد الرحمن السديس' },
  { patterns: ['إسلام صبحي', 'اسلام صبحي', 'islam sobhi'], name: 'إسلام صبحي' },
  { patterns: ['رعد الكردي', 'kurdi', 'raad'], name: 'رعد الكردي' },
];

const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv', 'mkv']);

export function detectMediaKindFromExt(extOrFilename: string): TilawaMediaKind {
  const clean = (extOrFilename || '').trim().toLowerCase();
  const ext = clean.includes('.') ? clean.split('.').pop() || '' : clean;
  return VIDEO_EXTENSIONS.has(ext) ? 'video' : 'audio';
}

export function buildTilawaStreamUrl(filePath: string): string {
  return `/api/files/stream?path=${encodeURIComponent(filePath || '')}`;
}

export function clampAyahRange(
  rawStart: number,
  rawEnd: number,
  maxAyah: number
): { ayahStart: number; ayahEnd: number } {
  const safeMax = Math.max(1, Math.floor(maxAyah || 1));
  const a = Number.isFinite(rawStart) ? Math.floor(rawStart) : 1;
  const b = Number.isFinite(rawEnd) ? Math.floor(rawEnd) : a;
  const clampedA = Math.min(safeMax, Math.max(1, a));
  const clampedB = Math.min(safeMax, Math.max(1, b));
  return clampedA <= clampedB
    ? { ayahStart: clampedA, ayahEnd: clampedB }
    : { ayahStart: clampedB, ayahEnd: clampedA };
}

export function formatTimeMMSS(rawSeconds: number): string {
  if (!Number.isFinite(rawSeconds) || rawSeconds < 0) return '0:00';
  const total = Math.floor(rawSeconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function parseTimeMMSS(raw: string): number | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }
  const parts = trimmed.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) {
    const [m, s] = nums;
    if (s >= 60) return null;
    return m * 60 + s;
  }
  const [h, m, s] = nums;
  if (m >= 60 || s >= 60) return null;
  return h * 3600 + m * 60 + s;
}

export function getEffectiveClipRangeSec(
  clip: Pick<TilawaClip, 'trimStartSec' | 'trimEndSec'>,
  mediaDurationSec?: number | null
): { startSec: number; endSec: number | null; trimmedDurationSec: number | null } {
  const rawStart =
    typeof clip.trimStartSec === 'number' && Number.isFinite(clip.trimStartSec) && clip.trimStartSec > 0
      ? clip.trimStartSec
      : 0;
  const rawEnd =
    typeof clip.trimEndSec === 'number' && Number.isFinite(clip.trimEndSec) && clip.trimEndSec > 0
      ? clip.trimEndSec
      : null;
  const validDur =
    typeof mediaDurationSec === 'number' && Number.isFinite(mediaDurationSec) && mediaDurationSec > 0
      ? mediaDurationSec
      : null;

  const startSec = validDur !== null ? Math.min(rawStart, Math.max(0, validDur - 0.1)) : rawStart;
  let endSec: number | null = rawEnd;
  if (endSec !== null) {
    if (validDur !== null) endSec = Math.min(endSec, validDur);
    if (endSec <= startSec + 0.1) endSec = null;
  }
  const effectiveEnd = endSec ?? validDur;
  const trimmedDurationSec =
    effectiveEnd !== null ? Math.max(0, effectiveEnd - startSec) : null;
  return { startSec, endSec, trimmedDurationSec };
}

export function pickColorForReciter(
  reciter: string,
  existingClips: readonly TilawaClip[] = []
): TilawaClipColor {
  const norm = reciter.trim();
  if (norm) {
    const matched = existingClips.find((c) => c.reciter.trim() === norm);
    if (matched) return matched.color;
  }
  let hash = 0;
  for (let i = 0; i < norm.length; i++) {
    hash = (hash * 31 + norm.charCodeAt(i)) >>> 0;
  }
  return TILAWA_COLOR_ORDER[hash % TILAWA_COLOR_ORDER.length];
}

export function inferReciterFromFilename(filename: string): string {
  const lower = (filename || '').toLowerCase();
  for (const entry of RECITER_FILENAME_HINTS) {
    if (entry.patterns.some((p) => lower.includes(p.toLowerCase()))) {
      return entry.name;
    }
  }
  return '';
}

export function inferAyahRangeFromFilename(
  filename: string,
  maxAyah: number
): { ayahStart: number; ayahEnd: number } | null {
  const base = (filename || '').replace(/\.[^.]+$/, '');
  const rangeMatch = base.match(/(?:^|[^\d])(\d{1,3})\s*[-_–—]\s*(\d{1,3})(?:[^\d]|$)/);
  if (!rangeMatch) return null;
  const a = Number(rangeMatch[1]);
  const b = Number(rangeMatch[2]);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < 1 || b < 1) return null;
  if (Math.max(a, b) > maxAyah) return null;
  return clampAyahRange(a, b, maxAyah);
}

export function inferSurahNumberFromFilename(
  filename: string,
  surahs: readonly QuranSurahMeta[]
): number | null {
  const lower = (filename || '').toLowerCase();
  for (const s of surahs) {
    const plain = (s.namePlain || s.name).trim().toLowerCase();
    if (plain.length >= 2 && (lower.includes(plain) || lower.includes(s.name.toLowerCase()))) {
      return s.number;
    }
  }
  const numMatch = filename.match(/^0*(\d{1,3})[\s._-]/);
  if (numMatch) {
    const n = Number(numMatch[1]);
    if (n >= 1 && n <= 114) return n;
  }
  return null;
}

export interface TilawaTrackPlacement {
  clip: TilawaClip;
  trackIndex: TilawaTrackIndex;
  startPct: number;
  widthPct: number;
}

/**
 * Picks the first free standard Audacity-style track where `[ayahStart..ayahEnd]` does not collide
 * with existing clips on the same Surah. Honors `preferredTrack` first if free.
 * Never auto-places ordinary reciter clips onto the dedicated `self_voice` track unless explicitly requested.
 */
export function pickBestTrackForRange(
  surahClips: readonly TilawaClip[],
  ayahStart: number,
  ayahEnd: number,
  preferredTrack?: TilawaTrackIndex,
  excludeClipId?: string,
  tracks: readonly TilawaTrackDef[] = DEFAULT_TILAWA_TRACKS
): TilawaTrackIndex {
  const ordered = tracks.length > 0 ? tracks : DEFAULT_TILAWA_TRACKS;
  const standardIndices = ordered
    .filter((t) => t.purpose !== 'self_voice')
    .map((t) => t.index);
  const allIndices = ordered.map((t) => t.index);
  const pool = standardIndices.length > 0 ? standardIndices : allIndices;

  const candidates: TilawaTrackIndex[] =
    preferredTrack !== undefined
      ? [preferredTrack, ...pool.filter((t) => t !== preferredTrack)]
      : pool;

  for (const track of candidates) {
    const collides = surahClips.some(
      (c) =>
        c.id !== excludeClipId &&
        (c.trackIndex ?? 0) === track &&
        c.ayahStart <= ayahEnd &&
        c.ayahEnd >= ayahStart
    );
    if (!collides) return track;
  }
  return preferredTrack ?? pool[0] ?? 0;
}

/**
 * Computes placements for any dynamic list of Tilawa tracks (infinite tracks supported!).
 */
export function computeDynamicTracksTimeline(
  clips: readonly TilawaClip[],
  totalAyat: number,
  tracks: readonly TilawaTrackDef[] = DEFAULT_TILAWA_TRACKS
): Record<number, TilawaTrackPlacement[]> {
  const safeTotal = Math.max(1, Math.floor(totalAyat || 1));
  const map: Record<number, TilawaTrackPlacement[]> = {};
  for (const tr of tracks) {
    map[tr.index] = [];
  }

  const sorted = [...clips].sort((a, b) =>
    a.ayahStart !== b.ayahStart ? a.ayahStart - b.ayahStart : a.ayahEnd - b.ayahEnd
  );

  for (const clip of sorted) {
    const tIdx =
      typeof clip.trackIndex === 'number' && Number.isInteger(clip.trackIndex) && clip.trackIndex >= 0
        ? clip.trackIndex
        : 0;
    if (!map[tIdx]) map[tIdx] = [];
    const { ayahStart, ayahEnd } = clampAyahRange(clip.ayahStart, clip.ayahEnd, safeTotal);
    const startPct = ((ayahStart - 1) / safeTotal) * 100;
    const rawWidthPct = ((ayahEnd - ayahStart + 1) / safeTotal) * 100;
    const widthPct = Math.max(0.5, Math.min(100 - startPct, rawWidthPct));

    map[tIdx].push({
      clip,
      trackIndex: tIdx,
      startPct,
      widthPct,
    });
  }

  return map;
}

/**
 * Backwards-compatible wrapper returning placements for tracks 0, 1, 2.
 */
export function computeThreeTrackTimeline(
  clips: readonly TilawaClip[],
  totalAyat: number
): [TilawaTrackPlacement[], TilawaTrackPlacement[], TilawaTrackPlacement[]] {
  const map = computeDynamicTracksTimeline(clips, totalAyat, DEFAULT_TILAWA_TRACKS);
  return [map[0] || [], map[1] || [], map[2] || []];
}

/**
 * Generates clean non-overlapping Ayah ruler tick numbers adaptive to zoom level (`1x..8x`).
 */
export function computeTimelineRulerTicks(totalAyat: number, zoomScale: number): number[] {
  const safeTotal = Math.max(1, Math.floor(totalAyat || 1));
  const safeZoom = Math.max(1, Number.isFinite(zoomScale) ? zoomScale : 1);
  if (safeTotal <= 12) {
    return Array.from({ length: safeTotal }, (_, i) => i + 1);
  }
  const visibleAyat = safeTotal / safeZoom;
  // Aim for roughly ~6–12 clean milestone labels visible per viewport width
  const rawStep = visibleAyat / 7;
  const niceSteps = [1, 2, 5, 10, 15, 20, 25, 30, 50, 75, 100];
  const step = niceSteps.find((s) => s >= rawStep) || 100;

  if (safeZoom <= 1.1 && safeTotal > 40) {
    const q1 = Math.max(2, Math.round(safeTotal * 0.25));
    const q2 = Math.max(q1 + 1, Math.round(safeTotal * 0.5));
    const q3 = Math.max(q2 + 1, Math.round(safeTotal * 0.75));
    return Array.from(new Set([1, q1, q2, q3, safeTotal]));
  }

  const ticks = new Set<number>([1, safeTotal]);
  for (let a = step; a < safeTotal; a += step) {
    if (a > 1 && safeTotal - a >= Math.max(2, Math.floor(step * 0.35))) {
      ticks.add(a);
    }
  }
  return Array.from(ticks).sort((a, b) => a - b);
}

export interface TilawaTimelineLaneItem {
  clip: TilawaClip;
  lane: number;
  startPct: number;
  widthPct: number;
}

/**
 * Packs clips for a Surah along `[1..totalAyat]` into non-overlapping visual lanes.
 * Clips are sorted by ayahStart ASC, then wider span first, ensuring deterministic stacking.
 */
export function computeSurahTimelineLanes(
  clips: readonly TilawaClip[],
  totalAyat: number
): { laneCount: number; items: TilawaTimelineLaneItem[] } {
  const safeTotal = Math.max(1, Math.floor(totalAyat || 1));
  const sorted = [...clips].sort((a, b) => {
    if (a.ayahStart !== b.ayahStart) return a.ayahStart - b.ayahStart;
    return b.ayahEnd - b.ayahStart - (a.ayahEnd - a.ayahStart);
  });

  const laneLastEnd: number[] = [];
  const items: TilawaTimelineLaneItem[] = [];

  for (const clip of sorted) {
    const { ayahStart, ayahEnd } = clampAyahRange(clip.ayahStart, clip.ayahEnd, safeTotal);
    let assignedLane = laneLastEnd.findIndex((lastEnd) => lastEnd < ayahStart);
    if (assignedLane === -1) {
      assignedLane = laneLastEnd.length;
      laneLastEnd.push(ayahEnd);
    } else {
      laneLastEnd[assignedLane] = ayahEnd;
    }

    const startPct = ((ayahStart - 1) / safeTotal) * 100;
    const rawWidthPct = ((ayahEnd - ayahStart + 1) / safeTotal) * 100;
    const widthPct = Math.max(2.2, Math.min(100 - startPct, rawWidthPct));

    items.push({
      clip,
      lane: assignedLane,
      startPct,
      widthPct,
    });
  }

  return {
    laneCount: Math.max(1, laneLastEnd.length),
    items,
  };
}

export interface TilawaCoverageStats {
  coveredAyatCount: number;
  totalAyat: number;
  coveragePct: number;
  clipCount: number;
  reciters: string[];
  gaps: Array<{ start: number; end: number }>;
}

/**
 * Calculates unique Ayat coverage, distinct reciters, and uncovered contiguous Ayah gaps.
 */
export function computeSurahCoverageStats(
  clips: readonly TilawaClip[],
  totalAyat: number
): TilawaCoverageStats {
  const safeTotal = Math.max(1, Math.floor(totalAyat || 1));
  const covered = new Uint8Array(safeTotal + 1);
  const reciterSet = new Set<string>();

  for (const clip of clips) {
    const { ayahStart, ayahEnd } = clampAyahRange(clip.ayahStart, clip.ayahEnd, safeTotal);
    for (let i = ayahStart; i <= ayahEnd; i++) {
      covered[i] = 1;
    }
    const r = clip.reciter.trim();
    if (r) reciterSet.add(r);
  }

  let coveredAyatCount = 0;
  const gaps: Array<{ start: number; end: number }> = [];
  let gapStart: number | null = null;

  for (let i = 1; i <= safeTotal; i++) {
    if (covered[i] === 1) {
      coveredAyatCount++;
      if (gapStart !== null) {
        gaps.push({ start: gapStart, end: i - 1 });
        gapStart = null;
      }
    } else if (gapStart === null) {
      gapStart = i;
    }
  }
  if (gapStart !== null) {
    gaps.push({ start: gapStart, end: safeTotal });
  }

  return {
    coveredAyatCount,
    totalAyat: safeTotal,
    coveragePct: Math.round((coveredAyatCount / safeTotal) * 100),
    clipCount: clips.length,
    reciters: Array.from(reciterSet),
    gaps,
  };
}

export interface QueueStepResolution {
  action: 'replay-same' | 'advance' | 'stop';
  nextIndex: number;
  nextIteration: number;
}

/**
 * Pure transition logic when a clip reaches `trimEndSec` or `ended`:
 * - Repeat the same clip up to `repeatEach` times (0 = infinite single-clip loop), OR
 * - Advance seamlessly to the next clip in the joined queue, OR
 * - Loop back to index 0 if `loopQueue` is enabled, otherwise stop.
 */
export function getNextQueueStep(
  queueLength: number,
  currentIndex: number,
  repeatEach: number,
  currentIteration: number,
  loopQueue: boolean
): QueueStepResolution {
  if (queueLength <= 0 || currentIndex < 0 || currentIndex >= queueLength) {
    return { action: 'stop', nextIndex: -1, nextIteration: 1 };
  }
  if (repeatEach === 0 || currentIteration < repeatEach) {
    return {
      action: 'replay-same',
      nextIndex: currentIndex,
      nextIteration: repeatEach === 0 ? 1 : currentIteration + 1,
    };
  }
  if (currentIndex + 1 < queueLength) {
    return {
      action: 'advance',
      nextIndex: currentIndex + 1,
      nextIteration: 1,
    };
  }
  if (loopQueue) {
    return {
      action: 'advance',
      nextIndex: 0,
      nextIteration: 1,
    };
  }
  return {
    action: 'stop',
    nextIndex: currentIndex,
    nextIteration: 1,
  };
}

export function sanitizeTilawaStore(raw: unknown): TilawaStoreData {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const validColors = new Set<string>(TILAWA_COLOR_ORDER);
  const validStatuses = new Set<string>(['saved', 'memorizing', 'review', 'mastered']);
  const validSurahStatuses = new Set<string>(['not_started', 'in_progress', 'memorized']);
  const now = new Date().toISOString();

  const clips: TilawaClip[] = [];
  const seenClipIds = new Set<string>();
  if (Array.isArray(src.clips)) {
    for (const item of src.clips) {
      if (!item || typeof item !== 'object') continue;
      const c = item as Record<string, unknown>;
      const id = typeof c.id === 'string' && c.id.trim() ? c.id.trim() : '';
      const filePath = typeof c.filePath === 'string' && c.filePath.trim() ? c.filePath.trim() : '';
      const surahNumber =
        typeof c.surahNumber === 'number' && Number.isFinite(c.surahNumber)
          ? Math.min(114, Math.max(1, Math.floor(c.surahNumber)))
          : 1;
      if (!id || !filePath || seenClipIds.has(id)) continue;
      seenClipIds.add(id);

      const ayahStartRaw = typeof c.ayahStart === 'number' ? c.ayahStart : 1;
      const ayahEndRaw = typeof c.ayahEnd === 'number' ? c.ayahEnd : ayahStartRaw;
      const { ayahStart, ayahEnd } = clampAyahRange(ayahStartRaw, ayahEndRaw, 286);

      const fileName =
        typeof c.fileName === 'string' && c.fileName.trim()
          ? c.fileName.trim()
          : filePath.split(/[\\/]/).pop() || 'clip';
      const extension =
        typeof c.extension === 'string' && c.extension.trim()
          ? c.extension.trim().toLowerCase()
          : (fileName.split('.').pop() || '').toLowerCase();
      const mediaKind: TilawaMediaKind =
        c.mediaKind === 'video' || c.mediaKind === 'audio'
          ? c.mediaKind
          : detectMediaKindFromExt(extension || fileName);

      const trimStartSec =
        typeof c.trimStartSec === 'number' && Number.isFinite(c.trimStartSec) && c.trimStartSec >= 0
          ? c.trimStartSec
          : null;
      const trimEndSec =
        typeof c.trimEndSec === 'number' && Number.isFinite(c.trimEndSec) && c.trimEndSec > 0
          ? c.trimEndSec
          : null;

      const rawTrack =
        typeof c.trackIndex === 'number' && Number.isInteger(c.trackIndex) && c.trackIndex >= 0
          ? Math.min(999, c.trackIndex)
          : 0;

      clips.push({
        id,
        surahNumber,
        ayahStart,
        ayahEnd,
        trackIndex: rawTrack as TilawaTrackIndex,
        reciter: typeof c.reciter === 'string' ? c.reciter.trim() : '',
        title: typeof c.title === 'string' ? c.title.trim() : '',
        filePath,
        fileName,
        extension,
        mediaKind,
        fileSize:
          typeof c.fileSize === 'number' && Number.isFinite(c.fileSize) && c.fileSize >= 0
            ? c.fileSize
            : undefined,
        trimStartSec,
        trimEndSec: trimEndSec !== null && (trimStartSec ?? 0) < trimEndSec ? trimEndSec : null,
        durationSec:
          typeof c.durationSec === 'number' && Number.isFinite(c.durationSec) && c.durationSec > 0
            ? c.durationSec
            : null,
        color:
          typeof c.color === 'string' && validColors.has(c.color)
            ? (c.color as TilawaClipColor)
            : 'emerald',
        hifzStatus:
          typeof c.hifzStatus === 'string' && validStatuses.has(c.hifzStatus)
            ? (c.hifzStatus as TilawaHifzStatus)
            : 'saved',
        ...(normalizeRecitationStyle(c.recitationStyle)
          ? { recitationStyle: normalizeRecitationStyle(c.recitationStyle) }
          : {}),
        playCount:
          typeof c.playCount === 'number' && Number.isFinite(c.playCount) && c.playCount >= 0
            ? Math.floor(c.playCount)
            : 0,
        note: typeof c.note === 'string' ? c.note : '',
        tags: Array.isArray(c.tags)
          ? c.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          : [],
        ...(c.isArchived === true ? { isArchived: true } : {}),
        ...(typeof c.archivedAt === 'string' && c.archivedAt ? { archivedAt: c.archivedAt } : {}),
        createdAt: typeof c.createdAt === 'string' && c.createdAt ? c.createdAt : now,
        updatedAt: typeof c.updatedAt === 'string' && c.updatedAt ? c.updatedAt : now,
      });
    }
  }

  const presets: TilawaStitchPreset[] = [];
  if (Array.isArray(src.presets)) {
    for (const p of src.presets) {
      if (!p || typeof p !== 'object') continue;
      const obj = p as Record<string, unknown>;
      const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
      const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : '';
      if (!id || !name) continue;
      const clipIds = Array.isArray(obj.clipIds)
        ? obj.clipIds.filter((cid): cid is string => typeof cid === 'string' && seenClipIds.has(cid))
        : [];
      if (clipIds.length === 0) continue;
      const rawRepeats: Record<string, number> = {};
      if (obj.clipRepeats && typeof obj.clipRepeats === 'object' && !Array.isArray(obj.clipRepeats)) {
        for (const [cid, repVal] of Object.entries(obj.clipRepeats as Record<string, unknown>)) {
          if (seenClipIds.has(cid) && typeof repVal === 'number' && Number.isFinite(repVal)) {
            rawRepeats[cid] = Math.min(20, Math.max(1, Math.floor(repVal)));
          }
        }
      }
      presets.push({
        id,
        name,
        surahNumber:
          typeof obj.surahNumber === 'number' && obj.surahNumber >= 1 && obj.surahNumber <= 114
            ? Math.floor(obj.surahNumber)
            : null,
        clipIds,
        ...(Object.keys(rawRepeats).length > 0 ? { clipRepeats: rawRepeats } : {}),
        ...(typeof obj.loopChain === 'boolean' ? { loopChain: obj.loopChain } : {}),
        createdAt: typeof obj.createdAt === 'string' && obj.createdAt ? obj.createdAt : now,
        updatedAt: typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : now,
      });
    }
  }

  const surahMeta: Record<number, TilawaSurahPref> = {};
  if (src.surahMeta && typeof src.surahMeta === 'object' && !Array.isArray(src.surahMeta)) {
    for (const [k, val] of Object.entries(src.surahMeta)) {
      const sNum = Number(k);
      if (!Number.isInteger(sNum) || sNum < 1 || sNum > 114 || !val || typeof val !== 'object') continue;
      const v = val as Record<string, unknown>;
      const status =
        typeof v.hifzStatus === 'string' && validSurahStatuses.has(v.hifzStatus)
          ? (v.hifzStatus as TilawaSurahHifzStatus)
          : 'not_started';
      surahMeta[sNum] = {
        hifzStatus: status,
        ...(typeof v.lastPlayedAt === 'string' && v.lastPlayedAt
          ? { lastPlayedAt: v.lastPlayedAt }
          : {}),
      };
    }
  }

  const recentReciters = Array.isArray(src.recentReciters)
    ? Array.from(
        new Set(
          src.recentReciters
            .filter((r): r is string => typeof r === 'string')
            .map((r) => r.trim())
            .filter(Boolean)
        )
      ).slice(0, 20)
    : [];

  const activeSurahNumber =
    typeof src.activeSurahNumber === 'number' &&
    src.activeSurahNumber >= 1 &&
    src.activeSurahNumber <= 114
      ? Math.floor(src.activeSurahNumber)
      : undefined;

  const tracks = ensureTilawaTracks(src.tracks, clips);

  return {
    version: 1,
    clips,
    presets,
    surahMeta,
    recentReciters,
    tracks,
    ...(activeSurahNumber ? { activeSurahNumber } : {}),
  };
}

export interface TilawaCloudSyncLedgerEntry {
  serverSha256: string;
  filePath: string;
  fileSize: number;
  trimStartSec?: number | null;
  trimEndSec?: number | null;
  uploadedAt?: string;
}

export interface TilawaCloudItemComparable {
  id: string;
  surahNumber: number;
  ayahStart: number;
  ayahEnd: number;
  isFullSurah?: boolean;
  reciter: string;
  title?: string;
  note?: string;
  trackIndex?: number;
  hifzStatus?: string;
  recitationStyle?: string;
  sizeBytes: number;
  sha256: string;
}

export type TilawaClipSyncStatus = 'new' | 'needs_update' | 'up_to_date';

export interface TilawaClipSyncEvaluation {
  status: TilawaClipSyncStatus;
  reasons: string[];
}

function normOptNum(v: number | null | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/**
 * Compares a local TilawaClip against its live QAudio server entry + local sync ledger
 * so "تحديث" / "تحديث الكل" only fires when metadata or audio actually changed.
 */
export function evaluateClipCloudSyncStatus(
  clip: TilawaClip,
  serverItem: TilawaCloudItemComparable | undefined,
  ledgerEntry?: TilawaCloudSyncLedgerEntry,
  surahAyahCount?: number
): TilawaClipSyncEvaluation {
  if (!serverItem) {
    return { status: 'new', reasons: ['غير مرفوع بعد'] };
  }

  const reasons: string[] = [];

  if (Number(clip.surahNumber) !== Number(serverItem.surahNumber)) {
    reasons.push('تغيّرت السورة');
  }
  if (
    Number(clip.ayahStart) !== Number(serverItem.ayahStart) ||
    Number(clip.ayahEnd) !== Number(serverItem.ayahEnd)
  ) {
    reasons.push('تغيّر نطاق الآيات');
  }
  if (surahAyahCount && surahAyahCount > 0) {
    const localFull = clip.ayahStart <= 1 && clip.ayahEnd >= surahAyahCount;
    if (localFull !== Boolean(serverItem.isFullSurah)) {
      reasons.push('تغيّر وصف السورة الكاملة');
    }
  }
  if ((clip.reciter || '').trim() !== (serverItem.reciter || '').trim()) {
    reasons.push('تغيّر اسم القارئ');
  }
  if ((clip.title || '').trim() !== (serverItem.title || '').trim()) {
    reasons.push('تغيّر العنوان');
  }
  if ((clip.note || '').trim() !== (serverItem.note || '').trim()) {
    reasons.push('تغيّرت الملاحظة');
  }
  if (
    normalizeRecitationStyle(clip.recitationStyle) !==
    normalizeRecitationStyle(serverItem.recitationStyle)
  ) {
    reasons.push('تغيّر نوع التلاوة (مرتل/مجود/ذهبية)');
  }
  if ((clip.hifzStatus || 'memorizing') !== (serverItem.hifzStatus || 'memorizing')) {
    reasons.push('تغيّرت حالة الحفظ');
  }
  if (Number(clip.trackIndex ?? 0) !== Number(serverItem.trackIndex ?? 0)) {
    reasons.push('تغيّر المسار');
  }

  if (ledgerEntry) {
    if (ledgerEntry.serverSha256 && serverItem.sha256 && ledgerEntry.serverSha256 !== serverItem.sha256) {
      reasons.push('نسخة السيرفر تغيّرت');
    } else if (
      ledgerEntry.filePath !== clip.filePath ||
      (clip.fileSize && ledgerEntry.fileSize && Number(ledgerEntry.fileSize) !== Number(clip.fileSize)) ||
      Math.abs(normOptNum(ledgerEntry.trimStartSec) - normOptNum(clip.trimStartSec)) > 0.05 ||
      Math.abs(normOptNum(ledgerEntry.trimEndSec) - normOptNum(clip.trimEndSec)) > 0.1
    ) {
      reasons.push('تغيّر الملف أو القص');
    }
  } else {
    // Fallback before ledger entry exists: compare byte size for untrimmed opus clips
    const hasTrim =
      normOptNum(clip.trimStartSec) > 0.05 || normOptNum(clip.trimEndSec) > 0.1;
    if (hasTrim) {
      reasons.push('يحتوي قصاً لم يُؤكَّد رفعه');
    } else if (
      clip.extension?.toLowerCase() === 'opus' &&
      clip.fileSize &&
      serverItem.sizeBytes &&
      Number(clip.fileSize) !== Number(serverItem.sizeBytes)
    ) {
      reasons.push('حجم الملف المحلي يختلف عن السيرفر');
    }
  }

  if (reasons.length > 0) {
    return { status: 'needs_update', reasons };
  }
  return { status: 'up_to_date', reasons: [] };
}

export interface TilawaTimeRange {
  startSec: number;
  endSec: number;
}

export interface TilawaSilencePreset {
  id: 'minshawi_gentle' | 'natural' | 'tight' | 'ultra_gentle';
  label: string;
  description: string;
  noiseDb: number;
  minDurationSec: number;
  keepPauseSec: number;
  fadeEdgeMs: number;
}

export const TILAWA_SILENCE_PRESETS: readonly TilawaSilencePreset[] = [
  {
    id: 'minshawi_gentle',
    label: 'المنشاوي / مجود (لطيف)',
    description: 'يختصر السكتات الطويلة جداً ويُبقي نفَساً طبيعياً 0.8ث مع دمج ناعم.',
    noiseDb: -40,
    minDurationSec: 1.8,
    keepPauseSec: 0.8,
    fadeEdgeMs: 55,
  },
  {
    id: 'ultra_gentle',
    label: 'ناعم للغاية',
    description: 'لا يقص إلا الوقفات الطويلة فوق 2.5ث مع إبقاء 1.1ث راحة طبيعية.',
    noiseDb: -44,
    minDurationSec: 2.5,
    keepPauseSec: 1.1,
    fadeEdgeMs: 70,
  },
  {
    id: 'natural',
    label: 'طبيعي متوازن',
    description: 'مناسب لمعظم التلاوات المرتلة والمجودة مع سكتة مريحة 0.6ث.',
    noiseDb: -38,
    minDurationSec: 1.4,
    keepPauseSec: 0.6,
    fadeEdgeMs: 45,
  },
  {
    id: 'tight',
    label: 'مضغوط للمراجعة',
    description: 'أقصر وقف ممكن للحفظ والمراجعة السريعة دون قطع الحروف.',
    noiseDb: -34,
    minDurationSec: 1.0,
    keepPauseSec: 0.35,
    fadeEdgeMs: 35,
  },
] as const;

/** Formats seconds as `m:ss.d` for surgical audio editing & cutting. */
export function formatTimeDetailed(sec: number | null | undefined): string {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return '0:00.0';
  const totalTenths = Math.round(sec * 10);
  const tenths = totalTenths % 10;
  const totalSecs = Math.floor(totalTenths / 10);
  const secs = totalSecs % 60;
  const mins = Math.floor(totalSecs / 60);
  return `${mins}:${String(secs).padStart(2, '0')}.${tenths}`;
}

/** Merges overlapping or adjacent cut ranges inside `[0, totalDurationSec]`. */
export function mergeAudioCutRanges(
  ranges: ReadonlyArray<TilawaTimeRange>,
  totalDurationSec: number
): TilawaTimeRange[] {
  const maxDur = Number.isFinite(totalDurationSec) && totalDurationSec > 0 ? totalDurationSec : Infinity;
  const cleaned = ranges
    .filter((r) => Number.isFinite(r.startSec) && Number.isFinite(r.endSec))
    .map((r) => {
      const s = Math.max(0, Math.min(maxDur, r.startSec));
      const e = Math.max(0, Math.min(maxDur, r.endSec));
      return s <= e ? { startSec: s, endSec: e } : { startSec: e, endSec: s };
    })
    .filter((r) => r.endSec - r.startSec >= 0.04)
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);

  const merged: TilawaTimeRange[] = [];
  for (const r of cleaned) {
    const last = merged[merged.length - 1];
    if (last && r.startSec <= last.endSec + 0.03) {
      last.endSec = Math.max(last.endSec, r.endSec);
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

export function computeKeptDurationSec(
  totalDurationSec: number,
  cutRanges: ReadonlyArray<TilawaTimeRange>
): number {
  if (!Number.isFinite(totalDurationSec) || totalDurationSec <= 0) return 0;
  const merged = mergeAudioCutRanges(cutRanges, totalDurationSec);
  const cutTotal = merged.reduce((sum, r) => sum + (r.endSec - r.startSec), 0);
  return Math.max(0, totalDurationSec - cutTotal);
}

/** Returns the target seek time when live skip-cut preview hits an active cut zone. */
export function findSkipTargetInCuts(
  currentTimeSec: number,
  mergedCuts: ReadonlyArray<TilawaTimeRange>
): number | null {
  for (const r of mergedCuts) {
    if (currentTimeSec >= r.startSec && currentTimeSec < r.endSec - 0.03) {
      return r.endSec;
    }
  }
  return null;
}

/** Builds the local backend URL for instant streaming preview BEFORE downloading. */
export function buildTilawaPreviewUrl(params: {
  reciterId: string;
  surahNumber: number;
  ayahStart: number;
  ayahEnd: number;
}): string {
  const qs = new URLSearchParams({
    reciterId: params.reciterId,
    surah: String(params.surahNumber),
    ayahStart: String(params.ayahStart),
    ayahEnd: String(params.ayahEnd),
  });
  return `/api/tilawa/preview-ayah-range?${qs.toString()}`;
}
