import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPdfStreamUrl,
  classifyExternalFile,
  extractParentDirectory,
  formatFileSizeArabic,
  formatPdfCitationText,
  getFileDisplayName,
  normalizeExternalFileBookmarks,
  parsePdfPageInput,
} from './externalFileHelpers';
import { serializeProseMirrorNodeToText } from './editorHelpers';
import { getBlockArabicLabel } from './blockEditorHelpers';

test('classifyExternalFile categorizes PDFs, docs, media, ebooks, and archives with default themes', () => {
  const pdf = classifyExternalFile('C:\\Users\\pc\\Desktop\\صحيح البخاري.pdf');
  assert.equal(pdf.category, 'pdf');
  assert.equal(pdf.badgeText, 'PDF');
  assert.equal(pdf.defaultTheme, 'crimson');

  const docx = classifyExternalFile('research-notes.DOCX');
  assert.equal(docx.category, 'word');
  assert.equal(docx.defaultTheme, 'sapphire');

  const epub = classifyExternalFile('الرسالة.epub');
  assert.equal(epub.category, 'ebook');
  assert.equal(epub.defaultTheme, 'parchment');

  const zip = classifyExternalFile('archive.7z');
  assert.equal(zip.category, 'archive');
  assert.equal(zip.defaultTheme, 'slate');
});

test('getFileDisplayName, extractParentDirectory, and formatFileSizeArabic format cleanly', () => {
  assert.equal(getFileDisplayName('C:\\Books\\زاد المعاد.pdf'), 'زاد المعاد');
  assert.equal(getFileDisplayName('زاد المعاد.pdf', 'الجزء الأول'), 'الجزء الأول');
  assert.equal(extractParentDirectory('C:\\Books\\Fiqh\\file.pdf'), 'C:\\Books\\Fiqh');
  assert.equal(formatFileSizeArabic(1024 * 1024 * 3.5), '3.5 م.ب');
});

test('parsePdfPageInput handles Latin & Eastern Arabic digits and clamps against total pages', () => {
  assert.equal(parsePdfPageInput('١٤٢', 300), 142);
  assert.equal(parsePdfPageInput('999', 250), 250);
  assert.equal(parsePdfPageInput('0', 250), null);
  assert.equal(parsePdfPageInput('abc'), null);
});

test('normalizeExternalFileBookmarks parses JSON strings and arrays safely', () => {
  const fromStr = normalizeExternalFileBookmarks(
    JSON.stringify([
      { id: 'b1', page: 42, label: 'فصل الإجماع' },
      { page: 108, label: '' },
      { invalid: true },
    ])
  );
  assert.equal(fromStr.length, 2);
  assert.equal(fromStr[0].label, 'فصل الإجماع');
  assert.equal(fromStr[1].label, 'صفحة 108');
  assert.deepEqual(normalizeExternalFileBookmarks('invalid-json'), []);
});

test('buildPdfStreamUrl builds properly encoded Range stream URLs with optional #page fragment', () => {
  assert.equal(
    buildPdfStreamUrl('D:\\كتب الفقه\\المغني.pdf', 77),
    '/api/files/stream?path=D%3A%5C%D9%83%D8%AA%D8%A8%20%D8%A7%D9%84%D9%81%D9%82%D9%87%5C%D8%A7%D9%84%D9%85%D8%BA%D9%86%D9%8A.pdf#page=77'
  );
  assert.equal(
    buildPdfStreamUrl('C:\\book.pdf', { page: 12, zoom: 'page-width', hideToolbar: true }),
    '/api/files/stream?path=C%3A%5Cbook.pdf#page=12&view=FitH&toolbar=0&navpanes=0'
  );
  assert.equal(buildPdfStreamUrl('C:\\a.txt'), '/api/files/stream?path=C%3A%5Ca.txt');
  assert.equal(formatPdfCitationText('المغني', 42), '«المغني» (ص 42)');
});

test('externalFile node integrates with block Arabic labels and plain-text serialization', () => {
  assert.equal(getBlockArabicLabel('externalFile'), 'ملف خارجي');
  const txt = serializeProseMirrorNodeToText({
    type: 'externalFile',
    attrs: {
      displayName: 'تفسير ابن كثير',
      fileName: 'tafsir.pdf',
      filePath: 'D:\\Books\\tafsir.pdf',
      targetPage: 15,
    },
  });
  assert.equal(txt, '📎 تفسير ابن كثير (ص 15) — [D:\\Books\\tafsir.pdf]');
});
