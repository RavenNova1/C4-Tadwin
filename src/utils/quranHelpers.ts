export interface QuranSurahMeta {
  number: number;
  name: string;
  namePlain: string;
  revelationType: 'meccan' | 'medinan';
  ayahCount: number;
}

export interface QuranAyah {
  surah: number;
  ayah: number;
  textUthmani: string;
  textPlain: string;
}

export interface QuranDataset {
  surahs: QuranSurahMeta[];
  ayat: QuranAyah[];
}

export interface QuranVerseInsertionPayload {
  surah: number;
  surahName: string;
  ayahStart: number;
  ayahEnd: number;
  text: string;
  withTashkeel: boolean;
  size?: QuranVerseSize;
}

export interface QuranSearchResult {
  kind: 'range' | 'ayah';
  surah: number;
  surahName: string;
  ayahStart: number;
  ayahEnd: number;
  textUthmani: string;
  textPlain: string;
  matchScore: number;
}

export interface ParsedQuranReference {
  surah: QuranSurahMeta;
  ayahStart: number;
  ayahEnd: number;
  isRange: boolean;
  isWholeSurahQuery: boolean;
}

export const BISMILLAH_UTHMANI = 'بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ';
export const BISMILLAH_PLAIN = 'بسم الله الرحمن الرحيم';

const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'] as const;

export function toArabicIndicDigits(value: number | string): string {
  return String(value).replace(/\d/g, (d) => ARABIC_INDIC_DIGITS[Number(d)] ?? d);
}

export function normalizeArabicDigits(input: string): string {
  return String(input || '')
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0));
}

/**
 * Strips all Arabic tashkeel/diacritics, Uthmani pause signs, tatweel, and normalizes
 * hamza forms, ta marbuta, and alef maksura for resilient instant Quran search.
 */
export function normalizeQuranSearchText(input: string): string {
  return normalizeArabicDigits(String(input || ''))
    .toLowerCase()
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u08D3-\u08FF]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}\s:-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatQuranVerseCitation(
  surahName: string,
  ayahStart: number,
  ayahEnd?: number
): string {
  const cleanName = String(surahName || '').replace(/^سورة\s+/, '').trim();
  const start = Math.max(1, Math.floor(ayahStart || 1));
  const end = ayahEnd && ayahEnd > start ? Math.floor(ayahEnd) : start;
  const numPart =
    end > start
      ? `${toArabicIndicDigits(start)}-${toArabicIndicDigits(end)}`
      : toArabicIndicDigits(start);
  return `[سورة ${cleanName}: ${numPart}]`;
}

export function formatQuranVersePlainText(payload: {
  surahName: string;
  ayahStart: number;
  ayahEnd?: number;
  text: string;
}): string {
  const text = String(payload.text || '').trim();
  const citation = formatQuranVerseCitation(
    payload.surahName,
    payload.ayahStart,
    payload.ayahEnd
  );
  return `﴿ ${text} ﴾ ${citation}`;
}

export const QURAN_TADABBUR_ID_PREFIX = 'quran_tadabbur_surah_';

export function buildTadabburMasalaId(surahNumber: number): string {
  return `${QURAN_TADABBUR_ID_PREFIX}${surahNumber}`;
}

/**
 * Parses a synthetic Tadabbur Masala ID (`quran_tadabbur_surah_<1..114>`) into its exact Surah number.
 * Returns null if the ID is missing or out of bounds.
 */
export function parseTadabburSurahNumber(targetId?: string | null): number | null {
  if (typeof targetId !== 'string') return null;
  const match = targetId.trim().match(/^quran_tadabbur_surah_(\d{1,3})$/);
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isInteger(num) || num < 1 || num > 114) return null;
  return num;
}

/**
 * Combines a contiguous slice of Ayat with traditional Ayah number ornaments `﴿١﴾`
 * when a multi-ayah range is selected, or returns the single Ayah text directly.
 */
export function joinQuranAyatRange(
  ayat: QuranAyah[],
  withTashkeel: boolean
): string {
  if (!ayat.length) return '';
  if (ayat.length === 1) {
    return withTashkeel ? ayat[0].textUthmani : ayat[0].textPlain;
  }
  return ayat
    .map((a) => {
      const t = withTashkeel ? a.textUthmani : a.textPlain;
      return `${t} ﴿${toArabicIndicDigits(a.ayah)}﴾`;
    })
    .join(' ');
}

function findMatchingSurahByName(
  rawName: string,
  surahs: QuranSurahMeta[]
): QuranSurahMeta | null {
  const clean = normalizeQuranSearchText(rawName)
    .replace(/^سوره\s+/, '')
    .trim();
  if (!clean) return null;

  const withoutAl = clean.startsWith('ال') && clean.length > 3 ? clean.slice(2) : clean;

  // 1. Exact match (with or without leading ال)
  for (const s of surahs) {
    const sn = normalizeQuranSearchText(s.namePlain || s.name);
    const snNoAl = sn.startsWith('ال') ? sn.slice(2) : sn;
    if (sn === clean || snNoAl === clean || snNoAl === withoutAl) {
      return s;
    }
  }

  // 2. Prefix match
  for (const s of surahs) {
    const sn = normalizeQuranSearchText(s.namePlain || s.name);
    const snNoAl = sn.startsWith('ال') ? sn.slice(2) : sn;
    if (sn.startsWith(clean) || snNoAl.startsWith(withoutAl)) {
      return s;
    }
  }

  // 3. Substring match (only when query >= 2 chars)
  if (withoutAl.length >= 2) {
    for (const s of surahs) {
      const sn = normalizeQuranSearchText(s.namePlain || s.name);
      if (sn.includes(withoutAl)) {
        return s;
      }
    }
  }

  return null;
}

/**
 * Parses Quranic references in multiple Arabic & numeric forms:
 * - `2:255`, `٢:٢٥٥`, `2:1-5`, `2 255`
 * - `البقرة 255`, `سورة البقرة 1-5`, `البقرة:255`, `آل عمران 190-191`, `بقرة 255`
 */
export function parseQuranReference(
  rawQuery: string,
  surahs: QuranSurahMeta[]
): ParsedQuranReference | null {
  const normalizedDigits = normalizeArabicDigits(String(rawQuery || '')).trim();
  if (!normalizedDigits) return null;

  // Pattern A: numeric surah:ayah or surah:start-end (e.g. "2:255", "2:1-5", "112:1-4")
  const numericColon = normalizedDigits.match(/^(\d{1,3})\s*[:/]\s*(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?$/);
  if (numericColon) {
    const surahNum = Number(numericColon[1]);
    const start = Number(numericColon[2]);
    const endRaw = numericColon[3] ? Number(numericColon[3]) : start;
    const surah = surahs.find((s) => s.number === surahNum);
    if (!surah) return null;
    if (start < 1 || start > surah.ayahCount) return null;
    const end = Math.min(surah.ayahCount, Math.max(start, endRaw));
    return {
      surah,
      ayahStart: start,
      ayahEnd: end,
      isRange: end > start,
      isWholeSurahQuery: false,
    };
  }

  // Pattern B: Arabic Surah name + ayah or range (e.g. "البقرة 255", "البقرة 1-5", "سورة آل عمران: 190")
  const nameWithNumbers = normalizedDigits.match(
    /^([^\d:]+?)\s*[:\s]\s*(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?$/
  );
  if (nameWithNumbers) {
    const surah = findMatchingSurahByName(nameWithNumbers[1], surahs);
    if (surah) {
      const start = Number(nameWithNumbers[2]);
      const endRaw = nameWithNumbers[3] ? Number(nameWithNumbers[3]) : start;
      if (start >= 1 && start <= surah.ayahCount) {
        const end = Math.min(surah.ayahCount, Math.max(start, endRaw));
        return {
          surah,
          ayahStart: start,
          ayahEnd: end,
          isRange: end > start,
          isWholeSurahQuery: false,
        };
      }
    }
  }

  // Pattern C: Pure Surah name (only if exact or strong match like "الفاتحة", "الإخلاص", "سورة الملك")
  const cleanName = normalizeQuranSearchText(normalizedDigits).replace(/^سوره\s+/, '').trim();
  if (cleanName && !/\d/.test(cleanName)) {
    const exactSurah = surahs.find((s) => {
      const sn = normalizeQuranSearchText(s.namePlain || s.name);
      const snNoAl = sn.startsWith('ال') ? sn.slice(2) : sn;
      const qNoAl = cleanName.startsWith('ال') && cleanName.length > 3 ? cleanName.slice(2) : cleanName;
      return sn === cleanName || snNoAl === qNoAl;
    });
    if (exactSurah) {
      return {
        surah: exactSurah,
        ayahStart: 1,
        ayahEnd: Math.min(exactSurah.ayahCount, 5),
        isRange: false,
        isWholeSurahQuery: true,
      };
    }
  }

  return null;
}

interface IndexedQuranDataset {
  dataset: QuranDataset;
  surahByNumber: Map<number, QuranSurahMeta>;
  ayatBySurah: Map<number, QuranAyah[]>;
  normalizedAyatTexts: string[];
}

const indexedCache = new WeakMap<QuranDataset, IndexedQuranDataset>();

function getIndexedDataset(dataset: QuranDataset): IndexedQuranDataset {
  const existing = indexedCache.get(dataset);
  if (existing) return existing;

  const surahByNumber = new Map<number, QuranSurahMeta>();
  for (const s of dataset.surahs) {
    surahByNumber.set(s.number, s);
  }

  const ayatBySurah = new Map<number, QuranAyah[]>();
  const normalizedAyatTexts: string[] = new Array(dataset.ayat.length);

  for (let i = 0; i < dataset.ayat.length; i++) {
    const a = dataset.ayat[i];
    let list = ayatBySurah.get(a.surah);
    if (!list) {
      list = [];
      ayatBySurah.set(a.surah, list);
    }
    list.push(a);
    normalizedAyatTexts[i] = normalizeQuranSearchText(a.textPlain || a.textUthmani);
  }

  const built: IndexedQuranDataset = {
    dataset,
    surahByNumber,
    ayatBySurah,
    normalizedAyatTexts,
  };
  indexedCache.set(dataset, built);
  return built;
}

export function getSurahAyatFromDataset(
  dataset: QuranDataset,
  surahNumber: number
): QuranAyah[] {
  return getIndexedDataset(dataset).ayatBySurah.get(surahNumber) || [];
}

/**
 * Matches a Surah meta from a pure Arabic Surah name or Surah number (e.g. "الكهف", "سورة البقرة", "18").
 */
export function findSurahByQuery(
  surahs: QuranSurahMeta[],
  rawQuery: string
): QuranSurahMeta | null {
  const normalizedDigits = normalizeArabicDigits(String(rawQuery || '')).trim();
  if (!normalizedDigits) return null;
  if (/^\d{1,3}$/.test(normalizedDigits)) {
    const n = Number(normalizedDigits);
    return surahs.find((s) => s.number === n) || null;
  }
  if (/\d/.test(normalizedDigits)) return null;
  return findMatchingSurahByName(normalizedDigits, surahs);
}

/**
 * Filters Ayat inside a single selected Surah by Ayah number (Western or Arabic-Indic digits)
 * or by normalized tashkeel-free Arabic text.
 */
export function filterSurahAyat(ayat: QuranAyah[], rawQuery: string): QuranAyah[] {
  const trimmed = String(rawQuery || '').trim();
  if (!trimmed) return ayat;

  const digitsOnly = normalizeArabicDigits(trimmed).replace(/\s+/g, '');
  const rangeMatch = digitsOnly.match(/^(\d{1,3})[-–—](\d{1,3})$/);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    return ayat.filter((item) => item.ayah >= lo && item.ayah <= hi);
  }
  if (/^\d{1,3}$/.test(digitsOnly)) {
    const num = Number(digitsOnly);
    const exact = ayat.filter((item) => item.ayah === num);
    if (exact.length > 0) return exact;
    return ayat.filter((item) => String(item.ayah).includes(digitsOnly));
  }

  const normQ = normalizeQuranSearchText(trimmed);
  if (!normQ) return ayat;
  const tokens = normQ.split(' ').filter(Boolean);
  return ayat.filter((item) => {
    const normAyah = normalizeQuranSearchText(item.textPlain || item.textUthmani);
    return tokens.every((tok) => normAyah.includes(tok));
  });
}

/**
 * Builds a clean QuranVerseInsertionPayload for a single Ayah or contiguous range within a Surah,
 * clamping bounds safely and automatically swapping if start > end.
 */
export function buildQuranRangePayload(
  dataset: QuranDataset,
  surahNumber: number,
  rawStart: number,
  rawEnd: number,
  withTashkeel: boolean
): QuranVerseInsertionPayload | null {
  const indexed = getIndexedDataset(dataset);
  const surah = indexed.surahByNumber.get(surahNumber);
  if (!surah) return null;
  const surahAyat = indexed.ayatBySurah.get(surahNumber) || [];
  if (surahAyat.length === 0) return null;

  const maxAyah = surah.ayahCount;
  const clampedA = Math.min(maxAyah, Math.max(1, Math.floor(rawStart || 1)));
  const clampedB = Math.min(maxAyah, Math.max(1, Math.floor(rawEnd || clampedA)));
  const ayahStart = Math.min(clampedA, clampedB);
  const ayahEnd = Math.max(clampedA, clampedB);

  const slice = surahAyat.filter((a) => a.ayah >= ayahStart && a.ayah <= ayahEnd);
  if (slice.length === 0) return null;

  return {
    surah: surah.number,
    surahName: surah.name,
    ayahStart,
    ayahEnd,
    text: joinQuranAyatRange(slice, withTashkeel),
    withTashkeel,
  };
}

/**
 * Searches the offline Quran dataset by reference (`البقرة 255`, `البقرة 1-5`, `2:255`)
 * or by any Arabic words across all 6,236 Ayat (tashkeel-stripped).
 */
export function searchQuranDataset(
  dataset: QuranDataset,
  rawQuery: string,
  limit = 25
): QuranSearchResult[] {
  const indexed = getIndexedDataset(dataset);
  const trimmed = String(rawQuery || '').trim();

  if (!trimmed) {
    // Curated iconic defaults when the popover opens before typing
    const defaults: Array<[number, number, number]> = [
      [1, 1, 7],
      [2, 255, 255],
      [2, 286, 286],
      [3, 190, 191],
      [112, 1, 4],
    ];
    const items: QuranSearchResult[] = [];
    for (const [sNum, start, end] of defaults) {
      const s = indexed.surahByNumber.get(sNum);
      const list = indexed.ayatBySurah.get(sNum) || [];
      const slice = list.filter((a) => a.ayah >= start && a.ayah <= end);
      if (s && slice.length > 0) {
        items.push({
          kind: end > start ? 'range' : 'ayah',
          surah: s.number,
          surahName: s.name,
          ayahStart: start,
          ayahEnd: end,
          textUthmani: joinQuranAyatRange(slice, true),
          textPlain: joinQuranAyatRange(slice, false),
          matchScore: 100,
        });
      }
    }
    return items;
  }

  const results: QuranSearchResult[] = [];
  const seenKeys = new Set<string>();

  // 1. Check direct Surah + Ayah / Range reference first
  const ref = parseQuranReference(trimmed, dataset.surahs);
  if (ref) {
    const surahAyat = indexed.ayatBySurah.get(ref.surah.number) || [];
    if (!ref.isWholeSurahQuery) {
      const slice = surahAyat.filter(
        (a) => a.ayah >= ref.ayahStart && a.ayah <= ref.ayahEnd
      );
      if (slice.length > 0) {
        const key = `${ref.surah.number}:${ref.ayahStart}-${ref.ayahEnd}`;
        seenKeys.add(key);
        results.push({
          kind: ref.isRange ? 'range' : 'ayah',
          surah: ref.surah.number,
          surahName: ref.surah.name,
          ayahStart: ref.ayahStart,
          ayahEnd: ref.ayahEnd,
          textUthmani: joinQuranAyatRange(slice, true),
          textPlain: joinQuranAyatRange(slice, false),
          matchScore: 1000,
        });
        // If single ayah, also offer nearby continuation Ayat below for convenience
        if (!ref.isRange && results.length < limit) {
          for (const a of surahAyat) {
            if (a.ayah > ref.ayahStart && a.ayah <= ref.ayahStart + 3) {
              const k = `${a.surah}:${a.ayah}-${a.ayah}`;
              if (!seenKeys.has(k)) {
                seenKeys.add(k);
                results.push({
                  kind: 'ayah',
                  surah: ref.surah.number,
                  surahName: ref.surah.name,
                  ayahStart: a.ayah,
                  ayahEnd: a.ayah,
                  textUthmani: a.textUthmani,
                  textPlain: a.textPlain,
                  matchScore: 800 - (a.ayah - ref.ayahStart),
                });
              }
            }
          }
        }
        return results.slice(0, limit);
      }
    } else {
      // Exact Surah name typed: show first few Ayat of that Surah, then fall through to also find word matches
      for (const a of surahAyat.slice(0, Math.min(8, surahAyat.length))) {
        const k = `${a.surah}:${a.ayah}-${a.ayah}`;
        seenKeys.add(k);
        results.push({
          kind: 'ayah',
          surah: ref.surah.number,
          surahName: ref.surah.name,
          ayahStart: a.ayah,
          ayahEnd: a.ayah,
          textUthmani: a.textUthmani,
          textPlain: a.textPlain,
          matchScore: 600 - a.ayah,
        });
      }
    }
  }

  // 2. Whole-Quran Arabic text search (tashkeel-stripped)
  const normQuery = normalizeQuranSearchText(trimmed);
  if (normQuery.length < 2) {
    return results.slice(0, limit);
  }
  const tokens = normQuery.split(' ').filter(Boolean);
  const scored: QuranSearchResult[] = [];

  for (let i = 0; i < dataset.ayat.length; i++) {
    const normAyah = indexed.normalizedAyatTexts[i];
    if (!normAyah) continue;

    let allMatch = true;
    for (let t = 0; t < tokens.length; t++) {
      if (!normAyah.includes(tokens[t])) {
        allMatch = false;
        break;
      }
    }
    if (!allMatch) continue;

    const ayah = dataset.ayat[i];
    const key = `${ayah.surah}:${ayah.ayah}-${ayah.ayah}`;
    if (seenKeys.has(key)) continue;

    const surahMeta = indexed.surahByNumber.get(ayah.surah);
    if (!surahMeta) continue;

    let score = 200;
    if (normAyah.includes(normQuery)) {
      score += 180;
      if (normAyah.startsWith(normQuery)) {
        score += 90;
      }
    }
    // Slightly prefer more concise matching ayat
    score -= Math.min(60, Math.floor(normAyah.length / 25));

    scored.push({
      kind: 'ayah',
      surah: ayah.surah,
      surahName: surahMeta.name,
      ayahStart: ayah.ayah,
      ayahEnd: ayah.ayah,
      textUthmani: ayah.textUthmani,
      textPlain: ayah.textPlain,
      matchScore: score,
    });
  }

  scored.sort((a, b) => b.matchScore - a.matchScore || a.surah - b.surah || a.ayahStart - b.ayahStart);
  return [...results, ...scored].slice(0, limit);
}

// Lazy singleton loader — NEVER fetched during initial app boot!
let cachedQuranPromise: Promise<QuranDataset> | null = null;
let cachedQuranData: QuranDataset | null = null;

export function getCachedQuranDataset(): QuranDataset | null {
  return cachedQuranData;
}

/**
 * Releases the in-memory 6,236-Ayah Quran dataset and allows its WeakMap search index
 * to be garbage-collected while idle or away from the Quran workspace.
 * Subsequent calls to `loadQuranDataset()` transparently reload from local disk.
 */
export function releaseQuranDatasetCache(): boolean {
  const hadData = Boolean(cachedQuranData || cachedQuranPromise);
  cachedQuranData = null;
  cachedQuranPromise = null;
  return hadData;
}

export async function loadQuranDataset(): Promise<QuranDataset> {
  if (cachedQuranData) return cachedQuranData;
  if (!cachedQuranPromise) {
    cachedQuranPromise = fetch('/quran/quran.json')
      .then((res) => {
        if (!res.ok) {
          throw new Error(`تعذر تحميل بيانات القرآن الكريم (${res.status})`);
        }
        return res.json() as Promise<QuranDataset>;
      })
      .then((data) => {
        if (!data || !Array.isArray(data.surahs) || !Array.isArray(data.ayat)) {
          throw new Error('بنية ملف القرآن المحلي غير صالحة');
        }
        cachedQuranData = data;
        // Pre-warm search index once
        getIndexedDataset(data);
        return data;
      })
      .catch((err) => {
        cachedQuranPromise = null;
        throw err;
      });
  }
  return cachedQuranPromise;
}

export interface QuranContextAyah {
  surah: number;
  ayah: number;
  text: string;
}

export interface QuranVerseContextResult {
  surah: number;
  surahName: string;
  ayahStart: number;
  ayahEnd: number;
  currentText: string;
  prevAyah: QuranContextAyah | null;
  nextAyah: QuranContextAyah | null;
}

/**
 * Resolves surrounding Quranic context (previous and next Ayat) and formatted range text
 * in either Uthmani (with Tashkeel) or plain Arabic script directly from the local dataset.
 */
export function getQuranVerseContext(
  dataset: QuranDataset,
  surah: number,
  ayahStart: number,
  ayahEnd: number,
  withTashkeel: boolean
): QuranVerseContextResult | null {
  const indexed = getIndexedDataset(dataset);
  const surahMeta = indexed.surahByNumber.get(surah);
  const surahAyat = indexed.ayatBySurah.get(surah) || [];
  if (!surahMeta || surahAyat.length === 0) return null;

  const start = Math.max(1, Math.min(surahMeta.ayahCount, Math.floor(ayahStart || 1)));
  const end = Math.max(start, Math.min(surahMeta.ayahCount, Math.floor(ayahEnd || start)));
  const currentSlice = surahAyat.filter((a) => a.ayah >= start && a.ayah <= end);
  if (currentSlice.length === 0) return null;

  const prev = start > 1 ? surahAyat.find((a) => a.ayah === start - 1) || null : null;
  const next = end < surahMeta.ayahCount ? surahAyat.find((a) => a.ayah === end + 1) || null : null;

  return {
    surah: surahMeta.number,
    surahName: surahMeta.name,
    ayahStart: start,
    ayahEnd: end,
    currentText: joinQuranAyatRange(currentSlice, withTashkeel),
    prevAyah: prev
      ? {
          surah: prev.surah,
          ayah: prev.ayah,
          text: withTashkeel ? prev.textUthmani : prev.textPlain,
        }
      : null,
    nextAyah: next
      ? {
          surah: next.surah,
          ayah: next.ayah,
          text: withTashkeel ? next.textUthmani : next.textPlain,
        }
      : null,
  };
}

export type QuranVerseSize = 'xs' | 'sm' | 'md' | 'lg';

export const QURAN_VERSE_SIZE_ORDER: readonly QuranVerseSize[] = ['xs', 'sm', 'md', 'lg'];

export interface QuranVerseSizePreset {
  id: QuranVerseSize;
  label: string;
  wrapperClass: string;
  fontSizeEm: string;
  lineHeight: number;
  citationClass: string;
  exportMargin: string;
  exportPadding: string;
  exportCitationFontSize: string;
}

export const QURAN_VERSE_SIZE_PRESETS: Record<QuranVerseSize, QuranVerseSizePreset> = {
  xs: {
    id: 'xs',
    label: 'مصغّر',
    wrapperClass: 'my-1 rounded-lg px-2.5 pt-1.5 pb-1',
    fontSizeEm: '0.84em',
    lineHeight: 1.66,
    citationClass: 'mt-0.5 text-[9.5px]',
    exportMargin: '5px 0',
    exportPadding: '6px 10px',
    exportCitationFontSize: '0.75em',
  },
  sm: {
    id: 'sm',
    label: 'مدمج',
    wrapperClass: 'my-1.5 rounded-lg px-3 pt-2 pb-1.5',
    fontSizeEm: '0.92em',
    lineHeight: 1.78,
    citationClass: 'mt-1 text-[10.5px]',
    exportMargin: '8px 0',
    exportPadding: '8px 12px',
    exportCitationFontSize: '0.8em',
  },
  md: {
    id: 'md',
    label: 'متوسط',
    wrapperClass: 'my-2.5 rounded-xl px-4.5 pt-3.5 pb-2.5',
    fontSizeEm: '1.13em',
    lineHeight: 2.12,
    citationClass: 'mt-2 text-[11.5px]',
    exportMargin: '12px 0',
    exportPadding: '13px 17px',
    exportCitationFontSize: '0.86em',
  },
  lg: {
    id: 'lg',
    label: 'موسّع',
    wrapperClass: 'my-3 rounded-xl px-5 pt-4.5 pb-3.5',
    fontSizeEm: '1.25em',
    lineHeight: 2.28,
    citationClass: 'mt-2.5 text-[12px]',
    exportMargin: '14px 0',
    exportPadding: '16px 20px',
    exportCitationFontSize: '0.9em',
  },
};

export function normalizeQuranVerseSize(raw: unknown): QuranVerseSize {
  if (raw === 'xs' || raw === 'sm' || raw === 'md' || raw === 'lg') {
    return raw;
  }
  return 'sm';
}

export function stepQuranVerseSize(
  current: unknown,
  delta: -1 | 1
): QuranVerseSize {
  const norm = normalizeQuranVerseSize(current);
  const idx = QURAN_VERSE_SIZE_ORDER.indexOf(norm);
  const nextIdx = Math.max(0, Math.min(QURAN_VERSE_SIZE_ORDER.length - 1, idx + delta));
  return QURAN_VERSE_SIZE_ORDER[nextIdx];
}

export type TadabburReaderViewMode = 'text' | 'book_pages';

export interface TadabburSurahMemory {
  mode: TadabburReaderViewMode;
  pageNumber?: number;
}

export interface TadabburReaderMemoryState {
  lastSurahNumber: number | null;
  zoomPct: number;
  bySurah: Record<number, TadabburSurahMemory>;
}

export function sanitizeTadabburMemoryState(raw: unknown): TadabburReaderMemoryState {
  const base: TadabburReaderMemoryState = {
    lastSurahNumber: null,
    zoomPct: 100,
    bySurah: {},
  };
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;

  if (
    typeof obj.lastSurahNumber === 'number' &&
    Number.isInteger(obj.lastSurahNumber) &&
    obj.lastSurahNumber >= 1 &&
    obj.lastSurahNumber <= 114
  ) {
    base.lastSurahNumber = obj.lastSurahNumber;
  }

  if (typeof obj.zoomPct === 'number' && Number.isFinite(obj.zoomPct)) {
    base.zoomPct = Math.min(200, Math.max(70, Math.round(obj.zoomPct)));
  }

  if (obj.bySurah && typeof obj.bySurah === 'object' && !Array.isArray(obj.bySurah)) {
    for (const [key, val] of Object.entries(obj.bySurah)) {
      const sNum = Number(key);
      if (!Number.isInteger(sNum) || sNum < 1 || sNum > 114 || !val || typeof val !== 'object') {
        continue;
      }
      const entry = val as Record<string, unknown>;
      const mode: TadabburReaderViewMode =
        entry.mode === 'book_pages' ? 'book_pages' : 'text';
      const pageNumber =
        typeof entry.pageNumber === 'number' &&
        Number.isInteger(entry.pageNumber) &&
        entry.pageNumber >= 1 &&
        entry.pageNumber <= 604
          ? entry.pageNumber
          : undefined;
      base.bySurah[sNum] = pageNumber ? { mode, pageNumber } : { mode };
    }
  }

  return base;
}

export function resolveRestoredPageIndex(
  pages: readonly number[],
  rememberedPage?: number | null
): number {
  if (!Array.isArray(pages) || pages.length === 0) return 0;
  if (typeof rememberedPage !== 'number' || !Number.isInteger(rememberedPage)) return 0;
  const exactIdx = pages.indexOf(rememberedPage);
  if (exactIdx >= 0) return exactIdx;
  if (rememberedPage > pages[pages.length - 1]) return pages.length - 1;
  return 0;
}
