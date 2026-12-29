import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Packer } from 'docx';
import {
  canDescendTransclusion,
  extractBlockContextPreview,
  extractDocumentFootnotes,
  extractDocumentSections,
  extractLinkableBlocks,
  makeTransclusionCycleKey,
  sliceSectionNodes,
  collectDocMatchFingerprints,
  findCrossMasalaToggleMatches,
} from './sectionTransclusionHelpers';
import {
  detectWikiEmbedTrigger,
  extractMasalaLinksFromDoc,
  syncMasalaLinkTitlesInDoc,
} from './crossLinkHelpers';
import { allMasailToCompendiumHtml, allMasailToCompendiumMarkdown } from './exporter';
import { buildMultipleMasailDocxDocument } from './docxExport';
import { Masala, Folder } from '../types';

const sourceMasala: Masala = {
  id: 'm_src',
  title: 'أحكام الإجارة',
  folderId: 'f1',
  tags: ['فقه'],
  createdAt: '2026-11-01T10:00:00Z',
  updatedAt: '2026-11-01T10:00:00Z',
  isFavorite: false,
  isArchived: false,
  isDeleted: false,
  plainText: 'المبحث الأول تعريف الإجارة المبحث الثاني شروط الصحة',
  content: {
    type: 'doc',
    content: [
      {
        type: 'heading',
        attrs: { level: 1 },
        content: [{ type: 'text', text: 'المبحث الأول: تعريف الإجارة' }],
      },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'هي عقد على منفعة مقصودة معلومة.' }],
      },
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'أركانها' }],
      },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'العاقدان والصيغة والمعقود عليه.' }],
      },
      {
        type: 'heading',
        attrs: { level: 1 },
        content: [{ type: 'text', text: 'المبحث الثاني: شروط الصحة' }],
      },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'لا يصح إلا من جائز التصرف.' }],
      },
      {
        type: 'toggle',
        attrs: { open: true },
        content: [
          { type: 'toggleTitle', content: [{ type: 'text', text: 'فروع متفرقة في الإجارة' }] },
          {
            type: 'toggleBody',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'الفرع الأول في إجارة الدار.' }] },
            ],
          },
        ],
      },
    ],
  },
};

const hostMasala: Masala = {
  id: 'm_host',
  title: 'ملخص المعاملات',
  folderId: 'f1',
  tags: [],
  createdAt: '2026-11-02T10:00:00Z',
  updatedAt: '2026-11-02T10:00:00Z',
  isFavorite: false,
  isArchived: false,
  isDeleted: false,
  plainText: 'ملخص مضمن',
  content: {
    type: 'doc',
    content: [
      {
        type: 'sectionTransclusion',
        attrs: {
          masalaId: 'm_src',
          masalaTitle: 'أحكام الإجارة',
          sectionTitle: 'المبحث الأول: تعريف الإجارة',
        },
      },
    ],
  },
};

const folders: Folder[] = [
  { id: 'f1', name: 'الفقه', parentId: null, order: 0, createdAt: '2026-01-01' },
];

describe('Obsidian-Style Section Transclusion & Wiki # Triggers', () => {
  it('extractDocumentSections extracts all headings and toggles accurately', () => {
    const secs = extractDocumentSections(sourceMasala.content);
    assert.equal(secs.length, 4);
    assert.equal(secs[0].title, 'المبحث الأول: تعريف الإجارة');
    assert.equal(secs[0].kind, 'heading');
    assert.equal(secs[3].title, 'فروع متفرقة في الإجارة');
    assert.equal(secs[3].kind, 'toggle');
  });

  it('sliceSectionNodes slices heading hierarchy until next equal/higher heading and matches Arabic loosely', () => {
    // Query omits hamza/colons nuance via exact spelling without hamza
    const sliced = sliceSectionNodes(sourceMasala.content, 'المبحث الأول: تعريف الاجاره');
    assert.equal(sliced.found, true);
    assert.equal(sliced.kind, 'heading');
    // Should include H1 + p + H2 ('أركانها') + p, and stop BEFORE H1 ('المبحث الثاني')
    assert.equal(sliced.nodes.length, 4);
    assert.ok(sliced.plainText.includes('أركانها'));
    assert.ok(!sliced.plainText.includes('شروط الصحة'));
  });

  it('sliceSectionNodes extracts toggle body blocks directly', () => {
    const sliced = sliceSectionNodes(sourceMasala.content, 'فروع متفرقه في الاجارة');
    assert.equal(sliced.found, true);
    assert.equal(sliced.kind, 'toggle');
    assert.ok(sliced.plainText.includes('إجارة الدار'));
  });

  it('enforces circular transclusion protection and max depth', () => {
    const k1 = makeTransclusionCycleKey('m1', 'قسم ١');
    assert.equal(canDescendTransclusion([k1], 'm1', 'قسم ١'), false);
    assert.equal(canDescendTransclusion([k1], 'm2', 'قسم ١'), true);
    assert.equal(canDescendTransclusion(['a::', 'b::', 'c::'], 'd', 's'), false);
  });

  it('detectWikiEmbedTrigger parses both [[ link and ![[ embed with #section', () => {
    const normal = detectWikiEmbedTrigger('انظر [[الاجارة#أركان');
    assert.equal(normal.active, true);
    assert.equal(normal.isEmbed, false);
    assert.equal(normal.hasHash, true);
    assert.equal(normal.masalaQuery, 'الاجارة');
    assert.equal(normal.sectionQuery, 'أركان');

    const embed = detectWikiEmbedTrigger('![[أحكام');
    assert.equal(embed.active, true);
    assert.equal(embed.isEmbed, true);
    assert.equal(embed.triggerLength, 8);
  });

  it('tracks sectionTransclusion in backlinks & updates titles on Masala rename', () => {
    const links = extractMasalaLinksFromDoc(hostMasala.content);
    assert.equal(links.length, 1);
    assert.equal(links[0].masalaId, 'm_src');

    const synced = syncMasalaLinkTitlesInDoc(hostMasala.content, 'm_src', 'فقه الإجارة الجديد');
    assert.equal(synced.changed, true);
    assert.equal(synced.doc.content[0].attrs.masalaTitle, 'فقه الإجارة الجديد');
  });

  it('resolves live transclusion content across HTML, Markdown, and DOCX exports', async () => {
    const md = allMasailToCompendiumMarkdown([hostMasala, sourceMasala], folders);
    assert.ok(md.includes('> [!quote] 📑 أحكام الإجارة#المبحث الأول: تعريف الإجارة'));
    assert.ok(md.includes('هي عقد على منفعة مقصودة معلومة.'));

    const html = allMasailToCompendiumHtml([hostMasala, sourceMasala], folders, 'Amiri');
    assert.ok(html.includes('class="transclusion-export"'));
    assert.ok(html.includes('هي عقد على منفعة مقصودة معلومة.'));

    const docx = buildMultipleMasailDocxDocument([hostMasala, sourceMasala], folders, 'Amiri');
    const buf = await Packer.toBuffer(docx);
    assert.equal(buf[0], 0x50);
    assert.equal(buf[1], 0x4b);
  });

  it('extractLinkableBlocks, extractBlockContextPreview, extractDocumentFootnotes, and ^ line trigger work cleanly', () => {
    const lineTrigger = detectWikiEmbedTrigger('انظر [[الإجارة^العاقدان');
    assert.equal(lineTrigger.active, true);
    assert.equal(lineTrigger.hasHash, true);
    assert.equal(lineTrigger.anchorKind, 'block');
    assert.equal(lineTrigger.masalaQuery, 'الإجارة');
    assert.equal(lineTrigger.sectionQuery, 'العاقدان');

    const blocks = extractLinkableBlocks(sourceMasala.content);
    const bodyBlock = blocks.find((b) => b.text.includes('العاقدان'));
    assert.ok(bodyBlock, 'Expected paragraph block in extractLinkableBlocks');
    assert.equal(bodyBlock.sectionContext, 'أركانها');

    const preview = extractBlockContextPreview(sourceMasala.content, {
      targetKind: 'block',
      targetBlockIndex: bodyBlock.blockIndex,
      targetBlockText: bodyBlock.text,
    });
    assert.ok(preview);
    assert.equal(preview.matchedLine, 'العاقدان والصيغة والمعقود عليه.');
    assert.equal(preview.beforeLine, 'أركانها');
    assert.equal(preview.afterLine, 'المبحث الثاني: شروط الصحة');

    const fnDoc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'نص مسألة' },
            { type: 'footnote', attrs: { id: 'fn_a', note: 'انظر المغني (4/12)' } },
            { type: 'footnote', attrs: { id: 'fn_b', note: 'مجموع الفتاوى (20/15)' } },
          ],
        },
      ],
    };
    const fns = extractDocumentFootnotes(fnDoc);
    assert.equal(fns.length, 2);
    assert.equal(fns[0].index, 1);
    assert.equal(fns[1].note, 'مجموع الفتاوى (20/15)');
  });

  it('tracks toggleId across renames/edits and finds cross-Masala toggle matches', () => {
    const originalToggleDoc = {
      type: 'doc',
      content: [
        {
          type: 'toggle',
          attrs: { toggleId: 'tog_shared_1', collapsed: false },
          content: [
            { type: 'toggleTitle', content: [{ type: 'text', text: 'المسألة المنسوخة الأولى' }] },
            {
              type: 'toggleBody',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'تفصيل منقول ومعتمد' }] }],
            },
          ],
        },
      ],
    };

    // Simulate renaming and editing the target toggle after citation creation
    const editedTargetDoc = {
      type: 'doc',
      content: [
        {
          type: 'toggle',
          attrs: { toggleId: 'tog_shared_1', collapsed: true },
          content: [
            { type: 'toggleTitle', content: [{ type: 'text', text: 'عنوان محدث بعد التعديل' }] },
            {
              type: 'toggleBody',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'تم تعديل المتن مع بقاء المعرّف' }] }],
            },
          ],
        },
      ],
    };

    const sliced = sliceSectionNodes(editedTargetDoc, 'المسألة المنسوخة الأولى', 'tog_shared_1');
    assert.equal(sliced.found, true);
    assert.equal(sliced.kind, 'toggle');
    assert.equal(sliced.toggleId, 'tog_shared_1');
    assert.equal(sliced.sectionTitle, 'عنوان محدث بعد التعديل');
    assert.ok(sliced.plainText.includes('تم تعديل المتن'));

    const preview = extractBlockContextPreview(editedTargetDoc, {
      targetLabel: 'المسألة المنسوخة الأولى',
      targetToggleId: 'tog_shared_1',
    });
    assert.ok(preview);
    assert.equal(preview?.matchedLine, 'عنوان محدث بعد التعديل');
    assert.ok(preview?.afterLine?.includes('تم تعديل المتن'));

    const fp = collectDocMatchFingerprints(originalToggleDoc);
    assert.equal(fp.toggleIds.has('tog_shared_1'), true);
    assert.equal(fp.normalizedTexts.size > 0, true);

    const byIdMatches = findCrossMasalaToggleMatches({
      toggleId: 'tog_shared_1',
      toggleTitle: 'أي عنوان مختلف',
      currentMasalaId: 'm_curr',
      masail: [
        { id: 'm_curr', title: 'الحالية', content: originalToggleDoc },
        { id: 'm_other', title: 'الأخرى', content: editedTargetDoc },
        { id: 'm_arch', title: 'مؤرشفة', isArchived: true, content: editedTargetDoc },
      ],
    });
    assert.equal(byIdMatches.length, 1);
    assert.equal(byIdMatches[0].masalaId, 'm_other');
    assert.equal(byIdMatches[0].matchReason, 'toggle_id');

    const byContentMatches = findCrossMasalaToggleMatches({
      toggleTitle: 'المَسْأَلَةُ المَنْسُوخَةُ الأُولَى',
      toggleBodyText: 'تفصيل منقول ومعتمد',
      currentMasalaId: 'm_curr',
      masail: [
        { id: 'm_curr', title: 'الحالية', content: originalToggleDoc },
        { id: 'm_other_2', title: 'نسخة مطابقة', content: originalToggleDoc },
      ],
    });
    assert.equal(byContentMatches.length, 1);
    assert.equal(byContentMatches[0].masalaId, 'm_other_2');
    assert.equal(byContentMatches[0].matchReason, 'exact_content');
  });

  it('indexes video cards, legacy & rich TipTap timestamp comments, and local media markers accurately', () => {
    const mediaDoc = {
      type: 'doc',
      content: [
        {
          type: 'bookmarkBlock',
          attrs: {
            url: 'https://www.youtube.com/watch?v=beNYuQk4BMI',
            title: 'شرح مفيد المستفيد 1',
            bookmarks: [
              {
                id: 'c_legacy',
                time: 600,
                endTime: 660,
                title: 'قول ابن تيمية',
                tags: ['الإيمان'],
                label: '**المقصود** هنا أنه ينبغي للمسلم أن يقدر قدر كلام الله',
              },
              {
                id: 'c_rich',
                time: 2400,
                label: '',
                doc: {
                  type: 'doc',
                  content: [
                    {
                      type: 'toggle',
                      attrs: { open: true },
                      content: [
                        { type: 'toggleTitle', content: [{ type: 'text', text: 'طية داخل الفيديو' }] },
                        {
                          type: 'toggleBody',
                          content: [
                            {
                              type: 'paragraph',
                              content: [{ type: 'text', text: 'نقل نفيس من تفسير الطبري' }],
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        },
        {
          type: 'audioBlock',
          attrs: {
            src: '/api/attachments/lesson.opus',
            title: 'تسجيل الدرس الصوتي',
            markers: [{ id: 'mk_1', time: 95, label: 'بداية الدليل' }],
          },
        },
      ],
    };

    const blocks = extractLinkableBlocks(mediaDoc, 50);
    assert.equal(blocks.length, 5);
    assert.equal(blocks[0].kind, 'mediaCard');
    assert.equal(blocks[0].text, 'شرح مفيد المستفيد 1');

    assert.equal(blocks[1].kind, 'mediaComment');
    assert.equal(blocks[1].commentId, 'c_legacy');
    assert.equal(blocks[1].timeLabel, '10:00 – 11:00');
    assert.equal(blocks[1].sectionContext, 'شرح مفيد المستفيد 1');
    assert.ok(blocks[1].bodyPreview?.includes('ينبغي للمسلم'));
    assert.deepEqual(blocks[1].tags, ['الإيمان']);

    assert.equal(blocks[2].kind, 'mediaComment');
    assert.equal(blocks[2].commentId, 'c_rich');
    assert.equal(blocks[2].timeLabel, '40:00');
    assert.ok(blocks[2].text.includes('طية داخل الفيديو'));
    assert.ok(blocks[2].text.includes('تفسير الطبري'));

    assert.equal(blocks[3].kind, 'mediaCard');
    assert.equal(blocks[4].kind, 'mediaComment');
    assert.equal(blocks[4].commentId, 'mk_1');
    assert.equal(blocks[4].timeLabel, '01:35');

    const preview = extractBlockContextPreview(mediaDoc, {
      targetKind: 'block',
      targetCommentId: 'c_rich',
      targetLabel: '40:00',
    });
    assert.ok(preview);
    assert.equal(preview?.kind, 'mediaComment');
    assert.equal(preview?.sectionTitle, 'شرح مفيد المستفيد 1');
    assert.ok(preview?.matchedLine.includes('تفسير الطبري'));
  });
});
