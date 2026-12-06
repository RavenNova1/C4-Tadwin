import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMatnWordDiff,
  formatHadithForMasala,
  getTierVisualMeta,
} from './hadithHelpers';

test('getTierVisualMeta maps Taqrib narrator tiers cleanly', () => {
  assert.equal(getTierVisualMeta(1).group, 'strong');
  assert.equal(getTierVisualMeta(3).label, 'ثقة');
  assert.equal(getTierVisualMeta(4).group, 'fair');
  assert.equal(getTierVisualMeta(8).group, 'caution');
  assert.equal(getTierVisualMeta(10).group, 'weak');
  assert.equal(getTierVisualMeta(15).group, 'unknown');
});

test('computeMatnWordDiff ignores tashkeel and highlights real wording additions', () => {
  const segs = computeMatnWordDiff('إِنَّمَا الأَعْمَالُ بِالنِّيَّاتِ', 'إنما الأعمال بالنية الحسنة');
  assert.equal(segs[0].kind, 'same');
  assert.ok(segs.some((s) => s.kind === 'added' && s.text.includes('الحسنة')));
});

test('formatHadithForMasala includes source and optional cross-book takhreej summary', () => {
  const text = formatHadithForMasala(
    {
      id: 5,
      bookName: 'صحيح البخاري',
      chapterTitle: 'صحيح البخاري - بدء الوحي',
      hadithTxt: 'حدثنا الحميدي... إنما الأعمال بالنيات',
      matn: 'إِنَّمَا الْأَعْمَالُ بِالنِّيَّاتِ',
      takhreej: [
        {
          id: 5,
          isCurrent: true,
          bookId: 1,
          bookName: 'صحيح البخاري',
          bookShortName: 'البخاري',
          chapterTitle: '',
          hadithTxt: '',
          matn: '',
          chainCount: 1,
          worstTier: 1,
          worstTierLabel: 'صحابي',
        },
        {
          id: 102,
          isCurrent: false,
          bookId: 2,
          bookName: 'صحيح مسلم',
          bookShortName: 'مسلم',
          chapterTitle: '',
          hadithTxt: '',
          matn: '',
          chainCount: 1,
          worstTier: 1,
          worstTierLabel: 'صحابي',
        },
      ],
    },
    { matnOnly: true, includeTakhreej: true }
  );
  assert.ok(text.includes('إِنَّمَا الْأَعْمَالُ بِالنِّيَّاتِ'));
  assert.ok(text.includes('صحيح البخاري - بدء الوحي'));
  assert.ok(text.includes('أخرجه أيضاً مسلم'));
});
