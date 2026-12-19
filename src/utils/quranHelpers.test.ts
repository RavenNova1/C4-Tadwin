import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  QURAN_VERSE_SIZE_PRESETS,
  buildQuranRangePayload,
  buildTadabburMasalaId,
  filterSurahAyat,
  findSurahByQuery,
  formatQuranVerseCitation,
  formatQuranVersePlainText,
  getQuranVerseContext,
  getSurahAyatFromDataset,
  normalizeQuranSearchText,
  normalizeQuranVerseSize,
  parseQuranReference,
  parseTadabburSurahNumber,
  QuranDataset,
  resolveRestoredPageIndex,
  sanitizeTadabburMemoryState,
  searchQuranDataset,
  stepQuranVerseSize,
  toArabicIndicDigits,
} from './quranHelpers';

const quranJsonPath = path.resolve(process.cwd(), 'public', 'quran', 'quran.json');
const dataset: QuranDataset = JSON.parse(fs.readFileSync(quranJsonPath, 'utf8'));

test('offline quran.json contains complete 114 surahs and 6236 ayat', () => {
  assert.equal(dataset.surahs.length, 114);
  assert.equal(dataset.ayat.length, 6236);

  const fatihah = dataset.surahs.find((s) => s.number === 1);
  const baqarah = dataset.surahs.find((s) => s.number === 2);
  const tawbah = dataset.surahs.find((s) => s.number === 9);
  const ikhlas = dataset.surahs.find((s) => s.number === 112);
  const nas = dataset.surahs.find((s) => s.number === 114);

  assert.equal(fatihah?.ayahCount, 7);
  assert.equal(baqarah?.ayahCount, 286);
  assert.equal(tawbah?.ayahCount, 129);
  assert.equal(ikhlas?.ayahCount, 4);
  assert.equal(nas?.ayahCount, 6);
  assert.equal(getSurahAyatFromDataset(dataset, 2).length, 286);
});

test('normalizeQuranSearchText strips tashkeel and normalizes hamzas and digits', () => {
  assert.equal(
    normalizeQuranSearchText('ٱللَّهُ لَآ إِلَٰهَ إِلَّا هُوَ'),
    'الله لا اله الا هو'
  );
  assert.equal(normalizeQuranSearchText('سُورَةُ الْبَقَرَةِ ٢٥٥'), 'سوره البقره 255');
  assert.equal(toArabicIndicDigits(255), '٢٥٥');
});

test('parseQuranReference handles Surah names, ranges, and numeric surah:ayah syntax', () => {
  const r1 = parseQuranReference('البقرة 255', dataset.surahs);
  assert.ok(r1);
  assert.equal(r1.surah.number, 2);
  assert.equal(r1.ayahStart, 255);
  assert.equal(r1.ayahEnd, 255);
  assert.equal(r1.isRange, false);

  const r2 = parseQuranReference('البقرة 1-5', dataset.surahs);
  assert.ok(r2);
  assert.equal(r2.surah.number, 2);
  assert.equal(r2.ayahStart, 1);
  assert.equal(r2.ayahEnd, 5);
  assert.equal(r2.isRange, true);

  const r3 = parseQuranReference('2:255', dataset.surahs);
  assert.ok(r3);
  assert.equal(r3.surah.number, 2);
  assert.equal(r3.ayahStart, 255);

  const r4 = parseQuranReference('٢:١-٥', dataset.surahs);
  assert.ok(r4);
  assert.equal(r4.surah.number, 2);
  assert.equal(r4.ayahStart, 1);
  assert.equal(r4.ayahEnd, 5);
  assert.equal(r4.isRange, true);

  const r5 = parseQuranReference('آل عمران 190-191', dataset.surahs);
  assert.ok(r5);
  assert.equal(r5.surah.number, 3);
  assert.equal(r5.ayahStart, 190);
  assert.equal(r5.ayahEnd, 191);

  assert.equal(parseQuranReference('2:999', dataset.surahs), null);
  assert.equal(parseQuranReference('115:1', dataset.surahs), null);
});

test('searchQuranDataset resolves references, ranges, and tashkeel-free word queries', () => {
  const byRef = searchQuranDataset(dataset, 'البقرة 255');
  assert.ok(byRef.length >= 1);
  assert.equal(byRef[0].surah, 2);
  assert.equal(byRef[0].ayahStart, 255);
  assert.ok(byRef[0].textPlain.includes('الحي القيوم'));

  const byRange = searchQuranDataset(dataset, 'البقرة 1-5');
  assert.ok(byRange.length >= 1);
  assert.equal(byRange[0].kind, 'range');
  assert.equal(byRange[0].ayahStart, 1);
  assert.equal(byRange[0].ayahEnd, 5);
  assert.ok(byRange[0].textPlain.includes('﴿١﴾'));
  assert.ok(byRange[0].textPlain.includes('﴿٥﴾'));

  const byWords = searchQuranDataset(dataset, 'الله لا اله الا هو الحي القيوم');
  assert.ok(byWords.some((r) => r.surah === 2 && r.ayahStart === 255));

  const byImlaiWord = searchQuranDataset(dataset, 'وسع كرسيه السماوات والارض');
  assert.ok(byImlaiWord.some((r) => r.surah === 2 && r.ayahStart === 255));
});

test('formatQuranVerseCitation and formatQuranVersePlainText format cleanly', () => {
  assert.equal(formatQuranVerseCitation('البقرة', 255), '[سورة البقرة: ٢٥٥]');
  assert.equal(formatQuranVerseCitation('البقرة', 1, 5), '[سورة البقرة: ١-٥]');
  assert.equal(
    formatQuranVersePlainText({
      surahName: 'الإخلاص',
      ayahStart: 1,
      ayahEnd: 1,
      text: 'قل هو الله أحد',
    }),
    '﴿ قل هو الله أحد ﴾ [سورة الإخلاص: ١]'
  );
});

test('buildQuranRangePayload, filterSurahAyat, and findSurahByQuery support visual Surah & Ayah picker', () => {
  // Single Ayah
  const single = buildQuranRangePayload(dataset, 2, 255, 255, false);
  assert.ok(single);
  assert.equal(single.surah, 2);
  assert.equal(single.ayahStart, 255);
  assert.equal(single.ayahEnd, 255);
  assert.ok(single.text.includes('الحي القيوم'));
  assert.ok(!single.text.includes('﴿٢٥٥﴾'));

  // Contiguous range with inverted bounds auto-swapped and clamped
  const range = buildQuranRangePayload(dataset, 112, 4, 2, true);
  assert.ok(range);
  assert.equal(range.ayahStart, 2);
  assert.equal(range.ayahEnd, 4);
  assert.ok(range.text.includes('﴿٢﴾'));
  assert.ok(range.text.includes('﴿٤﴾'));

  // Filter inside Surah Al-Baqarah by number, range, and Arabic text
  const baqarahAyat = getSurahAyatFromDataset(dataset, 2);
  assert.equal(filterSurahAyat(baqarahAyat, '255').length, 1);
  assert.equal(filterSurahAyat(baqarahAyat, '٢٥٥')[0].ayah, 255);
  assert.equal(filterSurahAyat(baqarahAyat, '1-5').length, 5);
  assert.ok(filterSurahAyat(baqarahAyat, 'وسع كرسيه').some((a) => a.ayah === 255));

  // findSurahByQuery matches Arabic Surah names and numbers
  assert.equal(findSurahByQuery(dataset.surahs, 'الكهف')?.number, 18);
  assert.equal(findSurahByQuery(dataset.surahs, 'سورة الإخلاص')?.number, 112);
  assert.equal(findSurahByQuery(dataset.surahs, '18')?.number, 18);
  assert.equal(findSurahByQuery(dataset.surahs, 'البقرة 255'), null);
});

test('buildTadabburMasalaId and parseTadabburSurahNumber prevent cross-Surah flush overwrites', () => {
  assert.equal(buildTadabburMasalaId(1), 'quran_tadabbur_surah_1');
  assert.equal(buildTadabburMasalaId(114), 'quran_tadabbur_surah_114');

  assert.equal(parseTadabburSurahNumber('quran_tadabbur_surah_1'), 1);
  assert.equal(parseTadabburSurahNumber('quran_tadabbur_surah_18'), 18);
  assert.equal(parseTadabburSurahNumber('quran_tadabbur_surah_114'), 114);

  // Reject out-of-range or unrelated IDs
  assert.equal(parseTadabburSurahNumber('quran_tadabbur_surah_0'), null);
  assert.equal(parseTadabburSurahNumber('quran_tadabbur_surah_115'), null);
  assert.equal(parseTadabburSurahNumber('quran_tadabbur_surah_abc'), null);
  assert.equal(parseTadabburSurahNumber('mas_12345'), null);
  assert.equal(parseTadabburSurahNumber(undefined), null);
});

test('getQuranVerseContext returns prev/next Ayat and Uthmani vs plain Arabic script', () => {
  const ctxUthmani = getQuranVerseContext(dataset, 2, 255, 255, true);
  assert.ok(ctxUthmani);
  assert.equal(ctxUthmani.prevAyah?.ayah, 254);
  assert.equal(ctxUthmani.nextAyah?.ayah, 256);
  const ctxPlain = getQuranVerseContext(dataset, 2, 255, 255, false);
  assert.ok(ctxPlain);
  assert.notEqual(ctxUthmani.currentText, ctxPlain.currentText);
  assert.ok(normalizeQuranSearchText(ctxUthmani.nextAyah?.text || '').includes('اكراه'));
  assert.ok(ctxPlain.currentText.includes('الله لا إله إلا هو'));
  assert.ok(ctxPlain.nextAyah?.text.includes('لا إكراه في الدين'));

  // Boundary guard at Ayah 1 (no prevAyah)
  const boundary = getQuranVerseContext(dataset, 112, 1, 4, false);
  assert.ok(boundary);
  assert.equal(boundary.prevAyah, null);
  assert.equal(boundary.nextAyah, null);
});

test('QuranVerseSize defaults to compact sm and steps cleanly across xs..lg', () => {
  assert.equal(normalizeQuranVerseSize(undefined), 'sm');
  assert.equal(normalizeQuranVerseSize('invalid'), 'sm');
  assert.equal(normalizeQuranVerseSize('xs'), 'xs');
  assert.equal(stepQuranVerseSize(undefined, -1), 'xs');
  assert.equal(stepQuranVerseSize('xs', -1), 'xs');
  assert.equal(stepQuranVerseSize('sm', 1), 'md');
  assert.equal(stepQuranVerseSize('md', 1), 'lg');
  assert.equal(stepQuranVerseSize('lg', 1), 'lg');
  assert.ok(parseFloat(QURAN_VERSE_SIZE_PRESETS.sm.fontSizeEm) < parseFloat(QURAN_VERSE_SIZE_PRESETS.lg.fontSizeEm));
});

test('sanitizeTadabburMemoryState and resolveRestoredPageIndex remember per-surah page and zoom safely', () => {
  const clean = sanitizeTadabburMemoryState({
    lastSurahNumber: 4,
    zoomPct: 145,
    bySurah: {
      2: { mode: 'book_pages', pageNumber: 28 },
      4: { mode: 'book_pages', pageNumber: 91 },
      999: { mode: 'book_pages', pageNumber: 5 },
    },
  });
  assert.equal(clean.lastSurahNumber, 4);
  assert.equal(clean.zoomPct, 145);
  assert.deepEqual(clean.bySurah[2], { mode: 'book_pages', pageNumber: 28 });
  assert.equal(clean.bySurah[999], undefined);

  const baqarahPages = [2, 3, 4, 28, 49];
  assert.equal(resolveRestoredPageIndex(baqarahPages, 28), 3);
  assert.equal(resolveRestoredPageIndex(baqarahPages, 1), 0);
  assert.equal(resolveRestoredPageIndex(baqarahPages, 99), 4);
});

