import type {
  BookmarkItem,
  ReadingShelfItem,
  ReadingShelfSpineColor,
  ReadingShelfUrgency,
} from '../services/hubApi';
import { formatTimestamp, normalizeLocalPdfPath } from './bookmarks';

export interface ShelfSpinePalette {
  id: ReadingShelfSpineColor;
  label: string;
  spineHex: string;
  coverTintLight: string;
  coverTintDark: string;
  badgeTextLight: string;
  badgeTextDark: string;
}

export const SHELF_SPINE_ORDER: readonly ReadingShelfSpineColor[] = [
  'crimson',
  'emerald',
  'indigo',
  'saffron',
  'walnut',
  'plum',
  'slate',
  'terracotta',
] as const;

export const SHELF_SPINE_PALETTES: Record<ReadingShelfSpineColor, ShelfSpinePalette> = {
  crimson: {
    id: 'crimson',
    label: 'قرمزي جلدي',
    spineHex: '#9E3B3B',
    coverTintLight: '#FBF3F1',
    coverTintDark: 'rgba(158, 59, 59, 0.14)',
    badgeTextLight: '#7D2828',
    badgeTextDark: '#F2A3A3',
  },
  emerald: {
    id: 'emerald',
    label: 'زيتوني عتيق',
    spineHex: '#356B52',
    coverTintLight: '#F2F7F4',
    coverTintDark: 'rgba(53, 107, 82, 0.16)',
    badgeTextLight: '#234D39',
    badgeTextDark: '#9AD4B7',
  },
  indigo: {
    id: 'indigo',
    label: 'كتاني نيلي',
    spineHex: '#3A587A',
    coverTintLight: '#F2F5F9',
    coverTintDark: 'rgba(58, 88, 122, 0.18)',
    badgeTextLight: '#27405D',
    badgeTextDark: '#A8C7E8',
  },
  saffron: {
    id: 'saffron',
    label: 'زعفراني دافئ',
    spineHex: '#B87B24',
    coverTintLight: '#FCF7EC',
    coverTintDark: 'rgba(184, 123, 36, 0.16)',
    badgeTextLight: '#7C4F0F',
    badgeTextDark: '#F0C987',
  },
  walnut: {
    id: 'walnut',
    label: 'جوزي تراثي',
    spineHex: '#6E4C32',
    coverTintLight: '#F8F2EC',
    coverTintDark: 'rgba(110, 76, 50, 0.2)',
    badgeTextLight: '#4F3420',
    badgeTextDark: '#DCBEA4',
  },
  plum: {
    id: 'plum',
    label: 'أرجواني هادئ',
    spineHex: '#6A4C7C',
    coverTintLight: '#F6F3F8',
    coverTintDark: 'rgba(106, 76, 124, 0.18)',
    badgeTextLight: '#4E355E',
    badgeTextDark: '#CEB2E0',
  },
  slate: {
    id: 'slate',
    label: 'أردوازي أنيق',
    spineHex: '#4E606E',
    coverTintLight: '#F3F6F8',
    coverTintDark: 'rgba(78, 96, 110, 0.2)',
    badgeTextLight: '#354552',
    badgeTextDark: '#B4C7D6',
  },
  terracotta: {
    id: 'terracotta',
    label: 'طوبي دافئ',
    spineHex: '#A65432',
    coverTintLight: '#FBF4F0',
    coverTintDark: 'rgba(166, 84, 50, 0.16)',
    badgeTextLight: '#7A3A1E',
    badgeTextDark: '#E9B199',
  },
};

export interface ShelfUrgencyMeta {
  id: ReadingShelfUrgency;
  label: string;
  rank: number;
  lightClass: string;
  darkClass: string;
}

export const SHELF_URGENCY_ORDER: readonly ReadingShelfUrgency[] = [
  'now',
  'week',
  'month',
  'soon',
] as const;

export const SHELF_URGENCY_META: Record<ReadingShelfUrgency, ShelfUrgencyMeta> = {
  now: {
    id: 'now',
    label: 'عاجل الآن',
    rank: 0,
    lightClass: 'bg-[#F5E4E1] text-[#8A2F2F] border-[#DDAEA8]',
    darkClass: 'bg-rose-950/60 text-rose-200 border-rose-700/60',
  },
  week: {
    id: 'week',
    label: 'هذا الأسبوع',
    rank: 1,
    lightClass: 'bg-[#F6EBD3] text-[#7D4B12] border-[#D9BA82]',
    darkClass: 'bg-amber-950/55 text-amber-200 border-amber-700/55',
  },
  month: {
    id: 'month',
    label: 'هذا الشهر',
    rank: 2,
    lightClass: 'bg-[#E5EFE7] text-[#28543D] border-[#AEC8B5]',
    darkClass: 'bg-emerald-950/55 text-emerald-200 border-emerald-700/55',
  },
  soon: {
    id: 'soon',
    label: 'قريباً',
    rank: 3,
    lightClass: 'bg-[#EFE9DE] text-[#5D4D3C] border-[#D3C7B3]',
    darkClass: 'bg-slate-800/80 text-slate-300 border-slate-700',
  },
};

export function cycleShelfUrgency(cur: ReadingShelfUrgency): ReadingShelfUrgency {
  const idx = SHELF_URGENCY_ORDER.indexOf(cur);
  return SHELF_URGENCY_ORDER[(idx + 1) % SHELF_URGENCY_ORDER.length];
}

export function pickNextShelfSpineColor(existingItems: ReadingShelfItem[]): ReadingShelfSpineColor {
  if (!Array.isArray(existingItems) || existingItems.length === 0) return 'crimson';
  const counts = new Map<ReadingShelfSpineColor, number>();
  for (const c of SHELF_SPINE_ORDER) counts.set(c, 0);
  for (const it of existingItems) {
    counts.set(it.spineColor, (counts.get(it.spineColor) ?? 0) + 1);
  }
  let best: ReadingShelfSpineColor = SHELF_SPINE_ORDER[0];
  let bestCount = Infinity;
  for (const c of SHELF_SPINE_ORDER) {
    const cnt = counts.get(c) ?? 0;
    if (cnt < bestCount) {
      bestCount = cnt;
      best = c;
    }
  }
  return best;
}

/**
 * Turns a PC PDF path into a clean human-readable book title.
 * Example: "C:\Books\شرح_الأصول-الثلاثة.pdf" -> "شرح الأصول الثلاثة"
 */
export function deriveTitleFromPdfFilename(rawPath: string): string {
  const clean = normalizeLocalPdfPath(rawPath) || rawPath || '';
  const base = clean.split(/[/\\]/).filter(Boolean).pop() || clean;
  const noExt = base.replace(/\.pdf$/i, '');
  const spaced = noExt.replace(/[_]+/g, ' ').replace(/\s*-\s*/g, ' - ').replace(/\s+/g, ' ').trim();
  return spaced.slice(0, 180) || 'كتاب جديد';
}

export function sanitizeReadingShelf(raw: unknown): ReadingShelfItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const nowIso = new Date().toISOString();
  const out: ReadingShelfItem[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const src = entry as Record<string, unknown>;
    const title = typeof src.title === 'string' ? src.title.trim() : '';
    if (!title) continue;

    const rawId = typeof src.id === 'string' && src.id.trim() ? src.id.trim() : '';
    const id = rawId && !seen.has(rawId) ? rawId : `rs_${out.length + 1}_${Date.now().toString(36)}`;
    seen.add(id);

    const spineColor: ReadingShelfSpineColor =
      typeof src.spineColor === 'string' && src.spineColor in SHELF_SPINE_PALETTES
        ? (src.spineColor as ReadingShelfSpineColor)
        : SHELF_SPINE_ORDER[out.length % SHELF_SPINE_ORDER.length];

    const urgency: ReadingShelfUrgency =
      typeof src.urgency === 'string' && src.urgency in SHELF_URGENCY_META
        ? (src.urgency as ReadingShelfUrgency)
        : 'soon';

    const pageCountRaw = Number(src.pdfPageCount);
    const pdfPageCount =
      Number.isFinite(pageCountRaw) && pageCountRaw > 0 ? Math.floor(pageCountRaw) : undefined;

    out.push({
      id,
      title: title.slice(0, 220),
      author:
        typeof src.author === 'string' && src.author.trim()
          ? src.author.trim().slice(0, 120)
          : undefined,
      category:
        typeof src.category === 'string' && src.category.trim()
          ? src.category.trim().slice(0, 40)
          : 'عام',
      spineColor,
      urgency,
      ...(src.pinned === true ? { pinned: true } : {}),
      order: typeof src.order === 'number' && Number.isFinite(src.order) ? Math.floor(src.order) : out.length,
      localPdfPath: normalizeLocalPdfPath(
        typeof src.localPdfPath === 'string' ? src.localPdfPath : undefined
      ),
      ...(pdfPageCount !== undefined ? { pdfPageCount } : {}),
      totalPages:
        typeof src.totalPages === 'string' && src.totalPages.trim()
          ? src.totalPages.trim().slice(0, 24)
          : undefined,
      link:
        typeof src.link === 'string' && src.link.trim()
          ? src.link.trim().slice(0, 500)
          : undefined,
      note:
        typeof src.note === 'string' && src.note.trim()
          ? src.note.trim().slice(0, 1500)
          : undefined,
      addedAt: typeof src.addedAt === 'string' && src.addedAt ? src.addedAt : nowIso,
      updatedAt: typeof src.updatedAt === 'string' && src.updatedAt ? src.updatedAt : nowIso,
    });
  }

  return out
    .sort((a, b) => a.order - b.order)
    .map((item, idx) => ({ ...item, order: idx }));
}

export interface ReadingShelfItemInput {
  title: string;
  author?: string;
  category?: string;
  spineColor?: ReadingShelfSpineColor;
  urgency?: ReadingShelfUrgency;
  pinned?: boolean;
  localPdfPath?: string;
  pdfPageCount?: number;
  totalPages?: string;
  link?: string;
  note?: string;
}

export function addShelfItem(
  items: ReadingShelfItem[],
  input: ReadingShelfItemInput,
  now: Date = new Date()
): { items: ReadingShelfItem[]; created: ReadingShelfItem } {
  const title = (input.title || '').trim();
  if (!title) throw new Error('يرجى إدخال اسم الكتاب');
  const iso = now.toISOString();
  const created: ReadingShelfItem = {
    id: `rs_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    title: title.slice(0, 220),
    author: input.author?.trim() || undefined,
    category: input.category?.trim() || 'عام',
    spineColor: input.spineColor || pickNextShelfSpineColor(items),
    urgency: input.urgency || 'week',
    ...(input.pinned ? { pinned: true } : {}),
    order: 0,
    localPdfPath: normalizeLocalPdfPath(input.localPdfPath),
    ...(input.pdfPageCount && input.pdfPageCount > 0 ? { pdfPageCount: input.pdfPageCount } : {}),
    totalPages:
      input.totalPages?.trim() ||
      (input.pdfPageCount && input.pdfPageCount > 0 ? String(input.pdfPageCount) : undefined),
    link: input.link?.trim() || undefined,
    note: input.note?.trim() || undefined,
    addedAt: iso,
    updatedAt: iso,
  };
  const next = [created, ...items].map((it, idx) => ({ ...it, order: idx }));
  return { items: next, created };
}

export function addShelfItemsFromPdfs(
  items: ReadingShelfItem[],
  files: Array<{ filePath: string; displayName?: string; pdfPageCount?: number | null }>,
  defaultCategory = 'عام',
  now: Date = new Date()
): { items: ReadingShelfItem[]; addedCount: number; skippedCount: number } {
  const existingPaths = new Set(
    items
      .map((i) => normalizeLocalPdfPath(i.localPdfPath)?.toLowerCase())
      .filter((p): p is string => Boolean(p))
  );
  let nextList = [...items];
  let addedCount = 0;
  let skippedCount = 0;

  for (const f of files) {
    const cleanPath = normalizeLocalPdfPath(f.filePath);
    if (!cleanPath) {
      skippedCount += 1;
      continue;
    }
    const lower = cleanPath.toLowerCase();
    if (existingPaths.has(lower)) {
      skippedCount += 1;
      continue;
    }
    existingPaths.add(lower);
    const title = (f.displayName && f.displayName.trim()) || deriveTitleFromPdfFilename(cleanPath);
    const res = addShelfItem(
      nextList,
      {
        title,
        category: defaultCategory,
        urgency: 'week',
        localPdfPath: cleanPath,
        pdfPageCount:
          typeof f.pdfPageCount === 'number' && f.pdfPageCount > 0 ? f.pdfPageCount : undefined,
      },
      now
    );
    nextList = res.items;
    addedCount += 1;
  }

  return { items: nextList, addedCount, skippedCount };
}

export function updateShelfItem(
  items: ReadingShelfItem[],
  id: string,
  patch: Partial<ReadingShelfItemInput>,
  now: Date = new Date()
): ReadingShelfItem[] {
  const iso = now.toISOString();
  return items.map((item) => {
    if (item.id !== id) return item;
    const nextTitle = patch.title !== undefined ? patch.title.trim() : item.title;
    if (!nextTitle) return item;
    const nextPdf =
      patch.localPdfPath !== undefined
        ? normalizeLocalPdfPath(patch.localPdfPath)
        : item.localPdfPath;
    return {
      ...item,
      title: nextTitle.slice(0, 220),
      author: patch.author !== undefined ? patch.author.trim() || undefined : item.author,
      category: patch.category !== undefined ? patch.category.trim() || 'عام' : item.category,
      spineColor: patch.spineColor ?? item.spineColor,
      urgency: patch.urgency ?? item.urgency,
      pinned: patch.pinned !== undefined ? patch.pinned : item.pinned,
      localPdfPath: nextPdf,
      pdfPageCount:
        patch.pdfPageCount !== undefined
          ? patch.pdfPageCount && patch.pdfPageCount > 0
            ? patch.pdfPageCount
            : undefined
          : nextPdf
            ? item.pdfPageCount
            : undefined,
      totalPages:
        patch.totalPages !== undefined ? patch.totalPages.trim() || undefined : item.totalPages,
      link: patch.link !== undefined ? patch.link.trim() || undefined : item.link,
      note: patch.note !== undefined ? patch.note.trim() || undefined : item.note,
      updatedAt: iso,
    };
  });
}

export function deleteShelfItem(items: ReadingShelfItem[], id: string): ReadingShelfItem[] {
  return items.filter((i) => i.id !== id).map((it, idx) => ({ ...it, order: idx }));
}

export function reorderShelfItems(
  items: ReadingShelfItem[],
  fromId: string,
  targetId: string,
  placement: 'before' | 'after' = 'before'
): ReadingShelfItem[] {
  if (!fromId || !targetId || fromId === targetId) return items;
  const fromIdx = items.findIndex((i) => i.id === fromId);
  const targetIdx = items.findIndex((i) => i.id === targetId);
  if (fromIdx === -1 || targetIdx === -1) return items;

  const copy = [...items];
  const [moved] = copy.splice(fromIdx, 1);
  const newTargetIdx = copy.findIndex((i) => i.id === targetId);
  const insertAt = placement === 'after' ? newTargetIdx + 1 : newTargetIdx;
  copy.splice(Math.max(0, insertAt), 0, moved);
  return copy.map((it, idx) => ({ ...it, order: idx }));
}

/**
 * Moves a shelf book card to a target priority column (urgency) and optionally
 * places it before/after another card inside that column, re-indexing `order`.
 */
export function moveShelfItem(
  items: ReadingShelfItem[],
  itemId: string,
  targetUrgency: ReadingShelfUrgency,
  targetItemId?: string | null,
  placement: 'before' | 'after' = 'before',
  now: Date = new Date()
): ReadingShelfItem[] {
  const dragged = items.find((i) => i.id === itemId);
  if (!dragged) return items;
  if (targetItemId && targetItemId === itemId) return items;

  const iso = now.toISOString();
  const remaining = items.filter((i) => i.id !== itemId);
  const targetCol = remaining
    .filter((i) => i.urgency === targetUrgency)
    .sort((a, b) => a.order - b.order);
  const otherCols = remaining.filter((i) => i.urgency !== targetUrgency);

  const moved: ReadingShelfItem = {
    ...dragged,
    urgency: targetUrgency,
    updatedAt: iso,
  };

  if (targetItemId) {
    const idx = targetCol.findIndex((i) => i.id === targetItemId);
    if (idx !== -1) {
      targetCol.splice(placement === 'after' ? idx + 1 : idx, 0, moved);
    } else {
      targetCol.push(moved);
    }
  } else {
    targetCol.push(moved);
  }

  const byUrgency: Record<ReadingShelfUrgency, ReadingShelfItem[]> = {
    now: [],
    week: [],
    month: [],
    soon: [],
  };
  for (const it of [...otherCols, ...targetCol]) {
    byUrgency[it.urgency]?.push(it);
  }

  const out: ReadingShelfItem[] = [];
  for (const u of SHELF_URGENCY_ORDER) {
    const sorted =
      u === targetUrgency ? targetCol : [...byUrgency[u]].sort((a, b) => a.order - b.order);
    for (const it of sorted) {
      out.push({ ...it, order: out.length });
    }
  }
  return out;
}

export function computeShelfStats(items: ReadingShelfItem[]): {
  total: number;
  withPdf: number;
  withoutPdf: number;
  pinned: number;
} {
  let withPdf = 0;
  let withoutPdf = 0;
  let pinned = 0;
  for (const it of items) {
    if (it.localPdfPath) withPdf += 1;
    else withoutPdf += 1;
    if (it.pinned) pinned += 1;
  }
  return { total: items.length, withPdf, withoutPdf, pinned };
}

export function buildBookmarkFromShelfItem(
  item: ReadingShelfItem,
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
    total: item.totalPages || (item.pdfPageCount ? String(item.pdfPageCount) : ''),
    other: item.author ? `المؤلف: ${item.author}` : '',
    link: item.link || '',
    localPdfPath: normalizeLocalPdfPath(item.localPdfPath),
    note: item.note || '',
    pinned: Boolean(item.pinned),
    completed: false,
    last_updated: formatTimestamp(now),
  };
  return { key, bookmark };
}
