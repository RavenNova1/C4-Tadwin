export type MiscSubTab = 'calendar' | 'scratchpad' | 'drawing' | 'settings';
export type MiscEventColor = 'amber' | 'emerald' | 'sky' | 'indigo' | 'rose' | 'violet' | 'stone';
export type MiscDrawingTool =
  | 'select'
  | 'pen'
  | 'highlighter'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'diamond'
  | 'text'
  | 'eraser'
  | 'laser';
export type MiscDrawingBg = 'dots' | 'warm' | 'white' | 'grid' | 'ruled' | 'dark';

export interface MiscDrawingElement {
  id: string;
  type: 'pen' | 'highlighter' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'diamond' | 'text' | 'image';
  color: string;
  fillColor?: string;
  strokeWidth: number;
  opacity?: number;
  dashed?: boolean;
  tapered?: boolean;
  /** Flat [x0, y0, x1, y1, ...] rounded to 1 decimal place for compact Zstd storage */
  points?: number[];
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  text?: string;
  fontSize?: number;
  src?: string;
}

export interface MiscDrawingBoard {
  id: string;
  title: string;
  bg: MiscDrawingBg;
  isPinned: boolean;
  color: MiscEventColor;
  elements: MiscDrawingElement[];
  createdAt: string;
  updatedAt: string;
}
export type MiscEventRecurrence =
  | 'once'
  | 'weekly'
  | 'monthly_gregorian'
  | 'yearly_gregorian'
  | 'monthly_hijri'
  | 'yearly_hijri';

export interface MiscCategoryDef {
  id: string;
  label: string;
  emoji: string;
  color: MiscEventColor;
}

export interface MiscCalendarEvent {
  id: string;
  date: string; // Gregorian ISO YYYY-MM-DD anchor date
  title: string;
  note?: string;
  time?: string; // Optional HH:mm
  categoryId: string;
  color: MiscEventColor;
  recurrence: MiscEventRecurrence;
  pinCountdown: boolean;
  highlightCell: boolean;
  isStarred: boolean;
  isDone: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ScratchpadCheckItem {
  id: string;
  text: string;
  done: boolean;
}

export interface MiscScratchpadNote {
  id: string;
  title: string;
  mode: 'text' | 'checklist';
  content: string;
  doc?: Record<string, any>;
  checklist: ScratchpadCheckItem[];
  isPinned: boolean;
  color: MiscEventColor;
  createdAt: string;
  updatedAt: string;
}

export interface MiscSettings {
  settingsSchemaVersion?: number;
  // 1. Calendar Core & Hijri Calibration
  defaultSubTab: 'calendar' | 'scratchpad' | 'drawing';
  weekStartsOn: 'saturday' | 'sunday' | 'monday';
  primaryCalendarSystem: 'gregorian' | 'hijri';
  showSecondaryCalendarDate: boolean;
  hijriCellDisplayMode: 'smart' | 'compact' | 'full';
  calendarNavDirection: 'left_forward' | 'right_forward';
  hijriOffsetDays: -2 | -1 | 0 | 1 | 2;
  calendarNumeralStyle: 'western' | 'arabic';
  calendarDensity: 'compact' | 'comfortable' | 'spacious';
  showWeekNumbers: boolean;
  dimPastDays: boolean;
  highlightWeekends: boolean;
  defaultCalendarView: 'month' | 'week' | 'year' | 'agenda';

  // 2. Islamic & Built-in Events Overlay
  showMajorIslamicHolidays: boolean;
  showWhiteFastingDays: boolean;
  showMonThuFasting: boolean;
  autoCountdownRamadan: boolean;
  maxEventsPerCell: 2 | 3 | 4 | 6;

  // 3. Countdowns & Event Creation Defaults
  showCountdownStrip: boolean;
  countdownSortBy: 'nearest' | 'pinned_first';
  defaultEventCategory: string;
  defaultEventHighlightCell: boolean;
  confirmBeforeDeleteEvent: boolean;

  // 4. Scratchpad Typography, Theme & Behavior
  scratchpadFontFamily: 'Cairo' | 'Amiri' | 'Tajawal' | 'Segoe UI' | 'monospace';
  scratchpadFontSize: number; // 12 to 28
  scratchpadLineHeight: number; // 1.3 to 2.2
  scratchpadDirection: 'auto' | 'rtl' | 'ltr';
  scratchpadPaperTheme: 'warm' | 'white' | 'ruled' | 'dark';
  scratchpadShowLineNumbers: boolean;
  scratchpadWordWrap: boolean;
  scratchpadSpellcheck: boolean;
  scratchpadShowStatsBar: boolean;
  scratchpadDetectLinksPanel: boolean;
  scratchpadDefaultMode: 'text' | 'checklist';

  // 5. Drawing Board Defaults
  drawingDefaultBg: MiscDrawingBg;
  drawingDefaultStrokeWidth: number;
}

export interface MiscStoreData {
  version: 1;
  events: MiscCalendarEvent[];
  categories: MiscCategoryDef[];
  pads: MiscScratchpadNote[];
  activePadId?: string;
  drawings: MiscDrawingBoard[];
  activeDrawingId?: string;
  settings: MiscSettings;
  /** Persistent `${eventId}@${occurrenceIso}` keys silenced via "Thank you" / "شكراً" */
  acknowledgedReminders?: string[];
  /** One-time guard so trial yesterday/today/tomorrow events are seeded only once */
  reminderTrialSeeded?: boolean;
}

export const MISC_CACHE_KEY = 'aljami_misc_cache_v2';
export const MISC_STORE_UPDATED_EVENT = 'aljami:misc-store-updated';

export type DueReminderBucket = 'yesterday' | 'today' | 'tomorrow';

export interface DueCalendarReminder {
  key: string;
  event: MiscCalendarEvent;
  occurrenceIso: string;
  bucket: DueReminderBucket;
}

export const DEFAULT_MISC_CATEGORIES: readonly MiscCategoryDef[] = [
  { id: 'games', label: 'ألعاب وإصدارات', emoji: '🎮', color: 'indigo' },
  { id: 'islamic', label: 'مناسبات إسلامية', emoji: '🌙', color: 'emerald' },
  { id: 'study', label: 'دراسة وحفظ', emoji: '📚', color: 'amber' },
  { id: 'work', label: 'برمجة وعمل', emoji: '💻', color: 'sky' },
  { id: 'personal', label: 'شخصي ومواعيد', emoji: '📌', color: 'rose' },
  { id: 'note', label: 'تذكير عام', emoji: '📝', color: 'stone' },
] as const;

export const DEFAULT_MISC_SETTINGS: MiscSettings = {
  settingsSchemaVersion: 2,
  defaultSubTab: 'calendar',
  weekStartsOn: 'saturday',
  primaryCalendarSystem: 'gregorian',
  showSecondaryCalendarDate: true,
  hijriCellDisplayMode: 'smart',
  calendarNavDirection: 'right_forward',
  hijriOffsetDays: 0,
  calendarNumeralStyle: 'western',
  calendarDensity: 'comfortable',
  showWeekNumbers: false,
  dimPastDays: true,
  highlightWeekends: true,
  defaultCalendarView: 'month',
  showMajorIslamicHolidays: true,
  showWhiteFastingDays: true,
  showMonThuFasting: false,
  autoCountdownRamadan: true,
  maxEventsPerCell: 3,
  showCountdownStrip: true,
  countdownSortBy: 'nearest',
  defaultEventCategory: 'games',
  defaultEventHighlightCell: true,
  confirmBeforeDeleteEvent: true,
  scratchpadFontFamily: 'Cairo',
  scratchpadFontSize: 15,
  scratchpadLineHeight: 1.7,
  scratchpadDirection: 'auto',
  scratchpadPaperTheme: 'warm',
  scratchpadShowLineNumbers: false,
  scratchpadWordWrap: true,
  scratchpadSpellcheck: false,
  scratchpadShowStatsBar: true,
  scratchpadDetectLinksPanel: true,
  scratchpadDefaultMode: 'text',
  drawingDefaultBg: 'dots',
  drawingDefaultStrokeWidth: 3,
};

export const MISC_COLOR_STYLES: Record<
  MiscEventColor,
  {
    label: string;
    dot: string;
    pill: string;
    cellTint: string;
    borderLeft: string;
  }
> = {
  amber: {
    label: 'ذهبي',
    dot: 'bg-amber-500',
    pill: 'bg-amber-50 border-amber-300 text-amber-900',
    cellTint: 'bg-amber-50/75',
    borderLeft: 'border-r-amber-500',
  },
  emerald: {
    label: 'زمردي',
    dot: 'bg-emerald-600',
    pill: 'bg-emerald-50 border-emerald-300 text-emerald-900',
    cellTint: 'bg-emerald-50/75',
    borderLeft: 'border-r-emerald-600',
  },
  sky: {
    label: 'سماوي',
    dot: 'bg-sky-600',
    pill: 'bg-sky-50 border-sky-300 text-sky-900',
    cellTint: 'bg-sky-50/75',
    borderLeft: 'border-r-sky-600',
  },
  indigo: {
    label: 'نيلي',
    dot: 'bg-indigo-600',
    pill: 'bg-indigo-50 border-indigo-300 text-indigo-900',
    cellTint: 'bg-indigo-50/75',
    borderLeft: 'border-r-indigo-600',
  },
  rose: {
    label: 'عنابي',
    dot: 'bg-rose-600',
    pill: 'bg-rose-50 border-rose-300 text-rose-900',
    cellTint: 'bg-rose-50/75',
    borderLeft: 'border-r-rose-600',
  },
  violet: {
    label: 'بنفسجي',
    dot: 'bg-violet-600',
    pill: 'bg-violet-50 border-violet-300 text-violet-900',
    cellTint: 'bg-violet-50/75',
    borderLeft: 'border-r-violet-600',
  },
  stone: {
    label: 'رمادي دافئ',
    dot: 'bg-stone-600',
    pill: 'bg-stone-100 border-stone-300 text-stone-800',
    cellTint: 'bg-stone-100/80',
    borderLeft: 'border-r-stone-500',
  },
};

export const HIJRI_MONTH_NAMES_AR: readonly string[] = [
  'محرم',
  'صفر',
  'ربيع الأول',
  'ربيع الآخر',
  'جمادى الأولى',
  'جمادى الآخرة',
  'رجب',
  'شعبان',
  'رمضان',
  'شوال',
  'ذو القعدة',
  'ذو الحجة',
];

export const GREGORIAN_MONTH_NAMES_AR: readonly string[] = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];

export const RECURRENCE_LABELS: Record<MiscEventRecurrence, string> = {
  once: 'مرة واحدة',
  weekly: 'أسبوعياً',
  monthly_gregorian: 'شهرياً (ميلادي)',
  yearly_gregorian: 'سنوياً (ميلادي)',
  monthly_hijri: 'شهرياً (هجري)',
  yearly_hijri: 'سنوياً (هجري — كرمضان)',
};

const ARABIC_INDIC = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

export function formatCalendarDigits(val: number | string, style: 'western' | 'arabic'): string {
  const s = String(val);
  if (style !== 'arabic') return s;
  return s.replace(/\d/g, (d) => ARABIC_INDIC[Number(d)] || d);
}

export function getTodayLocalIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseIsoDateParts(iso: string): { year: number; month: number; day: number } | null {
  const m = (iso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function formatIsoDateParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function addDaysIso(iso: string, deltaDays: number): string {
  const parts = parseIsoDateParts(iso);
  if (!parts) return iso;
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays, 12, 0, 0));
  return formatIsoDateParts(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function diffDaysIso(fromIso: string, toIso: string): number {
  const a = parseIsoDateParts(fromIso);
  const b = parseIsoDateParts(toIso);
  if (!a || !b) return 0;
  const tA = Date.UTC(a.year, a.month - 1, a.day, 12, 0, 0);
  const tB = Date.UTC(b.year, b.month - 1, b.day, 12, 0, 0);
  return Math.round((tB - tA) / 86_400_000);
}

export function getWeekdayIso(iso: string): number {
  const parts = parseIsoDateParts(iso);
  if (!parts) return 0;
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12, 0, 0)).getUTCDay(); // 0=Sun..6=Sat
}

export function getIsoWeekNumber(iso: string): number {
  const parts = parseIsoDateParts(iso);
  if (!parts) return 1;
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

export interface HijriDateParts {
  year: number;
  month: number;
  day: number;
  monthNameAr: string;
}

const hijriFormatter = (() => {
  try {
    return new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    });
  } catch {
    return null;
  }
})();

const hijriFallbackFormatter = (() => {
  try {
    return new Intl.DateTimeFormat('en-u-ca-islamic-nu-latn', {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    });
  } catch {
    return null;
  }
})();

/**
 * Converts a Gregorian YYYY-MM-DD date to Hijri (Umm al-Qura) with optional moonsighting offset (`-2..+2`).
 */
export function gregorianToHijri(iso: string, offsetDays: number = 0): HijriDateParts {
  const shiftedIso = offsetDays !== 0 ? addDaysIso(iso, offsetDays) : iso;
  const parts = parseIsoDateParts(shiftedIso) || { year: 2026, month: 1, day: 1 };
  const utcNoon = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12, 0, 0));

  const fmt = hijriFormatter || hijriFallbackFormatter;
  if (fmt) {
    try {
      const formattedParts = fmt.formatToParts(utcNoon);
      const y = Number(formattedParts.find((p) => p.type === 'year')?.value);
      const m = Number(formattedParts.find((p) => p.type === 'month')?.value);
      const d = Number(formattedParts.find((p) => p.type === 'day')?.value);
      if (
        Number.isFinite(y) &&
        y >= 1200 &&
        y <= 1700 &&
        Number.isFinite(m) &&
        Number.isFinite(d) &&
        m >= 1 &&
        m <= 12
      ) {
        return {
          year: y,
          month: m,
          day: d,
          monthNameAr: HIJRI_MONTH_NAMES_AR[m - 1] || '',
        };
      }
    } catch {
      // fall through to tabular calculation below
    }
  }

  // Fallback Kuwaiti / Tabular Islamic algorithm if ICU unavailable
  const jd = Math.floor(utcNoon.getTime() / 86_400_000) + 2440588;
  let l = jd - 1948440 + 10632;
  const n = Math.floor((l - 1) / 10631);
  l = l - 10631 * n + 354;
  const j =
    Math.floor((10985 - l) / 5316) * Math.floor((50 * l) / 17719) +
    Math.floor(l / 5670) * Math.floor((43 * l) / 15238);
  l =
    l -
    Math.floor((30 - j) / 15) * Math.floor((17719 * j) / 50) -
    Math.floor(j / 16) * Math.floor((15238 * j) / 43) +
    29;
  const month = Math.floor((24 * l) / 709);
  const day = l - Math.floor((709 * month) / 24);
  const year = 30 * n + j - 30;
  return {
    year,
    month,
    day,
    monthNameAr: HIJRI_MONTH_NAMES_AR[month - 1] || '',
  };
}

export interface BuiltinIslamicMarker {
  id: string;
  label: string;
  kind: 'holiday' | 'white_day' | 'fasting';
}

export function getBuiltinIslamicMarkers(
  iso: string,
  hijri: HijriDateParts,
  opts: Pick<MiscSettings, 'showMajorIslamicHolidays' | 'showWhiteFastingDays' | 'showMonThuFasting'>
): BuiltinIslamicMarker[] {
  const markers: BuiltinIslamicMarker[] = [];

  if (opts.showMajorIslamicHolidays) {
    if (hijri.month === 1 && hijri.day === 1) {
      markers.push({ id: 'isl_ny', label: 'غرة محرم', kind: 'holiday' });
    } else if (hijri.month === 1 && hijri.day === 9) {
      markers.push({ id: 'isl_tasua', label: 'تاسوعاء', kind: 'holiday' });
    } else if (hijri.month === 1 && hijri.day === 10) {
      markers.push({ id: 'isl_ashura', label: 'يوم عاشوراء', kind: 'holiday' });
    } else if (hijri.month === 9 && hijri.day === 1) {
      markers.push({ id: 'isl_ramadan1', label: 'أول رمضان', kind: 'holiday' });
    } else if (hijri.month === 9 && hijri.day >= 21) {
      markers.push({ id: 'isl_last10', label: 'العشر الأواخر', kind: 'holiday' });
    } else if (hijri.month === 10 && hijri.day === 1) {
      markers.push({ id: 'isl_fitr', label: 'عيد الفطر', kind: 'holiday' });
    } else if (hijri.month === 12 && hijri.day === 9) {
      markers.push({ id: 'isl_arafah', label: 'يوم عرفة', kind: 'holiday' });
    } else if (hijri.month === 12 && hijri.day === 10) {
      markers.push({ id: 'isl_adha', label: 'عيد الأضحى', kind: 'holiday' });
    }
  }

  if (opts.showWhiteFastingDays && (hijri.day === 13 || hijri.day === 14 || hijri.day === 15)) {
    markers.push({ id: 'isl_white', label: 'الأيام البيض', kind: 'white_day' });
  }

  if (opts.showMonThuFasting) {
    const dow = getWeekdayIso(iso);
    if (dow === 1 || dow === 4) {
      markers.push({ id: 'isl_monthu', label: dow === 1 ? 'صيام الإثنين' : 'صيام الخميس', kind: 'fasting' });
    }
  }

  return markers;
}

export interface CalendarCell {
  iso: string;
  gregYear: number;
  gregMonth: number;
  gregDay: number;
  isCurrentMonth: boolean;
  isToday: boolean;
  isPast: boolean;
  isWeekend: boolean;
  hijri: HijriDateParts;
  weekNumber: number;
}

export function buildCalendarMonthGrid(
  year: number,
  month: number,
  todayIso: string,
  settings: Pick<MiscSettings, 'weekStartsOn' | 'hijriOffsetDays'>
): CalendarCell[] {
  const firstIso = formatIsoDateParts(year, month, 1);
  const firstDow = getWeekdayIso(firstIso); // 0=Sun..6=Sat
  const startDow =
    settings.weekStartsOn === 'saturday' ? 6 : settings.weekStartsOn === 'monday' ? 1 : 0;
  const leadingEmpty = (firstDow - startDow + 7) % 7;

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const totalCells = leadingEmpty + daysInMonth > 35 ? 42 : 35;

  const gridStartIso = addDaysIso(firstIso, -leadingEmpty);
  const cells: CalendarCell[] = [];

  for (let i = 0; i < totalCells; i++) {
    const iso = addDaysIso(gridStartIso, i);
    const parts = parseIsoDateParts(iso)!;
    const dow = getWeekdayIso(iso);
    cells.push({
      iso,
      gregYear: parts.year,
      gregMonth: parts.month,
      gregDay: parts.day,
      isCurrentMonth: parts.year === year && parts.month === month,
      isToday: iso === todayIso,
      isPast: iso < todayIso,
      isWeekend: dow === 5 || dow === 6,
      hijri: gregorianToHijri(iso, settings.hijriOffsetDays),
      weekNumber: getIsoWeekNumber(iso),
    });
  }

  return cells;
}

export const WEEKDAY_NAMES_AR: Record<number, string> = {
  0: 'الأحد',
  1: 'الإثنين',
  2: 'الثلاثاء',
  3: 'الأربعاء',
  4: 'الخميس',
  5: 'الجمعة',
  6: 'السبت',
};

export function formatHumanGregorianDate(iso: string, style: 'western' | 'arabic' = 'western'): string {
  const parts = parseIsoDateParts(iso);
  if (!parts) return iso;
  const monthName = GREGORIAN_MONTH_NAMES_AR[parts.month - 1] || '';
  return `${formatCalendarDigits(parts.day, style)} ${monthName} ${formatCalendarDigits(parts.year, style)}`;
}

export function formatHumanHijriDate(hijri: HijriDateParts, style: 'western' | 'arabic' = 'western'): string {
  return `${formatCalendarDigits(hijri.day, style)} ${hijri.monthNameAr} ${formatCalendarDigits(hijri.year, style)} هـ`;
}

export function getRelativeDayLabel(diffDays: number, style: 'western' | 'arabic' = 'western'): string {
  if (diffDays === 0) return 'اليوم';
  if (diffDays === 1) return 'غداً';
  if (diffDays === -1) return 'أمس';
  if (diffDays > 1) return `بعد ${formatCalendarDigits(diffDays, style)} يوم`;
  return `منذ ${formatCalendarDigits(Math.abs(diffDays), style)} يوم`;
}

export function buildCalendarWeekGrid(
  anchorIso: string,
  todayIso: string,
  settings: Pick<MiscSettings, 'weekStartsOn' | 'hijriOffsetDays'>
): CalendarCell[] {
  const startDow =
    settings.weekStartsOn === 'saturday' ? 6 : settings.weekStartsOn === 'monday' ? 1 : 0;
  const anchorDow = getWeekdayIso(anchorIso);
  const deltaFromStart = (anchorDow - startDow + 7) % 7;
  const weekStartIso = addDaysIso(anchorIso, -deltaFromStart);
  const anchorParts = parseIsoDateParts(anchorIso);
  const cells: CalendarCell[] = [];

  for (let i = 0; i < 7; i++) {
    const iso = addDaysIso(weekStartIso, i);
    const parts = parseIsoDateParts(iso)!;
    const dow = getWeekdayIso(iso);
    cells.push({
      iso,
      gregYear: parts.year,
      gregMonth: parts.month,
      gregDay: parts.day,
      isCurrentMonth: anchorParts ? parts.month === anchorParts.month && parts.year === anchorParts.year : true,
      isToday: iso === todayIso,
      isPast: iso < todayIso,
      isWeekend: dow === 5 || dow === 6,
      hijri: gregorianToHijri(iso, settings.hijriOffsetDays),
      weekNumber: getIsoWeekNumber(iso),
    });
  }
  return cells;
}

/**
 * Checks whether an event (single or recurring Gregorian/Hijri) occurs on `targetIso`.
 */
export function doesEventOccurOnDate(
  ev: Pick<MiscCalendarEvent, 'date' | 'recurrence'>,
  targetIso: string,
  hijriOffsetDays: number = 0
): boolean {
  if (!ev.date || !targetIso) return false;
  if (targetIso < ev.date) return false;
  if (ev.recurrence === 'once') return ev.date === targetIso;
  if (ev.recurrence === 'weekly') return getWeekdayIso(ev.date) === getWeekdayIso(targetIso);

  const src = parseIsoDateParts(ev.date);
  const dst = parseIsoDateParts(targetIso);
  if (!src || !dst) return false;

  if (ev.recurrence === 'monthly_gregorian') {
    const daysInDstMonth = new Date(Date.UTC(dst.year, dst.month, 0)).getUTCDate();
    return dst.day === Math.min(src.day, daysInDstMonth);
  }
  if (ev.recurrence === 'yearly_gregorian') {
    if (src.month === 2 && src.day === 29) {
      const daysInFeb = new Date(Date.UTC(dst.year, 2, 0)).getUTCDate();
      return dst.month === 2 && dst.day === daysInFeb;
    }
    return dst.month === src.month && dst.day === src.day;
  }

  const hSrc = gregorianToHijri(ev.date, hijriOffsetDays);
  const hDst = gregorianToHijri(targetIso, hijriOffsetDays);
  const hijriDayMatchesWithClamp = () => {
    if (hDst.day === hSrc.day) return true;
    if (hSrc.day === 30 && hDst.day === 29) {
      const hTomorrow = gregorianToHijri(addDaysIso(targetIso, 1), hijriOffsetDays);
      return hTomorrow.month !== hDst.month || hTomorrow.day === 1;
    }
    return false;
  };
  if (ev.recurrence === 'monthly_hijri') return hijriDayMatchesWithClamp();
  if (ev.recurrence === 'yearly_hijri') return hDst.month === hSrc.month && hijriDayMatchesWithClamp();
  return false;
}

/**
 * Finds the next Gregorian ISO date on or after `fromIso` when `ev` occurs (scanning up to 400 days ahead).
 */
export function getNextOccurrenceIso(
  ev: Pick<MiscCalendarEvent, 'date' | 'recurrence'>,
  fromIso: string,
  hijriOffsetDays: number = 0
): string | null {
  if (ev.recurrence === 'once') return ev.date >= fromIso ? ev.date : null;
  const startScan = fromIso >= ev.date ? fromIso : ev.date;
  for (let d = 0; d <= 400; d++) {
    const candidate = addDaysIso(startScan, d);
    if (doesEventOccurOnDate(ev, candidate, hijriOffsetDays)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Finds the upcoming Hijri target date (e.g. Ramadan 1 -> month 9, day 1) from `fromIso`.
 */
export function findNextHijriTargetDate(
  targetMonth: number,
  targetDay: number,
  fromIso: string,
  hijriOffsetDays: number = 0
): { iso: string; daysUntil: number; hijriYear: number } | null {
  for (let d = 0; d <= 380; d++) {
    const iso = addDaysIso(fromIso, d);
    const h = gregorianToHijri(iso, hijriOffsetDays);
    if (h.month === targetMonth && h.day === targetDay) {
      return { iso, daysUntil: d, hijriYear: h.year };
    }
  }
  return null;
}

export function buildCalendarIcsExport(events: readonly MiscCalendarEvent[]): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AlJami//MiscCalendar//AR',
    'CALSCALE:GREGORIAN',
  ];
  for (const ev of events) {
    const dt = ev.date.replace(/-/g, '');
    const safeTitle = (ev.title || 'حدث').replace(/[\r\n]+/g, ' ').replace(/([,;\\])/g, '\\$1');
    const safeDesc = (ev.note || '').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${ev.id}@aljami.local`);
    lines.push(`DTSTART;VALUE=DATE:${dt}`);
    lines.push(`SUMMARY:${safeTitle}`);
    if (safeDesc) lines.push(`DESCRIPTION:${safeDesc}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

// ============================================================================
// Quick Scratchpad Helpers
// ============================================================================

export function countScratchpadStats(text: string): {
  chars: number;
  words: number;
  lines: number;
} {
  const clean = text || '';
  const chars = clean.length;
  const trimmed = clean.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const lines = clean ? clean.split(/\r?\n/).length : 1;
  return { chars, words, lines };
}

export function extractUrlsFromText(text: string): string[] {
  if (!text) return [];
  const matches = text.match(/https?:\/\/[^\s<>"'`\])]+/gi) || [];
  return Array.from(new Set(matches));
}

export function textLinesToChecklist(text: string): ScratchpadCheckItem[] {
  const lines = (text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];
  return lines.map((line, i) => {
    const checked = /^\[[xX✓]\]\s*/.test(line);
    const cleaned = line.replace(/^(\[[ xX✓]?\]|[-*•])\s*/, '').trim();
    return {
      id: `chk_${Date.now()}_${i}`,
      text: cleaned || line,
      done: checked,
    };
  });
}

export function checklistToPlainText(items: readonly ScratchpadCheckItem[]): string {
  return items.map((it) => `${it.done ? '[x]' : '[ ]'} ${it.text}`).join('\n');
}

// ============================================================================
// Vector Drawing Board Helpers (Compact Zstd-friendly Coordinates)
// ============================================================================

export function roundCoord(n: number): number {
  return Math.round(n * 10) / 10;
}

function pointToSegmentDistSq(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return (px - x1) * (px - x1) + (py - y1) * (py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  return (px - cx) * (px - cx) + (py - cy) * (py - cy);
}

/**
 * Ramer-Douglas-Peucker simplification over flat [x0, y0, x1, y1, ...] coordinate arrays.
 * Preserves small strokes (<= 6 points) untouched so tiny Arabic dots and diacritics stay sharp.
 */
export function rdpSimplifyPoints(pts: readonly number[], epsilon: number = 0.7): number[] {
  const count = Math.floor(pts.length / 2);
  if (count <= 6 || epsilon <= 0) return [...pts];

  const epsSq = epsilon * epsilon;
  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;

  const stack: Array<[number, number]> = [[0, count - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;
    const x1 = pts[start * 2];
    const y1 = pts[start * 2 + 1];
    const x2 = pts[end * 2];
    const y2 = pts[end * 2 + 1];
    let maxDistSq = 0;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const dSq = pointToSegmentDistSq(pts[i * 2], pts[i * 2 + 1], x1, y1, x2, y2);
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        maxIdx = i;
      }
    }
    if (maxIdx !== -1 && maxDistSq > epsSq) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const result: number[] = [];
  for (let i = 0; i < count; i++) {
    if (keep[i]) result.push(pts[i * 2], pts[i * 2 + 1]);
  }
  return result;
}

/**
 * Downsamples dense freehand pointer capture points using distance decimation + RDP curve
 * simplification while preserving curves cleanly.
 */
export function simplifyStrokePoints(
  raw: readonly number[],
  minDist: number = 2.0,
  rdpEpsilon: number = 0.7
): number[] {
  if (raw.length <= 4) {
    return raw.map(roundCoord);
  }
  const filtered: number[] = [roundCoord(raw[0]), roundCoord(raw[1])];
  let lx = raw[0];
  let ly = raw[1];
  const minSq = minDist * minDist;
  for (let i = 2; i < raw.length - 2; i += 2) {
    const x = raw[i];
    const y = raw[i + 1];
    const dx = x - lx;
    const dy = y - ly;
    if (dx * dx + dy * dy >= minSq) {
      filtered.push(roundCoord(x), roundCoord(y));
      lx = x;
      ly = y;
    }
  }
  filtered.push(roundCoord(raw[raw.length - 2]), roundCoord(raw[raw.length - 1]));
  return rdpEpsilon > 0 ? rdpSimplifyPoints(filtered, rdpEpsilon) : filtered;
}

/**
 * Encodes absolute [x0, y0, x1, y1, ...] into integer-pixel relative deltas [rx0, ry0, dx1, dy1, ...]
 * for ultra-tight JSON + Zstd compression without cumulative rounding drift.
 */
export function encodeDeltaPoints(pts: readonly number[]): number[] {
  if (pts.length < 2) return [];
  const out: number[] = new Array(pts.length - (pts.length % 2));
  let px = Math.round(pts[0]);
  let py = Math.round(pts[1]);
  out[0] = px;
  out[1] = py;
  for (let i = 2; i < out.length; i += 2) {
    const nx = Math.round(pts[i]);
    const ny = Math.round(pts[i + 1]);
    out[i] = nx - px;
    out[i + 1] = ny - py;
    px = nx;
    py = ny;
  }
  return out;
}

/**
 * Losslessly reconstructs absolute [x0, y0, x1, y1, ...] coordinates from relative delta arrays.
 */
export function decodeDeltaPoints(dp: readonly number[]): number[] {
  if (dp.length < 2) return [];
  const len = dp.length - (dp.length % 2);
  const out: number[] = new Array(len);
  let cx = dp[0];
  let cy = dp[1];
  out[0] = cx;
  out[1] = cy;
  for (let i = 2; i < len; i += 2) {
    cx += dp[i];
    cy += dp[i + 1];
    out[i] = cx;
    out[i + 1] = cy;
  }
  return out;
}

/**
 * Strips default fields and packs stroke points into integer deltas before persisting to DB/localStorage.
 */
export function compactDrawingElementForStorage(el: MiscDrawingElement): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: el.id,
    type: el.type,
    color: el.color,
    strokeWidth: el.strokeWidth,
  };
  if (el.fillColor && el.fillColor !== 'transparent') out.fillColor = el.fillColor;
  const defaultOp = el.type === 'highlighter' ? 0.36 : 1;
  if (typeof el.opacity === 'number' && Math.abs(el.opacity - defaultOp) > 0.005) {
    out.opacity = roundCoord(el.opacity);
  }
  if (el.dashed === true) out.dashed = true;
  if (el.tapered === true) out.tapered = true;
  if (el.points && el.points.length >= 2) {
    out.dp = encodeDeltaPoints(el.points);
  }
  if (typeof el.x === 'number') out.x = Math.round(el.x);
  if (typeof el.y === 'number') out.y = Math.round(el.y);
  if (typeof el.w === 'number' && (el.w !== 0 || el.type !== 'text')) out.w = Math.round(el.w);
  if (typeof el.h === 'number' && (el.h !== 0 || el.type !== 'text')) out.h = Math.round(el.h);
  if (el.text) out.text = el.text;
  if (typeof el.fontSize === 'number') out.fontSize = Math.round(el.fontSize);
  if (el.src) out.src = el.src;
  return out;
}

export function compactMiscStoreForStorage(store: MiscStoreData): Record<string, unknown> {
  return {
    ...store,
    drawings: store.drawings.map((board) => ({
      ...board,
      elements: board.elements.map(compactDrawingElementForStorage),
    })),
  };
}

export function hitTestDrawingElement(
  el: MiscDrawingElement,
  px: number,
  py: number,
  threshold: number = 10
): boolean {
  const tol = Math.max(threshold, (el.strokeWidth || 2) * 0.7 + 6);
  const tolSq = tol * tol;

  if (el.type === 'pen' || el.type === 'highlighter') {
    const pts = el.points || [];
    if (pts.length < 2) return false;
    if (pts.length === 2) {
      return (px - pts[0]) ** 2 + (py - pts[1]) ** 2 <= tolSq;
    }
    for (let i = 0; i < pts.length - 2; i += 2) {
      if (pointToSegmentDistSq(px, py, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]) <= tolSq) {
        return true;
      }
    }
    return false;
  }

  const x = el.x ?? 0;
  const y = el.y ?? 0;
  const w = el.w ?? 0;
  const h = el.h ?? 0;

  if (el.type === 'line' || el.type === 'arrow') {
    return pointToSegmentDistSq(px, py, x, y, x + w, y + h) <= tolSq;
  }

  if (el.type === 'text') {
    const estW = Math.max(48, (el.text || '').length * ((el.fontSize || 18) * 0.62));
    const estH = (el.fontSize || 18) * 1.45;
    return px >= x - 8 && px <= x + estW + 8 && py >= y - estH && py <= y + 12;
  }

  const minX = Math.min(x, x + w);
  const maxX = Math.max(x, x + w);
  const minY = Math.min(y, y + h);
  const maxY = Math.max(y, y + h);
  return px >= minX - tol && px <= maxX + tol && py >= minY - tol && py <= maxY + tol;
}

export function translateDrawingElement(el: MiscDrawingElement, dx: number, dy: number): MiscDrawingElement {
  if (el.points && el.points.length > 0) {
    const nextPts: number[] = new Array(el.points.length);
    for (let i = 0; i < el.points.length; i += 2) {
      nextPts[i] = roundCoord(el.points[i] + dx);
      nextPts[i + 1] = roundCoord(el.points[i + 1] + dy);
    }
    return { ...el, points: nextPts };
  }
  return {
    ...el,
    x: roundCoord((el.x ?? 0) + dx),
    y: roundCoord((el.y ?? 0) + dy),
  };
}

function escapeXmlAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export interface DrawingBoundingBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type DrawingTransformHandle =
  | 'nw'
  | 'ne'
  | 'se'
  | 'sw'
  | 'n'
  | 's'
  | 'e'
  | 'w'
  | 'start'
  | 'end';

export function getDrawingElementBounds(el: MiscDrawingElement): DrawingBoundingBox {
  if ((el.type === 'pen' || el.type === 'highlighter') && el.points && el.points.length >= 2) {
    let minX = el.points[0];
    let minY = el.points[1];
    let maxX = minX;
    let maxY = minY;
    for (let i = 2; i < el.points.length; i += 2) {
      minX = Math.min(minX, el.points[i]);
      minY = Math.min(minY, el.points[i + 1]);
      maxX = Math.max(maxX, el.points[i]);
      maxY = Math.max(maxY, el.points[i + 1]);
    }
    return {
      x: roundCoord(minX),
      y: roundCoord(minY),
      w: roundCoord(Math.max(8, maxX - minX)),
      h: roundCoord(Math.max(8, maxY - minY)),
    };
  }

  const x = el.x ?? 0;
  const y = el.y ?? 0;
  const w = el.w ?? 0;
  const h = el.h ?? 0;

  if (el.type === 'text') {
    const fs = el.fontSize || 18;
    const lines = String(el.text || '').split(/\r?\n/);
    const maxChars = lines.reduce((m, l) => Math.max(m, l.length), 0);
    const estW = Math.max(52, maxChars * (fs * 0.62));
    const lineH = fs * 1.35;
    const singleH = fs * 1.45;
    const estH = lines.length <= 1 ? singleH : singleH + (lines.length - 1) * lineH;
    return {
      x: roundCoord(x),
      y: roundCoord(y - singleH),
      w: roundCoord(estW),
      h: roundCoord(estH),
    };
  }

  const minX = Math.min(x, x + w);
  const maxX = Math.max(x, x + w);
  const minY = Math.min(y, y + h);
  const maxY = Math.max(y, y + h);
  return {
    x: roundCoord(minX),
    y: roundCoord(minY),
    w: roundCoord(Math.max(6, maxX - minX)),
    h: roundCoord(Math.max(6, maxY - minY)),
  };
}

export function getDrawingHandlePoints(
  el: MiscDrawingElement
): Array<{ handle: DrawingTransformHandle; x: number; y: number; cursor: string }> {
  if (el.type === 'line' || el.type === 'arrow') {
    const x1 = el.x ?? 0;
    const y1 = el.y ?? 0;
    const x2 = x1 + (el.w ?? 0);
    const y2 = y1 + (el.h ?? 0);
    return [
      { handle: 'start', x: x1, y: y1, cursor: 'grab' },
      { handle: 'end', x: x2, y: y2, cursor: 'grab' },
    ];
  }

  const b = getDrawingElementBounds(el);
  if (el.type === 'text') {
    return [
      { handle: 'nw', x: b.x, y: b.y, cursor: 'nwse-resize' },
      { handle: 'ne', x: b.x + b.w, y: b.y, cursor: 'nesw-resize' },
      { handle: 'se', x: b.x + b.w, y: b.y + b.h, cursor: 'nwse-resize' },
      { handle: 'sw', x: b.x, y: b.y + b.h, cursor: 'nesw-resize' },
    ];
  }

  const out: Array<{ handle: DrawingTransformHandle; x: number; y: number; cursor: string }> = [
    { handle: 'nw', x: b.x, y: b.y, cursor: 'nwse-resize' },
    { handle: 'ne', x: b.x + b.w, y: b.y, cursor: 'nesw-resize' },
    { handle: 'se', x: b.x + b.w, y: b.y + b.h, cursor: 'nwse-resize' },
    { handle: 'sw', x: b.x, y: b.y + b.h, cursor: 'nesw-resize' },
  ];
  if (b.w >= 26 && b.h >= 26) {
    out.push(
      { handle: 'n', x: b.x + b.w / 2, y: b.y, cursor: 'ns-resize' },
      { handle: 's', x: b.x + b.w / 2, y: b.y + b.h, cursor: 'ns-resize' },
      { handle: 'w', x: b.x, y: b.y + b.h / 2, cursor: 'ew-resize' },
      { handle: 'e', x: b.x + b.w, y: b.y + b.h / 2, cursor: 'ew-resize' }
    );
  }
  return out;
}

export function resizeDrawingElementByDelta(
  orig: MiscDrawingElement,
  handle: DrawingTransformHandle,
  dx: number,
  dy: number,
  preserveAspect: boolean = false
): MiscDrawingElement {
  if (orig.type === 'line' || orig.type === 'arrow') {
    const x1 = orig.x ?? 0;
    const y1 = orig.y ?? 0;
    const x2 = x1 + (orig.w ?? 0);
    const y2 = y1 + (orig.h ?? 0);
    if (handle === 'start') {
      const nx1 = roundCoord(x1 + dx);
      const ny1 = roundCoord(y1 + dy);
      return { ...orig, x: nx1, y: ny1, w: roundCoord(x2 - nx1), h: roundCoord(y2 - ny1) };
    }
    if (handle === 'end') {
      const nx2 = roundCoord(x2 + dx);
      const ny2 = roundCoord(y2 + dy);
      return { ...orig, w: roundCoord(nx2 - x1), h: roundCoord(ny2 - y1) };
    }
    return orig;
  }

  if (orig.type === 'text') {
    const baseSize = orig.fontSize || 18;
    const delta =
      handle === 'se' || handle === 'ne' ? dx * 0.15 : -dx * 0.15;
    const deltaY =
      handle === 'se' || handle === 'sw' ? dy * 0.35 : -dy * 0.35;
    const nextSize = Math.round(Math.max(10, Math.min(96, baseSize + (Math.abs(deltaY) > Math.abs(delta) ? deltaY : delta))));
    return { ...orig, fontSize: nextSize };
  }

  const b = getDrawingElementBounds(orig);
  let left = b.x;
  let top = b.y;
  let right = b.x + b.w;
  let bottom = b.y + b.h;

  if (handle.includes('w')) left += dx;
  if (handle.includes('e')) right += dx;
  if (handle.includes('n')) top += dy;
  if (handle.includes('s')) bottom += dy;

  let nx = Math.min(left, right);
  let ny = Math.min(top, bottom);
  let nw = Math.max(8, Math.abs(right - left));
  let nh = Math.max(8, Math.abs(bottom - top));

  if ((preserveAspect || orig.type === 'image') && b.w > 0 && b.h > 0 && handle.length === 2) {
    const ratio = b.w / b.h;
    if (nw / nh > ratio) {
      nh = Math.max(8, nw / ratio);
    } else {
      nw = Math.max(8, nh * ratio);
    }
    if (handle.includes('w')) nx = right - nw;
    if (handle.includes('n')) ny = bottom - nh;
  }

  if ((orig.type === 'pen' || orig.type === 'highlighter') && orig.points && orig.points.length >= 2) {
    const nextPts: number[] = new Array(orig.points.length);
    const sx = nw / Math.max(1, b.w);
    const sy = nh / Math.max(1, b.h);
    for (let i = 0; i < orig.points.length; i += 2) {
      nextPts[i] = roundCoord(nx + (orig.points[i] - b.x) * sx);
      nextPts[i + 1] = roundCoord(ny + (orig.points[i + 1] - b.y) * sy);
    }
    return { ...orig, points: nextPts };
  }

  return {
    ...orig,
    x: roundCoord(nx),
    y: roundCoord(ny),
    w: roundCoord(nw),
    h: roundCoord(nh),
  };
}

export function getDrawingElementsUnionBounds(
  elements: readonly MiscDrawingElement[]
): DrawingBoundingBox | null {
  if (!elements || elements.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    const b = getDrawingElementBounds(el);
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return {
    x: roundCoord(minX),
    y: roundCoord(minY),
    w: roundCoord(Math.max(40, maxX - minX)),
    h: roundCoord(Math.max(40, maxY - minY)),
  };
}

export function buildDrawingSvgExport(
  board: MiscDrawingBoard,
  options?: { transparent?: boolean }
): string {
  let minX = 0;
  let minY = 0;
  let maxX = 1200;
  let maxY = 800;
  const expand = (x: number, y: number, pad: number = 32) => {
    minX = Math.min(minX, x - pad);
    minY = Math.min(minY, y - pad);
    maxX = Math.max(maxX, x + pad);
    maxY = Math.max(maxY, y + pad);
  };
  for (const el of board.elements) {
    if (el.points) {
      for (let i = 0; i < el.points.length; i += 2) expand(el.points[i], el.points[i + 1]);
    } else if (typeof el.x === 'number' && typeof el.y === 'number') {
      expand(el.x, el.y);
      expand(el.x + (el.w ?? 120), el.y + (el.h ?? 60));
    }
  }
  const width = Math.max(600, Math.round(maxX - minX));
  const height = Math.max(400, Math.round(maxY - minY));
  const bgHex =
    board.bg === 'dark' ? '#15181E' : board.bg === 'warm' ? '#FAF8F4' : '#FFFFFF';

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${width} ${height}" width="${width}" height="${height}">`,
    ...(options?.transparent ? [] : [`<rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="${bgHex}"/>`]),
  ];

  for (const el of board.elements) {
    const op = el.opacity ?? (el.type === 'highlighter' ? 0.38 : 1);
    const sw = el.strokeWidth || 3;
    const dash = el.dashed ? ` stroke-dasharray="${sw * 2.4} ${sw * 1.8}"` : '';
    const color = escapeXmlAttr(el.color || '#1c1917');
    const fill = el.fillColor && el.fillColor !== 'transparent' ? escapeXmlAttr(el.fillColor) : 'none';

    if ((el.type === 'pen' || el.type === 'highlighter') && el.points && el.points.length >= 2) {
      let d = `M ${el.points[0]} ${el.points[1]}`;
      for (let i = 2; i < el.points.length - 2; i += 2) {
        const mx = (el.points[i] + el.points[i + 2]) / 2;
        const my = (el.points[i + 1] + el.points[i + 3]) / 2;
        d += ` Q ${el.points[i]} ${el.points[i + 1]} ${mx} ${my}`;
      }
      if (el.points.length >= 4) {
        d += ` L ${el.points[el.points.length - 2]} ${el.points[el.points.length - 1]}`;
      }
      parts.push(
        `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}"${dash}/>`
      );
    } else if (el.type === 'line' || el.type === 'arrow') {
      const x1 = el.x ?? 0;
      const y1 = el.y ?? 0;
      const x2 = x1 + (el.w ?? 0);
      const y2 = y1 + (el.h ?? 0);
      parts.push(
        `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" opacity="${op}"${dash}/>`
      );
      if (el.type === 'arrow') {
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const head = Math.max(10, sw * 3.4);
        const ax1 = roundCoord(x2 - head * Math.cos(ang - Math.PI / 6));
        const ay1 = roundCoord(y2 - head * Math.sin(ang - Math.PI / 6));
        const ax2 = roundCoord(x2 - head * Math.cos(ang + Math.PI / 6));
        const ay2 = roundCoord(y2 - head * Math.sin(ang + Math.PI / 6));
        parts.push(
          `<path d="M ${ax1} ${ay1} L ${x2} ${y2} L ${ax2} ${ay2}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}"/>`
        );
      }
    } else if (el.type === 'rect') {
      const rx = Math.min(el.x ?? 0, (el.x ?? 0) + (el.w ?? 0));
      const ry = Math.min(el.y ?? 0, (el.y ?? 0) + (el.h ?? 0));
      const rw = Math.abs(el.w ?? 0);
      const rh = Math.abs(el.h ?? 0);
      parts.push(
        `<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="6" fill="${fill}" stroke="${color}" stroke-width="${sw}" opacity="${op}"${dash}/>`
      );
    } else if (el.type === 'ellipse') {
      const cx = (el.x ?? 0) + (el.w ?? 0) / 2;
      const cy = (el.y ?? 0) + (el.h ?? 0) / 2;
      const rrx = Math.abs((el.w ?? 0) / 2);
      const rry = Math.abs((el.h ?? 0) / 2);
      parts.push(
        `<ellipse cx="${cx}" cy="${cy}" rx="${rrx}" ry="${rry}" fill="${fill}" stroke="${color}" stroke-width="${sw}" opacity="${op}"${dash}/>`
      );
    } else if (el.type === 'diamond') {
      const x = el.x ?? 0;
      const y = el.y ?? 0;
      const w = el.w ?? 0;
      const h = el.h ?? 0;
      const pts = `${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`;
      parts.push(
        `<polygon points="${pts}" fill="${fill}" stroke="${color}" stroke-width="${sw}" stroke-linejoin="round" opacity="${op}"${dash}/>`
      );
    } else if (el.type === 'image' && el.src) {
      const rx = Math.min(el.x ?? 0, (el.x ?? 0) + (el.w ?? 0));
      const ry = Math.min(el.y ?? 0, (el.y ?? 0) + (el.h ?? 0));
      const rw = Math.abs(el.w ?? 160);
      const rh = Math.abs(el.h ?? 120);
      parts.push(
        `<image href="${escapeXmlAttr(el.src)}" x="${rx}" y="${ry}" width="${rw}" height="${rh}" preserveAspectRatio="none" opacity="${op}"/>`
      );
    } else if (el.type === 'text' && el.text) {
      const fs = el.fontSize || 18;
      const lines = el.text.split(/\r?\n/);
      const lineStep = roundCoord(fs * 1.35);
      const tspans = lines
        .map(
          (line, i) =>
            `<tspan x="${el.x ?? 0}" dy="${i === 0 ? 0 : lineStep}">${escapeXmlAttr(line)}</tspan>`
        )
        .join('');
      parts.push(
        `<text x="${el.x ?? 0}" y="${el.y ?? 0}" fill="${color}" font-size="${fs}" font-family="Cairo, Segoe UI, sans-serif" font-weight="700" opacity="${op}">${tspans}</text>`
      );
    }
  }
  parts.push('</svg>');
  return parts.join('\n');
}

export function sanitizeMiscStore(raw: unknown): MiscStoreData {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const now = new Date().toISOString();
  const validColors = new Set<string>(Object.keys(MISC_COLOR_STYLES));
  const validRecurrences = new Set<string>(Object.keys(RECURRENCE_LABELS));

  // Settings
  const rawSet =
    src.settings && typeof src.settings === 'object'
      ? (src.settings as Record<string, unknown>)
      : {};
  const clampNum = (v: unknown, min: number, max: number, fb: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fb;
  const pick = <T extends string>(v: unknown, allowed: readonly T[], fb: T): T =>
    typeof v === 'string' && allowed.includes(v as T) ? (v as T) : fb;
  const boolVal = (v: unknown, fb: boolean) => (typeof v === 'boolean' ? v : fb);

  const offsetRaw =
    typeof rawSet.hijriOffsetDays === 'number' && Number.isFinite(rawSet.hijriOffsetDays)
      ? Math.round(rawSet.hijriOffsetDays)
      : 0;
  const hijriOffsetDays = Math.min(2, Math.max(-2, offsetRaw)) as -2 | -1 | 0 | 1 | 2;

  const maxEvRaw = Number(rawSet.maxEventsPerCell);
  const maxEventsPerCell: 2 | 3 | 4 | 6 =
    maxEvRaw === 2 || maxEvRaw === 3 || maxEvRaw === 4 || maxEvRaw === 6
      ? maxEvRaw
      : DEFAULT_MISC_SETTINGS.maxEventsPerCell;

  const schemaVer =
    typeof rawSet.settingsSchemaVersion === 'number' && Number.isFinite(rawSet.settingsSchemaVersion)
      ? rawSet.settingsSchemaVersion
      : 1;
  const resolvedNavDirection =
    schemaVer < 2
      ? 'right_forward'
      : pick(rawSet.calendarNavDirection, ['left_forward', 'right_forward'] as const, DEFAULT_MISC_SETTINGS.calendarNavDirection);

  const settings: MiscSettings = {
    settingsSchemaVersion: 2,
    defaultSubTab: pick(rawSet.defaultSubTab, ['calendar', 'scratchpad', 'drawing'] as const, DEFAULT_MISC_SETTINGS.defaultSubTab),
    weekStartsOn: pick(rawSet.weekStartsOn, ['saturday', 'sunday', 'monday'] as const, DEFAULT_MISC_SETTINGS.weekStartsOn),
    primaryCalendarSystem: pick(rawSet.primaryCalendarSystem, ['gregorian', 'hijri'] as const, DEFAULT_MISC_SETTINGS.primaryCalendarSystem),
    showSecondaryCalendarDate: boolVal(rawSet.showSecondaryCalendarDate, DEFAULT_MISC_SETTINGS.showSecondaryCalendarDate),
    hijriCellDisplayMode: pick(rawSet.hijriCellDisplayMode, ['smart', 'compact', 'full'] as const, DEFAULT_MISC_SETTINGS.hijriCellDisplayMode),
    calendarNavDirection: resolvedNavDirection,
    hijriOffsetDays,
    calendarNumeralStyle: pick(rawSet.calendarNumeralStyle, ['western', 'arabic'] as const, DEFAULT_MISC_SETTINGS.calendarNumeralStyle),
    calendarDensity: pick(rawSet.calendarDensity, ['compact', 'comfortable', 'spacious'] as const, DEFAULT_MISC_SETTINGS.calendarDensity),
    showWeekNumbers: boolVal(rawSet.showWeekNumbers, DEFAULT_MISC_SETTINGS.showWeekNumbers),
    dimPastDays: boolVal(rawSet.dimPastDays, DEFAULT_MISC_SETTINGS.dimPastDays),
    highlightWeekends: boolVal(rawSet.highlightWeekends, DEFAULT_MISC_SETTINGS.highlightWeekends),
    defaultCalendarView: pick(rawSet.defaultCalendarView, ['month', 'week', 'year', 'agenda'] as const, DEFAULT_MISC_SETTINGS.defaultCalendarView),
    showMajorIslamicHolidays: boolVal(rawSet.showMajorIslamicHolidays, DEFAULT_MISC_SETTINGS.showMajorIslamicHolidays),
    showWhiteFastingDays: boolVal(rawSet.showWhiteFastingDays, DEFAULT_MISC_SETTINGS.showWhiteFastingDays),
    showMonThuFasting: boolVal(rawSet.showMonThuFasting, DEFAULT_MISC_SETTINGS.showMonThuFasting),
    autoCountdownRamadan: boolVal(rawSet.autoCountdownRamadan, DEFAULT_MISC_SETTINGS.autoCountdownRamadan),
    maxEventsPerCell,
    showCountdownStrip: boolVal(rawSet.showCountdownStrip, DEFAULT_MISC_SETTINGS.showCountdownStrip),
    countdownSortBy: pick(rawSet.countdownSortBy, ['nearest', 'pinned_first'] as const, DEFAULT_MISC_SETTINGS.countdownSortBy),
    defaultEventCategory:
      typeof rawSet.defaultEventCategory === 'string' && rawSet.defaultEventCategory.trim()
        ? rawSet.defaultEventCategory.trim()
        : DEFAULT_MISC_SETTINGS.defaultEventCategory,
    defaultEventHighlightCell: boolVal(rawSet.defaultEventHighlightCell, DEFAULT_MISC_SETTINGS.defaultEventHighlightCell),
    confirmBeforeDeleteEvent: boolVal(rawSet.confirmBeforeDeleteEvent, DEFAULT_MISC_SETTINGS.confirmBeforeDeleteEvent),
    scratchpadFontFamily: pick(
      rawSet.scratchpadFontFamily,
      ['Cairo', 'Amiri', 'Tajawal', 'Segoe UI', 'monospace'] as const,
      DEFAULT_MISC_SETTINGS.scratchpadFontFamily
    ),
    scratchpadFontSize: Math.round(clampNum(rawSet.scratchpadFontSize, 12, 28, DEFAULT_MISC_SETTINGS.scratchpadFontSize)),
    scratchpadLineHeight: Number(clampNum(rawSet.scratchpadLineHeight, 1.3, 2.2, DEFAULT_MISC_SETTINGS.scratchpadLineHeight).toFixed(2)),
    scratchpadDirection: pick(rawSet.scratchpadDirection, ['auto', 'rtl', 'ltr'] as const, DEFAULT_MISC_SETTINGS.scratchpadDirection),
    scratchpadPaperTheme: pick(rawSet.scratchpadPaperTheme, ['warm', 'white', 'ruled', 'dark'] as const, DEFAULT_MISC_SETTINGS.scratchpadPaperTheme),
    scratchpadShowLineNumbers: boolVal(rawSet.scratchpadShowLineNumbers, DEFAULT_MISC_SETTINGS.scratchpadShowLineNumbers),
    scratchpadWordWrap: boolVal(rawSet.scratchpadWordWrap, DEFAULT_MISC_SETTINGS.scratchpadWordWrap),
    scratchpadSpellcheck: boolVal(rawSet.scratchpadSpellcheck, DEFAULT_MISC_SETTINGS.scratchpadSpellcheck),
    scratchpadShowStatsBar: boolVal(rawSet.scratchpadShowStatsBar, DEFAULT_MISC_SETTINGS.scratchpadShowStatsBar),
    scratchpadDetectLinksPanel: boolVal(rawSet.scratchpadDetectLinksPanel, DEFAULT_MISC_SETTINGS.scratchpadDetectLinksPanel),
    scratchpadDefaultMode: pick(rawSet.scratchpadDefaultMode, ['text', 'checklist'] as const, DEFAULT_MISC_SETTINGS.scratchpadDefaultMode),
    drawingDefaultBg: pick(rawSet.drawingDefaultBg, ['dots', 'warm', 'white', 'grid', 'ruled', 'dark'] as const, DEFAULT_MISC_SETTINGS.drawingDefaultBg),
    drawingDefaultStrokeWidth: Math.round(clampNum(rawSet.drawingDefaultStrokeWidth, 1, 24, DEFAULT_MISC_SETTINGS.drawingDefaultStrokeWidth)),
  };

  // Categories
  const categories: MiscCategoryDef[] = [];
  if (Array.isArray(src.categories) && src.categories.length > 0) {
    const seen = new Set<string>();
    for (const c of src.categories) {
      if (!c || typeof c !== 'object') continue;
      const obj = c as Record<string, unknown>;
      const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
      const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : '';
      if (!id || !label || seen.has(id)) continue;
      seen.add(id);
      categories.push({
        id,
        label,
        emoji: typeof obj.emoji === 'string' && obj.emoji.trim() ? obj.emoji.trim() : '📌',
        color:
          typeof obj.color === 'string' && validColors.has(obj.color)
            ? (obj.color as MiscEventColor)
            : 'stone',
      });
    }
  }
  const finalCategories = categories.length > 0 ? categories : DEFAULT_MISC_CATEGORIES.map((c) => ({ ...c }));

  // Events
  const events: MiscCalendarEvent[] = [];
  if (Array.isArray(src.events)) {
    const seen = new Set<string>();
    for (const e of src.events) {
      if (!e || typeof e !== 'object') continue;
      const obj = e as Record<string, unknown>;
      const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
      const date = typeof obj.date === 'string' && parseIsoDateParts(obj.date) ? obj.date : '';
      const title = typeof obj.title === 'string' ? obj.title.trim() : '';
      if (!id || !date || !title || seen.has(id)) continue;
      seen.add(id);
      events.push({
        id,
        date,
        title,
        ...(typeof obj.note === 'string' && obj.note.trim() ? { note: obj.note } : {}),
        ...(typeof obj.time === 'string' && /^\d{2}:\d{2}$/.test(obj.time.trim())
          ? { time: obj.time.trim() }
          : {}),
        categoryId:
          typeof obj.categoryId === 'string' && obj.categoryId.trim() ? obj.categoryId.trim() : 'personal',
        color:
          typeof obj.color === 'string' && validColors.has(obj.color)
            ? (obj.color as MiscEventColor)
            : 'amber',
        recurrence:
          typeof obj.recurrence === 'string' && validRecurrences.has(obj.recurrence)
            ? (obj.recurrence as MiscEventRecurrence)
            : 'once',
        pinCountdown: Boolean(obj.pinCountdown),
        highlightCell: obj.highlightCell !== false,
        isStarred: Boolean(obj.isStarred),
        isDone: Boolean(obj.isDone),
        createdAt: typeof obj.createdAt === 'string' && obj.createdAt ? obj.createdAt : now,
        updatedAt: typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : now,
      });
    }
  }

  // Scratchpads
  const pads: MiscScratchpadNote[] = [];
  if (Array.isArray(src.pads)) {
    const seen = new Set<string>();
    for (const p of src.pads) {
      if (!p || typeof p !== 'object') continue;
      const obj = p as Record<string, unknown>;
      const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const checklist: ScratchpadCheckItem[] = Array.isArray(obj.checklist)
        ? obj.checklist
            .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
            .map((it, idx) => ({
              id: typeof it.id === 'string' && it.id ? it.id : `chk_${idx}`,
              text: typeof it.text === 'string' ? it.text : '',
              done: Boolean(it.done),
            }))
        : [];
      const rawDoc =
        obj.doc && typeof obj.doc === 'object' && !Array.isArray(obj.doc) && (obj.doc as any).type === 'doc'
          ? (obj.doc as Record<string, any>)
          : undefined;
      pads.push({
        id,
        title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : 'مسودة سريعة',
        mode: obj.mode === 'checklist' ? 'checklist' : 'text',
        content: typeof obj.content === 'string' ? obj.content : '',
        ...(rawDoc ? { doc: rawDoc } : {}),
        checklist,
        isPinned: Boolean(obj.isPinned),
        color:
          typeof obj.color === 'string' && validColors.has(obj.color)
            ? (obj.color as MiscEventColor)
            : 'amber',
        createdAt: typeof obj.createdAt === 'string' && obj.createdAt ? obj.createdAt : now,
        updatedAt: typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : now,
      });
    }
  }
  if (pads.length === 0) {
    pads.push({
      id: 'pad_default',
      title: 'مسودة عامة',
      mode: settings.scratchpadDefaultMode,
      content: '',
      checklist: [],
      isPinned: true,
      color: 'amber',
      createdAt: now,
      updatedAt: now,
    });
  }

  const activePadId =
    typeof src.activePadId === 'string' && pads.some((p) => p.id === src.activePadId)
      ? src.activePadId
      : pads[0].id;

  // Drawing Boards
  const validElTypes = new Set<string>([
    'pen',
    'highlighter',
    'line',
    'arrow',
    'rect',
    'ellipse',
    'diamond',
    'text',
    'image',
  ]);
  const validBgs = new Set<string>(['dots', 'warm', 'white', 'grid', 'ruled', 'dark']);
  const drawings: MiscDrawingBoard[] = [];
  if (Array.isArray(src.drawings)) {
    const seen = new Set<string>();
    for (const d of src.drawings) {
      if (!d || typeof d !== 'object') continue;
      const obj = d as Record<string, unknown>;
      const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);

      const elements: MiscDrawingElement[] = [];
      if (Array.isArray(obj.elements)) {
        for (let idx = 0; idx < obj.elements.length; idx++) {
          const rawEl = obj.elements[idx];
          if (!rawEl || typeof rawEl !== 'object') continue;
          const eo = rawEl as Record<string, unknown>;
          const type = typeof eo.type === 'string' && validElTypes.has(eo.type) ? (eo.type as MiscDrawingElement['type']) : null;
          if (!type) continue;
          const rawPts = Array.isArray(eo.dp)
            ? decodeDeltaPoints(eo.dp.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)))
            : Array.isArray(eo.points)
              ? eo.points.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)).map(roundCoord)
              : undefined;
          const pts = rawPts && rawPts.length >= 2 ? rawPts : undefined;
          elements.push({
            id: typeof eo.id === 'string' && eo.id ? eo.id : `el_${idx}`,
            type,
            color: typeof eo.color === 'string' && eo.color ? eo.color : '#1c1917',
            ...(typeof eo.fillColor === 'string' && eo.fillColor ? { fillColor: eo.fillColor } : {}),
            strokeWidth: Math.max(1, Math.min(48, typeof eo.strokeWidth === 'number' ? eo.strokeWidth : 3)),
            ...(typeof eo.opacity === 'number' && Number.isFinite(eo.opacity) ? { opacity: eo.opacity } : {}),
            ...(eo.dashed === true ? { dashed: true } : {}),
            ...(eo.tapered === true ? { tapered: true } : {}),
            ...(pts && pts.length >= 2 ? { points: pts } : {}),
            ...(typeof eo.x === 'number' && Number.isFinite(eo.x) ? { x: roundCoord(eo.x) } : {}),
            ...(typeof eo.y === 'number' && Number.isFinite(eo.y) ? { y: roundCoord(eo.y) } : {}),
            ...(typeof eo.w === 'number' && Number.isFinite(eo.w) ? { w: roundCoord(eo.w) } : {}),
            ...(typeof eo.h === 'number' && Number.isFinite(eo.h) ? { h: roundCoord(eo.h) } : {}),
            ...(typeof eo.text === 'string' && eo.text ? { text: eo.text } : {}),
            ...(typeof eo.fontSize === 'number' && Number.isFinite(eo.fontSize) ? { fontSize: eo.fontSize } : {}),
            ...(typeof eo.src === 'string' && eo.src.trim() ? { src: eo.src.trim() } : {}),
          });
        }
      }

      drawings.push({
        id,
        title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : 'لوحة رسم',
        bg: typeof obj.bg === 'string' && validBgs.has(obj.bg) ? (obj.bg as MiscDrawingBg) : settings.drawingDefaultBg,
        isPinned: Boolean(obj.isPinned),
        color:
          typeof obj.color === 'string' && validColors.has(obj.color)
            ? (obj.color as MiscEventColor)
            : 'indigo',
        elements,
        createdAt: typeof obj.createdAt === 'string' && obj.createdAt ? obj.createdAt : now,
        updatedAt: typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : now,
      });
    }
  }
  if (drawings.length === 0) {
    drawings.push({
      id: 'draw_default',
      title: 'لوحة رسم عامة',
      bg: settings.drawingDefaultBg,
      isPinned: true,
      color: 'indigo',
      elements: [],
      createdAt: now,
      updatedAt: now,
    });
  }

  const activeDrawingId =
    typeof src.activeDrawingId === 'string' && drawings.some((d) => d.id === src.activeDrawingId)
      ? src.activeDrawingId
      : drawings[0].id;

  const acknowledgedReminders: string[] = [];
  if (Array.isArray(src.acknowledgedReminders)) {
    const seenAck = new Set<string>();
    for (const k of src.acknowledgedReminders) {
      if (typeof k !== 'string') continue;
      const trimmed = k.trim();
      if (!trimmed || seenAck.has(trimmed)) continue;
      seenAck.add(trimmed);
      acknowledgedReminders.push(trimmed);
    }
  }
  const cappedAck = acknowledgedReminders.slice(-500);

  return {
    version: 1,
    events,
    categories: finalCategories,
    pads,
    activePadId,
    drawings,
    activeDrawingId,
    settings,
    ...(cappedAck.length > 0 ? { acknowledgedReminders: cappedAck } : {}),
    ...(src.reminderTrialSeeded === true ? { reminderTrialSeeded: true } : {}),
  };
}

export function makeReminderOccurrenceKey(eventId: string, occurrenceIso: string): string {
  return `${eventId}@${occurrenceIso}`;
}

/**
 * Returns unacknowledged, undone calendar event occurrences for yesterday, today, and tomorrow.
 * Recurring events (weekly, Gregorian/Hijri monthly/yearly) are matched accurately against each day.
 */
export function collectDueCalendarReminders(
  events: MiscCalendarEvent[],
  todayIso: string,
  acknowledgedKeys: readonly string[] = [],
  hijriOffsetDays: number = 0
): DueCalendarReminder[] {
  if (!Array.isArray(events) || !parseIsoDateParts(todayIso)) return [];
  const ackSet = new Set(acknowledgedKeys);
  const buckets: Array<{ bucket: DueReminderBucket; iso: string }> = [
    { bucket: 'yesterday', iso: addDaysIso(todayIso, -1) },
    { bucket: 'today', iso: todayIso },
    { bucket: 'tomorrow', iso: addDaysIso(todayIso, 1) },
  ];

  const out: DueCalendarReminder[] = [];
  for (const { bucket, iso } of buckets) {
    const dayItems: DueCalendarReminder[] = [];
    for (const ev of events) {
      if (!ev || ev.isDone) continue;
      if (!doesEventOccurOnDate(ev, iso, hijriOffsetDays)) continue;
      const key = makeReminderOccurrenceKey(ev.id, iso);
      if (ackSet.has(key)) continue;
      dayItems.push({ key, event: ev, occurrenceIso: iso, bucket });
    }
    dayItems.sort((a, b) => {
      const ta = a.event.time || '99:99';
      const tb = b.event.time || '99:99';
      if (ta !== tb) return ta.localeCompare(tb);
      return a.event.title.localeCompare(b.event.title, 'ar');
    });
    out.push(...dayItems);
  }
  return out;
}

/**
 * Permanently silences specific `(eventId@occurrenceIso)` reminders so they will not pop up again.
 */
export function acknowledgeReminderKeys(
  store: MiscStoreData,
  keysToAck: readonly string[]
): MiscStoreData {
  if (!keysToAck.length) return store;
  const merged = new Set<string>(store.acknowledgedReminders || []);
  for (const k of keysToAck) {
    const trimmed = k.trim();
    if (trimmed) merged.add(trimmed);
  }
  return {
    ...store,
    acknowledgedReminders: Array.from(merged).slice(-500),
  };
}

/**
 * Seeds one-time trial reminder events for yesterday, today, and tomorrow so the user
 * can test the launch reminder popup ("Thank you" vs closing with X).
 * Guarded by `store.reminderTrialSeeded` so once dismissed or deleted they never come back.
 */
export function seedTrialReminderEventsIfNeeded(
  store: MiscStoreData,
  todayIso: string
): { store: MiscStoreData; didSeed: boolean } {
  if (store.reminderTrialSeeded) {
    return { store, didSeed: false };
  }
  const now = new Date().toISOString();
  const existingIds = new Set(store.events.map((e) => e.id));
  const candidates: MiscCalendarEvent[] = [
    {
      id: 'trial_rem_yesterday',
      date: addDaysIso(todayIso, -1),
      title: 'تجربة تذكير (أمس)',
      note: 'مناسبة تجريبية لاختبار نافذة التذكير — اضغط «شكراً» لإسكاتها نهائياً، أو اضغط × لتظهر مجدداً عند إعادة فتح البرنامج.',
      categoryId: 'note',
      color: 'rose',
      recurrence: 'once',
      pinCountdown: false,
      highlightCell: true,
      isStarred: false,
      isDone: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'trial_rem_today',
      date: todayIso,
      title: 'تجربة تذكير (اليوم)',
      note: 'مناسبة تجريبية لليوم — جرّب إغلاق النافذة (×) وإعادة فتح البرنامج، أو اضغط «شكراً» لإخفائها للأبد.',
      categoryId: 'note',
      color: 'amber',
      recurrence: 'once',
      pinCountdown: true,
      highlightCell: true,
      isStarred: false,
      isDone: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'trial_rem_tomorrow',
      date: addDaysIso(todayIso, 1),
      title: 'تجربة تذكير (غداً)',
      note: 'مناسبة تجريبية للغد — يمكنك حذفها لاحقاً من التقويم في تبويب Misc.',
      categoryId: 'note',
      color: 'emerald',
      recurrence: 'once',
      pinCountdown: true,
      highlightCell: true,
      isStarred: false,
      isDone: false,
      createdAt: now,
      updatedAt: now,
    },
  ];
  const toAdd = candidates.filter((c) => !existingIds.has(c.id));
  return {
    store: {
      ...store,
      events: [...store.events, ...toAdd],
      reminderTrialSeeded: true,
    },
    didSeed: true,
  };
}
