import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBulkToggleNodeFromDrafts,
  buildDraftDocFromLegacyNotes,
  buildTipTapNodesFromDraftText,
  computeDraftWordCount,
  countActiveDraftNotes,
  createMasalaDraftNote,
  extractPlainTextFromDraftDoc,
  filterMasalaDraftNotes,
  formatDraftsAsPlainText,
  hasNonEmptyDraftDoc,
  moveMasalaDraftNote,
  normalizeMasalaDraftNotes,
  parseDraftPaperStorageJson,
  parseGlobalDraftNotesJson,
  sortMasalaDraftNotes,
} from './masalaDraftHelpers';

test('normalizeMasalaDraftNotes filters empty items and deduplicates ids cleanly', () => {
  const result = normalizeMasalaDraftNotes([
    null,
    { id: 'd1', text: '   ', title: '' },
    { id: 'd1', text: 'مراجعة كلام ابن القيم في المدارج', color: 'amber', pinned: true },
    { id: 'd1', text: 'تخريج الحديث من صحيح مسلم', done: true },
    { text: 'ملاحظة بدون معرف', color: 'unknown-color' },
  ]);

  assert.equal(result.length, 3);
  assert.equal(result[0].id, 'd1');
  assert.equal(result[0].color, 'amber');
  assert.equal(result[0].pinned, true);
  assert.equal(result[1].id, 'd1_4');
  assert.equal(result[1].done, true);
  assert.equal(result[2].id, 'draft_5');
  assert.equal(result[2].color, 'default');
});

test('sortMasalaDraftNotes puts pinned items first and done items last in pinned-order mode', () => {
  const a = createMasalaDraftNote('نشطة عادية', { nowIso: '2026-12-01T10:00:00Z' });
  const b = { ...createMasalaDraftNote('منجزة', { nowIso: '2026-12-02T10:00:00Z' }), done: true };
  const c = createMasalaDraftNote('مثبتة', { pinned: true, nowIso: '2026-12-03T10:00:00Z' });

  const sorted = sortMasalaDraftNotes([a, b, c], 'pinned-order');
  assert.deepEqual(
    sorted.map((item) => item.text),
    ['مثبتة', 'نشطة عادية', 'منجزة']
  );

  const sortedNewest = sortMasalaDraftNotes([a, b, c], 'newest');
  assert.deepEqual(
    sortedNewest.map((item) => item.text),
    ['مثبتة', 'منجزة', 'نشطة عادية']
  );
});

test('filterMasalaDraftNotes handles search query, status filters, and colors', () => {
  const n1 = createMasalaDraftNote('تحرير المسألة الأصولية', { title: 'الأصول', color: 'emerald' });
  const n2 = { ...createMasalaDraftNote('مراجعة الحاشية', { color: 'amber', pinned: true }), done: true };
  const n3 = createMasalaDraftNote('الرد على الشبهة الثانية', { color: 'rose', pinned: true });

  assert.equal(filterMasalaDraftNotes([n1, n2, n3], { filter: 'active' }).length, 2);
  assert.equal(filterMasalaDraftNotes([n1, n2, n3], { filter: 'done' }).length, 1);
  assert.equal(filterMasalaDraftNotes([n1, n2, n3], { filter: 'pinned' }).length, 2);
  assert.equal(filterMasalaDraftNotes([n1, n2, n3], { color: 'rose' }).length, 1);
  assert.equal(filterMasalaDraftNotes([n1, n2, n3], { query: 'الأصول' }).length, 1);
  assert.equal(countActiveDraftNotes([n1, n2, n3]), 2);
});

test('moveMasalaDraftNote swaps adjacent notes and preserves bounds', () => {
  const n1 = createMasalaDraftNote('1');
  const n2 = createMasalaDraftNote('2');
  const n3 = createMasalaDraftNote('3');

  const movedDown = moveMasalaDraftNote([n1, n2, n3], n1.id, 'down');
  assert.deepEqual(
    movedDown.map((n) => n.text),
    ['2', '1', '3']
  );

  const atTop = moveMasalaDraftNote([n1, n2, n3], n1.id, 'up');
  assert.deepEqual(
    atTop.map((n) => n.text),
    ['1', '2', '3']
  );
});

test('buildTipTapNodesFromDraftText creates valid TipTap paragraph, quote, benefit, and toggle nodes', () => {
  const paras = buildTipTapNodesFromDraftText('السطر الأول\nالسطر الثاني', 'paragraph');
  assert.equal(paras.length, 2);
  assert.equal(paras[0].type, 'paragraph');

  const quote = buildTipTapNodesFromDraftText('نص النقل', 'quote', { source: 'الرسالة' });
  assert.equal(quote[0].type, 'scholarlyQuote');
  assert.equal(quote[0].attrs.source, 'الرسالة');

  const benefit = buildTipTapNodesFromDraftText('فائدة مهمة', 'benefit');
  assert.equal(benefit[0].type, 'callout');
  assert.equal(benefit[0].attrs.type, 'benefit');

  const toggle = buildTipTapNodesFromDraftText('عنوان المطوية\nمحتوى المطوية', 'toggle');
  assert.equal(toggle[0].type, 'toggle');
  assert.equal(toggle[0].attrs.title, 'عنوان المطوية');
  assert.equal(toggle[0].content[0].type, 'toggleTitle');
  assert.equal(toggle[0].content[1].type, 'toggleBody');
  assert.equal(toggle[0].content[1].content[0].content[0].text, 'محتوى المطوية');
});

test('buildBulkToggleNodeFromDrafts skips done notes and returns null when none remain', () => {
  const doneOnly = [{ ...createMasalaDraftNote('منتهية'), done: true }];
  assert.equal(buildBulkToggleNodeFromDrafts(doneOnly), null);

  const active = createMasalaDraftNote('تفصيل مهم', { title: 'تنبيه' });
  const toggle = buildBulkToggleNodeFromDrafts([doneOnly[0], active], 'ملخص المسودة', false);
  assert.ok(toggle);
  assert.equal(toggle.type, 'toggle');
  assert.equal(toggle.attrs.open, false);
  assert.equal(toggle.attrs.title, 'ملخص المسودة');
  assert.equal(toggle.content[1].type, 'toggleBody');
  assert.ok(toggle.content[1].content.length >= 2);
});

test('parseGlobalDraftNotesJson and formatDraftsAsPlainText handle invalid JSON safely', () => {
  assert.deepEqual(parseGlobalDraftNotesJson('not json'), []);
  const n = createMasalaDraftNote('نقطة واحدة', { title: 'تمهيد' });
  const serialized = JSON.stringify([n]);
  const parsed = parseGlobalDraftNotesJson(serialized);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, 'تمهيد');
  assert.match(formatDraftsAsPlainText(parsed), /تمهيد/);
});

test('rich TipTap draft paper helpers extract text, count words, and migrate legacy notes cleanly', () => {
  const legacy = [
    createMasalaDraftNote('الفقرة الأولى\nالفقرة الثانية', { title: 'مدخل' }),
  ];
  const migratedDoc = buildDraftDocFromLegacyNotes(legacy);
  assert.equal(migratedDoc.type, 'doc');
  assert.equal(hasNonEmptyDraftDoc(migratedDoc), true);
  assert.equal(
    extractPlainTextFromDraftDoc(migratedDoc),
    'مدخل\nالفقرة الأولى\nالفقرة الثانية'
  );
  assert.equal(computeDraftWordCount(extractPlainTextFromDraftDoc(migratedDoc)), 5);

  assert.equal(hasNonEmptyDraftDoc({ type: 'doc', content: [{ type: 'paragraph' }] }), false);

  const parsedPaper = parseDraftPaperStorageJson(
    JSON.stringify({ doc: migratedDoc, plainText: 'نص محفوظ' })
  );
  assert.equal(parsedPaper.doc?.type, 'doc');
  assert.equal(parsedPaper.plainText, 'نص محفوظ');
});
