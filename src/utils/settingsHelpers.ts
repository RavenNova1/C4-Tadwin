import { AppSettings, MainTabId } from '../types';
import { DEFAULT_AI_SETTINGS, sanitizeAiSettings } from './aiHelpers';
import { normalizeAzkarItems } from './azkarHelpers';
import {
  DEFAULT_QUICK_INK_COLOR,
  DEFAULT_QUICK_INK_SHORTCUT,
  normalizeShortcutSpec,
  sanitizeHexColor,
} from './editorHelpers';
import {
  DEFAULT_WORKBENCH_CONFIG,
  sanitizeSidePanelConfig,
  sanitizeWorkbenchConfig,
} from './workbenchHelpers';

export const DEFAULT_MAIN_TAB_ORDER: readonly MainTabId[] = [
  'jami3',
  'sahabah',
  'quran',
  'tilawa',
  'bookmarks',
  'hadith',
  'vibevault',
  'misc',
] as const;

export const CURRENT_MAIN_TAB_ORDER_VERSION = 5;

const VALID_MAIN_TAB_SET = new Set<string>(DEFAULT_MAIN_TAB_ORDER);

/**
 * Guarantees a deduplicated, complete main header tab order containing every valid tab ID.
 * Newly introduced tabs (e.g. 'quran') are automatically inserted cleanly for existing users.
 */
export function sanitizeMainTabOrder(raw: unknown): MainTabId[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return [...DEFAULT_MAIN_TAB_ORDER];
  }
  const seen = new Set<MainTabId>();
  const ordered: MainTabId[] = [];
  for (const entry of raw) {
    if (typeof entry === 'string' && VALID_MAIN_TAB_SET.has(entry)) {
      const id = entry as MainTabId;
      if (!seen.has(id)) {
        seen.add(id);
        ordered.push(id);
      }
    }
  }
  for (const fallbackId of DEFAULT_MAIN_TAB_ORDER) {
    if (!seen.has(fallbackId)) {
      seen.add(fallbackId);
      ordered.push(fallbackId);
    }
  }
  return ordered;
}

/**
 * Moves a dragged tab (`fromId`) before/after `toId` inside the full tab order.
 */
export function reorderMainTabs(
  currentOrder: readonly MainTabId[],
  fromId: MainTabId,
  toId: MainTabId,
  placement: 'before' | 'after' = 'before'
): MainTabId[] {
  const safeOrder = sanitizeMainTabOrder(currentOrder);
  if (fromId === toId) return safeOrder;
  const fromIndex = safeOrder.indexOf(fromId);
  const toIndex = safeOrder.indexOf(toId);
  if (fromIndex === -1 || toIndex === -1) return safeOrder;

  const next = safeOrder.filter((id) => id !== fromId);
  const targetIndex = next.indexOf(toId);
  if (targetIndex === -1) return safeOrder;

  const insertIndex = placement === 'after' ? targetIndex + 1 : targetIndex;
  next.splice(insertIndex, 0, fromId);
  return next;
}

export const VALID_MEDIA_SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export const VALID_MEDIA_SKIP_SECONDS = [3, 5, 10, 15, 30] as const;
export const VALID_WIDTH_PRESETS = ['sm', 'md', 'full'] as const;
export const VALID_READING_VIEW_MODES = ['document', 'grid'] as const;
export const VALID_TOGGLE_INDENT_DENSITIES = ['normal', 'compact'] as const;
export const VALID_HADITH_SEARCH_SCOPES = ['all', 'matn'] as const;
export const VALID_EXPORT_PAGE_SIZES = ['a4', 'b5', 'letter'] as const;
export const VALID_TRASH_RETENTION_DAYS = [0, 7, 30, 90] as const;
export const VALID_STARTUP_VIEWS = ['restore', 'workbench'] as const;

/**
 * Linearly interpolates the Masail backdrop from clean white-stone (#FBFBF9 at 0)
 * to full القراءة المريحة warm parchment (#F3ECE0 at 100).
 */
export function resolveMasailCanvasColor(warmth?: number): string {
  const pct =
    typeof warmth === 'number' && Number.isFinite(warmth)
      ? Math.min(100, Math.max(0, warmth)) / 100
      : 1;
  // #FBFBF9 (251, 251, 249) -> #F3ECE0 (243, 236, 224)
  const r = Math.round(251 + (243 - 251) * pct);
  const g = Math.round(251 + (236 - 251) * pct);
  const b = Math.round(249 + (224 - 249) * pct);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`.toUpperCase();
}

/**
 * Returns the user's preferred export font, falling back cleanly to the editor font.
 */
export function resolveExportFontFamily(settings: Pick<AppSettings, 'fontFamily' | 'exportFontFamily'>): string {
  const custom = typeof settings.exportFontFamily === 'string' ? settings.exportFontFamily.trim() : '';
  return custom || settings.fontFamily || 'Amiri';
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function pickFromList<T>(value: unknown, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly unknown[]).includes(value) ? (value as T) : fallback;
}

/**
 * Normalize Arabic & Latin search strings so users searching with or without hamzas/diacritics
 * match settings tabs reliably.
 */
export function normalizeSearchText(input: string): string {
  return (input || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // Arabic harakat / diacritics
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Returns true if every whitespace-separated token in `query` matches at least one keyword/label.
 */
export function matchesSettingsTab(query: string, searchableTexts: string[]): boolean {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return true;
  const tokens = normalizedQuery.split(' ').filter(Boolean);
  const haystack = normalizeSearchText(searchableTexts.join(' '));
  return tokens.every((token) => haystack.includes(token));
}

/**
 * Estimates Arabic scholarly reading time in minutes (default 180 words/minute).
 */
export function estimateReadingMinutes(wordCount: number, wordsPerMinute = 180): number {
  if (!Number.isFinite(wordCount) || wordCount <= 0) return 0;
  const safeWpm = wordsPerMinute > 0 ? wordsPerMinute : 180;
  return Math.max(1, Math.ceil(wordCount / safeWpm));
}

/**
 * Safely merges incoming partial settings with defaults and clamps numeric/enum bounds.
 */
export function sanitizeAppSettings(
  incoming: Partial<AppSettings> | null | undefined,
  defaults: AppSettings
): AppSettings {
  const src = incoming && typeof incoming === 'object' ? incoming : {};
  const merged: AppSettings = { ...defaults };

  // Known string fields
  if (typeof src.fontFamily === 'string' && src.fontFamily.trim().length > 0) {
    merged.fontFamily = src.fontFamily.trim().slice(0, 64);
  }
  if (typeof src.vaultPath === 'string' && src.vaultPath.trim().length > 0) {
    merged.vaultPath = src.vaultPath.trim();
  }
  if (typeof src.defaultMasalaTitlePrefix === 'string') {
    merged.defaultMasalaTitlePrefix = src.defaultMasalaTitlePrefix.slice(0, 80);
  }

  // Known enum fields
  merged.theme = pickFromList(src.theme, ['dark', 'light', 'slate', 'sepia'] as const, defaults.theme ?? 'dark');
  merged.readingWidth = pickFromList(
    src.readingWidth,
    ['compact', 'centered', 'wide', 'full'] as const,
    defaults.readingWidth
  );
  merged.uiDensity = pickFromList(src.uiDensity, ['comfortable', 'compact'] as const, defaults.uiDensity);
  merged.headerDensity = pickFromList(
    src.headerDensity,
    ['compact', 'normal', 'comfortable', 'hidden'] as const,
    defaults.headerDensity ?? 'comfortable'
  );
  merged.sidebarFontWeight = pickFromList(
    src.sidebarFontWeight,
    ['normal', 'medium', 'semibold', 'bold', 'extrabold'] as const,
    defaults.sidebarFontWeight ?? 'extrabold'
  );
  merged.editorFontWeight = pickFromList(
    src.editorFontWeight,
    ['normal', 'medium', 'semibold', 'bold'] as const,
    defaults.editorFontWeight ?? 'normal'
  );
  merged.paperBackground = pickFromList(
    src.paperBackground,
    ['pure-white', 'soft-cream', 'warm', 'warm-cream', 'sepia', 'soft-gray', 'soft-stone'] as const,
    defaults.paperBackground ?? 'warm-cream'
  );
  if (src.warmPaperMigrationDone !== true && merged.paperBackground === 'pure-white') {
    merged.paperBackground = 'warm-cream';
    merged.warmPaperMigrationDone = true;
  } else if (typeof src.warmPaperMigrationDone === 'boolean') {
    merged.warmPaperMigrationDone = src.warmPaperMigrationDone;
  }
  merged.readingCanvasWarmth = clampNumber(
    src.readingCanvasWarmth,
    0,
    100,
    defaults.readingCanvasWarmth ?? 100
  );
  merged.defaultMediaSpeed = pickFromList(
    src.defaultMediaSpeed,
    VALID_MEDIA_SPEEDS,
    defaults.defaultMediaSpeed ?? 1
  );
  merged.mediaSkipSeconds = pickFromList(
    src.mediaSkipSeconds,
    VALID_MEDIA_SKIP_SECONDS,
    defaults.mediaSkipSeconds ?? 5
  );
  merged.defaultVideoWidth = pickFromList(
    src.defaultVideoWidth,
    VALID_WIDTH_PRESETS,
    defaults.defaultVideoWidth ?? 'full'
  );
  merged.defaultImageWidth = pickFromList(
    src.defaultImageWidth,
    VALID_WIDTH_PRESETS,
    defaults.defaultImageWidth ?? 'full'
  );
  merged.defaultReadingViewMode = pickFromList(
    src.defaultReadingViewMode,
    VALID_READING_VIEW_MODES,
    defaults.defaultReadingViewMode ?? 'document'
  );
  merged.toggleIndentDensity = pickFromList(
    src.toggleIndentDensity,
    VALID_TOGGLE_INDENT_DENSITIES,
    defaults.toggleIndentDensity ?? 'normal'
  );
  merged.hadithDefaultSearchScope = pickFromList(
    src.hadithDefaultSearchScope,
    VALID_HADITH_SEARCH_SCOPES,
    defaults.hadithDefaultSearchScope ?? 'all'
  );
  merged.exportPageSize = pickFromList(
    src.exportPageSize,
    VALID_EXPORT_PAGE_SIZES,
    defaults.exportPageSize ?? 'a4'
  );
  merged.trashRetentionDays = pickFromList(
    src.trashRetentionDays,
    VALID_TRASH_RETENTION_DAYS,
    defaults.trashRetentionDays ?? 0
  );
  merged.startupView = pickFromList(
    src.startupView,
    VALID_STARTUP_VIEWS,
    defaults.startupView ?? 'restore'
  );

  if (typeof src.exportFontFamily === 'string') {
    merged.exportFontFamily = src.exportFontFamily.trim().slice(0, 64);
  }
  if (typeof src.exportAuthorName === 'string') {
    merged.exportAuthorName = src.exportAuthorName.trim().slice(0, 120);
  }
  merged.quickInkColor = sanitizeHexColor(
    src.quickInkColor,
    defaults.quickInkColor ?? DEFAULT_QUICK_INK_COLOR
  );
  merged.quickInkShortcut = normalizeShortcutSpec(
    src.quickInkShortcut,
    defaults.quickInkShortcut ?? DEFAULT_QUICK_INK_SHORTCUT
  );

  // Known clamped numbers
  merged.fontSize = clampNumber(src.fontSize, 13, 36, defaults.fontSize);
  merged.lineHeight = clampNumber(src.lineHeight, 1.2, 2.8, defaults.lineHeight);
  merged.autoSaveDelay = clampNumber(src.autoSaveDelay, 250, 5000, defaults.autoSaveDelay);
  merged.sidebarWidth = clampNumber(src.sidebarWidth, 220, 540, defaults.sidebarWidth ?? 320);
  merged.drawerWidth = clampNumber(src.drawerWidth, 280, 620, defaults.drawerWidth ?? 400);
  merged.editorMaxWidth = clampNumber(src.editorMaxWidth, 640, 1800, defaults.editorMaxWidth ?? 960);
  merged.paperPaddingX = clampNumber(src.paperPaddingX, 16, 112, defaults.paperPaddingX ?? 48);
  merged.paperPaddingY = clampNumber(src.paperPaddingY, 16, 112, defaults.paperPaddingY ?? 44);
  merged.sidebarFontSize = clampNumber(src.sidebarFontSize, 11, 22, defaults.sidebarFontSize ?? 15);
  merged.sidebarItemPaddingY = clampNumber(src.sidebarItemPaddingY, 2, 16, defaults.sidebarItemPaddingY ?? 9);
  merged.sidebarSectionGap = clampNumber(src.sidebarSectionGap, 4, 28, defaults.sidebarSectionGap ?? 16);
  merged.folderIndentSize = clampNumber(src.folderIndentSize, 8, 32, defaults.folderIndentSize ?? 16);
  merged.drawerTitleFontSize = clampNumber(src.drawerTitleFontSize, 13, 24, defaults.drawerTitleFontSize ?? 16.5);
  merged.drawerSnippetFontSize = clampNumber(src.drawerSnippetFontSize, 11, 18, defaults.drawerSnippetFontSize ?? 13.5);
  merged.drawerSnippetLines = Math.round(clampNumber(src.drawerSnippetLines, 0, 4, defaults.drawerSnippetLines ?? 2));
  merged.drawerCardPadding = clampNumber(src.drawerCardPadding, 6, 26, defaults.drawerCardPadding ?? 15);
  merged.drawerCardGap = clampNumber(src.drawerCardGap, 4, 24, defaults.drawerCardGap ?? 10);
  merged.titleFontSize = clampNumber(src.titleFontSize, 20, 48, defaults.titleFontSize ?? 34);
  merged.paragraphSpacing = clampNumber(src.paragraphSpacing, 0, 36, defaults.paragraphSpacing ?? 14);
  merged.letterSpacing = clampNumber(src.letterSpacing, -0.5, 2.5, defaults.letterSpacing ?? 0);
  merged.wordSpacing = clampNumber(src.wordSpacing, 0, 10, defaults.wordSpacing ?? 0);
  merged.paperBorderRadius = clampNumber(src.paperBorderRadius, 0, 32, defaults.paperBorderRadius ?? 16);
  merged.maxAutoBackups = Math.round(clampNumber(src.maxAutoBackups, 3, 30, defaults.maxAutoBackups ?? 5));

  // Known boolean flags
  const boolKeys: (keyof AppSettings)[] = [
    'compactWorkspaceMode',
    'lowRamMode',
    'fullWidthEditor',
    'textAlignJustify',
    'showSidebarHeaderSubtitle',
    'showSidebarSearch',
    'showQuickDraftButton',
    'showSidebarNavCounts',
    'showFolderCounts',
    'showSidebarTagsSection',
    'showEditorToolbar',
    'showDocumentMetaBar',
    'showTagsRibbon',
    'showRelatedCardsBelowDocument',
    'showEditorFooterNote',
    'paperBorderVisible',
    'paperShadowVisible',
    'autoPasteOnDraft',
    'draftPasteAsQuote',
    'autoTitleDraftFromText',
    'autoOpenDrawerOnFolderClick',
    // New media, editor, modules & export booleans
    'mediaDefaultLoop',
    'showMediaSourceBar',
    'autoExpandMediaAdvancedTray',
    'enableFootnoteHoverPreview',
    'showWordCount',
    'showReadingTimeEstimate',
    'showLineMoveArrows',
    'enableNotionBlocks',
    'enableSpellcheck',
    'newToggleDefaultOpen',
    'togglesStartCollapsedOnLoad',
    'notionHandlesAlwaysVisible',
    'confirmBeforeDelete',
    'showGraphTab',
    'showHadithTab',
    'showQuranTab',
    'showTilawaTab',
    'showSahabahTab',
    'showBookmarksTab',
    'showVibeVaultTab',
    'showMiscTab',
    'hadithInsertIncludeTakhreej',
    'hadithCompareDiffDefault',
    'showOpenTabsBar',
    'showHeaderBackupButtons',
    'showHeaderSpotlightButton',
    'exportIncludeToc',
    'exportIncludeFootnotes',
    'exportShowBismillahHeader',
  ];

  for (const key of boolKeys) {
    if (typeof src[key] === 'boolean') {
      (merged as any)[key] = src[key];
    }
  }

  // Main header tab order
  merged.mainTabOrder = sanitizeMainTabOrder(
    src.mainTabOrder !== undefined ? src.mainTabOrder : defaults.mainTabOrder
  );
  if (typeof src.mainTabOrderVersion === 'number' && Number.isFinite(src.mainTabOrderVersion)) {
    merged.mainTabOrderVersion = Math.floor(src.mainTabOrderVersion);
  } else {
    delete merged.mainTabOrderVersion;
  }

  if (typeof src.hadithDbPath === 'string') {
    const trimmed = src.hadithDbPath.trim();
    merged.hadithDbPath = trimmed || undefined;
  }

  // Nested AI & Shamela MCP settings
  if (src.ai !== undefined || defaults.ai !== undefined) {
    merged.ai = sanitizeAiSettings(src.ai, defaults.ai || DEFAULT_AI_SETTINGS);
  }

  // Nested Unified Active Masail Workbench settings
  if (src.workbench !== undefined || defaults.workbench !== undefined) {
    merged.workbench = sanitizeWorkbenchConfig(
      src.workbench !== undefined ? src.workbench : defaults.workbench || DEFAULT_WORKBENCH_CONFIG
    );
  }

  // Custom Azkar list
  if (Array.isArray(src.azkarItems)) {
    merged.azkarItems = normalizeAzkarItems(src.azkarItems);
  } else if (Array.isArray(defaults.azkarItems)) {
    merged.azkarItems = normalizeAzkarItems(defaults.azkarItems);
  }

  // Manual Drag-and-Drop Masail ordering
  if (src.masailDrawerSortBy !== undefined || defaults.masailDrawerSortBy !== undefined) {
    merged.masailDrawerSortBy = pickFromList(
      src.masailDrawerSortBy,
      ['manual', 'updated', 'created', 'title'] as const,
      defaults.masailDrawerSortBy ?? 'updated'
    );
  }

  const rawManualOrder =
    src.masailManualOrder !== undefined ? src.masailManualOrder : defaults.masailManualOrder;
  if (rawManualOrder && typeof rawManualOrder === 'object' && !Array.isArray(rawManualOrder)) {
    const cleanOrder: Record<string, string[]> = {};
    for (const [scopeKey, rawIds] of Object.entries(rawManualOrder)) {
      if (typeof scopeKey !== 'string' || !scopeKey.trim() || !Array.isArray(rawIds)) continue;
      const seen = new Set<string>();
      const validIds: string[] = [];
      for (const id of rawIds) {
        if (typeof id === 'string' && id.trim() && !seen.has(id)) {
          seen.add(id);
          validIds.push(id);
        }
      }
      if (validIds.length > 0) {
        cleanOrder[scopeKey] = validIds;
      }
    }
    merged.masailManualOrder = cleanOrder;
  }

  return merged;
}

export function serializeSettingsForExport(settings: AppSettings): string {
  const safeSettings: AppSettings = settings.ai
    ? { ...settings, ai: { ...settings.ai, apiKey: '' } }
    : settings;
  return JSON.stringify(
    {
      format: 'aljami-settings',
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: safeSettings,
    },
    null,
    2
  );
}

export function parseImportedSettingsJson(
  rawJson: string,
  defaults: AppSettings
): { ok: true; settings: AppSettings; appliedKeys: number } | { ok: false; error: string } {
  if (!rawJson || !rawJson.trim()) {
    return { ok: false, error: 'الملف فارغ ولا يحتوي على إعدادات.' };
  }
  let parsed: any;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'صيغة ملف JSON غير صالحة.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'بنية ملف الإعدادات غير مدعومة.' };
  }

  const candidate =
    parsed.settings && typeof parsed.settings === 'object' && !Array.isArray(parsed.settings)
      ? parsed.settings
      : parsed;

  const knownKeys = new Set(Object.keys(defaults));
  const matchedKeys = Object.keys(candidate).filter((k) => knownKeys.has(k));
  if (matchedKeys.length === 0) {
    return { ok: false, error: 'لم يتم العثور على إعدادات معروفة لجامع المسائل داخل الملف.' };
  }

  // Keep existing vaultPath safe if imported from a different OS/PC
  const sanitized = sanitizeAppSettings(candidate, defaults);
  if (defaults.vaultPath) {
    sanitized.vaultPath = defaults.vaultPath;
  }
  return {
    ok: true,
    settings: sanitized,
    appliedKeys: matchedKeys.length,
  };
}

export const SETTINGS_STORAGE_KEY = 'aljami_app_settings_v1';

/**
 * Deep-merges a partial settings patch into current settings (preserving nested `ai` keys)
 * and clamps/validates all fields against defaults.
 */
export function mergeAppSettings(
  current: AppSettings,
  patch: Partial<AppSettings>,
  defaults: AppSettings
): AppSettings {
  const mergedRaw: Partial<AppSettings> = {
    ...current,
    ...patch,
  };

  if (patch.ai !== undefined || current.ai !== undefined || defaults.ai !== undefined) {
    mergedRaw.ai = sanitizeAiSettings(
      {
        ...(defaults.ai || DEFAULT_AI_SETTINGS),
        ...(current.ai || {}),
        ...(patch.ai || {}),
      },
      defaults.ai || DEFAULT_AI_SETTINGS
    );
  }

  if (
    patch.workbench !== undefined ||
    current.workbench !== undefined ||
    defaults.workbench !== undefined
  ) {
    mergedRaw.workbench = sanitizeWorkbenchConfig({
      ...(defaults.workbench || DEFAULT_WORKBENCH_CONFIG),
      ...(current.workbench || {}),
      ...(patch.workbench || {}),
      sidePanel: sanitizeSidePanelConfig({
        ...(defaults.workbench?.sidePanel || DEFAULT_WORKBENCH_CONFIG.sidePanel),
        ...(current.workbench?.sidePanel || {}),
        ...(patch.workbench?.sidePanel || {}),
      }),
    });
  }

  return sanitizeAppSettings(mergedRaw, defaults);
}

/**
 * Loads the locally cached settings snapshot synchronously on boot to avoid
 * flashing default values or losing preferences before the backend responds.
 */
export function loadCachedSettingsFromStorage(defaults: AppSettings): AppSettings | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return sanitizeAppSettings(parsed, defaults);
  } catch {
    return null;
  }
}

/**
 * Persists a sanitized copy of settings to localStorage synchronously so sudden
 * window closes or reloads never drop the latest state.
 */
export function saveCachedSettingsToStorage(settings: AppSettings): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

/**
 * Deterministically reconciles disk settings from `/api/vault/settings` with locally cached
 * settings on app boot.
 */
export function reconcileDiskAndLocalSettings(
  diskSettings: Partial<AppSettings> | null | undefined,
  localSettings: AppSettings | null | undefined,
  defaults: AppSettings,
  options: { hasDiskSettings: boolean; dirtyBeforeHydration: boolean }
): { settings: AppSettings; shouldSyncToDisk: boolean } {
  const { hasDiskSettings, dirtyBeforeHydration } = options;

  // If the user already modified a setting before initial disk hydration finished,
  // preserve their newer in-memory/local state and sync it back to disk.
  if (dirtyBeforeHydration && localSettings) {
    const preserved = sanitizeAppSettings(localSettings, defaults);
    return { settings: preserved, shouldSyncToDisk: true };
  }

  // When disk has a persisted settings.json file, disk is authoritative.
  if (hasDiskSettings && diskSettings && typeof diskSettings === 'object') {
    const resolved = sanitizeAppSettings(diskSettings, defaults);
    return { settings: resolved, shouldSyncToDisk: false };
  }

  // If disk has no settings.json yet (e.g., fresh vault dir) but localStorage has saved user prefs,
  // restore them and sync them onto disk immediately.
  if (localSettings) {
    const recovered = sanitizeAppSettings(
      {
        ...localSettings,
        ...(diskSettings?.vaultPath ? { vaultPath: diskSettings.vaultPath } : {}),
      },
      defaults
    );
    return { settings: recovered, shouldSyncToDisk: true };
  }

  return {
    settings: sanitizeAppSettings(diskSettings || {}, defaults),
    shouldSyncToDisk: false,
  };
}

/**
 * One-time migration placing `tilawa` next to `quran`, `vibevault` ("Code") near the end,
 * and `misc` ("Misc") immediately after `vibevault` ("Code").
 */
export function migrateMainTabOrderSettings(
  settings: AppSettings
): { settings: AppSettings; migrated: boolean } {
  const prevVer = settings.mainTabOrderVersion ?? 1;
  if (prevVer >= CURRENT_MAIN_TAB_ORDER_VERSION) {
    return { settings, migrated: false };
  }
  const cur = sanitizeMainTabOrder(settings.mainTabOrder);
  const withoutNew = cur.filter((id) => id !== 'tilawa' && id !== 'misc');
  const legacyOrders: readonly (readonly MainTabId[])[] = [
    ['jami3', 'hadith', 'quran', 'sahabah', 'bookmarks', 'vibevault'],
    ['jami3', 'sahabah', 'quran', 'bookmarks', 'vibevault', 'hadith'],
    ['jami3', 'sahabah', 'quran', 'bookmarks', 'hadith', 'vibevault'],
  ];
  const matchesLegacy = legacyOrders.some(
    (legacy) =>
      legacy.length === withoutNew.length &&
      legacy.every((id, i) => withoutNew[i] === id)
  );

  let nextOrder: MainTabId[];
  if (matchesLegacy) {
    nextOrder = [...DEFAULT_MAIN_TAB_ORDER];
  } else {
    let base: MainTabId[] = [...cur];
    if (prevVer < 4) {
      base = base.filter((id) => id !== 'tilawa' && id !== 'vibevault');
      const quranIdx = base.indexOf('quran');
      if (quranIdx !== -1) {
        base.splice(quranIdx + 1, 0, 'tilawa');
      } else {
        base.push('tilawa');
      }
      base = base.filter((id) => id !== 'misc');
      base.push('vibevault', 'misc');
    } else {
      base = base.filter((id) => id !== 'misc');
      const codeIdx = base.indexOf('vibevault');
      if (codeIdx !== -1) {
        base.splice(codeIdx + 1, 0, 'misc');
      } else {
        base.push('misc');
      }
    }
    nextOrder = sanitizeMainTabOrder(base);
  }

  return {
    settings: {
      ...settings,
      mainTabOrder: nextOrder,
      mainTabOrderVersion: CURRENT_MAIN_TAB_ORDER_VERSION,
    },
    migrated: true,
  };
}

/**
 * User-preference localStorage keys that must NEVER be wiped by "مسح الكاش المحلي".
 * Transient data caches (e.g., `aljami_bookmarks_data_v1`) are omitted so they can be purged cleanly.
 */
export const PRESERVED_LOCAL_STORAGE_KEYS = new Set<string>([
  SETTINGS_STORAGE_KEY,
  'aljami_open_tabs_v1',
  'aljami_expanded_folders_v1',
  'aljami_folders_locked_v1',
  'aljami_auto_paste_on_draft',
  'aljami_last_text_color',
  'aljami_last_highlight_color',
  'aljami_recent_quick_open_v1',
  'aljami_recent_expanded_v1',
  'aljami_workbench_quick_open_v1',
  'aljami_pdf_reader_tone_v1',
  'aljami_pdf_split_width_pct_v1',
  'aljami_pdf_export_prefs_v1',
  'aljami_hadith_font_size_v1',
  'aljami_quran_split_ratio_v1',
  'aljami_quran_reader_prefs_v1',
  'aljami_obsidian_graph_settings_v1',
  'aljami_bookmarks_config_v1',
  'aljami_bookmarks_last_tab_v1',
  'vibevault_settings_v2',
  'vibevault_theme_v1',
  'sahabah_quiz_compact_v1',
  'jami_global_draft_doc_v1',
  'jami_draft_paper_bg_v1',
  'jami_draft_paper_font_delta_v1',
]);

export const PRESERVED_LOCAL_STORAGE_PREFIXES: readonly string[] = [
  'sahabah_',
  'tabiin_',
  'jami_',
];

export interface MinimalStorageLike {
  readonly length: number;
  key(index: number): string | null;
  removeItem(key: string): void;
}

/**
 * Removes ONLY transient/cache entries from localStorage without ever calling `storage.clear()`
 * and without touching user preferences across Al-Jami, Quran, Graph, Bookmarks, VibeVault, or Sahabah.
 */
export function clearTransientLocalStorageCache(storage: MinimalStorageLike | null | undefined): string[] {
  if (!storage) return [];
  const keysToRemove: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (!key) continue;
    if (PRESERVED_LOCAL_STORAGE_KEYS.has(key)) continue;
    if (PRESERVED_LOCAL_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
    keysToRemove.push(key);
  }
  for (const key of keysToRemove) {
    try {
      storage.removeItem(key);
    } catch {
      // Ignore storage errors
    }
  }
  return keysToRemove;
}


