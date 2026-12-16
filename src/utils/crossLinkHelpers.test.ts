import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeArabicForLink,
  detectWikiLinkTrigger,
  rankMasalaLinkCandidates,
  computeBacklinksAndMentions,
  convertFirstUnlinkedMentionToMasalaLink,
  syncMasalaLinkTitlesInDoc,
  extractMasalaLinksFromDoc,
} from './crossLinkHelpers';

test('normalizeArabicForLink strips tashkeel and normalizes Arabic letter variants', () => {
  assert.equal(normalizeArabicForLink('صَلاةُ الجَمَاعَةِ'), 'صلاه الجماعه');
  assert.equal(normalizeArabicForLink('أحكام الإيمان والآخرة'), 'احكام الايمان والاخره');
  assert.equal(normalizeArabicForLink('مُوسَى و عيسى'), 'موسي و عيسي');
});

test('detectWikiLinkTrigger activates on [[ and closes cleanly on ] or newline', () => {
  assert.deepEqual(detectWikiLinkTrigger('قال الشيخ في [['), {
    active: true,
    query: '',
    triggerLength: 2,
  });
  assert.deepEqual(detectWikiLinkTrigger('راجع [[صلاة الجماعة'), {
    active: true,
    query: 'صلاة الجماعة',
    triggerLength: 14,
  });
  assert.equal(detectWikiLinkTrigger('راجع [[صلاة الجماعة]] ثم').active, false);
  assert.equal(detectWikiLinkTrigger('راجع [[صلاة\nالجماعة').active, false);
  // Arabic RTL mirrored brackets ]] activate cleanly at boundary when no open [[ precedes them
  assert.deepEqual(detectWikiLinkTrigger(']]'), {
    active: true,
    query: '',
    triggerLength: 2,
  });
  assert.deepEqual(detectWikiLinkTrigger('راجع ]]التوحيد'), {
    active: true,
    query: 'التوحيد',
    triggerLength: 9,
  });
});

test('rankMasalaLinkCandidates strictly excludes deleted and archived masail and matches tashkeel-free', () => {
  const folders = [{ id: 'f1', name: 'الفقه', color: '#10b981' }];
  const masail = [
    { id: '1', title: 'صَلاةُ الجَمَاعَةِ', folderId: 'f1', plainText: 'حكم صلاة الجماعة', updatedAt: '2026-01-02' },
    { id: '2', title: 'صلاة الجماعة في السفر', folderId: 'f1', isArchived: true, updatedAt: '2026-01-03' },
    { id: '3', title: 'صلاة الجماعة محذوفة', folderId: 'f1', isDeleted: true, updatedAt: '2026-01-04' },
    { id: '4', title: 'أحكام الوضوء', folderId: 'f1', plainText: 'مبحث في الطهارة', updatedAt: '2026-01-05' },
  ];

  const results = rankMasalaLinkCandidates(masail, folders, 'صلاة الجماعة');
  assert.equal(results.length, 1);
  assert.equal(results[0].id, '1');
  assert.equal(results[0].folderName, 'الفقه');
});

test('computeBacklinksAndMentions detects direct links, unlinked mentions, outgoing links, and shared tags while excluding archive/trash', () => {
  const folders = [{ id: 'f1', name: 'العقيدة', color: '#f59e0b' }];
  const target = {
    id: 'm-target',
    title: 'توحيد الألوهية',
    folderId: 'f1',
    tags: ['التوحيد', 'العقيدة'],
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'انظر أيضا ' },
            { type: 'masalaLink', attrs: { masalaId: 'm-out', title: 'توحيد الربوبية' } },
          ],
        },
      ],
    },
    updatedAt: '2026-02-01',
  };

  const directSource = {
    id: 'm-direct',
    title: 'أقسام التوحيد',
    folderId: 'f1',
    tags: ['التوحيد'],
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'أعظمها ' },
            { type: 'masalaLink', attrs: { masalaId: 'm-target', title: 'توحيد الألوهية' } },
            { type: 'text', text: ' وهو إفراد الله بالعبادة.' },
          ],
        },
      ],
    },
    updatedAt: '2026-02-05',
  };

  const unlinkedSource = {
    id: 'm-unlinked',
    title: 'معنى العبادة',
    folderId: 'f1',
    tags: ['العقيدة'],
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'وهذا هو أصل تَوْحِيدِ الأُلُوهِيَّةِ عند أهل السنة.' }],
        },
      ],
    },
    updatedAt: '2026-02-04',
  };

  const archivedSource = {
    id: 'm-archived',
    title: 'مسألة مؤرشفة',
    isArchived: true,
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'masalaLink', attrs: { masalaId: 'm-target', title: 'توحيد الألوهية' } }],
        },
      ],
    },
  };

  const outgoingTarget = {
    id: 'm-out',
    title: 'توحيد الربوبية',
    folderId: 'f1',
    tags: ['التوحيد', 'العقيدة'],
    updatedAt: '2026-02-03',
  };

  const result = computeBacklinksAndMentions(
    target,
    [target, directSource, unlinkedSource, archivedSource, outgoingTarget],
    folders
  );

  assert.equal(result.directBacklinks.length, 1);
  assert.equal(result.directBacklinks[0].masalaId, 'm-direct');
  assert.ok(result.directBacklinks[0].snippet.includes('توحيد الألوهية'));

  assert.equal(result.unlinkedMentions.length, 1);
  assert.equal(result.unlinkedMentions[0].masalaId, 'm-unlinked');

  assert.equal(result.outgoingLinks.length, 1);
  assert.equal(result.outgoingLinks[0].masalaId, 'm-out');

  assert.equal(result.relatedByTags[0].masalaId, 'm-out');
  assert.equal(result.relatedByTags[0].sharedTags.length, 2);
});

test('convertFirstUnlinkedMentionToMasalaLink converts diacriticized Arabic mention into masalaLink AST node', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'وقد ذُكر في تَوْحِيدِ الأُلُوهِيَّةِ تفصيل مهم.' }],
      },
    ],
  };

  const res = convertFirstUnlinkedMentionToMasalaLink(doc, 'm-target', 'توحيد الألوهية');
  assert.equal(res.changed, true);
  const paraContent = res.doc.content[0].content;
  assert.equal(paraContent.length, 3);
  assert.equal(paraContent[0].text, 'وقد ذُكر في ');
  assert.deepEqual(paraContent[1], {
    type: 'masalaLink',
    attrs: { masalaId: 'm-target', title: 'توحيد الألوهية' },
  });
  assert.equal(paraContent[2].text, ' تفصيل مهم.');
});

test('syncMasalaLinkTitlesInDoc updates matching masalaLink nodes on title rename', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'masalaLink', attrs: { masalaId: 'm-1', title: 'العنوان القديم' } },
          { type: 'masalaLink', attrs: { masalaId: 'm-2', title: 'مسألة أخرى' } },
        ],
      },
    ],
  };

  const res = syncMasalaLinkTitlesInDoc(doc, 'm-1', 'العنوان الجديد');
  assert.equal(res.changed, true);
  assert.equal(res.doc.content[0].content[0].attrs.title, 'العنوان الجديد');
  assert.equal(res.doc.content[0].content[1].attrs.title, 'مسألة أخرى');

  const extracted = extractMasalaLinksFromDoc(res.doc);
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].title, 'العنوان الجديد');
});
