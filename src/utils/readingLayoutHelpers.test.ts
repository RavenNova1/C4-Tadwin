import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractPlainSnippet,
  countWords,
  formatArabicReadingTime,
  buildMasalaReadingCards,
  extractDocumentSectionCards,
} from './readingLayoutHelpers';
import { Masala, Folder } from '../types';

const SAMPLE_FOLDERS: Folder[] = [
  { id: 'f1', name: 'التوحيد', order: 0, createdAt: '2026-01-01T00:00:00Z' },
  { id: 'f2', name: 'الفقه', order: 1, createdAt: '2026-01-01T00:00:00Z' },
];

const SAMPLE_MASAIL: Masala[] = [
  {
    id: 'm1',
    title: 'رئيسية',
    content: { type: 'doc', content: [] },
    plainText: 'مقدمة في أصول المسائل وتحقيق النقول العلمية.',
    folderId: 'f1',
    tags: [],
    isFavorite: true,
    isArchived: false,
    isDeleted: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-11-10T10:00:00Z',
  },
  {
    id: 'm2',
    title: 'مسألة الأسماء والصفات',
    content: { type: 'doc', content: [] },
    plainText: 'تحرير مذهب السلف الصالح في باب الأسماء والصفات بلا تحريف ولا تعطيل.',
    folderId: 'f1',
    tags: [],
    isFavorite: false,
    isArchived: false,
    isDeleted: false,
    createdAt: '2026-01-02T00:00:00Z',
    updatedAt: '2026-11-12T10:00:00Z',
  },
  {
    id: 'm3',
    title: 'أحكام الطهارة',
    content: { type: 'doc', content: [] },
    plainText: 'فصل في المياه وأحكامها الشرعية.',
    folderId: 'f2',
    tags: [],
    isFavorite: true,
    isArchived: false,
    isDeleted: false,
    createdAt: '2026-01-03T00:00:00Z',
    updatedAt: '2026-11-14T10:00:00Z',
  },
  {
    id: 'm4',
    title: 'مسألة محذوفة',
    content: { type: 'doc', content: [] },
    plainText: 'يجب استبعادها.',
    folderId: 'f1',
    tags: [],
    isFavorite: false,
    isArchived: false,
    isDeleted: true,
    createdAt: '2026-01-03T00:00:00Z',
    updatedAt: '2026-11-14T12:00:00Z',
  },
];

test('extractPlainSnippet normalizes whitespace and truncates cleanly', () => {
  assert.equal(extractPlainSnippet('   '), 'مسألة محررة بدون نص تمهيدي بعد.');
  const long = 'هذا نص طويل جداً يحتوي على كلمات كثيرة متتابعة لاختبار القص النظيف عند الحدود المحددة دون بتر الكلمات الوسطى بشكل مشوه.';
  const snippet = extractPlainSnippet(long, 60);
  assert.ok(snippet.endsWith('…'));
  assert.ok(snippet.length <= 62);
});

test('countWords and formatArabicReadingTime compute scholarly prose metrics accurately', () => {
  assert.equal(countWords(''), 0);
  assert.equal(countWords('الحمد لله رب العالمين'), 4);
  assert.equal(formatArabicReadingTime(4), '1 د قراءة');
  assert.equal(formatArabicReadingTime(360), '2 د قراءة');
});

test('buildMasalaReadingCards filters deleted/archived, prioritizes same folder and favorites', () => {
  const all = buildMasalaReadingCards(SAMPLE_MASAIL, SAMPLE_FOLDERS, 'm1', 'all');
  assert.equal(all.length, 3);
  assert.equal(all.some((c) => c.id === 'm4'), false);
  // Same folder (f1) should come first, favorite m1 before m2
  assert.equal(all[0].id, 'm1');
  assert.equal(all[1].id, 'm2');
  assert.equal(all[0].folderName, 'التوحيد');

  const folderOnly = buildMasalaReadingCards(SAMPLE_MASAIL, SAMPLE_FOLDERS, 'm1', 'folder', {
    includeCurrent: false,
  });
  assert.deepEqual(
    folderOnly.map((c) => c.id),
    ['m2']
  );

  const favOnly = buildMasalaReadingCards(SAMPLE_MASAIL, SAMPLE_FOLDERS, 'm1', 'favorites');
  assert.equal(favOnly.length, 2);
});

test('extractDocumentSectionCards extracts headings and toggleBlocks cleanly without duplicates', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'المبحث الأول' }],
      },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'شرح المبحث الأول وتفاصيله المنهجية.' }],
      },
      {
        type: 'toggle',
        attrs: { title: 'اذكار', open: true },
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'آية الكرسي والمعوذات.' }],
          },
        ],
      },
      {
        type: 'toggleBlock',
        attrs: { title: 'اذكار', isOpen: false },
        content: [],
      },
      {
        type: 'toggleBlock',
        attrs: { title: 'الاستخارة', isOpen: false },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'دعاء الاستخارة.' }] }],
      },
    ],
  };

  const sections = extractDocumentSectionCards(doc);
  assert.equal(sections.length, 3);
  assert.equal(sections[0].title, 'المبحث الأول');
  assert.ok(sections[0].excerpt.includes('شرح المبحث الأول'));
  assert.equal(sections[1].title, 'اذكار');
  assert.ok(sections[1].excerpt.includes('آية الكرسي'));
  assert.equal(sections[2].title, 'الاستخارة');
});
