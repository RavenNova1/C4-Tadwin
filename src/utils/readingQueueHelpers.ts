import type { BookmarkItem, ReadingQueueItem, ReadingQueueTier } from '../services/hubApi';
import { formatTimestamp, normalizeLocalPdfPath } from './bookmarks';

export interface ReadingQueueTierMeta {
  id: ReadingQueueTier;
  label: string;
  shortLabel: string;
  description: string;
  dotClass: string;
  badgeDark: string;
  badgeLight: string;
  borderDark: string;
  borderLight: string;
  headerBgDark: string;
  headerBgLight: string;
  dropRingClass: string;
}

export const READING_QUEUE_TIER_ORDER: readonly ReadingQueueTier[] = [
  'urgent',
  'soon',
  'later',
  'someday',
] as const;

export const READING_QUEUE_TIERS: Record<ReadingQueueTier, ReadingQueueTierMeta> = {
  urgent: {
    id: 'urgent',
    label: 'أولوية قصوى',
    shortLabel: 'قريباً جداً',
    description: '',
    dotClass: 'bg-amber-500',
    badgeDark: 'bg-slate-800 text-slate-100 border-slate-700',
    badgeLight: 'bg-stone-100 text-stone-900 border-stone-300',
    borderDark: 'border-slate-800/90',
    borderLight: 'border-stone-200',
    headerBgDark: 'bg-transparent',
    headerBgLight: 'bg-transparent',
    dropRingClass: 'ring-2 ring-amber-500/60',
  },
  soon: {
    id: 'soon',
    label: 'المرحلة القادمة',
    shortLabel: 'قريباً',
    description: '',
    dotClass: 'bg-slate-400',
    badgeDark: 'bg-slate-800 text-slate-200 border-slate-700',
    badgeLight: 'bg-stone-100 text-stone-800 border-stone-300',
    borderDark: 'border-slate-800/90',
    borderLight: 'border-stone-200',
    headerBgDark: 'bg-transparent',
    headerBgLight: 'bg-transparent',
    dropRingClass: 'ring-2 ring-amber-500/60',
  },
  later: {
    id: 'later',
    label: 'قراءة لاحقة',
    shortLabel: 'لاحقاً',
    description: '',
    dotClass: 'bg-slate-500',
    badgeDark: 'bg-slate-800 text-slate-200 border-slate-700',
    badgeLight: 'bg-stone-100 text-stone-800 border-stone-300',
    borderDark: 'border-slate-800/90',
    borderLight: 'border-stone-200',
    headerBgDark: 'bg-transparent',
    headerBgLight: 'bg-transparent',
    dropRingClass: 'ring-2 ring-amber-500/60',
  },
  someday: {
    id: 'someday',
    label: 'في البال ومستقبلاً',
    shortLabel: 'مستقبلاً',
    description: '',
    dotClass: 'bg-slate-600',
    badgeDark: 'bg-slate-800 text-slate-300 border-slate-700',
    badgeLight: 'bg-stone-100 text-stone-700 border-stone-300',
    borderDark: 'border-slate-800/90',
    borderLight: 'border-stone-200',
    headerBgDark: 'bg-transparent',
    headerBgLight: 'bg-transparent',
    dropRingClass: 'ring-2 ring-amber-500/60',
  },
};

const VALID_TIER_SET = new Set<string>(READING_QUEUE_TIER_ORDER);

export function isValidReadingQueueTier(value: unknown): value is ReadingQueueTier {
  return typeof value === 'string' && VALID_TIER_SET.has(value);
}

/**
 * Re-normalizes order numbers within each tier sequentially (0, 1, 2, ...).
 */
export function normalizeReadingQueueOrders(items: ReadingQueueItem[]): ReadingQueueItem[] {
  const byTier: Record<ReadingQueueTier, ReadingQueueItem[]> = {
    urgent: [],
    soon: [],
    later: [],
    someday: [],
  };

  for (const item of items) {
    const tier: ReadingQueueTier = isValidReadingQueueTier(item.tier) ? item.tier : 'soon';
    byTier[tier].push(item);
  }

  const out: ReadingQueueItem[] = [];
  for (const tier of READING_QUEUE_TIER_ORDER) {
    const sorted = [...byTier[tier]].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    sorted.forEach((entry, idx) => {
      out.push({
        ...entry,
        tier,
        order: idx,
      });
    });
  }
  return out;
}

export function sanitizeReadingQueue(raw: unknown): ReadingQueueItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const clean: ReadingQueueItem[] = [];
  const nowIso = new Date().toISOString();

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const src = entry as Record<string, unknown>;
    const title = typeof src.title === 'string' ? src.title.trim() : '';
    if (!title) continue;

    const rawId = typeof src.id === 'string' && src.id.trim() ? src.id.trim() : '';
    const id = rawId && !seen.has(rawId) ? rawId : `rq_${clean.length + 1}_${title.slice(0, 12)}`;
    seen.add(id);

    const tier: ReadingQueueTier = isValidReadingQueueTier(src.tier) ? src.tier : 'soon';
    const orderNum = typeof src.order === 'number' && Number.isFinite(src.order) ? src.order : clean.length;

    clean.push({
      id,
      title: title.slice(0, 220),
      author: typeof src.author === 'string' && src.author.trim() ? src.author.trim().slice(0, 120) : undefined,
      category:
        typeof src.category === 'string' && src.category.trim()
          ? src.category.trim().slice(0, 40)
          : 'عام',
      tier,
      order: orderNum,
      totalPages:
        typeof src.totalPages === 'string' && src.totalPages.trim()
          ? src.totalPages.trim().slice(0, 24)
          : undefined,
      link: typeof src.link === 'string' && src.link.trim() ? src.link.trim().slice(0, 500) : undefined,
      localPdfPath: normalizeLocalPdfPath(typeof src.localPdfPath === 'string' ? src.localPdfPath : undefined),
      note: typeof src.note === 'string' && src.note.trim() ? src.note.trim().slice(0, 1500) : undefined,
      addedAt: typeof src.addedAt === 'string' && src.addedAt ? src.addedAt : nowIso,
      updatedAt: typeof src.updatedAt === 'string' && src.updatedAt ? src.updatedAt : nowIso,
    });
  }

  return normalizeReadingQueueOrders(clean);
}

export interface ReadingQueueItemInput {
  title: string;
  author?: string;
  category?: string;
  tier?: ReadingQueueTier;
  totalPages?: string;
  link?: string;
  localPdfPath?: string;
  note?: string;
}

export function addReadingQueueItem(
  items: ReadingQueueItem[],
  input: ReadingQueueItemInput,
  now: Date = new Date()
): { items: ReadingQueueItem[]; created: ReadingQueueItem } {
  const title = (input.title || '').trim();
  if (!title) {
    throw new Error('يرجى إدخال عنوان الكتاب');
  }
  const tier: ReadingQueueTier = isValidReadingQueueTier(input.tier) ? input.tier : 'soon';
  const sameTierCount = items.filter((i) => i.tier === tier).length;
  const iso = now.toISOString();

  const created: ReadingQueueItem = {
    id: `rq_${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`,
    title,
    author: input.author?.trim() || undefined,
    category: input.category?.trim() || 'عام',
    tier,
    order: sameTierCount,
    totalPages: input.totalPages?.trim() || undefined,
    link: input.link?.trim() || undefined,
    localPdfPath: normalizeLocalPdfPath(input.localPdfPath),
    note: input.note?.trim() || undefined,
    addedAt: iso,
    updatedAt: iso,
  };

  return {
    items: normalizeReadingQueueOrders([...items, created]),
    created,
  };
}

export function updateReadingQueueItem(
  items: ReadingQueueItem[],
  id: string,
  patch: Partial<ReadingQueueItemInput>,
  now: Date = new Date()
): ReadingQueueItem[] {
  const iso = now.toISOString();
  const next = items.map((item) => {
    if (item.id !== id) return item;
    const nextTitle = patch.title !== undefined ? patch.title.trim() : item.title;
    if (!nextTitle) return item;
    const nextTier =
      patch.tier !== undefined && isValidReadingQueueTier(patch.tier) ? patch.tier : item.tier;
    const movedTier = nextTier !== item.tier;
    const maxOrderInTarget = movedTier
      ? items.filter((x) => x.tier === nextTier && x.id !== id).length
      : item.order;

    return {
      ...item,
      title: nextTitle,
      author: patch.author !== undefined ? patch.author.trim() || undefined : item.author,
      category: patch.category !== undefined ? patch.category.trim() || 'عام' : item.category,
      tier: nextTier,
      order: maxOrderInTarget,
      totalPages: patch.totalPages !== undefined ? patch.totalPages.trim() || undefined : item.totalPages,
      link: patch.link !== undefined ? patch.link.trim() || undefined : item.link,
      localPdfPath:
        patch.localPdfPath !== undefined ? normalizeLocalPdfPath(patch.localPdfPath) : item.localPdfPath,
      note: patch.note !== undefined ? patch.note.trim() || undefined : item.note,
      updatedAt: iso,
    };
  });

  return normalizeReadingQueueOrders(next);
}

export function deleteReadingQueueItem(items: ReadingQueueItem[], id: string): ReadingQueueItem[] {
  return normalizeReadingQueueOrders(items.filter((item) => item.id !== id));
}

/**
 * Moves a queue item to a target tier and optionally inserts it before/after a target item
 * within that tier. Works seamlessly for both cross-tier drag-and-drop and within-tier reordering.
 */
export function moveReadingQueueItem(
  items: ReadingQueueItem[],
  itemId: string,
  targetTier: ReadingQueueTier,
  targetItemId?: string | null,
  placement: 'before' | 'after' = 'before',
  now: Date = new Date()
): ReadingQueueItem[] {
  const dragged = items.find((i) => i.id === itemId);
  if (!dragged) return items;
  if (targetItemId && targetItemId === itemId) return items;

  const iso = now.toISOString();
  const remaining = items.filter((i) => i.id !== itemId);
  const targetTierItems = remaining
    .filter((i) => i.tier === targetTier)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const otherTierItems = remaining.filter((i) => i.tier !== targetTier);

  const movedItem: ReadingQueueItem = {
    ...dragged,
    tier: targetTier,
    updatedAt: iso,
  };

  if (targetItemId) {
    const idx = targetTierItems.findIndex((i) => i.id === targetItemId);
    if (idx !== -1) {
      const insertAt = placement === 'after' ? idx + 1 : idx;
      targetTierItems.splice(insertAt, 0, movedItem);
    } else {
      targetTierItems.push(movedItem);
    }
  } else {
    targetTierItems.push(movedItem);
  }

  const reindexedTarget = targetTierItems.map((entry, idx) => ({
    ...entry,
    order: idx,
  }));

  return normalizeReadingQueueOrders([...otherTierItems, ...reindexedTarget]);
}

export function groupReadingQueueByTier(
  items: ReadingQueueItem[],
  options: { searchQuery?: string; categoryFilter?: string } = {}
): Record<ReadingQueueTier, ReadingQueueItem[]> {
  const q = (options.searchQuery || '').trim().toLowerCase();
  const cat =
    options.categoryFilter && options.categoryFilter !== 'all'
      ? options.categoryFilter.trim().toLowerCase()
      : '';

  const grouped: Record<ReadingQueueTier, ReadingQueueItem[]> = {
    urgent: [],
    soon: [],
    later: [],
    someday: [],
  };

  for (const item of items) {
    if (cat && (item.category || '').trim().toLowerCase() !== cat) continue;
    if (q) {
      const hit =
        item.title.toLowerCase().includes(q) ||
        (item.author || '').toLowerCase().includes(q) ||
        (item.category || '').toLowerCase().includes(q) ||
        (item.note || '').toLowerCase().includes(q);
      if (!hit) continue;
    }
    const tier: ReadingQueueTier = isValidReadingQueueTier(item.tier) ? item.tier : 'soon';
    grouped[tier].push(item);
  }

  for (const tier of READING_QUEUE_TIER_ORDER) {
    grouped[tier].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }

  return grouped;
}

/**
 * Converts a want-to-read queue book into an active BookmarkItem ready for `المكتبة والفواصل`,
 * resolving duplicate title collisions cleanly.
 */
export function buildBookmarkFromQueueItem(
  item: ReadingQueueItem,
  existingBookmarks: Record<string, BookmarkItem>,
  now: Date = new Date()
): { key: string; bookmark: BookmarkItem } {
  const baseKey = item.title.trim();
  let key = baseKey;
  let suffix = 2;
  while (existingBookmarks && Object.prototype.hasOwnProperty.call(existingBookmarks, key)) {
    key = `${baseKey} (${suffix})`;
    suffix += 1;
  }

  const bookmark: BookmarkItem = {
    type: 'item',
    category: item.category || 'عام',
    page: '0',
    juz: '',
    total: item.totalPages || '',
    other: item.author ? `المؤلف: ${item.author}` : '',
    link: item.link || '',
    localPdfPath: normalizeLocalPdfPath(item.localPdfPath),
    note: item.note || '',
    pinned: false,
    completed: false,
    last_updated: formatTimestamp(now),
  };

  return { key, bookmark };
}
