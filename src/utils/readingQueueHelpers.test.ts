import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addReadingQueueItem,
  buildBookmarkFromQueueItem,
  deleteReadingQueueItem,
  groupReadingQueueByTier,
  moveReadingQueueItem,
  sanitizeReadingQueue,
  updateReadingQueueItem,
} from './readingQueueHelpers';
import {
  filterAndSortMasail,
  getMasailOrderScopeKey,
  reorderMasailIds,
} from './sidebarStateHelpers';
import {
  filterAndSortBookmarks,
  getBookmarkOrderScopeKey,
  getPdfDisplayFilename,
  isValidLocalPdfPath,
  normalizeLocalPdfPath,
  reorderBookmarkKeys,
  setBookmarkProgress,
} from './bookmarks';
import type { BookmarkData } from '../services/hubApi';
import type { Masala } from '../types';

test('readingQueue: add, update, delete, and sanitize keep sequential order per tier', () => {
  const t1 = new Date('2026-11-27T10:00:00.000Z');
  const r1 = addReadingQueueItem([], { title: 'مدارج السالكين', author: 'ابن القيم', category: 'تزكية وآداب', tier: 'urgent', totalPages: '1200' }, t1);
  const r2 = addReadingQueueItem(r1.items, { title: 'الاعتصام', author: 'الشاطبي', category: 'أصول', tier: 'urgent' }, t1);
  const r3 = addReadingQueueItem(r2.items, { title: 'سير أعلام النبلاء', category: 'سيرة وتاريخ', tier: 'later' }, t1);

  assert.equal(r3.items.length, 3);
  const urgent = r3.items.filter((i) => i.tier === 'urgent');
  assert.deepEqual(urgent.map((i) => [i.title, i.order]), [
    ['مدارج السالكين', 0],
    ['الاعتصام', 1],
  ]);

  const updated = updateReadingQueueItem(r3.items, r1.created.id, { tier: 'soon', note: 'مهم جداً' }, t1);
  assert.equal(updated.find((i) => i.id === r1.created.id)?.tier, 'soon');
  assert.equal(updated.find((i) => i.id === r2.created.id)?.order, 0);

  const deleted = deleteReadingQueueItem(updated, r2.created.id);
  assert.equal(deleted.length, 2);

  const sanitized = sanitizeReadingQueue([
    { id: 'x1', title: '  كتاب التوحيد  ', tier: 'invalid-tier', order: 99 },
    { id: 'empty', title: '   ' },
    null,
  ]);
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].title, 'كتاب التوحيد');
  assert.equal(sanitized[0].tier, 'soon');
  assert.equal(sanitized[0].order, 0);
});

test('readingQueue: moveReadingQueueItem supports cross-tier drag and within-tier reorder', () => {
  const now = new Date('2026-11-27T11:00:00.000Z');
  let items = addReadingQueueItem([], { title: 'الأول', tier: 'urgent' }, now).items;
  items = addReadingQueueItem(items, { title: 'الثاني', tier: 'urgent' }, now).items;
  items = addReadingQueueItem(items, { title: 'الثالث', tier: 'urgent' }, now).items;
  items = addReadingQueueItem(items, { title: 'لاحق', tier: 'later' }, now).items;

  const first = items.find((i) => i.title === 'الأول')!;
  const third = items.find((i) => i.title === 'الثالث')!;
  const laterItem = items.find((i) => i.title === 'لاحق')!;

  // Drag third before first within urgent
  items = moveReadingQueueItem(items, third.id, 'urgent', first.id, 'before', now);
  const grouped1 = groupReadingQueueByTier(items);
  assert.deepEqual(grouped1.urgent.map((i) => i.title), ['الثالث', 'الأول', 'الثاني']);

  // Drag laterItem into urgent after first
  items = moveReadingQueueItem(items, laterItem.id, 'urgent', first.id, 'after', now);
  const grouped2 = groupReadingQueueByTier(items);
  assert.deepEqual(grouped2.urgent.map((i) => i.title), ['الثالث', 'الأول', 'لاحق', 'الثاني']);
  assert.equal(grouped2.later.length, 0);

  // Move to empty someday tier
  items = moveReadingQueueItem(items, first.id, 'someday', null, 'before', now);
  const grouped3 = groupReadingQueueByTier(items);
  assert.deepEqual(grouped3.someday.map((i) => i.title), ['الأول']);
  assert.deepEqual(grouped3.urgent.map((i) => i.title), ['الثالث', 'لاحق', 'الثاني']);
});

test('readingQueue: buildBookmarkFromQueueItem resolves title collisions and preserves metadata', () => {
  const now = new Date('2026-11-27T12:00:00.000Z');
  const { created } = addReadingQueueItem(
    [],
    {
      title: 'زاد المعاد',
      author: 'ابن القيم',
      category: 'فقه',
      tier: 'urgent',
      totalPages: '900',
      link: 'https://shamela.ws/book/1',
      note: 'طبعة الرسالة',
    },
    now
  );

  const existing: Record<string, any> = {
    'زاد المعاد': { category: 'فقه', page: '10', juz: '1' },
  };
  const promoted = buildBookmarkFromQueueItem(created, existing, now);
  assert.equal(promoted.key, 'زاد المعاد (2)');
  assert.equal(promoted.bookmark.category, 'فقه');
  assert.equal(promoted.bookmark.total, '900');
  assert.equal(promoted.bookmark.other, 'المؤلف: ابن القيم');
  assert.equal(promoted.bookmark.note, 'طبعة الرسالة');
  assert.equal(promoted.bookmark.page, '0');
});

test('sidebarStateHelpers: reorderMasailIds and manual sort in filterAndSortMasail', () => {
  assert.equal(getMasailOrderScopeKey('folder', 'f1', null), 'folder:f1');
  assert.equal(getMasailOrderScopeKey('tag', null, 'فقه'), 'tag:فقه');
  assert.equal(getMasailOrderScopeKey('all', null, null), 'all');

  assert.deepEqual(reorderMasailIds(['a', 'b', 'c', 'd'], 'd', 'a', 'before'), ['d', 'a', 'b', 'c']);
  assert.deepEqual(reorderMasailIds(['a', 'b', 'c', 'd'], 'a', 'c', 'after'), ['b', 'c', 'a', 'd']);

  const mk = (id: string, title: string, updatedAt: string): Masala => ({
    id,
    title,
    content: null,
    plainText: title,
    folderId: 'f1',
    tags: [],
    isFavorite: false,
    isArchived: false,
    isDeleted: false,
    createdAt: updatedAt,
    updatedAt,
    lastEditedAt: updatedAt,
  });

  const masail = [
    mk('m1', 'جامع', '2026-11-27T01:00:00Z'),
    mk('m2', 'رئيسية', '2026-11-26T01:00:00Z'),
    mk('m3', 'استشهادات', '2026-11-25T01:00:00Z'),
    mk('m4', 'مسألة جديدة', '2026-11-27T05:00:00Z'),
  ];

  const sortedManual = filterAndSortMasail({
    masail,
    folders: [{ id: 'f1', name: 'رئيسية', order: 1, createdAt: '2026-01-01T00:00:00Z' }],
    activeView: 'folder',
    selectedFolderId: 'f1',
    selectedTag: null,
    searchQuery: '',
    sortBy: 'manual',
    manualOrderIds: ['m3', 'm1', 'm2'],
  });

  // m4 is newly added (not yet in manualOrderIds), so it shows at top, followed by exact manual order m3 -> m1 -> m2
  assert.deepEqual(sortedManual.map((m) => m.id), ['m4', 'm3', 'm1', 'm2']);
});

test('bookmarks: manual drag-reorder sorting and readingQueue preservation on progress step', () => {
  assert.equal(getBookmarkOrderScopeKey('books', ['فقه']), 'books:فقه');
  assert.deepEqual(reorderBookmarkKeys(['ك1', 'ك2', 'ك3'], 'ك3', 'ك1', 'before'), ['ك3', 'ك1', 'ك2']);

  const data: BookmarkData = {
    bookmarks: {
      'كتاب أ': { category: 'عقيدة', page: '10', juz: '', last_updated: '2026-11-27 10:00' },
      'كتاب ب': { category: 'عقيدة', page: '20', juz: '', last_updated: '2026-11-27 12:00' },
      'مجلد 1': { type: 'folder', category: 'Book', page: '', juz: '', items: {} },
      'مجلد 2': { type: 'folder', category: 'Book', page: '', juz: '', items: {} },
    },
    logs: [],
    readingQueue: [
      {
        id: 'rq1',
        title: 'كتاب منتظر',
        category: 'عقيدة',
        tier: 'urgent',
        order: 0,
        addedAt: '2026-11-27T00:00:00Z',
        updatedAt: '2026-11-27T00:00:00Z',
      },
    ],
    manualOrder: {
      'books:': ['مجلد 2', 'مجلد 1', 'كتاب أ', 'كتاب ب'],
    },
  };

  const sorted = filterAndSortBookmarks(data.bookmarks, [], {
    subTab: 'books',
    statusFilter: 'active',
    sortBy: 'manual',
    foldersFirst: true,
    manualOrderKeys: data.manualOrder!['books:'],
  });
  assert.deepEqual(sorted.map((e) => e.key), ['مجلد 2', 'مجلد 1', 'كتاب أ', 'كتاب ب']);

  // Updating progress must preserve readingQueue and manualOrder
  const afterStep = setBookmarkProgress(data, [], 'كتاب أ', 15, new Date('2026-11-27T13:00:00Z'));
  assert.equal(afterStep.readingQueue?.length, 1);
  assert.deepEqual(afterStep.manualOrder, data.manualOrder);
});

test('bookmarks: localPdfPath normalizes, validates, and transfers from readingQueue to active bookmark without copying', () => {
  assert.equal(normalizeLocalPdfPath('  "D:\\كتب\\زاد المعاد.pdf"  '), 'D:\\كتب\\زاد المعاد.pdf');
  assert.equal(normalizeLocalPdfPath('   '), undefined);
  assert.equal(isValidLocalPdfPath('D:\\كتب\\زاد المعاد.pdf'), true);
  assert.equal(isValidLocalPdfPath('D:\\كتب\\kitab.PDF'), true);
  assert.equal(isValidLocalPdfPath('C:\\Windows\\System32\\cmd.exe'), false);
  assert.equal(getPdfDisplayFilename('D:\\كتب\\الفقه\\زاد المعاد.pdf'), 'زاد المعاد.pdf');

  const added = addReadingQueueItem([], {
    title: 'زاد المعاد',
    category: 'سيرة وتاريخ',
    tier: 'urgent',
    localPdfPath: '  "D:\\كتب\\زاد المعاد.pdf"  ',
  });
  assert.equal(added.created.localPdfPath, 'D:\\كتب\\زاد المعاد.pdf');

  const { bookmark } = buildBookmarkFromQueueItem(added.created, {});
  assert.equal(bookmark.localPdfPath, 'D:\\كتب\\زاد المعاد.pdf');

  const cleared = updateReadingQueueItem(added.items, added.created.id, { localPdfPath: '' });
  assert.equal(cleared[0].localPdfPath, undefined);
});
