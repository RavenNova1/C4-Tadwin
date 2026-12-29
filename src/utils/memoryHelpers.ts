import { Masala } from '../types';
import { countWords, extractPlainSnippet } from './readingLayoutHelpers';

/**
 * Bounded LRU cache for keeping only the N most recently opened full Masail in JS heap.
 * Inactive Masail remain lightweight metadata summaries (~200 bytes each) until opened.
 */
export class MasalaLruCache {
  private map = new Map<string, Masala>();
  private maxSize: number;

  constructor(maxSize = 5) {
    this.maxSize = Math.max(1, maxSize);
  }

  get size(): number {
    return this.map.size;
  }

  get limit(): number {
    return this.maxSize;
  }

  has(id: string): boolean {
    return this.map.has(id);
  }

  peek(id: string): Masala | undefined {
    return this.map.get(id);
  }

  get(id: string): Masala | undefined {
    const item = this.map.get(id);
    if (!item) return undefined;
    // Promote to most-recently-used position
    this.map.delete(id);
    this.map.set(id, item);
    return item;
  }

  set(masala: Masala): void {
    if (!masala || !masala.id) return;
    if (this.map.has(masala.id)) {
      this.map.delete(masala.id);
    }
    this.map.set(masala.id, masala);
    this.evictOverflow();
  }

  delete(id: string): boolean {
    return this.map.delete(id);
  }

  clear(): void {
    this.map.clear();
  }

  setMaxSize(nextMax: number): void {
    this.maxSize = Math.max(1, nextMax);
    this.evictOverflow();
  }

  keys(): string[] {
    return Array.from(this.map.keys());
  }

  /**
   * Evicts every cached Masala except the explicitly retained active IDs (e.g. primary & split pane).
   * Returns the number of evicted entries so callers can track memory reclamation.
   */
  retainOnly(keepIds: Iterable<string | null | undefined>): number {
    const keepSet = new Set<string>();
    for (const id of keepIds) {
      if (typeof id === 'string' && id.length > 0) {
        keepSet.add(id);
      }
    }
    let evicted = 0;
    for (const key of Array.from(this.map.keys())) {
      if (!keepSet.has(key)) {
        this.map.delete(key);
        evicted += 1;
      }
    }
    return evicted;
  }

  private evictOverflow(): void {
    while (this.map.size > this.maxSize) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      } else {
        break;
      }
    }
  }
}

/**
 * Bounded, AST-free LRU cache for hover quick-peek previews on `[[masalaLink]]` chips.
 * Never retains full ProseMirror JSON ASTs in memory — keeps only metadata + a short excerpt.
 */
export class QuickPeekLruCache {
  private map = new Map<string, Masala>();
  private maxSize: number;

  constructor(maxSize = 12) {
    this.maxSize = Math.max(1, maxSize);
  }

  get size(): number {
    return this.map.size;
  }

  get(id: string): Masala | undefined {
    const item = this.map.get(id);
    if (!item) return undefined;
    this.map.delete(id);
    this.map.set(id, item);
    return item;
  }

  set(id: string, masala: Masala): this {
    if (!id || !masala) return this;
    const rawPlain = typeof masala.plainText === 'string' ? masala.plainText : '';
    const trimmedPlain = rawPlain.length > 1600 ? rawPlain.slice(0, 1600) : rawPlain;
    const compact: Masala = {
      ...masala,
      content: undefined,
      plainText: trimmedPlain,
    };
    if (this.map.has(id)) {
      this.map.delete(id);
    }
    this.map.set(id, compact);
    while (this.map.size > this.maxSize) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      } else {
        break;
      }
    }
    return this;
  }

  delete(id: string): boolean {
    return this.map.delete(id);
  }

  clear(): void {
    this.map.clear();
  }

  setMaxSize(nextMax: number): void {
    this.maxSize = Math.max(1, nextMax);
    while (this.map.size > this.maxSize) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      } else {
        break;
      }
    }
  }
}

/**
 * Removes stale keys from a lookup map (such as per-tab scroll positions) that are no longer open.
 */
export function pruneRecordKeys<T>(
  record: Record<string, T>,
  validKeys: Iterable<string>
): Record<string, T> {
  const validSet = new Set(validKeys);
  const next: Record<string, T> = {};
  for (const [k, v] of Object.entries(record)) {
    if (validSet.has(k)) {
      next[k] = v;
    }
  }
  return next;
}

const APP_BASE_TITLE = 'جامع المسائل';

const WORKSPACE_TAB_TITLES: Record<string, string> = {
  jami3: APP_BASE_TITLE,
  quran: `تدبر القرآن — ${APP_BASE_TITLE}`,
  tilawa: `تلاوة — ${APP_BASE_TITLE}`,
  sahabah: `حافظ الصحابة والتابعين — ${APP_BASE_TITLE}`,
  bookmarks: `المكتبة والفواصل — ${APP_BASE_TITLE}`,
  vibevault: `VibeVault — ${APP_BASE_TITLE}`,
  misc: `Misc — ${APP_BASE_TITLE}`,
  settings: `الإعدادات — ${APP_BASE_TITLE}`,
};

/**
 * Computes a crisp native Windows taskbar / browser tab title matching the active workspace or Masala.
 */
export function computeDynamicWindowTitle(
  activeTab: string,
  activeMasalaTitle?: string | null
): string {
  if (activeTab === 'jami3') {
    const clean = (activeMasalaTitle || '').replace(/\s+/g, ' ').trim();
    if (!clean) return APP_BASE_TITLE;
    const clipped = clean.length > 48 ? `${clean.slice(0, 47).trim()}…` : clean;
    return `${clipped} — ${APP_BASE_TITLE}`;
  }
  return WORKSPACE_TAB_TITLES[activeTab] || APP_BASE_TITLE;
}

/**
 * Strips full ProseMirror AST & long body text from a Masala to produce a tiny index entry
 * suitable for the Sidebar, MasailDrawerPanel, and ReadingLayout card grid.
 */
export function toMasalaSummary(masala: Masala): Masala {
  const rawPlain = masala.plainText || '';
  const wordCount =
    typeof masala.wordCount === 'number' ? masala.wordCount : countWords(rawPlain);
  const snippet =
    typeof masala.snippet === 'string' && masala.snippet.length > 0
      ? masala.snippet
      : extractPlainSnippet(rawPlain, 180);

  return {
    id: masala.id,
    title: masala.title,
    content: undefined,
    plainText: snippet,
    wordCount,
    snippet,
    isSummary: true,
    folderId: masala.folderId ?? null,
    ...(Array.isArray(masala.secondaryFolderIds) && masala.secondaryFolderIds.length > 0
      ? { secondaryFolderIds: masala.secondaryFolderIds }
      : {}),
    tags: Array.isArray(masala.tags) ? masala.tags : [],
    ...(masala.hasDraft ? { hasDraft: true } : {}),
    ...(typeof masala.draftWordCount === 'number' && masala.draftWordCount > 0
      ? { draftWordCount: masala.draftWordCount }
      : {}),
    ...(Array.isArray(masala.draftNotes) && masala.draftNotes.length > 0
      ? { draftNotes: masala.draftNotes }
      : {}),
    isFavorite: Boolean(masala.isFavorite),
    isArchived: Boolean(masala.isArchived),
    ...(masala.isFinished ? { isFinished: true } : {}),
    isDeleted: Boolean(masala.isDeleted),
    deletedAt: masala.deletedAt ?? null,
    createdAt: masala.createdAt,
    updatedAt: masala.updatedAt,
    ...(masala.lastEditedAt ? { lastEditedAt: masala.lastEditedAt } : {}),
  };
}

const GOOGLE_FONT_URLS: Record<string, string> = {
  Amiri:
    'https://fonts.googleapis.com/css2?family=Amiri:ital,wght@0,400;0,700;1,400;1,700&display=swap',
  Cairo:
    'https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700&display=swap',
  'Noto Naskh Arabic':
    'https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@400;500;600;700&display=swap',
  'Scheherazade New':
    'https://fonts.googleapis.com/css2?family=Scheherazade+New:wght@400;600;700&display=swap',
  Tajawal:
    'https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700&display=swap',
};

/**
 * Returns ONLY the single Google Font stylesheet URL required for the active font family,
 * or null if the font is a local/system font (e.g. Traditional Arabic, Segoe UI Arabic).
 */
export function getGoogleFontHref(fontFamily: string | undefined): string | null {
  const key = (fontFamily || 'Amiri').trim();
  return GOOGLE_FONT_URLS[key] || null;
}

/**
 * Resolves the updatedAt timestamp for a Masala save operation.
 * Passive saves (e.g. expanding/collapsing toggles or background link metadata hydration)
 * preserve the existing timestamp so opening or reading a Masala never jumps it to the top.
 */
export function resolveMasalaUpdatedAt(
  existingUpdatedAt: string | undefined,
  options?: { preserveUpdatedAt?: boolean; explicitUpdatedAt?: string; nowIso?: string }
): string {
  const nowIso = options?.nowIso || new Date().toISOString();
  if (options?.preserveUpdatedAt) {
    return existingUpdatedAt || options?.explicitUpdatedAt || nowIso;
  }
  return options?.explicitUpdatedAt || nowIso;
}
