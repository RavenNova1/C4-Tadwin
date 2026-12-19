import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isVideoItem,
  getProgressNumeric,
  sanitizeExternalUrl,
  upsertBookmarkAtPath,
  deleteBookmarkAtPath,
  stepBookmarkProgress,
  togglePinAtPath,
  toggleCompleteAtPath,
  updateNoteAtPath,
  filterAndSortBookmarks,
  countSubTabItems,
  findTopActiveBookmark,
} from './bookmarks';
import { BookmarkData } from '../services/hubApi';

test('isVideoItem detects YouTube / YT items and folders cleanly', () => {
  assert.equal(isVideoItem({ category: 'YT', page: '', juz: '', number: '2' }), true);
  assert.equal(isVideoItem({ category: 'YouTube', page: '', juz: '', number: '4' }), true);
  assert.equal(isVideoItem({ category: 'Book', page: '120', juz: '2' }), false);
  assert.equal(
    isVideoItem({
      type: 'folder',
      category: 'Folder',
      page: '',
      juz: '',
      items: {
        درس: { category: 'YouTube', page: '', juz: '', number: '5' },
      },
    }),
    true
  );
});

test('sanitizeExternalUrl accepts safe HTTP/HTTPS links and rejects unsafe schemes', () => {
  assert.equal(sanitizeExternalUrl('youtube.com/playlist?list=abc'), 'https://youtube.com/playlist?list=abc');
  assert.equal(sanitizeExternalUrl('https://shamela.ws/book/123'), 'https://shamela.ws/book/123');
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeExternalUrl('data:text/html,hi'), null);
  assert.equal(sanitizeExternalUrl('   '), null);
});

test('nested folder CRUD, book page stepping, playlist video stepping, pinning, completing, and notes work immutably', () => {
  let state: BookmarkData = {
    bookmarks: {},
    logs: [],
  };

  // Create folder at root
  state = {
    ...state,
    bookmarks: upsertBookmarkAtPath(state.bookmarks, [], null, 'شروح العقيدة', {
      type: 'folder',
      category: 'Book',
      page: '',
      juz: '',
      last_updated: '2026-05-01 10:00',
      items: {},
    }),
  };

  // Add book inside folder
  state = {
    ...state,
    bookmarks: upsertBookmarkAtPath(state.bookmarks, ['شروح العقيدة'], null, 'فتح المجيد', {
      type: 'item',
      category: 'Book',
      page: '10',
      juz: '1',
      number: '4',
      other: 'طبعة دار طيبة',
      last_updated: '2026-05-01 10:05',
    }),
  };

  // Add YouTube playlist at root (tracks video # in number, no minutes)
  state = {
    ...state,
    bookmarks: upsertBookmarkAtPath(state.bookmarks, [], null, 'شرح نواقض الإسلام', {
      type: 'item',
      category: 'YouTube',
      page: '',
      juz: '',
      number: '3',
      other: '10 حلقات',
      last_updated: '2026-05-01 10:10',
    }),
  };

  // Step book +5 pages then -20 (clamps at 0)
  const t1 = new Date(2026, 4, 2, 14, 30);
  state = stepBookmarkProgress(state, ['شروح العقيدة'], 'فتح المجيد', 5, t1);
  assert.equal(state.bookmarks['شروح العقيدة'].items?.['فتح المجيد'].page, '15');
  assert.equal(getProgressNumeric(state.bookmarks['شروح العقيدة'].items!['فتح المجيد']), 15);
  assert.equal(state.logs[0].pages, 'ص 10 → 15');
  assert.equal(state.logs[0].time, '14:30');

  // Step YouTube playlist +1 video (3 -> 4) without touching minutes/page
  state = stepBookmarkProgress(state, [], 'شرح نواقض الإسلام', 1, t1);
  assert.equal(state.bookmarks['شرح نواقض الإسلام'].number, '4');
  assert.equal(state.bookmarks['شرح نواقض الإسلام'].page, '');
  assert.equal(getProgressNumeric(state.bookmarks['شرح نواقض الإسلام']), 4);
  assert.equal(state.logs[0].pages, 'فيديو 3 → 4');

  state = stepBookmarkProgress(state, ['شروح العقيدة'], 'فتح المجيد', -20, t1);
  assert.equal(state.bookmarks['شروح العقيدة'].items?.['فتح المجيد'].page, '0');

  // Toggle pin & update note
  state = {
    ...state,
    bookmarks: togglePinAtPath(state.bookmarks, ['شروح العقيدة'], 'فتح المجيد'),
  };
  assert.equal(state.bookmarks['شروح العقيدة'].items?.['فتح المجيد'].pinned, true);

  state = {
    ...state,
    bookmarks: updateNoteAtPath(state.bookmarks, ['شروح العقيدة'], 'فتح المجيد', 'فائدة مهمة', t1),
  };
  assert.equal(state.bookmarks['شروح العقيدة'].items?.['فتح المجيد'].note, 'فائدة مهمة');

  // findTopActiveBookmark finds leaf item inside folder
  const top = findTopActiveBookmark(state.bookmarks);
  assert.ok(top);
  assert.equal(top.title, 'فتح المجيد');
  assert.deepEqual(top.folderTrail, ['شروح العقيدة']);

  // Toggle completed moves item to completed view
  state = {
    ...state,
    bookmarks: toggleCompleteAtPath(state.bookmarks, ['شروح العقيدة'], 'فتح المجيد', t1),
  };
  const activeInFolder = filterAndSortBookmarks(state.bookmarks, ['شروح العقيدة'], {
    subTab: 'books',
    statusFilter: 'active',
  });
  assert.equal(activeInFolder.length, 0);

  const completedInFolder = filterAndSortBookmarks(state.bookmarks, ['شروح العقيدة'], {
    subTab: 'books',
    statusFilter: 'completed',
  });
  assert.equal(completedInFolder.length, 1);
  assert.equal(completedInFolder[0].key, 'فتح المجيد');

  // Delete inside folder
  state = {
    ...state,
    bookmarks: deleteBookmarkAtPath(state.bookmarks, ['شروح العقيدة'], 'فتح المجيد'),
  };
  assert.equal(Object.keys(state.bookmarks['شروح العقيدة'].items || {}).length, 0);
});

test('filterAndSortBookmarks separates books vs playlists, sorts pinned first, and searches nested folders', () => {
  const root: BookmarkData['bookmarks'] = {
    'كتاب التوحيد': { type: 'item', category: 'Book', page: '50', juz: '1', last_updated: '2026-05-01 09:00' },
    'المغني': { type: 'item', category: 'فقه', page: '220', juz: '4', pinned: true, last_updated: '2026-05-01 08:00' },
    'شرح الأصول الثلاثة': { type: 'item', category: 'YouTube', page: '', juz: '', number: '3', last_updated: '2026-05-01 11:00' },
    'مجلد الدروس': {
      type: 'folder',
      category: 'YouTube',
      page: '',
      juz: '',
      last_updated: '2026-05-01 12:00',
      items: {
        'شرح الواسطية': { type: 'item', category: 'YT', page: '', juz: '', number: '7', note: 'عقيدة سلفية' },
      },
    },
  };

  const books = filterAndSortBookmarks(root, [], { subTab: 'books', statusFilter: 'active' });
  assert.deepEqual(
    books.map((e) => e.key),
    ['المغني', 'كتاب التوحيد']
  );

  const videos = filterAndSortBookmarks(root, [], { subTab: 'videos', statusFilter: 'active' });
  assert.deepEqual(
    videos.map((e) => e.key),
    ['مجلد الدروس', 'شرح الأصول الثلاثة']
  );

  const searchVideos = filterAndSortBookmarks(root, [], {
    subTab: 'videos',
    statusFilter: 'active',
    searchQuery: 'عقيدة',
  });
  assert.equal(searchVideos.length, 1);
  assert.equal(searchVideos[0].key, 'شرح الواسطية');
  assert.deepEqual(searchVideos[0].folderTrail, ['مجلد الدروس']);

  const counts = countSubTabItems(root);
  assert.deepEqual(counts, {
    booksActive: 2,
    booksCompleted: 0,
    videosActive: 2,
    videosCompleted: 0,
  });
});

test('setBookmarkProgress supports direct jump, auto-complete at target total, and optional log suppression', async () => {
  const { setBookmarkProgress, moveBookmarkBetweenPaths, listAllFolderPaths } = await import('./bookmarks');
  let state: BookmarkData = {
    bookmarks: {
      'المتون': {
        type: 'folder',
        category: 'Book',
        page: '',
        juz: '',
        items: {},
      },
      'الأصول الثلاثة': {
        type: 'item',
        category: 'عقيدة',
        page: '10',
        total: '100',
        juz: '1',
      },
    },
    logs: [],
  };

  // Direct jump without logging
  state = setBookmarkProgress(state, [], 'الأصول الثلاثة', 80, new Date(2026, 4, 2, 12, 0), {
    logChanges: false,
    autoCompleteOnTarget: true,
  });
  assert.equal(state.bookmarks['الأصول الثلاثة'].page, '80');
  assert.equal(state.bookmarks['الأصول الثلاثة'].completed, undefined);
  assert.equal(state.logs.length, 0);

  // Reach target total -> auto-complete triggers
  state = setBookmarkProgress(state, [], 'الأصول الثلاثة', 100, new Date(2026, 4, 2, 12, 5), {
    logChanges: true,
    autoCompleteOnTarget: true,
  });
  assert.equal(state.bookmarks['الأصول الثلاثة'].page, '100');
  assert.equal(state.bookmarks['الأصول الثلاثة'].completed, true);
  assert.equal(state.logs.length, 1);

  // Move book into folder
  const paths = listAllFolderPaths(state.bookmarks, 'books');
  assert.deepEqual(paths, [['المتون']]);
  state = {
    ...state,
    bookmarks: moveBookmarkBetweenPaths(
      state.bookmarks,
      [],
      'الأصول الثلاثة',
      ['المتون'],
      'الأصول الثلاثة',
      state.bookmarks['الأصول الثلاثة']
    ),
  };
  assert.equal(state.bookmarks['الأصول الثلاثة'], undefined);
  assert.ok(state.bookmarks['المتون'].items?.['الأصول الثلاثة']);

  // 'all' status filter includes completed items
  const allInside = filterAndSortBookmarks(state.bookmarks, ['المتون'], {
    subTab: 'books',
    statusFilter: 'all',
  });
  assert.equal(allInside.length, 1);

  // Renaming a populated folder preserves all child items even if items is omitted or {}
  const renamedKeepOmitted = upsertBookmarkAtPath(state.bookmarks, [], 'المتون', 'المتون والرسائل', {
    type: 'folder',
    category: 'Book',
    page: '',
    juz: '',
    last_updated: '2026-05-02 12:00',
  });
  assert.equal(renamedKeepOmitted['المتون'], undefined);
  assert.ok(renamedKeepOmitted['المتون والرسائل'].items?.['الأصول الثلاثة']);

  const renamedKeepEmptyObj = upsertBookmarkAtPath(
    renamedKeepOmitted,
    [],
    'المتون والرسائل',
    'المتون',
    {
      type: 'folder',
      category: 'Book',
      page: '',
      juz: '',
      last_updated: '2026-05-02 12:05',
      items: {},
    }
  );
  assert.ok(renamedKeepEmptyObj['المتون'].items?.['الأصول الثلاثة']);
});

