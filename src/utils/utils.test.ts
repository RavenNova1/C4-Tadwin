import test from 'node:test';
import assert from 'node:assert/strict';
import { extractChapters } from './exporter';
import { markdownToTipTapDoc } from './importer';

test('extractChapters extracts headings without duplicates', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'مقدمة التحقيق' }] },
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'المطلب الأول: تحرير محل النزاع' }] },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'مقدمة التحقيق' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'نص عادي ضمن المتن' }] },
    ],
  };

  const chapters = extractChapters(doc);
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].title, 'مقدمة التحقيق');
  assert.equal(chapters[0].level, 2);
  assert.equal(chapters[1].title, 'المطلب الأول: تحرير محل النزاع');
  assert.equal(chapters[1].level, 3);
});

test('markdownToTipTapDoc parses title, tags, headings, and paragraphs', () => {
  const md = [
    '# مسألة في أصول الفقه',
    'الوسوم: أصول, تحقيق',
    '## القول الأول',
    'نص المسألة هنا.',
  ].join('\n');

  const parsed = markdownToTipTapDoc(md);
  assert.equal(parsed.title, 'مسألة في أصول الفقه');
  assert.deepEqual(parsed.tags, ['أصول', 'تحقيق']);
  assert.equal(parsed.doc.type, 'doc');
  assert.equal(parsed.doc.content.length, 2);
  assert.equal(parsed.doc.content[0].type, 'heading');
  assert.equal(parsed.doc.content[1].type, 'paragraph');
});
