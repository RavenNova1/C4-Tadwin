import { BookmarkData, BookmarkItem, ReadingLog } from '../services/hubApi';

export type BookmarkSubTab = 'books' | 'videos';
export type BookmarkStatusFilter = 'active' | 'completed' | 'all';
export type BookmarkSortMode =
  | 'manual'
  | 'recent'
  | 'alpha'
  | 'progress_desc'
  | 'progress_asc'
  | 'category';

export interface BookmarkEntry {
  key: string;
  item: BookmarkItem;
  folderTrail: string[];
}

const VIDEO_CATEGORY_TOKENS = new Set([
  'yt',
  'youtube',
  'video',
  'videos',
  'مرئيات',
  'دورة',
  'دورة مرئية',
  'فيديو',
]);

export function isVideoCategory(category?: string): boolean {
  if (!category) return false;
  return VIDEO_CATEGORY_TOKENS.has(category.trim().toLowerCase());
}

export function isVideoItem(item: BookmarkItem): boolean {
  if (!item) return false;
  if (isVideoCategory(item.category)) return true;
  if (item.type === 'folder') {
    const cat = (item.category || '').trim().toLowerCase();
    if (cat === 'book' || cat === 'books' || cat === 'كتاب' || cat === 'كتب') {
      return false;
    }
    const children = Object.values(item.items || {});
    if (children.length > 0 && children.some((child) => isVideoItem(child))) {
      return true;
    }
  }
  return false;
}

export function formatTimestamp(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

export function formatDateAndTime(date: Date = new Date()): { date: string; time: string } {
  const ts = formatTimestamp(date);
  const [d, t] = ts.split(' ');
  return { date: d, time: t };
}

export function sanitizeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('data:') || lower.startsWith('vbscript:')) {
    return null;
  }

  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function normalizeLocalPdfPath(raw?: string | null): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().replace(/^["']+|["']+$/g, '').trim();
  return cleaned ? cleaned.slice(0, 600) : undefined;
}

export function isValidLocalPdfPath(raw?: string | null): boolean {
  const clean = normalizeLocalPdfPath(raw);
  if (!clean || clean.includes('\0')) return false;
  return /\.pdf$/i.test(clean);
}

export function getPdfDisplayFilename(raw?: string | null): string {
  const clean = normalizeLocalPdfPath(raw);
  if (!clean) return '';
  const parts = clean.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] || clean;
}

export function getItemsAtPath(
  root: Record<string, BookmarkItem>,
  folderPath: string[]
): Record<string, BookmarkItem> {
  let current: Record<string, BookmarkItem> = root || {};
  for (const segment of folderPath) {
    const node = current[segment];
    if (!node || node.type !== 'folder') {
      return {};
    }
    current = node.items || {};
  }
  return current;
}

export function updateContainerAtPath(
  root: Record<string, BookmarkItem>,
  folderPath: string[],
  updater: (container: Record<string, BookmarkItem>) => Record<string, BookmarkItem>
): Record<string, BookmarkItem> {
  if (folderPath.length === 0) {
    return updater({ ...(root || {}) });
  }
  const [head, ...rest] = folderPath;
  const targetFolder = root?.[head];
  if (!targetFolder || targetFolder.type !== 'folder') {
    return root;
  }
  const updatedChildren = updateContainerAtPath(targetFolder.items || {}, rest, updater);
  return {
    ...(root || {}),
    [head]: {
      ...targetFolder,
      items: updatedChildren,
    },
  };
}

export function upsertBookmarkAtPath(
  root: Record<string, BookmarkItem>,
  folderPath: string[],
  oldKey: string | null,
  newKey: string,
  item: BookmarkItem
): Record<string, BookmarkItem> {
  const cleanKey = newKey.trim();
  if (!cleanKey) return root;

  return updateContainerAtPath(root, folderPath, (container) => {
    const next = { ...container };
    const previous = oldKey ? next[oldKey] : undefined;
    if (oldKey && oldKey !== cleanKey) {
      delete next[oldKey];
    }
    const preservedItems =
      item.type === 'folder'
        ? item.items !== undefined && !(oldKey && previous?.type === 'folder' && Object.keys(item.items).length === 0)
          ? item.items
          : previous?.items ?? item.items ?? {}
        : item.items;

    next[cleanKey] = {
      ...item,
      ...(item.type === 'folder' ? { items: preservedItems } : {}),
    };
    return next;
  });
}

export function deleteBookmarkAtPath(
  root: Record<string, BookmarkItem>,
  folderPath: string[],
  key: string
): Record<string, BookmarkItem> {
  return updateContainerAtPath(root, folderPath, (container) => {
    const next = { ...container };
    delete next[key];
    return next;
  });
}

export function getProgressNumeric(item: BookmarkItem): number {
  if (!item || item.type === 'folder') return 0;
  if (isVideoItem(item)) {
    const raw = item.number && item.number.trim() !== '' ? item.number : item.page;
    return Math.max(0, parseInt(raw || '0', 10) || 0);
  }
  return Math.max(0, parseInt(item.page || '0', 10) || 0);
}

export function getTotalNumeric(item: BookmarkItem): number {
  if (!item || item.type === 'folder' || !item.total) return 0;
  return Math.max(0, parseInt(item.total, 10) || 0);
}

export interface ProgressUpdateOptions {
  logChanges?: boolean;
  maxLogs?: number;
  autoCompleteOnTarget?: boolean;
}

export function setBookmarkProgress(
  data: BookmarkData,
  folderPath: string[],
  key: string,
  targetValue: number,
  now: Date = new Date(),
  options: ProgressUpdateOptions = {}
): BookmarkData {
  const container = getItemsAtPath(data.bookmarks || {}, folderPath);
  const existing = container[key];
  if (!existing || existing.type === 'folder') {
    return data;
  }

  const isVideo = isVideoItem(existing);
  const prevNumeric = getProgressNumeric(existing);
  const nextNumeric = Math.max(0, Math.round(targetValue));
  if (nextNumeric === prevNumeric) {
    return data;
  }

  const nowStr = formatTimestamp(now);
  const { date, time } = formatDateAndTime(now);
  const totalNum = getTotalNumeric(existing);
  const shouldAutoComplete =
    Boolean(options.autoCompleteOnTarget) && totalNum > 0 && nextNumeric >= totalNum;

  const updatedItem: BookmarkItem = isVideo
    ? {
        ...existing,
        number: String(nextNumeric),
        completed: shouldAutoComplete ? true : existing.completed,
        last_updated: nowStr,
      }
    : {
        ...existing,
        page: String(nextNumeric),
        completed: shouldAutoComplete ? true : existing.completed,
        last_updated: nowStr,
      };

  const nextBookmarks = updateContainerAtPath(data.bookmarks || {}, folderPath, (c) => ({
    ...c,
    [key]: updatedItem,
  }));

  const shouldLog = options.logChanges !== false;
  const maxLogs = Math.max(20, Math.min(500, options.maxLogs ?? 150));

  if (!shouldLog) {
    return {
      ...data,
      bookmarks: nextBookmarks,
      logs: data.logs || [],
    };
  }

  const unitLabel = isVideo ? 'فيديو' : 'ص';
  const newLog: ReadingLog = {
    id: `log_${now.getTime()}_${Math.random().toString(36).slice(2, 6)}`,
    title: key,
    date,
    time,
    pages: `${unitLabel} ${prevNumeric} → ${nextNumeric}`,
    note: existing.note ? existing.note.slice(0, 80) : undefined,
  };

  return {
    ...data,
    bookmarks: nextBookmarks,
    logs: [newLog, ...(data.logs || [])].slice(0, maxLogs),
  };
}

export function stepBookmarkProgress(
  data: BookmarkData,
  folderPath: string[],
  key: string,
  delta: number,
  now: Date = new Date(),
  options: ProgressUpdateOptions = {}
): BookmarkData {
  const container = getItemsAtPath(data.bookmarks || {}, folderPath);
  const existing = container[key];
  if (!existing || existing.type === 'folder') {
    return data;
  }
  const prevNumeric = getProgressNumeric(existing);
  const nextNumeric = Math.max(0, prevNumeric + delta);
  if (nextNumeric === prevNumeric) {
    // Still keep existing behavior when clamping 0 -> 0 if logChanges is not false
    return data;
  }
  return setBookmarkProgress(data, folderPath, key, nextNumeric, now, options);
}

export function listAllFolderPaths(
  root: Record<string, BookmarkItem>,
  subTab: BookmarkSubTab
): string[][] {
  const paths: string[][] = [];
  const walk = (map: Record<string, BookmarkItem>, trail: string[]) => {
    for (const [key, item] of Object.entries(map || {})) {
      if (!item || item.type !== 'folder') continue;
      const vid = isVideoItem(item);
      if ((subTab === 'videos' && vid) || (subTab === 'books' && !vid)) {
        const nextTrail = [...trail, key];
        paths.push(nextTrail);
        walk(item.items || {}, nextTrail);
      }
    }
  };
  walk(root || {}, []);
  return paths;
}

export function moveBookmarkBetweenPaths(
  root: Record<string, BookmarkItem>,
  fromTrail: string[],
  oldKey: string,
  toTrail: string[],
  newKey: string,
  item: BookmarkItem
): Record<string, BookmarkItem> {
  const samePath =
    fromTrail.length === toTrail.length && fromTrail.every((seg, idx) => seg === toTrail[idx]);
  if (samePath) {
    return upsertBookmarkAtPath(root, toTrail, oldKey, newKey, item);
  }
  const removed = deleteBookmarkAtPath(root, fromTrail, oldKey);
  return upsertBookmarkAtPath(removed, toTrail, null, newKey, item);
}

export function togglePinAtPath(
  root: Record<string, BookmarkItem>,
  folderPath: string[],
  key: string
): Record<string, BookmarkItem> {
  return updateContainerAtPath(root, folderPath, (container) => {
    const existing = container[key];
    if (!existing) return container;
    return {
      ...container,
      [key]: {
        ...existing,
        pinned: !existing.pinned,
      },
    };
  });
}

export function toggleCompleteAtPath(
  root: Record<string, BookmarkItem>,
  folderPath: string[],
  key: string,
  now: Date = new Date()
): Record<string, BookmarkItem> {
  return updateContainerAtPath(root, folderPath, (container) => {
    const existing = container[key];
    if (!existing) return container;
    return {
      ...container,
      [key]: {
        ...existing,
        completed: !existing.completed,
        last_updated: formatTimestamp(now),
      },
    };
  });
}

export function updateNoteAtPath(
  root: Record<string, BookmarkItem>,
  folderPath: string[],
  key: string,
  note: string,
  now: Date = new Date()
): Record<string, BookmarkItem> {
  return updateContainerAtPath(root, folderPath, (container) => {
    const existing = container[key];
    if (!existing) return container;
    return {
      ...container,
      [key]: {
        ...existing,
        note,
        last_updated: formatTimestamp(now),
      },
    };
  });
}

export function getBookmarkOrderScopeKey(subTab: BookmarkSubTab, folderPath: string[]): string {
  return `${subTab}:${(folderPath || []).join('/')}`;
}

export function reorderBookmarkKeys(
  currentKeys: readonly string[],
  fromKey: string,
  toKey: string,
  placement: 'before' | 'after' = 'before'
): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const k of currentKeys) {
    if (k && !seen.has(k)) {
      seen.add(k);
      unique.push(k);
    }
  }
  if (!fromKey || !toKey || fromKey === toKey) return unique;
  const fromIdx = unique.indexOf(fromKey);
  const toIdx = unique.indexOf(toKey);
  if (fromIdx === -1 || toIdx === -1) return unique;

  const next = unique.filter((k) => k !== fromKey);
  const targetIdx = next.indexOf(toKey);
  if (targetIdx === -1) return unique;

  const insertIdx = placement === 'after' ? targetIdx + 1 : targetIdx;
  next.splice(insertIdx, 0, fromKey);
  return next;
}

function buildComparator(options: {
  sortBy?: BookmarkSortMode;
  pinFirst?: boolean;
  foldersFirst?: boolean;
  manualOrderKeys?: readonly string[];
}) {
  const sortBy = options.sortBy || 'recent';
  const pinFirst = options.pinFirst !== false;
  const foldersFirst = options.foldersFirst !== false;
  const manualIndex =
    sortBy === 'manual' && Array.isArray(options.manualOrderKeys) && options.manualOrderKeys.length > 0
      ? new Map(options.manualOrderKeys.map((k, idx) => [k, idx]))
      : null;

  return (a: BookmarkEntry, b: BookmarkEntry): number => {
    if (sortBy === 'manual' && manualIndex) {
      if (foldersFirst) {
        const folderA = a.item.type === 'folder' ? 1 : 0;
        const folderB = b.item.type === 'folder' ? 1 : 0;
        if (folderA !== folderB) return folderB - folderA;
      }
      const idxA = manualIndex.get(a.key);
      const idxB = manualIndex.get(b.key);
      if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
      if (idxA === undefined && idxB !== undefined) return -1;
      if (idxA !== undefined && idxB === undefined) return 1;
    }

    if (pinFirst) {
      const pinA = a.item.pinned ? 1 : 0;
      const pinB = b.item.pinned ? 1 : 0;
      if (pinA !== pinB) return pinB - pinA;
    }

    if (foldersFirst) {
      const folderA = a.item.type === 'folder' ? 1 : 0;
      const folderB = b.item.type === 'folder' ? 1 : 0;
      if (folderA !== folderB) return folderB - folderA;
    }

    if (sortBy === 'alpha') {
      return a.key.localeCompare(b.key, 'ar');
    }

    if (sortBy === 'progress_desc') {
      const diff = getProgressNumeric(b.item) - getProgressNumeric(a.item);
      if (diff !== 0) return diff;
      return a.key.localeCompare(b.key, 'ar');
    }

    if (sortBy === 'progress_asc') {
      const diff = getProgressNumeric(a.item) - getProgressNumeric(b.item);
      if (diff !== 0) return diff;
      return a.key.localeCompare(b.key, 'ar');
    }

    if (sortBy === 'category') {
      const catA = (a.item.category || '').trim();
      const catB = (b.item.category || '').trim();
      if (catA !== catB) return catA.localeCompare(catB, 'ar');
      return a.key.localeCompare(b.key, 'ar');
    }

    const timeA = a.item.last_updated || '';
    const timeB = b.item.last_updated || '';
    if (timeA !== timeB) return timeB.localeCompare(timeA);

    return a.key.localeCompare(b.key, 'ar');
  };
}

export function filterAndSortBookmarks(
  root: Record<string, BookmarkItem>,
  folderPath: string[],
  options: {
    subTab: BookmarkSubTab;
    statusFilter: BookmarkStatusFilter;
    searchQuery?: string;
    sortBy?: BookmarkSortMode;
    categoryFilter?: string;
    pinFirst?: boolean;
    foldersFirst?: boolean;
    manualOrderKeys?: readonly string[];
  }
): BookmarkEntry[] {
  const {
    subTab,
    statusFilter,
    searchQuery = '',
    sortBy = 'recent',
    categoryFilter = 'all',
    pinFirst = true,
    foldersFirst = true,
    manualOrderKeys,
  } = options;
  const query = searchQuery.trim().toLowerCase();
  const catQuery = categoryFilter && categoryFilter !== 'all' ? categoryFilter.trim().toLowerCase() : '';
  const container = getItemsAtPath(root, folderPath);
  const results: BookmarkEntry[] = [];
  const comparator = buildComparator({ sortBy, pinFirst, foldersFirst, manualOrderKeys });

  const matchesSubTab = (item: BookmarkItem): boolean => {
    const vid = isVideoItem(item);
    return subTab === 'videos' ? vid : !vid;
  };

  const matchesStatus = (item: BookmarkItem): boolean => {
    if (statusFilter === 'all') return true;
    const isCompleted = Boolean(item.completed || item.archived);
    if (statusFilter === 'completed') {
      return isCompleted;
    }
    return !isCompleted;
  };

  const matchesCategory = (item: BookmarkItem): boolean => {
    if (!catQuery) return true;
    if (item.type === 'folder') return false;
    return (item.category || '').trim().toLowerCase() === catQuery;
  };

  const matchesSearch = (key: string, item: BookmarkItem): boolean => {
    if (!query) return true;
    return (
      key.toLowerCase().includes(query) ||
      (item.category || '').toLowerCase().includes(query) ||
      (item.note || '').toLowerCase().includes(query) ||
      (item.other || '').toLowerCase().includes(query) ||
      (item.localPdfPath || '').toLowerCase().includes(query) ||
      (item.number || '').toLowerCase().includes(query)
    );
  };

  if (!query && !catQuery) {
    for (const [key, item] of Object.entries(container)) {
      if (!item) continue;
      if (!matchesSubTab(item)) continue;
      if (!matchesStatus(item)) continue;
      results.push({ key, item, folderTrail: folderPath });
    }
    return results.sort(comparator);
  }

  // When searching or filtering by category, recursively include matches under the current container
  const walk = (nodeMap: Record<string, BookmarkItem>, trail: string[]) => {
    for (const [key, item] of Object.entries(nodeMap)) {
      if (!item) continue;
      if (item.type === 'folder') {
        if (
          !catQuery &&
          matchesSubTab(item) &&
          matchesStatus(item) &&
          matchesSearch(key, item)
        ) {
          results.push({ key, item, folderTrail: trail });
        }
        walk(item.items || {}, [...trail, key]);
      } else if (
        matchesSubTab(item) &&
        matchesStatus(item) &&
        matchesCategory(item) &&
        matchesSearch(key, item)
      ) {
        results.push({ key, item, folderTrail: trail });
      }
    }
  };

  walk(container, folderPath);
  return results.sort(comparator);
}

export function countSubTabItems(
  root: Record<string, BookmarkItem>
): { booksActive: number; booksCompleted: number; videosActive: number; videosCompleted: number } {
  let booksActive = 0;
  let booksCompleted = 0;
  let videosActive = 0;
  let videosCompleted = 0;

  const walk = (map: Record<string, BookmarkItem>) => {
    for (const item of Object.values(map || {})) {
      if (!item) continue;
      if (item.type === 'folder') {
        walk(item.items || {});
        continue;
      }
      const vid = isVideoItem(item);
      const done = Boolean(item.completed || item.archived);
      if (vid) {
        if (done) videosCompleted += 1;
        else videosActive += 1;
      } else {
        if (done) booksCompleted += 1;
        else booksActive += 1;
      }
    }
  };

  walk(root);
  return { booksActive, booksCompleted, videosActive, videosCompleted };
}

export function findTopActiveBookmark(
  root: Record<string, BookmarkItem>
): { title: string; item: BookmarkItem; folderTrail: string[] } | null {
  const leafEntries: Array<{ title: string; item: BookmarkItem; folderTrail: string[] }> = [];

  const walk = (map: Record<string, BookmarkItem>, trail: string[]) => {
    for (const [key, item] of Object.entries(map || {})) {
      if (!item) continue;
      if (item.type === 'folder') {
        walk(item.items || {}, [...trail, key]);
      } else if (!item.completed && !item.archived) {
        leafEntries.push({ title: key, item, folderTrail: trail });
      }
    }
  };

  walk(root, []);
  if (leafEntries.length === 0) return null;

  const pinnedBook = leafEntries.find((e) => e.item.pinned && !isVideoItem(e.item));
  if (pinnedBook) return pinnedBook;
  const anyPinned = leafEntries.find((e) => e.item.pinned);
  if (anyPinned) return anyPinned;
  const activeBook = leafEntries.find((e) => !isVideoItem(e.item));
  return activeBook || leafEntries[0];
}
