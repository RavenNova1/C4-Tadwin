import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPANDED_FOLDERS_STORAGE_KEY,
  DRAFT_FOLDER_ID,
  DRAFT_FOLDER_NAME,
  isDraftFolder,
  ensureDraftFolder,
  getNextDefaultMasalaTitle,
  loadExpandedFolders,
  saveExpandedFolders,
  toggleFolderExpandedState,
  setFolderExpandedState,
  filterAndSortMasail,
  getRecentlyEditedMasail,
  formatRelativeEditTime,
  getEffectiveEditTimestamp,
  computeDocumentContentFingerprint,
  groupMasailByEditBucket,
  formatExactArabicDateTime,
  getMasalaAllFolderIds,
  doesMasalaBelongToFolder,
  toggleMasalaSecondaryFolder,
} from './sidebarStateHelpers';
import { Folder, Masala } from '../types';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    dump: () => store,
  };
}

test('loadExpandedFolders defaults to all collapsed ({}) and ignores invalid entries', () => {
  const storage = createMemoryStorage();
  assert.deepEqual(loadExpandedFolders(storage), {});

  storage.setItem(EXPANDED_FOLDERS_STORAGE_KEY, '{"f1":true,"f2":false,"f3":"bad"}');
  assert.deepEqual(loadExpandedFolders(storage), { f1: true });

  storage.setItem(EXPANDED_FOLDERS_STORAGE_KEY, 'not-json');
  assert.deepEqual(loadExpandedFolders(storage), {});
});

test('saveExpandedFolders and toggleFolderExpandedState persist expanded IDs only', () => {
  const storage = createMemoryStorage();
  let state = loadExpandedFolders(storage);
  assert.equal(Boolean(state['f1']), false);

  state = toggleFolderExpandedState(state, 'f1');
  assert.equal(state['f1'], true);
  saveExpandedFolders(state, storage);
  assert.deepEqual(loadExpandedFolders(storage), { f1: true });

  state = setFolderExpandedState(state, 'f2', true);
  saveExpandedFolders(state, storage);
  assert.deepEqual(loadExpandedFolders(storage), { f1: true, f2: true });

  state = toggleFolderExpandedState(state, 'f1');
  saveExpandedFolders(state, storage);
  assert.deepEqual(loadExpandedFolders(storage), { f2: true });
});

test('filterAndSortMasail includes nested subfolders and respects search & sorting', () => {
  const folders: Folder[] = [
    { id: 'root', name: 'التوحيد', order: 1, createdAt: '2026-01-01T00:00:00Z' },
    { id: 'child', name: 'الصفات', parentId: 'root', order: 1, createdAt: '2026-01-01T00:00:00Z' },
    { id: 'other', name: 'دروس', order: 2, createdAt: '2026-01-01T00:00:00Z' },
  ];

  const masail: Masala[] = [
    {
      id: 'm1',
      title: 'مقدمة التوحيد',
      content: {},
      plainText: 'بيان التوحيد',
      folderId: 'root',
      tags: ['عقيدة'],
      isFavorite: false,
      isArchived: false,
      isDeleted: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
    },
    {
      id: 'm2',
      title: 'آيات الصفات',
      content: {},
      plainText: 'إثبات الصفات',
      folderId: 'child',
      tags: ['عقيدة'],
      isFavorite: true,
      isArchived: false,
      isDeleted: false,
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-11-05T00:00:00Z',
    },
    {
      id: 'm3',
      title: 'شرح كتاب',
      content: {},
      plainText: 'درس عام',
      folderId: 'other',
      tags: [],
      isFavorite: false,
      isArchived: false,
      isDeleted: false,
      createdAt: '2026-01-03T00:00:00Z',
      updatedAt: '2026-11-10T00:00:00Z',
    },
  ];

  const inRoot = filterAndSortMasail({
    masail,
    folders,
    activeView: 'folder',
    selectedFolderId: 'root',
    selectedTag: null,
    searchQuery: '',
    sortBy: 'updated',
  });
  assert.deepEqual(
    inRoot.map((m) => m.id),
    ['m2', 'm1']
  );

  const inChild = filterAndSortMasail({
    masail,
    folders,
    activeView: 'folder',
    selectedFolderId: 'child',
    selectedTag: null,
    searchQuery: '',
    sortBy: 'updated',
  });
  assert.deepEqual(
    inChild.map((m) => m.id),
    ['m2']
  );
});

test('getRecentlyEditedMasail and recent view strictly order active Masail by updatedAt descending', () => {
  const masail: Masala[] = [
    {
      id: 'old',
      title: 'ألف',
      content: {},
      plainText: '',
      tags: [],
      isFavorite: false,
      isArchived: false,
      isDeleted: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
    },
    {
      id: 'newest',
      title: 'ياء',
      content: {},
      plainText: '',
      tags: [],
      isFavorite: false,
      isArchived: false,
      isDeleted: false,
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-11-20T12:00:00Z',
    },
    {
      id: 'archived',
      title: 'مؤرشف',
      content: {},
      plainText: '',
      tags: [],
      isFavorite: false,
      isArchived: true,
      isDeleted: false,
      createdAt: '2026-01-03T00:00:00Z',
      updatedAt: '2026-11-21T00:00:00Z',
    },
    {
      id: 'deleted',
      title: 'محذوف',
      content: {},
      plainText: '',
      tags: [],
      isFavorite: false,
      isArchived: false,
      isDeleted: true,
      createdAt: '2026-01-04T00:00:00Z',
      updatedAt: '2026-11-22T00:00:00Z',
    },
    {
      id: 'middle',
      title: 'باء',
      content: {},
      plainText: '',
      tags: [],
      isFavorite: true,
      isArchived: false,
      isDeleted: false,
      createdAt: '2026-01-05T00:00:00Z',
      updatedAt: '2026-11-15T08:00:00Z',
    },
  ];

  assert.deepEqual(
    getRecentlyEditedMasail(masail, 2).map((m) => m.id),
    ['newest', 'middle']
  );

  // Even if caller passes sortBy: 'title', 'recent' view enforces updatedAt descending
  const recentView = filterAndSortMasail({
    masail,
    folders: [],
    activeView: 'recent',
    selectedFolderId: null,
    selectedTag: null,
    searchQuery: '',
    sortBy: 'title',
  });
  assert.deepEqual(
    recentView.map((m) => m.id),
    ['newest', 'middle', 'old']
  );
});

test('formatRelativeEditTime formats compact Arabic relative timestamps accurately', () => {
  const now = new Date('2026-11-20T12:00:00Z').getTime();
  assert.equal(formatRelativeEditTime('2026-11-20T11:59:30Z', now), 'الآن');
  assert.equal(formatRelativeEditTime('2026-11-20T11:45:00Z', now), '15 د');
  assert.equal(formatRelativeEditTime('2026-11-20T09:00:00Z', now), '3 س');
  assert.equal(formatRelativeEditTime('2026-11-19T10:00:00Z', now), 'أمس');
  assert.equal(formatRelativeEditTime('2026-11-16T10:00:00Z', now), '4 ي');
  assert.equal(formatRelativeEditTime('2026-10-05T10:00:00Z', now), '05/10');
});

test('ensureDraftFolder creates Draft folder when missing and preserves existing Draft folder', () => {
  const initial: Folder[] = [
    { id: 'f1', name: 'العقيدة', order: 1, createdAt: '2026-01-01T00:00:00Z' },
  ];

  const res1 = ensureDraftFolder(initial);
  assert.equal(res1.changed, true);
  assert.equal(res1.draftFolder.id, DRAFT_FOLDER_ID);
  assert.equal(res1.draftFolder.name, DRAFT_FOLDER_NAME);
  assert.equal(res1.folders.length, 2);
  assert.equal(isDraftFolder(res1.draftFolder), true);

  const res2 = ensureDraftFolder(res1.folders);
  assert.equal(res2.changed, false);
  assert.equal(res2.folders.length, 2);
  assert.equal(res2.draftFolder.id, DRAFT_FOLDER_ID);
});

test('getNextDefaultMasalaTitle numbers default Masail sequentially starting at مسألة جديدة 1', () => {
  assert.equal(getNextDefaultMasalaTitle([]), 'مسألة جديدة 1');

  const list1 = [
    { title: 'بحث في التوحيد', isDeleted: false },
    { title: 'مسألة جديدة 1', isDeleted: false },
  ];
  assert.equal(getNextDefaultMasalaTitle(list1), 'مسألة جديدة 2');

  const list2 = [
    { title: 'مسألة جديدة 1', isDeleted: false },
    { title: 'مسألة جديدة 2', isDeleted: false },
    { title: 'مسألة جديدة 5', isDeleted: true }, // deleted items ignored
  ];
  assert.equal(getNextDefaultMasalaTitle(list2), 'مسألة جديدة 3');
});

test('getEffectiveEditTimestamp prefers lastEditedAt over updatedAt and createdAt', () => {
  assert.equal(
    getEffectiveEditTimestamp({
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-11-23T10:00:00Z',
      lastEditedAt: '2026-11-10T08:00:00Z',
    }),
    '2026-11-10T08:00:00Z'
  );
  assert.equal(
    getEffectiveEditTimestamp({
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-11-20T10:00:00Z',
    }),
    '2026-11-20T10:00:00Z'
  );
});

test('computeDocumentContentFingerprint ignores ephemeral toggle open/playback attrs but detects genuine text edits', () => {
  const docClosed = {
    type: 'doc',
    content: [
      {
        type: 'toggle',
        attrs: { open: false, title: 'عنوان' },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'نص المسألة' }] }],
      },
      {
        type: 'audioBlock',
        attrs: { src: '/a.mp3', loop: false, metaFetched: false },
      },
    ],
  };

  const docOpened = {
    type: 'doc',
    content: [
      {
        type: 'toggle',
        attrs: { open: true, title: 'عنوان' },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'نص المسألة' }] }],
      },
      {
        type: 'audioBlock',
        attrs: { src: '/a.mp3', loop: true, metaFetched: true },
      },
    ],
  };

  const docEdited = {
    type: 'doc',
    content: [
      {
        type: 'toggle',
        attrs: { open: true, title: 'عنوان' },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'نص المسألة المعدل' }] }],
      },
      {
        type: 'audioBlock',
        attrs: { src: '/a.mp3', loop: true, metaFetched: true },
      },
    ],
  };

  assert.equal(
    computeDocumentContentFingerprint(docClosed),
    computeDocumentContentFingerprint(docOpened)
  );
  assert.notEqual(
    computeDocumentContentFingerprint(docClosed),
    computeDocumentContentFingerprint(docEdited)
  );
});

test('groupMasailByEditBucket groups Masail into today, yesterday, week, and older buckets accurately', () => {
  const now = new Date(2026, 10, 23, 14, 0, 0).getTime(); // Nov 23, 2026 14:00 local
  const mk = (id: string, d: Date): Masala => ({
    id,
    title: id,
    content: {},
    plainText: '',
    tags: [],
    isFavorite: false,
    isArchived: false,
    isDeleted: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: d.toISOString(),
    lastEditedAt: d.toISOString(),
  });

  const groups = groupMasailByEditBucket(
    [
      mk('mToday', new Date(2026, 10, 23, 9, 30, 0)),
      mk('mYesterday', new Date(2026, 10, 22, 18, 0, 0)),
      mk('mWeek', new Date(2026, 10, 19, 12, 0, 0)),
      mk('mOlder', new Date(2026, 9, 1, 12, 0, 0)),
    ],
    now
  );

  assert.deepEqual(
    groups.map((g) => [g.key, g.items.map((m) => m.id)]),
    [
      ['today', ['mToday']],
      ['yesterday', ['mYesterday']],
      ['week', ['mWeek']],
      ['older', ['mOlder']],
    ]
  );

  assert.ok(formatExactArabicDateTime(new Date(2026, 10, 23, 9, 30, 0).toISOString()).length > 0);
  assert.equal(formatExactArabicDateTime('invalid-date'), '');
});

test('filterAndSortMasail completely isolates archived Masail into archive view only', () => {
  const folders: Folder[] = [
    { id: 'f1', name: 'التوحيد', order: 1, createdAt: '2026-01-01T00:00:00Z' },
  ];
  const masail: Masala[] = [
    {
      id: 'active1',
      title: 'مسألة نشطة في التوحيد',
      content: {},
      plainText: 'بحث نشط',
      folderId: 'f1',
      tags: ['عقيدة'],
      isFavorite: true,
      isArchived: false,
      isDeleted: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-11-20T00:00:00Z',
    },
    {
      id: 'arch1',
      title: 'مسألة المؤرشف السري',
      content: {},
      plainText: 'كلمة السر المؤرشف',
      folderId: 'f1',
      tags: ['عقيدة'],
      isFavorite: true,
      isArchived: true,
      isDeleted: false,
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-11-22T00:00:00Z',
    },
    {
      id: 'delArch',
      title: 'مسألة محذوفة ومؤرشفة',
      content: {},
      plainText: 'محذوف',
      folderId: 'f1',
      tags: ['عقيدة'],
      isFavorite: false,
      isArchived: true,
      isDeleted: true,
      createdAt: '2026-01-03T00:00:00Z',
      updatedAt: '2026-11-23T00:00:00Z',
    },
  ];

  // Must NOT appear in all (with or without searchQuery), favorites, recent, folder, or tag
  for (const [activeView, searchQuery, selectedFolderId, selectedTag] of [
    ['all', '', null, null],
    ['all', 'السري', null, null],
    ['favorites', '', null, null],
    ['recent', '', null, null],
    ['folder', '', 'f1', null],
    ['tag', '', null, 'عقيدة'],
  ] as const) {
    const res = filterAndSortMasail({
      masail,
      folders,
      activeView,
      selectedFolderId,
      selectedTag,
      searchQuery,
      sortBy: 'updated',
    });
    assert.ok(
      !res.some((m) => m.id === 'arch1' || m.id === 'delArch'),
      `Archived masala must not appear in view=${activeView} search="${searchQuery}"`
    );
  }

  // Must appear ONLY in archive (and support searching within archive), excluding deleted
  const archiveAll = filterAndSortMasail({
    masail,
    folders,
    activeView: 'archive',
    selectedFolderId: null,
    selectedTag: null,
    searchQuery: '',
    sortBy: 'updated',
  });
  assert.deepEqual(
    archiveAll.map((m) => m.id),
    ['arch1']
  );

  const archiveSearch = filterAndSortMasail({
    masail,
    folders,
    activeView: 'archive',
    selectedFolderId: null,
    selectedTag: null,
    searchQuery: 'السري',
    sortBy: 'updated',
  });
  assert.deepEqual(
    archiveSearch.map((m) => m.id),
    ['arch1']
  );
});

test('multi-folder shared Masail helpers resolve, toggle, and filter secondaryFolderIds', () => {
  const folders: Folder[] = [
    { id: 'f_tawhid', name: 'التوحيد', parentId: null, color: 'emerald', order: 0, createdAt: '2026-01-01' },
    { id: 'f_prophecy', name: 'النبوات', parentId: null, color: 'amber', order: 1, createdAt: '2026-01-01' },
    { id: 'f_fiqh', name: 'الفقه', parentId: null, color: 'blue', order: 2, createdAt: '2026-01-01' },
  ];
  const sharedMasala: Masala = {
    id: 'm_shared',
    title: 'دلائل النبوة',
    content: {},
    plainText: 'مبحث مشترك بين التوحيد والنبوات',
    folderId: 'f_tawhid',
    secondaryFolderIds: ['f_prophecy', 'f_tawhid'],
    tags: [],
    isFavorite: false,
    isArchived: false,
    isDeleted: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-11-24T00:00:00Z',
  };

  assert.deepEqual(getMasalaAllFolderIds(sharedMasala), ['f_tawhid', 'f_prophecy']);
  assert.equal(doesMasalaBelongToFolder(sharedMasala, new Set(['f_prophecy'])), true);
  assert.equal(doesMasalaBelongToFolder(sharedMasala, new Set(['f_fiqh'])), false);

  assert.deepEqual(toggleMasalaSecondaryFolder(sharedMasala, 'f_fiqh'), ['f_prophecy', 'f_fiqh']);
  assert.deepEqual(toggleMasalaSecondaryFolder(sharedMasala, 'f_prophecy'), []);
  // Primary folder cannot be added as a duplicate secondary folder
  assert.deepEqual(toggleMasalaSecondaryFolder(sharedMasala, 'f_tawhid'), ['f_prophecy']);

  const inSecondary = filterAndSortMasail({
    masail: [sharedMasala],
    folders,
    activeView: 'folder',
    selectedFolderId: 'f_prophecy',
    selectedTag: null,
    searchQuery: '',
    sortBy: 'updated',
  });
  assert.deepEqual(inSecondary.map((m) => m.id), ['m_shared']);

  const inUnassigned = filterAndSortMasail({
    masail: [sharedMasala],
    folders,
    activeView: 'folder',
    selectedFolderId: 'f_fiqh',
    selectedTag: null,
    searchQuery: '',
    sortBy: 'updated',
  });
  assert.deepEqual(inUnassigned, []);
});



