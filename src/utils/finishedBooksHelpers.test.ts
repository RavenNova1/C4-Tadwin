import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cloneDefaultFinishedBooks,
  countFinishedBooksBySection,
  DEFAULT_FINISHED_BOOKS,
  normalizeFinishedSearch,
  sanitizeFinishedBooks,
} from './finishedBooksHelpers';

test('DEFAULT_FINISHED_BOOKS contains all 3 sections with books default seed counts', () => {
  const counts = countFinishedBooksBySection(DEFAULT_FINISHED_BOOKS);
  assert.equal(counts.books, 20);
  assert.equal(counts.under_ten, 1);
  assert.equal(counts.excerpts, 3);
  assert.equal(DEFAULT_FINISHED_BOOKS.length, 24);
});

test('sanitizeFinishedBooks seeds defaults only when undefined and preserves intentional empty array', () => {
  assert.equal(sanitizeFinishedBooks(undefined).length, DEFAULT_FINISHED_BOOKS.length);
  assert.deepEqual(sanitizeFinishedBooks([]), []);

  const cleaned = sanitizeFinishedBooks([
    { id: 'a1', title: 'الأصول الستة', author: 'ابن عبد الوهاب', section: 'books' },
    { id: 'a1', title: 'مكرر', author: 'x', section: 'books' },
    { id: 'a2', title: 'رسالة قصيرة', author: '', section: 'invalid_section' },
  ]);
  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[1].section, 'books');
  assert.notEqual(cloneDefaultFinishedBooks(), DEFAULT_FINISHED_BOOKS);
});

test('normalizeFinishedSearch normalizes Arabic hamza, ta marbuta, and tashkeel', () => {
  assert.equal(normalizeFinishedSearch('الأُصول الستّة'), 'الاصول السته');
});
