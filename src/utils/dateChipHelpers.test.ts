import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDateChipLabel,
  formatOppositeCalendarTooltip,
  gregorianToHijri,
  hijriToGregorian,
  toArabicIndicNumerals,
  toWesternNumerals,
} from './dateChipHelpers';

test('gregorianToHijri and hijriToGregorian round-trip cleanly using Umm al-Qura', () => {
  const samples = ['2026-11-26', '2025-03-01', '2024-06-16', '2020-01-15', '2028-08-22'];
  for (const iso of samples) {
    const h = gregorianToHijri(iso);
    assert.ok(h.year >= 1441 && h.year <= 1455, `unexpected hijri year ${h.year} for ${iso}`);
    assert.ok(h.month >= 1 && h.month <= 12);
    assert.ok(h.day >= 1 && h.day <= 30);
    assert.ok(h.monthName.length > 0);
    assert.ok(h.weekdayName.length > 0);

    const roundTrip = hijriToGregorian(h.year, h.month, h.day);
    assert.equal(roundTrip, iso, `round-trip failed for ${iso} -> ${h.year}-${h.month}-${h.day} -> ${roundTrip}`);
  }
});

test('formatDateChipLabel supports Hijri, Gregorian, Dual, all formats, and Arabic-Indic vs Western numerals', () => {
  const iso = '2026-11-26';
  const h = gregorianToHijri(iso);

  const numericHijriAr = formatDateChipLabel(iso, 'hijri', 'numeric', 'arabic-indic');
  assert.ok(numericHijriAr.includes('هـ'));
  assert.equal(toWesternNumerals(numericHijriAr), `${h.year}/${String(h.month).padStart(2, '0')}/${String(h.day).padStart(2, '0')} هـ`);

  const fullHijriWestern = formatDateChipLabel(iso, 'hijri', 'full', 'western');
  assert.equal(fullHijriWestern, `${h.day} ${h.monthName} ${h.year} هـ`);

  const weekdayGreg = formatDateChipLabel(iso, 'gregorian', 'weekday', 'arabic-indic');
  assert.equal(weekdayGreg, 'الخميس ٢٦ نوفمبر ٢٠٢٦ م');

  const compactDual = formatDateChipLabel(iso, 'hijri', 'compact_dual', 'arabic-indic');
  assert.ok(compactDual.includes(' / '));
  assert.ok(compactDual.includes('هـ'));
  assert.ok(compactDual.includes('٢٦ نوفمبر ٢٠٢٦ م'));

  const dualNumeric = formatDateChipLabel(iso, 'dual', 'numeric', 'western');
  assert.ok(dualNumeric.includes(' / 2026/11/26 م'));
});

test('formatOppositeCalendarTooltip returns opposite calendar equivalent', () => {
  const iso = '2026-11-26';
  const oppFromHijri = formatOppositeCalendarTooltip(iso, 'hijri', 'arabic-indic');
  assert.equal(oppFromHijri.title, 'المقابل الميلادي');
  assert.ok(oppFromHijri.value.includes('٢٦ نوفمبر ٢٠٢٦ م'));

  const oppFromGreg = formatOppositeCalendarTooltip(iso, 'gregorian', 'western');
  assert.equal(oppFromGreg.title, 'المقابل الهجري (أم القرى)');
  assert.ok(oppFromGreg.value.includes('هـ'));
});

test('numeral helpers convert bidirectionally without altering surrounding Arabic text', () => {
  assert.equal(toArabicIndicNumerals('1448/06/15 هـ'), '١٤٤٨/٠٦/١٥ هـ');
  assert.equal(toWesternNumerals('١٤٤٨/٠٦/١٥ هـ'), '1448/06/15 هـ');
});
