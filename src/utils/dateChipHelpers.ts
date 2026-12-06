export type DateCalendarMode = 'hijri' | 'gregorian' | 'dual';
export type DateDisplayFormat = 'numeric' | 'full' | 'weekday' | 'compact_dual';
export type DateNumeralStyle = 'arabic-indic' | 'western';

export interface HijriDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..30
  monthName: string;
  weekdayName: string;
}

export interface GregorianDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  monthName: string;
  weekdayName: string;
}

export interface DateChipAttributes {
  isoDate: string; // YYYY-MM-DD (Gregorian canonical date)
  calendarMode: DateCalendarMode;
  format: DateDisplayFormat;
  numeralStyle: DateNumeralStyle;
  label?: string;
}

export const HIJRI_MONTHS_AR: readonly string[] = [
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

export const GREGORIAN_MONTHS_AR: readonly string[] = [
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

export const WEEKDAYS_AR: readonly string[] = [
  'الأحد',
  'الاثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
];

const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

export function toArabicIndicNumerals(input: string | number): string {
  return String(input).replace(/[0-9]/g, (d) => ARABIC_INDIC_DIGITS[Number(d)]);
}

export function toWesternNumerals(input: string | number): string {
  return String(input)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function applyNumeralStyle(input: string, style: DateNumeralStyle): string {
  return style === 'western' ? toWesternNumerals(input) : toArabicIndicNumerals(input);
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function getTodayIsoDate(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function parseIsoDateParts(isoDate: string): { year: number; month: number; day: number } | null {
  const clean = toWesternNumerals(String(isoDate || '')).trim();
  const match = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function normalizeIsoDate(isoDate?: string | null): string {
  const parsed = parseIsoDateParts(isoDate || '');
  if (!parsed) return getTodayIsoDate();
  return `${String(parsed.year).padStart(4, '0')}-${pad2(parsed.month)}-${pad2(parsed.day)}`;
}

// Tabular Islamic calendar fallback (Kuwaiti algorithm) for dates outside Intl's Umm al-Qura range
function gregorianToTabularHijri(year: number, month: number, day: number): { year: number; month: number; day: number } {
  let y = year;
  let m = month;
  if (m < 3) {
    y -= 1;
    m += 12;
  }
  const a = Math.floor(y / 100);
  const b = 2 - a + Math.floor(a / 4);
  const jd =
    Math.floor(365.25 * (y + 4716)) +
    Math.floor(30.6001 * (m + 1)) +
    day +
    b -
    1524;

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
  const hMonth = Math.floor((24 * l) / 709);
  const hDay = l - Math.floor((709 * hMonth) / 24);
  const hYear = 30 * n + j - 30;
  return {
    year: hYear,
    month: Math.min(12, Math.max(1, hMonth)),
    day: Math.min(30, Math.max(1, hDay)),
  };
}

function tabularHijriToJulianDay(hYear: number, hMonth: number, hDay: number): number {
  return (
    Math.floor((11 * hYear + 3) / 30) +
    354 * hYear +
    30 * hMonth -
    Math.floor((hMonth - 1) / 2) +
    hDay +
    1948440 -
    385
  );
}

function julianDayToIsoDate(jd: number): string {
  const l = jd + 68569;
  const n = Math.floor((4 * l) / 146097);
  const l2 = l - Math.floor((146097 * n + 3) / 4);
  const i = Math.floor((4000 * (l2 + 1)) / 1461001);
  const l3 = l2 - Math.floor((1461 * i) / 4) + 31;
  const j = Math.floor((80 * l3) / 2447);
  const day = l3 - Math.floor((2447 * j) / 80);
  const l4 = Math.floor(j / 11);
  const month = j + 2 - 12 * l4;
  const year = 100 * (n - 49) + i + l4;
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

let cachedUmmAlQuraFmt: Intl.DateTimeFormat | null | undefined;
function getUmmAlQuraFormatter(): Intl.DateTimeFormat | null {
  if (cachedUmmAlQuraFmt !== undefined) return cachedUmmAlQuraFmt;
  try {
    const fmt = new Intl.DateTimeFormat('en-US-u-ca-islamic-umalqura', {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    });
    // Verify the runtime actually honors islamic-umalqura (year for 2026 should be ~1447-1448, not 2026)
    const testParts = fmt.formatToParts(new Date(Date.UTC(2026, 10, 26, 12, 0, 0)));
    const yr = Number(testParts.find((p) => p.type === 'year')?.value || '0');
    cachedUmmAlQuraFmt = yr >= 1400 && yr <= 1500 ? fmt : null;
  } catch {
    cachedUmmAlQuraFmt = null;
  }
  return cachedUmmAlQuraFmt;
}

export function getGregorianDateParts(isoDate: string): GregorianDateParts {
  const safeIso = normalizeIsoDate(isoDate);
  const parsed = parseIsoDateParts(safeIso)!;
  const utc = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, 12, 0, 0));
  const weekdayName = WEEKDAYS_AR[utc.getUTCDay()] || WEEKDAYS_AR[0];
  const monthName = GREGORIAN_MONTHS_AR[parsed.month - 1] || '';
  return {
    year: parsed.year,
    month: parsed.month,
    day: parsed.day,
    monthName,
    weekdayName,
  };
}

/**
 * Converts a canonical Gregorian ISO date (`YYYY-MM-DD`) to accurate Umm al-Qura Hijri parts.
 */
export function gregorianToHijri(isoDate: string): HijriDateParts {
  const safeIso = normalizeIsoDate(isoDate);
  const parsed = parseIsoDateParts(safeIso)!;
  const utc = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, 12, 0, 0));
  const weekdayName = WEEKDAYS_AR[utc.getUTCDay()] || WEEKDAYS_AR[0];

  const fmt = getUmmAlQuraFormatter();
  if (fmt) {
    try {
      const parts = fmt.formatToParts(utc);
      const y = Number(toWesternNumerals(parts.find((p) => p.type === 'year')?.value || '0'));
      const m = Number(toWesternNumerals(parts.find((p) => p.type === 'month')?.value || '0'));
      const d = Number(toWesternNumerals(parts.find((p) => p.type === 'day')?.value || '0'));
      if (y > 0 && m >= 1 && m <= 12 && d >= 1 && d <= 30) {
        return {
          year: y,
          month: m,
          day: d,
          monthName: HIJRI_MONTHS_AR[m - 1] || '',
          weekdayName,
        };
      }
    } catch {
      // Fall back to tabular conversion below
    }
  }

  const tab = gregorianToTabularHijri(parsed.year, parsed.month, parsed.day);
  return {
    ...tab,
    monthName: HIJRI_MONTHS_AR[tab.month - 1] || '',
    weekdayName,
  };
}

/**
 * Converts a Hijri date (year, month 1..12, day 1..30) to its exact Gregorian ISO date (`YYYY-MM-DD`)
 * matching `gregorianToHijri` (Umm al-Qura) cleanly in both directions.
 */
export function hijriToGregorian(hYear: number, hMonth: number, hDay: number): string {
  const safeYear = Math.max(1, Math.min(2500, Math.floor(hYear || 1447)));
  const safeMonth = Math.max(1, Math.min(12, Math.floor(hMonth || 1)));
  const safeDay = Math.max(1, Math.min(30, Math.floor(hDay || 1)));

  const approxJd = tabularHijriToJulianDay(safeYear, safeMonth, safeDay);
  const approxIso = julianDayToIsoDate(approxJd);

  const fmt = getUmmAlQuraFormatter();
  if (!fmt) {
    return approxIso;
  }

  // Exact search around approxJd (±15 days) to match Intl Umm al-Qura precisely
  const targetScore = safeYear * 400 + safeMonth * 32 + safeDay;
  let bestIso = approxIso;
  let bestDelta = Number.POSITIVE_INFINITY;

  for (let offset = -15; offset <= 15; offset++) {
    const candidateIso = julianDayToIsoDate(approxJd + offset);
    const h = gregorianToHijri(candidateIso);
    if (h.year === safeYear && h.month === safeMonth && h.day === safeDay) {
      return candidateIso;
    }
    const score = h.year * 400 + h.month * 32 + h.day;
    const delta = Math.abs(score - targetScore);
    if (delta < bestDelta) {
      bestDelta = delta;
      bestIso = candidateIso;
    }
  }

  return bestIso;
}

function formatSingleCalendar(
  isoDate: string,
  calendar: 'hijri' | 'gregorian',
  format: DateDisplayFormat,
  numeralStyle: DateNumeralStyle
): string {
  if (calendar === 'hijri') {
    const h = gregorianToHijri(isoDate);
    let raw: string;
    if (format === 'numeric') {
      raw = `${h.year}/${pad2(h.month)}/${pad2(h.day)} هـ`;
    } else if (format === 'weekday') {
      raw = `${h.weekdayName} ${h.day} ${h.monthName} ${h.year} هـ`;
    } else {
      raw = `${h.day} ${h.monthName} ${h.year} هـ`;
    }
    return applyNumeralStyle(raw, numeralStyle);
  }

  const g = getGregorianDateParts(isoDate);
  let raw: string;
  if (format === 'numeric') {
    raw = `${g.year}/${pad2(g.month)}/${pad2(g.day)} م`;
  } else if (format === 'weekday') {
    raw = `${g.weekdayName} ${g.day} ${g.monthName} ${g.year} م`;
  } else {
    raw = `${g.day} ${g.monthName} ${g.year} م`;
  }
  return applyNumeralStyle(raw, numeralStyle);
}

/**
 * Formats an inline `dateChip` label for any combination of calendar mode, display format, and numeral style.
 */
export function formatDateChipLabel(
  isoDate: string,
  calendarMode: DateCalendarMode = 'hijri',
  format: DateDisplayFormat = 'full',
  numeralStyle: DateNumeralStyle = 'arabic-indic'
): string {
  const safeIso = normalizeIsoDate(isoDate);
  if (format === 'compact_dual' || calendarMode === 'dual') {
    const innerFormat: DateDisplayFormat =
      format === 'compact_dual' ? 'full' : format;
    const hijriStr = formatSingleCalendar(safeIso, 'hijri', innerFormat, numeralStyle);
    const gregStr = formatSingleCalendar(
      safeIso,
      'gregorian',
      innerFormat === 'weekday' ? 'full' : innerFormat,
      numeralStyle
    );
    return `${hijriStr} / ${gregStr}`;
  }

  return formatSingleCalendar(safeIso, calendarMode, format, numeralStyle);
}

/**
 * Returns the opposite calendar equivalent shown when hovering over an inline `dateChip`.
 */
export function formatOppositeCalendarTooltip(
  isoDate: string,
  calendarMode: DateCalendarMode = 'hijri',
  numeralStyle: DateNumeralStyle = 'arabic-indic'
): { title: string; value: string; weekday: string } {
  const safeIso = normalizeIsoDate(isoDate);
  const g = getGregorianDateParts(safeIso);
  if (calendarMode === 'gregorian') {
    return {
      title: 'المقابل الهجري (أم القرى)',
      value: formatSingleCalendar(safeIso, 'hijri', 'weekday', numeralStyle),
      weekday: g.weekdayName,
    };
  }
  if (calendarMode === 'hijri') {
    return {
      title: 'المقابل الميلادي',
      value: formatSingleCalendar(safeIso, 'gregorian', 'weekday', numeralStyle),
      weekday: g.weekdayName,
    };
  }
  return {
    title: 'التقويم المزدوج (أم القرى / ميلادي)',
    value: `${formatSingleCalendar(safeIso, 'hijri', 'numeric', numeralStyle)} • ${formatSingleCalendar(safeIso, 'gregorian', 'numeric', numeralStyle)}`,
    weekday: g.weekdayName,
  };
}
