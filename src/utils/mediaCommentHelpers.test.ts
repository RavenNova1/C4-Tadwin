import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCommentTipTapDocFromLegacyLabel,
  buildTipTapNodesFromMediaComment,
  normalizeMediaTimestampNotes,
  parseCommentBlocks,
  parseInlineRichTokens,
  reorderMediaCommentsManually,
} from './mediaCommentHelpers';

test('normalizeMediaTimestampNotes stays backwards-compatible with old {id, time, label} items', () => {
  const res = normalizeMediaTimestampNotes([
    { id: 'old1', time: 4380, label: 'نقل لابن تيمية' },
    {
      id: 'new1',
      time: 100,
      endTime: 240,
      title: 'تعريف الكفر',
      label: 'تفصيل',
      color: 'emerald',
      pinned: true,
      collapsed: true,
      tags: ['#ابن_تيمية', 'إجماع', 'إجماع'],
    },
  ]);

  assert.equal(res.length, 2);
  assert.equal(res[0].id, 'new1'); // sorted by time ascending
  assert.equal(res[0].endTime, 240);
  assert.equal(res[0].color, 'emerald');
  assert.equal(res[0].pinned, true);
  assert.equal(res[0].collapsed, true);
  assert.deepEqual(res[0].tags, ['ابن_تيمية', 'إجماع']);
  assert.equal(res[1].id, 'old1');
  assert.equal(res[1].endTime, undefined);
});

test('parseInlineRichTokens parses bold, italic, highlight, and inline colors', () => {
  const tokens = parseInlineRichTokens('نص **مهم** و ==مظلل== و *مائل* و [r:تحذير]');
  assert.equal(tokens.some((t) => t.bold && t.text === 'مهم'), true);
  assert.equal(tokens.some((t) => t.highlight && t.text === 'مظلل'), true);
  assert.equal(tokens.some((t) => t.italic && t.text === 'مائل'), true);
  assert.equal(tokens.some((t) => t.color === '#8E3535' && t.text === 'تحذير'), true);
});

test('parseCommentBlocks handles nested toggles, quotes, and bullet lists', () => {
  const raw = [
    'مقدمة',
    '>> التفصيل',
    '> قول ابن تيمية',
    '- نقطة أولى',
    '- نقطة ثانية',
    '<<',
    'خاتمة',
  ].join('\n');

  const blocks = parseCommentBlocks(raw);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].type, 'paragraph');
  assert.equal(blocks[1].type, 'toggle');
  if (blocks[1].type === 'toggle') {
    assert.equal(blocks[1].title, 'التفصيل');
    assert.equal(blocks[1].blocks[0].type, 'quote');
    assert.equal(blocks[1].blocks[1].type, 'bullets');
  }
  assert.equal(blocks[2].type, 'paragraph');
});

test('buildTipTapNodesFromMediaComment emits native toggle node when asToggle is true', () => {
  const node = buildTipTapNodesFromMediaComment({
    seconds: 4380,
    endTime: 4440,
    label: '01:13:00',
    mediaSrc: 'https://www.youtube.com/watch?v=abc',
    mediaTitle: 'الدرس 1',
    commentTitle: 'نقل ابن تيمية',
    commentBody: '**الكفر** هو عدم الإيمان\n>> شرح\nتفصيل هنا\n<<',
    colorKey: 'rose',
    asToggle: true,
  });

  assert.equal(node.type, 'toggle');
  assert.equal(node.content[0].type, 'toggleTitle');
  assert.equal(node.content[0].content[0].type, 'mediaTimestamp');
  assert.equal(node.content[0].content[0].attrs.label, '01:13:00 – 01:14:00');
  assert.equal(node.content[1].type, 'toggleBody');
  assert.equal(node.content[1].content[1].type, 'toggle');
});

test('normalizeMediaTimestampNotes preserves valid TipTap doc and accepts doc-only comment', () => {
  const richDoc = {
    type: 'doc',
    content: [
      {
        type: 'toggle',
        attrs: { open: true },
        content: [
          { type: 'toggleTitle', content: [{ type: 'text', text: 'طية غنية' }] },
          {
            type: 'toggleBody',
            content: [
              {
                type: 'paragraph',
                content: [
                  { type: 'masalaLink', attrs: { masalaId: 'm1', title: 'الإيمان' } },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  const res = normalizeMediaTimestampNotes([
    { id: 'doc_only', time: 120, label: '', doc: richDoc },
    { id: 'bad_doc', time: 150, label: 'نص', doc: { type: 'invalid' } },
    { id: 'empty_bad', time: 180, label: '', doc: { type: 'invalid' } },
  ]);

  assert.equal(res.length, 2);
  assert.equal(res[0].id, 'doc_only');
  assert.deepEqual(res[0].doc, richDoc);
  assert.equal(res[1].id, 'bad_doc');
  assert.equal(res[1].doc, undefined);
});

test('buildCommentTipTapDocFromLegacyLabel and buildTipTapNodesFromMediaComment handle rich commentDoc', () => {
  const legacyDoc = buildCommentTipTapDocFromLegacyLabel(
    '**مهم**\n>> تفصيل\n> اقتباس\n<<'
  );
  assert.equal(legacyDoc.type, 'doc');
  assert.equal(legacyDoc.content[0].type, 'paragraph');
  assert.equal(legacyDoc.content[1].type, 'toggle');

  const built = buildTipTapNodesFromMediaComment({
    seconds: 90,
    label: '01:30',
    mediaSrc: 'https://www.youtube.com/watch?v=xyz',
    mediaTitle: 'درس',
    commentDoc: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'masalaLink', attrs: { masalaId: 'm9', title: 'الولاء والبراء' } },
          ],
        },
        {
          type: 'toggle',
          attrs: { open: true },
          content: [
            { type: 'toggleTitle', content: [{ type: 'text', text: 'شاهد' }] },
            { type: 'toggleBody', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'دليل' }] }] },
          ],
        },
      ],
    },
    asToggle: false,
  });

  assert.ok(Array.isArray(built));
  assert.equal(built[0].content[0].type, 'mediaTimestamp');
  assert.equal(built[0].content[2].type, 'masalaLink');
  assert.equal(built[1].type, 'toggle');
});

test('normalizeMediaTimestampNotes preserves edgeBookmark and manual order, and reorderMediaCommentsManually reindexes cleanly', () => {
  const res = normalizeMediaTimestampNotes([
    {
      id: 'c1',
      time: 100,
      label: 'أول',
      order: 2,
      edgeBookmark: { color: '#c94a4a', label: ' مهم جدا ', side: 'left' },
    },
    {
      id: 'c2',
      time: 200,
      label: 'ثاني',
      order: 0,
      edgeBookmark: { color: 'invalid' },
    },
    {
      id: 'c3',
      time: 300,
      label: 'ثالث',
      order: 1,
    },
  ]);

  assert.deepEqual(res[0].edgeBookmark, { color: '#C94A4A', label: 'مهم جدا', side: 'left' });
  assert.equal(res[0].order, 2);
  assert.equal(res[1].edgeBookmark, undefined);
  assert.equal(res[1].order, 0);

  const reordered = reorderMediaCommentsManually(res, 'c3', 'c1', 'before');
  assert.deepEqual(reordered.map((x) => x.id), ['c3', 'c1', 'c2']);
  assert.deepEqual(reordered.map((x) => x.order), [0, 1, 2]);
});
