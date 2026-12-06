import test from 'node:test';
import assert from 'node:assert/strict';
import { getTodayIsoDate, hasBookmarkCacheData } from './cacheHelpers.ts';

test('getTodayIsoDate returns YYYY-MM-DD in UTC', () => {
  assert.equal(getTodayIsoDate(new Date('2026-11-14T12:00:00.000Z')), '2026-11-14');
});

test('hasBookmarkCacheData detects cached bookmarks or logs accurately', () => {
  assert.equal(hasBookmarkCacheData({ bookmarks: {}, logs: [] }), false);
  assert.equal(
    hasBookmarkCacheData({
      bookmarks: { 'كتاب التوحيد': { type: 'item', category: 'Book', page: '12', juz: '1' } },
      logs: [],
    }),
    true
  );
  assert.equal(
    hasBookmarkCacheData({
      bookmarks: {},
      logs: [{ id: '1', title: 'كتاب', pages: '+1', date: '2026-11-14', time: '10:00' }],
    }),
    true
  );
});
