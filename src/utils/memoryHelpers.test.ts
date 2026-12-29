import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MasalaLruCache,
  QuickPeekLruCache,
  toMasalaSummary,
  getGoogleFontHref,
  resolveMasalaUpdatedAt,
  pruneRecordKeys,
  computeDynamicWindowTitle,
} from './memoryHelpers';
import { releaseQuranDatasetCache, getCachedQuranDataset } from './quranHelpers';
import { Masala } from '../types';

function makeMasala(id: string, body = 'نص فقهي محقق طويل جداً للاختبار'): Masala {
  return {
    id,
    title: `مسألة ${id}`,
    content: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: body }] }],
    },
    plainText: body,
    folderId: 'f1',
    tags: ['فقه'],
    isFavorite: false,
    isArchived: false,
    isDeleted: false,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-02T00:00:00.000Z',
  };
}

test('MasalaLruCache keeps most recently accessed Masail and evicts oldest beyond limit', () => {
  const cache = new MasalaLruCache(3);
  cache.set(makeMasala('m1'));
  cache.set(makeMasala('m2'));
  cache.set(makeMasala('m3'));
  assert.equal(cache.size, 3);

  // peek does NOT reorder LRU recency
  assert.equal(cache.peek('m1')?.id, 'm1');
  assert.deepEqual(cache.keys(), ['m1', 'm2', 'm3']);

  // Access m1 via get so m2 becomes the oldest
  assert.equal(cache.get('m1')?.id, 'm1');
  cache.set(makeMasala('m4'));

  assert.equal(cache.size, 3);
  assert.equal(cache.has('m2'), false);
  assert.equal(cache.has('m1'), true);
  assert.equal(cache.has('m3'), true);
  assert.equal(cache.has('m4'), true);

  // Shrinking max size (e.g., lowRamMode toggled on) evicts down cleanly
  cache.setMaxSize(2);
  assert.equal(cache.size, 2);
  assert.equal(cache.has('m3'), false);
  assert.equal(cache.has('m1'), true);
  assert.equal(cache.has('m4'), true);
});

test('resolveMasalaUpdatedAt preserves timestamp on passive saves and bumps on substantive edits', () => {
  const original = '2026-10-02T00:00:00.000Z';
  const now = '2026-11-20T12:00:00.000Z';

  assert.equal(
    resolveMasalaUpdatedAt(original, { preserveUpdatedAt: true, nowIso: now }),
    original
  );
  assert.equal(
    resolveMasalaUpdatedAt(original, { preserveUpdatedAt: false, nowIso: now }),
    now
  );
  assert.equal(
    resolveMasalaUpdatedAt(undefined, { preserveUpdatedAt: true, nowIso: now }),
    now
  );
});

test('toMasalaSummary strips heavy TipTap content AST and preserves wordCount + snippet', () => {
  const longText = Array.from({ length: 60 }, (_, i) => `كلمة${i}`).join(' ');
  const full = makeMasala('m_long', longText);
  const summary = toMasalaSummary(full);

  assert.equal(summary.content, undefined);
  assert.equal(summary.isSummary, true);
  assert.equal(summary.wordCount, 60);
  assert.ok(summary.snippet && summary.snippet.length <= 185);
  assert.equal(summary.plainText, summary.snippet);
});

test('getGoogleFontHref returns single stylesheet URL for active webfont and null for system fonts', () => {
  const amiri = getGoogleFontHref('Amiri');
  assert.ok(amiri && amiri.includes('family=Amiri'));
  assert.ok(!amiri.includes('Cairo'));
  assert.ok(!amiri.includes('Scheherazade'));

  assert.ok(getGoogleFontHref('Cairo')?.includes('family=Cairo'));
  assert.equal(getGoogleFontHref('Traditional Arabic'), null);
});

test('MasalaLruCache.retainOnly evicts all inactive Masail while keeping active primary and split panes', () => {
  const cache = new MasalaLruCache(12);
  cache.set(makeMasala('m1'));
  cache.set(makeMasala('m2'));
  cache.set(makeMasala('m3'));
  cache.set(makeMasala('m4'));

  const evicted = cache.retainOnly(['m2', 'm4', null, undefined]);
  assert.equal(evicted, 2);
  assert.equal(cache.size, 2);
  assert.equal(cache.has('m2'), true);
  assert.equal(cache.has('m4'), true);
  assert.equal(cache.has('m1'), false);
  assert.equal(cache.has('m3'), false);
});

test('QuickPeekLruCache strips TipTap content AST, caps plainText length, and enforces LRU bound', () => {
  const peekCache = new QuickPeekLruCache(2);
  const veryLongBody = 'أ'.repeat(3000);
  peekCache.set('m1', makeMasala('m1', veryLongBody));
  peekCache.set('m2', makeMasala('m2', 'نص قصير'));

  const stored1 = peekCache.get('m1');
  assert.ok(stored1);
  assert.equal(stored1.content, undefined);
  assert.equal(stored1.plainText?.length, 1600);

  // Adding m3 should evict m2 because m1 was just accessed
  peekCache.set('m3', makeMasala('m3', 'ثالثة'));
  assert.equal(peekCache.size, 2);
  assert.equal(peekCache.get('m2'), undefined);
  assert.ok(peekCache.get('m1'));
  assert.ok(peekCache.get('m3'));

  peekCache.clear();
  assert.equal(peekCache.size, 0);
});

test('pruneRecordKeys drops closed-tab entries and computeDynamicWindowTitle formats workspace titles', () => {
  const pruned = pruneRecordKeys({ m1: 120, m2: 450, m3: 800 }, ['m2']);
  assert.deepEqual(pruned, { m2: 450 });

  assert.equal(computeDynamicWindowTitle('jami3', 'مسألة في القدر'), 'مسألة في القدر — جامع المسائل');
  assert.equal(computeDynamicWindowTitle('jami3', ''), 'جامع المسائل');
  assert.equal(computeDynamicWindowTitle('quran', 'ignored'), 'تدبر القرآن — جامع المسائل');
  assert.equal(computeDynamicWindowTitle('bookmarks'), 'المكتبة والفواصل — جامع المسائل');
  assert.equal(computeDynamicWindowTitle('settings'), 'الإعدادات — جامع المسائل');

  // releaseQuranDatasetCache safely clears without throwing when already empty
  assert.equal(releaseQuranDatasetCache(), false);
  assert.equal(getCachedQuranDataset(), null);
});

test('toMasalaSummary preserves isFinished when true and omits when false', () => {
  const finished = makeMasala('done1');
  finished.isFinished = true;
  assert.equal(toMasalaSummary(finished).isFinished, true);

  const active = makeMasala('act1');
  active.isFinished = false;
  assert.equal(toMasalaSummary(active).isFinished, undefined);
});
