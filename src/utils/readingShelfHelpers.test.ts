import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addShelfItem,
  addShelfItemsFromPdfs,
  buildBookmarkFromShelfItem,
  computeShelfStats,
  cycleShelfUrgency,
  deriveTitleFromPdfFilename,
  moveShelfItem,
  reorderShelfItems,
  sanitizeReadingShelf,
  updateShelfItem,
} from './readingShelfHelpers';

test('deriveTitleFromPdfFilename cleans Windows/POSIX paths and underscores', () => {
  assert.equal(
    deriveTitleFromPdfFilename('C:\\Books\\شرح_الأصول_الثلاثة.pdf'),
    'شرح الأصول الثلاثة'
  );
  assert.equal(deriveTitleFromPdfFilename('/home/u/Al-Wasitiyyah.PDF'), 'Al - Wasitiyyah');
});

test('addShelfItem and addShelfItemsFromPdfs support name-only, bulk PDF import, and deduplication', () => {
  const first = addShelfItem([], { title: 'مدارج السالكين', urgency: 'now' });
  assert.equal(first.items.length, 1);
  assert.equal(first.created.localPdfPath, undefined);

  const bulk = addShelfItemsFromPdfs(first.items, [
    { filePath: 'D:\\PDFs\\كتاب_التوحيد.pdf', pdfPageCount: 210 },
    { filePath: 'D:\\PDFs\\كتاب_التوحيد.pdf', pdfPageCount: 210 }, // duplicate skipped
    { filePath: 'D:\\PDFs\\زاد_المعاد.pdf', displayName: 'زاد المعاد في هدي خير العباد', pdfPageCount: 540 },
  ]);

  assert.equal(bulk.addedCount, 2);
  assert.equal(bulk.skippedCount, 1);
  assert.equal(bulk.items.length, 3);

  const stats = computeShelfStats(bulk.items);
  assert.deepEqual(stats, { total: 3, withPdf: 2, withoutPdf: 1, pinned: 0 });
});

test('updateShelfItem, reorderShelfItems, sanitizeReadingShelf, and buildBookmarkFromShelfItem work cleanly', () => {
  const a = addShelfItem([], { title: 'كتاب أ', spineColor: 'crimson' }).items;
  const b = addShelfItem(a, { title: 'كتاب ب', spineColor: 'emerald', localPdfPath: 'C:\\b.pdf' }).items;
  const idA = b.find((x) => x.title === 'كتاب أ')!.id;
  const idB = b.find((x) => x.title === 'كتاب ب')!.id;

  const updated = updateShelfItem(b, idA, { pinned: true, urgency: cycleShelfUrgency('now') });
  assert.equal(updated.find((x) => x.id === idA)?.pinned, true);
  assert.equal(updated.find((x) => x.id === idA)?.urgency, 'week');

  const reordered = reorderShelfItems(updated, idA, idB, 'after');
  assert.equal(reordered[0].id, idB);
  assert.equal(reordered[1].id, idA);
  assert.deepEqual(reordered.map((x) => x.order), [0, 1]);

  const clean = sanitizeReadingShelf([
    ...reordered,
    { id: 'bad', title: '   ' },
  ]);
  assert.equal(clean.length, 2);

  const promoted = buildBookmarkFromShelfItem(reordered[0], {
    'كتاب ب': { type: 'item', category: 'عام', page: '0', juz: '' },
  });
  assert.equal(promoted.key, 'كتاب ب (2)');
  assert.equal(promoted.bookmark.localPdfPath, 'C:\\b.pdf');
});

test('moveShelfItem moves books cleanly across priority columns and preserves order', () => {
  const a = addShelfItem([], { title: 'كتاب 1', urgency: 'soon' }).items;
  const b = addShelfItem(a, { title: 'كتاب 2', urgency: 'now' }).items;
  const c = addShelfItem(b, { title: 'كتاب 3', urgency: 'now' }).items;
  const id1 = c.find((x) => x.title === 'كتاب 1')!.id;
  const id2 = c.find((x) => x.title === 'كتاب 2')!.id;

  const moved = moveShelfItem(c, id1, 'now', id2, 'before');
  const nowCol = moved.filter((x) => x.urgency === 'now').sort((x, y) => x.order - y.order);
  assert.equal(nowCol.length, 3);
  assert.equal(nowCol[1].id, id1);
  assert.equal(nowCol[2].id, id2);
  assert.equal(moved.filter((x) => x.urgency === 'soon').length, 0);
});
