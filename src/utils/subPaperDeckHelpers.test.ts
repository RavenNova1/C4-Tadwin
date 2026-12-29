import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SUB_PAPER_DECK_CONFIG,
  countSubPaperFootnotes,
  countSubPaperWords,
  createDefaultSubPaperItems,
  createSubPaperItem,
  getSubPaperPreviewText,
  normalizeSubPaperDeckConfig,
  normalizeSubPaperItems,
  reorderSubPaperItems,
} from './subPaperDeckHelpers';
import { extractSnapshotParagraphs } from './backupSnapshotHelpers';
import { extractDocumentFootnotes, extractLinkableBlocks } from './sectionTransclusionHelpers';
import { serializeProseMirrorNodeToText } from './editorHelpers';
import { getBlockArabicLabel } from './blockEditorHelpers';

test('createDefaultSubPaperItems creates 4 clean generic numbered sub-papers', () => {
  const items = createDefaultSubPaperItems(4);
  assert.equal(items.length, 4);
  assert.deepEqual(items.map((x) => x.title), ['1', '2', '3', '4']);
  assert.equal(items[0].content.type, 'doc');
});

test('normalizeSubPaperItems deduplicates IDs, guards invalid colors, and restores empty docs', () => {
  const clean = normalizeSubPaperItems([
    { id: 'a', title: 'أول', color: '#8A4A1F', content: { type: 'bad' } },
    { id: 'a', title: 'ثان', color: 'javascript:bad' },
  ]);
  assert.equal(clean.length, 2);
  assert.notEqual(clean[0].id, clean[1].id);
  assert.equal(clean[0].color, '#8A4A1F');
  assert.equal(clean[1].color, undefined);
  assert.equal(clean[0].content.type, 'doc');
});

test('countSubPaperWords and reorderSubPaperItems work accurately', () => {
  const a = createSubPaperItem(1, '1');
  a.content = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'كلمة أولى ثانية ثالثة' }],
      },
    ],
  };
  const b = createSubPaperItem(2, '2');
  assert.equal(countSubPaperWords(a.content), 4);
  assert.equal(countSubPaperWords(b.content), 0);

  const reordered = reorderSubPaperItems([a, b], b.id, a.id);
  assert.deepEqual(reordered.map((x) => x.id), [b.id, a.id]);
});

test('getSubPaperPreviewText formats verses/footnotes and truncates long content with ellipsis', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'نص أول مهم' },
          { type: 'footnote', attrs: { id: 'f1', note: 'تخريج' } },
        ],
      },
      {
        type: 'quranVerse',
        attrs: { text: 'اهْدِنَا الصِّرَاطَ الْمُسْتَقِيمَ' },
      },
    ],
  };

  assert.equal(countSubPaperFootnotes(doc), 1);
  const shortPreview = getSubPaperPreviewText(doc, 280);
  assert.equal(shortPreview.truncated, false);
  assert.ok(shortPreview.text.includes('نص أول مهم [1]'));
  assert.ok(shortPreview.text.includes('﴿اهْدِنَا الصِّرَاطَ الْمُسْتَقِيمَ﴾'));

  const longPreview = getSubPaperPreviewText(doc, 18);
  assert.equal(longPreview.truncated, true);
  assert.ok(longPreview.text.endsWith('...'));
});

test('subPaperDeck works across snapshots, footnotes extraction, linkable blocks, and clipboard text', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'subPaperDeck',
        attrs: {
          title: 'مجموعة فوائد',
          edgeBookmark: { color: '#8A4A1F', label: 'مهمة' },
          items: [
            {
              id: 'sp_a',
              title: 'البطاقة الأولى',
              color: '#8A4A1F',
              content: {
                type: 'doc',
                content: [
                  {
                    type: 'paragraph',
                    content: [
                      { type: 'text', text: 'شرح مختصر هنا' },
                      { type: 'footnote', attrs: { id: 'fn_sp_1', note: 'توثيق داخلي' } },
                    ],
                  },
                  {
                    type: 'quranVerse',
                    attrs: { text: 'إِيَّاكَ نَعْبُدُ', surahName: 'الفاتحة' },
                  },
                ],
              },
            },
          ],
        },
      },
    ],
  };

  assert.equal(getBlockArabicLabel('subPaperDeck'), 'بطاقات صفحات فرعية');

  const snaps = extractSnapshotParagraphs({ content: doc, draftContent: doc });
  assert.ok(snaps.some((b) => b.meta?.badge?.includes('صفحات فرعية') && b.meta?.badge?.includes('مهمة')));
  assert.ok(snaps.some((b) => b.text.includes('البطاقة الأولى') && b.text.includes('توثيق داخلي') && b.text.includes('إِيَّاكَ نَعْبُدُ')));
  assert.ok(snaps.some((b) => b.kind === 'draft' && b.text.includes('شرح مختصر هنا')));

  const fns = extractDocumentFootnotes(doc);
  assert.equal(fns.length, 1);
  assert.equal(fns[0].note, 'توثيق داخلي');

  const linkables = extractLinkableBlocks(doc);
  assert.ok(linkables.some((b) => b.text.includes('البطاقة الأولى')));

  const clip = serializeProseMirrorNodeToText(doc);
  assert.ok(clip.includes('مجموعة فوائد'));
  assert.ok(clip.includes('البطاقة الأولى'));
  assert.ok(clip.includes('توثيق داخلي'));
});

test('normalizeSubPaperDeckConfig clamps bounds, validates enums, and provides defaults', () => {
  const def = normalizeSubPaperDeckConfig(null);
  assert.equal(def.columns, DEFAULT_SUB_PAPER_DECK_CONFIG.columns);
  assert.equal(def.borderWidth, 1.5);

  const custom = normalizeSubPaperDeckConfig({
    columns: 3,
    width: 'medium',
    gap: 'wide',
    minHeight: 999,
    radius: -5,
    borderWidth: 2,
    accentStyle: 'top',
    accentThickness: 12,
    surface: 'parchment',
    shadow: 'strong',
    titleSize: 50,
    titleAlign: 'center',
    previewSize: 8,
    previewLines: 0,
    lineHeight: 3.5,
    showHeaderDivider: false,
  });
  assert.equal(custom.columns, 3);
  assert.equal(custom.width, 'medium');
  assert.equal(custom.gap, 'wide');
  assert.equal(custom.minHeight, 380);
  assert.equal(custom.radius, 4);
  assert.equal(custom.borderWidth, 2);
  assert.equal(custom.accentStyle, 'top');
  assert.equal(custom.accentThickness, 8);
  assert.equal(custom.surface, 'parchment');
  assert.equal(custom.shadow, 'strong');
  assert.equal(custom.titleSize, 28);
  assert.equal(custom.titleAlign, 'center');
  assert.equal(custom.previewSize, 12);
  assert.equal(custom.previewLines, 0);
  assert.equal(custom.lineHeight, 2.3);
  assert.equal(custom.showHeaderDivider, false);
});
