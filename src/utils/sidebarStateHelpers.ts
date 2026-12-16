import { Folder, Masala, SidebarView } from '../types';

export const EXPANDED_FOLDERS_STORAGE_KEY = 'aljami_expanded_folders_v1';
export const DRAFT_FOLDER_ID = 'folder_draft';
export const DRAFT_FOLDER_NAME = 'Draft';
export const DEFAULT_MASALA_TITLE_PREFIX = 'مسألة جديدة';

/**
 * Checks whether a folder represents the special "Draft" folder.
 */
export function isDraftFolder(folder?: Pick<Folder, 'id' | 'name'> | null): boolean {
  if (!folder) return false;
  if (folder.id === DRAFT_FOLDER_ID) return true;
  return (folder.name || '').trim().toLowerCase() === DRAFT_FOLDER_NAME.toLowerCase();
}

/**
 * Ensures the special "Draft" folder exists at the top of the root folder list.
 */
export function ensureDraftFolder(folders: Folder[]): {
  folders: Folder[];
  draftFolder: Folder;
  changed: boolean;
} {
  const safeFolders = Array.isArray(folders) ? folders : [];
  const existing = safeFolders.find((f) => isDraftFolder(f));
  if (existing) {
    return {
      folders: safeFolders,
      draftFolder: existing,
      changed: false,
    };
  }

  const draftFolder: Folder = {
    id: DRAFT_FOLDER_ID,
    name: DRAFT_FOLDER_NAME,
    parentId: null,
    color: 'emerald',
    order: 0,
    createdAt: new Date().toISOString(),
  };

  return {
    folders: [draftFolder, ...safeFolders],
    draftFolder,
    changed: true,
  };
}

/**
 * Normalizes Eastern Arabic numerals (٠-٩) to Western digits (0-9).
 */
function normalizeDigits(str: string): string {
  return str.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

/**
 * Computes the next sequential default Masala title:
 * "مسألة جديدة 1", "مسألة جديدة 2", "مسألة جديدة 3", etc.
 */
export function getNextDefaultMasalaTitle(
  masail: Pick<Masala, 'title' | 'isDeleted'>[],
  basePrefix: string = DEFAULT_MASALA_TITLE_PREFIX
): string {
  const prefix = basePrefix.trim();
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${escaped}(?:\\s+([0-9٠-٩]+))?$`);

  let maxNum = 0;
  for (const m of masail || []) {
    if (m.isDeleted) continue;
    const rawTitle = (m.title || '').trim();
    const match = rawTitle.match(pattern);
    if (!match) continue;
    if (match[1]) {
      const parsed = parseInt(normalizeDigits(match[1]), 10);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    } else if (maxNum === 0) {
      maxNum = 0;
    }
  }

  return `${prefix} ${maxNum + 1}`;
}

/**
 * Loads persisted folder expansion map from storage.
 * Folders default to collapsed ({}) unless explicitly expanded by the user.
 */
export function loadExpandedFolders(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined' ? window.localStorage : null
): Record<string, boolean> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(EXPANDED_FOLDERS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v === true && typeof k === 'string' && k.length > 0) {
        clean[k] = true;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

/**
 * Persists folder expansion map cleanly to storage.
 */
export function saveExpandedFolders(
  expanded: Record<string, boolean>,
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined' ? window.localStorage : null
): void {
  if (!storage) return;
  try {
    const clean: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(expanded || {})) {
      if (v === true) clean[k] = true;
    }
    storage.setItem(EXPANDED_FOLDERS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Safe fallback if storage quota or privacy mode blocks write
  }
}

/**
 * Pure toggle helper returning a new expanded-folders map.
 */
export function toggleFolderExpandedState(
  current: Record<string, boolean>,
  folderId: string
): Record<string, boolean> {
  const next = { ...(current || {}) };
  if (next[folderId]) {
    delete next[folderId];
  } else {
    next[folderId] = true;
  }
  return next;
}

/**
 * Ensures a specific folder (and optionally its ancestors) are marked expanded.
 */
export function setFolderExpandedState(
  current: Record<string, boolean>,
  folderId: string,
  expanded: boolean
): Record<string, boolean> {
  const next = { ...(current || {}) };
  if (expanded) {
    next[folderId] = true;
  } else {
    delete next[folderId];
  }
  return next;
}

/**
 * Collects a folder ID and all descendant subfolder IDs via BFS.
 */
export function collectDescendantFolderIds(
  folderId: string,
  folderChildrenMap: Map<string, string[]>
): Set<string> {
  const ids = new Set<string>([folderId]);
  const queue = [folderId];
  while (queue.length > 0) {
    const currId = queue.shift()!;
    const children = folderChildrenMap.get(currId);
    if (children) {
      for (const cid of children) {
        if (!ids.has(cid)) {
          ids.add(cid);
          queue.push(cid);
        }
      }
    }
  }
  return ids;
}

/**
 * Builds folder lookup & parent->children adjacency maps.
 */
export function buildFolderMaps(folders: Folder[]) {
  const folderMap = new Map<string, Folder>();
  const folderChildrenMap = new Map<string, string[]>();

  for (const f of folders || []) {
    folderMap.set(f.id, f);
    if (f.parentId) {
      const list = folderChildrenMap.get(f.parentId);
      if (list) list.push(f.id);
      else folderChildrenMap.set(f.parentId, [f.id]);
    }
  }

  return { folderMap, folderChildrenMap };
}

/**
 * Returns the canonical timestamp representing the last genuine content/title/tag edit.
 * Prefers `lastEditedAt` when present so passive reads, toggles, or folder moves never spoof recent edits.
 */
export function getEffectiveEditTimestamp(
  masala: Pick<Masala, 'lastEditedAt' | 'updatedAt' | 'createdAt'>
): string {
  return masala.lastEditedAt || masala.updatedAt || masala.createdAt || '';
}

/**
 * Strips purely ephemeral/UI-only attributes (e.g. toggle `open` state, embed `metaFetched`)
 * from a TipTap JSON tree so we can determine whether the user made a genuine content edit
 * versus merely opening a document or expanding/collapsing toggles.
 */
function stripEphemeralNodeAttrs(node: any): any {
  if (node === null || node === undefined) return null;
  if (Array.isArray(node)) {
    return node.map(stripEphemeralNodeAttrs);
  }
  if (typeof node !== 'object') return node;

  const out: Record<string, any> = {};
  if (node.type !== undefined) out.type = node.type;
  if (node.text !== undefined) out.text = node.text;
  if (Array.isArray(node.marks) && node.marks.length > 0) {
    out.marks = node.marks.map(stripEphemeralNodeAttrs);
  }
  if (node.attrs && typeof node.attrs === 'object') {
    const cleanAttrs: Record<string, any> = {};
    let hasAttr = false;
    for (const [k, v] of Object.entries(node.attrs)) {
      // Ignore visual-only disclosure / playback / background metadata attributes
      if (
        k === 'open' ||
        k === 'metaFetched' ||
        k === 'loop' ||
        k === 'segmentLoopEnabled' ||
        k === 'loopStart' ||
        k === 'loopEnd'
      ) {
        continue;
      }
      if (v !== undefined) {
        cleanAttrs[k] = v;
        hasAttr = true;
      }
    }
    if (hasAttr) out.attrs = cleanAttrs;
  }
  if (Array.isArray(node.content)) {
    out.content = node.content.map(stripEphemeralNodeAttrs);
  }
  return out;
}

/**
 * Produces a deterministic structural fingerprint of a Masala's substantive content.
 * Comparing baseline vs. current fingerprints guarantees opening a Mas'ala or toggling
 * disclosures never falsely marks it as "edited".
 */
export function computeDocumentContentFingerprint(content: any, plainText?: string): string {
  if (content && typeof content === 'object') {
    try {
      return JSON.stringify(stripEphemeralNodeAttrs(content));
    } catch {
      // fall through to plainText
    }
  }
  return String(plainText || '').trim();
}

/**
 * Returns non-deleted, non-archived Masail sorted strictly by most recently genuinely edited.
 */
export function getRecentlyEditedMasail(masail: Masala[], limit?: number): Masala[] {
  const sorted = (masail || [])
    .filter((m) => !m.isDeleted && !m.isArchived)
    .sort((a, b) => {
      const timeB = new Date(getEffectiveEditTimestamp(b)).getTime();
      const timeA = new Date(getEffectiveEditTimestamp(a)).getTime();
      return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
    });
  return typeof limit === 'number' && limit >= 0 ? sorted.slice(0, limit) : sorted;
}

export type EditTimeBucketKey = 'today' | 'yesterday' | 'week' | 'older';

export interface EditTimeBucketGroup {
  key: EditTimeBucketKey;
  label: string;
  items: Masala[];
}

/**
 * Groups Masail into clean chronological buckets (اليوم · أمس · هذا الأسبوع · أقدم)
 * using calendar-day boundaries relative to `nowMs`.
 */
export function groupMasailByEditBucket(
  masail: Masala[],
  nowMs: number = Date.now()
): EditTimeBucketGroup[] {
  const nowDate = new Date(nowMs);
  const startOfToday = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate()
  ).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const startOfWeek = startOfToday - 6 * 24 * 60 * 60 * 1000;

  const buckets: Record<EditTimeBucketKey, Masala[]> = {
    today: [],
    yesterday: [],
    week: [],
    older: [],
  };

  for (const m of masail || []) {
    const ts = new Date(getEffectiveEditTimestamp(m)).getTime();
    if (!Number.isFinite(ts)) {
      buckets.older.push(m);
    } else if (ts >= startOfToday) {
      buckets.today.push(m);
    } else if (ts >= startOfYesterday) {
      buckets.yesterday.push(m);
    } else if (ts >= startOfWeek) {
      buckets.week.push(m);
    } else {
      buckets.older.push(m);
    }
  }

  const ordered: EditTimeBucketGroup[] = [
    { key: 'today', label: 'تعديلات اليوم', items: buckets.today },
    { key: 'yesterday', label: 'أمس', items: buckets.yesterday },
    { key: 'week', label: 'هذا الأسبوع', items: buckets.week },
    { key: 'older', label: 'تعديلات أقدم', items: buckets.older },
  ];

  return ordered.filter((g) => g.items.length > 0);
}

/**
 * Formats an ISO timestamp into a compact, readable Arabic relative edit time.
 */
export function formatRelativeEditTime(isoDate?: string, nowMs: number = Date.now()): string {
  if (!isoDate) return '';
  const ts = new Date(isoDate).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'الآن';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} د`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} س`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'أمس';
  if (diffDays < 7) return `${diffDays} ي`;
  const d = new Date(ts);
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${day}/${month}`;
}

/**
 * Formats an ISO timestamp into a detailed human-readable Arabic date & time string for tooltips.
 */
export function formatExactArabicDateTime(isoDate?: string): string {
  if (!isoDate) return '';
  const d = new Date(isoDate);
  if (!Number.isFinite(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('ar-SA', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

export type MasalaSortMode = 'manual' | 'updated' | 'created' | 'title';

/**
 * Computes a stable scope key for storing manual drag-and-drop Masail order
 * per folder, tag, or sidebar category.
 */
export function getMasailOrderScopeKey(
  activeView: SidebarView,
  selectedFolderId: string | null,
  selectedTag: string | null
): string {
  if (activeView === 'folder' && selectedFolderId) {
    return `folder:${selectedFolderId}`;
  }
  if (activeView === 'tag' && selectedTag) {
    return `tag:${selectedTag}`;
  }
  return activeView || 'all';
}

/**
 * Pure drag-and-drop reorder helper: moves `fromId` before or after `toId`
 * inside an ordered list of unique IDs.
 */
export function reorderMasailIds(
  currentIds: readonly string[],
  fromId: string,
  toId: string,
  placement: 'before' | 'after' = 'before'
): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const id of currentIds) {
    if (id && !seen.has(id)) {
      seen.add(id);
      unique.push(id);
    }
  }
  if (!fromId || !toId || fromId === toId) return unique;
  const fromIdx = unique.indexOf(fromId);
  const toIdx = unique.indexOf(toId);
  if (fromIdx === -1 || toIdx === -1) return unique;

  const next = unique.filter((id) => id !== fromId);
  const targetIdx = next.indexOf(toId);
  if (targetIdx === -1) return unique;

  const insertIdx = placement === 'after' ? targetIdx + 1 : targetIdx;
  next.splice(insertIdx, 0, fromId);
  return next;
}

/**
 * Filters and sorts Masail for a given sidebar view / folder / tag / search query.
 */
/**
 * Returns every distinct folder ID a Masala belongs to (`folderId` first, then `secondaryFolderIds`).
 */
export function getMasalaAllFolderIds(
  masala: Pick<Masala, 'folderId' | 'secondaryFolderIds'>
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  if (masala.folderId && typeof masala.folderId === 'string') {
    seen.add(masala.folderId);
    out.push(masala.folderId);
  }
  if (Array.isArray(masala.secondaryFolderIds)) {
    for (const fid of masala.secondaryFolderIds) {
      if (typeof fid === 'string' && fid && !seen.has(fid)) {
        seen.add(fid);
        out.push(fid);
      }
    }
  }
  return out;
}

/**
 * Returns true if the Masala appears in any of the `allowedFolderIds` (primary OR shared secondary folders).
 */
export function doesMasalaBelongToFolder(
  masala: Pick<Masala, 'folderId' | 'secondaryFolderIds'>,
  allowedFolderIds: Set<string>
): boolean {
  return getMasalaAllFolderIds(masala).some((fid) => allowedFolderIds.has(fid));
}

/**
 * Toggles a folder in a Masala's `secondaryFolderIds` (or clears/switches cleanly without deleting).
 */
export function toggleMasalaSecondaryFolder(
  masala: Pick<Masala, 'folderId' | 'secondaryFolderIds'>,
  targetFolderId: string
): string[] {
  const cleanTarget = (targetFolderId || '').trim();
  const current = Array.isArray(masala.secondaryFolderIds)
    ? masala.secondaryFolderIds.filter((f) => typeof f === 'string' && f && f !== masala.folderId)
    : [];
  if (!cleanTarget || cleanTarget === masala.folderId) {
    return Array.from(new Set(current));
  }
  if (current.includes(cleanTarget)) {
    return current.filter((f) => f !== cleanTarget);
  }
  return Array.from(new Set([...current, cleanTarget]));
}

export function normalizeArabicSearchQuery(str: string): string {
  return (str || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .trim()
    .toLowerCase();
}

export function filterAndSortMasail(params: {
  masail: Masala[];
  folders: Folder[];
  activeView: SidebarView;
  selectedFolderId: string | null;
  selectedTag: string | null;
  searchQuery: string;
  sortBy: MasalaSortMode;
  manualOrderIds?: readonly string[];
  diskSearchResults?: Masala[] | null;
}): Masala[] {
  const {
    masail,
    folders,
    activeView,
    selectedFolderId,
    selectedTag,
    searchQuery,
    sortBy,
    manualOrderIds,
    diskSearchResults,
  } = params;
  const { folderChildrenMap } = buildFolderMaps(folders);
  const targetFolderIds = selectedFolderId
    ? collectDescendantFolderIds(selectedFolderId, folderChildrenMap)
    : null;
  const q = normalizeArabicSearchQuery(searchQuery || '');

  const diskMatchMap = new Map<string, Masala>();
  const diskRankMap = new Map<string, number>();
  if (q && Array.isArray(diskSearchResults)) {
    diskSearchResults.forEach((item, idx) => {
      diskMatchMap.set(item.id, item);
      diskRankMap.set(item.id, idx);
    });
  }

  const manualIndex =
    sortBy === 'manual' && Array.isArray(manualOrderIds) && manualOrderIds.length > 0
      ? new Map(manualOrderIds.map((id, idx) => [id, idx]))
      : null;

  return (masail || [])
    .filter((m) => {
      if (activeView === 'trash') {
        if (!m.isDeleted) return false;
      } else if (activeView === 'archive') {
        if (m.isDeleted || !m.isArchived) return false;
      } else {
        if (m.isDeleted || m.isArchived) return false;

        if (activeView === 'favorites') {
          if (!m.isFavorite) return false;
        } else if (activeView === 'folder') {
          if (!targetFolderIds || !doesMasalaBelongToFolder(m, targetFolderIds)) return false;
        } else if (activeView === 'tag') {
          if (!m.tags || !m.tags.includes(selectedTag || '')) return false;
        }
      }

      if (q) {
        if (diskMatchMap.has(m.id)) return true;
        const matchTitle = normalizeArabicSearchQuery(m.title || '').includes(q);
        const matchContent = normalizeArabicSearchQuery(m.plainText || '').includes(q);
        const matchTags = (m.tags || []).some((t) =>
          normalizeArabicSearchQuery(t).includes(q)
        );
        return matchTitle || matchContent || matchTags;
      }

      return true;
    })
    .map((m) => {
      const diskItem = diskMatchMap.get(m.id);
      if (diskItem && diskItem.plainText) {
        return { ...m, plainText: diskItem.plainText };
      }
      return m;
    })
    .sort((a, b) => {
      if (q && diskRankMap.size > 0) {
        const ra = diskRankMap.get(a.id);
        const rb = diskRankMap.get(b.id);
        if (ra !== undefined && rb !== undefined) return ra - rb;
        if (ra !== undefined) return -1;
        if (rb !== undefined) return 1;
      }
      if (activeView === 'recent') {
        return (
          new Date(getEffectiveEditTimestamp(b)).getTime() -
          new Date(getEffectiveEditTimestamp(a)).getTime()
        );
      }
      if (sortBy === 'manual' && manualIndex) {
        const idxA = manualIndex.get(a.id);
        const idxB = manualIndex.get(b.id);
        if (idxA !== undefined && idxB !== undefined) {
          return idxA - idxB;
        }
        // Newly created items not yet in manualOrder appear at the top so they're immediately visible
        if (idxA === undefined && idxB !== undefined) return -1;
        if (idxA !== undefined && idxB === undefined) return 1;
      }
      if (sortBy === 'title') {
        return (a.title || '').localeCompare(b.title || '', 'ar');
      }
      if (sortBy === 'created') {
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      return (
        new Date(getEffectiveEditTimestamp(b)).getTime() -
        new Date(getEffectiveEditTimestamp(a)).getTime()
      );
    });
}
