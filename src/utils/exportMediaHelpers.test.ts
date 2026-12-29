import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Packer } from 'docx';
import {
  masalaToMarkdown,
  masalaToPlainText,
  masalaToPrintableHtml,
} from './exporter';
import { buildMasalaDocxDocument } from './docxExport';
import { Masala } from '../types';
import {
  extractMasalaLinksFromDoc,
  extractPlainTextFromDocJson,
} from './crossLinkHelpers';

const mediaRichMasala: Masala = {
  id: 'm_export_media_1',
  title: 'تجربة تصدير التعليقات والوسائط',
  folderId: null,
  tags: ['تصدير'],
  createdAt: '2026-12-23T00:00:00.000Z',
  updatedAt: '2026-12-23T00:00:00.000Z',
  isFavorite: false,
  isArchived: false,
  isFinished: true,
  isDeleted: false,
  plainText: 'شرح الدرس مع تعليقات زمنية غنية.',
  content: {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'نص مظلل', marks: [{ type: 'highlight', attrs: { color: '#fef08a' } }] },
          { type: 'text', text: ' و ' },
          { type: 'text', text: 'تحته خط', marks: [{ type: 'underline' }] },
          { type: 'text', text: ' و ' },
          { type: 'text', text: 'code_x', marks: [{ type: 'code' }] },
          { type: 'text', text: ' ' },
          {
            type: 'mediaTimestamp',
            attrs: {
              seconds: 600,
              label: '10:00',
              mediaSrc: 'https://www.youtube.com/watch?v=beNYuQk4BMI',
              mediaTitle: 'الدرس 1',
            },
          },
        ],
      },
      {
        type: 'bookmarkBlock',
        attrs: {
          url: 'https://www.youtube.com/watch?v=beNYuQk4BMI',
          title: 'شرح مفيد المستفيد 1',
          provider: 'youtube',
          caption: 'ملاحظة المرجع',
          bookmarks: [
            {
              id: 'c1',
              time: 4380,
              endTime: 4440,
              title: 'نقل ابن تيمية',
              color: 'rose',
              pinned: true,
              tags: ['الإيمان', 'الكفر'],
              label:
                '**الكفر** هو عدم الإيمان ==مهم== [r:تنبيه]\n> قال شيخ الإسلام\n- نقطة أولى\n>> تفصيل\nداخل الطية\n<<',
            },
          ],
        },
      },
      {
        type: 'audioBlock',
        attrs: {
          src: '/api/attachments/lesson1.opus',
          title: 'تسجيل الدرس الصوتي',
          source: 'تسجيل مباشر',
          loopStart: 12,
          loopEnd: 45,
          markers: [{ id: 'mk1', time: 18, label: 'بداية الدليل' }],
        },
      },
    ],
  },
};

describe('Rich Media, Comments & Missing Marks Exports', () => {
  it('exports timestamp comments, clickable YouTube links, highlights, and local markers in HTML/PDF', () => {
    const html = masalaToPrintableHtml(mediaRichMasala, 'Amiri');
    assert.ok(html.includes('media-comments-export'));
    assert.ok(html.includes('media-comment-item'));
    assert.ok(html.includes('01:13:00 – 01:14:00'));
    assert.ok(html.includes('https://www.youtube.com/watch?v=beNYuQk4BMI&amp;t=4380s'));
    assert.ok(html.includes('نقل ابن تيمية'));
    assert.ok(html.includes('📌 مثبت'));
    assert.ok(html.includes('#الإيمان'));
    assert.ok(html.includes('داخل الطية'));
    assert.ok(html.includes('<details open'));
    assert.ok(html.includes('بداية الدليل'));
    assert.ok(html.includes('A→B: 00:12 – 00:45'));
    assert.ok(html.includes('https://www.youtube.com/watch?v=beNYuQk4BMI&amp;t=600s'));
  });

  it('exports rich comments, nested toggles, highlight, underline, finished frontmatter, and markers in Markdown', () => {
    const md = masalaToMarkdown(mediaRichMasala);
    assert.ok(md.includes('finished: true'));
    assert.ok(md.includes('==نص مظلل=='));
    assert.ok(md.includes('<u>تحته خط</u>'));
    assert.ok(md.includes('[⏱ 10:00 · الدرس 1](https://www.youtube.com/watch?v=beNYuQk4BMI&t=600s)'));
    assert.ok(md.includes('[⏱ 01:13:00 – 01:14:00](https://www.youtube.com/watch?v=beNYuQk4BMI&t=4380s)'));
    assert.ok(md.includes('**نقل ابن تيمية**'));
    assert.ok(md.includes('<details open><summary><b>تفصيل</b></summary>'));
    assert.ok(md.includes('بداية الدليل'));
    assert.ok(md.includes('A→B: 00:12 – 00:45'));
  });

  it('exports readable comments and local media markers in Plain Text', () => {
    const txt = masalaToPlainText(mediaRichMasala);
    assert.ok(txt.includes('التعليقات والفوائد الزمنية (1):'));
    assert.ok(txt.includes('01:13:00 – 01:14:00'));
    assert.ok(txt.includes('نقل ابن تيمية'));
    assert.ok(txt.includes('داخل الطية'));
    assert.ok(txt.includes('بداية الدليل'));
    assert.ok(txt.includes('A→B: 00:12 – 00:45'));
    assert.ok(txt.includes('[10:00 · الدرس 1]'));
  });

  it('generates valid DOCX with highlight, code, media markers, and rich timestamp comments', async () => {
    const doc = buildMasalaDocxDocument(mediaRichMasala, 'Amiri');
    const buf = await Packer.toBuffer(doc);
    assert.ok(buf.byteLength > 3500, `Expected DOCX > 3500 bytes, got ${buf.byteLength}`);
    assert.equal(buf[0], 0x50);
    assert.equal(buf[1], 0x4b);
  });

  it('exports native TipTap comment doc (toggle, masalaLink, linkMention) across HTML, MD, TXT, and DOCX', async () => {
    const richDocMasala: Masala = {
      ...mediaRichMasala,
      id: 'm_export_doc_comment',
      content: {
        type: 'doc',
        content: [
          {
            type: 'bookmarkBlock',
            attrs: {
              url: 'https://www.youtube.com/watch?v=beNYuQk4BMI',
              title: 'درس التوحيد',
              bookmarks: [
                {
                  id: 'cdoc1',
                  time: 300,
                  title: 'تعليق غني',
                  label: '',
                  doc: {
                    type: 'doc',
                    content: [
                      {
                        type: 'paragraph',
                        content: [
                          { type: 'masalaLink', attrs: { masalaId: 'm_ref', title: 'مسألة التوحيد' } },
                          { type: 'text', text: ' ' },
                          { type: 'linkMention', attrs: { url: 'https://example.com', title: 'مرجع خارجي' } },
                        ],
                      },
                      {
                        type: 'toggle',
                        attrs: { open: true },
                        content: [
                          { type: 'toggleTitle', content: [{ type: 'text', text: 'طية داخل التعليق' }] },
                          {
                            type: 'toggleBody',
                            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'متن الطية' }] }],
                          },
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    };

    const html = masalaToPrintableHtml(richDocMasala, 'Amiri');
    assert.ok(html.includes('[[مسألة التوحيد]]'));
    assert.ok(html.includes('مرجع خارجي'));
    assert.ok(html.includes('طية داخل التعليق'));
    assert.ok(html.includes('متن الطية'));

    const md = masalaToMarkdown(richDocMasala);
    assert.ok(md.includes('[[مسألة التوحيد]]'));
    assert.ok(md.includes('[مرجع خارجي](https://example.com)'));
    assert.ok(md.includes('طية داخل التعليق'));

    const txt = masalaToPlainText(richDocMasala);
    assert.ok(txt.includes('مسألة التوحيد'));
    assert.ok(txt.includes('طية داخل التعليق'));

    const docx = buildMasalaDocxDocument(richDocMasala, 'Amiri');
    const buf = await Packer.toBuffer(docx);
    assert.ok(buf.byteLength > 3000);
  });

  it('exports edgeBookmarks, respects manual comment order, and extracts links/text from comment docs', async () => {
    const compatMasala: Masala = {
      ...mediaRichMasala,
      id: 'm_compat_all',
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            attrs: { edgeBookmark: { color: '#C94A4A', label: 'فقرة مهمة', side: 'left' } },
            content: [{ type: 'text', text: 'سطر معلم بورقة حمراء' }],
          },
          {
            type: 'bookmarkBlock',
            attrs: {
              url: 'https://www.youtube.com/watch?v=beNYuQk4BMI',
              title: 'فيديو اختبار التوافق',
              edgeBookmark: { color: '#356B52', label: 'فيديو محوري', side: 'left' },
              bookmarks: [
                {
                  id: 'later_but_first',
                  time: 600,
                  order: 0,
                  title: 'التعليق الأول يدويا',
                  label: '',
                  edgeBookmark: { color: '#C94A4A', label: 'مراجعة عاجلة', side: 'left' },
                  doc: {
                    type: 'doc',
                    content: [
                      {
                        type: 'paragraph',
                        content: [
                          { type: 'masalaLink', attrs: { masalaId: 'm_inner', title: 'مسألة داخل تعليق' } },
                        ],
                      },
                    ],
                  },
                },
                {
                  id: 'earlier_but_second',
                  time: 60,
                  order: 1,
                  title: 'التعليق الثاني يدويا',
                  label: 'متن ثان',
                },
              ],
            },
          },
        ],
      },
    };

    const html = masalaToPrintableHtml(compatMasala, 'Amiri');
    assert.ok(html.includes('فقرة مهمة'));
    assert.ok(html.includes('فيديو محوري'));
    assert.ok(html.includes('مراجعة عاجلة'));
    assert.ok(html.indexOf('التعليق الأول يدويا') < html.indexOf('التعليق الثاني يدويا'));

    const md = masalaToMarkdown(compatMasala);
    assert.ok(md.includes('فيديو محوري'));
    assert.ok(md.includes('مراجعة عاجلة'));
    assert.ok(md.indexOf('التعليق الأول يدويا') < md.indexOf('التعليق الثاني يدويا'));

    const txt = masalaToPlainText(compatMasala);
    assert.ok(txt.includes('فيديو محوري'));
    assert.ok(txt.includes('مراجعة عاجلة'));
    assert.ok(txt.indexOf('التعليق الأول يدويا') < txt.indexOf('التعليق الثاني يدويا'));

    const docx = buildMasalaDocxDocument(compatMasala, 'Amiri');
    const buf = await Packer.toBuffer(docx);
    assert.ok(buf.byteLength > 3000);

    const extractedLinks = extractMasalaLinksFromDoc(compatMasala.content);
    assert.ok(extractedLinks.some((l) => l.masalaId === 'm_inner' && l.title === 'مسألة داخل تعليق'));

    const plain = extractPlainTextFromDocJson(compatMasala.content);
    assert.ok(plain.includes('فقرة مهمة'));
    assert.ok(plain.includes('مسألة داخل تعليق'));
    assert.ok(plain.includes('مراجعة عاجلة'));
  });

  it('exports subPaperDeck items and extracts links and plain text inside sub-papers', async () => {
    const deckMasala: Masala = {
      ...mediaRichMasala,
      id: 'm_subpaper_deck',
      content: {
        type: 'doc',
        content: [
          {
            type: 'subPaperDeck',
            attrs: {
              title: 'أدعية مأثورة',
              items: [
                {
                  id: 'sp_1',
                  title: '1',
                  color: '#8A4A1F',
                  content: {
                    type: 'doc',
                    content: [
                      {
                        type: 'paragraph',
                        content: [
                          { type: 'text', text: 'متن البطاقة الأولى مع ' },
                          { type: 'masalaLink', attrs: { masalaId: 'm_sp_ref', title: 'مسألة مرجعية' } },
                        ],
                      },
                    ],
                  },
                },
                {
                  id: 'sp_2',
                  title: '2',
                  color: '#3E7458',
                  content: {
                    type: 'doc',
                    content: [
                      {
                        type: 'paragraph',
                        content: [{ type: 'text', text: 'متن البطاقة الثانية' }],
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    };

    const html = masalaToPrintableHtml(deckMasala, 'Amiri');
    assert.ok(html.includes('أدعية مأثورة'));
    assert.ok(html.includes('متن البطاقة الأولى'));
    assert.ok(html.includes('متن البطاقة الثانية'));
    assert.ok(html.includes('مسألة مرجعية'));

    const md = masalaToMarkdown(deckMasala);
    assert.ok(md.includes('أدعية مأثورة'));
    assert.ok(md.includes('متن البطاقة الأولى'));
    assert.ok(md.includes('[[مسألة مرجعية]]'));

    const txt = masalaToPlainText(deckMasala);
    assert.ok(txt.includes('أدعية مأثورة'));
    assert.ok(txt.includes('متن البطاقة الأولى'));
    assert.ok(txt.includes('متن البطاقة الثانية'));

    const docx = buildMasalaDocxDocument(deckMasala, 'Amiri');
    const buf = await Packer.toBuffer(docx);
    assert.ok(buf.byteLength > 3000);

    const extractedLinks = extractMasalaLinksFromDoc(deckMasala.content);
    assert.ok(extractedLinks.some((l) => l.masalaId === 'm_sp_ref' && l.title === 'مسألة مرجعية'));

    const plain = extractPlainTextFromDocJson(deckMasala.content);
    assert.ok(plain.includes('أدعية مأثورة'));
    assert.ok(plain.includes('متن البطاقة الأولى'));
    assert.ok(plain.includes('متن البطاقة الثانية'));
  });

  it('never duplicates footnotes nested inside toggles, tables, or subPaperDeck items', () => {
    const nestedMasala: Masala = {
      ...mediaRichMasala,
      id: 'm_no_dup_fn',
      content: {
        type: 'doc',
        content: [
          {
            type: 'toggle',
            attrs: { open: true },
            content: [
              { type: 'toggleTitle', content: [{ type: 'text', text: 'دعاء' }] },
              {
                type: 'toggleBody',
                content: [
                  {
                    type: 'subPaperDeck',
                    attrs: {
                      title: '',
                      items: [
                        {
                          id: 'sp_fn',
                          title: '2- لفظ مسلم',
                          color: '#A64444',
                          content: {
                            type: 'doc',
                            content: [
                              {
                                type: 'paragraph',
                                content: [
                                  { type: 'text', text: 'حديث' },
                                  { type: 'footnote', attrs: { id: 'fn_unique_1', note: 'أخرجه مسلم' } },
                                ],
                              },
                            ],
                          },
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
    };

    const html = masalaToPrintableHtml(nestedMasala, 'Amiri');
    assert.equal((html.match(/id="fn-fn_unique_1"/g) || []).length, 1);
    assert.equal((html.match(/id="fnref-fn_unique_1"/g) || []).length, 1);
    assert.ok(html.includes('>[1]</a>'));
    assert.ok(!html.includes('>[2]</a>'));

    const md = masalaToMarkdown(nestedMasala);
    assert.equal((md.match(/\[\^1\]:/g) || []).length, 1);
    assert.ok(!md.includes('[^2]'));
  });
});
