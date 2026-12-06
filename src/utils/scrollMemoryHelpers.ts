export const SCROLL_MEMORY_STORAGE_KEY = 'aljami_scroll_memory_v1';
export const MAX_SCROLL_MEMORY_ENTRIES = 250;

export interface ScrollMemoryEntry {
  scrollTop: number;
  updatedAt: number;
}

export type ScrollMemoryMap = Record<string, ScrollMemoryEntry>;

export function sanitizeScrollMemoryMap(raw: unknown): ScrollMemoryMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries: Array<[string, ScrollMemoryEntry]> = [];
  for (const [id, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!id || typeof val !== 'object' || val === null) continue;
    const rec = val as Record<string, unknown>;
    const top = typeof rec.scrollTop === 'number' && Number.isFinite(rec.scrollTop) ? Math.max(0, Math.round(rec.scrollTop)) : -1;
    const updatedAt = typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : 0;
    if (top > 0) {
      entries.push([id, { scrollTop: top, updatedAt }]);
    }
  }
  entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  const out: ScrollMemoryMap = {};
  for (const [id, entry] of entries.slice(0, MAX_SCROLL_MEMORY_ENTRIES)) {
    out[id] = entry;
  }
  return out;
}

export function loadPersistedScrollMemory(): ScrollMemoryMap {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(SCROLL_MEMORY_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeScrollMemoryMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function savePersistedScrollMemory(map: ScrollMemoryMap): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const trimmed = sanitizeScrollMemoryMap(map);
    window.localStorage.setItem(SCROLL_MEMORY_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Safe ignore storage quota errors
  }
}

export function updateScrollMemoryEntry(
  map: ScrollMemoryMap,
  masalaId: string,
  scrollTop: number,
  now = Date.now()
): ScrollMemoryMap {
  if (!masalaId || !Number.isFinite(scrollTop)) return map;
  const clamped = Math.max(0, Math.round(scrollTop));
  if (clamped <= 2) {
    if (!(masalaId in map)) return map;
    const next = { ...map };
    delete next[masalaId];
    return next;
  }
  const next: ScrollMemoryMap = {
    ...map,
    [masalaId]: { scrollTop: clamped, updatedAt: now },
  };
  const keys = Object.keys(next);
  if (keys.length > MAX_SCROLL_MEMORY_ENTRIES) {
    return sanitizeScrollMemoryMap(next);
  }
  return next;
}

export function getRememberedScrollTop(map: ScrollMemoryMap, masalaId?: string | null): number {
  if (!masalaId) return 0;
  return map[masalaId]?.scrollTop ?? 0;
}

/**
 * Checks whether an explicit section/line/search jump is queued for this Masala
 * so scroll restoration yields to the explicit target instead of snapping away.
 */
export function hasPendingExplicitJumpForMasala(masalaId?: string | null, now = Date.now()): boolean {
  if (!masalaId || typeof window === 'undefined') return false;
  const w = window as any;
  const matchJump = w.__aljamiPendingMatchJump;
  if (matchJump && matchJump.masalaId === masalaId && now - matchJump.ts < 8000) {
    return true;
  }
  const blockJump = w.__aljamiPendingBlockJump;
  if (blockJump && blockJump.masalaId === masalaId && now - blockJump.ts < 8000) {
    return true;
  }
  return false;
}
